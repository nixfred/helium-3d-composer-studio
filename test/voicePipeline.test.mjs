import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StudioSession } from '../server/session.mjs';
import { DAW_TOOLS } from '../server/mcp.mjs';
import { loadLocalConfig, saveLocalConfig } from '../server/setup.mjs';
import { AgyBridge, isCasualChatter } from '../server/agyBridge.mjs';
import { buildVoxtypeArgs, cleanTranscriptOutput, defaultSttTimeoutMs, detectLocalStt, transcribeLocalAudio } from '../server/stt.mjs';
import { alignHumTiming, buildMicConstraints, canUseLocalVoice, computeFrameStats, detectPitchHz, normalizeSpeechPcm, SpeechSegments, StudioEars } from '../public/ears.js';
import { StudioAudioEngine } from '../public/audioEngine.js';

describe('Hum timing', () => {
  const attacks = times => times.map(startBeat => ({ startBeat, durationBeats: 0.375 }));
  const starts = notes => notes.map(note => note.startBeat);

  it('trims the wait for the first pitch only when stopped', () => {
    assert.deepEqual(alignHumTiming([]), []);
    const late = attacks([3.14]);
    assert.deepEqual(alignHumTiming(late), attacks([0]));
    assert.deepEqual(alignHumTiming(late, { playing: true }), attacks([3]));
    assert.deepEqual(alignHumTiming(attacks([2.91]), { playing: true }), attacks([3]));
    assert.deepEqual(alignHumTiming(attacks([3.53]), { playing: true }), attacks([3.5]));
  });

  it('corrects rushing, dragging and changing speed over a phrase', () => {
    for (const times of [
      [0.86, 1.73, 2.52, 3.4, 4.27, 5.15],
      [1.17, 2.39, 3.52, 4.68, 5.88, 7.07],
      [1.19, 2.35, 3.42, 4.46, 5.43, 6.35, 7.19, 8],
      [0.98, 1.85, 3.13, 3.9],
    ]) {
      const notes = attacks([0, ...times]);
      assert.deepEqual(starts(alignHumTiming(notes)), notes.map((_, i) => i));
    }
  });

  it('fits mixed lengths while preserving breaths, dynamics and the untouched take', () => {
    const notes = attacks([2.47, 3.01, 4.13, 4.69, 5.84, 8.07])
      .map((note, i) => ({ ...note, velocity: 0.4 + i / 10, midi: 60 }));
    const before = structuredClone(notes);
    const result = alignHumTiming(notes, { playing: true });
    assert.deepEqual(starts(result), [2.5, 3, 4, 4.5, 5.5, 7.5]);
    assert.ok(result[4].durationBeats < 0.5);
    const performance = events => events.map(({ midi, velocity }) => [midi, velocity]);
    assert.deepEqual(performance(result), performance(before));
    assert.deepEqual(notes, before);
  });

  it('keeps clean pickups, syncopation, quick subdivisions and triplets', () => {
    const clean = attacks([1.25, 2, 2.75, 3.5, 4.25]);
    assert.deepEqual(alignHumTiming(clean, { playing: true }), clean);
    assert.deepEqual(starts(alignHumTiming(attacks([4.06, 4.31, 4.58, 4.85, 5.12]))), [0, 0.25, 0.5, 0.75, 1]);
    assert.deepEqual(starts(alignHumTiming(attacks([0, 0.333, 0.666, 1, 1.333, 1.667, 2]))),
      [0, 0.333, 0.667, 1, 1.333, 1.667, 2]);
  });

  it('keeps a repeated subdivision when the singer drifts a little fast or slow', () => {
    for (const step of [0.25, 1 / 3, 0.5, 0.75, 1]) {
      for (const pace of [0.92, 1.08]) {
        const offsets = [0, 0.038, -0.045, 0.045, -0.009, 0.017, -0.01, 0.015];
        const times = offsets.map((error, i) => step * i * pace + error);
        const result = alignHumTiming(attacks(times));
        assert.deepEqual(starts(result), times.map((_, i) => Number((i * step).toFixed(3))));
      }
    }
  });

  it('never merges fast attacks or sustains a note past the next attack', () => {
    const notes = attacks([0, 0.12, 0.26, 0.51, 0.97]);
    const result = alignHumTiming(notes);
    assert.equal(result.length, notes.length);
    for (const [i, note] of result.entries()) {
      assert.ok(note.durationBeats >= 0.125);
      if (i) assert.ok(result[i - 1].startBeat + result[i - 1].durationBeats <= note.startBeat + 1e-9);
    }
  });

  it('fits at the capture BPM before the session wraps an early entrance across the loop', () => {
    for (const bpm of [60, 110, 180]) {
      const session = new StudioSession();
      session.sessionControl({ bpm });
      const ears = new StudioEars({ getBpm: () => bpm });
      ears.humStartBeat = session.state.bars * 4 - 0.11;
      ears.currentMidi = 60;
      ears.humLevel = 0.08;
      for (const beat of [0, 0.88, 1.8, 2.7]) {
        ears.currentNoteStart = beat * 60000 / bpm;
        ears._commitCurrentNote(ears.currentNoteStart + 200);
      }
      const corrected = alignHumTiming(ears.capturedNotes, { playing: true });
      const take = session.transcribeVocalMelody({ notes: corrected, preserveTiming: true, snapToKey: false });
      assert.deepEqual(starts(take.notes), [0, 1, 2, 3]);
      assert.equal(session.state.bpm, bpm);
    }
  });
});

describe('Issues #1, #2, #3: Local STT, Silence/Chatter Pre-Filter, and Live Step Streaming', () => {
  const missingBin = fileURLToPath(new URL('./missing-agy-executable', import.meta.url));

  it('cancels the vocal count-in before or after clicks are scheduled', (t) => {
    const engine = new StudioAudioEngine();
    const timers = new Set();
    t.mock.method(globalThis, 'setTimeout', (fn) => {
      timers.add(fn);
      return fn;
    });
    t.mock.method(globalThis, 'clearTimeout', (fn) => timers.delete(fn));
    const clicks = new Set();
    engine._playCountInClick = (time) => {
      clicks.add(time);
      return { disconnect: () => clicks.delete(time) };
    };
    engine.ctx = { currentTime: 0 };
    engine.state = { tracks: {}, playing: true, bpm: 120, bars: 4 };
    let starts = 0;
    const record = () => starts++;
    engine.scheduleCountInAndRecord(record);
    engine.cancelCountIn();
    engine._schedulerTick();
    assert.equal(clicks.size, 0);
    engine.currentStep = 16;
    engine.nextStepTime = 0;
    engine.scheduleCountInAndRecord(record);
    engine._schedulerTick();
    assert.equal(clicks.size, 4);
    engine.cancelCountIn();
    assert.equal(clicks.size, 0);
    for (const fire of timers) fire();
    assert.equal(starts, 0);
  });

  it('releases a prepared microphone even when no recorder has started', () => {
    const ears = new StudioEars({});
    let stopped = 0;
    ears.vocalStream = { getTracks: () => [{ stop: () => stopped++ }] };
    ears.stopVocalCapture(false);
    ears.stopVocalCapture(false);
    assert.equal(stopped, 1);
    assert.equal(ears.vocalStream, null);
  });

  it('rejects active and queued prompts on launch failure and releases setup', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session, { cwd: process.cwd(), agyBin: missingBin });
    await Promise.all([
      assert.rejects(bridge.sendVoicePrompt('Add bass'), /Could not launch/),
      assert.rejects(bridge.sendVoiceAudio('clip.wav'), /Could not launch/),
      bridge.readyPromise,
    ]);
    assert.equal(bridge.inFlight, null);
    assert.equal(bridge.queue.length, 0);
    assert.equal(session.activePromptEventId, null);
    assert.equal(session.state.agyStatus.thinking, false);
    assert.equal(bridge.isStarting(), false);
  });

  it('settles prompts on stop and ignores late events from the retired child', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session, { cwd: process.cwd(), agyBin: missingBin });
    const first = assert.rejects(bridge.sendVoicePrompt('Play'), /stopped/);
    const queued = assert.rejects(bridge.sendVoicePrompt('Add drums'), /stopped/);
    const ready = bridge.readyPromise;
    const retired = bridge.proc;
    bridge.stop();
    const replacement = { stdin: { writable: true, write() {} } };
    bridge.proc = replacement;
    const next = bridge.sendVoicePrompt('Set tempo');
    retired.stdout.emit('data', Buffer.from('{"event":"result","result":{"response":"old"}}\n'));
    retired.emit('close', 1);
    await Promise.all([first, queued, ready]);
    assert.equal(bridge.proc, replacement);
    assert.ok(bridge.inFlight);
    bridge._handleStdoutLine('{"event":"result","result":{"response":"new"}}');
    assert.equal((await next).response, 'new');
  });

  it('allows more time only for CPU-only whisper.cpp inference', () => {
    assert.equal(defaultSttTimeoutMs('whisper.cpp', true), 25000);
    assert.equal(defaultSttTimeoutMs('whisper.cpp', false), 12000);
    assert.equal(defaultSttTimeoutMs('voxtype', true), 12000);
    assert.equal(defaultSttTimeoutMs('faster-whisper', true), 12000);
  });

  it('#1: detects local STT availability and falls back gracefully when unavailable', async () => {
    const info = await detectLocalStt();
    assert.equal(typeof info.found, 'boolean');
    assert.equal(typeof info.backend, 'string');

    const fallback = await transcribeLocalAudio('/nonexistent/file.wav', {
      found: false,
      backend: 'none',
      path: '',
      modelPath: '',
    });
    assert.equal(fallback.ok, false);
    assert.equal(fallback.reason, 'no_local_stt');

    assert.equal(
      cleanTranscriptOutput('2026-12-20T04:53:23Z INFO loading\n[BLANK_AUDIO]\nAdd a disco bassline.'),
      'Add a disco bassline.',
    );
  });

  it('cleans noise labels and silence hallucinations without rewriting musical requests', () => {
    for (const text of ['Mm.', 'Mmm...', 'Uh-huh.', 'Hm, hm.', 'um…', '[noise] Mm.', '(humming)', '…']) {
      assert.equal(cleanTranscriptOutput(text), '', text);
    }
    for (const text of ['Stop.', 'Mute.', 'Undo', 'Um, add a bass line.', 'Hum this', 'A', 'M']) {
      assert.equal(cleanTranscriptOutput(text), text);
    }
    assert.equal(cleanTranscriptOutput('(gasping) [BLANK_AUDIO] (silence)'), '');
    assert.equal(cleanTranscriptOutput('Thanks for watching!'), '');
    assert.equal(cleanTranscriptOutput('Thank you for watching.'), '');
    assert.equal(cleanTranscriptOutput('Subtitles by Amara.org'), '');
    assert.equal(cleanTranscriptOutput('(background music) Add a drum beat.'), 'Add a drum beat.');
    assert.equal(cleanTranscriptOutput('Keep the keys (music box).'), 'Keep the keys (music box).');
  });

  it('builds fast whisper-prompted voxtype args when a local whisper model exists', () => {
    const withWhisper = buildVoxtypeArgs('clip.wav', { whisperModel: '/models/ggml-base.en.bin' }, { engineOverride: '', threads: 6 });
    assert.ok(withWhisper.includes('--engine') && withWhisper.includes('whisper'));
    assert.ok(withWhisper.includes('--initial-prompt'));
    assert.equal(withWhisper.at(-1), 'clip.wav');

    const parakeetOnly = buildVoxtypeArgs('clip.wav', { whisperModel: '' }, { engineOverride: '', threads: 6 });
    assert.deepEqual(parakeetOnly, ['--language', 'en', 'transcribe', 'clip.wav']);

    const explicitOverride = buildVoxtypeArgs('clip.wav', { whisperModel: '/models/ggml-base.en.bin' }, { engineOverride: 'parakeet', threads: 4 });
    assert.ok(explicitOverride.includes('--engine') && explicitOverride.includes('parakeet'));
    assert.ok(!explicitOverride.includes('--initial-prompt'));
  });

  it('preserves a host-selected speech model across browser settings changes', async (t) => {
    const { loadLocalConfig, saveLocalConfig } = await import('../server/setup.mjs');
    const fs = (await import('node:fs')).default;
    let file = '{"whisperModel":"/models/medium.en.bin","whisperCpuOnly":true}';
    t.mock.method(fs, 'readFileSync', () => file);
    t.mock.method(fs, 'writeFileSync', (_, value) => { file = value; });
    saveLocalConfig('.', { whisperModel: '/untrusted', sttMode: 'local' });
    assert.equal(loadLocalConfig('.').whisperModel, '/models/medium.en.bin');
    assert.equal(loadLocalConfig('.').whisperCpuOnly, true);
    assert.equal(loadLocalConfig('.').sttMode, 'local');
  });

  it('mutes and unmutes a single matching role locally without guessing a track', async () => {
    const session = new StudioSession();
    session.loadPreset('afterhours-techno');
    const bridge = new AgyBridge(session);
    for (const [words, name, muted] of [
      ['Mute the drums.', 'drums', true], ['Unmute drums!', 'drums', false],
      ['Mute the arpeggiator', 'sequence', true], ['Mute the bass line', 'bass', true],
    ]) {
      const entry = session.beginMicPrompt();
      const result = await bridge.sendVoicePrompt(words, { quickVoice: true, micEntry: entry });
      assert.equal(result.direct, true);
      assert.equal(session.finishMicPrompt(entry, result).status, 'Applied');
      assert.equal(session.state.tracks[name].muted, muted);
    }
    assert.equal(bridge.proc, null);
    session.undo();
    assert.equal(session.state.tracks.bass.muted, false);
    session.ensureTrack('extra', { role: 'drums', inst: 'drums' });
    for (const words of ['Mute drums', 'Mute vocals', 'Do not mute bass', 'Mute chords and bass']) {
      assert.equal(bridge.quickControl(words), null);
    }
    assert.equal(session.state.tracks.harmony.muted, false);
  });

  it('applies simple opted-in local commands once, preserving patches and undo', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session);
    session.generateBassline({ instrument: 'synth_bass' });
    session.generateDrums({ drumKit: '909' });
    const send = words => bridge.sendVoicePrompt(words, { quickVoice: true });
    assert.equal((await send('Add a drum beat.')).direct, true);
    assert.equal(session.streamLog.at(-2).intent.action, 'compose.generate_drums');
    assert.equal(session.state.tracks.drums.fx.drumKit, '909');
    assert.equal((await send('Add a bass line!')).direct, true);
    assert.equal(session.state.tracks.bass.inst, 'synth_bass');
    assert.equal(session.activePromptEventId, null);
    await send('Stop the music.');
    assert.equal(session.state.playing, false);
    await send('Start your music.');
    assert.equal(session.state.playing, true);
    assert.equal(bridge.proc, null);
    assert.equal(session.getHistorySummary().canUndo, true);
    for (const other of ['Do not add drums', 'Add drums and bass', 'Play?', 'Bye!', 'Add a quieter bass']) {
      assert.equal(bridge.quickControl(other), null);
    }
  });

  it('accepts a trailing Whisper comma without changing the visible transcript', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session);
    for (const words of ['add a drum beat,', 'add a bassline,']) {
      const micEntry = session.beginMicPrompt();
      const result = await bridge.sendVoicePrompt(words, { quickVoice: true, micEntry });
      assert.equal(result.direct, true);
      assert.equal(session.finishMicPrompt(micEntry, result).status, 'Applied');
      assert.equal(micEntry.transcript, words);
    }
    assert.equal(bridge.quickControl('Add a drum beat, then stop'), null);
    assert.equal(bridge.quickControl('Play?'), null);
  });

  it('interprets spoken tempo changes relative to the current beat with undo', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session);
    const send = words => bridge.sendVoicePrompt(words, { quickVoice: true });
    session.sessionControl({ bpm: 128 });
    const reply = await send('Slow the beat down a little bit.');
    assert.equal(reply.direct, true);
    assert.equal(reply.response, 'Tempo 124 BPM.');
    assert.equal(session.state.bpm, 124);
    assert.deepEqual(session.streamLog.at(-2).intent, { action: 'session.control', bpm: 124 });
    session.undo();
    assert.equal(session.state.bpm, 128);
    for (const [words, expected] of [
      ['Please slow down the music a bit.', 124], ['A little faster.', 128],
      ['Slow it down by 5 BPM.', 123], ['Speed it up!', 131],
      ['Set the tempo to 198 BPM.', 198], ['Speed the beat up a little.', 200],
      ['Change the tempo to 51.', 51], ['A little slower.', 50],
    ]) {
      assert.equal((await send(words)).direct, true);
      assert.equal(session.state.bpm, expected, words);
    }
    assert.equal(bridge.proc, null);
    for (const words of ['Do not slow down', 'Slow down and add bass', 'Slow down?', 'Tempo 250',
      'Change the tempo to -5', 'Slow down 0 bpm', 'Slow the kick down', 'All that we can do.']) {
      assert.equal(bridge.quickControl(words), null, words);
    }
  });

  it('#2: classifies casual chatter accurately without ever dropping musical requests', () => {
    for (const chatter of ['Nice.', "That's sick.", 'Whoa', 'Cool!', 'Yeah', 'Hold on', 'Love it', '   ']) {
      assert.equal(isCasualChatter(chatter), true, `Expected "${chatter}" to be casual chatter`);
    }

    const musicalPrompts = [
      'Add chords',
      'Mute drums',
      'More swing',
      'Undo',
      'Redo',
      'Stop',
      'Disco',
      'Bass',
      'Save Take 1',
      'Export MIDI',
      'Switch to 909 drums',
      'Nice organ sound please',
      'Cool bassline, make it louder',
      'Only bass',
      'Zoom out',
      'Make it darker',
      'Bring in the beat',
      'Dm7',
    ];
    for (const prompt of musicalPrompts) {
      assert.equal(isCasualChatter(prompt), false, `Musical prompt "${prompt}" must NEVER be dropped`);
    }
  });

  it('#2: short-circuits casual chatter in AgyBridge with 0ms delay and logs to JSON_STREAM', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session, { cwd: process.cwd(), chatterFilter: true });
    const streamEvents = [];
    session.on('stream', (e) => streamEvents.push(e));

    const res = await bridge.sendVoicePrompt("That's sick.");
    assert.equal(res.filtered, true);
    assert.equal(res.durationSeconds, 0);
    assert.equal(bridge.proc, null, 'Should not spawn agy for filtered chatter');
    assert.equal(streamEvents.length, 1);
    assert.equal(streamEvents[0].event, 'voice.prompt');
    assert.equal(streamEvents[0].intent.action, 'chatter.ignored');
  });

  it('requires sustained voice confidence before showing speech or ducking playback', () => {
    const segments = new SpeechSegments(48000, true);
    const signal = new Float32Array(1536).fill(0.06);
    const quiet = new Float32Array(1536);
    for (let i = 0; i < 240; i++) {
      // A loud background with one isolated high score every 12 frames.
      assert.equal(segments.push(signal, i % 12 ? 0.22 : 0.95), null);
      assert.equal(segments.speaking, false);
      assert.equal(segments.duckCandidate, false);
    }
    for (let i = 0; i < 6; i++) segments.push(i % 2 ? signal : quiet, 0.94);
    assert.equal(segments.speaking, true);
    for (let i = 0; i < 24; i++) assert.equal(segments.push(quiet, 0.01), null);
    assert.ok(segments.push(quiet, 0.01));
    assert.equal(segments.speaking, false);
  });

  it('keeps performed timing across a loop boundary and defaults other transcriptions to the grid', () => {
    const ears = new StudioEars({ getBpm: () => 120 });
    const session = new StudioSession();
    ears.humStartBeat = session.state.bars * 4 - 0.05;
    ears.humStartTime = 1000;
    ears.currentNoteStart = 1081;
    ears.currentMidi = 60;
    ears.humLevel = 0.1;
    ears._commitCurrentNote(1278);
    const notes = ears.capturedNotes;
    const take = session.transcribeVocalMelody({ notes, preserveTiming: true, snapToKey: false });
    assert.equal(take.notes[0].startBeat, 0.112);
    assert.equal(take.notes[0].durationBeats, 0.394);
    const regular = session.transcribeVocalMelody({ notes });
    assert.equal(regular.notes[0].startBeat, 0);
    assert.equal(regular.notes[0].durationBeats, 0.5);
  });

  it('discards an unfinished hum and stops the microphone when cancelled', () => {
    let stopped = 0;
    const ears = new StudioEars({ onHumFinished: () => assert.fail('cancelled hum was submitted') });
    ears.micStream = { getTracks: () => [{ stop: () => stopped++ }] };
    ears.humActive = true;
    ears.capturedNotes = [{ midi: 60 }];
    ears.stopHum(false);
    assert.equal(stopped, 1);
    assert.equal(ears.humActive, false);
    assert.deepEqual(ears.capturedNotes, []);
  });

  it('preserves a held hum across pitch dropouts, with the original onset, end and dynamics', () => {
    function capture(level) {
      const ears = new StudioEars({ getBpm: () => 120 });
      ears.humStartBeat = 3.25;
      ears.humStartTime = 1000;
      for (const ms of [1000, 1060, 1200, 1230, 1260, 1340, 1390, 1440, 1500, 1600]) {
        const pitch = ms === 1230 || ms >= 1500 ? null : ms === 1340 || ms === 1390 ? 440 : 220;
        ears._trackHum(pitch, ms, level);
      }
      assert.equal(ears.capturedNotes.length, 1);
      const [note] = ears.capturedNotes;
      assert.equal(note.midi, 57);
      assert.equal(note.startBeat, 3.25);
      assert.equal(note.durationMs, 500);
      assert.equal(note.durationBeats, 1);
      return note.velocity;
    }
    assert.ok(capture(0.035) < capture(0.12));
  });

  it('tracks the hummed pitch instead of later multiples of the fundamental period', () => {
    for (const rate of [44100, 48000]) {
      for (const hz of [110, 220, 261.63, 392, 440, 523.25, 880]) {
        for (const phase of [0, 1.2]) {
          const frame = Float32Array.from({ length: 2048 }, (_, i) => {
            const t = (2 * Math.PI * hz * i) / rate + phase;
            return 0.2 * Math.sin(t) + 0.07 * Math.sin(2 * t);
          });
          const pitch = detectPitchHz(frame, rate);
          assert.ok(Math.abs(pitch - hz) < 1, `${hz} Hz at ${rate} Hz detected as ${pitch}`);
        }
      }
    }
    assert.equal(detectPitchHz(new Float32Array(2048), 48000), null);
    assert.equal(detectPitchHz(new Float32Array(2048).fill(0.2), 48000), null);
  });

  it('#2: client-side speech-energy & ZCR gate rejects silence and sharp clicks, accepts speech', () => {
    const silence = new Float32Array(1024);
    assert.equal(computeFrameStats(silence).isSpeechFrame, false);

    // Simulate a 220 Hz vocal-range sine wave at 48 kHz (ZCR ~0.009 * 2 -> ~0.018? use 500 Hz -> ZCR ~0.021)
    const voice = new Float32Array(1024);
    for (let i = 0; i < voice.length; i++) {
      voice[i] = 0.12 * Math.sin((2 * Math.PI * 520 * i) / 48000);
    }
    const voiceStats = computeFrameStats(voice);
    assert.equal(voiceStats.isSpeechFrame, true);

    // Pure Nyquist click / high-freq hiss alternating every sample (ZCR ~1.0)
    const hiss = new Float32Array(1024);
    for (let i = 0; i < hiss.length; i++) {
      hiss[i] = (i % 2 === 0 ? 1 : -1) * 0.1;
    }
    assert.equal(computeFrameStats(hiss).isSpeechFrame, false);
  });

  it('keeps one microphone entry through transcription, tool execution and completion', async () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session);
    bridge.proc = { stdin: { writable: true, write() {} } };
    const micEntry = session.beginMicPrompt();
    assert.equal(micEntry.status, 'Transcribing');
    const reply = bridge.sendVoicePrompt('Add a drum beat', { source: 'local_stt:whisper.cpp', micEntry });
    assert.equal(micEntry.transcript, 'Add a drum beat');
    assert.equal(micEntry.status, 'Working');
    session.generateDrums({});
    bridge._handleStdoutLine('{"event":"result","result":{"response":"Done"}}');
    session.finishMicPrompt(micEntry, await reply);
    assert.equal(micEntry.intent.action, 'compose.generate_drums');
    assert.equal(micEntry.status, 'Applied');
    assert.equal(session.streamLog.filter(e => e.event === 'voice.prompt').length, 1);
    assert.equal(session.finishMicPrompt(session.beginMicPrompt()).status, 'No words detected');
    assert.equal(session.finishMicPrompt(session.beginMicPrompt(), { error: true }).status, 'Failed');
    const chatter = session.beginMicPrompt();
    session.finishMicPrompt(chatter, await bridge.sendVoicePrompt('Nice', { micEntry: chatter }));
    assert.equal(chatter.status, 'No action');
  });

  it('uses a shorter pause only for brief hands-free commands in quick mode', () => {
    const voice = Float32Array.from({ length: 1536 }, (_, i) => 0.06 * Math.sin(i / 30));
    const silent = new Float32Array(1536);
    for (const [quick, count, end] of [[true, 10, 25], [false, 10, 38], [true, 90, 38]]) {
      const segments = new SpeechSegments(48000, quick);
      for (let i = 0; i < count; i++) segments.push(voice);
      for (let i = 1; i < end; i++) assert.equal(segments.push(silent), null);
      assert.equal(segments.push(silent).length, count + 8);
      assert.equal(segments.finish(), null);
    }
  });

  it('separates quiet phrases, keeps the lead-in, and waits through long silence', () => {
    const segments = new SpeechSegments();
    const silent = new Float32Array(1536);
    const voice = silent.map((_, i) => 0.012 * Math.sin(2 * Math.PI * 185 * i / 48000));
    const captures = [];
    const feed = (frame, n) => {
      for (let i = 0; i < n; i++) {
        const result = segments.push(frame);
        if (result) captures.push(result);
      }
    };
    feed(silent, 360);
    feed(voice, 1);
    feed(silent, 60);
    assert.equal(captures.length, 0);
    feed(voice, 12);
    feed(silent, 12);
    feed(voice, 10);
    feed(silent, 40);
    feed(voice, 15);
    feed(silent, 40);
    assert.equal(captures.length, 2);
    assert.equal(captures[0][0], silent);
    assert.equal(captures[0].filter((v) => v === voice).length, 22);
    assert.equal(captures[1].filter((v) => v === voice).length, 15);
    assert.equal(segments.finish(), null);
  });

  it('bounds continuous speech without closing the listener or sending the same samples twice', () => {
    const segments = new SpeechSegments();
    const frame = Float32Array.from({ length: 512 }, (_, i) => 0.1 * Math.sin(i / 10));
    const commands = [];
    for (let i = 0; i < 420; i++) {
      const ready = segments.push(frame);
      if (ready) commands.push(ready);
    }
    assert.equal(commands.length, 1);
    assert.equal(commands[0].length, 375);
    assert.equal(segments.finish().length, 45);
    assert.equal(segments.finish(), null);
  });

  it('rejects low-frequency breath rumble, sustains quiet syllables, and trims dead-air tails', () => {
    const segments = new SpeechSegments(48000);
    const silent = new Float32Array(1536);
    // Low-frequency 12 Hz breath pop/wind thump should be attenuated by 85 Hz HPF
    const rumble = Float32Array.from({ length: 1536 }, (_, i) => 0.015 * Math.sin((2 * Math.PI * 12 * i) / 48000));
    const loudVoice = Float32Array.from({ length: 1536 }, (_, i) => 0.025 * Math.sin((2 * Math.PI * 320 * i) / 48000));
    // Soft continuation syllable below start threshold (0.004) but above sustain threshold (~0.0022)
    const softTail = Float32Array.from({ length: 1536 }, (_, i) => 0.0042 * Math.sin((2 * Math.PI * 320 * i) / 48000));

    for (let i = 0; i < 40; i++) assert.equal(segments.push(rumble), null);
    assert.equal(segments.speaking, false);

    // Clear HPF state with silence, then speak loud -> soft -> pause
    for (let i = 0; i < 20; i++) segments.push(silent);
    for (let i = 0; i < 5; i++) segments.push(loudVoice);
    assert.equal(segments.speaking, true);
    for (let i = 0; i < 10; i++) assert.equal(segments.push(softTail), null);
    assert.equal(segments.speaking, true, 'Soft continuation syllable should keep utterance active via hysteresis');

    let captured = null;
    for (let i = 0; i < 40; i++) {
      const res = segments.push(silent);
      if (res) {
        captured = res;
        break;
      }
    }
    assert.ok(captured, 'Utterance should finish on pause');
    // Trailing silence should be trimmed down to ~8 frames instead of all 33 quiet frames
    let trailingSilent = 0;
    for (let i = captured.length - 1; i >= 0 && captured[i] === silent; i--) trailingSilent++;
    assert.equal(trailingSilent, 8);
  });

  it('normalizes quiet speech to healthy RMS even in the presence of a loud plosive spike', () => {
    const samples = new Float32Array(16000); // 1 second at 16 kHz
    // Quiet speech (~0.018 amp -> ~0.0127 RMS) across middle 0.6s
    for (let i = 3200; i < 12800; i++) {
      samples[i] = 0.018 * Math.sin((2 * Math.PI * 260 * i) / 16000);
    }
    // Single loud plosive spike at sample 4000
    samples[4000] = 0.85;
    normalizeSpeechPcm(samples, 16000);

    // Speech region should now have strong RMS (~0.12..0.20), not squashed by the spike
    let sumSq = 0;
    let peak = 0;
    for (let i = 6000; i < 12000; i++) sumSq += samples[i] * samples[i];
    for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
    const speechRms = Math.sqrt(sumSq / 6000);
    assert.ok(speechRms > 0.10 && speechRms < 0.24, `Expected healthy speech RMS, got ${speechRms}`);
    assert.ok(peak <= 0.96, `Soft limiter should prevent hard clipping, got peak ${peak}`);

    // Pure silence remains silence
    const zeros = new Float32Array(1600);
    normalizeSpeechPcm(zeros, 16000);
    assert.equal(zeros.reduce((a, b) => a + Math.abs(b), 0), 0);
  });

  it('keeps local voice available offline only with quick controls and a usable recognizer', () => {
    const info = { ready: false, quickVoice: true, sttFound: true, sttMode: 'local' };
    assert.equal(canUseLocalVoice(info), true);
    assert.equal(canUseLocalVoice({ ...info, sttMode: 'auto' }), true);
    assert.equal(canUseLocalVoice({ ...info, sttMode: 'native' }), false);
    assert.equal(canUseLocalVoice({ ...info, sttFound: false }), false);
    assert.equal(canUseLocalVoice({ ...info, quickVoice: false }), false);
    assert.equal(canUseLocalVoice(null), false);
  });

  it('bypasses WebRTC echo cancellation in direct headphones mode and supports speaker/filter modes', () => {
    assert.deepEqual(buildMicConstraints('direct'), {
      channelCount: 1,
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    });
    assert.deepEqual(buildMicConstraints('natural', 'usb-headset'), {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
      deviceId: { ideal: 'usb-headset' },
    });
    assert.deepEqual(buildMicConstraints('filtered'), {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
  });

  it('captures uninterrupted push-to-talk phrases across pauses and converts taps cleanly to hands-free', () => {
    const queued = [];
    const ears = new StudioEars({});
    ears.queueCommand = (frames, rate) => queued.push({ frames, rate });

    // Hold-to-talk session retains ALL frames (even long thinking pauses) until release
    const silent = new Float32Array(1536);
    const voice = Float32Array.from({ length: 1536 }, (_, i) => 0.004 * Math.sin((2 * Math.PI * 240 * i) / 48000));
    const session = {
      segments: new SpeechSegments(48000),
      holdMode: true,
      manualFrames: [...Array(6).fill(voice), ...Array(45).fill(silent), ...Array(6).fill(voice)],
      ctx: { sampleRate: 48000, close: () => Promise.resolve() },
    };
    ears.listener = session;
    ears.speechActive = true;
    ears.holdMode = true;
    ears.stopSpeech(true);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].frames.length, 57, 'Push-to-talk must send the full uninterrupted phrase');
    assert.equal(ears.holdMode, false);

    // Quick tap switches seamlessly to hands-free and preserves already-captured frames
    const tapSession = {
      segments: new SpeechSegments(48000),
      holdMode: true,
      manualFrames: Array(5).fill(voice),
      ctx: { sampleRate: 48000 },
    };
    ears.listener = tapSession;
    ears.speechActive = true;
    ears.holdMode = true;
    assert.equal(ears.switchToHandsFree(), true);
    assert.equal(tapSession.holdMode, false);
    assert.equal(tapSession.segments.speaking, true, 'Early frames spoken during tap should carry into hands-free');
  });

  it('flushes an active spoken command immediately without closing the listener', () => {
    const queued = [];
    const ears = new StudioEars({});
    ears.queueCommand = (frames, rate) => queued.push({ frames, rate });
    const segments = new SpeechSegments(48000);
    const voice = Float32Array.from({ length: 1536 }, (_, i) => 0.06 * Math.sin((2 * Math.PI * 300 * i) / 48000));
    for (let i = 0; i < 6; i++) segments.push(voice);
    assert.equal(segments.speaking, true);

    ears.listener = { segments, ctx: { sampleRate: 48000 } };
    ears.speechActive = true;
    assert.equal(ears.flushSpeech(), true);
    assert.equal(queued.length, 1);
    assert.equal(queued[0].frames.length, 6);
    assert.equal(ears.speechActive, true, 'Listener should stay open after flushing a phrase');
    assert.equal(ears.flushSpeech(), false, 'Flushing while idle does nothing');
  });

  it('releases the mic and discards unsent commands on cancellation', () => {
    const ears = new StudioEars({});
    let stops = 0;
    ears.listener = {
      stream: { getTracks: () => [{ stop: () => stops++ }] },
      segments: new SpeechSegments(),
    };
    ears.speechActive = true;
    ears.commands.push({});
    const request = new AbortController();
    ears.upload = request;
    ears.stopSpeech(false);
    ears.stopSpeech(false);
    assert.equal(stops, 1);
    assert.equal(request.signal.aborted, true);
    assert.equal(ears.speechActive, false);
    assert.equal(ears.commands.length, 0);
  });

  it('#3: streams live agy step_update tool events and attaches resolved intents onto parent voice.prompt card', () => {
    const session = new StudioSession();
    const bridge = new AgyBridge(session, { cwd: process.cwd() });

    const steps = [];
    const updates = [];
    session.on('agy_step', (s) => steps.push(s));
    session.on('stream_update', (u) => updates.push(u));

    const promptEntry = session.logStreamEvent({
      event: 'voice.prompt',
      inst: 'voice_engine',
      transcript: 'Add disco chords and bass',
    });

    bridge.inFlight = {
      streamEntryId: promptEntry.id,
      responseText: '',
      activeTools: [],
      resolve: () => {},
      reject: () => {},
    };
    session.setActivePromptEventId(promptEntry.id);

    // Simulate live agy step_update lines
    bridge._handleStdoutLine(
      JSON.stringify({
        event: 'step_update',
        step_update: { step_type: 'tool_call', tool_name: 'helium-daw_compose_generate_harmony', status: 'running' },
      }),
    );
    bridge._handleStdoutLine(
      JSON.stringify({
        event: 'step_update',
        step_update: { step_type: 'agent_response', text_delta: 'Added chords.' },
      }),
    );

    // Execute MCP tools while turn is active -> intents link onto parent voice.prompt card!
    session.generateHarmony({ instrument: 'disco_piano' });
    session.generateBassline({ instrument: 'disco_bass' });

    assert.ok(steps.some((s) => s.phase === 'tool_start' && s.toolName.includes('compose_generate_harmony')));
    assert.ok(steps.some((s) => s.phase === 'text_delta' && s.textDelta === 'Added chords.'));

    const parent = session.streamLog.find((e) => e.id === promptEntry.id);
    assert.ok(Array.isArray(parent.intent), 'Parent voice.prompt should collect multi-tool intents');
    assert.equal(parent.intent.length, 2);
    assert.equal(parent.intent[0].action, 'compose.generate_harmony');
    assert.equal(parent.intent[1].action, 'compose.generate_bassline');
    assert.ok(updates.length >= 2);

    // Finish turn
    bridge._handleStdoutLine(
      JSON.stringify({
        event: 'result',
        result: { status: 'OK', response: 'Added chords and bass.' },
      }),
    );
    assert.ok(steps.some((s) => s.phase === 'turn_done'));
    assert.equal(session.activePromptEventId, null);
  });
});

describe('Session-scoped studio permissions', () => {
  it('requires explicit opt-in and only grants the individual studio tools', () => {
    const session = new StudioSession();
    for (const allowDawTools of [undefined, false, 'true']) {
      const args = new AgyBridge(session, { allowDawTools })._launchArgs();
      assert.ok(!args.includes('--settings'));
    }
    const args = new AgyBridge(session, { allowDawTools: true })._launchArgs();
    assert.ok(!args.includes('--dangerously-skip-permissions'));
    const index = args.indexOf('--settings');
    assert.ok(index >= 0);
    const settings = JSON.parse(args[index + 1]);
    const allow = DAW_TOOLS.map(({ name }) => `mcp(helium-daw_helium-daw/${name})`);
    assert.deepEqual(settings, { permissions: { allow } });
  });

  it('preserves a valid host microphone default across settings changes', (t) => {
    let file = '{}';
    t.mock.method(fs, 'readFileSync', () => file);
    t.mock.method(fs, 'writeFileSync', (_path, data) => { file = data; });
    for (const mode of [undefined, 'bad-mode', false, 'direct', 'natural', 'filtered']) {
      file = JSON.stringify({ defaultMicMode: mode });
      const expected = ['direct', 'natural', 'filtered'].includes(mode) ? mode : undefined;
      assert.equal(loadLocalConfig('.').defaultMicMode, expected);
      saveLocalConfig('.', { model: 'gemini-helium-low', defaultMicMode: 'filtered' });
      assert.equal(JSON.parse(file).defaultMicMode, expected);
    }
  });

  it('preserves the host preference across setup requests without accepting a grant', (t) => {
    let file = '{}';
    t.mock.method(fs, 'readFileSync', () => file);
    t.mock.method(fs, 'writeFileSync', (_path, data) => { file = data; });
    assert.equal(loadLocalConfig('.').allowDawTools, false);
    saveLocalConfig('.', { allowDawTools: true });
    assert.equal(JSON.parse(file).allowDawTools, false);
    file = '{"allowDawTools":"true"}';
    assert.equal(loadLocalConfig('.').allowDawTools, false);
    file = '{"allowDawTools":true}';
    saveLocalConfig('.', { model: 'gemini-helium-low', allowDawTools: false });
    assert.equal(loadLocalConfig('.').allowDawTools, true);
  });
});
