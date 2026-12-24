//! A wooden body: a set of resonances shared by all of an instrument's strings.

use crate::MAX_BLOCK;
use std::f32::consts::TAU;

pub struct Mode { b: f32, a1: f32, a2: f32, y1: f32, y2: f32, gains: [f32; 2] }

impl Mode {
    /// Frequency, sharpness, and gain to each side.
    pub fn new(hz: f32, q: f32, left: f32, right: f32, sr: f32) -> Self {
        let w = TAU * hz.min(sr * 0.45) / sr;
        let alpha = w.sin() / (2.0 * q);
        Mode {
            b: alpha / (1.0 + alpha), a1: -2.0 * w.cos() / (1.0 + alpha),
            a2: (1.0 - alpha) / (1.0 + alpha), y1: 0.0, y2: 0.0, gains: [left, right],
        }
    }
}

pub struct Body {
    modes: Vec<Mode>,
    /// How much of the strings is heard directly, past the body.
    direct: f32,
    x1: f32,
    x2: f32,
    lp: [f32; 2],
    lp_coef: f32,
    pub left: [f32; MAX_BLOCK],
    pub right: [f32; MAX_BLOCK],
}

impl Body {
    pub fn new(modes: Vec<Mode>, direct: f32, lowpass_hz: f32, sr: f32) -> Self {
        Body {
            modes, direct, x1: 0.0, x2: 0.0, lp: [0.0; 2],
            lp_coef: 1.0 - (-TAU * lowpass_hz / sr).exp(),
            left: [0.0; MAX_BLOCK], right: [0.0; MAX_BLOCK],
        }
    }

    /// Empty buffers for the strings to add themselves into.
    pub fn input(&mut self, frames: usize) -> (&mut [f32], &mut [f32]) {
        self.left.fill(0.0);
        self.right.fill(0.0);
        (&mut self.left[..frames], &mut self.right[..frames])
    }

    /// Filters what the strings wrote into the input, adding it to the mix.
    pub fn render(&mut self, out_left: &mut [f32], out_right: &mut [f32]) {
        for s in 0..out_left.len() {
            let strings = [self.left[s], self.right[s]];
            let x = (strings[0] + strings[1]) * 0.7;
            let mut wood = [0.0; 2];
            for m in &mut self.modes {
                let y = m.b * (x - self.x2) - m.a1 * m.y1 - m.a2 * m.y2;
                m.y2 = m.y1;
                m.y1 = y;
                wood[0] += y * m.gains[0];
                wood[1] += y * m.gains[1];
            }
            self.x2 = self.x1;
            self.x1 = x;
            for (side, out) in [&mut out_left[s], &mut out_right[s]].into_iter().enumerate() {
                self.lp[side] += self.lp_coef * (strings[side] * self.direct + wood[side] - self.lp[side]);
                *out += self.lp[side];
            }
        }
        // Flush before values become (slow) denormals.
        for m in &mut self.modes {
            if m.y1.abs() + m.y2.abs() < 1e-12 { m.y1 = 0.0; m.y2 = 0.0; }
        }
        for v in &mut self.lp { if v.abs() < 1e-12 { *v = 0.0; } }
    }
}
