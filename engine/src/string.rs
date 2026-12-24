//! A plucked string as a digital waveguide: the plucked shape circulates in a
//! delay line as long as one period, losing a little treble on every trip.

use std::f32::consts::TAU;

#[derive(Clone, Copy)]
pub struct Pluck {
    pub hz: f32,
    /// Decay times (-60 dB) at the pitch and at 4 kHz.
    pub ring: f32,
    pub ring_high: f32,
    /// Where the string is plucked, as a fraction of its length.
    pub position: f32,
    pub cutoff: f32,
    pub level: f32,
}

pub struct Line {
    buf: Vec<f32>,
    len: usize,
    pos: usize,
    period: f32,
    // Loop low-pass amount, loop gain, and all-pass for the fractional delay.
    loss: f32,
    gain: f32,
    tune: f32,
    lp: f32,
    ap_in: f32,
    ap_out: f32,
}

/// Delay in samples of the one-pole loop filter at angular frequency `w`.
fn filter_delay(loss: f32, w: f32) -> f32 {
    (loss * w.sin() / (1.0 - loss * w.cos())).atan() / w
}

impl Line {
    pub fn new(sr: f32) -> Self {
        Line {
            buf: vec![0.0; (sr / 25.0) as usize], len: 1, pos: 0, period: 1.0,
            loss: 0.0, gain: 0.0, tune: 0.0, lp: 0.0, ap_in: 0.0, ap_out: 0.0,
        }
    }

    fn set_loss(&mut self, loss: f32) {
        self.loss = loss;
        let d = (self.period - self.len as f32 - filter_delay(loss, TAU / self.period)).max(0.05);
        self.tune = (1.0 - d) / (1.0 + d);
    }

    pub fn pluck(&mut self, p: Pluck, sr: f32) {
        let Pluck { hz, ring, ring_high, position, cutoff, level } = p;
        self.period = sr / hz;
        // Choose the loop filter that yields the wanted treble decay.
        let extra = (6.91 / hz * (1.0 / ring_high - 1.0 / ring)).max(0.0);
        let k = extra / (1.0 - (TAU * 4000.0 / sr).cos());
        let loss = if k < 1e-4 { 0.0 } else { ((2.0 * k + 1.0 - (4.0 * k + 1.0).sqrt()) / (2.0 * k)).min(0.8) };
        let w = TAU / self.period;
        // Leave the all-pass room to retune when damping makes the loop darker.
        self.len = ((self.period - filter_delay(loss, w) - 0.8) as usize).clamp(1, self.buf.len());
        self.set_loss(loss);
        let through = (1.0 - loss) / (1.0 - 2.0 * loss * w.cos() + loss * loss).sqrt();
        self.gain = (10f32.powf(-3.0 / (hz * ring)) / through).min(0.999_99);
        self.pos = 0;
        self.ap_in = 0.0;
        self.ap_out = 0.0;

        // An ideal pluck reaches the bridge as a pulse whose width is the
        // plucking point. Flesh rounds its corners: two passes round the loop
        // of a low-pass let the filter settle into the repeating shape.
        let edge = ((self.len as f32 * position) as usize).max(1);
        let coef = 1.0 - (-TAU * cutoff / sr).exp();
        let duty = edge as f32 / self.len as f32;
        let scale = level / (duty * (1.0 - duty)).max(0.01).sqrt();
        let (mut a, mut b) = (0.0, 0.0);
        for i in 0..self.len * 2 {
            let n = i % self.len;
            let x = if n < edge { 1.0 - duty } else { -duty };
            a += coef * (x - a);
            b += coef * (a - b);
            self.buf[n] = b * scale;
        }
        self.lp = 0.0;
    }

    /// Plucks again without stopping the string, as in tremolo picking.
    pub fn repluck(&mut self, p: Pluck, sr: f32) {
        let coef = 1.0 - (-TAU * p.cutoff / sr).exp();
        let edge = ((self.len as f32 * p.position) as usize).max(1);
        let duty = edge as f32 / self.len as f32;
        let scale = p.level / (duty * (1.0 - duty)).max(0.01).sqrt();
        let (mut a, mut b) = (0.0, 0.0);
        for i in 0..self.len * 2 {
            let n = i % self.len;
            a += coef * ((if n < edge { 1.0 - duty } else { -duty }) - a);
            b += coef * (a - b);
            if i >= self.len {
                let at = (self.pos + n) % self.len;
                self.buf[at] = self.buf[at] * 0.35 + b * scale;
            }
        }
    }

    /// The string a fraction of a period ago: what a pickup elsewhere hears.
    pub fn echo(&self, fraction: f32) -> f32 {
        let back = 1 + (self.len as f32 * fraction) as usize;
        self.buf[(self.pos + self.len - back.min(self.len)) % self.len]
    }

    pub fn damp(&mut self, seconds: f32, sr: f32) {
        self.gain *= (-self.period / (seconds * sr)).exp();
        let delay = self.loss / (1.0 - self.loss) + 0.6;
        self.set_loss(delay / (1.0 + delay));
    }

    pub fn tick(&mut self) -> f32 {
        let x = self.buf[self.pos];
        let y = self.tune * (x - self.ap_out) + self.ap_in;
        self.ap_in = x;
        self.ap_out = y;
        self.lp = y + self.loss * (self.lp - y);
        let out = self.lp * self.gain;
        self.buf[self.pos] = out;
        self.pos += 1;
        if self.pos == self.len { self.pos = 0; }
        out
    }
}
