import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { StudioSession } from '../server/session.mjs';
import { DAW_TOOLS } from '../server/mcp.mjs';
import { loadLocalConfig, saveLocalConfig } from '../server/setup.mjs';
import { AgyBridge, isCasualChatter } from '../server/agyBridge.mjs';
import { cleanTranscriptOutput, detectLocalStt, transcribeLocalAudio } from '../server/stt.mjs';
import { computeFrameStats, detectPitchHz, SpeechSegments, StudioEars } from '../public/ears.js';
import { StudioAudioEngine } from '../public/audioEngine.js';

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

  it('cleans noise labels without rewriting musical requests', () => {
    assert.equal(cleanTranscriptOutput('(gasping) [BLANK_AUDIO] (silence)'), '');
    assert.equal(cleanTranscriptOutput('(background music) Add a drum beat.'), 'Add a drum beat.');
    assert.equal(cleanTranscriptOutput('Keep the keys (music box).'), 'Keep the keys (music box).');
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
