//! One instrument at work: its voices, the body they sound through, and its
//! effects.

use crate::body::Body;
use crate::fx::Chain;
use crate::presets::Preset;
use crate::resonance::Resonance;
use crate::voice::{Controls, Playable, Settings};
use crate::MAX_BLOCK;

/// Longer than any body or open string keeps ringing.
const TAIL_SECONDS: f32 = 6.0;

pub struct Section {
    preset: &'static Preset,
    pub settings: Settings,
    pub voices: Box<dyn Playable>,
    body: Option<Body>,
    strings: Option<Resonance>,
    chain: Chain,
    trim: f32,
    left: [f32; MAX_BLOCK],
    right: [f32; MAX_BLOCK],
    /// Seconds since the last voice stopped.
    idle: f32,
}

impl Section {
    pub fn new(preset: &'static Preset, sr: f32) -> Self {
        Section {
            preset,
            settings: preset.defaults,
            voices: (preset.voices)(sr),
            body: (preset.body)(sr),
            strings: preset.strings.map(|_| Resonance::new(sr)),
            chain: Chain::new(preset.shelf_hz, sr),
            trim: 10f32.powf(preset.trim / 20.0),
            left: [0.0; MAX_BLOCK],
            right: [0.0; MAX_BLOCK],
            idle: TAIL_SECONDS,
        }
    }

    pub fn is_silent(&self) -> bool { self.voices.active() == 0 && self.idle >= TAIL_SECONDS }

    /// Adds this instrument to the mix.
    pub fn render(&mut self, controls: &Controls, left: &mut [f32], right: &mut [f32]) {
        if self.voices.active() > 0 {
            self.idle = 0.0;
        } else if self.idle >= TAIL_SECONDS {
            return; // silent instruments cost nothing
        } else {
            self.idle += left.len() as f32 / controls.sr;
        }
        let frames = left.len();
        let (l, r) = (&mut self.left[..frames], &mut self.right[..frames]);
        l.fill(0.0);
        r.fill(0.0);
        if let Some(body) = &mut self.body {
            let input = body.input(frames);
            self.voices.render(controls, &self.settings, input.0, input.1);
            body.render(l, r);
        } else {
            self.voices.render(controls, &self.settings, l, r);
        }
        if let (Some(strings), Some((amount, always_open))) = (&mut self.strings, self.preset.strings) {
            let input = strings.input(frames);
            input.0.copy_from_slice(l);
            input.1.copy_from_slice(r);
            l.fill(0.0);
            r.fill(0.0);
            strings.render(controls, amount(&self.settings), always_open, l, r);
        }
        self.chain.render(&(self.preset.fx)(&self.settings), self.trim, l, r, left, right);
    }
}
