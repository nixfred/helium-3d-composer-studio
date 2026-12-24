import { it } from 'node:test';
import assert from 'node:assert/strict';
import { StudioSession } from '../server/session.mjs';
import { AgyBridge } from '../server/agyBridge.mjs';

it('first instrument starts one audible part and the next command layers another', async () => {
  for (const name of ['drums', 'bass', 'piano', 'guitar', 'strings', 'arpeggiator', 'synth arp']) {
    const session = new StudioSession();
    assert.equal(session.state.playing, false);
    assert.deepEqual(session.state.tracks, {});
    const bridge = new AgyBridge(session);
    const micEntry = session.beginMicPrompt();
    const reply = await bridge.sendVoicePrompt('Add ' + name + '.', {
      micEntry, openingRevision: session.getSnapshot().editRevision,
    });
    assert.equal(reply.started, true);
    assert.equal(session.finishMicPrompt(micEntry, reply).status, 'Applied');
    assert.equal(session.state.playing, true);
    const parts = Object.values(session.state.tracks);
    assert.equal(parts.length, 1);
    const expected = { piano: 'grand_piano', bass: 'upright_bass', strings: 'studio_strings', guitar: 'nylon_guitar' };
    if (expected[name]) assert.equal(parts[0].inst, expected[name]);
    assert(parts[0].notes.length > 0);
    assert.equal(session.takes.size, 0);
    await bridge.sendVoicePrompt(name === 'bass' ? 'Add drums' : 'Add a bassline', {quickVoice: true});
    assert.equal(Object.keys(session.state.tracks).length, 2);
    if (name === 'bass') assert.equal(session.state.tracks.bass.inst, 'upright_bass');
  }
});

it('restores saved work stopped and respects a new explicit bass choice', () => {
  for (const [phrase, patch] of [['Upright bass', 'upright_bass'], ['Add a synth bass', 'synth_bass']]) {
    const old = new StudioSession();
    old.ensureTrack('keys', { role: 'harmony', inst: 'grand_piano' });
    old.sessionControl({ playing: true });
    const studio = new StudioSession();
    assert(studio.importProjectJson(old.exportProjectJson(), { recordHistory: false }).ok);
    assert.equal(studio.state.playing, false);
    assert.deepEqual(studio.state.tracks, old.state.tracks);
    assert(studio.startInstrument(phrase, studio.getSnapshot().editRevision).ok);
    assert.equal(studio.state.tracks.bass.inst, patch);
    assert.deepEqual(studio.findTake('Take 1').state.tracks, old.state.tracks);
  }
});

it('silent choice keeps the previous project recoverable in one step and as a take', () => {
  const session = new StudioSession();
  session.loadPreset('afterhours-techno');
  session.saveTake({name:'Take 1'});
  const before = session.captureMusicalState();
  const revision = session.getSnapshot().editRevision;
  assert.equal(session.startInstrument('I am at a twenty', revision).ok, false);
  assert.deepEqual(session.captureMusicalState(), before);
  assert.equal(session.startInstrument('Start with a drum beat', revision).ok, true);
  assert.deepEqual(Object.keys(session.state.tracks), ['drums']);
  assert.deepEqual(session.findTake('Take 2').state, before);
  assert.equal(session.startInstrument('strings', revision).ok, false);
  assert.deepEqual(Object.keys(session.state.tracks), ['drums']);
  session.undo();
  assert.deepEqual(session.captureMusicalState(), before);
  assert.equal(session.takes.size, 2);
  session.state.playing = false;
  assert(session.startInstrument('Resume project', session.getSnapshot().editRevision).ok);
  assert.equal(session.state.playing, true);
  assert.equal(session.takes.size, 2);
});
