// Pure-JS Standard MIDI File (SMF Format 1) exporter for Helium · 3D Composer Studio (#11)
// Preserves track names, MIDI channels (ch 10 for drums), BPM tempo map, time signature,
// and exact quantized/humanized note timings & velocities for clean import into Ableton/Logic/Reaper/FL.

const PPQN = 480;

function writeUint32BE(val) {
  return [(val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff];
}

function writeUint16BE(val) {
  return [(val >>> 8) & 0xff, val & 0xff];
}

function writeVarLen(value) {
  let v = Math.max(0, Math.round(value));
  const bytes = [v & 0x7f];
  v >>>= 7;
  while (v > 0) {
    bytes.unshift((v & 0x7f) | 0x80);
    v >>>= 7;
  }
  return bytes;
}

function asciiBytes(str) {
  return Array.from(Buffer.from(String(str || ''), 'utf8'));
}

function buildTrackChunk(events) {
  // Sort by tick, then note-off before note-on at identical tick to avoid stuck notes
  const sorted = [...events].sort((a, b) => {
    if (a.tick !== b.tick) return a.tick - b.tick;
    return (a.order ?? 0) - (b.order ?? 0);
  });

  const data = [];
  let prevTick = 0;
  for (const ev of sorted) {
    const tick = Math.max(prevTick, Math.round(ev.tick));
    const delta = tick - prevTick;
    prevTick = tick;
    data.push(...writeVarLen(delta), ...ev.bytes);
  }
  // End of Track meta event (FF 2F 00)
  data.push(0x00, 0xff, 0x2f, 0x00);

  return Buffer.from([
    ...asciiBytes('MTrk'),
    ...writeUint32BE(data.length),
    ...data,
  ]);
}

function mapInstrumentToGmProgram(inst, role) {
  if (role === 'drums' || inst === 'disco_drums') return 0;
  switch (inst) {
    case 'organ':
      return 16; // Drawbar Organ
    case 'electric_piano':
    case 'fm_rhodes':
      return 4; // Electric Piano 1
    case 'nylon_guitar':
      return 24; // Nylon-string acoustic guitar
    case 'studio_strings':
    case 'disco_strings':
      return 48; // String Ensemble 1
    case 'warm_pad':
    case 'juno_pad':
      return 89; // Pad 2 (warm)
    case 'upright_bass':
      return 32; // Acoustic Bass
    case 'disco_bass':
    case 'slap_bass':
      return 36; // Slap Bass 1
    case 'synth_bass':
    case 'acid_bass':
      return 38; // Synth Bass 1
    case 'sparkle_arp':
      return 80; // Lead 1 (square)
    case 'lead_synth':
      return 81; // Lead 2 (sawtooth)
    default:
      return 0; // Acoustic Grand Piano
  }
}

export function exportSessionToMidi(sessionState, { loops = 1, includeMuted = false } = {}) {
  const bpm = Math.max(40, Math.min(240, Number(sessionState?.bpm) || 122));
  const bars = Math.max(1, Number(sessionState?.bars) || 4);
  const loopRepeats = Math.max(1, Math.min(16, Math.round(Number(loops) || 1)));
  const loopBeats = bars * 4;
  const mpqn = Math.round(60_000_000 / bpm);

  const chunks = [];

  // Track 0: Tempo & Time Signature Meta Track
  const title = `Helium Studio - ${sessionState?.session || 'D minor'} (${sessionState?.style || 'disco'})`;
  const titleBytes = asciiBytes(title);
  const metaEvents = [
    { tick: 0, order: 0, bytes: [0xff, 0x03, ...writeVarLen(titleBytes.length), ...titleBytes] },
    // 4/4 time signature: 4 numerator, 2 (2^2=4) denom, 24 clocks/click, 8 32nds/quarter
    { tick: 0, order: 1, bytes: [0xff, 0x58, 0x04, 0x04, 0x02, 0x18, 0x08] },
    // Tempo meta event
    {
      tick: 0,
      order: 2,
      bytes: [0xff, 0x51, 0x03, (mpqn >>> 16) & 0xff, (mpqn >>> 8) & 0xff, mpqn & 0xff],
    },
  ];
  chunks.push(buildTrackChunk(metaEvents));

  // Musical Tracks
  const tracks = Object.values(sessionState?.tracks || {});
  const anySolo = tracks.some((track) => track.solo);
  for (const track of tracks) {
    if (!includeMuted && (track.muted || (anySolo && !track.solo))) continue;
    if (!Array.isArray(track.notes) || track.notes.length === 0) continue;

    const isDrum = track.role === 'drums' || track.inst === 'disco_drums';
    const ch = isDrum ? 9 : Math.max(0, Math.min(15, ((track.midiChannel || 1) - 1)));
    const safeCh = !isDrum && ch === 9 ? 0 : ch;

    const nameBytes = asciiBytes(`${track.name} (${track.inst || track.role || 'synth'})`);
    const events = [
      { tick: 0, order: 0, bytes: [0xff, 0x03, ...writeVarLen(nameBytes.length), ...nameBytes] },
    ];

    if (!isDrum) {
      const program = mapInstrumentToGmProgram(track.inst, track.role);
      events.push({ tick: 0, order: 1, bytes: [0xc0 | safeCh, program & 0x7f] });
    }

    // Track volume (CC7) & pan (CC10)
    const volCc = Math.max(0, Math.min(127, Math.round((track.gain ?? 0.75) * 100)));
    const panCc = Math.max(0, Math.min(127, Math.round(((track.pan ?? 0) + 1) * 63.5)));
    events.push({ tick: 0, order: 2, bytes: [0xb0 | safeCh, 7, volCc] });
    events.push({ tick: 0, order: 3, bytes: [0xb0 | safeCh, 10, panCc] });

    for (let rep = 0; rep < loopRepeats; rep++) {
      const beatOffset = rep * loopBeats;
      for (const note of track.notes) {
        const midi = Math.max(0, Math.min(127, Math.round(note.midi ?? 60)));
        const vel = Math.max(1, Math.min(127, Math.round((note.velocity ?? 0.8) * 127)));
        const startTick = Math.max(0, Math.round((beatOffset + (Number(note.startBeat) || 0)) * PPQN));
        const durTicks = Math.max(24, Math.round((Number(note.durationBeats) || 0.25) * PPQN));
        const endTick = startTick + durTicks;

        events.push({ tick: startTick, order: 10, bytes: [0x90 | safeCh, midi, vel] });
        events.push({ tick: endTick, order: 5, bytes: [0x80 | safeCh, midi, 0] });
      }
    }

    chunks.push(buildTrackChunk(events));
  }

  // MThd Header: format 1, trackCount, PPQN
  const header = Buffer.from([
    ...asciiBytes('MThd'),
    ...writeUint32BE(6),
    ...writeUint16BE(1),
    ...writeUint16BE(chunks.length),
    ...writeUint16BE(PPQN),
  ]);

  return Buffer.concat([header, ...chunks]);
}
