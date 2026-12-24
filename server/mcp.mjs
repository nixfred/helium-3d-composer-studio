// Streamable HTTP MCP Server for Helium · 3D Composer Studio
// Implements MCP JSON-RPC 2.0 over HTTP POST /mcp (spec 2025-03-26)

import { listStarterPresets } from './presets.mjs';

const PROTOCOL_VERSION = '2025-03-26';

export const DAW_TOOLS = [
  {
    name: 'session_get_state',
    description:
      'Inspect the current live DAW session (key, BPM, bar window, style, chord progression, active tracks, instruments, and visuals).',
    inputSchema: {
      type: 'object',
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: 'compose_generate_harmony',
    description:
      'Generate or update the chord/harmony track in the live looping session using the current chord progression and style.',
    inputSchema: {
      type: 'object',
      properties: {
        instrument: {
          type: 'string',
          enum: ['disco_piano', 'grand_piano', 'nylon_guitar', 'studio_strings', 'organ', 'electric_piano', 'fm_rhodes', 'disco_strings', 'juno_pad', 'warm_pad'],
          description: 'Synth patch for the chords (default: disco_piano).',
        },
        track: {
          type: 'string',
          description: 'Track name (default: harmony).',
        },
        style: {
          type: 'string',
          enum: ['disco', 'house', 'funk', 'synthwave', 'ambient', 'techno', 'lofi', 'hip-hop'],
          description: 'Optional style override.',
        },
        voicing: {
          type: 'string',
          enum: ['close', 'drop2', 'open', 'disco_strings'],
          description:
            'Chord voicing style: close (smooth mid-range keyboard voice leading), drop2 (jazzy spread), open (wider voicing), or disco_strings (high disco strings on top).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'compose_set_style',
    description:
      'Set the groove/genre style of the live track (updates chord rhythm, bassline groove, drum beat, and 3D visual palette without stopping playback).',
    inputSchema: {
      type: 'object',
      properties: {
        style: {
          type: 'string',
          enum: ['disco', 'house', 'funk', 'synthwave', 'ambient', 'techno', 'lofi', 'hip-hop'],
          description: 'Target musical style.',
        },
        includeDrums: {
          type: 'boolean',
          description: 'Whether to ensure a matching drum groove is playing (default: true).',
        },
        voicing: {
          type: 'string',
          enum: ['close', 'drop2', 'open', 'disco_strings'],
          description: 'Optional chord voicing style (close, drop2, open, disco_strings).',
        },
        swing: {
          type: 'number',
          description: 'Optional 16th/8th swing amount from 0.0 (straight) to 0.75 (heavy shuffle).',
        },
        humanize: {
          type: 'number',
          description: 'Optional micro-timing & velocity humanization amount from 0.0 (tight) to 1.0 (loose).',
        },
        drumFill: {
          type: 'boolean',
          description: 'Enable automatic 4th/8th-bar turnaround drum fills (default: style template).',
        },
      },
      required: ['style'],
      additionalProperties: false,
    },
  },
  {
    name: 'compose_set_progression',
    description:
      'Set the chord progression with bar lengths (supports rich jazz/disco extensions like Dm11, Fmaj9, G13, E7#9, Gsus4, and slash chords like F/G) with smooth voice leading across all harmonic/bass/arp tracks.',
    inputSchema: {
      type: 'object',
      properties: {
        chords: {
          type: 'array',
          description: 'Ordered chord sequence.',
          items: {
            type: 'object',
            properties: {
              chord: {
                type: 'string',
                description: 'Chord symbol like Dm7, Dm11, Fmaj9, G13, E7#9, F/G, Gsus4.',
              },
              bars: { type: 'number', description: 'Duration in bars (default: 1).' },
            },
            required: ['chord'],
          },
        },
        key: {
          type: 'string',
          description: 'Optional session key label (e.g. "D minor", "C major").',
        },
        voicing: {
          type: 'string',
          enum: ['close', 'drop2', 'open', 'disco_strings'],
          description: 'Optional chord voicing style (close, drop2, open, disco_strings).',
        },
      },
      required: ['chords'],
      additionalProperties: false,
    },
  },
  {
    name: 'compose_generate_bassline',
    description:
      'Generate or update a bassline locked to the current chord progression and groove style.',
    inputSchema: {
      type: 'object',
      properties: {
        instrument: {
          type: 'string',
          enum: ['disco_bass', 'upright_bass', 'synth_bass', 'acid_bass', 'slap_bass'],
          description: 'Use upright_bass for recorded acoustic bass. Default is disco_bass.',
        },
        track: { type: 'string', description: 'Track name (default: bass).' },
        style: {
          type: 'string',
          enum: ['disco', 'house', 'funk', 'synthwave', 'ambient', 'techno', 'lofi', 'hip-hop'],
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'compose_generate_arp',
    description:
      'Add a sparkling upper-register arpeggiator track locked to the current chords ("sparkling on top of everything").',
    inputSchema: {
      type: 'object',
      properties: {
        instrument: {
          type: 'string',
          enum: ['sparkle_arp', 'lead_synth', 'electric_piano'],
          description: 'Arpeggiator synth patch (default: sparkle_arp).',
        },
        track: { type: 'string', description: 'Track name (default: arp).' },
        octave: { type: 'number', description: 'Octave shift above chords (default: 1).' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'compose_generate_drums',
    description:
      'Generate or update the drum groove track (kick, snare, clap, closed/open hi-hats).',
    inputSchema: {
      type: 'object',
      properties: {
        style: {
          type: 'string',
          enum: ['disco', 'house', 'funk', 'synthwave', 'ambient', 'techno', 'lofi', 'hip-hop'],
        },
        track: { type: 'string', description: 'Track name (default: drums).' },
        drumKit: {
          type: 'string',
          enum: ['acoustic_disco', '707', '909', 'procedural'],
          description: 'Drum kit flavor (707, 909, acoustic_disco, procedural).',
        },
        drumFill: {
          type: 'boolean',
          description: 'Enable turnaround drum fill at the end of every 4th bar.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'compose_clean_mix',
    description: 'Balance all current tracks by role in one undo step. Adjust levels, EQ, pan, width, sends and kick ducking without changing notes or instruments.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  },
  {
    name: 'compose_set_patch',
    description:
      'Change the instrument patch, volume, mute/solo state, drum kit, or synth/FX settings (filterCutoff, resonance, reverb, delay, chorus, drive, sidechain, eqLow, eqMid, eqHigh, attack, release) of any track including vocals.',
    inputSchema: {
      type: 'object',
      properties: {
        track: {
          type: 'string',
          description: 'Track name or role (e.g. harmony, bass, arp, topLine, drums, vocals).',
        },
        instrument: {
          type: 'string',
          enum: [
            'disco_piano',
            'grand_piano',
            'nylon_guitar',
            'studio_strings',
            'organ',
            'electric_piano',
            'fm_rhodes',
            'disco_strings',
            'juno_pad',
            'warm_pad',
            'disco_bass',
            'upright_bass',
            'synth_bass',
            'acid_bass',
            'slap_bass',
            'sparkle_arp',
            'lead_synth',
            'disco_drums',
            'vocal_audio',
          ],
        },
        gain: { type: 'number', description: 'Track volume from 0.0 to 1.2.' },
        muted: { type: 'boolean', description: 'Mute or unmute the track.' },
        solo: { type: 'boolean', description: 'Solo or unsolo the track.' },
        pan: { type: 'number', description: 'Stereo pan from -1.0 (left) to 1.0 (right).' },
        voicing: {
          type: 'string',
          enum: ['close', 'drop2', 'open', 'disco_strings'],
          description: 'Chord voicing style when updating harmony (close, drop2, open, disco_strings).',
        },
        drumKit: {
          type: 'string',
          enum: ['acoustic_disco', '707', '909', 'procedural'],
          description: 'Switch drum kit when targeting drums.',
        },
        fx: {
          type: 'object',
          properties: {
            filterCutoff: { type: 'number' },
            resonance: { type: 'number' },
            reverb: { type: 'number' },
            delay: { type: 'number' },
            chorus: { type: 'number' },
            drive: { type: 'number' },
            vocalMode: { type: 'string', enum: ['dry', 'tune', 'harmony', 'vocoder'], description: 'Recorded vocals only. Tune and harmony follow the session key.' },
            sidechain: { type: 'number', description: 'Kick-triggered sidechain ducking depth (0.0 to 1.0).' },
            eqLow: { type: 'number', description: 'Low shelf EQ in dB (-12 to +12).' },
            eqMid: { type: 'number', description: 'Mid peaking EQ in dB (-12 to +12).' },
            eqHigh: { type: 'number', description: 'High shelf EQ in dB (-12 to +12).' },
            drumKit: { type: 'string', enum: ['acoustic_disco', '707', '909', 'procedural'] },
            attack: { type: 'number' },
            release: { type: 'number' },
          },
        },
      },
      required: ['track'],
      additionalProperties: false,
    },
  },
  {
    name: 'transcribe_vocal_melody',
    description:
      'Transcribe a hummed/sung melody or explicit lead melody onto a track (default: topLine with grand_piano), quantized to the session beat grid.',
    inputSchema: {
      type: 'object',
      properties: {
        track: { type: 'string', description: 'Target track name (default: topLine).' },
        instrument: {
          type: 'string',
          enum: ['grand_piano', 'nylon_guitar', 'studio_strings', 'fm_rhodes', 'lead_synth', 'sparkle_arp', 'organ', 'electric_piano'],
          description: 'Lead patch (default: grand_piano).',
        },
        snapToKey: { type: 'boolean', description: 'Snap notes to current key (default: true).' },
        notes: {
          type: 'array',
          description: 'Sequence of melody notes.',
          items: {
            type: 'object',
            properties: {
              note: { type: 'string', description: 'Note name like A5, G5, F5, E5, D4.' },
              hz: { type: 'number', description: 'Pitch frequency in Hz.' },
              midi: { type: 'number', description: 'MIDI note number.' },
              startBeat: { type: 'number', description: 'Start position in beats.' },
              durationBeats: { type: 'number', description: 'Duration in beats.' },
              durationMs: { type: 'number', description: 'Duration in milliseconds.' },
              beat: { type: 'string', description: 'Beat division label like 1/2, 1/4, 1/8, 1/16.' },
            },
          },
        },
      },
      required: ['notes'],
      additionalProperties: false,
    },
  },
  {
    name: 'session_control',
    description:
      'Control global session settings: BPM, key, bar length, play/pause, clearing a track, or changing the 3D visualizer palette/effects.',
    inputSchema: {
      type: 'object',
      properties: {
        bpm: { type: 'number', description: 'Tempo in BPM (50-200).' },
        key: { type: 'string', description: 'Key name like "D minor", "F major", "A minor".' },
        bars: { type: 'number', description: 'Loop length in bars (1-16).' },
        swing: { type: 'number', description: 'Global swing feel (0.0 to 0.75).' },
        humanize: { type: 'number', description: 'Global micro-timing & velocity humanization (0.0 to 1.0).' },
        drumFill: { type: 'boolean', description: 'Enable/disable turnaround drum fills at end of 4th/8th bars.' },
        playing: { type: 'boolean', description: 'Start or pause playback.' },
        clearTrack: { type: 'string', description: 'Name of a single track to remove.' },
        clearAll: { type: 'boolean', description: 'Clear all tracks and start fresh.' },
        visuals: {
          type: 'object',
          properties: {
            palette: {
              type: 'string',
              enum: [
                'magenta_cyan',
                'disco_gold',
                'purple_blue',
                'neon_emerald',
                'sunset_vapor',
                'solar_flare',
                'arctic_ice',
                'mono_chrome',
              ],
            },
            cameraZoom: {
              type: 'number',
              description: 'Camera zoom factor: 0.5 (close-up), 1.0 (default), up to 2.5 (zoomed out panoramic view).',
            },
            tunnelSpeed: {
              type: 'number',
              description: 'Tunnel animation speed multiplier from 0.0 (paused) to 3.0 (hyperdrive).',
            },
            ringShape: {
              type: 'string',
              enum: ['torus', 'hexagon', 'triangle', 'square', 'octagon'],
              description: '3D shape of the tunnel rings.',
            },
            noteShape: {
              type: 'string',
              enum: ['box', 'sphere', 'octahedron', 'pyramid', 'torus'],
              description: '3D shape of the MIDI note blocks flying along the highway.',
            },
            coreShape: {
              type: 'string',
              enum: ['sphere', 'icosahedron', 'torus_knot', 'octahedron'],
              description: '3D shape of the pulsing core centerpiece.',
            },
            wireframe: { type: 'boolean', description: 'Toggle Tron-style wireframe rendering.' },
            colorCycle: { type: 'boolean', description: 'Smoothly cycle neon colors over time.' },
            customPrimaryColor: { type: 'string', description: 'Custom hex primary color like #ff00aa (or "" to reset).' },
            customSecondaryColor: { type: 'string', description: 'Custom hex secondary color like #00ffcc (or "" to reset).' },
            showGoldDiscs: { type: 'boolean' },
            showBlockClusters: { type: 'boolean' },
            showSlabs: { type: 'boolean' },
            showWaveform: { type: 'boolean' },
            showStarfield: { type: 'boolean' },
            coreGlow: { type: 'number', description: 'Core glow scale from 0.1 to 1.5.' },
          },
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_undo',
    description:
      'Undo one or more recent musical mutations (track generation, chord progression, style, patch, or tempo changes) without stopping playback.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'number',
          description: 'Number of undo steps to go back (default: 1).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_redo',
    description:
      'Redo one or more previously undone musical mutations without stopping playback.',
    inputSchema: {
      type: 'object',
      properties: {
        steps: {
          type: 'number',
          description: 'Number of redo steps to re-apply (default: 1).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_save_take',
    description:
      'Save a named bookmark snapshot of the current musical session (e.g. "Take 1", "Organ Version") so you can jump back to it anytime.',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Take name (e.g. "Take 1", "Organ Version"). Auto-numbered if omitted.',
        },
        description: {
          type: 'string',
          description: 'Optional short note about this take.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_restore_take',
    description:
      'Restore a previously saved named take snapshot without stopping playback (supports partial/fuzzy names like "organ version").',
    inputSchema: {
      type: 'object',
      properties: {
        name: {
          type: 'string',
          description: 'Name (or partial phrase) of the saved take to restore.',
        },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'compose_create_section',
    description:
      'Create or update a named song section (Intro, Verse, Breakdown, Chorus, Outro) with custom bar length, muted/active tracks, progression override, energy, and palette.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Section name like Intro, Verse, Breakdown, Chorus, Outro.' },
        bars: { type: 'number', description: 'Section length in bars (1-16).' },
        copyFrom: { type: 'string', description: 'Optional existing section name to duplicate and mutate.' },
        mutedTracks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Track names or roles muted in this section (e.g. ["drums", "bass"] for a breakdown).',
        },
        activeTracks: {
          type: 'array',
          items: { type: 'string' },
          description: 'Optional allowlist of tracks active in this section.',
        },
        progression: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              chord: { type: 'string' },
              bars: { type: 'number' },
            },
            required: ['chord'],
          },
          description: 'Optional chord progression override for this section.',
        },
        style: {
          type: 'string',
          enum: ['disco', 'house', 'funk', 'synthwave', 'ambient', 'techno', 'lofi', 'hip-hop'],
        },
        voicing: { type: 'string', enum: ['close', 'drop2', 'open', 'disco_strings'] },
        visualPalette: {
          type: 'string',
          enum: ['magenta_cyan', 'disco_gold', 'purple_blue', 'neon_emerald'],
        },
        energy: { type: 'number', description: 'Visual/arrangement energy 0.2 to 1.0.' },
        drumFill: { type: 'boolean', description: 'Include turnaround fill at the end of this section.' },
        switchTo: { type: 'boolean', description: 'Switch to this section immediately (default: true).' },
      },
      required: ['name'],
      additionalProperties: false,
    },
  },
  {
    name: 'compose_set_arrangement',
    description:
      'Set the ordered multi-section song arrangement sequence (e.g. ["Intro", "Verse", "Breakdown", "Chorus", "Outro"]) and switch between loop or full arrangement playback.',
    inputSchema: {
      type: 'object',
      properties: {
        sequence: {
          type: 'array',
          items: { type: 'string' },
          description: 'Ordered section names to play through automatically.',
        },
        fromLoop: {
          type: 'boolean',
          description: 'Arrange the current loop with five mix variations, preserving all notes and faders.',
        },
        playMode: {
          type: 'string',
          enum: ['loop', 'arrangement'],
          description: 'Play full arrangement sequence or loop active section.',
        },
      },
      anyOf: [{ required: ['sequence'] }, { required: ['fromLoop'], properties: { fromLoop: { const: true } } }],
      additionalProperties: false,
    },
  },
  {
    name: 'compose_switch_section',
    description:
      'Jump to a named section (e.g. "Chorus", "Breakdown") or toggle between loop and arrangement playback.',
    inputSchema: {
      type: 'object',
      properties: {
        name: { type: 'string', description: 'Section name to activate.' },
        arrangementIndex: { type: 'integer', minimum: 0, description: 'Zero-based position for repeated section names.' },
        playMode: { type: 'string', enum: ['loop', 'arrangement'] },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_export',
    description:
      'Export the live track as a Standard MIDI File (.mid), stereo WAV mixdown, individual WAV stems (.zip), or all formats.',
    inputSchema: {
      type: 'object',
      properties: {
        format: {
          type: 'string',
          enum: ['midi', 'wav', 'stems', 'all'],
          description: 'Export format (default: all).',
        },
        loops: {
          type: 'number',
          description: 'Number of loop repeats to render (1-8, default: 1).',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'session_load_preset',
    description:
      `Load one of the curated Starter Jam Presets (${listStarterPresets().map(p => p.id).join(', ')}).`,
    inputSchema: {
      type: 'object',
      properties: {
        preset: {
          type: 'string',
          description: 'Preset ID or name (e.g. "french-house", "funk-pocket", "lofi-chill").',
        },
      },
      required: ['preset'],
      additionalProperties: false,
    },
  },
];

export function executeDawTool(session, name, args = {}) {
  switch (name) {
    case 'session_get_state':
      return {
        session: session.state.session,
        bpm: session.state.bpm,
        window: session.state.window,
        style: session.state.style,
        voicing: session.state.voicing,
        swing: session.state.swing,
        humanize: session.state.humanize,
        drumFill: session.state.drumFill,
        playMode: session.state.playMode,
        activeSection: session.state.activeSection,
        arrangementIndex: session.state.arrangementIndex,
        arrangement: session.state.arrangement,
        sections: Object.keys(session.state.sections || {}),
        playing: session.state.playing,
        progression: session.state.progression,
        visuals: session.state.visuals,
        history: session.getHistorySummary(),
        tracks: Object.fromEntries(
          Object.entries(session.state.tracks).map(([k, t]) => [
            k,
            {
              role: t.role,
              inst: t.inst,
              muted: t.muted,
              solo: Boolean(t.solo),
              gain: t.gain,
              pan: t.pan,
              noteCount: t.notes.length,
              fx: t.fx,
            },
          ]),
        ),
      };
    case 'compose_generate_harmony':
      return session.generateHarmony(args);
    case 'compose_set_style':
      return session.setStyle(args);
    case 'compose_set_progression':
      return session.setProgression(args);
    case 'compose_generate_bassline':
      return session.generateBassline(args);
    case 'compose_generate_arp':
      return session.generateArp(args);
    case 'compose_generate_drums':
      return session.generateDrums(args);
    case 'compose_set_patch':
      return session.setPatch(args);
    case 'transcribe_vocal_melody':
      return session.transcribeVocalMelody(args);
    case 'session_control':
      return session.sessionControl(args);
    case 'session_undo':
      return session.undo(args);
    case 'session_redo':
      return session.redo(args);
    case 'session_save_take':
      return session.saveTake(args);
    case 'session_restore_take':
      return session.restoreTake(args);
    case 'compose_create_section':
      return session.createSection(args);
    case 'compose_set_arrangement':
      return session.setArrangement(args);
    case 'compose_switch_section':
      return session.switchSection(args);
    case 'compose_clean_mix':
      return session.cleanMix();
    case 'compose_edit_notes':
      return session.editTrackNotes(args);
    case 'vocals_register_take':
      return session.registerVocalTake(args);
    case 'session_export':
      return session.requestExport(args);
    case 'session_load_preset':
      return session.loadPreset(args.preset || args.id || args.name);
    default:
      throw new Error(`Unknown DAW tool: ${name}`);
  }
}

function jsonRpcResponse(id, result) {
  return { jsonrpc: '2.0', id, result };
}

function jsonRpcError(id, code, message) {
  return { jsonrpc: '2.0', id: id ?? null, error: { code, message } };
}

export async function handleMcpRequest(req, res, session) {
  if (req.method === 'GET') {
    // Streamable HTTP optional GET SSE check — return 405 if client only probes
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Use POST for JSON-RPC Streamable HTTP requests.' }));
    return;
  }

  if (req.method === 'DELETE') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405);
    res.end();
    return;
  }

  let body = '';
  for await (const chunk of req) {
    body += chunk.toString();
  }

  let payload;
  try {
    payload = JSON.parse(body);
  } catch {
    res.writeHead(400, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(jsonRpcError(null, -32700, 'Parse error')));
    return;
  }

  const messages = Array.isArray(payload) ? payload : [payload];
  const responses = [];

  for (const msg of messages) {
    const { id, method, params } = msg || {};

    // Notifications (no id) return 202 Accepted with no body
    if (id === undefined || id === null) {
      continue;
    }

    if (method === 'initialize') {
      responses.push(
        jsonRpcResponse(id, {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: {
            tools: { listChanged: false },
          },
          serverInfo: {
            name: 'helium-daw',
            version: '1.0.0',
          },
        }),
      );
    } else if (method === 'ping') {
      responses.push(jsonRpcResponse(id, {}));
    } else if (method === 'tools/list') {
      responses.push(jsonRpcResponse(id, { tools: DAW_TOOLS }));
    } else if (method === 'tools/call') {
      const toolName = params?.name;
      const toolArgs = params?.arguments || {};
      try {
        const result = executeDawTool(session, toolName, toolArgs);
        responses.push(
          jsonRpcResponse(id, {
            content: [{ type: 'text', text: JSON.stringify(result) }],
            isError: result?.ok === false,
          }),
        );
      } catch (err) {
        responses.push(
          jsonRpcResponse(id, {
            content: [{ type: 'text', text: `Error: ${err.message}` }],
            isError: true,
          }),
        );
      }
    } else if (method === 'resources/list') {
      responses.push(jsonRpcResponse(id, { resources: [] }));
    } else if (method === 'prompts/list') {
      responses.push(jsonRpcResponse(id, { prompts: [] }));
    } else {
      responses.push(jsonRpcError(id, -32601, `Method not found: ${method}`));
    }
  }

  if (responses.length === 0) {
    res.writeHead(202);
    res.end();
    return;
  }

  const responseBody = Array.isArray(payload) ? responses : responses[0];
  res.writeHead(200, {
    'Content-Type': 'application/json',
    'Mcp-Session-Id': 'helium-daw-local',
  });
  res.end(JSON.stringify(responseBody));
}
