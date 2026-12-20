# Helium · 3D Composer Studio

> [!WARNING]
> **Early Alpha Release** — This project is an experimental early alpha prototype. Expect rough edges, breaking changes, and evolving audio/visualizer features.

![Helium · 3D Composer Studio](docs/screenshot.png)

A live voice- and hum-driven DAW + projected 3D neon visualizer inspired by [Google's Gemini Helium disco demo](https://x.com/Google/status/2134039753381285922), powered by **unmodified `agy` CLI (`gemini-helium`)** over an official local **MCP server** (TOS-compliant with your existing `agy` login).

## Architecture (TOS-Compliant)

- **Unmodified `agy` CLI (`server/agyBridge.mjs`)**: Spawns `agy --model gemini-helium-low --input-format stream-json --output-format stream-json`. Never reads, extracts, or proxies OAuth tokens — `agy` owns authentication, conversation history, and tool execution.
- **Workspace Plugin & Streamable HTTP MCP Server (`.agents/plugins/helium-daw/` + `server/mcp.mjs`)**: Automatically registers the `helium-daw` MCP server (`http://127.0.0.1:4321/mcp`) and live-jam rules (`rules/AGENTS.md`) inside `agy`.
- **Live DAW Session Engine (`server/session.mjs` & `server/musicTheory.mjs`)**: Maintains shared key, BPM, bar window, chord progression, tracks, synth patches, and `JSON_STREAM` event history without restarting the loop on edits.
- **Browser Studio Frontend (`public/`)**:
  - **Web Audio Synth Engine + Web MIDI Out (`audioEngine.js`)**: Procedural disco piano, drawbar organ, warm pad, octave disco bass, synth/acid bass, sparkling FM arpeggiator, expressive lead synth, and synthesized 4-on-the-floor drums, plus optional live Web MIDI routing to external DAWs (Ableton, Reaper, FL Studio, etc.).
  - **Three.js 3D Visualizer (`visualizer.js`)**: Neon concentric ring tunnel, rhythm-game cyan MIDI highway lane, floating slabs, waveform dashes, gold discs, block clusters, and pulsing central core.
  - **Microphone modes (`ears.js`)**
    - **Listen** keeps the microphone open after a single press of Space. The browser detects pauses and queues each spoken phrase as a separate mono WAV. The last recognized words appear above the prompt. Audio is sent to the studio for the selected transcription provider.
    - **Hum melody** uses autocorrelation to detect pitches and transcribe them onto `topLine`.
    - **Record loop** captures a vocal take for local playback in the recording tab.

## Prerequisites

- **Node.js 20+**
- **Google Antigravity CLI (`agy`)** signed in via `agy login`
- The browser sends 16 kHz mono WAV directly. Install `ffmpeg` for clients that send compressed audio.

## Quick Start

1. Make sure you are logged into Antigravity CLI (`agy login`).
2. Install dependencies:
   ```bash
   npm install
   ```
3. Start the studio server:
   ```bash
   npm start
   ```
4. Open **http://127.0.0.1:4321** in your browser. If `agy` is not found or not signed in yet, an **Initial Setup Screen** will open automatically so you can verify `agy` / `ffmpeg` status or link a custom local `agy` binary path (stored locally in gitignored `.studio-config.json`). You can also reopen it anytime via **⚙ Setup** in the top bar.
5. Press Space to start listening. You can also hum with H, type a request or use the quick prompts.

### When commands get transcribed but the music does not change

The background `agy` process cannot answer interactive permission prompts. Check its log for `soft-denying tool confirmation "McpTool"`. With a CLI that supports `--settings`, you can opt in to Helium's music tools for the studio process only.

On a trusted host, add `"allowDawTools": true` to the existing JSON object in the project's local `.studio-config.json`, or create it with `{"allowDawTools":true}`. Restart the studio. This allows connected clients to direct the 19 named studio tools, including session edits, clearing tracks, loading presets and export. It leaves global CLI settings unchanged. The option defaults to off. To revoke access, set it to `false` and restart.

### Local speech recognition

For short music commands, whisper.cpp gets a studio vocabulary hint. To choose a higher accuracy English model, set `whisperModel` to the absolute path of an installed model in the host's gitignored `.studio-config.json` and restart Helium. `HELIUM_WHISPER_MODEL` takes precedence. Larger models may need more time and memory. The setup status API reports the detected model filename.

Set `"whisperCpuOnly": true` in the same file for CPU inference with six threads. Choose **Local Fast STT Only** to keep mic audio local when the recognizer fails. Auto mode can fall back to native audio. Recognized text is still sent to the composer.

New studios open with **Afterhours Techno**, an eight-bar 128 BPM groove in E minor. Existing saves still load first. Undo the first load for an empty canvas or choose the song from Presets. Electric Hip Hop remains available as a preset.

For optional local voice controls, set `"quickVoice": true` in the host's gitignored `.studio-config.json` and restart. After local transcription, simple requests like “add a drum beat”, “add a bass line”, “pause” and “play” use the studio controls directly. Drum and bass requests regenerate those parts using the current patches. “Slow the beat down a little bit” reduces the tempo by 4 BPM. “Speed it up” raises it by 8 BPM. You can also specify an exact tempo, such as “set the tempo to 124 BPM”. Compound requests and edits during a pending composer turn follow the normal queue.

## Controls & Keyboard Shortcuts

- Press **Space** or **M** once to listen, then speak naturally. Pause for about one second between ideas. The mic stays active between commands, including while the previous request is processing. Press the same key again to finish speaking and switch the mic off. Text fields accept spaces as usual.
- **Escape** discards unfinished speech and queued commands. A request the server already received may still run. Closing the page or losing the studio connection releases the microphone. Listening requires a fresh gesture after reconnecting.
- **Shift+Space** toggles playback independently of listening.
- `H` opens **Hum melody**. Hum a tune, then press H again to turn the pitches into notes.
- `V` starts **Record loop**. After four clicks the studio records your voice and plays it back every loop. Use **MUTE** on the vocals track to silence it. The audio stays in the recording tab.
- `J` — Toggle `JSON_STREAM` overlay
- `F` (or click the bottom-center pill) — Toggle full-screen **Projection Mode**
- **Model Selector** (top bar) — Switch between `gemini-helium-low` (fastest), `gemini-helium-medium`, `gemini-helium-high`, and `gemini-helium-xhigh`
- **MIDI Out Selector** (top bar) — Optionally send live MIDI channels 1–10 to an external DAW or virtual MIDI bus

## License & Disclaimer

Licensed under the [Apache License 2.0](LICENSE).

This is an **unofficial community project** inspired by Google's Gemini Helium disco demo — it is not affiliated with, sponsored by, or endorsed by Google. All trademarks (including Google, Gemini, and Antigravity) belong to their respective owners.
