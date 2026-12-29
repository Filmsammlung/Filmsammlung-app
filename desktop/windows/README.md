# Filmsammlung Desktop Wrapper — Windows Installer (`Filmsammlung-Setup.exe`)

Self-contained Windows desktop packaging configuration for **Filmsammlung** (`com.filmsammlung.chvklm`), wrapping the canonical App PWA bundle (`filmsammlung.html`, `manifest.webmanifest`, `sw.js`, `css/`, `js/`, `icons/`) inside a sandboxed Electron shell with:

- **Persistent AppData & Origin:** Runs on `app://filmsammlung.local` with pinned persistent `userData` (`%APPDATA%\Filmsammlung`) so `localStorage` and `IndexedDB` survive restarts and upgrades.
- **Worker Auth & API Bridge:** Maps `Origin` strictly for the four trusted `*.luca-mathias.workers.dev` hosts (`https://filmsammlung.local` allowlist parity) so account login (`/auth/login`), registration, recovery, cloud sync, TMDB, DoesTheDogDie, and translation work with `webSecurity: true` enabled.
- **Offline Barcode WASM:** Serves `zxing_reader.wasm` (`958,792` bytes, verified SHA-256) as `application/wasm`.
- **NSIS Installer (`Filmsammlung-Setup.exe`):** Interactive per-user installer (optional machine-wide elevation) with Start Menu & optional Desktop shortcuts, clean uninstaller (preserving user data on upgrade/uninstall), and `filmsammlung://` deep-link protocol registration.

## Packaging & Code Signing Policy

- **Default Target (`nsis` -> `Filmsammlung-Setup.exe`):** Uses `electron-builder` NSIS x64 (`oneClick: false`, `perMachine: false`, `allowToChangeInstallationDirectory: true`).
- **Executable Metadata & Signing Config:**
  - `desktop/windows/package.json` keeps `signAndEditExecutable: true` and `signtoolOptions` (`signingHashAlgorithms: ["sha256"]`, default RFC 3161 timestamp server `http://timestamp.digicert.com`) without committing any private certificates (`*.pfx`, `*.p12`, `*.key`) to Git.
  - Android keystore secrets (`UPLOAD_*`) are **never** used or referenced by the Windows build workflow.
- **Optional CI Signing (`.github/workflows/build-exe.yml`):**
  - When no Windows signing secrets are set, CI succeeds and produces an **unsigned** `Filmsammlung-Setup.exe`, emitting an explicit Defender/SmartScreen warning in the job summary/log.
  - When secrets for either option below are partially set or invalid (bad base64, wrong password, missing timestamp/signature on either `Filmsammlung.exe` or `Filmsammlung-Setup.exe`), CI fails immediately rather than silently shipping an unverified binary.
  - Both the packaged app executable (`dist/win-unpacked/Filmsammlung.exe`) and the final NSIS installer (`dist/Filmsammlung-Setup.exe`) are signed with RFC 3161 timestamping and checked via `Get-AuthenticodeSignature`.
  - Release runs and workflow artifacts also publish `Filmsammlung-Setup.exe.sha256` alongside `Filmsammlung-Setup.exe` (separate from the GitHub Actions artifact `.zip` hash).

### Required GitHub Actions Secrets (Configure One Signing Method)

#### Option A: PFX / PKCS#12 Certificate (`signtool`)
- `WINDOWS_CSC_LINK`: Base64-encoded `.pfx` / `.p12` code-signing certificate (or an `https://` URL).
- `WINDOWS_CSC_KEY_PASSWORD`: Password unlocking the `.pfx` / `.p12` private key.
- `WINDOWS_CSC_TIMESTAMP_URL` *(optional)*: Custom RFC 3161 timestamp server URL (defaults to `http://timestamp.digicert.com`).

#### Option B: Cloud Signing (Azure Trusted Signing / Artifact Signing)
- `AZURE_TS_ENDPOINT`: Regional Azure Trusted Signing URI (e.g. `https://eus.codesigning.azure.net/` or `https://weu.codesigning.azure.net/`).
- `AZURE_TS_ACCOUNT_NAME`: Azure Trusted Signing account name.
- `AZURE_TS_CERT_PROFILE`: Certificate profile name configured in Azure.
- `AZURE_TS_PUBLISHER_NAME`: Exact Subject Common Name (`CN`) of the Azure certificate profile.
- `AZURE_TS_TIMESTAMP_URL` *(optional)*: Custom RFC 3161 timestamp server URL (defaults to `http://timestamp.acs.microsoft.com`).
- Authentication secrets (configure **either** OIDC **or** Service Principal):
  - **GitHub OIDC (recommended):** `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_SUBSCRIPTION_ID` (leave `AZURE_CLIENT_SECRET` unset; uses workflow `id-token: write` + federated credentials).
  - **Service Principal:** `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`.

### Local Self-Signed Certificate (No Registration, 100% Offline & Free)

If you do not want to register with Azure or pay a commercial Certificate Authority, you can create a self-signed code-signing certificate for free—either directly inside **GitHub Codespaces** (Linux/OpenSSL) or on a **Windows PC** (PowerShell).

#### Option 1: In GitHub Codespaces (Linux Terminal)

If you do all your development in GitHub / Codespaces, run these commands directly in the Codespaces bash terminal:

```bash
# 1. Set your secret password
PW="ChooseAStrongPassword123"

# 2. Generate a 4096-bit self-signed code-signing certificate (5 years validity)
openssl req -x509 -newkey rsa:4096 -keyout /tmp/key.pem -out /tmp/cert.pem -sha256 -days 1825 -nodes \
  -subj "/CN=Filmsammlung/O=Filmsammlung" \
  -addext "keyUsage = critical, digitalSignature" \
  -addext "extendedKeyUsage = codeSigning"

# 3. Export to PKCS#12 (.pfx)
openssl pkcs12 -export -out /tmp/filmsammlung-codesign.pfx -inkey /tmp/key.pem -in /tmp/cert.pem -password "pass:${PW}"
rm -f /tmp/key.pem /tmp/cert.pem

# 4. Print the single-line base64 string to paste into GitHub Secrets
base64 -w 0 /tmp/filmsammlung-codesign.pfx
echo ""
```

In GitHub (`Filmsammlung/Filmsammlung-app` -> **Settings -> Secrets and variables -> Actions**):
- Set `WINDOWS_CSC_LINK`: The base64 output printed above.
- Set `WINDOWS_CSC_KEY_PASSWORD`: The password you chose for `PW`.

Clean up the temporary PFX file in Codespaces:
```bash
rm -f /tmp/filmsammlung-codesign.pfx
```

From now on, whenever `build-exe.yml` runs in GitHub Actions, it automatically builds, signs, and timestamps the Windows installer using this certificate on GitHub's Windows runner.

#### Option 2: On a Windows PC (PowerShell)

##### 1. Generate & Export Self-Signed Certificate in PowerShell
```powershell
# Create code-signing cert in your personal certificate store
$cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=Filmsammlung, O=Filmsammlung" -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddYears(5) -KeySpec Signature

# Export to a local .pfx with private key
$pw = Read-Host "Set PFX password" -AsSecureString
Export-PfxCertificate -Cert $cert -FilePath "$env:USERPROFILE\filmsammlung-codesign.pfx" -Password $pw
```

##### 2. Trust the Certificate on Your PC (One-Time)
To make Windows Defender and SmartScreen recognise your publisher without "Unknown Publisher" warnings on your own machine:
```powershell
# Install the certificate into Trusted Root Certification Authorities (requires admin)
Import-Certificate -FilePath "$env:USERPROFILE\filmsammlung-codesign.pfx" -CertStoreLocation Cert:\LocalMachine\Root
```

##### 3. Build & Sign Completely Locally
```powershell
cd desktop\windows
npm install --no-audit --no-fund

# Set signing environment variables for electron-builder
$env:CSC_LINK = "$env:USERPROFILE\filmsammlung-codesign.pfx"
$env:CSC_KEY_PASSWORD = "your-password-here"

npm run build
```
Output: `desktop/windows/dist/Filmsammlung-Setup.exe` (signed with your local certificate and RFC 3161 timestamp).

##### 4. Optional: Use Local PFX in GitHub Actions
If you want GitHub Actions CI to sign automatically with this same certificate:
```powershell
# Copy single-line base64 to clipboard
[Convert]::ToBase64String([IO.File]::ReadAllBytes("$env:USERPROFILE\filmsammlung-codesign.pfx")) | Set-Clipboard
```
Paste this into GitHub Secret `WINDOWS_CSC_LINK` and your password into `WINDOWS_CSC_KEY_PASSWORD`.

### No Signing Cert (Completely Unsigned)

- If you don't even want a local certificate, leave all signing variables and secrets unset.
- Local `npm run build` will produce an unsigned `Filmsammlung-Setup.exe`.
- When running an unsigned `.exe` on Windows, SmartScreen shows "Windows protected your PC" -> click **More info** -> **Run anyway**.

## Local Build (Quick Reference)

```bash
cd desktop/windows
npm install --no-audit --no-fund
npm run build
```

Output is written to `desktop/windows/dist/Filmsammlung-Setup.exe` (gitignored).

