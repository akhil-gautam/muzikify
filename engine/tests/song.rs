use muzikify_engine::*;

const SR: f32 = 48_000.0;

/// Records the left+right output for a number of seconds.
fn render(e: &mut Engine, seconds: f32) -> Vec<f32> {
    let mut out = Vec::new();
    while out.len() < (seconds * SR) as usize {
        e.process(MAX_BLOCK);
        out.extend(e.left.iter().zip(&e.right).map(|(l, r)| l + r));
    }
    out
}
fn rms(x: &[f32]) -> f32 { (x.iter().map(|v| v * v).sum::<f32>() / x.len() as f32).sqrt() }
fn at(x: &[f32], from: f32, to: f32) -> &[f32] { &x[(from * SR) as usize..(to * SR) as usize] }

/// Dry organ tracks: they start and stop fast, so timing is easy to see.
fn organs(count: usize) -> Engine {
    let mut e = Engine::new(SR);
    for t in 0..count {
        e.set_track(t, instrument("Tonewheel organ"));
        e.set_setting(t, 10, 0.0);
        e.set_strip(t, strip::REVERB, 0.0);
    }
    render(&mut e, 0.5);
    e
}

/// When sound starts, in samples.
fn onsets(x: &[f32]) -> Vec<usize> {
    let mut found = Vec::new();
    let mut quiet = 5000;
    for (i, v) in x.iter().enumerate() {
        if v.abs() > 0.004 {
            if quiet > 1500 { found.push(i); }
            quiet = 0;
        } else { quiet += 1; }
    }
    found
}

#[test]
fn notes_play_on_time_at_the_song_tempo() {
    let mut e = organs(1);
    e.set_param(TEMPO, 137.0);
    let beats = [0.0, 1.0, 1.75, 3.0, 4.3333];
    let song: Vec<f32> = beats.iter().flat_map(|&b| [b, b + 0.25, 0.0, 69.0, 0.8]).collect();
    e.set_song(&song);
    e.play(0.0, 0.0);
    let heard = onsets(&render(&mut e, 3.0));
    assert_eq!(heard.len(), beats.len(), "{heard:?}");
    for (h, b) in heard.iter().zip(beats) {
        let error = *h as f32 - heard[0] as f32 - b * 60.0 / 137.0 * SR;
        assert!(error.abs() < 40.0, "beat {b} is {error} samples off");
    }
}

#[test]
fn loop_repeats_in_time_and_leaves_nothing_hanging() {
    let mut e = organs(1);
    e.set_param(TEMPO, 120.0);
    e.set_param(LOOP_ON, 1.0);
    e.set_param(LOOP_START, 4.0);
    e.set_param(LOOP_END, 6.0);
    // The second note is still held when the loop comes round.
    e.set_song(&[4.0, 4.5, 0.0, 69.0, 0.8, 5.0, 9.0, 0.0, 76.0, 0.8]);
    e.play(4.0, 0.0);
    let x = render(&mut e, 4.0);
    for i in 0..4 {
        let t = i as f32;
        assert!(rms(at(&x, t + 0.05, t + 0.2)) > 0.01, "pass {i} does not play");
        assert!(rms(at(&x, t + 0.35, t + 0.48)) < 0.001, "pass {i} has a hanging note");
    }
    assert!((4.0..6.01).contains(&e.position()));
    e.stop();
    render(&mut e, 0.5);
    assert_eq!(e.active_voices(), 0);
}

#[test]
fn count_in_clicks_before_the_song_moves() {
    let mut e = organs(1);
    e.set_param(TEMPO, 120.0);
    e.set_song(&[0.0, 0.5, 0.0, 69.0, 0.8]);
    e.play(0.0, 4.0);
    assert!((e.position() + 4.0).abs() < 1e-6);
    let heard = onsets(&render(&mut e, 2.4));
    // Four clicks half a second apart, then the note.
    assert_eq!(heard.len(), 5, "{heard:?}");
    for i in 1..5 { assert!((heard[i] as f32 - heard[0] as f32 - i as f32 * 0.5 * SR).abs() < 60.0, "{heard:?}"); }
}

#[test]
fn metronome_follows_the_beat_and_can_be_switched_off() {
    let mut e = organs(0);
    e.set_param(TEMPO, 120.0);
    e.set_param(METRONOME, 1.0);
    e.play(0.0, 0.0);
    assert_eq!(onsets(&render(&mut e, 2.2)).len(), 5);
    e.set_param(METRONOME, 0.0);
    render(&mut e, 0.3);
    assert!(rms(&render(&mut e, 1.0)) < 1e-6);
}

#[test]
fn mute_solo_volume_and_pan() {
    let play = |set: &dyn Fn(&mut Engine)| {
        let mut e = organs(2);
        set(&mut e);
        e.set_song(&[0.0, 8.0, 0.0, 60.0, 0.8, 0.0, 8.0, 1.0, 81.0, 0.8]);
        e.play(0.0, 0.0);
        render(&mut e, 0.5);
        let (mut l, mut r) = (vec![], vec![]);
        for _ in 0..100 { e.process(MAX_BLOCK); l.extend(e.left); r.extend(e.right); }
        (rms(&l), rms(&r))
    };
    let both = play(&|_| {}).0;
    let muted = play(&|e| e.set_strip(1, strip::MUTE, 1.0)).0;
    let soloed = play(&|e| e.set_strip(0, strip::SOLO, 1.0)).0;
    assert!(muted < both * 0.85 && muted > 0.01);
    assert!((muted - soloed).abs() < 1e-4, "solo is the same as muting the rest");
    assert!(play(&|e| { e.set_strip(0, strip::MUTE, 1.0); e.set_strip(1, strip::MUTE, 1.0) }).0 < 1e-6);
    let half = play(&|e| { e.set_strip(0, strip::VOLUME, 0.5); e.set_strip(1, strip::VOLUME, 0.5) }).0;
    assert!((half / both - 0.5).abs() < 0.02);
    let (l, r) = play(&|e| { e.set_strip(0, strip::PAN, 1.0); e.set_strip(1, strip::PAN, 1.0) });
    assert!(l < 1e-4 && r > 0.02);
}

#[test]
fn channel_effects_do_what_they_say() {
    let play = |id: u32, value: f32, note: f32, velocity: f32| {
        let mut e = organs(1);
        e.set_track(0, instrument("Cello"));
        e.set_strip(0, id, value);
        e.set_song(&[0.0, 2.0, 0.0, note, velocity]);
        e.play(0.0, 0.0);
        let x = render(&mut e, 2.5);
        (rms(at(&x, 0.4, 0.9)), rms(at(&x, 1.6, 2.4)))
    };
    let plain = |note| play(strip::PAN, 0.0, note, 0.8).0;
    assert!(play(strip::EQ_LOW, 12.0, 40.0, 0.8).0 > plain(40.0) * 1.5);
    assert!(play(strip::EQ_LOW, -24.0, 40.0, 0.8).0 < plain(40.0) * 0.8);
    assert!(play(strip::EQ_HIGH, -24.0, 81.0, 0.8).0 < plain(81.0));
    // Echo and reverb carry on after the note has ended.
    assert!(play(strip::ECHO, 0.8, 60.0, 0.8).1 > 20.0 * play(strip::PAN, 0.0, 60.0, 0.8).1.max(1e-6));
    assert!(play(strip::REVERB, 0.8, 60.0, 0.8).1 > 20.0 * play(strip::PAN, 0.0, 60.0, 0.8).1.max(1e-6));
    // The compressor brings loud and soft closer together.
    let spread = |amount| play(strip::COMPRESSOR, amount, 60.0, 1.0).0 / play(strip::COMPRESSOR, amount, 60.0, 0.3).0;
    assert!(spread(1.0) < spread(0.0) * 0.8, "{} {}", spread(1.0), spread(0.0));
}

#[test]
fn editing_while_playing_and_pedal_spans() {
    let mut e = Engine::new(SR);
    e.set_track(0, 0);
    e.set_param(TEMPO, 120.0);
    // A short note under a pedal keeps ringing until the pedal lifts.
    e.set_song(&[0.0, 4.0, 0.0, 255.0, 1.0, 0.0, 0.25, 0.0, 60.0, 0.8]);
    e.play(0.0, 0.0);
    render(&mut e, 1.0);
    assert_eq!(e.active_voices(), 1);
    // Replacing the song mid-note must not leave the pedal or note stuck.
    e.set_song(&[]);
    render(&mut e, 4.5);
    assert_eq!(e.active_voices(), 0);
    // Removing a track that is playing, and notes for tracks that do not exist.
    e.set_song(&[0.0, 4.0, 0.0, 60.0, 0.8, 0.0, 4.0, 63.0, 60.0, 0.8, 0.0, 4.0, 900.0, 60.0, 0.8]);
    e.play(0.0, 0.0);
    render(&mut e, 0.2);
    e.remove_track(0);
    render(&mut e, 0.2);
    assert_eq!(e.active_voices(), 0);
}

#[test]
fn a_full_studio_of_tracks_stays_in_range() {
    let mut e = Engine::new(SR);
    let mut song = Vec::new();
    for t in 0..MAX_TRACKS {
        e.set_track(t, t % presets::PRESETS.len());
        for beat in 0..8 { song.push([beat as f32, beat as f32 + 0.9, t as f32, 48.0 + ((t * 7 + beat * 5) % 36) as f32, 0.9]); }
    }
    song.sort_by(|a, b| a[0].total_cmp(&b[0]));
    e.set_song(&song.concat());
    e.play(0.0, 0.0);
    let x = render(&mut e, 5.0);
    assert!(x.iter().all(|v| v.is_finite() && v.abs() <= 2.0));
}

#[test]
fn editing_the_song_never_skips_a_note() {
    let mut e = organs(1);
    e.set_param(TEMPO, 133.0);
    let song: Vec<f32> = (0..16).flat_map(|b| [b as f32 * 0.5, b as f32 * 0.5 + 0.2, 0.0, 69.0, 0.8]).collect();
    e.set_song(&song);
    e.play(0.0, 0.0);
    let mut x = Vec::new();
    while x.len() < (4.0 * SR) as usize {
        e.process(MAX_BLOCK);
        x.extend(e.left.iter().zip(&e.right).map(|(l, r)| l + r));
        e.set_song(&song);
    }
    assert_eq!(onsets(&x).len(), 16);
}
