# FitLimit — In-Browser Media Compressor

[![CI](https://github.com/sumoward/fitlimit/actions/workflows/ci.yml/badge.svg)](https://github.com/sumoward/fitlimit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Manifest V3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4.svg)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Buy Me a Coffee](https://img.shields.io/badge/Buy%20Me%20a%20Coffee-FFDD00?logo=buy-me-a-coffee&logoColor=black)](https://buymeacoffee.com/sumoward)

A Manifest V3 Chrome extension (inspired by [OmaConvert](https://omarchyarchive.com/plugins/io-github-smorshenniygus-omaconvert/)) that shrinks images, animated GIFs, and videos to fit a target upload size limit **100% locally in your browser** — zero uploads to external servers.

![FitLimit Popup](store/assets/01-popup.png)

## Features

- **Local-only compression**:
  - **Images** (PNG, JPG, WebP, BMP, AVIF) via `OffscreenCanvas` / Canvas with a binary-search quality solver and automatic dimension-scaling fallback.
  - **Animated GIFs** via `gifuct-js` + `gifenc` with shared-palette quantization, frame stride adjustment, and binary-search tier solving.
  - **Videos** (MP4, WebM, MOV) via **WebCodecs** (`VideoEncoder` H.264 / VP9 / VP8) + `mp4-muxer` / `webm-muxer` with iterative bitrate planning and `MediaRecorder` fallback.
- **Upload limit presets & OmaConvert-style recipes**:
  - One-click presets: Discord (8 MB), GitHub (10 MB), Slack (25 MB), Email (5 MB), Web (500 KB), Avatar (256 KB).
  - Typed recipes: `webp 500kb`, `mp4 10mb`, `gif 8mb 15fps`, `jpg 2mb 1920px`, `github webp`, `8mb`.
- **Popup & Side Panel UX**:
  - Drag-and-drop single files, multiple files, or entire folders.
  - `Ctrl+V` clipboard paste for screenshots.
  - Batch queue with progress, total byte savings, and **Download All (.zip)**.
  - Interactive before/after split-slider and side-by-side visual preview.
  - One-click download or copy-to-clipboard.

## Development

```bash
npm install
npm test          # Run Vitest unit tests
npm run typecheck # Run TypeScript check
npm run build     # Build production extension into dist/
```

## Load in Chrome

1. Run `npm run build` to generate `dist/`.
2. Open `chrome://extensions` in Chrome.
3. Enable **Developer mode** (top right).
4. Click **Load unpacked** and select the `dist/` directory.
5. Click the **FitLimit** toolbar icon to open the popup, or click **Side Panel ↗** for a persistent batch workspace.

## Chrome Web Store Packaging

```bash
npm run package:store
```

Outputs a validated Chrome Web Store ZIP under `release/`. Store listing copy, privacy answers, and 1280×800 screenshots live in [`store/`](store/). See [`PRIVACY.md`](PRIVACY.md) and [`LICENSE`](LICENSE).

## Documentation

- **[GitHub Wiki](https://github.com/sumoward/fitlimit/wiki)** — Setup and
  build, architecture, usage and FAQ, and AI & agent lessons learned
- **[Privacy Policy](PRIVACY.md)** — local-only processing and permissions
- **[Contributing](CONTRIBUTING.md)** · **[Security](SECURITY.md)** ·
  **[Code of Conduct](CODE_OF_CONDUCT.md)**

## Licence

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Brian Ward.
