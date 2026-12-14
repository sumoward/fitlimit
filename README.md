# fitlimit

In-browser Manifest V3 Chrome extension to shrink images, GIFs, and videos to target upload size limits locally — zero uploads.

> **Branch note (honest status):** this `master` branch is the repository's
> default branch but currently holds only this README and the standard project
> files. The full extension implementation — source, tests, CI, store assets
> and its own README — lives on the
> [`main` branch](https://github.com/sumoward/fitlimit/tree/main). Until the
> default branch is switched to `main`, start there for the code.

![FitLimit popup (screenshot from the `main` branch)](https://raw.githubusercontent.com/sumoward/fitlimit/main/store/assets/01-popup.png)

## What it does

FitLimit is a Manifest V3 Chrome extension (React 19, TypeScript, Vite,
OffscreenCanvas and WebCodecs, per the wiki) that shrinks images, animated
GIFs and videos to fit target upload size limits 100% locally in the browser,
with zero server uploads. Part of Brian Ward's open learning lab at
[sumoward.github.io](https://sumoward.github.io); inspired by OmaConvert.

- **Images** (PNG, JPG, WebP, BMP, AVIF) via OffscreenCanvas / Canvas with a
  binary-search quality/dimension solver.
- **Animated GIFs** via `gifuct-js` + `gifenc` with shared-palette
  quantization and frame-stride adjustment.
- **Videos** (MP4, WebM, MOV) via WebCodecs (`VideoEncoder`) +
  `mp4-muxer` / `webm-muxer`, with a MediaRecorder fallback.
- **Presets:** Discord (8 MB), GitHub (10 MB), Slack (25 MB), Email (5 MB),
  Web (500 KB), Avatar (256 KB) — plus typed recipes such as `webp 500kb`,
  `mp4 10mb`, `gif 8mb 15fps` or `github webp`.
- **Popup and Side Panel:** drag-and-drop files or folders, `Ctrl+V` paste,
  batch queue with before/after preview, and ZIP export.
- **Privacy:** only the `sidePanel` and `storage` permissions; no host
  permissions and no network requests — media never leaves the browser.

## Build and load (from `main`)

```bash
git checkout main
npm install
npm test          # Vitest unit tests
npm run typecheck # tsc --noEmit
npm run build     # -> dist/
```

Then open `chrome://extensions`, enable **Developer mode**, click
**Load unpacked** and select the `dist/` directory.

## Documentation

- **[GitHub Wiki](https://github.com/sumoward/fitlimit/wiki)** — Home,
  [Setup and Build](https://github.com/sumoward/fitlimit/wiki/Setup-and-Build),
  [Architecture](https://github.com/sumoward/fitlimit/wiki/Architecture),
  [Usage and FAQ](https://github.com/sumoward/fitlimit/wiki/Usage-and-FAQ),
  and [AI & Agent Lessons Learned](https://github.com/sumoward/fitlimit/wiki/AI-Lessons-Learned)
- **[Contributing](CONTRIBUTING.md)** · **[Security](SECURITY.md)** ·
  **[Code of Conduct](CODE_OF_CONDUCT.md)**

## Licence

MIT — see [LICENSE](LICENSE). Copyright (c) 2026 Brian Ward.
