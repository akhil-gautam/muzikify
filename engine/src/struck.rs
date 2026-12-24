//! Struck bars, bells, tines and tuned skins: a handful of ringing modes.

use crate::voice::{decay, key_pan, note_hz, variation, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::TAU;

const MODES: usize = 8;

// Settings slots.
const MALLET: usize = 0;
const TECHNIQUE: usize = 1;
pub const MOTOR: usize = 2;
const RESONATORS: usize = 3;
const POSITION: usize = 4;
const BEND: usize = 5;
const BARK: usize = 6;
const BELL: usize = 7;
pub const CHORUS: usize = 8;
pub const MOTOR_SPEED: usize = 9;
const ROLL: f32 = 1.0;
const DEAD: f32 = 2.0;
const BOWED: f32 = 3.0;

pub struct StruckSpec {
    /// Pitch relative to the note, strength, and ring time relative to the first.
    pub modes: &'static [(f32, f32, f32)],
    /// Ring time (-60 dB) at middle C and how fast it shrinks per semitone.
    pub ring: f32,
    pub ring_fall: f32,
    /// Treble excited by the softest and hardest mallet.
    pub mallet: (f32, f32),
    /// Knock of the mallet: level, brightness, length.
    pub knock: (f32, f32, f32),
    /// Time to stop when released. None rings on regardless.
    pub stop: Option<f32>,
    pub attack: f32,
    pub width: f32,
}

const BAR: StruckSpec = StruckSpec {
    modes: &[(1.0, 1.0, 1.0)], ring: 2.0, ring_fall: 0.03, mallet: (500.0, 6000.0),
    knock: (0.10, 1500.0, 0.008), stop: None, attack: 0.001, width: 0.5,
};
pub static MARIMBA: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (3.93, 0.32, 0.25), (9.6, 0.14, 0.10), (16.0, 0.05, 0.05)], ring: 1.5, ring_fall: 0.038, mallet: (450.0, 3800.0), knock: (0.16, 700.0, 0.010), ..BAR };
pub static XYLOPHONE: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (3.0, 0.55, 0.45), (6.1, 0.35, 0.25), (10.2, 0.16, 0.15)], ring: 0.95, ring_fall: 0.022, mallet: (1800.0, 9000.0), knock: (0.24, 2600.0, 0.006), ..BAR };
pub static VIBRAPHONE: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (4.0, 0.28, 0.35), (10.1, 0.12, 0.12), (17.0, 0.04, 0.06)], ring: 8.0, ring_fall: 0.022, mallet: (700.0, 5500.0), knock: (0.06, 1200.0, 0.007), stop: Some(0.12), ..BAR };
pub static GLOCKENSPIEL: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.76, 0.45, 0.5), (5.40, 0.28, 0.3), (8.93, 0.12, 0.2)], ring: 7.0, ring_fall: 0.018, mallet: (3500.0, 15000.0), knock: (0.10, 5000.0, 0.004), stop: Some(0.7), ..BAR };
pub static CELESTA: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.0, 0.10, 0.6), (4.02, 0.24, 0.35), (10.0, 0.05, 0.15)], ring: 3.2, ring_fall: 0.020, mallet: (900.0, 6000.0), knock: (0.09, 1300.0, 0.010), stop: Some(0.12), ..BAR };
pub static TUBULAR_BELLS: StruckSpec = StruckSpec { modes: &[(0.5, 0.18, 1.2), (1.0, 0.75, 1.0), (1.506, 0.55, 0.85), (2.0, 0.85, 0.75), (2.62, 0.45, 0.55), (3.30, 0.40, 0.42), (4.05, 0.25, 0.32), (5.60, 0.15, 0.20)], ring: 9.0, ring_fall: 0.015, mallet: (900.0, 7000.0), knock: (0.10, 2500.0, 0.008), stop: Some(0.35), ..BAR };
pub static KALIMBA: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.0, 0.08, 0.6), (5.8, 0.20, 0.18), (12.6, 0.08, 0.08)], ring: 2.2, ring_fall: 0.024, mallet: (700.0, 6000.0), knock: (0.20, 900.0, 0.012), ..BAR };
pub static STEELPAN: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.003, 0.70, 0.75), (2.99, 0.32, 0.5), (4.02, 0.26, 0.42), (5.1, 0.14, 0.3), (6.3, 0.09, 0.2)], ring: 1.9, ring_fall: 0.018, mallet: (700.0, 5500.0), knock: (0.10, 1600.0, 0.008), attack: 0.004, ..BAR };
pub static HANDPAN: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.0, 0.55, 0.75), (2.996, 0.32, 0.6), (4.1, 0.08, 0.3), (5.5, 0.06, 0.2)], ring: 4.5, ring_fall: 0.018, mallet: (500.0, 3800.0), knock: (0.14, 700.0, 0.012), attack: 0.003, ..BAR };
pub static MUSIC_BOX: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.0, 0.12, 0.7), (6.27, 0.30, 0.35), (17.5, 0.06, 0.1)], ring: 3.0, ring_fall: 0.015, mallet: (2500.0, 12000.0), knock: (0.12, 4000.0, 0.004), ..BAR };
pub static TIMPANI: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (1.504, 0.62, 0.85), (1.98, 0.42, 0.7), (2.44, 0.26, 0.55), (2.90, 0.15, 0.45), (0.64, 0.35, 0.12), (3.6, 0.10, 0.2)], ring: 2.6, ring_fall: 0.022, mallet: (220.0, 1700.0), knock: (0.50, 320.0, 0.022), stop: Some(0.20), attack: 0.002, width: 0.2 };
pub static ELECTRIC_PIANO: StruckSpec = StruckSpec { modes: &[(1.0, 1.0, 1.0), (2.0, 0.10, 0.6), (3.0, 0.05, 0.5), (7.11, 0.30, 0.13), (13.7, 0.05, 0.05)], ring: 8.0, ring_fall: 0.026, mallet: (900.0, 6500.0), knock: (0.07, 700.0, 0.010), stop: Some(0.055), attack: 0.0015, width: 0.4 };

pub struct Struck {
    spec: &'static StruckSpec,
    status: Status,
    re: [f32; MODES],
    im: [f32; MODES],
    hz: [f32; MODES],
    fall: [f32; MODES],
    kick: [f32; MODES],
    turn: [[f32; 2]; MODES],
    count: usize,
    pan: [f32; 2],
    attack: f32,
    attack_inc: f32,
    gain: f32,
    gain_mul: f32,
    knock: f32,
    knock_start: f32,
    knock_mul: f32,
    knock_lp: f32,
    knock_coef: f32,
    technique: f32,
    until_roll: f32,
    age: f32,
    bend: f32,
    scale: f32,
    rng: Rng,
}

impl Struck {
    pub fn new(spec: &'static StruckSpec, seed: u32) -> Self {
        Struck {
            spec, status: Status::default(), re: [0.0; MODES], im: [0.0; MODES], hz: [0.0; MODES], fall: [0.0; MODES],
            kick: [0.0; MODES], turn: [[0.0; 2]; MODES], count: 0, pan: [0.7; 2], attack: 1.0, attack_inc: 1.0,
            gain: 1.0, gain_mul: 1.0, knock: 0.0, knock_start: 0.0, knock_mul: 0.0, knock_lp: 0.0, knock_coef: 0.0,
            technique: 0.0, until_roll: 0.0, age: 0.0, bend: 0.0, scale: 1.0, rng: Rng::new(seed),
        }
    }

    fn set_turns(&mut self, ratio: f32, sr: f32) {
        for i in 0..self.count {
            let w = TAU * (self.hz[i] * ratio).min(sr * 0.45) / sr;
            self.turn[i] = [self.fall[i] * w.cos(), self.fall[i] * w.sin()];
        }
    }
}

impl Voice for Struck {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, s: &Settings, sr: f32) {
        let spec = self.spec;
        let vel = velocity.clamp(0.01, 1.0);
        let hz = note_hz(note);
        self.status = Status::started(note);
        self.technique = s[TECHNIQUE];
        let mut ring = spec.ring * (-(note as f32 - 60.0) * spec.ring_fall).exp();
        if self.technique == DEAD { ring = ring.min(0.18); }
        // Tubes under the bars take the fundamental's energy and radiate it.
        ring *= 1.25 - 0.5 * s[RESONATORS];
        let hardness = (s[MALLET] * 0.75 + vel * 0.35).min(1.1);
        let cutoff = spec.mallet.0 * (spec.mallet.1 / spec.mallet.0).powf(hardness) + hz;

        self.count = 0;
        let mut power = 0.0;
        for (i, &(ratio, level, length)) in spec.modes.iter().enumerate() {
            let f = hz * ratio * if i == 0 { 1.0 } else { 1.0 + 0.004 * variation(note, i, 41) };
            if f > (sr * 0.45).min(18_000.0) || (self.technique == BOWED && i > 1) { continue; }
            let x = f / cutoff;
            let mut a = level / (1.0 + x * x);
            if i == 0 { a *= 0.6 + 0.8 * s[RESONATORS]; }
            // Striking nearer the edge or a node trades low modes for high ones.
            // Hard mallets leave the bar sooner, so they smother fewer high modes.
            else { a *= 4f32.powf(2.0 * s[POSITION] - 1.0) * 2.5f32.powf(2.0 * s[MALLET] - 1.0); }
            if ratio > 6.0 && ratio < 8.0 { a *= 2.0 * s[BELL]; }
            power += a * a;
            let c = self.count;
            self.hz[c] = f;
            self.kick[c] = a;
            self.fall[c] = if self.technique == BOWED { 1.0 } else { decay(ring * length / 6.91, sr) };
            self.re[c] = a;
            self.im[c] = 0.0;
            self.count += 1;
        }
        let level = 0.24 * vel.powf(1.4) / power.sqrt().max(1e-6);
        for i in 0..self.count {
            self.kick[i] *= level;
            self.re[i] = self.kick[i];
        }
        self.bend = s[BEND];
        self.set_turns(1.0, sr);
        self.pan = key_pan(note, spec.width);
        self.attack = 0.0;
        self.attack_inc = 1.0 / (sr * if self.technique == BOWED { 0.35 } else { spec.attack });
        self.gain = 1.0;
        self.gain_mul = 1.0;
        self.knock_start = if self.technique == BOWED { 0.0 } else { spec.knock.0 * vel * vel * (0.6 + 0.8 * s[MALLET]) };
        self.knock = self.knock_start;
        self.knock_mul = decay(spec.knock.2, sr);
        self.knock_lp = 0.0;
        self.knock_coef = crate::voice::one_pole(spec.knock.1 * (0.5 + s[MALLET]), sr);
        self.until_roll = 0.08;
        self.age = 0.0;
        // What the pickup's curve does depends on how hard this note swings.
        self.scale = 0.24;
    }

    fn damp(&mut self, softness: f32, sr: f32) {
        let stop = match (self.spec.stop, self.technique) {
            (Some(seconds), _) => seconds,
            (None, t) if t == BOWED => 0.3,
            // Nothing touches the bars, but a roll does end.
            (None, _) => {
                self.status.held = false;
                self.status.pedalled = false;
                return;
            }
        };
        if self.status.release() {
            for i in 0..self.count {
                let d = decay(stop * softness / (1.0 + self.hz[i] / 3000.0), sr);
                self.fall[i] *= d;
            }
            self.set_turns(1.0, sr);
        }
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = decay(seconds, sr);
    }

    fn render(&mut self, controls: &Controls, s: &Settings, left: &mut [f32], right: &mut [f32]) {
        let sr = controls.sr;
        let seconds = left.len() as f32 / sr;
        self.age += seconds;
        if self.bend > 0.0 && self.age < 0.6 {
            // The pedal is still tightening the skin as the drum speaks.
            self.set_turns(2f32.powf(-400.0 * self.bend * (-self.age / 0.10).exp() / 1200.0), sr);
        }
        if self.technique == ROLL && (self.status.held || self.status.pedalled) {
            self.until_roll -= seconds;
            if self.until_roll <= 0.0 {
                self.until_roll = 0.068 + 0.008 * self.rng.next();
                let strength = 0.55 + 0.12 * self.rng.next();
                for i in 0..self.count {
                    self.re[i] = self.re[i] * 0.6 + self.kick[i] * strength;
                    self.im[i] *= 0.6;
                }
                self.knock = self.knock_start * 0.6;
            }
        }
        let bark = s[BARK] * 2.2 / self.scale;
        let mut energy = 0.0;
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let mut y = 0.0;
            for i in 0..self.count {
                let [c, d] = self.turn[i];
                let x = self.re[i] * c - self.im[i] * d;
                self.im[i] = self.re[i] * d + self.im[i] * c;
                self.re[i] = x;
                y += self.im[i];
            }
            self.knock_lp += self.knock_coef * (self.rng.next() * self.knock - self.knock_lp);
            self.knock *= self.knock_mul;
            self.attack = (self.attack + self.attack_inc).min(1.0);
            self.gain *= self.gain_mul;
            // A tine swinging past its pickup is heard unevenly, which growls when hit hard.
            if bark > 0.0 { y = (y + bark * y * y) / (1.0 + bark * 0.5 * y.abs()); }
            y = (y + self.knock_lp) * self.attack * self.gain;
            energy += y * y;
            *l += y * self.pan[0];
            *r += y * self.pan[1];
        }
        self.status.energy = (energy / left.len() as f32).max(self.status.energy.min(0.1) * 0.9);
        if self.status.energy < 1e-11 {
            self.status.active = false;
        }
    }
}
