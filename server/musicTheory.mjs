// Music theory & procedural pattern generators for Helium · 3D Composer Studio

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLAT_TO_SHARP = {
  Db: 'C#',
  Eb: 'D#',
  Gb: 'F#',
  Ab: 'G#',
  Bb: 'A#',
  Cb: 'B',
  Fb: 'E',
};

const SCALE_INTERVALS = {
  minor: [0, 2, 3, 5, 7, 8, 10],
  major: [0, 2, 4, 5, 7, 9, 11],
  dorian: [0, 2, 3, 5, 7, 9, 10],
  mixolydian: [0, 2, 4, 5, 7, 9, 10],
  pentatonic_minor: [0, 3, 5, 7, 10],
  pentatonic_major: [0, 2, 4, 7, 9],
};

export function midiToHz(midi) {
  return Number((440 * Math.pow(2, (midi - 69) / 12)).toFixed(1));
}

export function hzToMidi(hz) {
  if (!hz || hz <= 0) return 60;
  return Math.round(69 + 12 * Math.log2(hz / 440));
}

export function midiToNoteName(midi) {
  const clamped = Math.max(0, Math.min(127, Math.round(midi)));
  const name = NOTE_NAMES[clamped % 12];
  const octave = Math.floor(clamped / 12) - 1;
  return `${name}${octave}`;
}

export function noteNameToMidi(noteStr) {
  if (typeof noteStr === 'number') return Math.round(noteStr);
  const m = String(noteStr || '').trim().match(/^([A-Ga-g])([#b]?)(-?\d)$/);
  if (!m) return 62; // D4 fallback
  let pitch = m[1].toUpperCase() + (m[2] || '');
  if (FLAT_TO_SHARP[pitch]) pitch = FLAT_TO_SHARP[pitch];
  const idx = NOTE_NAMES.indexOf(pitch);
  const oct = parseInt(m[3], 10);
  if (idx < 0) return 62;
  return (oct + 1) * 12 + idx;
}

export function parseKey(keyStr = 'D minor') {
  const cleaned = String(keyStr).trim();
  const m = cleaned.match(/^([A-Ga-g][#b]?)\s*(.*)$/);
  let rootName = m ? m[1][0].toUpperCase() + (m[1][1] || '') : 'D';
  if (FLAT_TO_SHARP[rootName]) rootName = FLAT_TO_SHARP[rootName];
  const rootPc = Math.max(0, NOTE_NAMES.indexOf(rootName));
  const modeRaw = (m?.[2] || 'minor').toLowerCase();
  let mode = 'minor';
  if (modeRaw.includes('maj')) mode = 'major';
  else if (modeRaw.includes('dor')) mode = 'dorian';
  else if (modeRaw.includes('mix')) mode = 'mixolydian';
  else if (modeRaw.includes('min') || modeRaw === 'm') mode = 'minor';
  return { rootName, rootPc, mode, intervals: SCALE_INTERVALS[mode] || SCALE_INTERVALS.minor };
}

export function snapMidiToKey(midi, keyStr) {
  const { rootPc, intervals } = parseKey(keyStr);
  const pc = ((midi - rootPc) % 12 + 12) % 12;
  if (intervals.includes(pc)) return midi;
  let bestDist = 99;
  let bestDelta = 0;
  for (const iv of intervals) {
    let diff = iv - pc;
    if (diff > 6) diff -= 12;
    if (diff < -6) diff += 12;
    if (Math.abs(diff) < bestDist) {
      bestDist = Math.abs(diff);
      bestDelta = diff;
    }
  }
  return midi + bestDelta;
}

export const VOICING_STYLES = ['close', 'drop2', 'open', 'disco_strings'];

export function normalizeVoicingStyle(voicing) {
  const v = String(voicing || 'close').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (v === 'drop_2' || v === 'drop2' || v === 'jazz' || v === 'jazzy') return 'drop2';
  if (v === 'open' || v === 'wide' || v === 'spread') return 'open';
  if (v === 'disco_strings' || v === 'strings' || v === 'high_strings') return 'disco_strings';
  return 'close';
}

function parsePitchClass(noteToken) {
  const m = String(noteToken || '').trim().match(/^([A-Ga-g])([#b]?)$/);
  if (!m) return -1;
  let name = m[1].toUpperCase() + (m[2] || '');
  if (FLAT_TO_SHARP[name]) name = FLAT_TO_SHARP[name];
  return NOTE_NAMES.indexOf(name);
}

function parseChordIntervals(qualityRaw) {
  // Normalize whitespace, Unicode symbols, and optional parentheses e.g. 7(#9), m7(b5), maj7(#11)
  const q = String(qualityRaw || '')
    .trim()
    .replace(/\s+/g, '')
    .replace(/♭/g, 'b')
    .replace(/♯/g, '#')
    .replace(/[()]/g, '');
  const ql = q.toLowerCase();

  if (!ql || ql === 'maj' || ql === 'major') return [0, 4, 7];

  // Power chord
  if (ql === '5') return [0, 7];

  // Diminished / half-diminished
  if (ql.startsWith('dim7') || ql.startsWith('°7') || ql.startsWith('o7')) return [0, 3, 6, 9];
  if (ql.startsWith('dim') || ql.startsWith('°') || ql === 'o') return [0, 3, 6];
  if (ql.startsWith('m7b5') || ql.startsWith('min7b5') || ql.startsWith('-7b5') || ql.startsWith('ø')) {
    return [0, 3, 6, 10];
  }

  // Augmented
  if (ql.startsWith('aug7') || ql.startsWith('+7') || ql.startsWith('7#5') || ql.startsWith('7+5')) {
    return [0, 4, 8, 10];
  }
  if (ql.startsWith('augmaj7') || ql.startsWith('+maj7') || ql.startsWith('maj7#5')) {
    return [0, 4, 8, 11];
  }
  if (ql.startsWith('aug') || ql.startsWith('+')) return [0, 4, 8];

  // Major 7 / 9 / 11 / 13 (check uppercase M7/M9/M13 before lowercase minor!)
  const isExplicitMajor =
    ql.startsWith('maj') ||
    q.startsWith('M7') ||
    q.startsWith('M9') ||
    q.startsWith('M11') ||
    q.startsWith('M13') ||
    q.startsWith('Δ');

  if (isExplicitMajor) {
    if (ql.includes('13')) {
      const ivs = [0, 4, 7, 11, 14, 21];
      if (ql.includes('#11')) ivs.push(18);
      return ivs;
    }
    if (ql.includes('#11') && ql.includes('9')) return [0, 4, 7, 11, 14, 18];
    if (ql.includes('#11')) return [0, 4, 7, 11, 18];
    if (ql.includes('11')) return [0, 4, 7, 11, 14, 18];
    if (ql.includes('9')) return [0, 4, 7, 11, 14];
    if (ql.includes('7') || q.startsWith('Δ')) return [0, 4, 7, 11];
    return [0, 4, 7];
  }

  // Minor family (m, min, -)
  const isMinor = ql.startsWith('min') || ql.startsWith('-') || (ql.startsWith('m') && !ql.startsWith('maj'));
  if (isMinor) {
    if (ql.includes('maj9') || ql.includes('M9')) return [0, 3, 7, 11, 14];
    if (ql.includes('maj7') || q.includes('M7') || ql.includes('Δ')) return [0, 3, 7, 11];
    if (ql.includes('6/9') || ql.includes('69')) return [0, 3, 7, 9, 14];
    if (ql.includes('13')) return [0, 3, 7, 10, 14, 21];
    if (ql.includes('11')) return [0, 3, 7, 10, 14, 17];
    if (ql.includes('add9')) return [0, 3, 7, 14];
    if (ql.includes('9')) return [0, 3, 7, 10, 14];
    if (ql.includes('7')) return [0, 3, 7, 10];
    if (ql.includes('6')) return [0, 3, 7, 9];
    return [0, 3, 7];
  }

  // Suspended chords
  if (ql.startsWith('13sus4') || ql.startsWith('13sus')) return [0, 5, 7, 10, 14, 21];
  if (ql.startsWith('9sus4') || ql.startsWith('9sus')) return [0, 5, 7, 10, 14];
  if (ql.startsWith('7sus4') || ql.startsWith('7sus')) return [0, 5, 7, 10];
  if (ql.startsWith('7sus2')) return [0, 2, 7, 10];
  if (ql.startsWith('sus2')) return [0, 2, 7];
  if (ql.startsWith('sus4') || ql.startsWith('sus')) return [0, 5, 7];

  // Dominant altered / extended chords
  if (ql.startsWith('7alt')) return [0, 4, 10, 13, 15, 20];
  if (ql.startsWith('7#9b13') || ql.startsWith('7b13#9')) return [0, 4, 10, 15, 20];
  if (ql.startsWith('7b9b13') || ql.startsWith('7b13b9')) return [0, 4, 10, 13, 20];
  if (ql.startsWith('7#9')) return [0, 4, 7, 10, 15];
  if (ql.startsWith('7b9')) return [0, 4, 7, 10, 13];
  if (ql.startsWith('7#11')) return [0, 4, 7, 10, 14, 18];
  if (ql.startsWith('7b13')) return [0, 4, 7, 10, 20];
  if (ql.startsWith('7b5')) return [0, 4, 6, 10];
  if (ql.startsWith('13#11')) return [0, 4, 7, 10, 14, 18, 21];
  if (ql.startsWith('13b9')) return [0, 4, 7, 10, 13, 21];
  if (ql.startsWith('13')) return [0, 4, 7, 10, 14, 21];
  if (ql.startsWith('11')) return [0, 4, 7, 10, 14, 17];
  if (ql.startsWith('9#11')) return [0, 4, 7, 10, 14, 18];
  if (ql.startsWith('9')) return [0, 4, 7, 10, 14];
  if (ql.startsWith('7')) return [0, 4, 7, 10];

  // 6/9, add9, 6
  if (ql.startsWith('6/9') || ql.startsWith('69')) return [0, 4, 7, 9, 14];
  if (ql.startsWith('add9')) return [0, 4, 7, 14];
  if (ql.startsWith('add11')) return [0, 4, 7, 17];
  if (ql.startsWith('6')) return [0, 4, 7, 9];

  return [0, 4, 7];
}

export function parseChordSymbol(symbol, baseOctave = 4) {
  const raw = String(symbol || 'Dm7').trim();

  // Distinguish chord quality `6/9` from slash bass like `F/G` or `Dm7/G`
  let main = raw;
  let bassOverride = null;
  const slashMatch = raw.match(/^(.*?)\/([A-Ga-g][#b]?)$/);
  if (slashMatch) {
    main = slashMatch[1].trim();
    bassOverride = slashMatch[2].trim();
  }

  const m = main.match(/^([A-Ga-g])([#b]?)(.*)$/);
  if (!m) {
    return {
      symbol: 'Dm7',
      rootPc: 2,
      bassPc: 2,
      bassMidi: 38,
      slashBass: false,
      intervals: [0, 3, 7, 10],
      pitchClasses: [2, 5, 9, 0],
      midiNotes: [62, 65, 69, 72],
    };
  }

  let rootName = m[1].toUpperCase() + (m[2] || '');
  if (FLAT_TO_SHARP[rootName]) rootName = FLAT_TO_SHARP[rootName];
  const rootPc = Math.max(0, NOTE_NAMES.indexOf(rootName));
  const intervals = parseChordIntervals(m[3] || '');

  // Deduplicated chord pitch classes (preserving harmonic priority)
  const pitchClasses = [];
  for (const iv of intervals) {
    const pc = (rootPc + iv) % 12;
    if (!pitchClasses.includes(pc)) pitchClasses.push(pc);
  }

  // Root-position default voicing in mid-range (C4..G5)
  let rootMidi = (baseOctave + 1) * 12 + rootPc;
  if (rootMidi > 69) rootMidi -= 12;

  const midiNotes = intervals.map((iv) => rootMidi + iv);

  let bassPc = rootPc;
  let slashBass = false;
  if (bassOverride) {
    const parsedBass = parsePitchClass(bassOverride);
    if (parsedBass >= 0) {
      bassPc = parsedBass;
      slashBass = parsedBass !== rootPc;
    }
  }
  let bassMidi = 36 + bassPc; // C2..B2
  if (bassMidi < 38) bassMidi += 12; // keep punchy D2..C#3

  return {
    symbol: raw,
    rootPc,
    bassPc,
    bassMidi,
    slashBass,
    intervals,
    pitchClasses,
    midiNotes,
  };
}

function selectVoicingPitchClasses(chordInfo) {
  const pcs = [...(chordInfo.pitchClasses || [])];
  if (pcs.length <= 5) return pcs;
  // For dense 6+ note chords (e.g. m11, 13), omit the redundant perfect 5th
  // so keyboard voicings stay lush and uncluttered while keeping 3rd/7th/extensions.
  const fifthPc = (chordInfo.rootPc + 7) % 12;
  const filtered = pcs.filter((pc) => pc !== fifthPc);
  return filtered.length >= 4 ? filtered.slice(0, 5) : pcs.slice(0, 5);
}

function buildCloseVoicingCandidates(pitchClasses, minMidi = 48, maxMidi = 79) {
  const sortedPcs = [...new Set(pitchClasses)].sort((a, b) => a - b);
  const n = sortedPcs.length;
  if (n === 0) return [];
  const seen = new Set();
  const candidates = [];

  for (let rot = 0; rot < n; rot++) {
    const rotated = [];
    for (let i = 0; i < n; i++) {
      rotated.push(sortedPcs[(rot + i) % n]);
    }
    const bottomPc = rotated[0];
    for (let oct = 2; oct <= 6; oct++) {
      const startMidi = (oct + 1) * 12 + bottomPc;
      if (startMidi < minMidi || startMidi > maxMidi) continue;
      const voicing = [startMidi];
      let curr = startMidi;
      let valid = true;
      for (let i = 1; i < n; i++) {
        const pc = rotated[i];
        let next = curr + ((pc - (curr % 12) + 12) % 12);
        if (next <= curr) next += 12;
        if (next > maxMidi) {
          valid = false;
          break;
        }
        voicing.push(next);
        curr = next;
      }
      if (!valid) continue;
      const key = voicing.join(',');
      if (!seen.has(key)) {
        seen.add(key);
        candidates.push(voicing);
      }
    }
  }
  return candidates;
}

export function voicingMovementDistance(prevNotes, nextNotes) {
  if (!Array.isArray(prevNotes) || !prevNotes.length || !Array.isArray(nextNotes) || !nextNotes.length) {
    return 0;
  }
  const a = [...prevNotes].sort((x, y) => x - y);
  const b = [...nextNotes].sort((x, y) => x - y);
  if (a.length === b.length) {
    let total = 0;
    for (let i = 0; i < a.length; i++) {
      total += Math.abs(a[i] - b[i]);
    }
    return total;
  }
  // Symmetric nearest-voice distance when chord cardinalities differ (e.g. Dm7 -> G)
  let sumA = 0;
  for (const x of a) {
    let best = Infinity;
    for (const y of b) best = Math.min(best, Math.abs(x - y));
    sumA += best;
  }
  let sumB = 0;
  for (const y of b) {
    let best = Infinity;
    for (const x of a) best = Math.min(best, Math.abs(y - x));
    sumB += best;
  }
  return (sumA + sumB) / 2;
}

export function voiceLeadChord(
  chordInfo,
  prevMidiNotes = null,
  { minMidi = 48, maxMidi = 79, targetCenter = 64 } = {},
) {
  const pcs = selectVoicingPitchClasses(chordInfo);
  const candidates = buildCloseVoicingCandidates(pcs, minMidi, maxMidi);
  if (candidates.length === 0) {
    return [...(chordInfo.midiNotes || [62, 65, 69, 72])];
  }

  let bestVoicing = candidates[0];
  let bestScore = Infinity;

  for (const cand of candidates) {
    const mean = cand.reduce((s, n) => s + n, 0) / cand.length;
    const lowMinorSecondPenalty = cand.length >= 2 && cand[1] - cand[0] === 1 ? 1.5 : 0;

    let score;
    if (!prevMidiNotes || prevMidiNotes.length === 0) {
      // Anchor first chord smoothly near targetCenter, slightly preferring root or slash bass on bottom
      const preferredBottomPc = chordInfo.slashBass ? chordInfo.bassPc : chordInfo.rootPc;
      const bottomBonus = cand[0] % 12 === preferredBottomPc ? -0.6 : 0;
      score = Math.abs(mean - targetCenter) * 1.5 + lowMinorSecondPenalty + bottomBonus;
    } else {
      const moveCost = voicingMovementDistance(prevMidiNotes, cand);
      // Gentle register gravity keeps long loops centered inside C3..G5 without drifting
      const driftPenalty = Math.max(0, Math.abs(mean - targetCenter) - 6) * 0.45;
      score = moveCost + driftPenalty + lowMinorSecondPenalty;
    }

    if (score < bestScore) {
      bestScore = score;
      bestVoicing = cand;
    }
  }

  return bestVoicing;
}

export function applyVoicingStyle(closeVoicing, chordInfo, voicing = 'close', prevTopStrings = null) {
  const style = normalizeVoicingStyle(voicing);
  const base = [...closeVoicing].sort((a, b) => a - b);

  if (style === 'close' || base.length < 3) {
    return { midiNotes: base, topStrings: null };
  }

  if (style === 'drop2') {
    const dropped = [...base];
    const dropIdx = dropped.length >= 4 ? dropped.length - 2 : 1;
    let shifted = dropped[dropIdx] - 12;
    if (shifted < 45) {
      // Shift chord up an octave first so drop-2 stays warm and clear above A2
      for (let i = 0; i < dropped.length; i++) dropped[i] += 12;
      shifted = dropped[dropIdx] - 12;
    }
    dropped[dropIdx] = shifted;
    dropped.sort((a, b) => a - b);
    return { midiNotes: dropped, topStrings: null };
  }

  if (style === 'open') {
    const spread = [...base];
    const dropIdx = spread.length >= 4 ? spread.length - 2 : 1;
    if (spread[dropIdx] - 12 >= 45) {
      spread[dropIdx] -= 12;
    }
    const topIdx = spread.length - 1;
    if (spread[topIdx] + 12 <= 86) {
      spread[topIdx] += 12;
    }
    spread.sort((a, b) => a - b);
    return { midiNotes: [...new Set(spread)], topStrings: null };
  }

  // 'disco_strings': voice-led warm mid-register chord + soaring high string dyad (G4..C6)
  const stringPcs = base.slice(-2).map((n) => n % 12);
  const stringCandidates = buildCloseVoicingCandidates(stringPcs, 67, 84);
  let topStrings = base.slice(-2).map((n) => (n + 12 <= 84 ? n + 12 : n));
  if (stringCandidates.length > 0) {
    let best = stringCandidates[0];
    let bestCost = Infinity;
    for (const cand of stringCandidates) {
      const mean = (cand[0] + cand[cand.length - 1]) / 2;
      const cost = prevTopStrings
        ? voicingMovementDistance(prevTopStrings, cand) + Math.abs(mean - 76) * 0.25
        : Math.abs(mean - 76);
      if (cost < bestCost) {
        bestCost = cost;
        best = cand;
      }
    }
    topStrings = best;
  }

  const combined = [...new Set([...base, ...topStrings])].sort((a, b) => a - b);
  return { midiNotes: combined, topStrings };
}

export function beatsToBeatLabel(beats) {
  if (beats >= 3.5) return '1/1';
  if (beats >= 1.5) return '1/2';
  if (beats >= 0.75) return '1/4';
  if (beats >= 0.375) return '1/8';
  return '1/16';
}

export function formatDur(durationBeats, bpm) {
  const sec = (durationBeats * 60) / Math.max(40, bpm || 122);
  const ms = Math.round(sec * 1000);
  return `${sec.toFixed(2)}s (${ms}ms)`;
}

export function makeNoteEvent(midi, startBeat, durationBeats, bpm, velocity = 0.8) {
  return {
    note: midiToNoteName(midi),
    midi,
    hz: midiToHz(midi),
    startBeat: Number(startBeat.toFixed(3)),
    durationBeats: Number(durationBeats.toFixed(3)),
    beat: beatsToBeatLabel(durationBeats),
    dur: formatDur(durationBeats, bpm),
    velocity: Number(velocity.toFixed(2)),
  };
}

export function defaultProgressionForKey(keyStr = 'D minor') {
  const { rootName, mode, rootPc } = parseKey(keyStr);
  if (mode === 'major') {
    const iv = NOTE_NAMES[(rootPc + 5) % 12];
    const v = NOTE_NAMES[(rootPc + 7) % 12];
    const vi = NOTE_NAMES[(rootPc + 9) % 12];
    return [
      { chord: `${rootName}maj7`, bars: 2 },
      { chord: `${vi}m7`, bars: 1 },
      { chord: `${v}`, bars: 1 },
    ];
  }
  // Classic disco minor progression (matches the clip: Dm7 (2 bars) -> Fmaj7 (1 bar) -> G (1 bar))
  const iii = NOTE_NAMES[(rootPc + 3) % 12];
  const iv = NOTE_NAMES[(rootPc + 5) % 12];
  return [
    { chord: `${rootName}m7`, bars: 2 },
    { chord: `${iii}maj7`, bars: 1 },
    { chord: `${iv}`, bars: 1 },
  ];
}

export function expandProgressionSlots(progression, totalBars = 4, options = {}) {
  const {
    voiceLead = true,
    voicing = 'close',
    minMidi = 48,
    maxMidi = 79,
    targetCenter = 64,
  } = options || {};
  const voicingStyle = normalizeVoicingStyle(voicing);

  const items = Array.isArray(progression) && progression.length > 0
    ? progression
    : [{ chord: 'Dm7', bars: 2 }, { chord: 'Fmaj7', bars: 1 }, { chord: 'G', bars: 1 }];

  const slots = [];
  let cursorBeat = 0;
  const totalBeats = totalBars * 4;
  let idx = 0;
  let prevCloseVoicing = null;
  let prevTopStrings = null;

  while (cursorBeat < totalBeats - 0.001) {
    const item = items[idx % items.length];
    const chordSymbol = typeof item === 'string' ? item : item.chord || 'Dm7';
    const bars = typeof item === 'object' && Number(item.bars) > 0 ? Number(item.bars) : 1;
    const durBeats = Math.min(bars * 4, totalBeats - cursorBeat);
    const parsed = parseChordSymbol(chordSymbol);

    if (voiceLead) {
      const closeVoicing = voiceLeadChord(parsed, prevCloseVoicing, {
        minMidi,
        maxMidi,
        targetCenter,
      });
      const styled = applyVoicingStyle(closeVoicing, parsed, voicingStyle, prevTopStrings);
      parsed.closeVoicing = closeVoicing;
      parsed.midiNotes = styled.midiNotes;
      parsed.voicing = voicingStyle;
      prevCloseVoicing = closeVoicing;
      prevTopStrings = styled.topStrings;
    }

    slots.push({
      chord: chordSymbol,
      parsed,
      startBeat: cursorBeat,
      durationBeats: durBeats,
    });
    cursorBeat += durBeats;
    idx++;
  }
  return slots;
}

export const GROOVE_TEMPLATES = {
  'hip-hop': {
    name: 'Electric Hip Hop',
    swing: 0.28,
    swingGrid: '16th',
    humanize: 0.32,
    jitterMs: 7,
    snareLaybackMs: 14,
    hatPushMs: -3,
    ghostSnares: true,
    drumFill: true,
  },
  disco: {
    name: '70s Disco Push',
    swing: 0.16,
    swingGrid: '16th',
    humanize: 0.35,
    jitterMs: 8,
    snareLaybackMs: 3,
    hatPushMs: -4,
    ghostSnares: true,
    drumFill: true,
  },
  funk: {
    name: 'Laid-Back Funk Pocket',
    swing: 0.34,
    swingGrid: '16th',
    humanize: 0.52,
    jitterMs: 11,
    snareLaybackMs: 9,
    hatPushMs: -2,
    ghostSnares: true,
    drumFill: true,
  },
  house: {
    name: 'MPC 16-Swing House',
    swing: 0.22,
    swingGrid: '16th',
    humanize: 0.24,
    jitterMs: 6,
    snareLaybackMs: 2,
    hatPushMs: -3,
    ghostSnares: false,
    drumFill: true,
  },
  lofi: {
    name: 'Dusty Lo-Fi Shuffle',
    swing: 0.44,
    swingGrid: '16th',
    humanize: 0.68,
    jitterMs: 14,
    snareLaybackMs: 13,
    hatPushMs: 5,
    ghostSnares: true,
    drumFill: true,
  },
  synthwave: {
    name: 'Tight Analog Drive',
    swing: 0.06,
    swingGrid: '16th',
    humanize: 0.22,
    jitterMs: 5,
    snareLaybackMs: 4,
    hatPushMs: 0,
    ghostSnares: false,
    drumFill: true,
  },
  techno: {
    name: 'Berlin Grid Drive',
    swing: 0.04,
    swingGrid: '16th',
    humanize: 0.14,
    jitterMs: 4,
    snareLaybackMs: 0,
    hatPushMs: -2,
    ghostSnares: false,
    drumFill: true,
  },
  ambient: {
    name: 'Floating Drift',
    swing: 0.1,
    swingGrid: '8th',
    humanize: 0.45,
    jitterMs: 12,
    snareLaybackMs: 6,
    hatPushMs: 0,
    ghostSnares: false,
    drumFill: false,
  },
};

export function getGrooveTemplate(style = 'disco') {
  const s = String(style || 'disco').toLowerCase();
  return GROOVE_TEMPLATES[s] || GROOVE_TEMPLATES.disco;
}

function deterministicNoise(seed) {
  // Deterministic PRNG in [-1, 1] so regenerated grooves are musical & reproducible
  const x = Math.sin(seed * 12.9898 + 78.233) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

export function applyHumanization(
  notes,
  {
    bpm = 122,
    totalBars = 4,
    style = 'disco',
    role = 'harmony',
    swing = null,
    humanize = null,
    seedOffset = 0,
  } = {},
) {
  const tpl = getGrooveTemplate(style);
  const effSwing = Math.max(0, Math.min(0.75, swing !== null && swing !== undefined ? Number(swing) : tpl.swing));
  const effHumanize = Math.max(
    0,
    Math.min(1, humanize !== null && humanize !== undefined ? Number(humanize) : tpl.humanize),
  );
  const totalBeats = Math.max(4, totalBars * 4);
  const secPerBeat = 60 / Math.max(40, bpm || 122);
  const maxSwingBeats = tpl.swingGrid === '8th' ? 0.166 : 0.083; // up to triplet feel

  return (notes || []).map((n, idx) => {
    const rawBeat = Number(n.startBeat) || 0;
    const step16 = Math.round(rawBeat * 4);
    const step8 = Math.round(rawBeat * 2);
    const inBarStep = ((step16 % 16) + 16) % 16;

    // 1. Swing offset on off-beat 16ths (or 8ths for ambient)
    let swingOffsetBeats = 0;
    if (effSwing > 0.001) {
      if (tpl.swingGrid === '8th') {
        const isOffEighth = Math.abs(rawBeat * 2 - step8) < 0.08 && step8 % 2 === 1;
        if (isOffEighth) swingOffsetBeats = effSwing * maxSwingBeats;
      } else {
        const isOffSixteenth = Math.abs(rawBeat * 4 - step16) < 0.08 && step16 % 2 === 1;
        if (isOffSixteenth) swingOffsetBeats = effSwing * maxSwingBeats;
      }
    }

    // 2. Style-specific pocket micro-timing + deterministic ±5..15ms human jitter
    let pocketMs = 0;
    if (role === 'drums') {
      if (n.midi === 38 || n.midi === 39) pocketMs = tpl.snareLaybackMs * effHumanize;
      else if (n.midi === 42 || n.midi === 46) pocketMs = tpl.hatPushMs * effHumanize;
    } else if (role === 'harmony' && inBarStep % 4 !== 0) {
      pocketMs = tpl.hatPushMs * 0.5 * effHumanize;
    }

    const jitterAmpMs = tpl.jitterMs * effHumanize;
    // Anchor kick on beat 1 tight so downbeats lock solidly
    const isAnchorDownbeat = role === 'drums' && n.midi === 36 && inBarStep === 0;
    const jitterMs = isAnchorDownbeat
      ? 0
      : deterministicNoise(idx * 1.37 + rawBeat * 7.13 + n.midi * 0.41 + seedOffset) * jitterAmpMs;
    const totalOffsetMs = pocketMs + jitterMs;
    const microBeats = totalOffsetMs / 1000 / secPerBeat;

    let shiftedBeat = rawBeat + swingOffsetBeats + microBeats;
    if (shiftedBeat < 0) shiftedBeat = 0;
    if (shiftedBeat >= totalBeats - 0.01) shiftedBeat = totalBeats - 0.01;

    // 3. Phrase velocity curve (bar downbeat lift, gentle arch across 4-bar phrase, subtle jitter)
    const phrasePos = (rawBeat % totalBeats) / totalBeats;
    const phraseLift = 0.94 + 0.1 * Math.sin(phrasePos * Math.PI);
    const beatAccent = inBarStep === 0 ? 1.05 : inBarStep === 8 ? 1.02 : inBarStep % 2 === 1 ? 0.94 : 1.0;
    const velJitter = 1 + deterministicNoise(idx * 2.91 + n.midi * 0.73 + seedOffset) * 0.07 * effHumanize;
    const newVel = Math.max(0.15, Math.min(1.0, (n.velocity ?? 0.8) * phraseLift * beatAccent * velJitter));

    return {
      ...n,
      startBeat: Number(shiftedBeat.toFixed(4)),
      velocity: Number(newVel.toFixed(2)),
      timingOffsetMs: Number((swingOffsetBeats * secPerBeat * 1000 + totalOffsetMs).toFixed(1)),
    };
  });
}

export function generateHarmonyNotes(
  progression,
  totalBars,
  bpm,
  style = 'disco',
  voicing = 'close',
  grooveOpts = {},
) {
  const slots = expandProgressionSlots(progression, totalBars, { voiceLead: true, voicing });
  const notes = [];
  const s = (style || 'disco').toLowerCase();

  for (const slot of slots) {
    const { midiNotes } = slot.parsed;
    const barsInSlot = Math.max(1, Math.round(slot.durationBeats / 4));

    if (s === 'disco' || s === 'funk') {
      // Classic syncopated disco/funk chord stabs + buoyant off-beats
      const pattern = s === 'disco'
        ? [
            { beat: 0.0, dur: 0.5, vel: 0.85 },
            { beat: 0.75, dur: 0.5, vel: 0.72 },
            { beat: 1.5, dur: 0.5, vel: 0.82 },
            { beat: 2.5, dur: 0.5, vel: 0.78 },
            { beat: 3.25, dur: 0.5, vel: 0.75 },
          ]
        : [
            { beat: 0.0, dur: 0.35, vel: 0.88 },
            { beat: 0.75, dur: 0.25, vel: 0.72 },
            { beat: 1.5, dur: 0.35, vel: 0.84 },
            { beat: 2.25, dur: 0.25, vel: 0.68 },
            { beat: 3.0, dur: 0.35, vel: 0.82 },
            { beat: 3.75, dur: 0.25, vel: 0.74 },
          ];
      for (let b = 0; b < barsInSlot; b++) {
        for (const hit of pattern) {
          const st = slot.startBeat + b * 4 + hit.beat;
          if (st >= slot.startBeat + slot.durationBeats) continue;
          for (const midi of midiNotes) {
            notes.push(makeNoteEvent(midi, st, hit.dur, bpm, hit.vel));
          }
        }
      }
    } else if (s === 'house' || s === 'techno') {
      // Classic pumping house chord stabs
      const pattern = [
        { beat: 0.0, dur: 0.75, vel: 0.88 },
        { beat: 0.75, dur: 0.5, vel: 0.76 },
        { beat: 1.5, dur: 0.75, vel: 0.84 },
        { beat: 2.75, dur: 0.75, vel: 0.8 },
      ];
      for (let b = 0; b < barsInSlot; b++) {
        for (const hit of pattern) {
          const st = slot.startBeat + b * 4 + hit.beat;
          if (st >= slot.startBeat + slot.durationBeats) continue;
          for (const midi of midiNotes) {
            notes.push(makeNoteEvent(midi, st, hit.dur, bpm, hit.vel));
          }
        }
      }
    } else if (s === 'hip-hop') {
      // Leave space between the keys and the synth response.
      for (let b = 0; b < barsInSlot; b++) {
        for (const [offset, length, velocity] of [[0, 1.15, 0.7], [1.75, 0.35, 0.53], [2.5, 0.6, 0.64]]) {
          const beat = b * 4 + offset;
          if (beat >= slot.durationBeats) continue;
          for (const midi of midiNotes) {
            notes.push(makeNoteEvent(midi, slot.startBeat + beat, Math.min(length, slot.durationBeats - beat), bpm, velocity));
          }
        }
      }
    } else if (s === 'ambient' || s === 'synthwave' || s === 'lofi') {
      // Lush sustained chords per slot
      for (const midi of midiNotes) {
        notes.push(makeNoteEvent(midi, slot.startBeat, slot.durationBeats - 0.1, bpm, 0.72));
      }
    } else {
      // Balanced rhythmic chords
      for (let b = 0; b < barsInSlot; b++) {
        const st = slot.startBeat + b * 4;
        for (const midi of midiNotes) {
          notes.push(makeNoteEvent(midi, st, 1.75, bpm, 0.8));
          notes.push(makeNoteEvent(midi, st + 2, 1.75, bpm, 0.72));
        }
      }
    }
  }
  return applyHumanization(notes, {
    bpm,
    totalBars,
    style: s,
    role: 'harmony',
    swing: grooveOpts.swing,
    humanize: grooveOpts.humanize,
    seedOffset: 11,
  });
}

export function generateBasslineNotes(progression, totalBars, bpm, style = 'disco', grooveOpts = {}) {
  const slots = expandProgressionSlots(progression, totalBars);
  const notes = [];
  const s = (style || 'disco').toLowerCase();

  for (const slot of slots) {
    const root = slot.parsed.bassMidi;
    const oct = root + 12;
    const fifth = root + 7;
    const seventh = root + 10;
    const barsInSlot = Math.max(1, Math.round(slot.durationBeats / 4));

    if (s === 'disco') {
      // Iconic octave-pumping disco bassline
      const steps = [
        { beat: 0.0, midi: root, dur: 0.4, vel: 0.95 },
        { beat: 0.5, midi: oct, dur: 0.4, vel: 0.82 },
        { beat: 1.0, midi: root, dur: 0.4, vel: 0.9 },
        { beat: 1.5, midi: oct, dur: 0.4, vel: 0.8 },
        { beat: 2.0, midi: root, dur: 0.4, vel: 0.92 },
        { beat: 2.5, midi: oct, dur: 0.4, vel: 0.82 },
        { beat: 3.0, midi: fifth, dur: 0.4, vel: 0.85 },
        { beat: 3.5, midi: seventh, dur: 0.4, vel: 0.88 },
      ];
      for (let b = 0; b < barsInSlot; b++) {
        for (const step of steps) {
          const st = slot.startBeat + b * 4 + step.beat;
          if (st >= slot.startBeat + slot.durationBeats) continue;
          notes.push(makeNoteEvent(step.midi, st, step.dur, bpm, step.vel));
        }
      }
    } else if (s === 'funk') {
      const steps = [
        { beat: 0.0, midi: root, dur: 0.35, vel: 0.95 },
        { beat: 0.75, midi: root, dur: 0.25, vel: 0.82 },
        { beat: 1.25, midi: oct, dur: 0.35, vel: 0.88 },
        { beat: 2.0, midi: root, dur: 0.35, vel: 0.9 },
        { beat: 2.75, midi: fifth, dur: 0.25, vel: 0.8 },
        { beat: 3.25, midi: seventh, dur: 0.35, vel: 0.86 },
        { beat: 3.75, midi: oct, dur: 0.2, vel: 0.78 },
      ];
      for (let b = 0; b < barsInSlot; b++) {
        for (const step of steps) {
          const st = slot.startBeat + b * 4 + step.beat;
          if (st >= slot.startBeat + slot.durationBeats) continue;
          notes.push(makeNoteEvent(step.midi, st, step.dur, bpm, step.vel));
        }
      }
    } else if (s === 'hip-hop') {
      for (let b = 0; b < barsInSlot; b++) {
        const alternate = Math.floor(slot.startBeat / 4 + b) % 2;
        const hits = alternate
          ? [[0, root, 1.3], [1.5, fifth, 0.4], [2.25, root, 0.85], [3.5, oct, 0.32]]
          : [[0, root, 1.4], [1.75, oct, 0.32], [2.5, root, 0.83], [3.75, fifth, 0.2]];
        for (const [offset, midi, duration] of hits) {
          const beat = b * 4 + offset;
          if (beat >= slot.durationBeats) continue;
          notes.push(makeNoteEvent(midi, slot.startBeat + beat, Math.min(duration, slot.durationBeats - beat), bpm, offset ? 0.78 : 0.93));
        }
      }
    } else if (s === 'house' || s === 'techno') {
      const steps = [
        { beat: 0.5, midi: root, dur: 0.45, vel: 0.9 },
        { beat: 1.5, midi: root, dur: 0.45, vel: 0.86 },
        { beat: 2.5, midi: root, dur: 0.45, vel: 0.9 },
        { beat: 3.25, midi: fifth, dur: 0.35, vel: 0.82 },
        { beat: 3.75, midi: oct, dur: 0.25, vel: 0.8 },
      ];
      for (let b = 0; b < barsInSlot; b++) {
        for (const step of steps) {
          const st = slot.startBeat + b * 4 + step.beat;
          if (st >= slot.startBeat + slot.durationBeats) continue;
          notes.push(makeNoteEvent(step.midi, st, step.dur, bpm, step.vel));
        }
      }
    } else {
      // Driving 8th-note synthwave / warm bass
      for (let beat = 0; beat < slot.durationBeats; beat += 0.5) {
        const midi = Math.floor(beat * 2) % 4 === 3 ? fifth : root;
        notes.push(makeNoteEvent(midi, slot.startBeat + beat, 0.4, bpm, 0.85));
      }
    }
  }
  return applyHumanization(notes, {
    bpm,
    totalBars,
    style: s,
    role: 'bass',
    swing: grooveOpts.swing,
    humanize: grooveOpts.humanize,
    seedOffset: 23,
  });
}

export function generateArpNotes(progression, totalBars, bpm, style = 'disco', octaveShift = 1, grooveOpts = {}) {
  const slots = expandProgressionSlots(progression, totalBars);
  const notes = [];
  const stepSize = style === 'ambient' ? 0.5 : 0.25; // 16th-note sparkle

  for (const slot of slots) {
    const baseTones = slot.parsed.midiNotes.map((n) => n + octaveShift * 12);
    if (style === 'hip-hop') {
      for (let bar = 0; bar < slot.durationBeats; bar += 4) {
        const answer = Math.floor((slot.startBeat + bar) / 4) % 2;
        const motif = answer ? [[0.75, 2], [1.25, 1], [3, 0]] : [[1.25, 0], [1.5, 2], [3.25, 1], [3.5, 2]];
        for (const [offset, tone] of motif) {
          if (bar + offset >= slot.durationBeats) continue;
          notes.push(makeNoteEvent(baseTones[tone % baseTones.length], slot.startBeat + bar + offset, 0.23, bpm, 0.65));
        }
      }
      continue;
    }
    const ladder = [...baseTones, baseTones[0] + 12, ...baseTones.slice().reverse()];
    let stepIdx = 0;
    for (let offset = 0; offset < slot.durationBeats - 0.001; offset += stepSize) {
      const midi = ladder[stepIdx % ladder.length];
      // Slight velocity shimmer for sparkling feel
      const vel = stepIdx % 4 === 0 ? 0.78 : stepIdx % 2 === 0 ? 0.62 : 0.48;
      notes.push(makeNoteEvent(midi, slot.startBeat + offset, stepSize * 0.85, bpm, vel));
      stepIdx++;
    }
  }
  return applyHumanization(notes, {
    bpm,
    totalBars,
    style,
    role: 'arp',
    swing: grooveOpts.swing,
    humanize: grooveOpts.humanize,
    seedOffset: 37,
  });
}

export function generateDrumNotes(totalBars, bpm, style = 'disco', grooveOpts = {}) {
  const notes = [];
  const s = (style || 'disco').toLowerCase();
  const tpl = getGrooveTemplate(s);
  const wantFill = grooveOpts.drumFill !== undefined ? Boolean(grooveOpts.drumFill) : tpl.drumFill;
  const wantGhosts = grooveOpts.ghostSnares !== undefined ? Boolean(grooveOpts.ghostSnares) : tpl.ghostSnares;

  // MIDI drum map: 36=Kick, 38=Snare, 39=Clap, 42=ClosedHat, 43=LowTom, 45=MidTom, 46=OpenHat, 48=HiTom
  for (let bar = 0; bar < totalBars; bar++) {
    const base = bar * 4;
    const isTurnaroundBar = wantFill && ((bar + 1) % 4 === 0 || (totalBars < 4 && bar === totalBars - 1));

    if (s === 'hip-hop') {
      const kicks = bar % 2 ? [0, 1.5, 2.25, 3.5] : [0, 0.75, 1.75, 2.5];
      for (const offset of kicks) {
        if (isTurnaroundBar && offset >= 3) continue;
        notes.push(makeNoteEvent(36, base + offset, 0.25, bpm, offset === 0 ? 0.99 : 0.86));
      }
      for (const offset of [1, 3]) {
        if (!isTurnaroundBar || offset < 3) notes.push(makeNoteEvent(38, base + offset, 0.2, bpm, 0.91));
        notes.push(makeNoteEvent(39, base + offset, 0.18, bpm, 0.65));
      }
      if (wantGhosts) notes.push(makeNoteEvent(38, base + 2.75, 0.1, bpm, 0.29));
      for (let step = 0; step < (isTurnaroundBar ? 12 : 16); step += 2) {
        notes.push(makeNoteEvent(step === 14 ? 46 : 42, base + step / 4, 0.14, bpm, step % 4 ? 0.42 : 0.63));
      }
      // A short hat roll leads into each second backbeat.
      if (bar % 2) for (const offset of [2.625, 2.75, 2.875]) {
        notes.push(makeNoteEvent(42, base + offset, 0.09, bpm, 0.48));
      }
    } else if (s === 'disco' || s === 'house') {
      // Four-on-the-floor kick
      for (let b = 0; b < 4; b++) {
        notes.push(makeNoteEvent(36, base + b, 0.25, bpm, b === 0 ? 0.98 : 0.93));
      }
      // Snare + clap on 2 and 4
      notes.push(makeNoteEvent(38, base + 1, 0.25, bpm, 0.86));
      notes.push(makeNoteEvent(39, base + 1, 0.25, bpm, 0.76));
      notes.push(makeNoteEvent(38, base + 3, 0.25, bpm, 0.88));
      notes.push(makeNoteEvent(39, base + 3, 0.25, bpm, 0.78));
      // Subtle ghost snare hits for live disco pocket
      if (wantGhosts) {
        notes.push(makeNoteEvent(38, base + 1.75, 0.15, bpm, 0.34));
        if (!isTurnaroundBar) {
          notes.push(makeNoteEvent(38, base + 3.75, 0.15, bpm, 0.36));
        }
      }
      // Classic disco crisp closed + open off-beat hi-hats with velocity contour
      for (let step = 0; step < 16; step++) {
        if (isTurnaroundBar && step >= 12) continue; // make room for turnaround fill
        const beat = base + step * 0.25;
        if (step % 4 === 2) {
          notes.push(makeNoteEvent(46, beat, 0.35, bpm, 0.72 + (step === 10 ? 0.06 : 0)));
        } else if (step % 2 === 0) {
          notes.push(makeNoteEvent(42, beat, 0.15, bpm, step % 4 === 0 ? 0.56 : 0.44));
        } else if (s === 'disco' && (step === 7 || step === 15)) {
          notes.push(makeNoteEvent(42, beat, 0.12, bpm, 0.4));
        }
      }
    } else if (s === 'funk') {
      [0, 1.75, 2.5].forEach((b, i) => notes.push(makeNoteEvent(36, base + b, 0.25, bpm, i === 0 ? 0.96 : 0.88)));
      [1, 3].forEach((b) => notes.push(makeNoteEvent(38, base + b, 0.25, bpm, 0.9)));
      if (wantGhosts) {
        // Signature funk ghost-note snares
        notes.push(makeNoteEvent(38, base + 0.75, 0.12, bpm, 0.32));
        notes.push(makeNoteEvent(38, base + 2.25, 0.12, bpm, 0.35));
        if (!isTurnaroundBar) {
          notes.push(makeNoteEvent(38, base + 3.75, 0.12, bpm, 0.38));
        }
      }
      for (let step = 0; step < 16; step++) {
        if (isTurnaroundBar && step >= 12) continue;
        notes.push(
          makeNoteEvent(
            step === 14 ? 46 : 42,
            base + step * 0.25,
            0.15,
            bpm,
            step % 4 === 0 ? 0.68 : step % 2 === 0 ? 0.54 : 0.36,
          ),
        );
      }
    } else if (s === 'techno') {
      for (let b = 0; b < 4; b++) {
        notes.push(makeNoteEvent(36, base + b, 0.25, bpm, 1.0));
        if (!isTurnaroundBar || b < 3) {
          notes.push(makeNoteEvent(46, base + b + 0.5, 0.3, bpm, 0.76));
        }
      }
      notes.push(makeNoteEvent(39, base + 1, 0.25, bpm, 0.82));
      notes.push(makeNoteEvent(39, base + 3, 0.25, bpm, 0.82));
    } else {
      // Chill / synthwave / lofi beat
      notes.push(makeNoteEvent(36, base + 0, 0.25, bpm, 0.9));
      notes.push(makeNoteEvent(36, base + 2.5, 0.25, bpm, 0.84));
      notes.push(makeNoteEvent(38, base + 1, 0.25, bpm, 0.82));
      notes.push(makeNoteEvent(38, base + 3, 0.25, bpm, 0.82));
      if (wantGhosts) {
        notes.push(makeNoteEvent(38, base + 1.75, 0.12, bpm, 0.3));
      }
      for (let step = 0; step < 8; step++) {
        if (isTurnaroundBar && step >= 6) continue;
        notes.push(makeNoteEvent(42, base + step * 0.5, 0.15, bpm, step % 2 === 0 ? 0.58 : 0.38));
      }
    }

    // Automatic 4th/8th-bar turnaround drum fill (crescendo snare/tom pickup into beat 1)
    if (isTurnaroundBar) {
      notes.push(makeNoteEvent(38, base + 3.0, 0.2, bpm, 0.72));
      notes.push(makeNoteEvent(48, base + 3.25, 0.2, bpm, 0.78));
      notes.push(makeNoteEvent(45, base + 3.5, 0.2, bpm, 0.84));
      notes.push(makeNoteEvent(38, base + 3.75, 0.2, bpm, 0.92));
      notes.push(makeNoteEvent(46, base + 3.75, 0.25, bpm, 0.74));
    }
  }

  return applyHumanization(notes, {
    bpm,
    totalBars,
    style: s,
    role: 'drums',
    swing: grooveOpts.swing,
    humanize: grooveOpts.humanize,
    seedOffset: 53,
  });
}

export function quantizeTranscribedNotes(rawNotes, totalBars, bpm, keyStr, snapToKey = true, preserveTiming = false) {
  const totalBeats = totalBars * 4;
  const out = [];
  let cursor = 0;
  for (const item of rawNotes || []) {
    let midi = typeof item.midi === 'number'
      ? Math.round(item.midi)
      : item.note
        ? noteNameToMidi(item.note)
        : hzToMidi(Number(item.hz || 440));

    if (snapToKey && keyStr) {
      midi = snapMidiToKey(midi, keyStr);
    }

    let durBeats = Number(item.durationBeats);
    if (!Number.isFinite(durBeats) || durBeats <= 0) {
      if (Number(item.durationMs) > 0) {
        durBeats = (Number(item.durationMs) / 1000) * (bpm / 60);
      } else if (item.beat === '1/1') durBeats = 4;
      else if (item.beat === '1/2') durBeats = 2;
      else if (item.beat === '1/4') durBeats = 1;
      else if (item.beat === '1/8') durBeats = 0.5;
      else if (item.beat === '1/16') durBeats = 0.25;
      else durBeats = 0.5;
    }
    // Only explicit performance capture bypasses the usual sixteenth grid.
    durBeats = preserveTiming ? Math.max(0.125, durBeats) : Math.max(0.25, Math.round(durBeats * 4) / 4);
    let startBeat = Number.isFinite(Number(item.startBeat)) ? Number(item.startBeat) : cursor;
    startBeat = preserveTiming ? Math.round(startBeat * 1000) / 1000 : Math.round(startBeat * 4) / 4;
    startBeat = ((startBeat % totalBeats) + totalBeats) % totalBeats;

    out.push(makeNoteEvent(midi, startBeat, durBeats, bpm, Number(item.velocity) || 0.88));
    cursor = (startBeat + durBeats) % totalBeats;
  }
  return out;
}
