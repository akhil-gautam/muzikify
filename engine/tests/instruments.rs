use muzikify_engine::presets::PRESETS;
use muzikify_engine::*;

const SR: f32 = 48_000.0;

fn dry() -> Engine {
    let mut e = Engine::new(SR);
    e.set_track(0, 0);
    e.set_strip(0, strip::REVERB, 0.0);
    render(&mut e, 0.2); // let parameter smoothing settle
    e
}

fn playing(instrument: Instrument) -> Engine {
    let mut e = dry();
    e.set_track(0, instrument);
    e
}

fn render(e: &mut Engine, seconds: f32) -> Vec<f32> {
    let mut out = Vec::new();
    for _ in 0..(seconds * SR / MAX_BLOCK as f32) as usize {
        e.process(MAX_BLOCK);
        out.extend(e.left.iter().zip(&e.right).map(|(l, r)| l + r));
    }
    out
}

fn rms(x: &[f32]) -> f32 { (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt() }

fn magnitude(x: &[f32], hz: f32) -> f64 {
    // Rotates instead of calling sin and cos for every sample.
    let step = std::f64::consts::TAU * hz as f64 / SR as f64;
    let fade = std::f64::consts::TAU / x.len() as f64;
    let turn = |(c, s): (f64, f64), (a, b): (f64, f64)| (c * a - s * b, c * b + s * a);
    let (by, fade_by) = ((step.cos(), step.sin()), (fade.cos(), fade.sin()));
    let (mut p, mut w) = ((1.0, 0.0), (1.0, 0.0));
    let (mut re, mut im) = (0.0, 0.0);
    for &v in x {
        let v = v as f64 * (0.5 - 0.5 * w.0);
        re += v * p.0;
        im += v * p.1;
        p = turn(p, by);
        w = turn(w, fade_by);
    }
    re.hypot(im)
}

/// Runs a check on every instrument, several at a time, and reports all failures.
fn for_each_instrument(check: impl Fn(Instrument, &presets::Preset) -> Result<(), String> + Sync) {
    let next = std::sync::atomic::AtomicUsize::new(0);
    let failures = std::sync::Mutex::new(Vec::new());
    std::thread::scope(|scope| {
        for _ in 0..4 {
            scope.spawn(|| loop {
                let i = next.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
                let Some(preset) = PRESETS.get(i) else { break };
                if let Err(e) = check(i, preset) {
                    failures.lock().unwrap().push(format!("{}: {e}", preset.name));
                }
            });
        }
    });
    let failures = failures.into_inner().unwrap();
    assert!(failures.is_empty(), "\n{}", failures.join("\n"));
}

fn ensure(ok: bool, message: impl FnOnce() -> String) -> Result<(), String> {
    if ok { Ok(()) } else { Err(message()) }
}

#[test]
fn notes_are_in_tune() {
    for_each_instrument(|instrument, preset| {
        if !preset.pitched { return Ok(()); }
        let mut wrong = String::new();
        for note in [33u8, 48, 60, 69, 81, 96] {
            let mut e = playing(instrument);
            if let Some(slot) = preset.vibrato { e.set_setting(0, slot, 0.0); }
            // Groups are deliberately spread around the pitch: ask for one player.
            let single: &[(usize, f32)] = match preset.name {
                "Synth lead" | "Synth pad" => &[(6, 0.0)],
                "Choir" => &[(3, 0.0)],
                "Accordion" => &[(0, 0.0)],
                _ => &[],
            };
            for &(slot, value) in single { e.set_setting(0, slot, value); }
            let allowed = if preset.name == "String ensemble" { 12 } else { 6 };
            e.note_on(0, note, 0.7);
            render(&mut e, 0.25); // past any slide into the note
            let x = render(&mut e, 0.8);
            let ideal = 440.0 * 2f32.powf((note as f32 - 69.0) / 12.0);
            let cents = (-30..=30).map(|c| c * 2).max_by(|&a, &b| {
                let m = |c: i32| magnitude(&x, ideal * 2f32.powf(c as f32 / 1200.0));
                m(a).total_cmp(&m(b))
            }).unwrap();
            if cents.abs() > allowed { wrong += &format!("note {note} is {cents} cents off; "); }
        }
        ensure(wrong.is_empty(), || wrong)
    });
}

#[test]
fn harder_strikes_are_louder() {
    for_each_instrument(|instrument, preset| {
        if !preset.touch { return Ok(()); }
        let level = |v| { let mut e = playing(instrument); e.note_on(0, 60, v); rms(&render(&mut e, 0.5)) };
        let levels = [level(0.3), level(0.6), level(1.0)];
        ensure(levels[0] < levels[1] && levels[1] < levels[2], || format!("{levels:?}"))
    });
}

#[test]
fn releasing_a_key_stops_the_note_but_the_pedal_holds_it() {
    for_each_instrument(|instrument, preset| {
        // Level a third of a second after the key goes up.
        let after = |pedal: bool, release: bool| {
            let mut e = playing(instrument);
            e.set_sustain(0, pedal);
            e.note_on(0, 60, 0.8);
            render(&mut e, 0.3);
            if release { e.note_off(0, 60); }
            render(&mut e, 0.33);
            (rms(&render(&mut e, 0.1)), e)
        };
        let (held, _) = after(false, false);
        if preset.pitched { ensure(held > 1e-4, || format!("held note is inaudible: {held}"))?; }
        if !preset.stops { return Ok(()); }
        let (released, mut e) = after(false, true);
        ensure(released < held * 0.5, || format!("release barely damps: {held} to {released}"))?;
        render(&mut e, 1.0);
        let tail = rms(&render(&mut e, 0.2));
        ensure(tail < 3e-4, || format!("still sounding after release: {tail}"))?;
        render(&mut e, 3.0);
        ensure(e.active_voices() == 0, || "voice never ends".into())?;

        let (pedalled, mut e) = after(true, true);
        ensure(pedalled > held * 0.7, || format!("pedal does not hold: {held} to {pedalled}"))?;
        e.set_sustain(0, false);
        render(&mut e, 1.2);
        let tail = rms(&render(&mut e, 0.2));
        ensure(tail < 3e-4, || format!("still sounding after pedal up: {tail}"))?;

        let (_, mut e) = after(false, false);
        e.set_sustain(0, true);
        let before = rms(&render(&mut e, 0.1));
        e.set_sustain(0, false);
        let later = rms(&render(&mut e, 0.1));
        ensure(later > before * 0.5, || "pedal up stopped a key still down".into())
    });
}

#[test]
fn sustained_instruments_hold_and_others_die_away() {
    for_each_instrument(|instrument, preset| {
        let mut e = playing(instrument);
        e.note_on(0, 60, 0.8);
        render(&mut e, 1.0);
        let early = rms(&render(&mut e, 0.5));
        render(&mut e, 6.0);
        let late = rms(&render(&mut e, 0.5));
        if preset.sustains { ensure(late > early * 0.6, || format!("fades from {early} to {late}")) }
        else { ensure(late < early * 0.8 || early < 1e-5, || format!("does not fade: {early} to {late}")) }
    });
}

#[test]
fn every_key_at_full_velocity_stays_finite_and_in_range() {
    for_each_instrument(|instrument, _| {
        let mut e = Engine::new(SR);
    e.set_track(0, 0);
        e.set_track(0, instrument);
        e.set_param(VOLUME, 1.0);
        e.set_strip(0, strip::REVERB, 1.0);
        e.set_sustain(0, true);
        for n in 0..=127 { e.note_on(0, n, 1.0); e.process(MAX_BLOCK); }
        for _ in 0..1500 {
            e.process(MAX_BLOCK);
            ensure(e.left.iter().chain(&e.right).all(|x| x.is_finite() && x.abs() <= 1.0), || "output out of range".into())?;
        }
        Ok(())
    });
}

#[test]
fn damper_stops_high_partials_before_low_ones() {
    let mut e = dry();
    e.note_on(0, 48, 0.9);
    let before = render(&mut e, 0.3);
    e.note_off(0, 48);
    render(&mut e, 0.05);
    let after = render(&mut e, 0.1);
    let tail = &before[before.len() - after.len()..];
    let kept = |hz: f32| magnitude(&after, hz) / magnitude(tail, hz);
    let f0 = 440.0 * 2f32.powf((48.0 - 69.0) / 12.0);
    assert!(kept(f0) > 1.5 * kept(f0 * 6.0), "{} vs {}", kept(f0), kept(f0 * 6.0));
}

#[test]
fn hall_tail_dies_away() {
    let mut e = Engine::new(SR);
    e.set_track(0, 0);
    e.set_strip(0, strip::REVERB, 1.0);
    e.note_on(0, 72, 1.0);
    render(&mut e, 0.3);
    e.note_off(0, 72);
    render(&mut e, 0.5);
    let early = rms(&render(&mut e, 0.2));
    render(&mut e, 5.0);
    assert!(early > 1e-4 && rms(&render(&mut e, 0.2)) < early * 0.001);
}

#[test]
fn switching_instrument_fades_the_old_one_and_plays_the_new_one() {
    let mut e = dry();
    e.note_on(0, 60, 0.8);
    render(&mut e, 0.2);
    e.set_track(0, instrument("Classical guitar"));
    render(&mut e, 2.5);
    assert_eq!(e.active_voices(), 0);
    e.note_on(0, 60, 0.8);
    assert!(rms(&render(&mut e, 0.2)) > 0.005);
}

#[test]
fn violin_sustains_while_bowed_and_vibrato_moves_the_pitch() {
    let mut e = playing(instrument("Violin"));
    e.note_on(0, 69, 0.7);
    render(&mut e, 1.0);
    let early = rms(&render(&mut e, 0.5));
    render(&mut e, 8.0);
    assert!(rms(&render(&mut e, 0.5)) > early * 0.8);

    let carrier = |amount| {
        let mut e = playing(instrument("Violin"));
        e.set_setting(0, 2, amount);
        e.note_on(0, 81, 0.7);
        render(&mut e, 1.0);
        let x = render(&mut e, 1.0);
        magnitude(&x, 880.0) / rms(&x) as f64
    };
    // Vibrato spreads energy away from the exact pitch.
    assert!(carrier(1.0) < 0.7 * carrier(0.0));
}

#[test]
fn guitar_harmonics_sound_an_octave_up() {
    let mut e = playing(instrument("Classical guitar"));
    e.set_setting(0, 2, 2.0);
    e.note_on(0, 57, 0.7);
    let x = render(&mut e, 1.0);
    assert!(magnitude(&x, 440.0) > 20.0 * magnitude(&x, 220.0));
}
