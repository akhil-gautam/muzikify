//! Small concert hall: diffused input into an eight-line feedback delay network.

const LINES: usize = 8;
const LENGTHS_MS: [f32; LINES] = [29.7, 37.1, 41.1, 47.7, 53.3, 59.9, 67.3, 73.1];
const DIFFUSERS_MS: [f32; 4] = [4.8, 3.6, 12.7, 9.3];
const PREDELAY_MS: f32 = 14.0;
const DECAY_SECONDS: f32 = 2.1;

struct Delay { buf: Vec<f32>, pos: usize }

impl Delay {
    fn new(ms: f32, sr: f32) -> Self { Delay { buf: vec![0.0; (ms * sr / 1000.0) as usize + 1], pos: 0 } }
    fn read(&self) -> f32 { self.buf[self.pos] }
    fn write(&mut self, x: f32) {
        self.buf[self.pos] = x;
        self.pos += 1;
        if self.pos == self.buf.len() { self.pos = 0; }
    }
}

pub struct Reverb {
    predelay: Delay,
    diffusers: [Delay; 4],
    lines: [Delay; LINES],
    feedback: [f32; LINES],
    lowpass: [f32; LINES],
    damping: f32,
    low: f32,
    low_coef: f32,
}

impl Reverb {
    pub fn new(sr: f32) -> Self {
        let coef = |hz: f32| 1.0 - (-std::f32::consts::TAU * hz / sr).exp();
        Reverb {
            predelay: Delay::new(PREDELAY_MS, sr),
            diffusers: DIFFUSERS_MS.map(|ms| Delay::new(ms, sr)),
            lines: LENGTHS_MS.map(|ms| Delay::new(ms, sr)),
            feedback: LENGTHS_MS.map(|ms| 10f32.powf(-3.0 * ms / 1000.0 / DECAY_SECONDS)),
            lowpass: [0.0; LINES],
            damping: coef(5200.0),
            low: 0.0,
            low_coef: coef(140.0),
        }
    }

    pub fn tick(&mut self, input: f32) -> (f32, f32) {
        // Keep bass out of the hall so the left hand stays clear. The tiny
        // offset keeps the feedback loop out of denormal range.
        self.low += self.low_coef * (input - self.low);
        let mut x = self.predelay.read();
        self.predelay.write((input - self.low) * 0.35 + 1e-15);
        for d in &mut self.diffusers {
            let delayed = d.read();
            let fed = x + delayed * 0.62;
            d.write(fed);
            x = delayed - fed * 0.62;
        }

        let mut out = [0.0f32; LINES];
        for i in 0..LINES {
            self.lowpass[i] += self.damping * (self.lines[i].read() - self.lowpass[i]);
            out[i] = self.lowpass[i] * self.feedback[i];
        }
        // Householder matrix: every line feeds every other without losing energy.
        let mix = out.iter().sum::<f32>() * (2.0 / LINES as f32);
        for i in 0..LINES {
            self.lines[i].write(out[i] - mix + if i % 2 == 0 { x } else { -x });
        }
        (
            (out[0] + out[1] - out[2] - out[3] + out[4] + out[5] - out[6] - out[7]) * 0.5,
            (out[0] - out[1] - out[2] + out[3] + out[4] - out[5] - out[6] + out[7]) * 0.5,
        )
    }
}
