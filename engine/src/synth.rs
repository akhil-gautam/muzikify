//! Subtractive synthesiser: detuned oscillators through a resonant filter.

use crate::bowed::blep;
use crate::voice::{decay, note_hz, variation, vibrato_onset, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::{PI, TAU};

const OSCILLATORS: usize = 6;

// Settings slots.
const WAVE: usize = 0; // saw, square, triangle, sine
const CUTOFF: usize = 1;
const RESONANCE: usize = 2;
const SWEEP: usize = 3;
const ATTACK: usize = 4;
const RELEASE: usize = 5;
const DETUNE: usize = 6;
const GLIDE: usize = 7;
const SUB: usize = 8;
pub const VIBRATO: usize = 9;
pub const CHORUS: usize = 10;
pub const DRIVE: usize = 11;

pub struct Synth {
    status: Status,
    hz: f32,
    vel: f32,
    phases: [f32; OSCILLATORS],
    cents: [f32; OSCILLATORS],
    pans: [[f32; 2]; OSCILLATORS],
    count: usize,
    sub_phase: f32,
    state: [[f32; 2]; 2],
    env: f32,
    speed: f32,
    target: f32,
    sweep: f32,
    glide: f32,
    release: f32,
    age: f32,
    gain: f32,
    gain_mul: f32,
    rng: Rng,
}

fn wave(kind: u32, phase: f32, step: f32) -> f32 {
    match kind {
        0 => 2.0 * phase - 1.0 - blep(phase, step),
        1 => {
            let half = (phase + 0.5).fract();
            (if phase < 0.5 { 1.0 } else { -1.0 }) + blep(phase, step) - blep(half, step)
        }
        2 => 1.4 * (1.0 - 4.0 * (phase - 0.5).abs()),
        _ => 1.3 * (phase * TAU).sin(),
    }
}

impl Synth {
    pub fn new(seed: u32) -> Self {
        Synth {
            status: Status::default(), hz: 440.0, vel: 0.0, phases: [0.0; OSCILLATORS], cents: [0.0; OSCILLATORS],
            pans: [[0.7; 2]; OSCILLATORS], count: 1, sub_phase: 0.0, state: [[0.0; 2]; 2], env: 0.0, speed: 0.0,
            target: 0.0, sweep: 0.0, glide: 0.0, release: 0.0, age: 0.0, gain: 1.0, gain_mul: 1.0, rng: Rng::new(seed),
        }
    }
}

impl Voice for Synth {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, s: &Settings, sr: f32) {
        self.status = Status::started(note);
        self.hz = note_hz(note);
        self.vel = velocity.clamp(0.01, 1.0);
        self.count = if s[DETUNE] > 0.02 { OSCILLATORS } else { 1 };
        let each = 1.0 / (self.count as f32).sqrt();
        for i in 0..self.count {
            let seat = i as f32 / (self.count - 1).max(1) as f32;
            self.phases[i] = 0.5 + 0.5 * self.rng.next();
            self.cents[i] = if self.count == 1 { 0.0 } else { ((seat - 0.5) * 2.0 + 0.15 * variation(note, i, 51)) * 28.0 * s[DETUNE] };
            // Alternate sides so the outer, most detuned pair spreads widest.
            let side = if i % 2 == 0 { -1.0 } else { 1.0 } * (0.3 + 0.7 * (seat - 0.5).abs() * 2.0);
            self.pans[i] = if self.count == 1 { [1.0; 2] } else { [(1.0 - 0.6 * side) * each, (1.0 + 0.6 * side) * each] };
        }
        self.sub_phase = 0.0;
        self.state = [[0.0; 2]; 2];
        self.env = 0.0;
        self.target = 0.17 * self.vel.powf(1.2);
        self.speed = 1.0 - decay(0.002 * 400f32.powf(s[ATTACK]), sr);
        self.sweep = 1.0;
        self.glide = s[GLIDE];
        self.release = s[RELEASE];
        self.age = 0.0;
        self.gain = 1.0;
        self.gain_mul = 1.0;
    }

    fn damp(&mut self, softness: f32, sr: f32) {
        if self.status.release() {
            self.target = 0.0;
            self.speed = 1.0 - decay(0.012 * 60f32.powf(self.release) * softness, sr);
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
        self.sweep *= (-seconds / 0.22).exp();
        let bend = (self.age * 5.5 * TAU).sin() * vibrato_onset(self.age) * s[VIBRATO] * 35.0
            - 1200.0 * self.glide * (-self.age / 0.05).exp();
        let mut steps = [0.0; OSCILLATORS];
        for i in 0..self.count {
            steps[i] = (self.hz * 2f32.powf((bend + self.cents[i]) / 1200.0) / sr).min(0.45);
        }
        let kind = s[WAVE] as u32;

        // Cutoff opens with velocity and with the sweep envelope.
        let octaves = 9.0 * s[CUTOFF] + 3.5 * s[SWEEP] * self.sweep + 1.2 * (self.vel - 0.5);
        let cutoff = (60.0 * 2f32.powf(octaves) + 0.5 * self.hz).min(sr * 0.42);
        let g = (PI * cutoff / sr).tan();
        let k = 2.0 - 1.85 * s[RESONANCE];
        let a1 = 1.0 / (1.0 + g * (g + k));

        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let mut x = [0.0f32; 2];
            for i in 0..self.count {
                self.phases[i] += steps[i];
                if self.phases[i] >= 1.0 { self.phases[i] -= 1.0; }
                let y = wave(kind, self.phases[i], steps[i]);
                x[0] += y * self.pans[i][0];
                x[1] += y * self.pans[i][1];
            }
            if s[SUB] > 0.0 {
                self.sub_phase = (self.sub_phase + steps[0] * 0.5).fract();
                let sub = (self.sub_phase * TAU).sin() * 1.3 * s[SUB];
                x[0] += sub;
                x[1] += sub;
            }
            self.env += self.speed * (self.target - self.env);
            self.gain *= self.gain_mul;
            for (side, out) in [&mut *l, &mut *r].into_iter().enumerate() {
                let z = &mut self.state[side];
                let v3 = x[side] - z[1];
                let v1 = a1 * z[0] + g * a1 * v3;
                let v2 = z[1] + g * v1;
                z[0] = 2.0 * v1 - z[0];
                z[1] = 2.0 * v2 - z[1];
                *out += v2 * self.env * self.gain;
            }
        }
        let loudness = self.env * self.gain;
        self.status.energy = loudness * loudness;
        if self.status.releasing && loudness < 3e-6 {
            self.status.active = false;
        }
    }
}
