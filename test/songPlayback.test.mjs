import { it } from 'node:test';
import assert from 'node:assert/strict';
import { StudioSession } from '../server/session.mjs';
import { AgyBridge } from '../server/agyBridge.mjs';
import { executeDawTool } from '../server/mcp.mjs';
import { StudioAudioEngine } from '../public/audioEngine.js';
import { renderSessionOffline } from '../public/wavExporter.js';

function withPart() {
  const session = new StudioSession();
  session.ensureTrack('keys', { role: 'harmony', gain: 0.61 }).notes.push({
    midi: 60, startBeat: 0, durationBeats: 1,
  });
  return session;
}

it('rejects empty, muted and manually arranged loops without adding undo steps', () => {
  assert.equal(new StudioSession().setArrangement({ fromLoop: true }).ok, false);
  const session = withPart();
  session.state.tracks.keys.muted = true;
  assert.equal(session.setArrangement({ fromLoop: true }).ok, false);
  assert.equal(session.undoStack.length, 0);
  session.state.tracks.keys.muted = false;
  session.setArrangement({ sequence: ['Verse', 'Chorus'] });
  const original = session.captureMusicalState();
  assert.equal(session.setArrangement({ fromLoop: true }).ok, false);
  assert.deepEqual(session.captureMusicalState(), original);
  assert.equal(session.undoStack.length, 1);
});

it('voice and direct tools keep notes, live edits and saved projects intact across all five sections', () => {
  const session = withPart();
  const bridge = new AgyBridge(session);
  const original = session.captureMusicalState();
  assert.match(bridge.quickControl('Build a song.')(), /Intro/);
  const sections = ['Intro', 'Build', 'Breakdown', 'Drop', 'Outro'];
  assert.deepEqual(StudioAudioEngine.loopSong(session.state), sections);
  assert.deepEqual(session.state.tracks, original.tracks);
  session.state.tracks.keys.pan = 0.42;
  const edited = structuredClone(session.state.tracks);
  for (const [arrangementIndex, name] of sections.entries()) {
    session.switchSection({ name, arrangementIndex, recordHistory: false });
    assert.equal(session.state.activeSection, name);
    assert.deepEqual(session.state.tracks, edited);
  }
  const restored = new StudioSession();
  assert.equal(restored.importProjectJson(session.exportProjectJson()).ok, true);
  assert.deepEqual(StudioAudioEngine.loopSong(restored.state), sections);
  assert.deepEqual(restored.state.tracks, edited);
  assert.equal(session.undoStack.length, 1);
  bridge.quickControl('Back to the loop')();
  assert.deepEqual(StudioAudioEngine.loopSong(session.state), []);
  session.undo();
  assert.deepEqual(session.captureMusicalState(), original);
  assert.equal(executeDawTool(session, 'compose_set_arrangement', { fromLoop: true }).ok, true);
  assert.deepEqual(StudioAudioEngine.loopSong(session.state), sections);
});

it('applies section levels to an independent gain stage and releases them in Loop', () => {
  const session = withPart();
  session.setArrangement({ fromLoop: true });
  const engine = new StudioAudioEngine();
  engine.ctx = { currentTime: 1 };
  engine.updateState(structuredClone(session.getSnapshot()));
  const values = [];
  engine.trackBusses.set('keys', { role: 'drums', sectionGain: { gain: {
    setTargetAtTime(value) { values.push(value); },
    cancelScheduledValues() { values.push('release'); },
  } } });
  for (const name of session.state.arrangement) engine._scheduleSectionStep(name, 0, 64, 1);
  assert.ok(values[2] < values[0] && values[1] > values[0]);
  assert.equal(values[3], 1);
  assert.ok(values[4] < values[3]);
  session.switchSection({ playMode: 'loop' });
  engine.updateState(structuredClone(session.getSnapshot()));
  assert.deepEqual(values.slice(-2), ['release', 1]);
  assert.equal(engine.state.tracks.keys.gain, 0.61);
});

it('bounds the expanded offline render before allocating a huge audio buffer', async () => {
  const session = withPart();
  session.setArrangement({ fromLoop: true });
  await assert.rejects(renderSessionOffline(session.state, { loops: 200 }), /too long/);
});
