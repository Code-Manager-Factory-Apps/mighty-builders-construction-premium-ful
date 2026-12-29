# Art & Audio Production Log — Mighty Builders Construction

**Slice:** 4/12 — Original art and audio  
**Policy:** 100% original assets. Zero Hasbro/Tonka names, logos, sprites, sounds, or third-party CDN calls at runtime. All assets are bundled locally under `app/public/art/` and indexed in `app/public/art/manifest.json`.

---

## 1. Provenance & Generation Prompts

### Illustrated Key Art & App Icon
Generated via the local `image-generator` pipeline (Nano Banana / `gemini-nano-banana-3`), then cropped/resized (`LANCZOS`) and compressed locally with Pillow (`process_art.py`). Where the image service returned `HTTP 503 UNAVAILABLE` (`road_raw`), an original supersampled 2x procedural 3D-storybook illustration was rendered deterministically in Python (`generate_road_fallback`) to match the same warm low-poly palette.

| Asset | Source | Dimensions | Format & Compression | Prompt / Recipe Summary |
|---|---|---|---|---|
| `title.webp` | `title_raw_1798551519909.jpg` | 1280×720 | WebP (q=82, method=6) | Warm golden-hour 3D clay-diorama construction site with chunky yellow bulldozer, dump truck, distant tower crane, rolling dirt hills, open sky for title text, zero logos. |
| `splash.webp` | `splash_raw_1798551516607.jpg` | 1280×720 | WebP (q=82, method=6) | Cheerful yellow hard hat on rolled blueprints beside a chunky yellow dump truck on a warm amber-and-sky-blue backdrop, zero text. |
| `quarry.webp` | `quarry_raw_1798551517174.jpg` | 640×400 | WebP (q=82, method=6) | Sunny terraced terracotta/ochre rock quarry with chunky yellow bulldozer pushing grey boulders into a gravel pile. |
| `road.webp` | `generate_road_fallback` (503 fallback) | 640×400 | WebP (q=82, method=6) | Winding mountain dirt road with pine hills, dark asphalt strip, chunky yellow steamroller, and distant yellow dump truck. |
| `skyline.webp` | `skyline_raw_1798551518219.jpg` | 640×400 | WebP (q=82, method=6) | Sunny city construction site with tall yellow tower crane lifting a red-orange steel girder onto a multi-floor building frame. |
| `snow.webp` | `snow_raw_1798551517936.jpg` | 640×400 | WebP (q=82, method=6) | Snowy alpine switchback road with evergreen trees and a chunky yellow snowplow clearing snow puffs. |
| `gold.webp` | `gold_raw_1798551522524.jpg` | 640×400 | WebP (q=82, method=6) | Warm golden-canyon dig site with a chunky yellow excavator scooping soil to reveal gold nuggets near a sorting table. |
| `app-icon.png` | `app_icon_raw_1798551526040.jpg` | 1024×1024 | PNG (RGBA, optimize=True) | 1:1 3D toy/clay icon of a chunky yellow dump truck and hard hat on a sky-blue rounded badge with safe padding. |

### Precision UI & Certificate Assets
Rendered deterministically at 2× supersampling with Pillow + NumPy (`process_art.py`) to guarantee pixel-exact geometry, zero edge bleed, and unobstructed certificate text:

- `border.png` (1200×850 RGBA PNG): Navy (`#1E3A5F`), amber gold (`#F59E0B`), and cream (`#FEF3C7`) certificate frame with riveted corner brackets. Inner region `[96..1104, 96..754]` is forced to `alpha = 0` so certificate text remains 100% clear.
- `seal.png` (512×512 RGBA PNG): 24-point scalloped gold award seal with concentric rings, center 5-point star, and navy/gold ribbon tails on a transparent background.
- `icons.png` (512×256 RGBA PNG): 4×2 sprite atlas (`128×128` cells) containing `sound-on`, `sound-off`, `star`, `badge`, `reset`, `fullscreen`, `gear`, and `folder`.

### Seamless Terrain Tiles (Periodic Harmonic Synthesis)
Generated with `periodic_noise(size=512, seed, octaves=5)` using integer-cycle 2D trigonometric harmonics over `[0, 2π)` so left/right and top/bottom edges wrap toroidally:

| Asset | Seed | Dimensions | Format | Palette |
|---|---|---|---|---|
| `gravel.webp` | `401` (+`502` fine) | 512×512 | WebP (q=86, method=6) | Cool/warm grey crushed aggregate (`#6E737A`–`#B2B6BC`) |
| `dirt.webp` | `402` (+`503` fine) | 512×512 | WebP (q=86, method=6) | Warm earthy ochre/terracotta (`#8A5630`–`#C68852`) |
| `snow-tile.webp` | `403` (+`504` fine) | 512×512 | WebP (q=86, method=6) | Crisp powder snow (`#DCEAF8`–`#FCFEFF`) |

---

## 2. Verification & Compression Checks

All 14 assets in `app/public/art/manifest.json` were verified after final encoding:

- **Total bundle size:** `1,463,470` bytes (`1,429.2 KiB`) across 14 files (`app-icon.png` is `1,061.0 KiB` 1024×1024 master; runtime web assets total `368.2 KiB`).
- **Offline decode check:** Every entry in `manifest.json` decodes with exact matching `width`, `height`, and `bytes`.
- **Border clear-center check:** `border.png` inner `[96..1104, 96..754]` alpha channel `max = 0`, `mean = 0.0`.
- **Atlas crop check:** All 8 frames in `icons.png` have `edge_bleed_px = 0` on all 4 cell borders and `1,397–3,406` opaque pixels inside their `128×128` cells.
- **Seamless tile wrap check (RGB 0–255):**
  - `gravel.webp`: Left-Right mean diff `1.15` (max `7`), Top-Bottom mean diff `1.20` (max `6`)
  - `dirt.webp`: Left-Right mean diff `0.80` (max `4`), Top-Bottom mean diff `0.78` (max `5`)
  - `snow-tile.webp`: Left-Right mean diff `0.65` (max `5`), Top-Bottom mean diff `0.40` (max `3`)

---

## 3. Procedural WebAudio (`app/src/media/audio.ts`)

- **Zero external audio files:** 100% synthesized at runtime via `AudioContext` oscillators and gain envelopes.
- **Channels:** `master` → `music` (warm marimba-style triangle/sine loop) + `sfx` (`crush`, `dump`, `clunk`, `chime`, `thud`, `click`, `win`, and idempotent `engine` hum).
- **Mute & Anti-stacking guarantees:**
  - `setMuted(true)` zeroes `master`, `music`, and `sfx` channel gains, stops any active engine oscillator, and blocks new tone scheduling.
  - Repeated `startMusic()` calls across scene/site visits are idempotent and never stack intervals or duplicate oscillators.
  - `dispose()` stops music and engine oscillators, clears timers, disconnects all tracked nodes, and closes owned `AudioContext`.
