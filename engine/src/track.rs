//! One track: an instrument with its own keys, pedal, controls and channel.

use crate::presets::PRESETS;
use crate::section::Section;
use crate::strip::Strip;
use crate::voice::{Controls, KEYS, LOWEST_NOTE};
use crate::MAX_BLOCK;

pub struct Track {
    pub instrument: usize,
    pub section: Section,
    /// The previous instrument, fading out after a change.
    leaving: Option<Section>,
    controls: Controls,
    pub strip: Strip,
    left: [f32; MAX_BLOCK],
    right: [f32; MAX_BLOCK],
}

impl Track {
    pub fn new(instrument: usize, sr: f32) -> Self {
        Track {
            instrument,
            section: Section::new(&PRESETS[instrument], sr),
            leaving: None,
            controls: Controls { sr, sustain: false, keys_down: [false; KEYS] },
            strip: Strip::new(sr),
            left: [0.0; MAX_BLOCK],
            right: [0.0; MAX_BLOCK],
        }
    }

    /// Notes still sounding on the previous instrument fade out naturally.
    pub fn set_instrument(&mut self, instrument: usize) {
        if instrument == self.instrument { return; }
        self.instrument = instrument;
        let next = Section::new(&PRESETS[instrument], self.controls.sr);
        let mut old = std::mem::replace(&mut self.section, next);
        old.voices.fade_all(0.15);
        self.leaving = Some(old);
        self.controls.keys_down = [false; KEYS];
    }

    pub fn note_on(&mut self, note: u8, velocity: f32) {
        if !(LOWEST_NOTE..LOWEST_NOTE + KEYS as u8).contains(&note) { return; }
        if velocity <= 0.0 { return self.note_off(note); }
        self.controls.keys_down[(note - LOWEST_NOTE) as usize] = true;
        self.section.voices.note_on(note, velocity, &self.section.settings);
    }

    pub fn note_off(&mut self, note: u8) {
        if let Some(key) = note.checked_sub(LOWEST_NOTE).and_then(|k| self.controls.keys_down.get_mut(k as usize)) {
            *key = false;
        }
        self.section.voices.note_off(note, self.controls.sustain);
    }

    pub fn set_sustain(&mut self, down: bool) {
        self.controls.sustain = down;
        if !down { self.section.voices.pedal_up(); }
    }

    pub fn all_notes_off(&mut self) {
        self.controls.sustain = false;
        self.controls.keys_down = [false; KEYS];
        self.section.voices.fade_all(0.05);
    }

    pub fn active(&self) -> usize {
        self.section.voices.active() + self.leaving.as_ref().map_or(0, |s| s.voices.active())
    }

    pub fn render(&mut self, silent: bool, out: [&mut [f32]; 2], reverb: &mut [f32], echo: &mut [f32]) {
        let frames = out[0].len();
        let (l, r) = (&mut self.left[..frames], &mut self.right[..frames]);
        l.fill(0.0);
        r.fill(0.0);
        self.section.render(&self.controls, l, r);
        if let Some(old) = &mut self.leaving {
            old.render(&self.controls, l, r);
            if old.is_silent() { self.leaving = None; }
        }
        self.strip.render(silent, l, r, out, reverb, echo);
    }
}
