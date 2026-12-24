//! Plucked and hammered strings.
//!
//! Waveguides stand for the string's two planes of vibration, or for the
//! strings of a doubled course. All strings then drive one shared body.

use crate::string::{Line, Pluck};
use crate::voice::{note_hz, variation, vibrato_onset, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::{PI, TAU};

// Settings slots. Not every instrument offers every one.
const POSITION: usize = 0;
const NAIL: usize = 1;
const TECHNIQUE: usize = 2;
const COURSE: usize = 3;
const PICKUP: usize = 4;
const BUZZ: usize = 5;
const BEND: usize = 6;
pub const VIBRATO: usize = 7;
pub const DRIVE: usize = 8;
pub const TONE: usize = 9;
pub const CHORUS: usize = 10;
pub const SYMPATHY: usize = 11;

const MUTED: f32 = 1.0;
const HARMONICS: f32 = 2.0;
const TREMOLO: f32 = 3.0;
const SLAP: f32 = 4.0;

pub struct PluckedSpec {
    /// Lowest string, ring time there (-60 dB), and how fast that shrinks per semitone.
    pub lowest: f32,
    pub ring: f32,
    pub ring_fall: f32,
    /// The same at 4 kHz.
    pub ring_high: f32,
    pub ring_high_fall: f32,
    /// Plucking point far from the bridge, and how far it moves towards it.
    pub position: (f32, f32),
    /// Sharpness of the gentlest pluck, and what a strong one adds.
    pub cutoff: (f32, f32),
    pub touch: f32,
    /// Time to stop when released, and extra for low strings.
    pub stop: (f32, f32),
    /// The second string: detuning in cents, relative ring, relative level.
    pub second: (f32, f32, f32),
    /// Notes below this are doubled an octave up in a double course, others in unison.
    pub octave_below: u8,
    /// Keyboards that pluck equally hard however they are struck.
    pub fixed_velocity: Option<f32>,
    pub electric: bool,
}

pub static CLASSICAL: PluckedSpec = PluckedSpec {
    lowest: 40.0, ring: 5.5, ring_fall: 0.03, ring_high: 0.55, ring_high_fall: 0.012,
    position: (0.30, 0.18), cutoff: (900.0, 4200.0), touch: 0.20, stop: (0.06, 0.07),
    second: (0.43, 0.5, 0.55), octave_below: 0, fixed_velocity: None, electric: false,
};
pub static STEEL: PluckedSpec = PluckedSpec { ring: 9.0, ring_fall: 0.028, ring_high: 1.5, ring_high_fall: 0.014, position: (0.26, 0.17), cutoff: (1900.0, 7500.0), second: (0.6, 0.6, 0.6), octave_below: 56, ..CLASSICAL };
pub static ELECTRIC: PluckedSpec = PluckedSpec { ring: 12.0, ring_fall: 0.025, ring_high: 1.7, position: (0.26, 0.17), cutoff: (2200.0, 7000.0), touch: 0.05, second: (0.3, 0.7, 0.4), electric: true, ..CLASSICAL };
pub static BASS: PluckedSpec = PluckedSpec { lowest: 28.0, ring: 11.0, ring_fall: 0.030, ring_high: 0.7, position: (0.24, 0.16), cutoff: (700.0, 3400.0), touch: 0.06, stop: (0.06, 0.08), second: (0.2, 0.7, 0.3), electric: true, ..CLASSICAL };
pub static HARP: PluckedSpec = PluckedSpec { lowest: 24.0, ring: 9.0, ring_fall: 0.024, ring_high: 0.8, ring_high_fall: 0.008, position: (0.44, 0.30), cutoff: (900.0, 4600.0), touch: 0.10, stop: (0.55, 0.5), second: (0.35, 0.55, 0.45), ..CLASSICAL };
pub static HARPSICHORD: PluckedSpec = PluckedSpec { lowest: 29.0, ring: 10.0, ring_fall: 0.030, ring_high: 2.2, ring_high_fall: 0.014, position: (0.22, 0.14), cutoff: (2600.0, 3200.0), touch: 0.12, stop: (0.05, 0.06), second: (0.5, 0.7, 0.4), octave_below: 127, fixed_velocity: Some(0.6), ..CLASSICAL };
pub static BANJO: PluckedSpec = PluckedSpec { lowest: 48.0, ring: 1.7, ring_fall: 0.018, ring_high: 0.6, position: (0.20, 0.13), cutoff: (2600.0, 8000.0), touch: 0.30, second: (0.6, 0.5, 0.5), ..CLASSICAL };
pub static UKULELE: PluckedSpec = PluckedSpec { lowest: 60.0, ring: 1.9, ring_fall: 0.022, ring_high: 0.40, cutoff: (1300.0, 4800.0), touch: 0.22, ..CLASSICAL };
pub static MANDOLIN: PluckedSpec = PluckedSpec { lowest: 55.0, ring: 3.2, ring_fall: 0.026, ring_high: 0.9, position: (0.20, 0.12), cutoff: (2600.0, 7500.0), touch: 0.22, second: (4.5, 0.95, 0.9), ..CLASSICAL };
pub static SITAR: PluckedSpec = PluckedSpec { lowest: 36.0, ring: 7.0, ring_fall: 0.024, ring_high: 1.6, position: (0.16, 0.10), cutoff: (2200.0, 7000.0), touch: 0.16, stop: (0.22, 0.10), second: (0.8, 0.6, 0.5), ..CLASSICAL };
pub static KOTO: PluckedSpec = PluckedSpec { lowest: 38.0, ring: 5.0, ring_fall: 0.028, ring_high: 0.9, position: (0.18, 0.12), cutoff: (1900.0, 6500.0), touch: 0.26, stop: (0.45, 0.2), second: (0.9, 0.5, 0.5), ..CLASSICAL };
pub static OUD: PluckedSpec = PluckedSpec { lowest: 36.0, ring: 3.4, ring_fall: 0.030, ring_high: 0.45, position: (0.24, 0.14), cutoff: (1300.0, 4600.0), touch: 0.32, second: (2.6, 0.9, 0.85), ..CLASSICAL };
pub static PIPA: PluckedSpec = PluckedSpec { lowest: 45.0, ring: 2.6, ring_fall: 0.024, ring_high: 0.8, position: (0.16, 0.10), cutoff: (2600.0, 7800.0), touch: 0.34, second: (0.7, 0.5, 0.5), ..CLASSICAL };
pub static SHAMISEN: PluckedSpec = PluckedSpec { lowest: 48.0, ring: 1.6, ring_fall: 0.022, ring_high: 0.6, position: (0.14, 0.08), cutoff: (2200.0, 7000.0), touch: 0.7, second: (0.8, 0.5, 0.5), ..CLASSICAL };
pub static DULCIMER: PluckedSpec = PluckedSpec { lowest: 48.0, ring: 6.0, ring_fall: 0.022, ring_high: 1.4, position: (0.14, 0.07), cutoff: (1500.0, 7000.0), touch: 0.28, stop: (0.9, 0.3), second: (3.0, 0.95, 0.9), ..CLASSICAL };

pub struct Plucked {
    spec: &'static PluckedSpec,
    status: Status,
    lines: [Line; 3],
    count: usize,
    plucks: [Pluck; 3],
    pan: [f32; 2],
    gain: f32,
    gain_mul: f32,
    attack: f32,
    attack_inc: f32,
    touch: f32,
    touch_start: f32,
    touch_mul: f32,
    touch_lp: f32,
    technique: f32,
    pickup: f32,
    until_repluck: f32,
    peak: f32,
    buzz_last: f32,
    age: f32,
    bend: f32,
    // Bends and vibrato change the pitch by playing the string back through a
    // delay whose length is moving, like a passing siren.
    tape: Vec<f32>,
    tape_pos: usize,
    tape_delay: f32,
    bend_delay: f32,
    vibrato_phase: f32,
    rng: Rng,
}

impl Plucked {
    pub fn new(spec: &'static PluckedSpec, seed: u32, sr: f32) -> Self {
        let rest = Pluck { hz: 440.0, ring: 1.0, ring_high: 0.5, position: 0.2, cutoff: 1000.0, level: 0.0 };
        Plucked {
            spec, status: Status::default(), lines: [Line::new(sr), Line::new(sr), Line::new(sr)], count: 2,
            plucks: [rest; 3], pan: [0.7; 2], gain: 1.0, gain_mul: 1.0, attack: 1.0, attack_inc: 0.0,
            touch: 0.0, touch_start: 0.0, touch_mul: 0.0, touch_lp: 0.0, technique: 0.0, pickup: 0.0, until_repluck: 0.0,
            peak: 0.0, buzz_last: 0.0, age: 0.0, bend: 0.0, tape: vec![0.0; (sr * 0.025) as usize], tape_pos: 0,
            tape_delay: 0.0, bend_delay: 0.0, vibrato_phase: 0.0, rng: Rng::new(seed),
        }
    }
}

impl Voice for Plucked {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, settings: &Settings, sr: f32) {
        let spec = self.spec;
        let vel = spec.fixed_velocity.unwrap_or(velocity).clamp(0.01, 1.0);
        let hz = note_hz(note);
        let key = note as f32;
        let above = key - spec.lowest;
        let ring = spec.ring * (-above * spec.ring_fall).exp() * (1.0 + 0.12 * variation(note, 0, 3));
        let ring_high = (spec.ring_high * (-above * spec.ring_high_fall).exp()).min(ring * 0.8);
        // The hand moves from the middle of the string (warm) to the bridge (thin, bright).
        let toward_bridge = settings[POSITION];
        let nail = settings[NAIL];
        let mut pluck = Pluck {
            hz, ring, ring_high,
            position: spec.position.0 - spec.position.1 * toward_bridge + 0.02 * variation(note, 1, 3),
            // A nail or pick lets go of the string far more sharply than flesh.
            cutoff: ((spec.cutoff.0 + spec.cutoff.1 * vel) * (0.45 + 1.1 * toward_bridge) + hz) * (1.0 + 1.2 * nail),
            level: 0.275 * vel.powf(1.4),
        };
        self.technique = settings[TECHNIQUE];
        let mut touch = spec.touch * (1.0 + 0.8 * nail);
        if self.technique == MUTED {
            // Side of the palm resting by the bridge: short, dark and thumpy.
            pluck.ring = (ring * 0.16).min(0.45);
            pluck.ring_high = 0.07;
            pluck.cutoff *= 0.6;
            pluck.level *= 1.25;
            touch *= 1.4;
        } else if self.technique == HARMONICS {
            // A finger touching the middle of the string leaves only the octave ringing.
            pluck.hz = hz * 2.0;
            pluck.cutoff = hz * 3.0;
            pluck.ring_high *= 0.7;
            pluck.level *= 0.9;
        } else if self.technique == SLAP {
            // The thumb drives the string against the frets.
            pluck.position = 0.07;
            pluck.cutoff = pluck.cutoff * 3.0 + 3000.0;
            pluck.level *= 1.2;
            touch = touch * 6.0 + 0.2;
        }
        let (cents, ring_part, level_part) = spec.second;
        let detune = |c: f32| 2f32.powf(c / 1200.0);
        let second = Pluck {
            hz: pluck.hz * detune(cents * 0.6), ring: pluck.ring * ring_part, ring_high: pluck.ring_high * 0.8,
            position: pluck.position * 0.9, level: pluck.level * level_part, ..pluck
        };
        self.plucks[0] = Pluck { hz: pluck.hz * detune(-cents * 0.4 * if cents < 1.0 { 2.0 } else { 1.0 }), ..pluck };
        self.plucks[1] = second;
        self.count = 2;
        if settings[COURSE] > 0.0 {
            let octave = if note < spec.octave_below { 2.0 } else { 1.0 };
            self.plucks[2] = Pluck {
                hz: pluck.hz * octave * detune(3.5), ring: pluck.ring * 0.8,
                level: pluck.level * 0.75 * settings[COURSE], ..pluck
            };
            self.count = 3;
        }
        for i in 0..self.count { self.lines[i].pluck(self.plucks[i], sr); }

        self.status = Status::started(note);
        let angle = (0.5 + (key - 58.0).clamp(-24.0, 24.0) / 24.0 * 0.12) * PI * 0.5;
        self.pan = [angle.cos(), angle.sin()];
        self.gain = 1.0;
        self.gain_mul = 1.0;
        self.attack = 0.0;
        self.attack_inc = 1.0 / (sr * (0.003 - 0.002 * vel));
        self.touch_start = touch * vel * vel;
        self.touch = self.touch_start;
        self.touch_mul = (-1.0 / (0.007 * sr)).exp();
        self.touch_lp = 0.0;
        self.pickup = settings[PICKUP];
        self.until_repluck = 0.09;
        self.peak = 0.0;
        self.buzz_last = 0.0;
        self.age = 0.0;
        self.bend = settings[BEND];
        self.bend_delay = 0.0;
        self.tape_delay = 0.0;
        self.vibrato_phase = 0.75;
        self.tape.fill(0.0);
    }

    /// A fingertip or felt resting on the string: treble goes first, then the rest.
    fn damp(&mut self, softness: f32, sr: f32) {
        if self.status.release() {
            let low = 1.0 - self.status.note as f32 / 108.0;
            let seconds = (self.spec.stop.0 + self.spec.stop.1 * low) * softness;
            for line in &mut self.lines[..self.count] { line.damp(seconds, sr); }
        }
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = (-1.0 / (seconds * sr)).exp();
    }

    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        let sr = controls.sr;
        let frames = left.len();
        let seconds = frames as f32 / sr;
        self.age += seconds;

        if self.technique == TREMOLO && !self.status.releasing {
            self.until_repluck -= seconds;
            if self.until_repluck <= 0.0 {
                self.until_repluck = 0.075 + 0.006 * self.rng.next();
                let strength = 0.62 + 0.10 * self.rng.next();
                for i in 0..self.count {
                    let p = self.plucks[i];
                    self.lines[i].repluck(Pluck { level: p.level * strength, ..p }, sr);
                }
                self.touch = self.touch_start * 0.6;
            }
        }

        let vibrato = settings[VIBRATO] * vibrato_onset(self.age);
        let moving = self.bend > 0.0 || settings[VIBRATO] > 0.0 || self.tape_delay > 0.0;
        // Pulled strings start flat and rise to the note.
        let flat = 1.0 - 2f32.powf(-260.0 * self.bend * (-self.age / 0.07).exp() / 1200.0);
        self.vibrato_phase = (self.vibrato_phase + 5.4 * seconds).fract();
        let sway = vibrato * 22.0 * 0.000_578 * sr / (TAU * 5.4) * (1.0 + (self.vibrato_phase * TAU).sin());
        self.bend_delay += flat * frames as f32;
        let next_delay = (self.bend_delay + sway).min(self.tape.len() as f32 - 3.0);
        let delay_step = (next_delay - self.tape_delay) / frames as f32;

        let buzz = settings[BUZZ];
        let mut energy = 0.0;
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            self.touch_lp += 0.2 * (self.rng.next() * self.touch - self.touch_lp);
            self.touch *= self.touch_mul;
            self.attack = (self.attack + self.attack_inc).min(1.0);
            self.gain *= self.gain_mul;
            let mut string = 0.0;
            for line in &mut self.lines[..self.count] {
                let y = line.tick();
                // A pickup near the bridge hears a thinner mix of harmonics.
                string += if self.spec.electric { y - 0.85 * line.echo(0.30 - 0.22 * self.pickup) } else { y };
            }
            if buzz > 0.0 {
                // The string grazes a curved bridge. As it dies away it touches
                // for less of each cycle, so the buzz thins and brightens.
                self.peak = string.abs().max(self.peak * 0.9997).max(1e-6);
                let graze = 0.15 + 0.6 * (1.0 - (-self.age * 1.2).exp());
                let touching = (string / self.peak - graze).max(0.0);
                string += (touching - self.buzz_last) * self.peak * buzz * 5.0;
                self.buzz_last = touching;
            }
            let mut y = string * self.attack + self.touch_lp;
            if moving {
                self.tape[self.tape_pos] = y;
                self.tape_delay += delay_step;
                let size = self.tape.len();
                let whole = self.tape_delay as usize;
                let part = self.tape_delay - whole as f32;
                let a = self.tape[(self.tape_pos + size - whole) % size];
                let b = self.tape[(self.tape_pos + size - whole - 1) % size];
                y = a + (b - a) * part;
                self.tape_pos = (self.tape_pos + 1) % size;
            }
            y *= self.gain;
            energy += y * y;
            *l += y * self.pan[0];
            *r += y * self.pan[1];
        }
        // Follow peaks quickly and fall slowly, so a waveform crossing zero
        // is not mistaken for silence.
        let level = energy / frames as f32;
        self.status.energy = level.max(self.status.energy.min(0.1) * 0.9);
        if self.status.energy < 1e-11 {
            self.status.active = false;
        }
    }
}
