# SoundMap

**Import a screenplay. Generate a layered sound design brief in seconds.**

SoundMap is a macOS app for sound supervisors, sound designers, and post-production teams. Import a Fountain or PDF screenplay, and Claude AI generates structured BG / AMB / SFX / FOLEY / MX briefs — scene by scene — with editorial direction and timecode. Export PDF reports, CSV spotting logs, or optionally generate audio with ElevenLabs.

Built as part of the [Spotlab](https://spotlab.studio) suite alongside SFXScout.

---

## What it does

1. **Import** a `.fountain` or `.pdf` screenplay — SoundMap parses it into a scene list automatically
2. **Enrich** — Claude Haiku analyses each scene in the background, generating soundscape tags and mood cues
3. **Brief** — select a scene, set your frame range and genre preset, click Generate Brief — Claude streams a layered sound design breakdown in real time
4. **Refine** — reorder, edit, or delete layers inline; add editorial notes per scene
5. **Audio** *(optional)* — generate audio for each layer via ElevenLabs sound generation
6. **Search SFX** *(optional)* — one-click SFXScout search populated from each layer's brief
7. **Export** — PDF brief report, CSV spotting log, or per-scene TXT files
8. **Save** — projects save as `.soundmap` files; re-import revised scripts without losing completed briefs

---

## Features

### Script pipeline
- Import `.fountain` or `.pdf` screenplays
- Auto-parsed into scenes with heading, INT/EXT, location, time of day, and action text
- Import review modal — merge, insert, or remove scenes before committing
- Re-import detection — revised scripts merge cleanly, preserving existing briefs and notes
- Scene status tracking — not started / in progress / complete, with filter controls

### Sound brief generation
- Powered by **Claude Opus 4.6**
- Generates 6–10 layers per scene across BG, AMB, SFX, FOLEY, MX categories
- Each layer includes: description, timing, ElevenLabs prompt, SFXScout query, priority rating
- 8 genre presets: Horror/Thriller, Action/Chase, Drama/Dialogue, Documentary, Comedy, Sci-Fi, Nature, Sports/Live
- Streaming preview while Claude responds
- Frame range → timecode auto-computed (23.976, 24, 25, 29.97 DF, 30 fps)

### Background enrichment
- Automatic on import — Claude Haiku analyses each scene heading and action text
- Generates soundscape tags, mood direction, and dominant layer predictions
- Feeds into brief generation for richer, more targeted results
- Non-blocking; scenes enrich in a background queue while you work

### Audio generation
- Generate MP3 audio per layer via **ElevenLabs** `/v1/sound-generation`
- Duration auto-calculated from frame range
- In-app playback + per-layer download

### SFXScout integration
- Searches your local SFXScout library directly from each layer's brief
- One click opens the result in SFXScout for playback and licensing
- No API key required — reads the local database

### Export
| Format | Contents |
|---|---|
| **PDF Brief Report** | Full multi-scene brief document, formatted for distribution to sound team |
| **CSV Spotting Log** | Scene-by-scene spreadsheet with frame ranges, timecodes, and tags |
| **Per-Scene TXT** | Individual brief files for dropping into shared drives |

---

## Requirements

- **macOS** with Apple Silicon (M1 or later)
- **Anthropic API key** — [console.anthropic.com](https://console.anthropic.com)
- **ElevenLabs API key** *(optional)* — [elevenlabs.io](https://elevenlabs.io)
- **SFXScout** *(optional)* — installed separately from [spotlab.studio](https://spotlab.studio)

---

## Download

**[SoundMap-1.0.0-arm64.dmg](https://github.com/spotlab-studio/soundmap/releases/tag/v1.0.0)**

Open the DMG, drag SoundMap to Applications, and launch. macOS will verify the notarized signature automatically.

---

## Getting started

1. Launch SoundMap
2. Open **Settings** (⌘,) and enter your Anthropic API key
3. Click **Import Script** and choose a `.fountain` or `.pdf` screenplay
4. Review the parsed scenes and click **Confirm Import**
5. Select a scene — enrichment runs in the background as you work
6. Set a frame range, choose a genre preset, and click **Generate Brief**
7. Export when ready

---

## Keyboard shortcuts

| Shortcut | Action |
|---|---|
| ⌘S | Save project |
| ⌘, | Open Settings |

---

## Building from source

```bash
git clone https://github.com/spotlab-studio/soundmap.git
cd soundmap
npm install
npm start
```

To build a notarized DMG:
```bash
export APPLE_ID="you@example.com"
export APPLE_TEAM_ID="XXXXXXXXXX"
export APPLE_APP_SPECIFIC_PASSWORD="xxxx-xxxx-xxxx-xxxx"
npm run dist:release
```

Run tests:
```bash
npm test
```

---

## Project file format

Projects are saved as `.soundmap` JSON files. They contain the project name, script source, all scenes with their headings/action text, completed briefs, layer edits, frame ranges, and editorial notes. Files are version-stamped and forward-compatible.

---

## Privacy & API usage

SoundMap sends scene text to the Anthropic API for brief generation and enrichment. No data is stored by Spotlab. Audio generation sends layer descriptions to ElevenLabs. API keys are encrypted and stored in the macOS Keychain — never transmitted anywhere other than the respective provider.

---

## License

MIT — see [LICENSE](LICENSE)

---

*Built by [Spotlab](https://spotlab.studio)*
