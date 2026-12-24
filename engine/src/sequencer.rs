//! Plays the song: decides which notes start and stop, and exactly when.

/// Numbers per note in the song sent by the interface.
const STRIDE: usize = 5;
/// Pitch that marks a held sustain pedal instead of a note.
const PEDAL: u8 = 255;
/// Events are placed to within this many samples (a sixth of a millisecond).
const GRAIN: usize = 8;

#[derive(Clone, Copy)]
struct Note { start: f64, end: f64, track: usize, pitch: u8, velocity: f32 }

pub enum Event {
    On { track: usize, pitch: u8, velocity: f32 },
    Off { track: usize, pitch: u8 },
    Pedal { track: usize, down: bool },
    Click { first: bool },
}

pub struct Sequencer {
    /// Written by the interface: start, end, track, pitch, velocity. In beats.
    pub incoming: Vec<f32>,
    notes: Vec<Note>,
    cursor: usize,
    /// Notes up to this beat have been started.
    started: f64,
    sounding: Vec<Note>,
    pub playing: bool,
    pub position: f64,
    pub bpm: f64,
    pub beats_per_bar: u32,
    pub metronome: bool,
    pub looping: bool,
    pub loop_start: f64,
    pub loop_end: f64,
    /// Beats of clicks still to come before the song moves.
    count_in: f64,
    next_click: f64,
}

impl Sequencer {
    pub fn new() -> Self {
        Sequencer {
            incoming: Vec::new(), notes: Vec::new(), cursor: 0, started: -1.0, sounding: Vec::with_capacity(2048), playing: false,
            position: 0.0, bpm: 120.0, beats_per_bar: 4, metronome: false, looping: false, loop_start: 0.0,
            loop_end: 0.0, count_in: 0.0, next_click: 0.0,
        }
    }

    /// Takes over the notes in `incoming`, which must be sorted by start.
    /// Notes already sounding still end when they were going to.
    pub fn commit(&mut self) {
        self.notes.clear();
        self.notes.extend(self.incoming.chunks_exact(STRIDE).map(|n| Note {
            start: n[0] as f64, end: n[1] as f64, track: n[2] as usize, pitch: n[3] as u8, velocity: n[4],
        }));
        // Only notes not yet started, even if the position is already a few
        // samples past one that is due.
        self.cursor = self.notes.partition_point(|n| n.start <= self.started);
    }

    fn find_cursor(&mut self) {
        self.started = self.position - 1e-6;
        self.cursor = self.notes.partition_point(|n| n.start <= self.started);
    }

    pub fn play(&mut self, from: f64, count_in: f64) {
        self.position = from.max(0.0);
        self.count_in = count_in.max(0.0);
        self.next_click = if count_in > 0.0 { count_in } else { self.position.ceil() };
        self.find_cursor();
        self.playing = true;
    }

    pub fn stop(&mut self, emit: &mut impl FnMut(Event)) {
        self.playing = false;
        self.count_in = 0.0;
        self.release_all(emit);
    }

    pub fn seek(&mut self, to: f64, emit: &mut impl FnMut(Event)) {
        self.release_all(emit);
        self.position = to.max(0.0);
        self.next_click = self.position.ceil();
        self.find_cursor();
    }

    fn release_all(&mut self, emit: &mut impl FnMut(Event)) {
        for n in self.sounding.drain(..) { emit(end_of(&n)); }
    }

    /// Where to show the playhead: before the start while counting in.
    pub fn shown_position(&self) -> f64 { self.position - self.count_in }

    /// Emits everything due now, then says how many samples may pass before
    /// the next event, up to `frames`.
    pub fn step(&mut self, frames: usize, sr: f32, emit: &mut impl FnMut(Event)) -> usize {
        if !self.playing { return frames; }
        let per_sample = self.bpm / 60.0 / sr as f64;
        let samples = |beats: f64| ((beats / per_sample).ceil().max(0.0) as usize).max(GRAIN);

        if self.count_in > 0.0 {
            if self.count_in <= self.next_click + 1e-9 {
                emit(Event::Click { first: (self.next_click.round() as u32) % self.beats_per_bar == 0 });
                self.next_click -= 1.0;
            }
            let n = samples(self.count_in - self.next_click.max(0.0)).min(frames);
            self.count_in -= n as f64 * per_sample;
            if self.count_in <= 1e-9 {
                self.count_in = 0.0;
                self.next_click = self.position.ceil();
            }
            return n;
        }

        let looping = self.looping && self.loop_end > self.loop_start + 0.01;
        if looping && self.position >= self.loop_end - 1e-9 && self.position < self.loop_end + 1.0 {
            self.release_all(emit);
            self.position = self.loop_start + (self.position - self.loop_end).max(0.0).min(self.loop_end - self.loop_start);
            self.next_click = self.loop_start.ceil();
            self.find_cursor();
        }

        // Endings first, so a repeated note is released before it is played again.
        let now = self.position + 1e-9;
        let mut next = f64::INFINITY;
        let mut i = 0;
        while i < self.sounding.len() {
            if self.sounding[i].end <= now {
                emit(end_of(&self.sounding.swap_remove(i)));
            } else {
                next = next.min(self.sounding[i].end);
                i += 1;
            }
        }
        self.started = now;
        while let Some(&n) = self.notes.get(self.cursor).filter(|n| n.start <= now) {
            self.cursor += 1;
            if n.end <= n.start || self.sounding.len() == self.sounding.capacity() { continue; }
            emit(if n.pitch == PEDAL { Event::Pedal { track: n.track, down: true } }
                else { Event::On { track: n.track, pitch: n.pitch, velocity: n.velocity } });
            next = next.min(n.end);
            self.sounding.push(n);
        }
        if let Some(n) = self.notes.get(self.cursor) { next = next.min(n.start); }
        if self.next_click <= now {
            if self.metronome { emit(Event::Click { first: (self.next_click.round() as u32) % self.beats_per_bar == 0 }); }
            self.next_click = (self.position + 1e-6).floor() + 1.0;
        }
        next = next.min(self.next_click);
        if looping && self.position < self.loop_end { next = next.min(self.loop_end); }

        let n = samples(next - self.position).min(frames);
        self.position += n as f64 * per_sample;
        n
    }
}

fn end_of(n: &Note) -> Event {
    if n.pitch == PEDAL { Event::Pedal { track: n.track, down: false } } else { Event::Off { track: n.track, pitch: n.pitch } }
}
