//! Sympathetic resonance: the other strings of the piano ringing along.
//!
//! One resonator per key, fed by everything being played. A string is free to
//! ring while its key or the pedal is down, and is softly damped otherwise.

use crate::piano::FIRST_UNDAMPED_NOTE;
use crate::voice::{note_hz, Controls, KEYS};
use crate::MAX_BLOCK;
use std::f32::consts::{PI, TAU};

/// At the middle setting of the resonance control.
const LEVEL: f32 = 0.35;

pub struct Resonance {
    re: [f32; KEYS],
    im: [f32; KEYS],
    /// Rotation per sample as [cos, sin], for ringing and damped strings.
    open: [[f32; 2]; KEYS],
    damped: [[f32; 2]; KEYS],
    drive: [f32; KEYS],
    pan: [[f32; 2]; KEYS],
    left: [f32; MAX_BLOCK],
    right: [f32; MAX_BLOCK],
}

impl Resonance {
    pub fn new(sr: f32) -> Self {
        let mut r = Resonance {
            re: [0.0; KEYS], im: [0.0; KEYS],
            open: [[0.0; 2]; KEYS], damped: [[0.0; 2]; KEYS],
            drive: [0.0; KEYS], pan: [[0.0; 2]; KEYS],
            left: [0.0; MAX_BLOCK], right: [0.0; MAX_BLOCK],
        };
        for k in 0..KEYS {
            let x = k as f32 / 87.0;
            let w = TAU * note_hz(k as u8 + 21) / sr;
            let rotation = |tau: f32| {
                let d = (-1.0 / (tau * sr)).exp();
                [d * w.cos(), d * w.sin()]
            };
            let ring = 0.75 - 0.5 * x;
            r.open[k] = rotation(ring);
            r.damped[k] = if k as u8 + 21 >= FIRST_UNDAMPED_NOTE { r.open[k] } else { rotation(0.16 - 0.08 * x) };
            r.drive[k] = LEVEL / (ring * sr);
            // Neighbouring strings alternate sides, giving a wide, soft halo.
            let angle = (0.5 + if k % 2 == 0 { -0.3 } else { 0.3 }) * PI * 0.5;
            r.pan[k] = [angle.cos(), angle.sin()];
        }
        r
    }

    /// Empty buffers for the struck notes to add themselves into.
    pub fn input(&mut self, frames: usize) -> (&mut [f32], &mut [f32]) {
        self.left.fill(0.0);
        self.right.fill(0.0);
        (&mut self.left[..frames], &mut self.right[..frames])
    }

    /// Adds the struck notes and the strings they set ringing to the mix.
    pub fn render(&mut self, controls: &Controls, amount: f32, always_open: bool, left: &mut [f32], right: &mut [f32]) {
        let frames = left.len();
        let mut input = [0.0f32; MAX_BLOCK];
        for s in 0..frames {
            input[s] = self.left[s] + self.right[s];
            left[s] += self.left[s];
            right[s] += self.right[s];
        }
        for g in (0..KEYS).step_by(4) {
            let c: [[f32; 2]; 4] = std::array::from_fn(|i| {
                if always_open || controls.sustain || controls.keys_down[g + i] { self.open[g + i] } else { self.damped[g + i] }
            });
            let mut re: [f32; 4] = std::array::from_fn(|i| self.re[g + i]);
            let mut im: [f32; 4] = std::array::from_fn(|i| self.im[g + i]);
            let drive: [f32; 4] = std::array::from_fn(|i| self.drive[g + i]);
            let pan: [[f32; 2]; 4] = std::array::from_fn(|i| self.pan[g + i]);
            for s in 0..frames {
                let (mut l, mut r) = (0.0, 0.0);
                for i in 0..4 {
                    let x = re[i] * c[i][0] - im[i] * c[i][1] + input[s] * drive[i];
                    im[i] = re[i] * c[i][1] + im[i] * c[i][0];
                    re[i] = x;
                    l += im[i] * pan[i][0];
                    r += im[i] * pan[i][1];
                }
                left[s] += l * amount;
                right[s] += r * amount;
            }
            for i in 0..4 {
                // Flush before values become (slow) denormals.
                let silent = re[i] * re[i] + im[i] * im[i] < 1e-18;
                self.re[g + i] = if silent { 0.0 } else { re[i] };
                self.im[g + i] = if silent { 0.0 } else { im[i] };
            }
        }
    }
}
