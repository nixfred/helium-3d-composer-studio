// Curated Starter Jam Presets for Helium · 3D Composer Studio (#14)

export const STARTER_PRESETS = [
  {
    id: 'afterhours-techno',
    name: 'Afterhours Techno',
    description: 'Driving 909 kick, resonant acid bass, pulsing Juno chords and a bright synth sequence',
    key: 'E minor',
    bpm: 128,
    bars: 8,
    style: 'techno',
    voicing: 'close',
    swing: 0.07,
    humanize: 0.14,
    drumFill: true,
    progression: [
      { chord: 'Em', bars: 2 },
      { chord: 'Cmaj7', bars: 1 },
      { chord: 'D', bars: 1 },
      { chord: 'Em7', bars: 2 },
      { chord: 'Am7', bars: 1 },
      { chord: 'B7', bars: 1 },
    ],
    visuals: {
      palette: 'neon_emerald', showGoldDiscs: false, showBlockClusters: true,
      tunnelSpeed: 1.25, coreGlow: 0.9,
    },
    tracks: {
      drums: {
        role: 'drums', inst: 'disco_drums', gain: 0.88,
        fx: { drumKit: '909', filterCutoff: 12200, drive: 0.14, reverb: 0.08, delay: 0, chorus: 0 },
      },
      bass: {
        role: 'bass', inst: 'acid_bass', gain: 0.65,
        fx: { filterCutoff: 1350, resonance: 3.8, drive: 0.26, sidechain: 0.62, reverb: 0.04, delay: 0.06 },
      },
      harmony: {
        role: 'harmony', inst: 'juno_pad', gain: 0.45, pan: -0.13,
        fx: { filterCutoff: 2400, attack: 0.035, release: 0.25, reverb: 0.32, chorus: 0.44, sidechain: 0.58, eqLow: -4 },
      },
      sequence: {
        role: 'arp', inst: 'sparkle_arp', gain: 0.29, pan: 0.13,
        fx: { filterCutoff: 4300, reverb: 0.2, delay: 0.24, sidechain: 0.29, octave: 1 },
      },
    },
  },
  {
    id: 'electric-hip-hop',
    name: 'Electric Hip Hop',
    description: 'Swung 909 drums, sub bass, electric keys and a syncopated synth hook',
    key: 'F minor',
    bpm: 94,
    bars: 4,
    style: 'hip-hop',
    voicing: 'close',
    swing: 0.28,
    humanize: 0.32,
    drumFill: true,
    progression: [
      { chord: 'Fm9', bars: 1 },
      { chord: 'Dbmaj7', bars: 1 },
      { chord: 'Abmaj7', bars: 1 },
      { chord: 'C7', bars: 1 },
    ],
    visuals: {
      palette: 'purple_blue', showGoldDiscs: false, showBlockClusters: true,
      tunnelSpeed: 0.88, coreGlow: 0.82,
    },
    tracks: {
      drums: {
        role: 'drums', inst: 'disco_drums', gain: 0.85,
        fx: { drumKit: '909', filterCutoff: 10500, reverb: 0.09, delay: 0, drive: 0.12 },
      },
      bass: {
        role: 'bass', inst: 'synth_bass', gain: 0.76,
        fx: { filterCutoff: 980, drive: 0.21, eqLow: 1.5, sidechain: 0.38, reverb: 0.04, delay: 0 },
      },
      harmony: {
        role: 'harmony', inst: 'fm_rhodes', gain: 0.55, pan: -0.12,
        fx: { filterCutoff: 4100, chorus: 0.32, reverb: 0.24, delay: 0.12, eqLow: -3 },
      },
      hook: {
        role: 'arp', inst: 'sparkle_arp', gain: 0.37, pan: 0.16,
        fx: { filterCutoff: 5400, reverb: 0.26, delay: 0.32, octave: 1 },
      },
    },
  },
  {
    id: 'disco-d-minor',
    name: '70s Disco in D minor',
    description: 'Four-on-the-floor disco groove, Dm7 → Fmaj7 → G, octave bass & sparkling arp',
    key: 'D minor',
    bpm: 122,
    bars: 4,
    style: 'disco',
    voicing: 'disco_strings',
    swing: 0.16,
    humanize: 0.35,
    drumFill: true,
    progression: [
      { chord: 'Dm7', bars: 2 },
      { chord: 'Fmaj7', bars: 1 },
      { chord: 'G', bars: 1 },
    ],
    visuals: {
      palette: 'disco_gold',
      showGoldDiscs: true,
      showBlockClusters: true,
      tunnelSpeed: 1.1,
      coreGlow: 0.85,
    },
    tracks: {
      harmony: {
        role: 'harmony',
        inst: 'disco_piano',
        gain: 0.72,
        fx: { filterCutoff: 4800, reverb: 0.34, delay: 0.22, sidechain: 0.35, eqHigh: 2 },
      },
      bass: {
        role: 'bass',
        inst: 'disco_bass',
        gain: 0.86,
        fx: { filterCutoff: 1500, resonance: 4.2, drive: 0.2, sidechain: 0.3, eqLow: 3 },
      },
      drums: {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.86,
        fx: { reverb: 0.14, drive: 0.14, drumKit: 'acoustic_disco' },
      },
      arp: {
        role: 'arp',
        inst: 'sparkle_arp',
        gain: 0.56,
        pan: 0.22,
        fx: { filterCutoff: 7800, reverb: 0.52, delay: 0.45, chorus: 0.4, sidechain: 0.35, octave: 1 },
      },
    },
  },
  {
    id: 'french-house',
    name: 'French House',
    description: 'Heavy kick-pumped sidechain chords, 909 kit & silky Am9 → Fmaj9 → Dm9 → E7#9',
    key: 'A minor',
    bpm: 124,
    bars: 4,
    style: 'house',
    voicing: 'drop2',
    swing: 0.22,
    humanize: 0.24,
    drumFill: true,
    progression: [
      { chord: 'Am9', bars: 1 },
      { chord: 'Fmaj9', bars: 1 },
      { chord: 'Dm9', bars: 1 },
      { chord: 'E7#9', bars: 1 },
    ],
    visuals: {
      palette: 'magenta_cyan',
      showGoldDiscs: false,
      showBlockClusters: true,
      tunnelSpeed: 1.25,
      coreGlow: 0.9,
    },
    tracks: {
      harmony: {
        role: 'harmony',
        inst: 'disco_strings',
        gain: 0.76,
        fx: { filterCutoff: 2800, resonance: 3.4, reverb: 0.38, delay: 0.28, chorus: 0.48, sidechain: 0.78 },
      },
      bass: {
        role: 'bass',
        inst: 'synth_bass',
        gain: 0.88,
        fx: { filterCutoff: 1250, resonance: 5.0, drive: 0.28, sidechain: 0.65, eqLow: 3.5 },
      },
      drums: {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.9,
        fx: { reverb: 0.16, drive: 0.18, drumKit: '909' },
      },
    },
  },
  {
    id: 'midnight-synthwave',
    name: 'Midnight Synthwave',
    description: 'Juno chorus pad, driving 8th-note analog bass & soaring retro arpeggiator',
    key: 'C minor',
    bpm: 108,
    bars: 4,
    style: 'synthwave',
    voicing: 'open',
    swing: 0.06,
    humanize: 0.22,
    drumFill: true,
    progression: [
      { chord: 'Cm9', bars: 1 },
      { chord: 'Abmaj7', bars: 1 },
      { chord: 'Fm9', bars: 1 },
      { chord: 'G7sus4', bars: 1 },
    ],
    visuals: {
      palette: 'purple_blue',
      showGoldDiscs: false,
      showBlockClusters: true,
      tunnelSpeed: 0.9,
      coreGlow: 0.82,
    },
    tracks: {
      harmony: {
        role: 'harmony',
        inst: 'juno_pad',
        gain: 0.72,
        fx: { filterCutoff: 2600, reverb: 0.56, delay: 0.34, chorus: 0.65, sidechain: 0.45 },
      },
      bass: {
        role: 'bass',
        inst: 'synth_bass',
        gain: 0.84,
        fx: { filterCutoff: 1300, resonance: 3.8, drive: 0.22, sidechain: 0.35, eqLow: 2.5 },
      },
      drums: {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.84,
        fx: { reverb: 0.32, drive: 0.12, drumKit: '707' },
      },
      arp: {
        role: 'arp',
        inst: 'sparkle_arp',
        gain: 0.58,
        pan: -0.2,
        fx: { filterCutoff: 6400, reverb: 0.48, delay: 0.48, chorus: 0.35, octave: 1 },
      },
    },
  },
  {
    id: 'funk-pocket',
    name: 'Funk Pocket',
    description: 'Slap bass, laid-back ghost-snare pocket with 34% swing & jazzy Em9 → A13 stabs',
    key: 'E minor',
    bpm: 106,
    bars: 4,
    style: 'funk',
    voicing: 'drop2',
    swing: 0.34,
    humanize: 0.52,
    drumFill: true,
    progression: [
      { chord: 'Em9', bars: 1 },
      { chord: 'A13', bars: 1 },
      { chord: 'Cmaj9', bars: 1 },
      { chord: 'B7#9', bars: 1 },
    ],
    visuals: {
      palette: 'disco_gold',
      showGoldDiscs: true,
      showBlockClusters: true,
      tunnelSpeed: 0.95,
      coreGlow: 0.78,
    },
    tracks: {
      harmony: {
        role: 'harmony',
        inst: 'fm_rhodes',
        gain: 0.76,
        fx: { filterCutoff: 5200, reverb: 0.24, delay: 0.16, chorus: 0.42, drive: 0.14 },
      },
      bass: {
        role: 'bass',
        inst: 'slap_bass',
        gain: 0.9,
        fx: { filterCutoff: 2400, resonance: 3.2, drive: 0.24, eqLow: 2.5, eqHigh: 2.0 },
      },
      drums: {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.86,
        fx: { reverb: 0.12, drive: 0.15, drumKit: 'acoustic_disco' },
      },
    },
  },
  {
    id: 'lofi-chill',
    name: 'Lo-Fi Chill',
    description: 'Dusty FM Rhodes drop-2 jazz chords, 44% swing & warm late-night Rhodes vibe',
    key: 'C major',
    bpm: 84,
    bars: 4,
    style: 'lofi',
    voicing: 'drop2',
    swing: 0.44,
    humanize: 0.68,
    drumFill: true,
    progression: [
      { chord: 'Fmaj9', bars: 1 },
      { chord: 'Em7', bars: 1 },
      { chord: 'Dm9', bars: 1 },
      { chord: 'Cmaj9', bars: 1 },
    ],
    visuals: {
      palette: 'purple_blue',
      showGoldDiscs: false,
      showBlockClusters: false,
      tunnelSpeed: 0.62,
      coreGlow: 0.65,
    },
    tracks: {
      harmony: {
        role: 'harmony',
        inst: 'fm_rhodes',
        gain: 0.78,
        fx: { filterCutoff: 2400, reverb: 0.46, delay: 0.3, chorus: 0.5, drive: 0.18, eqHigh: -2.5 },
      },
      bass: {
        role: 'bass',
        inst: 'synth_bass',
        gain: 0.76,
        fx: { filterCutoff: 780, resonance: 1.5, reverb: 0.08, drive: 0.12, eqLow: 2.0 },
      },
      drums: {
        role: 'drums',
        inst: 'disco_drums',
        gain: 0.74,
        fx: { filterCutoff: 3200, reverb: 0.22, drive: 0.2, drumKit: '707', eqHigh: -3.0 },
      },
    },
  },
];

export function listStarterPresets() {
  return STARTER_PRESETS.map(({ id, name, description, key, bpm, style, voicing }) => ({
    id,
    name,
    description,
    key,
    bpm,
    style,
    voicing,
  }));
}

export function findStarterPreset(idOrName) {
  const q = String(idOrName || '').trim().toLowerCase();
  if (!q) return null;
  return (
    STARTER_PRESETS.find((p) => p.id === q || p.name.toLowerCase() === q) ||
    STARTER_PRESETS.find((p) => p.id.includes(q) || p.name.toLowerCase().includes(q)) ||
    null
  );
}
