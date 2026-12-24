//! Muzikify audio engine: tracks, the sequencer that plays them, and the mix.
//!
//! Everything reachable from `Engine::process` must stay real-time safe: no
//! allocation, locking or I/O. Adding a track, changing its instrument and
//! replacing the song do allocate; they take microseconds and are rare.

mod body;
mod bowed;
mod drums;
mod echo;
mod fx;
mod piano;
mod plucked;
pub mod presets;
mod resonance;
mod reverb;
mod section;
mod sequencer;
mod string;
pub mod strip;
mod struck;
mod synth;
mod tone;
mod track;
mod voice;

use echo::Echo;
use presets::PRESETS;
use reverb::Reverb;
use sequencer::{Event, Sequencer};
use track::Track;

pub const MAX_BLOCK: usize = 128;
pub const MAX_TRACKS: usize = 64;

// Song-wide parameters.
pub const VOLUME: u32 = 0;
pub const TEMPO: u32 = 1;
pub const BEATS_PER_BAR: u32 = 2;
pub const METRONOME: u32 = 3;
pub const LOOP_ON: u32 = 4;
pub const LOOP_START: u32 = 5;
pub const LOOP_END: u32 = 6;

/// An instrument's place in `PRESETS`.
pub type Instrument = usize;

pub fn instrument(name: &str) -> Instrument {
    PRESETS.iter().position(|p| p.name == name).expect("no such instrument")
}

pub struct Engine {
    sr: f32,
    tracks: Vec<Option<Box<Track>>>,
    sequencer: Sequencer,
    reverb: Reverb,
    echo: Echo,
    volume: f32,
    volume_target: f32,
    /// Metronome: phase, step and loudness of the current click.
    click: (f32, f32, f32),
    pub left: [f32; MAX_BLOCK],
    pub right: [f32; MAX_BLOCK],
}

/// Transparent at normal levels, rounds off peaks instead of hard clipping.
fn soft_limit(x: f32) -> f32 {
    const KNEE: f32 = 0.7;
    let a = x.abs();
    if a <= KNEE { x } else { x.signum() * (KNEE + (1.0 - KNEE) * ((a - KNEE) / (1.0 - KNEE)).tanh()) }
}

impl Engine {
    pub fn new(sr: f32) -> Self {
        Engine {
            sr,
            tracks: (0..MAX_TRACKS).map(|_| None).collect(),
            sequencer: Sequencer::new(),
            reverb: Reverb::new(sr),
            echo: Echo::new(sr),
            volume: 0.8, volume_target: 0.8,
            click: (0.0, 0.0, 0.0),
            left: [0.0; MAX_BLOCK],
            right: [0.0; MAX_BLOCK],
        }
    }

    /// Creates the track, or changes the instrument of an existing one.
    pub fn set_track(&mut self, track: usize, instrument: Instrument) {
        if instrument >= PRESETS.len() { return; }
        let Some(slot) = self.tracks.get_mut(track) else { return };
        match slot {
            Some(t) => t.set_instrument(instrument),
            None => *slot = Some(Box::new(Track::new(instrument, self.sr))),
        }
    }

    pub fn remove_track(&mut self, track: usize) {
        if let Some(slot) = self.tracks.get_mut(track) { *slot = None; }
    }

    pub fn track(&mut self, track: usize) -> Option<&mut Track> {
        self.tracks.get_mut(track)?.as_deref_mut()
    }

    pub fn set_setting(&mut self, track: usize, setting: usize, value: f32) {
        if !value.is_finite() { return; }
        if let Some(s) = self.track(track).and_then(|t| t.section.settings.get_mut(setting)) { *s = value.clamp(0.0, 9.0); }
    }

    pub fn set_strip(&mut self, track: usize, id: u32, value: f32) {
        if !value.is_finite() { return; }
        if let Some(t) = self.track(track) { t.strip.set(id, value); }
    }

    pub fn note_on(&mut self, track: usize, note: u8, velocity: f32) {
        if let Some(t) = self.track(track) { t.note_on(note, velocity); }
    }

    pub fn note_off(&mut self, track: usize, note: u8) {
        if let Some(t) = self.track(track) { t.note_off(note); }
    }

    pub fn set_sustain(&mut self, track: usize, down: bool) {
        if let Some(t) = self.track(track) { t.set_sustain(down); }
    }

    pub fn all_notes_off(&mut self) {
        self.tracks.iter_mut().flatten().for_each(|t| t.all_notes_off());
    }

    pub fn set_param(&mut self, id: u32, value: f32) {
        if !value.is_finite() { return; }
        let song = &mut self.sequencer;
        match id {
            VOLUME => self.volume_target = value.clamp(0.0, 4.0),
            TEMPO => song.bpm = value.clamp(20.0, 400.0) as f64,
            BEATS_PER_BAR => song.beats_per_bar = value.clamp(1.0, 32.0) as u32,
            METRONOME => song.metronome = value > 0.0,
            LOOP_ON => song.looping = value > 0.0,
            LOOP_START => song.loop_start = value.max(0.0) as f64,
            LOOP_END => song.loop_end = value.max(0.0) as f64,
            _ => {}
        }
    }

    /// Notes as start, end, track, pitch (255 for the pedal) and velocity,
    /// sorted by start, with times in beats.
    pub fn set_song(&mut self, notes: &[f32]) {
        self.sequencer.incoming.clear();
        self.sequencer.incoming.extend_from_slice(notes);
        self.sequencer.commit();
    }

    pub fn play(&mut self, from: f64, count_in: f64) {
        self.stop();
        self.sequencer.play(from, count_in);
    }

    pub fn stop(&mut self) {
        let tracks = &mut self.tracks;
        self.sequencer.stop(&mut |e| dispatch(tracks, &mut self.click, self.sr, e));
    }

    pub fn seek(&mut self, to: f64) {
        let tracks = &mut self.tracks;
        self.sequencer.seek(to, &mut |e| dispatch(tracks, &mut self.click, self.sr, e));
    }

    pub fn is_playing(&self) -> bool { self.sequencer.playing }
    pub fn position(&self) -> f64 { self.sequencer.shown_position() }

    pub fn active_voices(&self) -> usize {
        self.tracks.iter().flatten().map(|t| t.active()).sum()
    }

    pub fn process(&mut self, frames: usize) {
        let frames = frames.min(MAX_BLOCK);
        let mut done = 0;
        while done < frames {
            let tracks = &mut self.tracks;
            let n = self.sequencer.step(frames - done, self.sr, &mut |e| dispatch(tracks, &mut self.click, self.sr, e));
            self.render(done, done + n);
            done += n;
        }
    }

    fn render(&mut self, from: usize, to: usize) {
        let frames = to - from;
        let (left, right) = (&mut self.left[from..to], &mut self.right[from..to]);
        left.fill(0.0);
        right.fill(0.0);
        let mut reverb = [0.0; MAX_BLOCK];
        let mut echo = [0.0; MAX_BLOCK];
        let solo = self.tracks.iter().flatten().any(|t| t.strip.solo);
        for t in self.tracks.iter_mut().flatten() {
            let silent = t.strip.mute || (solo && !t.strip.solo);
            t.render(silent, [&mut *left, &mut *right], &mut reverb[..frames], &mut echo[..frames]);
        }
        self.echo.render(self.sequencer.bpm as f32, &echo[..frames], left, right);
        // Smoothed over about 10 ms so moving a slider does not crackle.
        let k = 1.0 - (-1.0 / (0.01 * self.sr)).exp();
        let fade = (-1.0 / (0.012 * self.sr)).exp();
        for s in 0..frames {
            self.volume += k * (self.volume_target - self.volume);
            let (wl, wr) = self.reverb.tick(reverb[s]);
            let (phase, step, level) = &mut self.click;
            let tick = (*phase * std::f32::consts::TAU).sin() * *level;
            *phase = (*phase + *step).fract();
            *level = if *level > 1e-5 { *level * fade } else { 0.0 };
            left[s] = soft_limit((left[s] + wl) * self.volume + tick);
            right[s] = soft_limit((right[s] + wr) * self.volume + tick);
        }
    }
}

fn dispatch(tracks: &mut [Option<Box<Track>>], click: &mut (f32, f32, f32), sr: f32, event: Event) {
    let mut on = |track: usize, act: &dyn Fn(&mut Track)| {
        if let Some(Some(t)) = tracks.get_mut(track) { act(t); }
    };
    match event {
        Event::On { track, pitch, velocity } => on(track, &|t| t.note_on(pitch, velocity)),
        Event::Off { track, pitch } => on(track, &|t| t.note_off(pitch)),
        Event::Pedal { track, down } => on(track, &|t| t.set_sustain(down)),
        Event::Click { first } => *click = (0.0, if first { 1760.0 } else { 1175.0 } / sr, 0.35),
    }
}

// ---- C ABI used by public/engine-worklet.js and the export worker ----
// Safety: `e` must come from `engine_new`, and calls must not overlap. Each
// host owns its engine on a single thread.

#[no_mangle]
pub extern "C" fn engine_new(sample_rate: f32) -> *mut Engine { Box::into_raw(Box::new(Engine::new(sample_rate))) }
#[no_mangle]
pub unsafe extern "C" fn engine_left(e: *const Engine) -> *const f32 { (&raw const (*e).left).cast() }
#[no_mangle]
pub unsafe extern "C" fn engine_right(e: *const Engine) -> *const f32 { (&raw const (*e).right).cast() }
#[no_mangle]
pub unsafe extern "C" fn engine_process(e: *mut Engine, frames: u32) { (*e).process(frames as usize) }
#[no_mangle]
pub unsafe extern "C" fn engine_set_track(e: *mut Engine, track: u32, instrument: u32) { (*e).set_track(track as usize, instrument as usize) }
#[no_mangle]
pub unsafe extern "C" fn engine_remove_track(e: *mut Engine, track: u32) { (*e).remove_track(track as usize) }
#[no_mangle]
pub unsafe extern "C" fn engine_set_setting(e: *mut Engine, track: u32, setting: u32, value: f32) { (*e).set_setting(track as usize, setting as usize, value) }
#[no_mangle]
pub unsafe extern "C" fn engine_set_strip(e: *mut Engine, track: u32, id: u32, value: f32) { (*e).set_strip(track as usize, id, value) }
#[no_mangle]
pub unsafe extern "C" fn engine_note_on(e: *mut Engine, track: u32, note: u32, velocity: f32) { (*e).note_on(track as usize, note.min(255) as u8, velocity) }
#[no_mangle]
pub unsafe extern "C" fn engine_note_off(e: *mut Engine, track: u32, note: u32) { (*e).note_off(track as usize, note.min(255) as u8) }
#[no_mangle]
pub unsafe extern "C" fn engine_sustain(e: *mut Engine, track: u32, down: u32) { (*e).set_sustain(track as usize, down != 0) }
#[no_mangle]
pub unsafe extern "C" fn engine_all_notes_off(e: *mut Engine) { (*e).all_notes_off() }
#[no_mangle]
pub unsafe extern "C" fn engine_set_param(e: *mut Engine, id: u32, value: f32) { (*e).set_param(id, value) }
#[no_mangle]
pub unsafe extern "C" fn engine_play(e: *mut Engine, from: f64, count_in: f64) { (*e).play(from, count_in) }
#[no_mangle]
pub unsafe extern "C" fn engine_stop(e: *mut Engine) { (*e).stop() }
#[no_mangle]
pub unsafe extern "C" fn engine_seek(e: *mut Engine, to: f64) { (*e).seek(to) }
#[no_mangle]
pub unsafe extern "C" fn engine_is_playing(e: *const Engine) -> u32 { (*e).is_playing() as u32 }
#[no_mangle]
pub unsafe extern "C" fn engine_position(e: *const Engine) -> f64 { (*e).position() }
#[no_mangle]
pub unsafe extern "C" fn engine_active_voices(e: *const Engine) -> u32 { (*e).active_voices() as u32 }
#[no_mangle]
pub unsafe extern "C" fn engine_track_peak(e: *mut Engine, track: u32) -> f32 { (*e).track(track as usize).map_or(0.0, |t| t.strip.peak) }
/// Room for `length` numbers of song, to be filled in and then committed.
#[no_mangle]
pub unsafe extern "C" fn engine_song_buffer(e: *mut Engine, length: u32) -> *mut f32 {
    let song = &mut (*e).sequencer.incoming;
    song.clear();
    song.resize(length as usize, 0.0);
    song.as_mut_ptr()
}
#[no_mangle]
pub unsafe extern "C" fn engine_song_commit(e: *mut Engine) { (*e).sequencer.commit() }

// Lets tests check that the interface and the engine describe the same instruments.
#[no_mangle]
pub extern "C" fn engine_instrument_count() -> u32 { PRESETS.len() as u32 }
#[no_mangle]
pub extern "C" fn engine_name(id: u32) -> *const u8 { PRESETS[id as usize].name.as_ptr() }
#[no_mangle]
pub extern "C" fn engine_name_length(id: u32) -> u32 { PRESETS[id as usize].name.len() as u32 }
#[no_mangle]
pub extern "C" fn engine_default(id: u32, setting: u32) -> f32 { PRESETS[id as usize].defaults[setting as usize] }
