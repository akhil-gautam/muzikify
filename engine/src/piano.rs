//! One struck piano note, modelled as decaying inharmonic partials.
//!
//! Each partial is a pair of slightly detuned "strings": one loud and quick to
//! decay, one quiet and slow. Together they give a piano's two-stage decay.

use crate::voice::{note_hz, variation, Controls, Settings, Status, Voice};
use crate::MAX_BLOCK;
use std::f32::consts::{PI, TAU};

/// Settings, in the order used by src/audio/instruments.ts.
const HAMMERS: usize = 0;
pub const LID: usize = 1;
const SOFT_PEDAL: usize = 2;
pub const RESONANCE: usize = 3;
pub const DEFAULTS: Settings = crate::voice::settings(&[(HAMMERS, 0.5), (LID, 1.0), (RESONANCE, 0.5)]);

const LANES: usize = 64;
/// Real pianos have no dampers above roughly this key.
pub const FIRST_UNDAMPED_NOTE: u8 = 90;

pub struct Piano {
    status: Status,
    lanes: usize,
    // Each lane is a complex oscillator (re, im) multiplied by (cr, ci) per
    // sample. |c| < 1, so the decay is built into the rotation.
    re: [f32; LANES],
    im: [f32; LANES],
    cr: [f32; LANES],
    ci: [f32; LANES],
    hz: [f32; LANES],
    gl: [f32; LANES],
    gr: [f32; LANES],
    gain: f32,
    gain_mul: f32,
    attack: f32,
    attack_inc: f32,
    noise: f32,
    noise_mul: f32,
    noise_lp: f32,
    noise_coef: f32,
    rng: u32,
}

impl Piano {
    pub fn new() -> Self {
        let z = [0.0; LANES];
        Piano {
            status: Status::default(), lanes: 0, re: z, im: z, cr: z, ci: z, hz: z, gl: z, gr: z,
            gain: 1.0, gain_mul: 1.0, attack: 1.0, attack_inc: 0.0,
            noise: 0.0, noise_mul: 0.0, noise_lp: 0.0, noise_coef: 0.0, rng: 0x9E37_79B9,
        }
    }
}

impl Voice for Piano {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, settings: &Settings, sr: f32) {
        let hardness = settings[HAMMERS];
        // Una corda: the hammers shift to strike fewer strings with softer felt.
        let soft = settings[SOFT_PEDAL];
        let key = note as f32;
        let f0 = note_hz(note);
        let vel = velocity.clamp(0.01, 1.0);

        // String stiffness pushes upper partials sharp, more so in the treble.
        let stiffness = (0.00021 * (0.055 * (key - 48.0)).exp()).max(0.00015);
        // Harder strikes excite higher partials.
        let cutoff = (350.0 + 3200.0 * vel.powf(1.4)) * 3f32.powf(2.0 * hardness - 1.0) * (1.0 - 0.4 * soft) + f0 * 1.2;
        let decay0 = 6.91 / (14.0 * (-(key - 21.0) * 0.027).exp());

        let mut count = 0;
        let mut power = 0.0;
        for n in 1..=LANES / 2 {
            let nf = n as f32;
            let f = nf * f0 * (1.0 + stiffness * nf * nf).sqrt();
            if f > (sr * 0.45).min(16_000.0) {
                break;
            }
            // The hammer strikes about 1/8 along the string, notching the 8th partial.
            let position = (nf * PI / 8.2).sin();
            let shape = position.signum() * (position.abs() + 0.05);
            let amp = shape * nf.powf(-0.7) * (-f / cutoff).exp();
            power += amp * amp;

            let khz = f / 1000.0;
            let decay = decay0 * (1.0 + 0.12 * (nf - 1.0)) + 0.25 * khz * khz.sqrt();
            let decay = decay * (1.0 + 0.25 * variation(note, n, 1));
            let detune = 1.0 + 0.5 * variation(note, n, 2);
            let pan = 0.5 + (key - 64.5) / 87.0 * 0.45;
            for (cents, level, speed, spread) in
                [(-0.35f32, 0.72 - 0.3 * soft, 1.7f32, -0.12f32), (0.45, 0.28 + 0.06 * soft, 0.6, 0.12)]
            {
                let w = TAU * f * 2f32.powf(cents * detune / 1200.0) / sr;
                let r = (-decay * speed / sr).exp();
                let angle = (pan + spread).clamp(0.0, 1.0) * PI * 0.5;
                self.re[count] = amp * level;
                self.im[count] = 0.0;
                self.cr[count] = r * w.cos();
                self.ci[count] = r * w.sin();
                self.hz[count] = f;
                self.gl[count] = angle.cos();
                self.gr[count] = angle.sin();
                count += 1;
            }
        }
        // Equalise loudness across keys, then apply velocity.
        let level = 0.42 * vel.powf(1.6) / power.sqrt().max(1e-6);
        for re in &mut self.re[..count] {
            *re *= level;
        }
        // Pad to whole groups of four with silent lanes.
        self.lanes = (count + 3) & !3;
        for i in count..self.lanes {
            self.re[i] = 0.0;
            self.im[i] = 0.0;
        }

        self.status = Status::started(note);
        self.gain = 1.0;
        self.gain_mul = 1.0;
        self.attack = 0.0;
        self.attack_inc = 1.0 / (sr * (0.0035 - 0.0025 * vel));
        self.noise = 0.07 * vel * vel;
        self.noise_mul = (-1.0 / (0.012 * sr)).exp();
        self.noise_lp = 0.0;
        self.noise_coef = 1.0 - (-TAU * (500.0 + 2500.0 * vel) / sr).exp();
    }

    /// Drop the felt damper onto the string. `softness` above 1 is a slower
    /// landing, as when a foot lifts the pedal rather than a finger a key.
    fn damp(&mut self, softness: f32, sr: f32) {
        if self.status.note >= FIRST_UNDAMPED_NOTE {
            self.status.held = false;
            self.status.pedalled = false;
            return;
        }
        if !self.status.release() {
            return;
        }
        // Felt soaks up high partials first, so the note darkens as it stops
        // instead of being faded down. Heavy bass strings take longest.
        let base = (0.07 + 0.16 * (1.0 - self.status.note as f32 / 90.0)) * softness;
        for i in 0..self.lanes {
            let seconds = base / (1.0 + self.hz[i] / 900.0);
            let d = (-1.0 / (seconds * sr)).exp();
            self.cr[i] *= d;
            self.ci[i] *= d;
        }
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = (-1.0 / (seconds * sr)).exp();
    }

    /// Adds this voice into `left` / `right`.
    fn render(&mut self, _controls: &Controls, _settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        let frames = left.len();
        let mut l = [0.0f32; MAX_BLOCK];
        let mut r = [0.0f32; MAX_BLOCK];
        let mut energy = 0.0;

        for g in (0..self.lanes).step_by(4) {
            // Local copies let the compiler keep each group in SIMD registers.
            let load = |a: &[f32; LANES]| [a[g], a[g + 1], a[g + 2], a[g + 3]];
            let (mut re, mut im) = (load(&self.re), load(&self.im));
            let (cr, ci) = (load(&self.cr), load(&self.ci));
            let (gl, gr) = (load(&self.gl), load(&self.gr));
            for s in 0..frames {
                let mut a = [0.0f32; 4];
                let mut b = [0.0f32; 4];
                for k in 0..4 {
                    let x = re[k] * cr[k] - im[k] * ci[k];
                    let y = re[k] * ci[k] + im[k] * cr[k];
                    re[k] = x;
                    im[k] = y;
                    a[k] = y * gl[k];
                    b[k] = y * gr[k];
                }
                l[s] += (a[0] + a[1]) + (a[2] + a[3]);
                r[s] += (b[0] + b[1]) + (b[2] + b[3]);
            }
            for k in 0..4 {
                let e = re[k] * re[k] + im[k] * im[k];
                // WASM cannot flush denormals in hardware and they are very slow.
                let alive = if e < 1e-16 { 0.0 } else { 1.0 };
                self.re[g + k] = re[k] * alive;
                self.im[g + k] = im[k] * alive;
                energy += e;
            }
        }

        for s in 0..frames {
            self.rng ^= self.rng << 13;
            self.rng ^= self.rng >> 17;
            self.rng ^= self.rng << 5;
            let white = self.rng as i32 as f32 / 2_147_483_648.0;
            self.noise_lp += self.noise_coef * (white * self.noise - self.noise_lp);
            self.noise *= self.noise_mul;
            self.attack = (self.attack + self.attack_inc).min(1.0);
            self.gain *= self.gain_mul;
            let env = self.gain * self.attack;
            left[s] += (l[s] + self.noise_lp) * env;
            right[s] += (r[s] + self.noise_lp) * env;
        }
        if self.noise < 1e-8 {
            self.noise = 0.0;
            self.noise_lp = 0.0;
        }
        self.status.energy = energy * self.gain * self.gain;
        if self.status.energy < 1e-10 {
            self.status.active = false;
        }
    }
}
