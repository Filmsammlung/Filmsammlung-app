# Filmsammlung Desktop Wrapper — Linux (`x86_64 AppImage`)

Self-contained Linux `x86_64` AppImage packaging configuration for **Filmsammlung** (`com.filmsammlung.chvklm`), wrapping the canonical App PWA bundle (`filmsammlung.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`) inside a sandboxed Electron shell with a fixed `app://filmsammlung.local` origin.

## Offline & Privacy-by-Design Guarantees

- **Offline WASM Barcode Scanner:** `stage-web.mjs` copies `js/vendor/zxing_reader.wasm` from canonical root and enforces exact byte size (`958,792`) and SHA-256 (`98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1`) before packaging. `main.js` serves `.wasm` with `Content-Type: application/wasm`.
- **Zero Telemetry / Local-First Storage:** No analytics SDKs, no crash reporters, no auto-updater network pings, and no third-party tracking backends.
- **Sandboxed Renderer:** `nodeIntegration: false`, `contextIsolation: true`, `sandbox: true`, `webSecurity: true`, and external links open strictly in the user's system browser via `shell.openExternal`.

## Local Build

```bash
cd desktop/linux
npm install --no-audit --no-fund
npm run build
```

Output is written to `desktop/linux/dist/Filmsammlung-x86_64.AppImage` (gitignored).
