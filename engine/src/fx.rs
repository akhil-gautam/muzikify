//! What happens to an instrument after its strings, pipes or bars: lids,
//! mutes, amplifiers, chorus, tremolo and rotating speakers.

use crate::voice::one_pole;
use std::f32::consts::TAU;

/// Peak level of ordinary playing, once instruments are balanced.
const TYPICAL: f32 = 0.14;

/// The state an instrument's controls ask for. The default changes nothing.
#[derive(Clone, Copy)]
pub struct Fx {
    /// Treble let through above the instrument's shelf frequency.
    pub treble: f32,
    pub gain: f32,
    pub drive: f32,
    /// Speaker cabinet, which rolls off everything above this many Hz.
    pub cabinet: Option<f32>,
    pub chorus: f32,
    /// Loudness wobble: depth, speed, and how much it swings side to side.
    pub tremolo: (f32, f32, f32),
    /// Rotating horn: 0 still, 1 slow, 2 fast.
    pub rotary: f32,
}

pub const NONE: Fx = Fx { treble: 1.0, gain: 1.0, drive: 0.0, cabinet: None, chorus: 0.0, tremolo: (0.0, 5.0, 0.0), rotary: 0.0 };

pub struct Chain {
    sr: f32,
    shelf: f32,
    low: [f32; 2],
    treble: f32,
    gain: f32,
    drive: f32,
    pre: [f32; 2],
    cabinet: [[f32; 2]; 2],
    tape: Vec<[f32; 2]>,
    pos: usize,
    wet: f32,
    lfo: f32,
    tremolo: f32,
    tremolo_phase: f32,
    rotor: f32,
    rotor_hz: f32,
}

impl Chain {
    pub fn new(shelf_hz: f32, sr: f32) -> Self {
        Chain {
            sr, shelf: 1.0 - (-TAU * shelf_hz / sr).exp(), low: [0.0; 2], treble: 1.0, gain: 1.0, drive: 0.0, pre: [0.0; 2],
            cabinet: [[0.0; 2]; 2], tape: vec![[0.0; 2]; (sr * 0.04) as usize], pos: 0, wet: 0.0, lfo: 0.0,
            tremolo: 0.0, tremolo_phase: 0.0, rotor: 0.0, rotor_hz: 0.7,
        }
    }

    fn tap(&self, delay: f32, side: usize) -> f32 {
        let size = self.tape.len();
        let whole = delay as usize;
        let part = delay - whole as f32;
        let a = self.tape[(self.pos + size - whole) % size][side];
        let b = self.tape[(self.pos + size - whole - 1) % size][side];
        a + (b - a) * part
    }

    /// Processes `l`, `r` and adds them to the mix.
    pub fn render(&mut self, fx: &Fx, trim: f32, l: &[f32], r: &[f32], left: &mut [f32], right: &mut [f32]) {
        let ms = self.sr / 1000.0;
        let moving = fx.chorus > 0.0 || fx.rotary > 0.0 || self.wet > 1e-4;
        let wet_target = if fx.rotary > 0.0 { 1.0 } else { fx.chorus };
        let cabinet = fx.cabinet.map(|hz| one_pole(hz, self.sr));
        let pre = one_pole(180.0, self.sr);
        for s in 0..l.len() {
            // Glide to new control positions, so nothing clicks.
            self.treble += 0.002 * (fx.treble - self.treble);
            self.gain += 0.002 * (fx.gain - self.gain);
            self.drive += 0.002 * (fx.drive - self.drive);
            let mut x = [l[s] * trim, r[s] * trim];
            for side in 0..2 {
                self.low[side] += self.shelf * (x[side] - self.low[side]);
                x[side] = (self.low[side] + (x[side] - self.low[side]) * self.treble) * self.gain;
                if self.drive > 1e-3 {
                    // Valves flatten the tops; less bass goes in, so chords stay clear.
                    self.pre[side] += pre * (x[side] - self.pre[side]);
                    let push = 1.0 + 70.0 * self.drive * self.drive;
                    let hot = (x[side] - 0.6 * self.drive * self.pre[side]) * push;
                    let shaped = (hot + 0.12 * self.drive).tanh() - (0.12 * self.drive).tanh();
                    // Keeps a note of typical strength equally loud however hard it is driven.
                    let level = TYPICAL / (TYPICAL * push).tanh();
                    x[side] += (shaped * level - x[side]) * (self.drive * 12.0).min(1.0);
                }
                if let Some(coef) = cabinet {
                    let c = &mut self.cabinet[side];
                    c[0] += coef * (x[side] - c[0]);
                    c[1] += coef * (c[0] - c[1]);
                    x[side] = c[1];
                }
            }
            if moving {
                self.pos = (self.pos + 1) % self.tape.len();
                self.tape[self.pos] = x;
                self.wet += 0.001 * (wet_target - self.wet);
                if fx.rotary > 0.0 {
                    // The horn takes a moment to change speed. As it turns, sound
                    // comes and goes and shifts in pitch, opposite at each ear.
                    let speed = if fx.rotary > 1.0 { 6.7 } else { 0.8 };
                    self.rotor_hz += 0.00003 * (speed - self.rotor_hz);
                    self.rotor = (self.rotor + self.rotor_hz / self.sr).fract();
                    let a = (self.rotor * TAU).sin();
                    let b = (self.rotor * TAU).cos();
                    let mono = [self.tap((1.2 + 0.45 * a) * ms, 0), self.tap((1.2 - 0.45 * a) * ms, 1)];
                    let spun = [mono[0] * (0.78 + 0.28 * b), mono[1] * (0.78 - 0.28 * b)];
                    for side in 0..2 { x[side] += (spun[side] - x[side]) * self.wet; }
                } else {
                    self.lfo = (self.lfo + 0.6 / self.sr).fract();
                    let a = (self.lfo * TAU).sin();
                    let spun = [self.tap((11.0 + 3.0 * a) * ms, 0), self.tap((13.0 - 3.0 * a) * ms, 1)];
                    for side in 0..2 { x[side] = (x[side] + spun[side] * self.wet * 0.8) / (1.0 + 0.35 * self.wet); }
                }
            }
            let (depth, hz, swing) = fx.tremolo;
            self.tremolo += 0.002 * (depth - self.tremolo);
            if self.tremolo > 1e-4 {
                self.tremolo_phase = (self.tremolo_phase + hz / self.sr).fract();
                let w = (self.tremolo_phase * TAU).sin();
                x[0] *= 1.0 - self.tremolo * (0.5 + 0.5 * w);
                x[1] *= 1.0 - self.tremolo * (0.5 + 0.5 * w * (1.0 - 2.0 * swing));
            }
            left[s] += x[0];
            right[s] += x[1];
        }
        for v in self.low.iter_mut().chain(&mut self.pre).chain(self.cabinet.iter_mut().flatten()) {
            if v.abs() < 1e-12 { *v = 0.0; }
        }
    }
}
