# Filmsammlung App (`com.filmsammlung.chvklm`)

Public multi-platform build & CI repository for **Filmsammlung** (`com.filmsammlung.chvklm`), synced from the private controller repository `KronkDeHonk/Filmsammlung`.

## Overview
- **Package / App ID:** `com.filmsammlung.chvklm`
- **Offline Web & Desktop Assets:** Android APK/AAB (`syncWebAssets` in `app/build.gradle.kts`), Windows NSIS installer (`desktop/windows/stage-web.mjs`), and Linux `AppImage` (`desktop/linux/stage-web.mjs`) all stage directly at build time from the canonical root web files (`filmsammlung.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`). `app/src/main/assets/` is intentionally absent.
- **Barcode Scanning:** Android uses native ML Kit (`play-services-code-scanner`, zero `CAMERA` permission in `AndroidManifest.xml`) plus offline `js/vendor/zxing_reader.wasm`; desktop builds serve offline `js/vendor/zxing_reader.wasm` (`958,792` bytes, SHA-256 `98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1`) with `application/wasm`.
- **Companion Web/PWA & Portal:** Hosted at `https://filmsammlung.github.io` (`/app/` and `/portal/`) from `Filmsammlung/filmsammlung.github.io`.

## Local Verification & Build
```bash
# Verify package identity, asset integrity, desktop wrappers, WASM checksum, and workflow SHA pins
node .github/scripts/verify-app-parity.mjs

# Android: run JVM unit / Robolectric tests and build debug APK
chmod +x gradlew
./gradlew :app:testDebugUnitTest :app:assembleDebug

# Windows NSIS installer (on Windows x64)
cd desktop/windows && npm install --no-audit --no-fund && npm run build

# Linux x86_64 AppImage (on Linux x64)
cd desktop/linux && npm install --no-audit --no-fund && npm run build
```

## CI Workflows
- **`.github/workflows/android-e2e.yml`:** Runs static parity/syntax checks, JVM unit tests, and builds `app-debug.apk` (runs instrumentation tests if `app/src/androidTest/` is present). Generates an ephemeral debug keystore when none exists.
- **`.github/workflows/build-apk.yml`:** Builds `Filmsammlung.apk` and (when upload keystore secrets are configured) signed `Filmsammlung-release.aab`.
- **`.github/workflows/build-exe.yml`:** Builds Windows NSIS installer `Filmsammlung-Setup.exe` (x64, unsigned by default or signed only when optional `WINDOWS_CSC_LINK` / `WINDOWS_CSC_KEY_PASSWORD` secrets are configured). See `desktop/windows/README.md`.
- **`.github/workflows/build-appimage.yml`:** Builds x86_64 `Filmsammlung-x86_64.AppImage` and verifies squashfs payload + offline WASM integrity. See `desktop/linux/README.md`.

## License
Distributed under the MIT License. See `LICENSE` for details. Movie metadata provided by [TMDB](https://www.themoviedb.org/).

