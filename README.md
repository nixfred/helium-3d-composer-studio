# Helium · 3D Composer Studio

> [!WARNING]
> **Early Alpha Release** — This project is an experimental early alpha prototype. Expect rough edges, breaking changes, and evolving audio/visualizer features.

![Helium · 3D Composer Studio](docs/screenshot.png)

A live voice- and hum-driven DAW + projected 3D neon visualizer inspired by [Google's Gemini Helium disco demo](https://x.com/Google/status/2134039753381285922), powered by **unmodified `agy` CLI (`gemini-helium`)** over an official local **MCP server** (TOS-compliant with your existing `agy` login).

## Architecture (TOS-Compliant)

- **Unmodified `agy` CLI (`server/agyBridge.mjs`)**: Spawns `agy --model gemini-helium-low --input-format stream-json --output-format stream-json`. Never reads, extracts, or proxies OAuth tokens — `agy` owns authentication, conversation history, and tool execution.
- **Ollama bridge (`server/ollamaBridge.mjs`)**: Optional replacement for `agy`. Sends requests to your Ollama server and runs the tools the model picks on the same MCP server.
- **Workspace Plugin & Streamable HTTP MCP Server (`.agents/plugins/helium-daw/` + `server/mcp.mjs`)**: Automatically registers the `helium-daw` MCP server (`http://127.0.0.1:4321/mcp`) and live-jam rules (`rules/AGENTS.md`) inside `agy`.
- **Live DAW Session Engine (`server/session.mjs` & `server/musicTheory.mjs`)**: Maintains shared key, BPM, bar window, chord progression, tracks, synth patches, and `JSON_STREAM` event history without restarting the loop on edits.
- **Browser Studio Frontend (`public/`)**:
  - **Web Audio Synth Engine + Web MIDI Out (`audioEngine.js`)**: Procedural disco piano, drawbar organ, warm pad, octave disco bass, synth/acid bass, sparkling FM arpeggiator, expressive lead synth, and synthesized 4-on-the-floor drums, plus optional live Web MIDI routing to external DAWs (Ableton, Reaper, FL Studio, etc.).
  - **Three.js 3D Visualizer (`visualizer.js`)**: Neon concentric ring tunnel, rhythm-game cyan MIDI highway lane, floating slabs, waveform dashes, gold discs, block clusters, and pulsing central core.
  - **Microphone modes (`ears.js`)**
    - **Listen** keeps the microphone open after a single press of Space. The browser detects pauses and queues each spoken phrase as a separate mono WAV. The last recognized words appear above the prompt. Audio is sent to the studio for the selected transcription provider.
    - **Hum melody** uses autocorrelation to detect pitches and transcribe them onto `topLine`.
    - **Record loop** captures a vocal take for local playback in the recording tab.

## Recorded instruments

The built-in player and WAV exports use 105 [CC0 recordings](public/samples/README.md) stored locally. A dropped drum WAV takes priority. Electronic kicks retain their synth body. With quick voice enabled, say “Add piano”, “Add guitar”, “Add strings” or “Add upright bass”. The upright bass alternates two plucks for repeated notes. Use the Mixer to change a bass or harmony track's sound while keeping its notes. If a bank fails to decode the synth stays available.

## Perform a loop

Click **Perform** or choose **Continue Offline** during setup. The transport and projects are shared with the regular studio. Quick commands run locally when the composer queue is idle. Other requests still use the configured composer. For local speech recognition, choose **Local Fast STT Only** and set up a supported recognizer. Auto mode can send audio to the native provider.

1. The studio opens in silence. Pick a first instrument, type its name or tap Space and say “Add drums”. Resume keeps the saved project. Choosing a new instrument stores the previous project as a take before starting a new loop. A different tab stays silent until you explicitly start playback there.
2. Click the suggested phrases or type them. Try “We want some chords”, “Switch to organ”, “Bring in a bass line”, “Add drums” and “Add a sparkling arp”. Space starts listening.
3. Press **H** to hum and **H** again to finish. Select the lead in the loop view. Drag a note horizontally in sixteenth-note steps or vertically in semitones. Click empty space or move the slider to cue the local transport. **F** projects the parts as lanes moving toward you.
4. Press **V** and sing after the count-in. Select **Tune to key**, **Harmony** or **Vocoder**, or say “Tune vocals”, “Harmony vocals”, “Vocoder vocals” or “Dry vocals”. The next loop after processing uses the new sound. Tuning works best on a single clear voice. Harmony adds a diatonic third. Original keeps the normal vocal mixer chain.
5. **Clean mix** balances existing tracks, keeps bass centered, spreads upper parts, and ducks accompaniment on kicks. Use **Undo** and **Redo** to compare without regenerating notes.

The dry microphone take stays in the recording tab. WAV mix and stem exports include the selected processing. Save the audio before reloading, changing projects or replacing the take. Project files and undo history keep settings, not recorded audio.

Say **“Build a song”** or click **Build song** in Studio to play a five-section mix of your loop. Intro, Build, Breakdown, Drop and Outro each last one loop. The mix changes over time while your notes, mute, solo and fader settings stay intact. **Loop** or **“Back to the loop”** returns to the original mix. Stereo WAV and stems include all five sections in Song mode. MIDI keeps your original notes. Custom sections are protected.

## Prerequisites

- **Node.js 20+**
- For open-ended composition, one of these. Perform supports the quick commands above without either.
  - **Google Antigravity CLI (`agy`)** signed in via `agy login`
  - **An [Ollama](https://ollama.com) server** with a model that supports tools
- The browser sends 16 kHz mono WAV directly. Install `ffmpeg` for clients that send compressed audio.

## Quick Start

1. For open-ended prompts, sign in to Antigravity CLI (`agy login`) or have an Ollama server running.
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

The studio answers only its own page and local tools such as `agy`, not other websites open in the same browser. To open it by a host name other than `localhost`, list that name in `HELIUM_ALLOWED_HOSTS` (comma-separated).

New studios open with **Afterhours Techno**, an eight-bar 128 BPM groove in E minor. Existing saves still load first. Undo the first load for an empty canvas or choose the song from Presets.

### When commands get transcribed but the music does not change

The background `agy` process cannot answer interactive permission prompts. Check its log for `soft-denying tool confirmation "McpTool"`. With a CLI that supports `--settings`, you can opt in to Helium's music tools for the studio process only.

On a trusted host, add `"allowDawTools": true` to the existing JSON object in the project's local `.studio-config.json`, or create it with `{"allowDawTools":true}`. Restart the studio. This allows connected clients to direct the 20 named studio tools, including session edits, clearing tracks, loading presets and export. It leaves global CLI settings unchanged. The option defaults to off. To revoke access, set it to `false` and restart.

### Faster replies from `agy`

By default, each request makes an MCP tool call and then waits for a written reply. To shorten that, add `"fastPath": true` to the host's local `.studio-config.json` and restart. A second `agy` process then answers with one-line commands, and the studio applies each one as soon as its line arrives. Requests that need something else, such as editing single notes, still go through MCP, and so do native audio clips and hummed melodies.

These commands run inside the studio, so they do not need `allowDawTools`. Turning on `fastPath` is what lets the model change the session. Setup cannot turn it on, and it does not apply to Ollama.

### Local speech recognition

For a studio with open speakers, add `"defaultMicMode": "natural"` to the host's local `.studio-config.json` and restart Helium. This enables echo cancellation for browsers without a saved mic mode. Use `filtered` for noise suppression and automatic gain as well, or `direct` for headphones (the default). Each browser still chooses its own input device and can override the mode in Microphone Settings.

For short music commands, whisper.cpp gets a studio vocabulary hint. To choose a higher accuracy English model, set `whisperModel` to the absolute path of an installed model in the host's gitignored `.studio-config.json` and restart Helium. `HELIUM_WHISPER_MODEL` takes precedence. Larger models may need more time and memory. The setup status API reports the detected model filename.

Set `"whisperCpuOnly": true` in the same file for CPU inference with six threads. Choose **Local Fast STT Only** to keep mic audio local when the recognizer fails. Auto mode can fall back to native audio. Recognized text is still sent to the composer.

For optional local voice controls, set `"quickVoice": true` in the host's gitignored `.studio-config.json` and restart. After local transcription, simple requests like “add a drum beat”, “add a bass line”, “pause” and “play” use the studio controls directly. Drum and bass requests regenerate those parts using the current patches. “Slow the beat down a little bit” reduces the tempo by 4 BPM. “Speed it up” raises it by 8 BPM. You can also specify an exact tempo, such as “set the tempo to 124 BPM”. Compound requests and edits during a pending composer turn follow the normal queue.

With `quickVoice` enabled, hands-free listening sends short commands after 0.8 seconds of silence. Longer phrases keep the usual 1.2 second pause. Hold Space for instructions with longer pauses, or press Enter to send immediately.

### Use your own Ollama server instead of `agy`

No Google account is needed for this.

1. Open **⚙ Setup** and set **Composer** to **Ollama**.
2. Enter the server address, for example `my-server` or `http://my-server:11434`. The default is `http://127.0.0.1:11434`.
3. Pick a model and click **Test & Connect**. The list only shows models that support tools. Names ending in `cloud` run on Ollama's servers, not on yours.

In the model selector, low and medium answer directly. High and xhigh let the model think first.

Ollama does not listen to audio, so voice commands need local speech recognition such as whisper.cpp (see above). **Language you speak** in Setup sets the language for speech recognition and for the replies. Languages other than English need a multilingual model such as `ggml-large-v3-turbo-q5_0.bin`, set as `whisperModel`. For a language that is not in the list, set its two-letter code as `"language"` in `.studio-config.json`.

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

Choose **Electric Hip Hop** in the Presets menu for a 94 BPM groove in F minor with 909 drums, synth bass, electric keys and a lead hook.

## License & Disclaimer

Licensed under the [Apache License 2.0](LICENSE).

This is an **unofficial community project** inspired by Google's Gemini Helium disco demo — it is not affiliated with, sponsored by, or endorsed by Google. All trademarks (including Google, Gemini, and Antigravity) belong to their respective owners.
