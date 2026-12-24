//! Every instrument: which family plays it, what body it sounds through, how
//! its controls start out, and how it is balanced against the others.
//!
//! Position in the list is the instrument's id. Names, order and starting
//! values are repeated in src/audio/instruments.ts; tests/sound.mjs checks
//! that they agree.

use crate::body::{Body, Mode};
use crate::bowed::{self, Bowed, BowedSpec};
use crate::drums::{Drum, Set};
use crate::fx::{Fx, NONE};
use crate::piano::{self, Piano};
use crate::plucked::{self, Plucked, PluckedSpec};
use crate::struck::{self, Struck, StruckSpec};
use crate::synth::{self, Synth};
use crate::tone::{self, Tone, ToneSpec};
use crate::voice::{settings, Playable, Pool, Settings};

pub struct Preset {
    pub name: &'static str,
    /// Has definite pitch, unlike a drum kit.
    pub pitched: bool,
    /// Plays louder when struck harder.
    pub touch: bool,
    /// Sounds for as long as the key is held.
    pub sustains: bool,
    /// Falls silent soon after the key is released.
    pub stops: bool,
    /// The setting that adds vibrato, if any.
    pub vibrato: Option<usize>,
    pub defaults: Settings,
    /// Loudness correction in dB, set with `npm run measure`.
    pub trim: f32,
    pub shelf_hz: f32,
    pub fx: fn(&Settings) -> Fx,
    pub voices: fn(f32) -> Box<dyn Playable>,
    pub body: fn(f32) -> Option<Body>,
    /// Open strings that ring along: how much, and whether they are never damped.
    pub strings: Option<(fn(&Settings) -> f32, bool)>,
}

fn no_fx(_: &Settings) -> Fx { NONE }
fn no_body(_: f32) -> Option<Body> { None }

const BASE: Preset = Preset {
    name: "", pitched: true, touch: true, sustains: false, stops: true, vibrato: None, defaults: [0.0; 12],
    trim: 0.0, shelf_hz: 1000.0, fx: no_fx, voices: |sr| Box::new(Pool::new(1, sr, |_| Piano::new())), body: no_body, strings: None,
};

fn wood(modes: &[(f32, f32, f32, f32)], scale: f32, direct: f32, lowpass: f32, sr: f32) -> Option<Body> {
    let modes = modes.iter().map(|&(hz, q, l, r)| Mode::new(hz * scale, q, l, r, sr)).collect();
    Some(Body::new(modes, direct, lowpass, sr))
}
const GUITAR_BODY: &[(f32, f32, f32, f32)] = &[
    (98.0, 9.0, 0.75, 0.75), (196.0, 12.0, 0.75, 0.65), (247.0, 16.0, 0.30, 0.45), (392.0, 14.0, 0.45, 0.20),
    (515.0, 16.0, 0.12, 0.38), (730.0, 10.0, 0.30, 0.12), (1150.0, 5.0, 0.12, 0.28),
];
/// A stretched skin instead of a wooden top: fewer, broader, higher resonances.
const SKIN_BODY: &[(f32, f32, f32, f32)] = &[
    (300.0, 4.0, 0.6, 0.6), (620.0, 4.5, 0.75, 0.6), (980.0, 5.0, 0.5, 0.65), (1700.0, 4.0, 0.45, 0.4), (2900.0, 4.0, 0.35, 0.4),
];
const ERHU_BODY: &[(f32, f32, f32, f32)] = &[
    (320.0, 4.0, 0.45, 0.45), (560.0, 6.0, 0.95, 0.85), (900.0, 7.0, 0.85, 1.0), (1350.0, 7.0, 0.6, 0.5),
    (2200.0, 6.0, 0.6, 0.7), (3300.0, 6.0, 0.35, 0.3),
];

fn pluck_voices(spec: &'static PluckedSpec, sr: f32) -> Box<dyn Playable> {
    Box::new(Pool::new(24, sr, move |seed| Plucked::new(spec, seed, sr)))
}
fn bowed_voices(spec: &'static BowedSpec, sr: f32) -> Box<dyn Playable> {
    Box::new(Pool::new(16, sr, move |seed| Bowed::new(spec, seed, sr)))
}
fn tone_voices(spec: &'static ToneSpec, sr: f32) -> Box<dyn Playable> {
    Box::new(Pool::new(16, sr, move |seed| Tone::new(spec, seed)))
}
fn struck_voices(spec: &'static StruckSpec, sr: f32) -> Box<dyn Playable> {
    Box::new(Pool::new(32, sr, move |seed| Struck::new(spec, seed)))
}

const PLUCKED: Preset = Preset { defaults: settings(&[(0, 0.5)]), vibrato: Some(plucked::VIBRATO), ..BASE };
const BOWED: Preset = Preset {
    sustains: true, vibrato: Some(2), defaults: settings(&[(1, 0.5), (2, 0.5), (3, 0.5)]), shelf_hz: 1400.0,
    fx: |s| Fx { treble: 1.0 - 0.72 * s[bowed::MUTE], gain: 1.0 - 0.15 * s[bowed::MUTE], ..NONE }, ..BASE
};
const BLOWN: Preset = Preset {
    sustains: true, vibrato: Some(tone::VIBRATO), defaults: settings(&[(1, 0.5), (2, 0.4), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BASE
};
const STRUCK: Preset = Preset { stops: false, defaults: settings(&[(0, 0.5), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BASE };
const DRUMS: Preset = Preset { pitched: false, stops: false, defaults: settings(&[(0, 0.5), (1, 0.5)]), ..BASE };
const SYNTH: Preset = Preset {
    sustains: true, vibrato: Some(synth::VIBRATO), voices: |sr| Box::new(Pool::new(16, sr, Synth::new)),
    fx: |s| Fx { chorus: s[synth::CHORUS], drive: s[synth::DRIVE], ..NONE }, ..BASE
};

pub static PRESETS: [Preset; 63] = [
    Preset {
        name: "Grand piano", defaults: piano::DEFAULTS, shelf_hz: 1100.0,
        voices: |sr| Box::new(Pool::new(48, sr, |_| Piano::new())),
        // The middle of the resonance control is the natural amount.
        strings: Some((|s| s[piano::RESONANCE] * 2.0, false)),
        // A closed lid keeps the brilliance inside the case.
        fx: |s| Fx { treble: 0.2 + 0.8 * s[piano::LID], gain: 0.8 + 0.2 * s[piano::LID], ..NONE }, ..BASE
    },
    Preset { name: "Classical guitar", voices: |sr| pluck_voices(&plucked::CLASSICAL, sr), body: |sr| wood(GUITAR_BODY, 1.0, 0.6, 5500.0, sr), ..PLUCKED },
    Preset { name: "Violin", voices: |sr| bowed_voices(&bowed::VIOLIN, sr), body: |sr| Some(bowed::body(1.0, 2600.0, 1.088, 0.10, 7000.0, sr)), ..BOWED },
    // ---- bowed
    Preset { name: "Viola", trim: 0.2, voices: |sr| bowed_voices(&bowed::VIOLA, sr), body: |sr| Some(bowed::body(0.80, 2000.0, 1.092, 0.10, 6000.0, sr)), shelf_hz: 1100.0, ..BOWED },
    Preset { name: "Cello", trim: 0.7, voices: |sr| bowed_voices(&bowed::CELLO, sr), body: |sr| Some(bowed::body(0.39, 1300.0, 1.105, 0.12, 5000.0, sr)), shelf_hz: 700.0, ..BOWED },
    Preset { name: "Double bass", trim: 0.9, voices: |sr| bowed_voices(&bowed::DOUBLE_BASS, sr), body: |sr| Some(bowed::body(0.23, 800.0, 1.115, 0.16, 3800.0, sr)), shelf_hz: 450.0, ..BOWED },
    Preset {
        name: "String ensemble", trim: 1.9, voices: |sr| Box::new(Pool::new(12, sr, move |seed| Bowed::new(&bowed::ENSEMBLE, seed, sr))),
        body: |sr| Some(bowed::body(0.62, 1900.0, 1.105, 0.22, 6500.0, sr)), shelf_hz: 1100.0,
        defaults: settings(&[(1, 0.5), (2, 0.5), (6, 1.0)]), ..BOWED
    },
    Preset {
        name: "Erhu", trim: 0.5, voices: |sr| bowed_voices(&bowed::ERHU, sr), body: |sr| wood(ERHU_BODY, 1.0, 0.12, 6000.0, sr),
        defaults: settings(&[(1, 0.5), (2, 0.6), (3, 0.5), (5, 0.35)]), ..BOWED
    },
    // ---- plucked
    Preset { name: "Steel-string guitar", trim: -4.1, voices: |sr| pluck_voices(&plucked::STEEL, sr), body: |sr| wood(GUITAR_BODY, 1.04, 0.7, 9000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0)]), ..PLUCKED },
    Preset {
        name: "Electric guitar", trim: -8.1, voices: |sr| pluck_voices(&plucked::ELECTRIC, sr), shelf_hz: 1500.0,
        defaults: settings(&[(0, 0.5), (1, 1.0), (4, 0.5), (8, 0.15), (9, 0.5), (10, 0.2)]),
        fx: |s| Fx { treble: 3f32.powf(2.0 * s[plucked::TONE] - 1.0), drive: s[plucked::DRIVE], cabinet: Some(4800.0), chorus: s[plucked::CHORUS], ..NONE }, ..PLUCKED
    },
    Preset {
        name: "Electric bass", trim: -6.7, voices: |sr| pluck_voices(&plucked::BASS, sr), shelf_hz: 700.0,
        defaults: settings(&[(0, 0.5), (4, 0.5), (8, 0.05), (9, 0.5)]),
        fx: |s| Fx { treble: 3f32.powf(2.0 * s[plucked::TONE] - 1.0), drive: s[plucked::DRIVE], cabinet: Some(3800.0), ..NONE }, ..PLUCKED
    },
    Preset { name: "Harp", trim: -3.0, stops: false, voices: |sr| pluck_voices(&plucked::HARP, sr), body: |sr| wood(GUITAR_BODY, 1.35, 0.75, 7000.0, sr), vibrato: None, ..PLUCKED },
    Preset {
        name: "Harpsichord", trim: -10.5, touch: false, voices: |sr| pluck_voices(&plucked::HARPSICHORD, sr), body: |sr| wood(GUITAR_BODY, 1.2, 0.8, 12000.0, sr),
        defaults: settings(&[(0, 0.5), (1, 1.0), (3, 1.0)]), vibrato: None, ..PLUCKED
    },
    Preset { name: "Banjo", trim: 2.0, voices: |sr| pluck_voices(&plucked::BANJO, sr), body: |sr| wood(SKIN_BODY, 1.0, 0.35, 9000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0)]), ..PLUCKED },
    Preset { name: "Ukulele", trim: 3.2, voices: |sr| pluck_voices(&plucked::UKULELE, sr), body: |sr| wood(GUITAR_BODY, 1.95, 0.55, 5500.0, sr), ..PLUCKED },
    Preset { name: "Mandolin", trim: -1.1, voices: |sr| pluck_voices(&plucked::MANDOLIN, sr), body: |sr| wood(GUITAR_BODY, 1.8, 0.6, 9000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0)]), ..PLUCKED },
    Preset {
        name: "Sitar", trim: -4.2, voices: |sr| pluck_voices(&plucked::SITAR, sr), body: |sr| wood(GUITAR_BODY, 1.25, 0.8, 9500.0, sr),
        defaults: settings(&[(0, 0.5), (1, 1.0), (5, 0.6), (6, 0.12), (7, 0.2), (11, 0.6)]),
        strings: Some((|s| s[plucked::SYMPATHY] * 2.4, true)), stops: false, ..PLUCKED
    },
    Preset { name: "Koto", trim: -0.3, stops: false, voices: |sr| pluck_voices(&plucked::KOTO, sr), body: |sr| wood(GUITAR_BODY, 1.5, 0.7, 8000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0)]), ..PLUCKED },
    Preset { name: "Oud", trim: -0.4, voices: |sr| pluck_voices(&plucked::OUD, sr), body: |sr| wood(GUITAR_BODY, 1.1, 0.5, 5500.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0), (6, 0.15), (7, 0.2)]), ..PLUCKED },
    Preset { name: "Pipa", trim: 1.3, voices: |sr| pluck_voices(&plucked::PIPA, sr), body: |sr| wood(GUITAR_BODY, 2.1, 0.6, 9000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0), (7, 0.15)]), ..PLUCKED },
    Preset { name: "Shamisen", trim: 1.3, voices: |sr| pluck_voices(&plucked::SHAMISEN, sr), body: |sr| wood(SKIN_BODY, 0.85, 0.35, 8000.0, sr), defaults: settings(&[(0, 0.5), (1, 1.0), (5, 0.35)]), ..PLUCKED },
    Preset { name: "Hammered dulcimer", trim: -2.8, stops: false, vibrato: None, voices: |sr| pluck_voices(&plucked::DULCIMER, sr), body: |sr| wood(GUITAR_BODY, 1.4, 0.75, 9000.0, sr), ..PLUCKED },
    // ---- woodwind
    Preset { name: "Flute", trim: -2.5, voices: |sr| tone_voices(&tone::FLUTE, sr), ..BLOWN },
    Preset { name: "Piccolo", trim: -3.0, voices: |sr| tone_voices(&tone::PICCOLO, sr), ..BLOWN },
    Preset { name: "Recorder", trim: -2.8, voices: |sr| tone_voices(&tone::RECORDER, sr), ..BLOWN },
    Preset { name: "Pan flute", trim: -3.2, voices: |sr| tone_voices(&tone::PAN_FLUTE, sr), ..BLOWN },
    Preset { name: "Clarinet", trim: -3.0, voices: |sr| tone_voices(&tone::CLARINET, sr), defaults: settings(&[(1, 0.5), (2, 0.1), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BLOWN },
    Preset { name: "Oboe", trim: -3.2, voices: |sr| tone_voices(&tone::OBOE, sr), ..BLOWN },
    Preset { name: "English horn", trim: -3.2, voices: |sr| tone_voices(&tone::ENGLISH_HORN, sr), ..BLOWN },
    Preset { name: "Bassoon", trim: -2.9, voices: |sr| tone_voices(&tone::BASSOON, sr), ..BLOWN },
    Preset { name: "Alto saxophone", trim: -3.0, voices: |sr| tone_voices(&tone::ALTO_SAX, sr), ..BLOWN },
    Preset { name: "Tenor saxophone", trim: -2.9, voices: |sr| tone_voices(&tone::TENOR_SAX, sr), ..BLOWN },
    Preset { name: "Bansuri", trim: -2.4, voices: |sr| tone_voices(&tone::BANSURI, sr), defaults: settings(&[(1, 0.5), (2, 0.5), (3, 0.45), (4, 0.5), (6, 0.3), (7, 0.5)]), ..BLOWN },
    Preset { name: "Shakuhachi", trim: -2.8, voices: |sr| tone_voices(&tone::SHAKUHACHI, sr), defaults: settings(&[(1, 0.5), (2, 0.5), (3, 0.35), (4, 0.5), (6, 0.3), (7, 0.5)]), ..BLOWN },
    Preset { name: "Duduk", trim: -2.1, voices: |sr| tone_voices(&tone::DUDUK, sr), defaults: settings(&[(1, 0.5), (2, 0.6), (3, 0.4), (4, 0.5), (6, 0.2), (7, 0.5)]), ..BLOWN },
    Preset { name: "Harmonica", trim: -3.3, voices: |sr| tone_voices(&tone::HARMONICA, sr), ..BLOWN },
    // ---- brass
    Preset { name: "Trumpet", trim: -2.8, voices: |sr| tone_voices(&tone::TRUMPET, sr), defaults: settings(&[(1, 0.5), (2, 0.25), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BLOWN },
    Preset { name: "Trombone", trim: -2.4, voices: |sr| tone_voices(&tone::TROMBONE, sr), defaults: settings(&[(1, 0.5), (2, 0.2), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BLOWN },
    Preset { name: "French horn", trim: -2.3, voices: |sr| tone_voices(&tone::FRENCH_HORN, sr), defaults: settings(&[(1, 0.5), (2, 0.1), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BLOWN },
    Preset { name: "Tuba", trim: -2.6, voices: |sr| tone_voices(&tone::TUBA, sr), defaults: settings(&[(1, 0.5), (2, 0.1), (3, 0.5), (4, 0.5), (7, 0.5)]), ..BLOWN },
    // ---- keyboards
    Preset { name: "Pipe organ", trim: -5.0, touch: false, vibrato: None, voices: |sr| Box::new(Pool::new(32, sr, |seed| Tone::new(&tone::PIPE_ORGAN, seed))), defaults: settings(&[(1, 1.0), (2, 1.0), (3, 1.0)]), ..BLOWN },
    Preset {
        name: "Tonewheel organ", trim: -2.1, touch: false, vibrato: None, voices: |sr| Box::new(Pool::new(32, sr, |seed| Tone::new(&tone::TONEWHEEL, seed))),
        defaults: settings(&[(0, 1.0), (1, 1.0), (2, 1.0), (9, 1.0), (10, 1.0), (11, 0.1)]),
        fx: |s| Fx { rotary: s[10], drive: 0.5 * s[11], ..NONE }, ..BLOWN
    },
    Preset { name: "Accordion", trim: -2.5, vibrato: None, voices: |sr| tone_voices(&tone::ACCORDION, sr), defaults: settings(&[(0, 1.0), (1, 0.4), (4, 0.5)]), ..BLOWN },
    Preset {
        name: "Electric piano", trim: 1.9, stops: true, voices: |sr| struck_voices(&struck::ELECTRIC_PIANO, sr),
        defaults: settings(&[(0, 0.5), (2, 0.3), (3, 0.5), (4, 0.5), (6, 0.35), (7, 0.5), (8, 0.2), (9, 0.5)]),
        fx: |s| Fx { tremolo: (0.7 * s[struck::MOTOR], 1.5 + 7.0 * s[struck::MOTOR_SPEED], 1.0), chorus: s[struck::CHORUS], ..NONE }, ..STRUCK
    },
    Preset { name: "Celesta", trim: 3.7, stops: true, voices: |sr| struck_voices(&struck::CELESTA, sr), ..STRUCK },
    // ---- tuned percussion
    Preset { name: "Marimba", trim: 4.4, voices: |sr| struck_voices(&struck::MARIMBA, sr), ..STRUCK },
    Preset { name: "Xylophone", trim: 7.8, voices: |sr| struck_voices(&struck::XYLOPHONE, sr), ..STRUCK },
    Preset {
        name: "Vibraphone", trim: 2.5, stops: true, voices: |sr| struck_voices(&struck::VIBRAPHONE, sr),
        defaults: settings(&[(0, 0.5), (2, 0.5), (3, 0.5), (4, 0.5), (9, 0.5)]),
        // Spinning discs open and close the tubes under the bars.
        fx: |s| Fx { tremolo: (0.8 * s[struck::MOTOR], 1.0 + 8.0 * s[struck::MOTOR_SPEED], 0.15), ..NONE }, ..STRUCK
    },
    Preset { name: "Glockenspiel", trim: -0.2, voices: |sr| struck_voices(&struck::GLOCKENSPIEL, sr), ..STRUCK },
    Preset { name: "Tubular bells", trim: 0.5, voices: |sr| struck_voices(&struck::TUBULAR_BELLS, sr), ..STRUCK },
    Preset { name: "Kalimba", trim: 3.3, voices: |sr| struck_voices(&struck::KALIMBA, sr), body: |sr| wood(GUITAR_BODY, 1.6, 0.8, 9000.0, sr), ..STRUCK },
    Preset { name: "Steelpan", trim: 4.2, voices: |sr| struck_voices(&struck::STEELPAN, sr), ..STRUCK },
    Preset { name: "Handpan", trim: 1.3, voices: |sr| struck_voices(&struck::HANDPAN, sr), ..STRUCK },
    Preset { name: "Music box", trim: 1.9, voices: |sr| struck_voices(&struck::MUSIC_BOX, sr), ..STRUCK },
    Preset { name: "Timpani", trim: 1.5, voices: |sr| struck_voices(&struck::TIMPANI, sr), ..STRUCK },
    // ---- drums
    Preset { name: "Drum kit", trim: 1.0, voices: |sr| Box::new(Pool::new(32, sr, |seed| Drum::new(Set::Kit, seed))), defaults: settings(&[(0, 0.5), (1, 0.5), (2, 1.0)]), ..DRUMS },
    Preset { name: "Tabla", trim: 0.4, voices: |sr| Box::new(Pool::new(24, sr, |seed| Drum::new(Set::Tabla, seed))), defaults: settings(&[(0, 0.5), (1, 0.5), (5, 0.4)]), ..DRUMS },
    Preset { name: "Hand percussion", trim: 3.4, voices: |sr| Box::new(Pool::new(32, sr, |seed| Drum::new(Set::Hand, seed))), ..DRUMS },
    // ---- voice and electronic
    Preset {
        name: "Choir", trim: -1.6, voices: |sr| Box::new(Pool::new(12, sr, |seed| Tone::new(&tone::CHOIR, seed))),
        defaults: settings(&[(1, 0.5), (2, 0.5), (3, 1.0), (7, 0.5)]), ..BLOWN
    },
    Preset { name: "Synth lead", trim: 0.4, defaults: settings(&[(1, 0.55), (2, 0.25), (3, 0.35), (4, 0.10), (5, 0.35), (6, 0.35), (9, 0.3), (10, 0.2)]), ..SYNTH },
    Preset { name: "Synth pad", trim: 1.3, stops: false, defaults: settings(&[(1, 0.48), (2, 0.10), (3, 0.0), (4, 0.60), (5, 0.70), (6, 0.6), (8, 0.2), (9, 0.1), (10, 0.7)]), ..SYNTH },
    Preset { name: "Synth bass", trim: -2.5, vibrato: None, defaults: settings(&[(1, 0.30), (2, 0.45), (3, 0.55), (4, 0.05), (5, 0.25), (8, 0.6), (11, 0.15)]), ..SYNTH },
    Preset { name: "Theremin", trim: -2.6, voices: |sr| tone_voices(&tone::THEREMIN, sr), defaults: settings(&[(2, 0.5), (3, 0.6), (4, 0.5), (6, 0.15), (7, 0.6)]), ..BLOWN },
];
