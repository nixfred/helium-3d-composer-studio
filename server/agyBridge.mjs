// Unmodified Antigravity CLI (`agy`) persistent stream-json bridge
// Uses the officially supported `agy --input-format stream-json --output-format stream-json`
// interface with your existing `agy login` session (never touches OAuth tokens).

import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { Director } from './director.mjs';

const OLLAMA_BRIDGE = fileURLToPath(new URL('./ollamaBridge.mjs', import.meta.url));

// agy names workspace MCP servers <plugin>_<server>. Keep this list explicit:
// adding a tool to the server must not automatically grant it permission.
const SESSION_TOOLS = [
  'session_get_state', 'compose_generate_harmony', 'compose_set_style',
  'compose_set_progression', 'compose_generate_bassline', 'compose_generate_arp',
  'compose_generate_drums', 'compose_clean_mix', 'compose_set_patch', 'transcribe_vocal_melody',
  'session_control', 'session_undo', 'session_redo', 'session_save_take',
  'session_restore_take', 'compose_create_section', 'compose_set_arrangement',
  'compose_switch_section', 'session_export', 'session_load_preset',
];

const ALLOWED_MODELS = new Set([
  'gemini-helium-low',
  'gemini-helium-medium',
  'gemini-helium-high',
  'gemini-helium-xhigh',
]);

// Musical keywords that must NEVER be dropped as casual chatter
const MUSICAL_INTENT_RE =
  /\b(chord|chords|bass|bassline|baseline|drum|drums|beat|rhythm|kick|snare|clap|cymbal|tom|hat|hihat|hi-hat|arp|arpeggio|arpeggiator|organ|piano|rhodes|pad|strings|lead|synth|guitar|vocal|vocals|melody|riff|hook|disco|house|funk|synthwave|ambient|techno|lofi|lo-fi|hip-?hop|bpm|tempo|faster|slower|speed|key|scale|octave|minor|major|bar|bars|loop|play|pause|stop|resume|mute|unmute|solo|only|clear|reset|undo|redo|revert|take|version|save|restore|export|midi|wav|stem|stems|swing|groove|humanize|fill|fills|sidechain|pump|pumping|reverb|delay|chorus|filter|cutoff|eq|pan|warmer|brighter|darker|louder|quieter|softer|wider|jazzy|jazzier|voicing|drop|section|intro|verse|breakdown|outro|arrangement|visual|visuals|palette|color|colour|zoom|wireframe|freeze|warp|gold|preset|707|909|slap|juno|dm\d|am\d|fm\d|gm\d|cm\d|maj\d|sus\d)\b/i;

const CHATTER_PHRASES = new Set([
  'nice',
  'very nice',
  'so nice',
  'cool',
  'so cool',
  'very cool',
  'sick',
  'thats sick',
  "that's sick",
  'so sick',
  'whoa',
  'woah',
  'wow',
  'oh wow',
  'yeah',
  'yep',
  'yup',
  'yes',
  'nah',
  'nope',
  'ok',
  'okay',
  'alright',
  'all right',
  'awesome',
  'amazing',
  'fire',
  'dope',
  'sweet',
  'love it',
  'love that',
  'i love it',
  'sounds good',
  'sounds great',
  'oh yeah',
  'hell yeah',
  'lets go',
  "let's go",
  'hold on',
  'one sec',
  'wait',
  'wait a sec',
  'haha',
  'hahaha',
  'lol',
  'hmm',
  'hm',
  'uh',
  'um',
  'oh',
  'ooh',
  'ayy',
  'aye',
  'thank you',
  'thanks',
]);

function tempoTarget(command, current) {
  // Match whole requests only. Let the composer handle compound instructions.
  const words = command.replace(/^please /, '').replace(/,? please$/, '');
  const absolute = /^(?:set |change )?(?:the )?tempo (?:to )?(\d{2,3})(?: bpm)?$/.exec(words);
  if (absolute) {
    const target = Number(absolute[1]);
    return target >= 50 && target <= 200 ? target : null;
  }
  const normalized = words
    .replace(/^(a little bit|a little|a bit|slightly) (faster|slower)$/, '$2 $1')
    .replace(/^(slow|speed) (?:it|the (?:beat|music|song|track|tempo)) (down|up)\b/, '$1 $2')
    .replace(/^(slow down|speed up) the (?:beat|music|song|track|tempo)\b/, '$1');
  const match = /^(slow down|slower|speed up|faster)(?: (a little bit|a little|a bit|slightly|(?:by )?(\d{1,2}) bpm))?$/.exec(normalized);
  if (!match) return null;
  const step = match[3] ? Number(match[3]) : match[2] ? 4 : 8;
  if (step) {
    const delta = match[1].startsWith('slow') ? -step : step;
    return Math.max(50, Math.min(200, current + delta));
  }
  return null;
}

export function isCasualChatter(transcript) {
  const raw = String(transcript || '').trim();
  if (!raw) return true;
  if (MUSICAL_INTENT_RE.test(raw)) return false;

  const cleaned = raw
    .toLowerCase()
    .replace(/[.,!?;:"'’—–-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return true;
  const words = cleaned.split(' ');
  if (words.length > 4) return false;
  if (CHATTER_PHRASES.has(cleaned)) return true;

  // Check apostrophe-preserving form too
  const withApos = raw
    .toLowerCase()
    .replace(/[.,!?;:"—–-]+/g, '')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
  return CHATTER_PHRASES.has(withApos);
}

export class AgyBridge {
  constructor(session, { cwd, model = 'gemini-helium-low', agyBin = 'agy', chatterFilter = true, allowDawTools = false, fastPath = false, ollama = null } = {}) {
    this.session = session;
    this.cwd = cwd;
    this.agyBin = agyBin || 'agy';
    this.model = ALLOWED_MODELS.has(model) ? model : 'gemini-helium-low';
    this.chatterFilter = chatterFilter !== false;
    this.allowDawTools = allowDawTools === true;
    this.fastPath = fastPath === true;
    this.director = null;
    this.ollama = ollama; // { url, model, language } runs on Ollama instead of agy
    this.proc = null;
    this.queue = [];
    this.inFlight = null;
    this.starting = false;
    this.readyPromise = null;
    this.resolveReady = null;
  }

  isStarting() {
    return this.starting;
  }

  _launchArgs() {
    const args = [
      '--model', this.model,
      '--input-format', 'stream-json',
      '--output-format', 'stream-json',
      '--disable-slash-commands',
    ];
    if (this.allowDawTools) {
      // A non-interactive session cannot answer an MCP confirmation prompt.
      const allow = SESSION_TOOLS.map((name) => `mcp(helium-daw_helium-daw/${name})`);
      args.push('--settings', JSON.stringify({ permissions: { allow } }));
    }
    return args;
  }

  _launchSpec() {
    if (!this.ollama) return { bin: this.agyBin, args: this._launchArgs(), env: process.env };
    return {
      bin: process.execPath,
      args: [OLLAMA_BRIDGE, '--model', this.model],
      env: {
        ...process.env,
        HELIUM_OLLAMA_URL: this.ollama.url,
        HELIUM_OLLAMA_MODEL: this.ollama.model,
        HELIUM_LANGUAGE: this.ollama.language || 'en',
      },
    };
  }

  start() {
    if (this.proc) return;
    if (this.fastPath && !this.ollama && !this.director) {
      this.director = new Director(this.session, { command: this.agyBin, model: this.model });
      this.director.start();
    }
    this.starting = true;
    this.readyPromise = new Promise((resolve) => {
      this.resolveReady = resolve;
    });

    this.session.setAgyStatus({
      model: this.model,
      ollamaModel: this.ollama?.model || null,
      agyBin: this.agyBin,
      connected: false,
      thinking: false,
      lastError: null,
    });

    const { bin, args, env } = this._launchSpec();
    const proc = spawn(bin, args, {
      cwd: this.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env,
    });
    this.proc = proc;

    const rl = createInterface({ input: proc.stdout });
    rl.on('line', (line) => {
      if (this.proc === proc) this._handleStdoutLine(line);
    });

    let stderrBuf = '';
    proc.stderr.on('data', (chunk) => {
      const text = chunk.toString();
      stderrBuf += text;
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    proc.stdin.on('error', (err) => {
      if (this.proc === proc) this.stop(`Could not write to agy: ${err.message}`);
    });
    proc.on('error', (err) => {
      if (this.proc !== proc) return;
      const friendly =
        err.code === 'ENOENT'
          ? `Could not launch "${this.agyBin}". Install Antigravity CLI or set the path in Setup.`
          : `Failed to spawn agy: ${err.message}`;
      this._disconnect(friendly);
    });

    // Wait for buffered output, and ignore late events from a previous model.
    proc.on('close', (code, signal) => {
      if (this.proc !== proc) return;
      const stderrTail = stderrBuf.trim().slice(-260);
      if (this.ollama) {
        this._disconnect(`The Ollama bridge exited (code ${code ?? signal}). ${stderrTail}`.trim());
        return;
      }
      const authHint =
        /login|auth|credential|unauthenticated|sign in/i.test(stderrTail)
          ? ' Run `agy login` in your terminal, then click Reconnect.'
          : '';
      this._disconnect(`agy exited (code ${code ?? signal}). ${stderrTail}${authHint}`.trim());
    });
  }

  _disconnect(lastError) {
    this.proc = null;
    this.starting = false;
    this.resolveReady?.();
    this.resolveReady = null;
    const error = new Error(lastError || 'agy session stopped');
    this.inFlight?.reject(error);
    this.inFlight = null;
    for (const pending of this.queue.splice(0)) pending.reject(error);
    this.session.setActivePromptEventId?.(null);
    this.session.setAgyStatus({
      connected: false, thinking: false, activeTools: [], conversationId: null, lastError,
    });
  }

  stop(lastError = null) {
    this.director?.close();
    this.director = null;
    const proc = this.proc;
    this._disconnect(lastError);
    if (proc) {
      try {
        proc.stdin.end();
      } catch {}
      try {
        // A failed offline launch has no child PID to signal.
        if (proc.pid) proc.kill('SIGTERM');
      } catch {}
    }
  }

  configure({ agyBin, model, chatterFilter, ollama } = {}) {
    let needsRestart = false;
    if (ollama !== undefined) {
      if (['url', 'model', 'language'].some((key) => ollama?.[key] !== this.ollama?.[key])) needsRestart = true;
      this.ollama = ollama;
    }
    if (typeof chatterFilter === 'boolean') {
      this.chatterFilter = chatterFilter;
    }
    if (typeof agyBin === 'string' && agyBin.trim() && agyBin.trim() !== this.agyBin) {
      this.agyBin = agyBin.trim();
      needsRestart = true;
    }
    if (model && ALLOWED_MODELS.has(model) && model !== this.model) {
      this.model = model;
      needsRestart = true;
    }
    if (needsRestart || !this.proc) {
      this.stop();
      this.start();
    }
  }

  setModel(newModel) {
    if (!ALLOWED_MODELS.has(newModel)) {
      throw new Error(`Unsupported Helium model: ${newModel}`);
    }
    if (newModel === this.model && this.proc) return;
    this.model = newModel;
    this.stop();
    this.start();
  }

  _handleStdoutLine(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed) return;

    let msg;
    try {
      msg = JSON.parse(trimmed);
    } catch {
      return;
    }

    if (msg.event === 'init') {
      this.starting = false;
      this.session.setAgyStatus({
        connected: true,
        conversationId: msg.conversation_id || null,
        model: msg.init?.model || this.model,
        lastError: null,
      });
      if (this.resolveReady) {
        this.resolveReady();
        this.resolveReady = null;
      }
      return;
    }

    if (msg.event === 'step_update') {
      const su = msg.step_update || {};
      const streamEntryId = this.inFlight?.streamEntryId || null;

      if (su.step_type === 'agent_response' && su.text_delta && this.inFlight) {
        this.inFlight.responseText += su.text_delta;
        this.session.emitAgyStep?.({
          streamEntryId,
          phase: 'text_delta',
          textDelta: su.text_delta,
        });
        return;
      }

      const rawToolName =
        su.tool_name ||
        su.tool?.name ||
        su.function_call?.name ||
        su.call?.name ||
        su.name ||
        '';
      const stepType = String(su.step_type || su.type || '').toLowerCase();
      const status = String(su.status || '').toLowerCase();

      if (rawToolName || stepType.includes('tool') || stepType.includes('mcp') || stepType.includes('call')) {
        const cleanTool = String(rawToolName)
          .replace(/^mcp__[^_]+__/, '')
          .replace(/^helium-daw[._/-]/, '');
        const isDone =
          status === 'done' ||
          status === 'completed' ||
          status === 'complete' ||
          status === 'error' ||
          stepType.includes('result') ||
          stepType.includes('done');
        const phase = isDone ? 'tool_done' : 'tool_start';
        const label = cleanTool || stepType || 'tool';
        if (this.inFlight) {
          this.inFlight.activeTools = this.inFlight.activeTools || [];
          if (!isDone && !this.inFlight.activeTools.includes(label)) {
            this.inFlight.activeTools.push(label);
          }
        }
        this.session.emitAgyStep?.({
          streamEntryId,
          phase,
          toolName: label,
          status: status || (isDone ? 'done' : 'running'),
        });
      }
      return;
    }

    if (msg.event === 'result') {
      const res = msg.result || {};
      const active = this.inFlight;
      this.inFlight = null;
      this.session.setActivePromptEventId?.(null);
      this.session.setAgyStatus({
        thinking: false,
        activeTools: [],
        lastError: res.status === 'ERROR' ? res.error || 'Turn error' : null,
      });
      if (active) {
        this.session.emitAgyStep?.({
          streamEntryId: active.streamEntryId,
          phase: 'turn_done',
        });
        const finalText = (res.response || active.responseText || '').trim();
        if (active.streamEntryId && finalText) {
          const m = finalText.match(/Transcript:\s*"([^"]+)"/i);
          if (m && m[1]) {
            this.session.updateStreamTranscript(active.streamEntryId, m[1]);
          }
        }
        if (res.status === 'ERROR') {
          active.reject(new Error(res.error || 'agy returned an error'));
        } else {
          active.resolve({
            response: finalText,
            durationSeconds: res.duration_seconds || 0,
            usage: res.usage || null,
            streamEntryId: active.streamEntryId || null,
          });
        }
      }
      this._drainQueue();
    }
  }

  sendVoiceAudio(wavAbsPath, { durationMs = 0, micEntry } = {}) {
    if (!this.proc) {
      this.start();
    }

    const streamEntry = micEntry || this.session.logStreamEvent({
      event: 'voice.prompt',
      inst: 'voice_engine',
      transcript: `🎙 Listening to studio mic (${(durationMs / 1000).toFixed(1)}s)…`,
    });

    const content = [
      `[STUDIO MIC AUDIO at ${streamEntry.t}]`,
      `The user just recorded a voice clip at the absolute path: ${wavAbsPath}`,
      `STEP 1 (REQUIRED): Call view_file (or read_file) on "${wavAbsPath}" to actually listen to the audio.`,
      `NEVER guess or invent words that are not in the audio. If the clip contains only silence, background music, or a non-speech tone, do NOT call any helium-daw tool and reply: Transcript: "(no speech detected)" | chatter`,
      `STEP 2: If the user actually spoke a musical request (chords, style, progression, bassline, organ/patch, arpeggiator, drums, tempo, key, mute, clear, visuals), immediately call the matching helium-daw MCP tool(s). If they spoke casual chatter ("Nice.", "That's sick."), do NOT call any tool.`,
      `Current session: key=${this.session.state.session}, bpm=${this.session.state.bpm}, style=${this.session.state.style}, tracks=[${Object.keys(this.session.state.tracks).join(', ') || 'none'}].`,
      `Reply concisely starting with: Transcript: "<exact words heard>"`,
    ].join('\n');

    return new Promise((resolve, reject) => {
      this.queue.push({
        content,
        streamEntryId: streamEntry.id,
        resolve,
        reject,
      });
      this._drainQueue();
    });
  }

  // Only unambiguous, complete commands go to the existing manual controls.
  // Preserve the current patches. Leave qualifiers and multi-part edits to agy.
  quickControl(transcript) {
    // Whisper can end a complete short utterance with a comma.
    const command = String(transcript).trim().toLowerCase().replace(/^let['’]?s /, '').replace(/[.,!]+$/, '').replace(/\s+/g, ' ');
    const { tracks, bpm } = this.session.state;
    const edit = (action, message) => () => {
      const result = action();
      return result.ok ? message : result.error;
    };
    if (/^(?:we want|add|play|give me) (?:some |a )?(?:disco )?chords$/.test(command)) {
      return edit(() => this.session.generateHarmony(command.includes('disco') ? { style: 'disco' } : {}), 'Chords added.');
    }
    if (/^(?:we want them to be kind of|make it) disco-?y?$/.test(command)) {
      return edit(() => this.session.setStyle({ style: 'disco', includeDrums: false }), 'Disco groove.');
    }
    if (/^d minor (?:7|seven),? (?:2|two) bars,? into f major (?:7|seven),? into g$/.test(command)) {
      return edit(() => this.session.setProgression({
        key: 'D minor', chords: [{ chord: 'Dm7', bars: 2 }, 'Fmaj7', 'G'],
      }), 'Dm7 → Fmaj7 → G');
    }
    if (/^(?:can you change the chords to more like an organ sound\??|(?:switch|change) (?:the chords )?to (?:an )?organ)$/.test(command) &&
        tracks.harmony?.role === 'harmony') {
      return edit(() => this.session.setPatch({ track: 'harmony', instrument: 'organ' }), 'Organ on chords.');
    }
    if (/^add (?:an? )?(?:sparkling )?(?:arp|arpeggiator|arpeggiator type thing, sparkling on top of everything)$/.test(command)) {
      return edit(() => this.session.generateArp({}), 'Arpeggiator added.');
    }
    if (/^(?:arrange (?:this|the) loop|build (?:a |the )?song|turn (?:this|it|this loop) into a song|make (?:this )?a song)$/.test(command)) {
      return edit(() => this.session.setArrangement({ fromLoop: true }), 'Playing Intro, Build, Breakdown, Drop and Outro.');
    }
    if (/^(?:loop (?:it|this|the beat)|back to (?:the )?loop|loop mode)$/.test(command)) {
      return edit(() => this.session.switchSection({ playMode: 'loop' }), 'Loop mode.');
    }
    if (/^clean (?:up )?(?:the )?mix$/.test(command)) return edit(() => this.session.cleanMix(), 'Clean mix applied.');
    if (command === 'undo' || command === 'redo') return edit(() => this.session[command](), command);
    const mute = /^(unmute|mute) (?:the )?(drums|bass|bass ?line|chords|harmony|vocals|arp|arpeggiator)$/.exec(command);
    if (mute) {
      const role = { 'bass line': 'bass', bassline: 'bass', chords: 'harmony', arpeggiator: 'arp' }[mute[2]] || mute[2];
      // Only act on an unambiguous role. setPatch otherwise falls back to harmony.
      const matches = Object.keys(tracks).filter(name => tracks[name].role === role);
      if (matches.length !== 1) return null;
      const muted = mute[1] === 'mute';
      return edit(() => this.session.setPatch({ track: matches[0], muted }),
        `${muted ? 'Muted' : 'Unmuted'} ${mute[2]}.`);
    }
    const part = /^(mute|unmute) (?:the )?(piano|guitar|strings)$/.exec(command);
    if (part && tracks[part[2]]?.role === 'harmony') {
      return edit(() => this.session.setPatch({ track: part[2], muted: part[1] === 'mute' }),
        (part[1] === 'mute' ? 'Muted ' : 'Unmuted ') + part[2] + '.');
    }
    const acoustic = /^(add|bring in|play|switch(?: the chords)? to) (?:a |an |some |the )?(?:grand |acoustic |nylon |studio )?(piano|guitar|strings)$/.exec(command);
    if (acoustic) {
      const name = acoustic[2];
      const instrument = { piano: 'grand_piano', guitar: 'nylon_guitar', strings: 'studio_strings' }[name];
      if (acoustic[1].startsWith('switch')) {
        if (tracks.harmony?.role !== 'harmony') return null;
        return edit(() => this.session.setPatch({ track: 'harmony', instrument }), 'Chords on ' + name + '.');
      }
      if (tracks[name] && tracks[name].role !== 'harmony') return null;
      return edit(() => this.session.generateHarmony({ track: name, instrument }), 'Added ' + name + '.');
    }
    const vocal = /^(dry|tune|harmony|vocoder) vocals?$/.exec(command);
    if (vocal) return edit(() => this.session.setPatch({
      track: 'vocals', fx: { vocalMode: vocal[1] },
    }), 'Vocal mode: ' + vocal[1]);
    const target = tempoTarget(command, bpm);
    if (target !== null) {
      return () => {
        if (bpm !== target) this.session.sessionControl({ bpm: target });
        return `Tempo ${target} BPM.`;
      };
    }
    if (/^(?:play|start|resume|pause|stop)(?: (?:the |your )?(?:music|song|track|playback))?$/.test(command)) {
      const playing = !/^(pause|stop)/.test(command);
      return () => {
        this.session.sessionControl({ playing });
        return playing ? 'Playback started.' : 'Playback paused.';
      };
    }
    if (/^(?:add|try|play|bring in) (?:a |the |some )?(?:drums|drum ?beat)$/.test(command)) {
      if (tracks.drums && tracks.drums.role !== 'drums') return null;
      return () => {
        const result = this.session.generateDrums({});
        return `Drums playing (${result.drumKit}, ${result.noteCount} notes).`;
      };
    }
    const bass = /^(?:add|try|play|bring in) (?:an? |the |some )?(?:(upright|acoustic|double|synth) )?bass(?: ?line)?$/.exec(command);
    if (bass) {
      if (tracks.bass && tracks.bass.role !== 'bass') return null;
      const instrument = bass[1] === 'synth' ? 'synth_bass'
        : bass[1] ? 'upright_bass' : (tracks.bass?.inst ?? 'upright_bass');
      return () => {
        const result = this.session.generateBassline({ instrument });
        return `Bass playing (${result.inst}, ${result.noteCount} notes).`;
      };
    }
    return null;
  }

  sendVoicePrompt(transcript, { source = 'voice_engine', humNotes = null, micEntry, quickVoice = false, openingRevision } = {}) {
    const recordPrompt = (fields) => micEntry
      ? this.session.updateMicPrompt(micEntry, { ...fields, status: 'Working' })
      : this.session.logStreamEvent(fields);
    // Issue #2: Fast local chatter pre-filter (0ms queue delay, zero agy tokens)
    if (!humNotes && this.chatterFilter && isCasualChatter(transcript)) {
      recordPrompt({
        event: 'voice.prompt',
        inst: source,
        transcript: String(transcript || '').trim() || '(silence)',
        intent: { action: 'chatter.ignored' },
      });
      return Promise.resolve({
        response: `Transcript: "${String(transcript || '').trim()}" | chatter`,
        filtered: true,
        durationSeconds: 0,
        usage: null,
      });
    }

    const streamEntry = recordPrompt({
      event: humNotes ? 'voice.hum' : 'voice.prompt',
      inst: source,
      transcript,
      ...(humNotes ? { notes: humNotes } : {}),
    });

    if (openingRevision !== undefined && !humNotes) {
      this.session.setActivePromptEventId(streamEntry.id);
      try {
        const result = this.inFlight || this.queue.length
          ? { ok: false, error: 'The composer is busy. Wait for it to finish, then choose an instrument.' }
          : this.session.startInstrument(transcript, openingRevision);
        return Promise.resolve({ direct: true, started: result.ok, response: result.response || result.error });
      } finally {
        this.session.setActivePromptEventId(null);
      }
    }

    if (quickVoice && !this.inFlight && !this.queue.length) {
      const run = Array.isArray(humNotes) && humNotes.length
        ? () => {
            this.session.transcribeVocalMelody({ notes: humNotes });
            return 'Added ' + humNotes.length + ' notes to the lead.';
          }
        : !humNotes && this.quickControl(transcript);
      if (run) {
        this.session.setActivePromptEventId(streamEntry.id);
        try {
          return Promise.resolve({ response: run(), direct: true });
        } finally {
          this.session.setActivePromptEventId(null);
        }
      }
    }

    // Requests already waiting for the MCP session keep their turn.
    if (!humNotes && this.director && !this.inFlight && !this.queue.length) {
      return this.director.ask(transcript, streamEntry.id).catch((err) => {
        console.warn(`[director] ${err.message}. Using MCP.`);
        return this._askWithTools(transcript, null, streamEntry);
      });
    }
    return this._askWithTools(transcript, humNotes, streamEntry);
  }

  _askWithTools(transcript, humNotes, streamEntry) {
    if (!this.proc) this.start();

    const content = humNotes
      ? [
          `[LIVE HUMMED MELODY at ${streamEntry.t}]`,
          transcript ? `User note: "${transcript}"` : 'The user hummed a melody into the studio mic.',
          `Captured quantized pitch list: ${JSON.stringify(humNotes)}`,
          `Call transcribe_vocal_melody on the helium-daw MCP server to add this melody to the live loop (track "topLine", instrument "grand_piano" unless they asked otherwise).`,
        ].join('\n')
      : [
          `[STUDIO MIC at ${streamEntry.t}] "${transcript}"`,
          `Current session: key=${this.session.state.session}, bpm=${this.session.state.bpm}, style=${this.session.state.style}, tracks=[${Object.keys(this.session.state.tracks).join(', ') || 'none'}].`,
          `If this is a musical request, call the matching helium-daw MCP tool(s) immediately. If it is casual chatter/reaction (like "Nice.", "That's sick.", "Cool", laughter), do NOT call any tool and just reply "chatter".`,
        ].join('\n');

    return new Promise((resolve, reject) => {
      this.queue.push({
        content,
        streamEntryId: streamEntry.id,
        resolve,
        reject,
      });
      this._drainQueue();
    });
  }

  _drainQueue() {
    if (this.inFlight || this.queue.length === 0) return;
    if (!this.proc || !this.proc.stdin.writable) {
      this.stop('agy input is unavailable');
      return;
    }

    const next = this.queue.shift();
    this.inFlight = { ...next, responseText: '', activeTools: [] };
    this.session.setActivePromptEventId?.(next.streamEntryId || null);
    this.session.setAgyStatus({ thinking: true, activeTools: [] });

    const payload = JSON.stringify({
      event: 'user',
      message: { content: next.content },
    });

    try {
      this.proc.stdin.write(`${payload}\n`);
    } catch (err) {
      this.stop(err.message);
    }
  }
}
