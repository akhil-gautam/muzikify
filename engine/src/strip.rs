//! A mixer channel: EQ, compressor, fader, pan and effect sends.

use crate::voice::one_pole;

pub const VOLUME: u32 = 0;
pub const PAN: u32 = 1;
pub const MUTE: u32 = 2;
pub const SOLO: u32 = 3;
pub const REVERB: u32 = 4;
pub const ECHO: u32 = 5;
pub const EQ_LOW: u32 = 6;
pub const EQ_MID: u32 = 7;
pub const EQ_HIGH: u32 = 8;
pub const COMPRESSOR: u32 = 9;

pub struct Strip {
    sr: f32,
    pub volume: f32,
    /// -1 left to 1 right.
    pub pan: f32,
    pub mute: bool,
    pub solo: bool,
    pub reverb: f32,
    pub echo: f32,
    /// Decibels for low, middle and high.
    eq: [f32; 3],
    compressor: f32,
    // Smoothed values actually applied.
    gain: [f32; 2],
    sends: [f32; 2],
    bands: [f32; 3],
    split: [[f32; 2]; 2],
    split_coef: [f32; 2],
    level: f32,
    squeeze: f32,
    pub peak: f32,
}

impl Strip {
    pub fn new(sr: f32) -> Self {
        Strip {
            sr, volume: 1.0, pan: 0.0, mute: false, solo: false, reverb: 0.3, echo: 0.0, eq: [0.0; 3], compressor: 0.0,
            gain: [1.0; 2], sends: [0.3, 0.0], bands: [1.0; 3], split: [[0.0; 2]; 2],
            split_coef: [one_pole(220.0, sr), one_pole(4200.0, sr)], level: 0.0, squeeze: 1.0, peak: 0.0,
        }
    }

    pub fn set(&mut self, id: u32, value: f32) {
        match id {
            VOLUME => self.volume = value.clamp(0.0, 4.0),
            PAN => self.pan = value.clamp(-1.0, 1.0),
            MUTE => self.mute = value > 0.0,
            SOLO => self.solo = value > 0.0,
            REVERB => self.reverb = value.clamp(0.0, 1.0),
            ECHO => self.echo = value.clamp(0.0, 1.0),
            EQ_LOW..=EQ_HIGH => self.eq[(id - EQ_LOW) as usize] = value.clamp(-24.0, 24.0),
            COMPRESSOR => self.compressor = value.clamp(0.0, 1.0),
            _ => {}
        }
    }

    /// Processes `l`, `r` and adds them to the mix and to the effect buses.
    pub fn render(&mut self, silent: bool, l: &mut [f32], r: &mut [f32], out: [&mut [f32]; 2], reverb: &mut [f32], echo: &mut [f32]) {
        let volume = if silent { 0.0 } else { self.volume };
        // Centre is unity; turning away fades one side with equal power.
        let angle = (self.pan + 1.0) * std::f32::consts::FRAC_PI_4;
        let target = [volume * angle.cos() * std::f32::consts::SQRT_2, volume * angle.sin() * std::f32::consts::SQRT_2];
        let bands = self.eq.map(|db| 10f32.powf(db / 20.0));
        let shaped = bands != [1.0; 3] || self.bands.iter().any(|b| (b - 1.0).abs() > 1e-4);
        let (attack, release) = (one_pole(30.0, self.sr), one_pole(1.5, self.sr));
        let threshold = 10f32.powf((-12.0 - 24.0 * self.compressor) / 20.0);
        let slope = 0.75 * self.compressor.sqrt();
        let makeup = 10f32.powf(9.0 * self.compressor / 20.0);
        let k = one_pole(25.0, self.sr);
        let [out_l, out_r] = out;
        let mut peak = 0.0f32;
        for s in 0..l.len() {
            let mut x = [l[s], r[s]];
            if shaped {
                for i in 0..3 { self.bands[i] += k * (bands[i] - self.bands[i]); }
                for side in 0..2 {
                    let z = &mut self.split[side];
                    z[0] += self.split_coef[0] * (x[side] - z[0]);
                    z[1] += self.split_coef[1] * (x[side] - z[1]);
                    x[side] = z[0] * self.bands[0] + (z[1] - z[0]) * self.bands[1] + (x[side] - z[1]) * self.bands[2];
                }
            }
            if self.compressor > 0.0 {
                let now = x[0].abs().max(x[1].abs());
                self.level += if now > self.level { attack } else { release } * (now - self.level);
                if s % 16 == 0 {
                    self.squeeze = if self.level > threshold { (threshold / self.level).powf(slope) } else { 1.0 } * makeup;
                }
                x = [x[0] * self.squeeze, x[1] * self.squeeze];
            }
            self.sends[0] += k * (self.reverb - self.sends[0]);
            self.sends[1] += k * (self.echo - self.sends[1]);
            for side in 0..2 {
                self.gain[side] += k * (target[side] - self.gain[side]);
                x[side] *= self.gain[side];
                peak = peak.max(x[side].abs());
            }
            out_l[s] += x[0];
            out_r[s] += x[1];
            reverb[s] += (x[0] + x[1]) * self.sends[0];
            echo[s] += (x[0] + x[1]) * self.sends[1];
        }
        for z in self.split.iter_mut().flatten() { if z.abs() < 1e-12 { *z = 0.0; } }
        if self.level < 1e-9 { self.level = 0.0; }
        self.peak = peak.max(self.peak * 0.97);
    }
}
