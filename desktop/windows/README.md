# Filmsammlung Desktop Wrapper — Windows (`.exe`)

Self-contained Windows desktop packaging configuration for **Filmsammlung** (`com.filmsammlung.chvklm`), wrapping the canonical App PWA bundle (`filmsammlung.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`) inside a sandboxed Electron shell with a fixed `app://filmsammlung.local` origin (persisting `localStorage` and `IndexedDB` across launches and serving `zxing_reader.wasm` as `application/wasm`).

## Packaging & Signing Choices

- **Default Target (`portable` -> `Filmsammlung-Portable.exe`):** Produces a single standalone `x64` Windows executable with no admin elevation required (`requestedExecutionLevel: "asInvoker"`), matching privacy-by-design local storage without system-wide installer footprint.
- **Optional Installer Target (`nsis` -> `Filmsammlung-Setup.exe`):** Run `npm run build:nsis` if a per-user/per-machine NSIS wizard with Start Menu and Desktop shortcuts is desired instead of the portable binary. (MSI via WiX is intentionally omitted to avoid extra WiX Toolset dependencies in CI.)
- **Code Signing Policy:**
  - Executable icons and version metadata are embedded via `signAndEditExecutable: true` without committing any private certificates (`*.pfx`, `*.p12`, `*.key`) to Git.
  - Authenticode signing in `.github/workflows/build-exe.yml` is strictly opt-in via GitHub Actions Secrets (`WINDOWS_CSC_LINK` base64 `.pfx`/`.p12` + `WINDOWS_CSC_KEY_PASSWORD`). When those secrets are absent, CI produces an unsigned `Filmsammlung-Portable.exe`.

## Local Build

```bash
cd desktop/windows
npm install --no-audit --no-fund
npm run build
```

Output is written to `desktop/windows/dist/Filmsammlung-Portable.exe` (gitignored).
