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
- **`.github/workflows/build-apk.yml`:** Builds and signs release `Filmsammlung.apk` (`:app:assembleRelease`) and signed `Filmsammlung-release.aab` (`:app:bundleRelease`) exclusively in `Filmsammlung/Filmsammlung-app` when `UPLOAD_KEYSTORE_BASE64`, `UPLOAD_STORE_PASSWORD`, `UPLOAD_KEY_ALIAS`, and `UPLOAD_KEY_PASSWORD` are configured; skips cleanly instead of publishing unsigned or debug APKs if secrets are missing.
- **`.github/workflows/build-exe.yml`:** Builds Windows NSIS installer `Filmsammlung-Setup.exe` + `Filmsammlung-Setup.exe.sha256` (x64; unsigned by default with SmartScreen/Defender warning, or signed + RFC 3161 timestamped when optional `WINDOWS_CSC_*` PFX secrets or `AZURE_TS_*` / `AZURE_*` Azure Trusted Signing secrets are configured). See `desktop/windows/README.md`.
- **`.github/workflows/build-appimage.yml`:** Builds x86_64 `Filmsammlung-x86_64.AppImage` and verifies squashfs payload + offline WASM integrity. See `desktop/linux/README.md`.

## Sideload APK Updates & Same-Keystore Requirement
- Android APK builds include an opt-in sideload update checker (`ApkUpdateManager` + `ApkUpdateMetadata` + `AndroidUpdateBridge`, hidden on Web/PWA, Apple PWA, Windows `.exe`, and Linux `.AppImage`).
- Release metadata contract (`filmsammlung-update.json` or GitHub Releases API) must come from allowlisted HTTPS hosts (`github.com`, `api.github.com`, `objects.githubusercontent.com`, `release-assets.githubusercontent.com`, `filmsammlung.github.io`) and include `versionCode`, `apkUrl`, and a 64-character hex `sha256` checksum. Updates missing metadata or failing SHA-256 verification are refused.
- Downloaded APKs are staged only in app-private `cacheDir/apk_updates/`, exposed strictly via `androidx.core.content.FileProvider` (`@xml/apk_update_paths`, `${applicationId}.fileprovider`, `FLAG_GRANT_READ_URI_PERMISSION`), and require `REQUEST_INSTALL_PACKAGES` ("Install unknown apps") before launching the Android package installer.
- **Same-Keystore Requirement:** Before launching the installer, `ApkUpdateManager` compares the downloaded APK's signing certificate SHA-256 digest against the installed app's certificate. Always sign updates with the **same keystore** used for the installed build (do not rotate keys across sideload releases), otherwise Android rejects in-place updates and `ApkUpdateManager` blocks installation to protect local user data.
- **Automatic Version Increment (`1.0` -> `1.1` -> `1.2`...):** `.github/scripts/resolve-next-version.mjs` inspects existing GitHub Releases (`filmsammlung-update.json` / tags) and automatically increments `versionCode` by `+1` and `versionName` (`1.x`) by `+1` minor version via `-PAPP_VERSION_CODE` / `-PAPP_VERSION_NAME` during CI release builds (`build-apk.yml`, `build-exe.yml`, `build-appimage.yml`).

## License
Distributed under the MIT License. See `LICENSE` for details. Movie metadata provided by [TMDB](https://www.themoviedb.org/).

