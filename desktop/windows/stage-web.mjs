#!/usr/bin/env node
// Stages canonical App PWA web assets from ../../ into gitignored ./web-dist/
// and enforces byte size + SHA-256 integrity of js/vendor/zxing_reader.wasm.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TARGET_ROOT = path.resolve(__dirname);
const APP_REPO_ROOT = path.resolve(__dirname, '..', '..');
const WEB_DIST = path.join(TARGET_ROOT, 'web-dist');

export const EXPECTED_WASM_SIZE = 958792;
export const EXPECTED_WASM_SHA256 = '98354cd653ca45dd875673c34ab4b0e995672f3eda758d6ab79a1ed8b77811f1';

const CANONICAL_FILES = ['filmsammlung.html', 'manifest.webmanifest', 'sw.js'];
const CANONICAL_DIRS = ['css', 'js', 'icons'];

function fail(msg) {
    console.error(`ERROR: ${msg}`);
    process.exit(1);
}

function verifyWasm(filePath, label) {
    if (!fs.existsSync(filePath)) {
        fail(`Missing WASM file at ${label}`);
    }
    const buf = fs.readFileSync(filePath);
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (buf.length !== EXPECTED_WASM_SIZE || sha !== EXPECTED_WASM_SHA256) {
        fail(`WASM integrity check failed at ${label}: size=${buf.length}, sha256=${sha}`);
    }
    return { size: buf.length, sha256: sha };
}

function copyTreeNoSymlinks(srcDir, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) {
            fail(`Symbolic link is forbidden: ${path.relative(APP_REPO_ROOT, path.join(srcDir, entry.name))}`);
        }
        const srcPath = path.join(srcDir, entry.name);
        const destPath = path.join(destDir, entry.name);
        if (entry.isDirectory()) {
            copyTreeNoSymlinks(srcPath, destPath);
        } else if (entry.isFile()) {
            fs.copyFileSync(srcPath, destPath);
        }
    }
}

function validateCanonicalSources() {
    for (const f of CANONICAL_FILES) {
        const p = path.join(APP_REPO_ROOT, f);
        if (!fs.existsSync(p) || fs.lstatSync(p).isSymbolicLink()) {
            fail(`Missing or symlinked canonical file: ${f}`);
        }
    }
    for (const d of CANONICAL_DIRS) {
        const p = path.join(APP_REPO_ROOT, d);
        if (!fs.existsSync(p) || fs.lstatSync(p).isSymbolicLink()) {
            fail(`Missing or symlinked canonical directory: ${d}`);
        }
    }
    return verifyWasm(path.join(APP_REPO_ROOT, 'js', 'vendor', 'zxing_reader.wasm'), 'js/vendor/zxing_reader.wasm');
}

const checkOnly = process.argv.includes('--check');
const srcWasm = validateCanonicalSources();

if (checkOnly) {
    console.log(`OK: Windows desktop canonical web inputs verified (WASM ${srcWasm.size} bytes).`);
    process.exit(0);
}

fs.rmSync(WEB_DIST, { recursive: true, force: true });
fs.mkdirSync(WEB_DIST, { recursive: true });

for (const f of CANONICAL_FILES) {
    fs.copyFileSync(path.join(APP_REPO_ROOT, f), path.join(WEB_DIST, f));
}
for (const d of CANONICAL_DIRS) {
    copyTreeNoSymlinks(path.join(APP_REPO_ROOT, d), path.join(WEB_DIST, d));
}

const stagedWasm = verifyWasm(path.join(WEB_DIST, 'js', 'vendor', 'zxing_reader.wasm'), 'desktop/windows/web-dist/js/vendor/zxing_reader.wasm');
console.log(`OK: Staged Windows desktop web-dist (${stagedWasm.size} bytes WASM verified).`);
