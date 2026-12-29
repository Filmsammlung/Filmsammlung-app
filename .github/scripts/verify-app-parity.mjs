#!/usr/bin/env node
// Self-contained verifier for Filmsammlung/Filmsammlung-app (public Android build/CI repo).
// Runs with zero dependency on the private controller repo, github-pages/, or docs/.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..', '..');

const EXPECTED_PACKAGE = 'com.filmsammlung.chvklm';
const EXPECTED_WASM_SIZE = 958792;
const EXPECTED_WASM_SHA256 = '98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1';

const REQUIRED_PATHS = [
    'build.gradle.kts',
    'settings.gradle.kts',
    'gradle.properties',
    'gradlew',
    'gradle/libs.versions.toml',
    'gradle/wrapper/gradle-wrapper.jar',
    'gradle/wrapper/gradle-wrapper.properties',
    'app/build.gradle.kts',
    'app/proguard-rules.pro',
    'app/src/main/AndroidManifest.xml',
    'filmsammlung.html',
    'manifest.webmanifest',
    'sw.js',
    'css/style.css',
    'js/vendor/zxing-reader.js',
    'js/vendor/zxing_reader.wasm',
    'icons',
    '.github/workflows/build-apk.yml',
    '.github/workflows/android-e2e.yml',
    '.github/workflows/build-exe.yml',
    '.github/workflows/build-appimage.yml',
    'desktop/windows/package.json',
    'desktop/windows/assets/icon.ico',
    'desktop/windows/stage-web.mjs',
    'desktop/windows/main.js',
    'desktop/windows/preload.js',
    'desktop/windows/README.md',
    'desktop/linux/package.json',
    'desktop/linux/stage-web.mjs',
    'desktop/linux/main.js',
    'desktop/linux/preload.js',
    'desktop/linux/README.md'
];

function fail(msg) {
    console.error(`ERROR: ${msg}`);
    process.exit(1);
}

function walkFiles(dir, out = []) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        if (entry.name === '.git' || entry.name === '.gradle' || entry.name === 'build') continue;
        const full = path.join(dir, entry.name);
        if (entry.isSymbolicLink()) {
            fail(`Symbolic link is not allowed in public app repo: ${path.relative(REPO_ROOT, full)}`);
        }
        const rel = path.relative(REPO_ROOT, full).replace(/\\/g, '/');
        if (entry.isDirectory()) {
            if (rel === 'app/build') continue;
            if (/^desktop\/[^/]+\/(node_modules|dist|web-dist|target|AppDir|squashfs-root)$/.test(rel)) {
                fail(`Desktop build/cache directory must not be committed or staged: ${rel}`);
            }
            walkFiles(full, out);
        } else {
            out.push(full);
        }
    }
    return out;
}

for (const rel of REQUIRED_PATHS) {
    if (!fs.existsSync(path.join(REPO_ROOT, rel))) {
        fail(`Missing required file or directory: ${rel}`);
    }
}

if (fs.existsSync(path.join(REPO_ROOT, 'app', 'src', 'main', 'assets'))) {
    fail('Stale app/src/main/assets/ directory must not exist; syncWebAssets builds from root.');
}

const gradleText = fs.readFileSync(path.join(REPO_ROOT, 'app', 'build.gradle.kts'), 'utf8');
if (!gradleText.includes(`applicationId = "${EXPECTED_PACKAGE}"`)) {
    fail(`app/build.gradle.kts does not declare applicationId = "${EXPECTED_PACKAGE}"`);
}
if (!gradleText.includes(`namespace = "${EXPECTED_PACKAGE}"`)) {
    fail(`app/build.gradle.kts does not declare namespace = "${EXPECTED_PACKAGE}"`);
}

const manifestText = fs.readFileSync(path.join(REPO_ROOT, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
if (manifestText.includes('android.permission.CAMERA')) {
    fail('AndroidManifest.xml must not declare android.permission.CAMERA');
}

const allFiles = walkFiles(REPO_ROOT);
const forbiddenFileRe = /(^|\/)(google-services.*|.*firebase.*|.*firestore.*|debug\.keystore.*|local\.properties|\.env(\..*)?|\.dev\.vars.*)$|\.(jks|keystore|p12|pfx|pem|key|exe|msi|AppImage|asar)$/i;
const firebaseRefRe = /firebase|google-services|googleservices|googleServices|APPCHECK/i;
const codeRoots = ['build.gradle.kts', 'app/build.gradle.kts', 'gradle/libs.versions.toml', 'gradle.properties', 'app/src', 'desktop'];

for (const file of allFiles) {
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
    if (forbiddenFileRe.test(rel)) {
        fail(`Forbidden sensitive, binary, or Firebase file found: ${rel}`);
    }
    if (codeRoots.some((r) => rel === r || rel.startsWith(`${r}/`)) && !/\.(png|jpg|jpeg|webp|ico|jar|wasm)$/i.test(rel)) {
        const text = fs.readFileSync(file, 'utf8');
        if (rel.startsWith('app/src/') || rel === 'app/build.gradle.kts') {
            if (text.includes('com.example')) {
                fail(`Forbidden com.example scaffold found in: ${rel}`);
            }
        }
        if (firebaseRefRe.test(text)) {
            fail(`Residual Firebase/google-services reference found in: ${rel}`);
        }
    }
}

// Verify desktop wrapper configs (Windows NSIS installer & Linux AppImage)
for (const [target, expectedPlatformTarget] of [['windows', 'nsis'], ['linux', 'AppImage']]) {
    const pkgPath = path.join(REPO_ROOT, 'desktop', target, 'package.json');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    if (pkg.build?.appId !== EXPECTED_PACKAGE) {
        fail(`desktop/${target}/package.json build.appId != ${EXPECTED_PACKAGE}`);
    }
    const targets = target === 'windows' ? pkg.build?.win?.target : pkg.build?.linux?.target;
    if (!Array.isArray(targets) || !targets.some((t) => t?.target === expectedPlatformTarget)) {
        fail(`desktop/${target}/package.json missing ${expectedPlatformTarget} build target`);
    }

    const mainText = fs.readFileSync(path.join(REPO_ROOT, 'desktop', target, 'main.js'), 'utf8');
    for (const reqSnippet of ['nodeIntegration: false', 'contextIsolation: true', 'sandbox: true', 'webSecurity: true', 'application/wasm']) {
        if (!mainText.includes(reqSnippet)) {
            fail(`desktop/${target}/main.js missing security/WASM invariant: ${reqSnippet}`);
        }
    }

    if (target === 'windows') {
        if (pkg.build?.win?.icon !== 'assets/icon.ico') {
            fail('desktop/windows/package.json build.win.icon must be assets/icon.ico');
        }
        if (pkg.build?.nsis?.installerIcon !== 'assets/icon.ico' || pkg.build?.nsis?.uninstallerIcon !== 'assets/icon.ico') {
            fail('desktop/windows/package.json build.nsis.installerIcon and uninstallerIcon must be assets/icon.ico');
        }
        const icoBuf = fs.readFileSync(path.join(REPO_ROOT, 'desktop', 'windows', 'assets', 'icon.ico'));
        if (icoBuf.length < 22 || icoBuf.readUInt16LE(0) !== 0 || icoBuf.readUInt16LE(2) !== 1 || icoBuf.readUInt16LE(4) < 4) {
            fail('desktop/windows/assets/icon.ico must be a valid multi-resolution Windows ICO container');
        }
        if (pkg.build?.win?.signAndEditExecutable !== true) {
            fail('desktop/windows/package.json build.win.signAndEditExecutable must be true');
        }
        if (pkg.build?.nsis?.artifactName !== 'Filmsammlung-Setup.exe') {
            fail('desktop/windows/package.json build.nsis.artifactName must be Filmsammlung-Setup.exe');
        }
        const buildExeText = fs.readFileSync(path.join(REPO_ROOT, '.github', 'workflows', 'build-exe.yml'), 'utf8');
        for (const androidSecret of ['UPLOAD_KEYSTORE_BASE64', 'UPLOAD_STORE_PASSWORD', 'UPLOAD_KEY_ALIAS', 'UPLOAD_KEY_PASSWORD']) {
            if (buildExeText.includes(androidSecret)) {
                fail(`.github/workflows/build-exe.yml must not reference Android keystore secret ${androidSecret}`);
            }
        }
        const protocols = pkg.build?.protocols;
        if (!Array.isArray(protocols) || !protocols.some((p) => Array.isArray(p?.schemes) && p.schemes.includes('filmsammlung'))) {
            fail('desktop/windows/package.json missing build.protocols scheme filmsammlung');
        }
        for (const winSnippet of ['https://filmsammlung.local', 'userData', 'setAsDefaultProtocolClient']) {
            if (!mainText.includes(winSnippet)) {
                fail(`desktop/windows/main.js missing installer/login invariant: ${winSnippet}`);
            }
        }
    }

    const stageText = fs.readFileSync(path.join(REPO_ROOT, 'desktop', target, 'stage-web.mjs'), 'utf8');
    if (!stageText.includes(String(EXPECTED_WASM_SIZE)) || !stageText.includes(EXPECTED_WASM_SHA256)) {
        fail(`desktop/${target}/stage-web.mjs missing canonical WASM size/SHA-256 guard`);
    }
}

// Verify all GitHub Actions in .github/workflows/ are pinned to 40-char commit SHAs
const shaPinRe = /@[0-9a-f]{40}(\s|$|#)/;
const wfDir = path.join(REPO_ROOT, '.github', 'workflows');
for (const name of fs.readdirSync(wfDir).sort()) {
    if (!name.endsWith('.yml') && !name.endsWith('.yaml')) continue;
    const lines = fs.readFileSync(path.join(wfDir, name), 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
        if (/^\s*-?\s*uses:\s*/.test(line) && !shaPinRe.test(line)) {
            fail(`Unpinned GitHub Action in .github/workflows/${name}:${idx + 1}: ${line.trim()}`);
        }
    });
}

const wasmPath = path.join(REPO_ROOT, 'js', 'vendor', 'zxing_reader.wasm');
const wasmBuf = fs.readFileSync(wasmPath);
const wasmSha = crypto.createHash('sha256').update(wasmBuf).digest('hex');
if (wasmBuf.length !== EXPECTED_WASM_SIZE) {
    fail(`zxing_reader.wasm size ${wasmBuf.length} != ${EXPECTED_WASM_SIZE}`);
}
if (wasmSha !== EXPECTED_WASM_SHA256) {
    fail(`zxing_reader.wasm SHA-256 ${wasmSha} != ${EXPECTED_WASM_SHA256}`);
}

console.log(`OK: Filmsammlung-app verified (${allFiles.length} files, no symlinks, ${EXPECTED_PACKAGE}, Android + Windows + Linux desktop CI ready, no Firebase, no secrets, WASM ${wasmBuf.length} bytes).`);

