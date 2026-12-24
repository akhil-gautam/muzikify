//! What every instrument shares: note state, voice allocation and pedalling.

/// A lifted pedal damps notes more gently than a released key.
const PEDAL_SOFTNESS: f32 = 1.8;

pub const KEYS: usize = 88;
pub const LOWEST_NOTE: u8 = 21;

/// What the player is doing right now, readable by every sounding note.
pub struct Controls {
    pub sr: f32,
    pub sustain: bool,
    pub keys_down: [bool; KEYS],
}

/// An instrument's own controls. Each instrument names its entries.
pub type Settings = [f32; 12];

pub const fn settings(values: &[(usize, f32)]) -> Settings {
    let mut s = [0.0; 12];
    let mut i = 0;
    while i < values.len() {
        s[values[i].0] = values[i].1;
        i += 1;
    }
    s
}

#[derive(Clone, Copy, Default)]
pub struct Status {
    pub active: bool,
    pub note: u8,
    pub held: bool,
    /// Key is up, but the sustain pedal is keeping the note alive.
    pub pedalled: bool,
    pub releasing: bool,
    pub energy: f32,
}

impl Status {
    pub fn started(note: u8) -> Self {
        Status { active: true, note, held: true, pedalled: false, releasing: false, energy: 1.0 }
    }
    /// The player has let go for good. Returns false if it already had.
    pub fn release(&mut self) -> bool {
        self.held = false;
        self.pedalled = false;
        !std::mem::replace(&mut self.releasing, true)
    }
}

pub trait Voice {
    fn status(&self) -> &Status;
    fn status_mut(&mut self) -> &mut Status;
    /// A new note silences others of its group, as closing a hi-hat does.
    fn group(&self, note: u8) -> u8 { note }
    fn strike(&mut self, note: u8, velocity: f32, settings: &Settings, sr: f32);
    /// Stop the note as the instrument would. `softness` above 1 is slower.
    fn damp(&mut self, softness: f32, sr: f32);
    /// Plain fade, for stolen or replaced notes.
    fn fade(&mut self, seconds: f32, sr: f32);
    /// Adds this voice into `left` / `right`.
    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]);
}

/// A set of voices, whatever their type.
pub trait Playable {
    fn note_on(&mut self, note: u8, velocity: f32, settings: &Settings);
    fn note_off(&mut self, note: u8, sustain: bool);
    fn pedal_up(&mut self);
    fn fade_all(&mut self, seconds: f32);
    fn active(&self) -> usize;
    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]);
}

pub struct Pool<V> {
    voices: Vec<V>,
    sr: f32,
}

impl<V: Voice> Pool<V> {
    pub fn new(count: usize, sr: f32, make: impl Fn(u32) -> V) -> Self {
        Pool { voices: (0..count as u32).map(make).collect(), sr }
    }

    fn sounding(&mut self) -> impl Iterator<Item = &mut V> {
        self.voices.iter_mut().filter(|v| v.status().active)
    }
}

impl<V: Voice> Playable for Pool<V> {
    fn note_on(&mut self, note: u8, velocity: f32, settings: &Settings) {
        let sr = self.sr;
        for v in self.sounding().filter(|v| v.group(v.status().note) == v.group(note)) {
            v.fade(0.08, sr);
        }
        // Prefer a free voice, then the quietest one already fading, then the quietest.
        let rank = |v: &V| {
            let s = v.status();
            (if !s.active { 0 } else if s.releasing { 1 } else { 2 }, s.energy)
        };
        let slot = self.voices.iter_mut().min_by(|a, b| {
            let (x, y) = (rank(a), rank(b));
            x.0.cmp(&y.0).then(x.1.total_cmp(&y.1))
        });
        if let Some(v) = slot {
            v.strike(note, velocity, settings, sr);
        }
    }

    fn note_off(&mut self, note: u8, sustain: bool) {
        let sr = self.sr;
        for v in self.sounding().filter(|v| v.status().held && v.status().note == note) {
            if sustain {
                v.status_mut().held = false;
                v.status_mut().pedalled = true;
            } else {
                v.damp(1.0, sr);
            }
        }
    }

    fn pedal_up(&mut self) {
        let sr = self.sr;
        for v in self.sounding().filter(|v| v.status().pedalled) {
            v.damp(PEDAL_SOFTNESS, sr);
        }
    }

    fn fade_all(&mut self, seconds: f32) {
        let sr = self.sr;
        self.sounding().for_each(|v| v.fade(seconds, sr));
    }

    fn active(&self) -> usize {
        self.voices.iter().filter(|v| v.status().active).count()
    }

    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        self.sounding().for_each(|v| v.render(controls, settings, left, right));
    }
}

/// Repeatable pseudo-random value in -1..1. Real strings are never perfectly
/// regular, and each key should keep its own character every time it is played.
pub fn variation(note: u8, index: usize, salt: u32) -> f32 {
    let mut h = (note as u32) << 16 ^ (index as u32) << 4 ^ salt;
    h = (h ^ h >> 15).wrapping_mul(0x85EB_CA6B);
    h = (h ^ h >> 13).wrapping_mul(0xC2B2_AE35);
    (h ^ h >> 16) as i32 as f32 / 2_147_483_648.0
}

pub fn note_hz(note: u8) -> f32 {
    440.0 * 2f32.powf((note as f32 - 69.0) / 12.0)
}

/// Small, fast noise source.
#[derive(Clone, Copy)]
pub struct Rng(u32);

impl Rng {
    pub fn new(seed: u32) -> Self { Rng(0x2545_F491 ^ (seed + 1).wrapping_mul(0x9E37_79B9)) }
    /// Uniform in -1..1.
    pub fn next(&mut self) -> f32 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 17;
        self.0 ^= self.0 << 5;
        self.0 as i32 as f32 / 2_147_483_648.0
    }
}

/// How far vibrato has set in: the hand or breath settles before it moves.
pub fn vibrato_onset(age: f32) -> f32 {
    let x = ((age - 0.12) / 0.40).clamp(0.0, 1.0);
    x * x * (3.0 - 2.0 * x)
}

pub fn one_pole(hz: f32, sr: f32) -> f32 {
    1.0 - (-std::f32::consts::TAU * hz.min(sr * 0.4) / sr).exp()
}

/// Per-sample factor for an exponential fade.
pub fn decay(seconds: f32, sr: f32) -> f32 { (-1.0 / (seconds * sr)).exp() }

/// Equal-power position for a note, low keys left and high keys right.
pub fn key_pan(note: u8, width: f32) -> [f32; 2] {
    let x = 0.5 + ((note as f32 - 62.0) / 36.0).clamp(-1.0, 1.0) * width * 0.5;
    let a = x * std::f32::consts::FRAC_PI_2;
    [a.cos(), a.sin()]
}
