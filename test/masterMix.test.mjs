import { it } from 'node:test';
import assert from 'node:assert/strict';
import { masterCurve, makeSoftClipCurve } from '../public/audioEngine.js';
import { StudioSession } from '../server/session.mjs';

it('keeps silence dead center, bypasses zero drive and bounds transients', () => {
  for (const curve of [makeSoftClipCurve(0), makeSoftClipCurve(0.8), masterCurve()]) {
    const center = (curve.length - 1) / 2;
    assert.equal(curve[center], 0);
    for (let i = 1; i < curve.length; i++) {
      assert(curve[i] >= curve[i - 1]);
      assert(Math.abs(curve[i] + curve[curve.length - i - 1]) < 0.00001);
    }
  }
  assert.equal(makeSoftClipCurve(0)[1536], 0.5);
  assert.equal(masterCurve()[2304], 0.5);
  assert(Math.max(...masterCurve()) <= 0.941);
});

it('separates stacked keys, centers bass and preserves notes and undo', () => {
  const s = new StudioSession();
  for (const name of ['a', 'b', 'c']) s.ensureTrack(name, { role: 'harmony' });
  s.ensureTrack('bass', { role: 'bass' });
  const before = s.captureMusicalState();
  assert(s.cleanMix().ok);
  const { a, b, c, bass } = s.state.tracks;
  assert(a.pan < 0 && b.pan === 0 && c.pan > 0);
  assert(a.gain < 0.5 && bass.pan === 0 && bass.fx.drive > a.fx.drive);
  assert.equal(bass.fx.width, 0);
  assert(bass.fx.sidechain > 0);
  assert.deepEqual(a.notes, before.tracks.a.notes);
  s.undo();
  assert.deepEqual(s.captureMusicalState(), before);
});
