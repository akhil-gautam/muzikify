//! Steady tones: woodwind, brass, reeds, organs and singing voices.
//!
//! Each note is a sum of harmonics. What makes a flute, a trumpet or a singer
//! is which harmonics are strong, how that changes with effort, the breath
//! around them and the way they start.

use crate::voice::{note_hz, one_pole, variation, vibrato_onset, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::TAU;

const HARMONICS: usize = 64;
const MAX_BANKS: usize = 5;

// Settings slots for blown instruments.
const TECHNIQUE: usize = 0;
const BREATH: usize = 1;
pub const VIBRATO: usize = 2;
const VIBRATO_SPEED: usize = 3;
const BRIGHTNESS: usize = 4;
const MUTE: usize = 5;
const SLIDE: usize = 6;
const TONGUE: usize = 7;
const FLUTTER: f32 = 1.0;
const GROWL: f32 = 2.0;
// Choir.
const VOWEL: usize = 0;
const SIZE: usize = 3;
const SINGERS: usize = 4;
// Pipe organ stops are slots 0 to 6.
const TREMULANT: usize = 7;
// Tonewheel drawbars are slots 0 to 8.
const PERCUSSION: usize = 9;
// Accordion.
const REGISTER: usize = 0;
const MUSETTE: usize = 1;
const BELLOWS_SHAKE: usize = 2;

#[derive(Clone, Copy, PartialEq)]
pub enum Kind { Blown, PipeOrgan, Tonewheel, Accordion, Choir }

pub struct ToneSpec {
    pub kind: Kind,
    /// How quickly harmonics weaken: the nth has strength n^-tilt.
    pub tilt: f32,
    /// Strength of even harmonics. A closed tube, like a clarinet, has few.
    pub even: f32,
    /// Where the treble rolls off when played softly and loudly.
    pub cutoff: (f32, f32),
    pub slope: i32,
    /// Fixed resonances: frequency, width in octaves, gain.
    pub formants: &'static [(f32, f32, f32)],
    pub breath: f32,
    /// Burst of air or tongue noise at the start.
    pub chiff: f32,
    /// Attack time constant when gentle, and what a firm attack removes.
    pub attack: (f32, f32),
    pub release: f32,
    pub vibrato_cents: f32,
    /// How much vibrato is in the loudness.
    pub vibrato_swell: f32,
    /// How flat the note starts, in cents.
    pub scoop: f32,
}

const WIND: ToneSpec = ToneSpec {
    kind: Kind::Blown, tilt: 1.0, even: 1.0, cutoff: (1200.0, 5000.0), slope: 1, formants: &[],
    breath: 0.02, chiff: 0.05, attack: (0.024, 0.016), release: 0.030, vibrato_cents: 22.0, vibrato_swell: 0.15, scoop: 18.0,
};
pub static FLUTE: ToneSpec = ToneSpec { tilt: 1.7, cutoff: (900.0, 3200.0), slope: 2, breath: 0.10, chiff: 0.22, attack: (0.032, 0.018), vibrato_swell: 0.35, ..WIND };
pub static PICCOLO: ToneSpec = ToneSpec { tilt: 1.9, cutoff: (2200.0, 6000.0), slope: 2, breath: 0.08, chiff: 0.16, attack: (0.022, 0.012), vibrato_swell: 0.30, ..WIND };
pub static RECORDER: ToneSpec = ToneSpec { tilt: 2.1, even: 0.45, cutoff: (1800.0, 3800.0), slope: 2, breath: 0.05, chiff: 0.30, attack: (0.014, 0.008), vibrato_cents: 14.0, vibrato_swell: 0.30, scoop: 30.0, ..WIND };
pub static PAN_FLUTE: ToneSpec = ToneSpec { tilt: 2.2, even: 0.22, cutoff: (900.0, 2600.0), slope: 2, breath: 0.30, chiff: 0.65, attack: (0.026, 0.014), vibrato_swell: 0.40, scoop: 45.0, ..WIND };
pub static CLARINET: ToneSpec = ToneSpec { tilt: 0.75, even: 0.10, cutoff: (900.0, 3000.0), slope: 2, formants: &[(1500.0, 0.8, 0.8)], breath: 0.012, chiff: 0.03, vibrato_cents: 14.0, ..WIND };
pub static OBOE: ToneSpec = ToneSpec { tilt: 0.55, cutoff: (1900.0, 4200.0), slope: 2, formants: &[(1150.0, 0.45, 2.6), (2900.0, 0.40, 1.8)], breath: 0.010, chiff: 0.04, vibrato_cents: 24.0, ..WIND };
pub static ENGLISH_HORN: ToneSpec = ToneSpec { tilt: 0.65, cutoff: (1400.0, 3200.0), slope: 2, formants: &[(930.0, 0.45, 2.6), (2300.0, 0.40, 1.2)], breath: 0.012, chiff: 0.03, vibrato_cents: 24.0, ..WIND };
pub static BASSOON: ToneSpec = ToneSpec { tilt: 0.60, cutoff: (800.0, 2300.0), slope: 2, formants: &[(470.0, 0.45, 2.8), (1200.0, 0.45, 1.1)], breath: 0.012, chiff: 0.05, attack: (0.028, 0.016), vibrato_cents: 16.0, ..WIND };
pub static ALTO_SAX: ToneSpec = ToneSpec { tilt: 0.70, cutoff: (1100.0, 4600.0), slope: 1, formants: &[(900.0, 0.8, 1.5), (2600.0, 0.6, 0.9)], breath: 0.045, chiff: 0.10, vibrato_cents: 32.0, scoop: 40.0, ..WIND };
pub static TENOR_SAX: ToneSpec = ToneSpec { cutoff: (800.0, 3800.0), formants: &[(620.0, 0.8, 1.6), (1900.0, 0.6, 1.0)], breath: 0.065, ..ALTO_SAX };
const BRASS: ToneSpec = ToneSpec { tilt: 0.25, slope: 3, breath: 0.008, chiff: 0.03, attack: (0.034, 0.024), vibrato_cents: 18.0, vibrato_swell: 0.10, scoop: 55.0, ..WIND };
pub static TRUMPET: ToneSpec = ToneSpec { cutoff: (900.0, 6200.0), formants: &[(1250.0, 0.8, 1.4)], ..BRASS };
pub static TROMBONE: ToneSpec = ToneSpec { cutoff: (450.0, 3900.0), formants: &[(560.0, 0.7, 1.2)], attack: (0.040, 0.027), ..BRASS };
pub static FRENCH_HORN: ToneSpec = ToneSpec { tilt: 0.45, cutoff: (330.0, 2200.0), formants: &[(380.0, 0.6, 1.4)], attack: (0.046, 0.028), release: 0.038, ..BRASS };
pub static TUBA: ToneSpec = ToneSpec { tilt: 0.45, cutoff: (220.0, 1300.0), formants: &[(240.0, 0.7, 1.2)], attack: (0.050, 0.030), vibrato_cents: 10.0, ..BRASS };
pub static BANSURI: ToneSpec = ToneSpec { tilt: 1.75, cutoff: (800.0, 2700.0), slope: 2, breath: 0.17, chiff: 0.28, attack: (0.040, 0.020), vibrato_cents: 26.0, vibrato_swell: 0.35, scoop: 50.0, ..WIND };
pub static SHAKUHACHI: ToneSpec = ToneSpec { tilt: 1.6, even: 0.7, cutoff: (800.0, 3000.0), slope: 2, breath: 0.34, chiff: 0.75, attack: (0.050, 0.030), vibrato_cents: 38.0, vibrato_swell: 0.50, scoop: 90.0, ..WIND };
pub static DUDUK: ToneSpec = ToneSpec { tilt: 0.85, even: 0.55, cutoff: (650.0, 1900.0), slope: 2, formants: &[(520.0, 0.5, 1.8)], breath: 0.05, chiff: 0.05, attack: (0.055, 0.025), vibrato_cents: 30.0, vibrato_swell: 0.30, scoop: 60.0, ..WIND };
pub static HARMONICA: ToneSpec = ToneSpec { tilt: 0.55, cutoff: (1700.0, 4800.0), slope: 1, formants: &[(1700.0, 0.7, 1.4)], breath: 0.03, chiff: 0.05, attack: (0.020, 0.012), vibrato_cents: 12.0, vibrato_swell: 0.65, scoop: 35.0, ..WIND };
pub static THEREMIN: ToneSpec = ToneSpec { tilt: 2.3, cutoff: (2500.0, 4000.0), slope: 2, breath: 0.0, chiff: 0.0, attack: (0.045, 0.020), release: 0.045, vibrato_cents: 55.0, scoop: 0.0, ..WIND };
pub static PIPE_ORGAN: ToneSpec = ToneSpec { kind: Kind::PipeOrgan, breath: 0.012, chiff: 0.10, attack: (0.016, 0.0), release: 0.030, scoop: 6.0, vibrato_cents: 0.0, vibrato_swell: 0.0, ..WIND };
pub static TONEWHEEL: ToneSpec = ToneSpec { kind: Kind::Tonewheel, breath: 0.0, chiff: 0.22, attack: (0.0015, 0.0), release: 0.004, scoop: 0.0, vibrato_cents: 0.0, vibrato_swell: 0.0, ..WIND };
pub static ACCORDION: ToneSpec = ToneSpec { kind: Kind::Accordion, breath: 0.012, chiff: 0.04, attack: (0.022, 0.010), release: 0.022, scoop: 10.0, vibrato_cents: 0.0, vibrato_swell: 0.0, ..WIND };
pub static CHOIR: ToneSpec = ToneSpec { kind: Kind::Choir, breath: 0.035, chiff: 0.02, attack: (0.075, 0.035), release: 0.065, scoop: 45.0, vibrato_cents: 28.0, vibrato_swell: 0.12, ..WIND };

/// One player, pipe rank, reed or singer.
#[derive(Clone, Copy, Default)]
struct Bank {
    cos: f32,
    sin: f32,
    cents: f32,
    drift: f32,
    vibrato_phase: f32,
    vibrato_variation: f32,
    pan: [f32; 2],
}

pub struct Tone {
    spec: &'static ToneSpec,
    status: Status,
    /// Frequency of harmonic 1. Organs use half the pitch, to reach 16' stops.
    base: f32,
    effort: f32,
    age: f32,
    banks: [Bank; MAX_BANKS],
    bank_count: usize,
    shape: [f32; HARMONICS],
    amps: [f32; HARMONICS],
    count: usize,
    norm: f32,
    refresh: u32,
    target: f32,
    bow: f32,
    env: f32,
    speed: f32,
    gain: f32,
    gain_mul: f32,
    noise: [f32; 2],
    rng: Rng,
}

fn formant(f: f32, (hz, width, gain): (f32, f32, f32)) -> f32 {
    let x = (f / hz).log2() / width;
    gain * (-x * x).exp()
}

/// What a mute in the bell does to each frequency.
fn mute(kind: f32, f: f32) -> f32 {
    match kind as u32 {
        1 => f * f / (f * f + 900.0 * 900.0) * 1.3 + formant(f, (1900.0, 0.7, 1.2)), // straight
        2 => 0.25 + formant(f, (950.0, 0.7, 0.9)) - 0.2 * f / (f + 3000.0),          // cup
        3 => 0.04 + formant(f, (1600.0, 0.35, 1.6)) + formant(f, (3200.0, 0.4, 0.8)), // harmon
        4 => 0.10 + formant(f, (2600.0, 0.9, 1.6)) + formant(f, (700.0, 0.5, 0.4)),   // hand-stopped horn
        _ => 1.0,
    }
}

/// Formants of sung vowels: frequency and gain.
const VOWELS: [[(f32, f32); 4]; 5] = [
    [(800.0, 1.0), (1150.0, 0.55), (2900.0, 0.12), (3900.0, 0.08)], // ah
    [(480.0, 1.0), (1750.0, 0.30), (2600.0, 0.16), (3600.0, 0.08)], // eh
    [(330.0, 1.0), (2300.0, 0.18), (3000.0, 0.16), (3800.0, 0.08)], // ee
    [(450.0, 1.0), (800.0, 0.45), (2830.0, 0.08), (3800.0, 0.05)],  // oh
    [(340.0, 1.0), (700.0, 0.22), (2700.0, 0.04), (3500.0, 0.02)],  // oo
];

impl Tone {
    pub fn new(spec: &'static ToneSpec, seed: u32) -> Self {
        Tone {
            spec, status: Status::default(), base: 440.0, effort: 0.5, age: 0.0,
            banks: [Bank::default(); MAX_BANKS], bank_count: 1,
            shape: [0.0; HARMONICS], amps: [0.0; HARMONICS], count: 1, norm: 1.0, refresh: 0,
            target: 0.0, bow: 0.0, env: 0.0, speed: 0.0, gain: 1.0, gain_mul: 1.0,
            noise: [0.0; 2], rng: Rng::new(seed),
        }
    }

    /// The part of each harmonic's strength that does not depend on effort.
    fn set_shape(&mut self, s: &Settings) {
        let spec = self.spec;
        self.shape = [0.0; HARMONICS];
        // Adds a rank of pipes or reeds sounding at `at` times the base.
        let mut rank = |at: usize, level: f32, strength: &dyn Fn(f32) -> f32| {
            let mut n = 1;
            while level > 0.0 && n * at <= HARMONICS {
                self.shape[n * at - 1] += level * strength(n as f32);
                n += 1;
            }
        };
        match spec.kind {
            Kind::Blown => {
                for n in 1..=self.count {
                    let f = self.base * n as f32;
                    let parity = if n % 2 == 0 { spec.even + (1.0 - spec.even) * (n as f32 / 24.0).min(1.0) } else { 1.0 };
                    let resonance = if spec.formants.is_empty() { 1.0 } else {
                        0.35 + spec.formants.iter().map(|&p| formant(f, p)).sum::<f32>()
                    };
                    self.shape[n - 1] = (n as f32).powf(0.5 * (2.0 * s[BRIGHTNESS] - 1.0) - spec.tilt) * parity * resonance * mute(s[MUTE], f);
                }
            }
            Kind::PipeOrgan => {
                let principal = |n: f32| n.powf(-1.15) * (-n * 0.10).exp();
                let stopped = |n: f32| if n as u32 % 2 == 1 { n.powf(-2.2) } else { 0.03 / n };
                rank(1, s[0] * 0.9, &stopped); // Bourdon 16'
                rank(2, s[1], &principal); // Principal 8'
                rank(2, s[2] * 0.9, &stopped); // Flute 8'
                rank(4, s[3] * 0.6, &principal); // Octave 4'
                rank(8, s[4] * 0.40, &principal); // Fifteenth 2'
                for at in [12, 16, 24] { rank(at, s[5] * 0.22, &principal); } // Mixture
                rank(2, s[6] * 0.75, &|n| n.powf(-0.45) * (-n * 0.07).exp()); // Trumpet 8'
            }
            Kind::Tonewheel => {
                for (i, at) in [1, 3, 2, 4, 6, 8, 10, 12, 16].into_iter().enumerate() {
                    rank(at, s[i] * s[i], &|n| if n == 1.0 { 1.0 } else if n == 2.0 { 0.015 } else { 0.0 });
                }
            }
            Kind::Accordion => {
                let (base, bright) = (self.base, 1.0 + 2.0 * s[BRIGHTNESS]);
                let reed = |at: f32| move |n: f32| {
                    let f = base * at * n;
                    n.powf(-0.7) * (0.5 + formant(f, (1300.0, 0.9, 1.0))) / (1.0 + (f / (1500.0 * bright)).powi(2))
                };
                let register = s[REGISTER] as u32; // clarinet, musette, bassoon, master
                if register != 2 { rank(2, 1.0, &reed(2.0)); }
                if register >= 2 { rank(1, 0.9, &reed(1.0)); }
                if register == 3 { rank(4, 0.6, &reed(4.0)); }
            }
            Kind::Choir => {
                let size = if s[SINGERS] > 0.0 { 0.84 } else { 1.0 }; // men have longer throats
                let vowel = &VOWELS[(s[VOWEL] as usize).min(4)];
                for n in 1..=self.count {
                    let f = self.base * n as f32;
                    let mouth: f32 = vowel.iter().map(|&(hz, g)| {
                        let x = (f - hz * size) / (75.0 + hz * 0.055);
                        g / (1.0 + x * x)
                    }).sum();
                    self.shape[n - 1] = (n as f32).powf(-0.55) * (mouth + 0.025 / (1.0 + f / 2000.0));
                }
            }
        }
    }

    /// Fills `out` with harmonic strengths at this much effort.
    fn spectrum(&self, effort: f32, s: &Settings, out: &mut [f32; HARMONICS]) {
        let spec = self.spec;
        if spec.kind == Kind::Blown {
            let bright = 3f32.powf(2.0 * s[BRIGHTNESS] - 1.0);
            let cutoff = (spec.cutoff.0 + (spec.cutoff.1 - spec.cutoff.0) * effort.powf(1.3)) * bright + 0.6 * self.base;
            for n in 0..self.count {
                let x = self.base * (n + 1) as f32 / cutoff;
                out[n] = self.shape[n] / (1.0 + x * x).powi(spec.slope);
            }
        } else {
            out[..self.count].copy_from_slice(&self.shape[..self.count]);
        }
    }

    fn banks_for(&self, s: &Settings) -> usize {
        match self.spec.kind {
            Kind::Choir => 1 + (s[SIZE] * 4.0).round() as usize,
            Kind::Accordion => if matches!(s[REGISTER] as u32, 1 | 3) { 3 } else { 1 },
            Kind::PipeOrgan => 2,
            _ => 1,
        }
    }
}

impl Voice for Tone {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, settings: &Settings, sr: f32) {
        let spec = self.spec;
        let keyed = matches!(spec.kind, Kind::PipeOrgan | Kind::Tonewheel);
        let vel = if keyed { 0.6 } else { velocity.clamp(0.01, 1.0) };
        self.status = Status::started(note);
        self.base = note_hz(note) * if matches!(spec.kind, Kind::PipeOrgan | Kind::Tonewheel | Kind::Accordion) { 0.5 } else { 1.0 };
        self.count = (((sr * 0.45).min(15_000.0) / self.base) as usize).clamp(1, HARMONICS);
        self.effort = vel;
        self.age = 0.0;

        self.bank_count = self.banks_for(settings);
        let each = 1.0 / (self.bank_count as f32).sqrt();
        for i in 0..self.bank_count {
            let seat = i as f32 / (self.bank_count - 1).max(1) as f32;
            let turn = if self.bank_count == 1 { 0.0 } else { 0.5 + 0.5 * self.rng.next() };
            let cents = match spec.kind {
                Kind::Choir if self.bank_count > 1 => 11.0 * variation(note, i, 31),
                Kind::Accordion => [0.0, 1.0, -1.0][i.min(2)] * (2.0 + 20.0 * settings[MUSETTE]),
                Kind::PipeOrgan => [-0.9, 0.9][i.min(1)],
                _ => 0.0,
            };
            self.banks[i] = Bank {
                cos: (turn * TAU).cos(), sin: (turn * TAU).sin(), cents, drift: 0.0, vibrato_phase: turn,
                vibrato_variation: self.rng.next() * if self.bank_count > 1 { 0.7 } else { 0.3 },
                pan: if self.bank_count == 1 { [1.0; 2] } else { [(1.3 - 0.85 * seat) * each, (0.45 + 0.85 * seat) * each] },
            };
        }

        // The group as a whole is centred on the note.
        let middle = self.banks[..self.bank_count].iter().map(|b| b.cents).sum::<f32>() / self.bank_count as f32;
        self.banks[..self.bank_count].iter_mut().for_each(|b| b.cents -= middle);

        self.set_shape(settings);
        self.refresh = 0;
        // Balance the keys: every note starts from the same power.
        let mut full = [0.0; HARMONICS];
        self.spectrum(vel, settings, &mut full);
        let power = full.iter().map(|a| a * a).sum::<f32>().sqrt();
        // An organ with more stops drawn really is louder.
        self.norm = if keyed { 0.30 } else if power > 0.0 { 1.0 / power } else { 0.0 };
        self.amps = [0.0; HARMONICS];

        self.target = 0.2 * vel.powf(1.2);
        self.bow = 0.0;
        self.env = 0.0;
        let tongue = if spec.kind == Kind::Blown || spec.kind == Kind::Choir { 3f32.powf(1.0 - 2.0 * settings[TONGUE]) } else { 1.0 };
        self.speed = 1.0 - (-1.0 / ((spec.attack.0 - spec.attack.1 * vel) * tongue * sr)).exp();
        self.gain = 1.0;
        self.gain_mul = 1.0;
        self.noise = [0.0; 2];
    }

    fn damp(&mut self, softness: f32, sr: f32) {
        if self.status.release() {
            self.target = 0.0;
            self.speed = 1.0 - (-1.0 / (self.spec.release * softness * sr)).exp();
        }
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = (-1.0 / (seconds * sr)).exp();
    }

    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        let spec = self.spec;
        let sr = controls.sr;
        let frames = left.len();
        let seconds = frames as f32 / sr;
        self.age += seconds;
        // Moving a control while a note sounds takes effect within 20 ms.
        self.refresh += 1;
        if self.refresh % 8 == 0 { self.set_shape(settings); }

        let blown = spec.kind == Kind::Blown;
        let sung = spec.kind == Kind::Choir;
        let vibrato = if blown || sung { vibrato_onset(self.age) * settings[VIBRATO] } else { 0.0 };
        let speed = if blown { 4.0 + 2.8 * settings[VIBRATO_SPEED] } else { 5.3 };
        let slide = if blown { settings[SLIDE] } else { 0.0 };
        let scoop = -spec.scoop * (-self.age / 0.022).exp() - 300.0 * slide * (-self.age / 0.06).exp();

        let mut lfo = 0.0;
        let mut steps = [(1.0f32, 0.0f32); MAX_BANKS];
        for i in 0..self.bank_count {
            let wobble = self.rng.next();
            let b = &mut self.banks[i];
            b.vibrato_phase = (b.vibrato_phase + (speed + b.vibrato_variation) * seconds).fract();
            let wave = (b.vibrato_phase * TAU).sin();
            if i == 0 { lfo = wave; }
            if blown || sung { b.drift += 0.03 * (wobble * 10.0 - b.drift); }
            let mut cents = b.cents + b.drift + wave * vibrato * spec.vibrato_cents + scoop;
            if spec.kind == Kind::PipeOrgan { cents += settings[TREMULANT] * 9.0 * (self.age * 5.8 * TAU).sin(); }
            let w = TAU * self.base * 2f32.powf(cents / 1200.0) / sr;
            steps[i] = (w.cos(), w.sin());
            // Undo rounding that would slowly change the loudness.
            let fix = 1.5 - 0.5 * (b.cos * b.cos + b.sin * b.sin);
            b.cos *= fix;
            b.sin *= fix;
        }

        let mut level = self.target * (1.0 + spec.vibrato_swell * vibrato * lfo * 0.6);
        if blown && settings[TECHNIQUE] == FLUTTER {
            level *= 0.62 + 0.45 * (self.age * 25.0 * TAU).sin();
        }
        if spec.kind == Kind::Accordion && settings[BELLOWS_SHAKE] > 0.0 {
            level *= 0.55 + 0.5 * (self.age * 7.5 * TAU).sin();
        }
        if spec.kind == Kind::PipeOrgan {
            level *= 1.0 + 0.14 * settings[TREMULANT] * (self.age * 5.8 * TAU).sin();
        }

        // Brilliance follows the effort of the moment, so notes open up as they swell.
        let push = (self.env / (0.2 * self.effort.powf(1.2))).clamp(0.0, 1.2);
        let mut want = [0.0; HARMONICS];
        self.spectrum(self.effort * (0.3 + 0.7 * push), settings, &mut want);
        if spec.kind == Kind::Tonewheel && settings[PERCUSSION] > 0.0 {
            want[5.min(self.count - 1)] += 1.3 * settings[PERCUSSION] * (-self.age / 0.18).exp();
        }
        let mut change = [0.0; HARMONICS];
        for n in 0..self.count {
            change[n] = (want[n] * self.norm - self.amps[n]) / frames as f32;
        }
        let groups = (self.count + 3) / 4;

        let growl = blown && settings[TECHNIQUE] == GROWL;
        let puff = spec.chiff * 6.0 * (-self.age / 0.025).exp() * (0.4 + self.effort);
        let air = if blown || sung {
            // From a clean studio tone to one that is half breath.
            let more = 2.0 * settings[BREATH] - 1.0;
            let usual = spec.breath * 5.0;
            (usual * 8f32.powf(more) + 0.5 * more.max(0.0).powi(2)).min(usual + 1.4) + puff * 2.6
        } else { (spec.breath + puff) * 2.6 };
        let hiss_hz = if spec.kind == Kind::Tonewheel { 5000.0 } else { (self.base * 2.5).clamp(700.0, 5000.0) };
        let (high, low) = (one_pole(hiss_hz * 1.6, sr), one_pole(hiss_hz * 0.5, sr));

        for s in 0..frames {
            let (mut l, mut r) = (0.0, 0.0);
            for b in 0..self.bank_count {
                let bank = &mut self.banks[b];
                let (c, d) = steps[b];
                (bank.cos, bank.sin) = (bank.cos * c - bank.sin * d, bank.cos * d + bank.sin * c);
                // Powers of the phasor are the harmonics; take them four at a time.
                let (c1, s1) = (bank.cos, bank.sin);
                let (c2, s2) = (c1 * c1 - s1 * s1, 2.0 * c1 * s1);
                let (c3, s3) = (c2 * c1 - s2 * s1, c2 * s1 + s2 * c1);
                let (c4, s4) = (c2 * c2 - s2 * s2, 2.0 * c2 * s2);
                let mut re = [c1, c2, c3, c4];
                let mut im = [s1, s2, s3, s4];
                let mut sum = [0.0f32; 4];
                let t = (s + 1) as f32;
                for g in 0..groups {
                    let at = g * 4;
                    for k in 0..4 {
                        sum[k] += (self.amps[at + k] + change[at + k] * t) * im[k];
                        let x = re[k] * c4 - im[k] * s4;
                        im[k] = re[k] * s4 + im[k] * c4;
                        re[k] = x;
                    }
                }
                let y = (sum[0] + sum[1]) + (sum[2] + sum[3]);
                l += y * bank.pan[0];
                r += y * bank.pan[1];
            }
            if growl {
                // Humming into the horn roughens every cycle.
                let rough = 0.72 + 0.42 * (self.banks[0].cos * 0.5 + self.rng.next() * 0.9);
                l *= rough;
                r *= rough;
            }
            self.noise[0] += high * (self.rng.next() - self.noise[0]);
            self.noise[1] += low * (self.noise[0] - self.noise[1]);
            let hiss = (self.noise[0] - self.noise[1]) * air;
            self.bow += self.speed * (level - self.bow);
            self.env += self.speed * (self.bow - self.env);
            self.gain *= self.gain_mul;
            let env = self.env * self.gain;
            left[s] += (l + hiss) * env;
            right[s] += (r + hiss) * env;
        }
        for n in 0..self.count { self.amps[n] += change[n] * frames as f32; }

        let loudness = self.env * self.gain;
        self.status.energy = loudness * loudness;
        if self.status.releasing && loudness < 3e-6 {
            self.status.active = false;
        }
    }
}
