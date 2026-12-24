//! Echo in time with the song, bouncing between the speakers.

use crate::voice::one_pole;

/// A dotted eighth note: the classic echo that falls between the beats.
const BEATS: f32 = 0.75;
const FEEDBACK: f32 = 0.42;

pub struct Echo {
    sr: f32,
    tape: [Vec<f32>; 2],
    pos: usize,
    delay: f32,
    tone: [f32; 2],
}

impl Echo {
    pub fn new(sr: f32) -> Self {
        let size = (sr * 2.4) as usize;
        Echo { sr, tape: [vec![0.0; size], vec![0.0; size]], pos: 0, delay: sr * 0.375, tone: [0.0; 2] }
    }

    pub fn render(&mut self, bpm: f32, input: &[f32], left: &mut [f32], right: &mut [f32]) {
        let size = self.tape[0].len();
        let target = (BEATS * 60.0 / bpm * self.sr).min(size as f32 - 2.0);
        let coef = one_pole(3200.0, self.sr);
        for s in 0..input.len() {
            // Glides to a new tempo, like tape changing speed.
            self.delay += 0.0004 * (target - self.delay);
            let whole = self.delay as usize;
            let part = self.delay - whole as f32;
            let mut heard = [0.0; 2];
            for side in 0..2 {
                let a = self.tape[side][(self.pos + size - whole) % size];
                let b = self.tape[side][(self.pos + size - whole - 1) % size];
                self.tone[side] += coef * (a + (b - a) * part - self.tone[side]);
                heard[side] = self.tone[side];
            }
            self.tape[0][self.pos] = input[s] * 0.6 + heard[1] * FEEDBACK + 1e-15;
            self.tape[1][self.pos] = heard[0] * FEEDBACK.sqrt() + 1e-15;
            self.pos = (self.pos + 1) % size;
            left[s] += heard[0];
            right[s] += heard[1];
        }
    }
}
