# Mighty Builders Construction — Release & Qualification Evidence

This document defines the fail-closed release qualification protocol and required evidence for **Mighty Builders Construction** across both **standalone web** (`dist/`) and **Tauri v2 Windows native** targets.

## 1. Fail-Closed Automated Gate (Standalone Web / Production Bundle)

Run against the production Vite build (`vite build` + `vite preview`):

```bash
cd app
npm ci
npm test
npm run build
npx playwright test --config=playwright.config.ts
```

### Mandatory Pass Criteria (Fail-Closed)
Every check below must pass with **0 skipped tests**, **0 retries**, **0 console/page errors**, and **0 shortcuts**:

| Suite | Coverage | Fail-Closed Condition |
|---|---|---|
| `tests/navigation.spec.ts` | Title, About credit line, Town Map, all 5 sites, Reset, Back to Map, 1280×800 & 800×600 | Any missing route, >1 `<canvas>`, overlapping buttons, or console/page error |
| `tests/playthrough.spec.ts` | All **10** combinations (`quarry`, `road`, `skyline`, `snow`, `gold` × `keyboard`, `pointer`) | Any skipped combination, premature win on partial progress, missing badge/star, or duplicate certificate (`count !== 1`) |
| `tests/persistence.spec.ts` | 4-profile isolation, 5th-profile rejection, `page.reload()`, settings persistence, malformed/newer save safety | Any lost progress/certificate on reload, cross-profile leakage, or crash on corrupt save |
| `tests/offline.spec.ts` | Route interception (`**/*`) + `context.setOffline(true)` | Any request outside `127.0.0.1`/`localhost` (excluding `data:`/`blob:`) or offline runtime failure |
| `tests/performance.spec.ts` | Sustained 3D driving on `Low` quality (`requestAnimationFrame` sampling) | Average FPS `< 45` on `Low` quality |
| `tests/export.spec.ts` | Browser fallback without `__TAURI_INTERNALS__`, Certificate **Download PNG** | Empty file, invalid PNG magic header (`89 50 4E 47 0D 0A 1A 0A`), or invalid `IHDR` dimensions |

---

## 2. Windows Native (Tauri v2) Verification Evidence

After the harness builds the Windows installer (`msi` / `nsis` `.exe`) from the integrated repository:

| Check | Procedure | Required Evidence | Status |
|---|---|---|---|
| **Windows Install** | Run the generated Windows installer on a clean Windows 10/11 host or VM | Installer exit code `0`, Start Menu / Desktop shortcut created, custom app icon visible | Pending harness Windows build |
| **Window & Menu** | Launch installed app | Opens to Title screen in a resizable `1280×800` window with clean menu and working fullscreen toggle | Pending harness Windows build |
| **Offline Native Run** | Disconnect network adapter / enable Airplane Mode, launch app, play a site | Zero network calls, all local art/audio/3D assets load, full site completion works | Pending harness Windows build |
| **Documents PNG Export** | Earn a certificate and click **Download PNG** + **Open certificate folder** | Valid non-empty `.png` written only inside the designated `Documents` subfolder; folder opens in Explorer | Pending harness Windows build |
| **App Restart Persistence** | Close the app completely, relaunch, select profile, open Town Map | Saved progress, completion badge, earned star, and certificate persist across restart | Pending harness Windows build |

---

## 3. Standalone Web & Harness Platform Artifacts

The harness publishes both the standalone web bundle and multi-platform Tauri v2 CI artifacts from the integrated commit:

- **Standalone Web (`here.now`)**: Built from `app/dist/` with `__TAURI_INTERNALS__` absent; verified by `tests/offline.spec.ts` and `tests/export.spec.ts`.
- **5-Platform CI Artifacts (GitHub Actions)**:
  - Windows (`x86_64-pc-windows-msvc` — `.msi` / `-setup.exe`)
  - macOS Apple Silicon (`aarch64-apple-darwin` — `.dmg` / `.app`)
  - macOS Intel (`x86_64-apple-darwin` — `.dmg` / `.app`)
  - Linux (`x86_64-unknown-linux-gnu` — `.AppImage` / `.deb`)
  - Standalone Web (`dist/` bundle)

---

## 4. Acceptance Matrix Traceability (Slices 1–12)

- **1–2 (Composition, Engine, Input, Quality)**: Verified by `navigation.spec.ts`, `performance.spec.ts`, and `drivers.ts` keyboard/pointer dual-input coverage.
- **3 (Profiles & Saves)**: Verified by `persistence.spec.ts` (4 profiles, 5th rejected, reload survival, corrupt/newer payload resilience) and `playthrough.spec.ts` (no duplicate awards).
- **4 (Offline Art & Audio)**: Verified by `offline.spec.ts` (zero external CDN/font/Colab requests).
- **5 (Title, Map, HUD, Controls)**: Verified by `navigation.spec.ts` (credit line, 1280×800 + 800×600 non-overlap, reset button, badges/stars).
- **6–10 (5 Job Sites)**: Verified by `playthrough.spec.ts` across all 10 `(site × inputMode)` pairs without shortcuts.
- **11 (Certificates & Packaging)**: Verified by `export.spec.ts` (PNG signature + `IHDR` validation in browser mode) and Section 2 Windows native checklist.
- **12 (Integrated Playtests & Release Evidence)**: This suite (`playwright.config.ts`, `tests/*.ts`, `tests/release.md`).
