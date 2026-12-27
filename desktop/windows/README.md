# Filmsammlung Desktop Wrapper — Windows Installer (`Filmsammlung-Setup.exe`)

Self-contained Windows desktop packaging configuration for **Filmsammlung** (`com.filmsammlung.chvklm`), wrapping the canonical App PWA bundle (`filmsammlung.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`) inside a sandboxed Electron shell with:

- **Persistent AppData & Origin:** Runs on `app://filmsammlung.local` with pinned persistent `userData` (`%APPDATA%\Filmsammlung`) so `localStorage` and `IndexedDB` survive restarts and upgrades.
- **Worker Auth & API Bridge:** Maps `Origin` strictly for the four trusted `*.luca-mathias.workers.dev` hosts (`https://filmsammlung.local` allowlist parity) so account login (`/auth/login`), registration, recovery, cloud sync, TMDB, DoesTheDogDie, and translation work with `webSecurity: true` enabled.
- **Offline Barcode WASM:** Serves `zxing_reader.wasm` (`958,792` bytes, verified SHA-256) as `application/wasm`.
- **NSIS Installer (`Filmsammlung-Setup.exe`):** Interactive per-user installer (optional machine-wide elevation) with Start Menu & optional Desktop shortcuts, clean uninstaller (preserving user data on upgrade/uninstall), and `filmsammlung://` deep-link protocol registration.

## Packaging & Signing Policy

- **Default Target (`nsis` -> `Filmsammlung-Setup.exe`):** Uses `electron-builder` NSIS x64 (`oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true`).
- **Code Signing:**
  - Executable icons, shortcuts, and version metadata are embedded via `signAndEditExecutable: true` without committing any private certificates (`*.pfx`, `*.p12`, `*.key`) to Git.
  - Authenticode signing in `.github/workflows/build-exe.yml` is strictly opt-in via GitHub Actions Secrets (`WINDOWS_CSC_LINK` base64 `.pfx`/`.p12` + `WINDOWS_CSC_KEY_PASSWORD`). When those secrets are absent, CI produces an unsigned `Filmsammlung-Setup.exe`.

## Local Build

```bash
cd desktop/windows
npm install --no-audit --no-fund
npm run build
```

Output is written to `desktop/windows/dist/Filmsammlung-Setup.exe` (gitignored).
