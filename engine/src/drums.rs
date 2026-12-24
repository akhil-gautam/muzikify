//! Drum kit, tabla and hand percussion. Every key is a different sound, built
//! from ringing modes plus up to two bands of noise.

use crate::voice::{decay, one_pole, Controls, Rng, Settings, Status, Voice};
use std::f32::consts::TAU;

const MODES: usize = 10;

// Settings slots.
const TUNING: usize = 0;
const RING: usize = 1;
const SNARES: usize = 2;
const STICKS: usize = 3; // sticks or brushes
const KIT: usize = 4; // acoustic or electronic
const BAYAN_BEND: usize = 5;

#[derive(Clone, Copy, PartialEq)]
pub enum Set { Kit, Tabla, Hand }

#[derive(Clone, Copy, Default)]
struct Noise { low_cut: f32, high_cut: f32, level: f32, ring: f32 }

#[derive(Clone, Copy)]
struct Piece {
    /// Frequency, level, ring time (-60 dB).
    modes: [(f32, f32, f32); MODES],
    count: usize,
    /// Starts this much higher, settling with this time constant.
    drop: (f32, f32),
    noise: [Noise; 2],
    /// Extra bursts, for claps and rattles: how many and how far apart.
    bursts: (u32, f32),
    pan: f32,
    level: f32,
}

impl Piece {
    fn new(modes: &[(f32, f32, f32)]) -> Self {
        let mut all = [(0.0, 0.0, 0.0); MODES];
        all[..modes.len()].copy_from_slice(modes);
        Piece { modes: all, count: modes.len(), drop: (0.0, 0.05), noise: [Noise::default(); 2], bursts: (0, 0.0), pan: 0.0, level: 1.0 }
    }
    fn drop(mut self, amount: f32, seconds: f32) -> Self { self.drop = (amount, seconds); self }
    fn noise(mut self, i: usize, low_cut: f32, high_cut: f32, level: f32, ring: f32) -> Self {
        self.noise[i] = Noise { low_cut, high_cut, level, ring };
        self
    }
    fn at(mut self, pan: f32, level: f32) -> Self { self.pan = pan; self.level = level; self }
}

/// The clashing partials of thin cymbal bronze.
fn metal(base: f32, level: f32, ring: f32) -> [(f32, f32, f32); MODES] {
    let ratios = [1.0, 1.342, 1.703, 2.117, 2.664, 3.151, 3.893, 4.571, 5.632, 6.881];
    std::array::from_fn(|i| (base * ratios[i], level * (1.0 - 0.06 * i as f32), ring * (1.0 - 0.05 * i as f32)))
}

fn skin(hz: f32, ring: f32) -> [(f32, f32, f32); 5] {
    [(hz, 1.0, ring), (hz * 1.59, 0.45, ring * 0.55), (hz * 2.14, 0.28, ring * 0.4), (hz * 2.65, 0.16, ring * 0.3), (hz * 3.16, 0.10, ring * 0.22)]
}

fn kit(note: u8, s: &Settings) -> Piece {
    let electronic = s[KIT] > 0.0;
    let brushes = s[STICKS] > 0.0;
    let wires = if s[SNARES] > 0.0 { 1.0 } else { 0.0 };
    let tom = |hz: f32, pan: f32| {
        if electronic { Piece::new(&[(hz, 1.0, 0.7)]).drop(0.6, 0.05).at(pan, 0.9) }
        else { Piece::new(&skin(hz, 0.95)).drop(0.12, 0.05).noise(0, 200.0, 2500.0, 0.35, 0.05).at(pan, 0.9) }
    };
    match note {
        35 | 36 if electronic => Piece::new(&[(48.0, 1.3, 1.3)]).drop(2.4, 0.028).noise(0, 800.0, 6000.0, 0.10, 0.02),
        35 | 36 => Piece::new(&[(if note == 35 { 50.0 } else { 57.0 }, 1.3, 0.42), (98.0, 0.35, 0.16), (165.0, 0.12, 0.08)])
            .drop(1.1, 0.018).noise(0, 900.0, 5000.0, 0.45, 0.022),
        37 => Piece::new(&[(480.0, 0.4, 0.05), (1720.0, 0.6, 0.045), (2650.0, 0.25, 0.03)]).noise(0, 1500.0, 7000.0, 0.4, 0.02),
        39 => { // clap
            let mut p = Piece::new(&[]).noise(0, 900.0, 3200.0, 1.7, 0.16);
            p.bursts = (3, 0.011);
            p
        }
        38 | 40 if electronic => Piece::new(&[(185.0, 0.7, 0.16), (330.0, 0.4, 0.11)]).noise(0, 1400.0, 9000.0, 0.9, 0.24 + 0.05 * wires),
        38 | 40 => {
            let hz = if note == 38 { 188.0 } else { 214.0 };
            Piece::new(&[(hz, 0.7, 0.20), (hz * 1.78, 0.42, 0.14), (hz * 2.35, 0.2, 0.09), (hz * 3.1, 0.12, 0.07)]).drop(0.10, 0.02)
                .noise(0, 1500.0, 9500.0, if brushes { 0.55 } else { 0.95 } * wires, if brushes { 0.34 } else { 0.23 })
                .noise(1, 400.0, 4000.0, if brushes { 0.15 } else { 0.7 }, 0.03)
        }
        41 => tom(82.0, 0.45), 43 => tom(98.0, 0.35), 45 => tom(118.0, 0.15),
        47 => tom(140.0, 0.0), 48 => tom(165.0, -0.15), 50 => tom(196.0, -0.3),
        42 | 44 => Piece::new(&metal(3300.0, 0.035, 0.05)).noise(0, 6500.0, 15000.0, if note == 42 { 0.75 } else { 0.5 }, 0.055).at(-0.35, 0.8),
        46 => Piece::new(&metal(3300.0, 0.05, 0.6)).noise(0, 6000.0, 15000.0, 0.65, 0.65).at(-0.35, 0.8),
        49 | 57 => Piece::new(&metal(if note == 49 { 420.0 } else { 510.0 }, 0.06, 2.0)).noise(0, 3500.0, 14000.0, 0.7, 2.0).at(if note == 49 { -0.5 } else { 0.5 }, 0.9),
        52 | 55 => Piece::new(&metal(620.0, 0.07, 1.0)).noise(0, 3000.0, 13000.0, 0.7, 0.8).at(0.3, 0.9),
        51 | 59 => Piece::new(&metal(690.0, 0.07, 2.2)).noise(0, 5000.0, 13000.0, 0.22, 0.9).at(0.4, 0.9),
        53 => Piece::new(&[(890.0, 0.5, 1.6), (1340.0, 0.35, 1.3), (2210.0, 0.25, 1.0), (3570.0, 0.15, 0.7)]).at(0.4, 0.8),
        54 => { // tambourine
            let mut p = Piece::new(&metal(4200.0, 0.05, 0.18)).noise(0, 6000.0, 15000.0, 0.7, 0.14);
            p.bursts = (2, 0.018);
            p
        }
        56 => Piece::new(&[(562.0, 0.7, 0.28), (845.0, 0.6, 0.24), (1690.0, 0.2, 0.12)]).noise(0, 800.0, 5000.0, 0.2, 0.01),
        _ => Piece::new(&[(2500.0, 0.8, 0.05)]).noise(0, 1000.0, 8000.0, 0.3, 0.02), // stick click
    }
}

fn tabla(note: u8, s: &Settings) -> Piece {
    // The paste on the right-hand drum makes its overtones harmonic.
    let sa = 277.0;
    let ge = |level: f32| [(88.0, level, 1.1), (176.0, level * 0.25, 0.5), (270.0, level * 0.08, 0.25)];
    let bend = -0.35 * s[BAYAN_BEND];
    match note % 12 {
        0 => Piece::new(&ge(1.2)).drop(bend, 0.16).noise(0, 200.0, 2000.0, 0.35, 0.02),
        1 => Piece::new(&[(140.0, 0.5, 0.06), (330.0, 0.3, 0.04)]).noise(0, 300.0, 2600.0, 1.0, 0.04), // ka
        2 => Piece::new(&[(sa, 0.18, 0.5), (sa * 2.0, 0.65, 0.9), (sa * 3.0, 0.6, 0.8), (sa * 4.0, 0.3, 0.5), (sa * 5.0, 0.15, 0.3)]).noise(0, 1500.0, 8000.0, 0.45, 0.012), // na
        3 => Piece::new(&[(sa, 0.25, 0.8), (sa * 2.0, 0.85, 1.2), (sa * 3.0, 0.25, 0.7), (sa * 4.0, 0.10, 0.4)]).noise(0, 800.0, 4000.0, 0.2, 0.012), // tin
        4 => Piece::new(&[(sa, 1.0, 1.5), (sa * 2.0, 0.18, 0.7), (sa * 3.0, 0.08, 0.4)]).noise(0, 500.0, 3000.0, 0.15, 0.015), // tun
        5 => Piece::new(&[(sa * 1.3, 0.35, 0.05), (sa * 2.6, 0.25, 0.04)]).noise(0, 700.0, 4500.0, 1.0, 0.035), // te
        6 => Piece::new(&[(sa * 1.5, 0.35, 0.05), (sa * 3.1, 0.25, 0.04)]).noise(0, 1000.0, 6000.0, 1.0, 0.030), // ti
        7 => Piece::new(&[(sa * 2.0, 0.5, 0.35), (sa * 3.0, 0.7, 0.4), (sa * 4.0, 0.5, 0.3), (sa * 5.0, 0.35, 0.2)]).noise(0, 2000.0, 9000.0, 0.6, 0.012), // ta
        8 => Piece::new(&[(88.0, 1.0, 1.1), (176.0, 0.22, 0.5), (sa, 0.15, 0.5), (sa * 2.0, 0.5, 0.9), (sa * 3.0, 0.45, 0.8), (sa * 4.0, 0.2, 0.5)]).drop(bend * 0.5, 0.16).noise(0, 800.0, 6000.0, 0.4, 0.014), // dha
        9 => Piece::new(&[(88.0, 1.0, 1.1), (176.0, 0.22, 0.5), (sa, 0.2, 0.8), (sa * 2.0, 0.65, 1.2), (sa * 3.0, 0.2, 0.7)]).drop(bend * 0.5, 0.16).noise(0, 500.0, 4000.0, 0.25, 0.014), // dhin
        10 => Piece::new(&ge(1.2)).drop(-0.40, 0.22).noise(0, 200.0, 2000.0, 0.3, 0.02), // rising ghe
        _ => Piece::new(&[(sa * 1.4, 0.3, 0.05)]).noise(0, 900.0, 5000.0, 0.8, 0.028), // re
    }
}

fn hand(note: u8) -> Piece {
    let drum = |hz: f32, ring: f32, slap: f32, pan: f32| Piece::new(&skin(hz, ring)).drop(0.08, 0.02)
        .noise(0, 500.0 + 1500.0 * slap, 3000.0 + 5000.0 * slap, 0.25 + 1.0 * slap, 0.02 + 0.02 * slap).at(pan, 1.0);
    match (note + 12) % 24 {
        12 => drum(165.0, 0.55, 0.0, 0.3),  // low conga
        13 => drum(220.0, 0.45, 0.0, 0.15), // high conga
        14 => drum(260.0, 0.12, 0.8, 0.15), // conga slap
        15 => drum(330.0, 0.28, 0.1, -0.2), // low bongo
        16 => drum(440.0, 0.22, 0.15, -0.3), // high bongo
        17 => Piece::new(&[(72.0, 1.3, 0.55), (140.0, 0.25, 0.2)]).drop(0.25, 0.03).noise(0, 200.0, 1500.0, 0.25, 0.02), // djembe bass
        18 => drum(300.0, 0.35, 0.15, 0.0), // djembe tone
        19 => drum(420.0, 0.16, 1.0, 0.0),  // djembe slap
        20 => Piece::new(&[(82.0, 1.2, 0.28), (190.0, 0.3, 0.12)]).drop(0.2, 0.02).noise(0, 300.0, 2500.0, 0.4, 0.03), // cajon bass
        21 => Piece::new(&[(240.0, 0.5, 0.09), (520.0, 0.3, 0.06)]).noise(0, 1500.0, 9000.0, 1.0, 0.11), // cajon slap
        22 => Piece::new(&[(2480.0, 1.0, 0.09), (4960.0, 0.12, 0.04)]), // claves
        23 => Piece::new(&[(1050.0, 0.9, 0.08), (1620.0, 0.4, 0.05)]).at(0.3, 1.0), // wood block
        0 => Piece::new(&[]).noise(0, 5500.0, 15000.0, 1.0, 0.07).at(0.4, 1.0), // shaker
        1 => Piece::new(&[(3900.0, 0.35, 2.6), (5230.0, 0.25, 2.2), (7010.0, 0.2, 1.8), (9400.0, 0.12, 1.2)]).at(-0.4, 0.9), // triangle
        2 => { let mut p = Piece::new(&[(1900.0, 0.5, 0.04), (2900.0, 0.5, 0.03)]).noise(0, 1500.0, 8000.0, 0.4, 0.015); p.bursts = (2, 0.030); p } // castanets
        3 => { let mut p = Piece::new(&[]).noise(0, 2200.0, 7500.0, 1.0, 0.05); p.bursts = (9, 0.014); p } // guiro
        4 => Piece::new(&[(810.0, 0.7, 0.35), (1210.0, 0.55, 0.3), (2430.0, 0.2, 0.15)]).at(-0.2, 0.9), // agogo
        _ => { let mut p = Piece::new(&metal(4200.0, 0.05, 0.18)).noise(0, 6000.0, 15000.0, 0.7, 0.14); p.bursts = (2, 0.018); p } // tambourine
    }
}

/// Keys beyond the mapped sounds repeat them.
fn kit_note(note: u8) -> u8 {
    if (35..=59).contains(&note) { note } else { 36 + note % 24 }
}

pub struct Drum {
    set: Set,
    status: Status,
    piece: Piece,
    re: [f32; MODES],
    im: [f32; MODES],
    fall: [f32; MODES],
    noise: [f32; 2],
    noise_fall: [f32; 2],
    filter: [[f32; 2]; 2],
    cut: [[f32; 2]; 2],
    bursts: u32,
    until_burst: f32,
    age: f32,
    tuning: f32,
    pan: [f32; 2],
    gain: f32,
    gain_mul: f32,
    level: f32,
    rng: Rng,
}

impl Drum {
    pub fn new(set: Set, seed: u32) -> Self {
        Drum {
            set, status: Status::default(), piece: Piece::new(&[]), re: [0.0; MODES], im: [0.0; MODES], fall: [0.0; MODES],
            noise: [0.0; 2], noise_fall: [0.0; 2], filter: [[0.0; 2]; 2], cut: [[0.0; 2]; 2], bursts: 0, until_burst: 0.0,
            age: 0.0, tuning: 1.0, pan: [0.7; 2], gain: 1.0, gain_mul: 1.0, level: 0.0, rng: Rng::new(seed),
        }
    }
}

impl Voice for Drum {
    fn status(&self) -> &Status { &self.status }
    fn status_mut(&mut self) -> &mut Status { &mut self.status }
    fn group(&self, note: u8) -> u8 {
        // Closing the hi-hat silences the open one.
        if self.set == Set::Kit && matches!(kit_note(note), 42 | 44 | 46) { 42 } else { note }
    }

    fn strike(&mut self, note: u8, velocity: f32, s: &Settings, sr: f32) {
        let vel = velocity.clamp(0.01, 1.0);
        self.status = Status::started(note);
        self.piece = match self.set {
            Set::Kit => kit(kit_note(note), s),
            Set::Tabla => tabla(note, s),
            Set::Hand => hand(note),
        };
        let p = &self.piece;
        self.tuning = 2f32.powf(s[TUNING] - 0.5);
        let ring = 4f32.powf(s[RING] * 2.0 - 1.0);
        let soft = if self.set == Set::Kit && s[STICKS] > 0.0 { 0.55 } else { 1.0 };
        self.level = 0.42 * vel.powf(1.4) * p.level * if soft < 1.0 { 0.8 } else { 1.0 };
        for i in 0..p.count {
            // Hard strokes bring out the upper modes.
            let bright = if i == 0 { 1.0 } else { (0.35 + 0.65 * vel) * soft };
            self.re[i] = p.modes[i].1 * bright;
            self.im[i] = 0.0;
            self.fall[i] = decay(p.modes[i].2 * ring / 6.91, sr);
        }
        for i in 0..2 {
            let n = p.noise[i];
            self.noise[i] = n.level * (0.5 + 0.5 * vel);
            self.noise_fall[i] = if n.level > 0.0 { decay((n.ring * ring.sqrt()).max(0.004) / 6.91 * 2.0, sr) } else { 0.0 };
            self.cut[i] = [one_pole(n.high_cut * soft * (0.6 + 0.4 * vel), sr), one_pole(n.low_cut, sr)];
            self.filter[i] = [0.0; 2];
        }
        (self.bursts, self.until_burst) = p.bursts;
        self.age = 0.0;
        let a = (0.5 + 0.35 * p.pan) * std::f32::consts::FRAC_PI_2;
        self.pan = [a.cos(), a.sin()];
        self.gain = 1.0;
        self.gain_mul = 1.0;
    }

    /// A struck drum sounds the same however soon the key is released.
    fn damp(&mut self, _softness: f32, _sr: f32) {
        self.status.held = false;
        self.status.pedalled = false;
    }

    fn fade(&mut self, seconds: f32, sr: f32) {
        self.status.release();
        self.gain_mul = decay(seconds.min(0.04), sr);
    }

    fn render(&mut self, controls: &Controls, _settings: &Settings, left: &mut [f32], right: &mut [f32]) {
        let sr = controls.sr;
        let seconds = left.len() as f32 / sr;
        let count = self.piece.count;
        let bend = (1.0 + self.piece.drop.0 * (-self.age / self.piece.drop.1).exp()) * self.tuning;
        self.age += seconds;
        let mut turn = [[0.0; 2]; MODES];
        for i in 0..count {
            let w = TAU * (self.piece.modes[i].0 * bend).min(sr * 0.45) / sr;
            turn[i] = [self.fall[i] * w.cos(), self.fall[i] * w.sin()];
        }
        if self.bursts > 0 {
            self.until_burst -= seconds;
            if self.until_burst <= 0.0 {
                self.bursts -= 1;
                self.until_burst = self.piece.bursts.1;
                self.noise[0] = self.piece.noise[0].level * (0.8 + 0.2 * self.rng.next());
            }
        }
        let mut energy = 0.0;
        for (l, r) in left.iter_mut().zip(right.iter_mut()) {
            let mut y = 0.0;
            for i in 0..count {
                let x = self.re[i] * turn[i][0] - self.im[i] * turn[i][1];
                self.im[i] = self.re[i] * turn[i][1] + self.im[i] * turn[i][0];
                self.re[i] = x;
                y += self.im[i];
            }
            let white = self.rng.next();
            for i in 0..2 {
                let f = &mut self.filter[i];
                f[0] += self.cut[i][0] * (white - f[0]);
                f[1] += self.cut[i][1] * (f[0] - f[1]);
                y += (f[0] - f[1]) * self.noise[i];
                self.noise[i] *= self.noise_fall[i];
            }
            self.gain *= self.gain_mul;
            y *= self.gain * self.level;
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
