// Optional fast path from words to music. agy answers with one-line commands that run here
// as they stream in, instead of making an MCP round trip and then writing a reply.
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { executeDawTool } from './mcp.mjs';

const TURNS_PER_WORKER = 12; // every turn grows the context, so swap in a fresh worker
const TURN_TIMEOUT_MS = 15000;

const COMMANDS = {
  chords: 'compose_generate_harmony',
  progression: 'compose_set_progression',
  style: 'compose_set_style',
  bass: 'compose_generate_bassline',
  arp: 'compose_generate_arp',
  drums: 'compose_generate_drums',
  patch: 'compose_set_patch',
  cleanmix: 'compose_clean_mix',
  control: 'session_control',
  undo: 'session_undo',
  redo: 'session_redo',
  save: 'session_save_take',
  restore: 'session_restore_take',
  section: 'compose_create_section',
  arrange: 'compose_set_arrangement',
  goto: 'compose_switch_section',
  export: 'session_export',
  preset: 'session_load_preset',
};
const REPLIES = new Set(['say', 'chat', 'tools']);

const PRIMER = `You turn spoken requests into commands for a live music engine.
Never call tools and never read files. Answer ONLY with command lines, one per line: a name, a space, one JSON object. No prose, no markdown.

chords {"instrument":"disco_piano|grand_piano|nylon_guitar|studio_strings|organ|electric_piano|fm_rhodes|disco_strings|juno_pad|warm_pad","voicing":"close|drop2|open|disco_strings"}  add or rewrite the chord part
progression {"chords":[{"chord":"Dm7","bars":2}],"key":"D minor"}
style {"style":"disco|house|funk|synthwave|ambient|techno|lofi|hip-hop","swing":0-0.75}  changes the groove of every part
bass {"instrument":"disco_bass|upright_bass|synth_bass|acid_bass|slap_bass"}
arp {"instrument":"sparkle_arp|lead_synth|electric_piano","octave":1}
drums {"drumKit":"acoustic_disco|707|909","drumFill":true}
patch {"track":"<name>","instrument":"...","gain":0-1.2,"muted":false,"solo":false,"pan":-1..1,"voicing":"...","drumKit":"...","fx":{"filterCutoff":200-12000,"resonance":0-10,"reverb":0-1,"delay":0-1,"chorus":0-1,"drive":0-1,"sidechain":0-1,"eqLow":-12..12,"eqMid":-12..12,"eqHigh":-12..12,"attack":s,"release":s,"vocalMode":"dry|tune|harmony|vocoder"}}  change a part that is already playing. vocalMode is only for recorded vocals
cleanmix {}
control {"bpm":50-200,"key":"A minor","bars":1-16,"swing":0-0.75,"humanize":0-1,"drumFill":true,"playing":true,"clearTrack":"<name>","clearAll":true,"visuals":{"palette":"magenta_cyan|disco_gold|purple_blue|neon_emerald|sunset_vapor|solar_flare|arctic_ice|mono_chrome","cameraZoom":0.5-2.5,"tunnelSpeed":0-3,"ringShape":"torus|hexagon|triangle|square|octagon","noteShape":"box|sphere|octahedron|pyramid|torus","coreShape":"sphere|icosahedron|torus_knot|octahedron","wireframe":true,"colorCycle":true,"customPrimaryColor":"#ff00aa","customSecondaryColor":"#00ffcc"}}
undo {"steps":1}   redo {"steps":1}   save {"name":"..."}   restore {"name":"..."}
section {"name":"Breakdown","bars":8,"mutedTracks":["drums"]}   arrange {"sequence":["Verse","Chorus"],"playMode":"arrangement"}   goto {"name":"Chorus"}
export {"format":"midi|wav|stems|all"}
preset {"preset":"disco-d-minor|french-house|midnight-synthwave|funk-pocket|lofi-chill|electric-hip-hop|afterhours-techno"}
tools {}  only this line, when the request needs something not listed here, such as writing or editing single notes
say {"text":"..."}  only when the engine cannot do what was asked: say so in the language of the request, in at most 12 words
chat {}  only when the words are a reaction or small talk, not a request

Rules: use the fewest commands. Include only the fields you change. Use the track names given in the session. To change a sound use patch, not chords or bass. Relative changes ("more", "a bit") start from the current values given.
Reply "chat {}" now to confirm.`;

export function parseCommand(line) {
  const m = /^\s*([a-z]+)\s*(\{.*\})?\s*$/.exec(line);
  if (!m || !(Object.hasOwn(COMMANDS, m[1]) || REPLIES.has(m[1]))) return null;
  try {
    return { name: m[1], args: m[2] ? JSON.parse(m[2]) : {} };
  } catch {
    return null;
  }
}

function describe(session) {
  const { state } = session;
  const takes = session.listTakes().slice(-8).map((t) => t.name);
  const sections = Object.values(state.sections || {}).map((s) => s.name);
  const tracks = Object.entries(state.tracks).map(([name, t]) => {
    const fx = Object.fromEntries(Object.entries(t.fx || {}).filter(([, v]) => typeof v === 'number' || typeof v === 'string'));
    return `${name}(${t.role}) ${t.inst} gain=${t.gain}${t.muted ? ' MUTED' : ''} ${JSON.stringify(fx)}`;
  });
  return `Session: ${state.session}, ${state.bpm} bpm, ${state.bars} bars, ${state.style}, swing ${state.swing}, ${state.playing ? 'playing' : 'paused'}. Chords: ${(state.progression || []).map((p) => `${p.chord}x${p.bars}`).join(' ')}.
Visuals: ${JSON.stringify(state.visuals)}
Tracks: ${tracks.join('; ') || 'none'}${sections.length ? `\nSections: ${sections.join(', ')}` : ''}${takes.length ? `\nSaved takes: ${takes.map((t) => `"${t}"`).join(', ')}` : ''}`;
}

// The model may name a part by its role ("chords") rather than by its track name.
function resolveTrack(state, track) {
  if (!track || state.tracks[track]) return track;
  const role = { chords: 'harmony', melody: 'lead' }[String(track).toLowerCase()] || track;
  return Object.keys(state.tracks).find((k) => state.tracks[k].role === role) || track;
}

class Worker {
  constructor({ command, args, cwd, onExit }) {
    this.turns = 0;
    this.current = null;
    this.dead = false;
    this.proc = spawn(command, args, { cwd, stdio: ['pipe', 'pipe', 'ignore'] });
    const end = () => {
      if (this.dead) return;
      this.dead = true;
      this.current?.reject(new Error('agy closed'));
      this.current = null;
      onExit(this);
    };
    this.proc.on('error', end);
    this.proc.on('close', end);
    this.proc.stdin.on('error', end);
    createInterface({ input: this.proc.stdout }).on('line', (line) => this.receive(line));
    this.ready = this.turn(PRIMER, () => {}, 30000);
    this.ready.catch(() => this.kill());
  }

  receive(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    const turn = this.current;
    if (!turn) return;
    if (msg.event === 'step_update' && msg.step_update?.step_type === 'agent_response' && msg.step_update.text_delta) {
      turn.text += msg.step_update.text_delta;
      const lines = turn.text.split('\n');
      turn.text = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        turn.lines++;
        turn.onLine(line);
      }
    } else if (msg.event === 'result') {
      this.current = null;
      const res = msg.result || {};
      // Some replies arrive only once, with the result.
      const rest = turn.text || (turn.lines ? '' : res.response || '');
      for (const line of rest.split('\n')) if (line.trim()) turn.onLine(line);
      if (res.status === 'ERROR') turn.reject(new Error(res.error || 'agy error'));
      else turn.resolve();
    }
  }

  turn(content, onLine, timeout = TURN_TIMEOUT_MS) {
    this.turns++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.current = null;
        reject(new Error('agy took too long'));
        this.kill();
      }, timeout);
      const settle = (fn) => (value) => {
        clearTimeout(timer);
        fn(value);
      };
      this.current = { text: '', lines: 0, onLine, resolve: settle(resolve), reject: settle(reject) };
      this.proc.stdin.write(`${JSON.stringify({ event: 'user', message: { content } })}\n`);
    });
  }

  kill() {
    try {
      this.proc.stdin.end();
      this.proc.kill();
    } catch {}
  }
}

export class Director {
  constructor(session, { command = 'agy', model = 'gemini-helium-low', args } = {}) {
    this.session = session;
    this.command = command;
    this.args = args || ['--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--disable-slash-commands'];
    this.recent = [];
    this.tail = Promise.resolve();
    this.closed = false;
  }

  start() {
    if (this.active) return;
    this.active = this.standby || this._spawn();
    if (this.active === this.standby) this.standby = null;
  }

  _spawn() {
    // An empty private folder keeps project rules and plugins out of the context.
    this.cwd ||= fs.mkdtempSync(path.join(os.tmpdir(), 'helium-director-'));
    return new Worker({
      command: this.command,
      args: this.args,
      cwd: this.cwd,
      onExit: (w) => {
        if (this.active === w) this.active = null;
        if (this.standby === w) this.standby = null;
        if (this.closed && !this.active && !this.standby) this._cleanUp();
      },
    });
  }

  _cleanUp() {
    if (this.cwd) fs.rm(this.cwd, { recursive: true, force: true }, () => {});
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    this.active?.kill();
    this.standby?.kill();
  }

  // Resolves with what was done. Rejects only if nothing was applied, so the caller can use MCP instead.
  ask(transcript, streamEntryId = null) {
    const run = this.tail.then(() => this._ask(transcript, streamEntryId));
    this.tail = run.catch(() => {});
    return run;
  }

  async _ask(transcript, streamEntryId) {
    if (this.closed) throw new Error('closed');
    this.start();
    const worker = this.active;
    const started = Date.now();
    const done = [];
    let notice = '';
    let chatter = false;
    this.session.setAgyStatus({ thinking: true, activeTools: [] });
    this.session.setActivePromptEventId?.(streamEntryId);
    try {
      await worker.ready;
      const context = this.recent.length ? `\nEarlier requests, oldest first: ${this.recent.map((r) => JSON.stringify(r)).join(', ')}` : '';
      await worker.turn(`${describe(this.session)}${context}\nRequest: ${JSON.stringify(transcript)}`, (line) => {
        const cmd = parseCommand(line);
        if (!cmd) return;
        if (cmd.name === 'chat') chatter = true;
        else if (cmd.name === 'say') notice = String(cmd.args.text || '').slice(0, 200);
        if (REPLIES.has(cmd.name)) return;
        const args = { ...cmd.args };
        for (const key of ['track', 'clearTrack']) {
          if (args[key]) args[key] = resolveTrack(this.session.state, args[key]);
        }
        try {
          const result = executeDawTool(this.session, COMMANDS[cmd.name], args);
          if (result?.ok === false) console.warn(`[director] ${line}: ${result.error}`);
          else done.push(args.track ? `${cmd.name} ${args.track}` : cmd.name);
        } catch (err) {
          console.warn(`[director] ${line}: ${err.message}`);
        }
      });
    } catch (err) {
      if (!done.length) throw err;
    } finally {
      this.session.setActivePromptEventId?.(null);
      this.session.setAgyStatus({ thinking: false, activeTools: [] });
      this._rotate(worker);
    }
    if (!done.length && !notice && !chatter) throw new Error('No usable command');
    if (done.length) this.recent = [...this.recent, transcript].slice(-4);
    return {
      response: done.length ? `Applied: ${done.join(', ')}.` : notice || 'chatter',
      filtered: chatter && !done.length && !notice,
      direct: true,
      durationSeconds: (Date.now() - started) / 1000,
      usage: null,
      streamEntryId,
    };
  }

  _rotate(worker) {
    if (this.closed || this.active !== worker) return;
    if (worker.turns >= TURNS_PER_WORKER - 3) this.standby ||= this._spawn();
    if (worker.turns >= TURNS_PER_WORKER && this.standby) {
      const next = this.standby;
      next.ready.then(() => {
        if (this.closed || this.standby !== next) return;
        this.tail = this.tail.then(() => {
          if (this.closed || this.standby !== next) return;
          this.active = next;
          this.standby = null;
          worker.kill();
        });
      }, () => {});
    }
  }
}
