//! Bowed strings, solo or in sections.
//!
//! A bowed string sticks to the bow and slips once per cycle, which reaches the
//! bridge as a sawtooth. Life comes from what a player adds: a bow that bites
//! and swells, tiny irregularities in every cycle, rosin noise, and vibrato
//! that sweeps the harmonics across the sharp resonances of the wood.

use crate::body::{Body, Mode};
use crate::string::{Line, Pluck};
use crate::voice::{note_hz, variation, vibrato_onset, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::{PI, TAU};

// Settings slots.
const TECHNIQUE: usize = 0;
const BOW_POSITION: usize = 1;
const VIBRATO: usize = 2;
const VIBRATO_SPEED: usize = 3;
pub const MUTE: usize = 4;
const SLIDE: usize = 5;
const SIZE: usize = 6;
const PLUCKED: f32 = 1.0;
const TREMOLO: f32 = 2.0;

const LEVEL: f32 = 0.25;
const MAX_PLAYERS: usize = 8;

pub struct BowedSpec {
    /// Tone cut-off for the gentlest stroke, and what a full stroke adds.
    pub cutoff: (f32, f32),
    /// Attack time constant for the gentlest stroke, and what a firm one removes.
    pub attack: (f32, f32),
    pub lift: f32,
    pub rosin: f32,
    pub vibrato_cents: f32,
    /// Plucked ring time at the lowest string, and that string.
    pub pluck_ring: f32,
    pub lowest: u8,
    pub section: bool,
}

pub static VIOLIN: BowedSpec = BowedSpec {
    cutoff: (1300.0, 5200.0), attack: (0.026, 0.019), lift: 0.045, rosin: 0.40,
    vibrato_cents: 30.0, pluck_ring: 1.1, lowest: 55, section: false,
};
pub static VIOLA: BowedSpec = BowedSpec { cutoff: (1000.0, 4000.0), attack: (0.030, 0.020), pluck_ring: 1.4, lowest: 48, ..VIOLIN };
pub static CELLO: BowedSpec = BowedSpec { cutoff: (800.0, 3300.0), attack: (0.034, 0.022), lift: 0.050, rosin: 0.36, vibrato_cents: 26.0, pluck_ring: 2.2, lowest: 36, ..VIOLIN };
pub static DOUBLE_BASS: BowedSpec = BowedSpec { cutoff: (520.0, 2200.0), attack: (0.040, 0.024), lift: 0.050, rosin: 0.42, vibrato_cents: 18.0, pluck_ring: 3.0, lowest: 28, ..VIOLIN };
pub static ENSEMBLE: BowedSpec = BowedSpec { cutoff: (1000.0, 4200.0), attack: (0.050, 0.030), lift: 0.055, rosin: 0.22, vibrato_cents: 24.0, pluck_ring: 1.6, lowest: 36, section: true };
pub static ERHU: BowedSpec = BowedSpec { cutoff: (1500.0, 4200.0), attack: (0.030, 0.018), rosin: 0.34, vibrato_cents: 46.0, pluck_ring: 0.8, lowest: 62, ..VIOLIN };

/// One player of the section. Soloists are a section of one.
#[derive(Clone, Copy, Default)]
struct Player {
    phase: f32,
    step: f32,
    cycle_pitch: f32,
    cycle_level: f32,
    drift: f32,
    offset: f32,
    vibrato_phase: f32,
    vibrato_variation: f32,
    pan: [f32; 2],
    level: f32,
}

pub struct Bowed {
    spec: &'static BowedSpec,
    status: Status,
    hz: f32,
    force: f32,
    toward_bridge: f32,
    technique: f32,
    slide: f32,
    string: Line,
    /// Time since the bow last changed direction, for tremolo.
    stroke: f32,
    stroke_length: f32,
    stroke_level: f32,
    age: f32,
    // Bow envelope: `bow` chases `target`, `env` chases `bow`, so no corners.
    target: f32,
    bow: f32,
    env: f32,
    speed: f32,
    gain: f32,
    gain_mul: f32,
    players: [Player; MAX_PLAYERS],
    count: usize,
    lp: [[f32; 2]; 2],
    noise_low: f32,
    noise_band: f32,
    rng: Rng,
}

/// Rounds the sawtooth's jump over two samples, which removes most aliasing.
pub fn blep(phase: f32, step: f32) -> f32 {
    if phase < step {
        let t = phase / step;
        2.0 * t - t * t - 1.0
    } else if phase > 1.0 - step {
        let t = (phase - 1.0) / step;
        t * t + 2.0 * t + 1.0
    } else {
        0.0
    }
}

impl Bowed {
    pub fn new(spec: &'static BowedSpec, seed: u32, sr: f32) -> Self {
        Bowed {
            spec, status: Status::default(), hz: 440.0, force: 0.0, toward_bridge: 0.5, technique: 0.0,
            slide: 0.0, string: Line::new(sr), stroke: 0.0, stroke_length: 1.0, stroke_level: 1.0, age: 0.0,
            target: 0.0, bow: 0.0, env: 0.0, speed: 0.0, gain: 1.0, gain_mul: 1.0,
            players: [Player::default(); MAX_PLAYERS], count: 1, lp: [[0.0; 2]; 2],
            noise_low: 0.0, noise_band: 0.0, rng: Rng::new(seed),
        }
    }

    fn render_plucked(&mut self, left: &mut [f32], right: &mut [f32]) {
        let mut energy = 0.0;
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            // Reuses the bow envelope as a very short attack.
            self.env += 0.03 * (1.0 - self.env);
            self.gain *= self.gain_mul;
            let y = self.string.tick() * self.env * self.gain;
            energy += y * y;
            *l += y;
            *r += y;
        }
        self.status.energy = (energy / left.len() as f32).max(self.status.energy.min(0.1) * 0.9);
        if self.status.energy < 1e-11 {
            self.status.active = false;
        }
    }
}

/// `scale` moves the named violin modes to a larger instrument's; `spread` is
/// the spacing of the small resonances above them.
pub fn body(scale: f32, hill_hz: f32, spread: f32, direct: f32, lowpass: f32, sr: f32) -> Body {
    // The named low modes of a good violin: air, then the main wood modes.
    let mut modes: Vec<Mode> = [
        (275.0, 11.0, 0.62, 0.62), (405.0, 14.0, 0.28, 0.40), (465.0, 15.0, 0.72, 0.55),
        (552.0, 16.0, 0.55, 0.75), (690.0, 12.0, 0.42, 0.30),
    ].iter().map(|&(hz, q, l, r)| Mode::new(hz * scale, q, l, r, sr)).collect();
    // Above that, many small resonances, strongest around the "bridge hill"
    // that gives the instrument its carrying brilliance.
    for i in 0..26 {
        let hz = 800.0 * scale * spread.powf(i as f32 + 0.35 * variation(0, i, 11));
        let hill = (-((hz / hill_hz).ln() / 0.55).powi(2)).exp();
        let gain = 0.30 + 0.38 * hill;
        let side = 0.35 * variation(0, i, 12);
        modes.push(Mode::new(hz, 13.0, gain * (1.0 + side), gain * (1.0 - side), sr));
    }
    Body::new(modes, direct, lowpass, sr)
}

impl Voice for Bowed {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }

    fn strike(&mut self, note: u8, velocity: f32, settings: &Settings, sr: f32) {
        let vel = velocity.clamp(0.01, 1.0);
        self.status = Status::started(note);
        self.hz = note_hz(note);
        self.force = vel;
        self.toward_bridge = settings[BOW_POSITION];
        self.technique = settings[TECHNIQUE];
        self.slide = settings[SLIDE];
        self.stroke = 0.0;
        self.stroke_length = 0.08;
        self.stroke_level = 1.0;
        self.age = 0.0;
        self.target = LEVEL * vel.powf(1.2);
        self.bow = 0.0;
        self.env = 0.0;
        // Firm strokes speak at once, gentle ones ease in.
        self.speed = 1.0 - (-1.0 / ((self.spec.attack.0 - self.spec.attack.1 * vel) * sr)).exp();
        self.gain = 1.0;
        self.gain_mul = 1.0;
        self.lp = [[0.0; 2]; 2];
        self.count = if self.spec.section { 3 + (settings[SIZE] * 5.0).round() as usize } else { 1 }.min(MAX_PLAYERS);
        let solo = self.count == 1;
        let each = 1.0 / (self.count as f32).sqrt();
        for i in 0..self.count {
            let seat = i as f32 / (self.count - 1).max(1) as f32;
            self.players[i] = Player {
                phase: if solo { 0.5 } else { 0.5 + 0.5 * self.rng.next() },
                step: self.hz / sr,
                offset: if solo { 0.0 } else { 9.0 * variation(note, i, 21) },
                vibrato_phase: if solo { 0.0 } else { 0.5 + 0.5 * self.rng.next() },
                vibrato_variation: self.rng.next() * if solo { 0.35 } else { 0.7 },
                pan: if solo { [1.0; 2] } else { [(1.35 - 0.95 * seat) * each, (0.40 + 0.95 * seat) * each] },
                level: 1.0,
                ..Player::default()
            };
        }
        // The section as a whole is centred on the note.
        let middle = self.players[..self.count].iter().map(|p| p.offset).sum::<f32>() / self.count as f32;
        self.players[..self.count].iter_mut().for_each(|p| p.offset -= middle);
        if self.technique == PLUCKED {
            // Strings held by a fingertip die away quickly.
            let above = note as f32 - self.spec.lowest as f32;
            let ring = self.spec.pluck_ring * (-above * 0.022).exp();
            self.string.pluck(Pluck {
                hz: self.hz, ring, ring_high: 0.16_f32.min(ring * 0.6),
                position: 0.28 - 0.14 * self.toward_bridge,
                cutoff: (900.0 + 3800.0 * vel) * (0.5 + self.toward_bridge) + self.hz,
                level: 0.62 * vel.powf(1.3),
            }, sr);
        }
    }

    /// The bow leaves the string, which rings on for a moment.
    fn damp(&mut self, softness: f32, sr: f32) {
        if self.status.release() {
            self.target = 0.0;
            // Players let plucked notes ring rather than stopping them dead.
            if self.technique == PLUCKED { self.string.damp(0.14 * softness, sr); }
            self.speed = 1.0 - (-1.0 / (self.spec.lift * softness * sr)).exp();
        }
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = (-1.0 / (seconds * sr)).exp();
    }

    fn render(&mut self, controls: &Controls, settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        if self.technique == PLUCKED {
            return self.render_plucked(left, right);
        }
        let sr = controls.sr;
        let frames = left.len();
        let seconds = frames as f32 / sr;
        self.age += seconds;
        let amount = vibrato_onset(self.age) * settings[VIBRATO];
        let scoop = -14.0 * (-self.age / 0.028).exp() - 280.0 * self.slide * (-self.age / 0.055).exp();
        let solo = self.count == 1;

        // Pitch, updated once a block and glided between.
        let mut glides = [0.0; MAX_PLAYERS];
        let mut swells = [0.0; MAX_PLAYERS];
        let mut leaning = 0.0;
        for i in 0..self.count {
            let speed = if solo { 4.2 + 2.8 * settings[VIBRATO_SPEED] } else { 5.4 };
            let wobble = self.rng.next();
            let p = &mut self.players[i];
            p.vibrato_phase = (p.vibrato_phase + (speed + p.vibrato_variation) * seconds).fract();
            let wave = (p.vibrato_phase * TAU).sin();
            if i == 0 { leaning = wave; }
            p.drift += 0.02 * (wobble * 8.0 - p.drift);
            let cents = wave * amount * self.spec.vibrato_cents + p.drift + p.offset + scoop;
            let next = (self.hz * 2f32.powf(cents / 1200.0) / sr).min(0.45);
            glides[i] = (next - p.step) / frames as f32;
            // In a section, everyone's tremolo strokes fall at different moments.
            let level = if !solo && self.technique == TREMOLO {
                let turn = (self.age * (11.0 + p.vibrato_variation) + p.offset).fract();
                0.35 + 0.9 * (turn * PI).sin()
            } else { 1.0 };
            swells[i] = (level - p.level) / frames as f32;
        }

        // Long notes bloom a little. A leaning finger also changes the loudness.
        let bloom = 0.86 + 0.14 * (self.age / 0.5).min(1.0);
        let mut level = self.target * bloom * (1.0 + if solo { 0.10 * amount * leaning } else { 0.0 });
        let mut since_bite = self.age;
        if solo && self.technique == TREMOLO {
            // Rapid, slightly uneven strokes; the sound dips as the bow turns.
            self.stroke += seconds;
            if self.stroke >= self.stroke_length {
                self.stroke = 0.0;
                self.stroke_length = 0.072 + 0.010 * self.rng.next();
                self.stroke_level = 1.0 + 0.15 * self.rng.next();
            }
            let turn = (self.stroke / self.stroke_length * PI).sin();
            level *= self.stroke_level * (0.15 + 1.1 * turn);
            since_bite = since_bite.min(self.stroke + 0.03);
        }
        // More bow means more edge, and the tone darkens as the bow lifts.
        let pressure = (self.env / (LEVEL * self.force.powf(1.2))).clamp(0.0, 1.0);
        let cutoff = ((self.spec.cutoff.0 + self.spec.cutoff.1 * self.force) * (0.45 + 1.1 * self.toward_bridge) + self.hz)
            * (0.35 + 0.65 * pressure);
        let coef = 1.0 - (-TAU * cutoff.min(sr * 0.4) / sr).exp();
        // Near the bridge the tone turns glassy and the rosin more audible.
        let bite = self.spec.rosin * (0.7 + 0.6 * self.toward_bridge) * (1.0 + 2.0 * (-since_bite / 0.045).exp());

        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let mut x = [0.0f32; 2];
            for i in 0..self.count {
                let p = &mut self.players[i];
                p.step += glides[i];
                p.level += swells[i];
                let step = p.step * (1.0 + p.cycle_pitch);
                p.phase += step;
                if p.phase >= 1.0 {
                    p.phase -= 1.0;
                    // No two slips of the string are quite alike.
                    p.cycle_pitch = 0.5 * p.cycle_pitch + 0.0012 * self.rng.next();
                    p.cycle_level = 0.6 * p.cycle_level + 0.035 * self.rng.next();
                }
                let saw = (2.0 * p.phase - 1.0 - blep(p.phase, step)) * (1.0 + p.cycle_level) * p.level;
                x[0] += saw * p.pan[0];
                x[1] += saw * p.pan[1];
            }

            self.bow += self.speed * (level - self.bow);
            self.env += self.speed * (self.bow - self.env);
            self.gain *= self.gain_mul;

            // Rosin noise comes in puffs as the string slips.
            self.noise_low += 0.45 * (self.rng.next() - self.noise_low);
            self.noise_band += 0.10 * (self.noise_low - self.noise_band);
            let phase = self.players[0].phase;
            let rosin = (self.noise_low - self.noise_band) * (0.35 + phase * phase) * bite;

            let env = self.env * self.gain;
            for (side, out) in [&mut *l, &mut *r].into_iter().enumerate() {
                let lp = &mut self.lp[side];
                lp[0] += coef * (x[side] + rosin - lp[0]);
                lp[1] += coef * (lp[0] - lp[1]);
                *out += lp[1] * env;
            }
        }
        let loudness = self.env * self.gain;
        self.status.energy = loudness * loudness;
        if self.status.releasing && loudness < 3e-6 {
            self.status.active = false;
        }
    }
}
