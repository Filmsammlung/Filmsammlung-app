#!/usr/bin/env node
// Resolves the next monotonic Android versionCode (+1) and 1.x versionName (1.0 -> 1.1 -> 1.2 ...)
// using existing GitHub Releases / filmsammlung-update.json metadata plus app/build.gradle.kts defaults.

import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

export function parseVersion1x(raw) {
    const cleaned = String(raw || '').trim().replace(/^v/i, '');
    const m = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
    if (!m) return null;
    return {
        major: Number.parseInt(m[1], 10),
        minor: Number.parseInt(m[2] ?? '0', 10),
        patch: Number.parseInt(m[3] ?? '0', 10)
    };
}

export function formatSemver(raw) {
    const parsed = parseVersion1x(raw);
    if (!parsed) return '1.0.0';
    return `${parsed.major}.${parsed.minor}.${parsed.patch}`;
}

export function extractVersionCodeFromBody(body) {
    const m = String(body || '').match(/\bversion[_ -]?code\s*[:=]\s*([0-9]{1,9})\b/i);
    if (!m) return 0;
    const n = Number.parseInt(m[1], 10);
    return Number.isFinite(n) && n > 0 ? n : 0;
}

export function readGradleDefaults(gradlePath = 'app/build.gradle.kts') {
    const text = fs.readFileSync(gradlePath, 'utf8');
    const codeMatch = text.match(/^\s*versionCode\s*=\s*[^\n]*?(\d+)\s*$/m);
    const nameMatch = text.match(/^\s*versionName\s*=\s*[^\n]*?"([^"]+)"\s*$/m);
    const versionCode = codeMatch ? Number.parseInt(codeMatch[1], 10) : 1;
    const versionName = nameMatch ? nameMatch[1].trim() : '1.0';
    return {
        versionCode: Number.isFinite(versionCode) && versionCode > 0 ? versionCode : 1,
        versionName: versionName || '1.0'
    };
}

export function resolveNextVersion({
    baseVersionCode = 1,
    baseVersionName = '1.0',
    refType = 'branch',
    refName = 'main',
    eventName = 'push',
    commitSha = '',
    bumpOnSameCommit = false,
    releases = [],
    latestManifest = null
} = {}) {
    const safeBaseCode = Number.isFinite(baseVersionCode) && baseVersionCode > 0 ? baseVersionCode : 1;
    const baseParsed = parseVersion1x(baseVersionName) || { major: 1, minor: 0, patch: 0 };
    const safeBaseName = `${baseParsed.major}.${baseParsed.minor}`;

    let maxPublishedCode = 0;
    let maxPublishedMinor = -1;
    let matchingTagRelease = null;

    if (latestManifest && typeof latestManifest === 'object') {
        const mc = Number(latestManifest.versionCode) || 0;
        if (mc > maxPublishedCode) maxPublishedCode = mc;
        const mp = parseVersion1x(latestManifest.versionName);
        if (mp && mp.major === baseParsed.major && mp.minor > maxPublishedMinor) {
            maxPublishedMinor = mp.minor;
        }
    }

    for (const rel of Array.isArray(releases) ? releases : []) {
        if (!rel || typeof rel !== 'object' || rel.draft) continue;
        const tag = String(rel.tag_name || '').trim();
        const bodyCode = extractVersionCodeFromBody(rel.body);
        const manifestCode = Number(rel.manifest?.versionCode) || 0;
        const relCode = Math.max(bodyCode, manifestCode);
        if (relCode > maxPublishedCode) maxPublishedCode = relCode;

        const tagVer = tag && tag !== 'latest' ? parseVersion1x(tag) : null;
        if (tagVer && tagVer.major === baseParsed.major && tagVer.minor > maxPublishedMinor) {
            maxPublishedMinor = tagVer.minor;
        }
        const manVer = parseVersion1x(rel.manifest?.versionName);
        if (manVer && manVer.major === baseParsed.major && manVer.minor > maxPublishedMinor) {
            maxPublishedMinor = manVer.minor;
        }
        if (refType === 'tag' && tag === refName) {
            matchingTagRelease = rel;
        }
    }

    if (refType === 'tag' && String(refName || '').trim()) {
        const cleanTag = String(refName).trim();
        const tagVer = parseVersion1x(cleanTag) || baseParsed;
        const tagNameFormatted = cleanTag.replace(/^v/i, '');
        if (
            matchingTagRelease?.manifest &&
            commitSha &&
            matchingTagRelease.manifest.commitSha === commitSha &&
            Number(matchingTagRelease.manifest.versionCode) > 0 &&
            !bumpOnSameCommit
        ) {
            const reusedCode = Number(matchingTagRelease.manifest.versionCode);
            const reusedName = String(matchingTagRelease.manifest.versionName || tagNameFormatted);
            return {
                versionCode: reusedCode,
                versionName: reusedName,
                semver: formatSemver(reusedName),
                releaseTag: cleanTag
            };
        }
        const nextCode = Math.max(safeBaseCode, maxPublishedCode + 1);
        const resolvedName = tagVer ? `${tagVer.major}.${tagVer.minor}` : tagNameFormatted;
        return {
            versionCode: nextCode,
            versionName: resolvedName,
            semver: formatSemver(resolvedName),
            releaseTag: cleanTag
        };
    }

    // Reuse the version already published for this exact commit (keeps APK / EXE / AppImage aligned).
    if (
        latestManifest &&
        commitSha &&
        latestManifest.commitSha === commitSha &&
        Number(latestManifest.versionCode) > 0 &&
        String(latestManifest.versionName || '').trim() &&
        !bumpOnSameCommit
    ) {
        const reusedCode = Number(latestManifest.versionCode);
        const reusedName = String(latestManifest.versionName).trim();
        return {
            versionCode: reusedCode,
            versionName: reusedName,
            semver: formatSemver(reusedName),
            releaseTag: 'latest'
        };
    }

    // No prior GitHub releases found yet: start cleanly with Gradle defaults (e.g. 1 / 1.0).
    if (maxPublishedCode === 0 && maxPublishedMinor < 0) {
        return {
            versionCode: safeBaseCode,
            versionName: safeBaseName,
            semver: formatSemver(safeBaseName),
            releaseTag: 'latest'
        };
    }

    // If app/build.gradle.kts was already manually bumped above all published releases, honor it.
    if (safeBaseCode > maxPublishedCode && baseParsed.minor > maxPublishedMinor) {
        return {
            versionCode: safeBaseCode,
            versionName: safeBaseName,
            semver: formatSemver(safeBaseName),
            releaseTag: 'latest'
        };
    }

    const nextCode = Math.max(safeBaseCode, maxPublishedCode + 1);
    const prevMinor = Math.max(0, maxPublishedMinor);
    const nextMinor = Math.max(prevMinor + 1, baseParsed.minor > prevMinor ? baseParsed.minor : prevMinor + 1);
    const nextName = `${baseParsed.major}.${nextMinor}`;

    return {
        versionCode: nextCode,
        versionName: nextName,
        semver: formatSemver(nextName),
        releaseTag: 'latest'
    };
}

function fetchJsonWithToken(url, token) {
    const headers = [
        '-fsSL',
        '-H', 'Accept: application/vnd.github+json',
        '-H', 'User-Agent: Filmsammlung-Release-Versioner'
    ];
    if (token) {
        headers.push('-H', `Authorization: Bearer ${token}`);
    }
    const raw = execFileSync('curl', [...headers, url], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    return JSON.parse(raw);
}

function fetchReleasesFromGitHub(repository, token) {
    if (!repository || !token) return { releases: [], latestManifest: null };
    try {
        const list = fetchJsonWithToken(
            `https://api.github.com/repos/${repository}/releases?per_page=30`,
            token
        );
        if (!Array.isArray(list)) return { releases: [], latestManifest: null };

        let latestManifest = null;
        for (const rel of list) {
            if (!rel || rel.draft) continue;
            const assets = Array.isArray(rel.assets) ? rel.assets : [];
            const manAsset = assets.find(
                (a) => a && (a.name === 'filmsammlung-update.json' || a.name === 'update.json')
            );
            if (manAsset?.url) {
                try {
                    const raw = execFileSync(
                        'curl',
                        [
                            '-fsSL',
                            '-H', 'Accept: application/octet-stream',
                            '-H', `Authorization: Bearer ${token}`,
                            '-H', 'User-Agent: Filmsammlung-Release-Versioner',
                            manAsset.url
                        ],
                        { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }
                    );
                    rel.manifest = JSON.parse(raw);
                    if (rel.tag_name === 'latest' || !latestManifest) {
                        latestManifest = rel.manifest;
                    }
                } catch {
                    // Best-effort asset download; fall back to release body / tag metadata.
                }
            }
        }
        return { releases: list, latestManifest };
    } catch {
        return { releases: [], latestManifest: null };
    }
}

function main() {
    const argv = process.argv.slice(2);
    const bumpOnSameCommit = argv.includes('--bump-on-same-commit');
    const defaults = readGradleDefaults(process.env.GRADLE_FILE || 'app/build.gradle.kts');

    const repository = (process.env.GITHUB_REPOSITORY || '').trim();
    const token = (process.env.GH_TOKEN || process.env.GITHUB_TOKEN || '').trim();
    const refType = (process.env.GITHUB_REF_TYPE || 'branch').trim();
    const refName = (process.env.GITHUB_REF_NAME || 'main').trim();
    const eventName = (process.env.GITHUB_EVENT_NAME || 'push').trim();
    const commitSha = (process.env.GITHUB_SHA || '').trim();

    const { releases, latestManifest } =
        eventName === 'pull_request'
            ? { releases: [], latestManifest: null }
            : fetchReleasesFromGitHub(repository, token);

    const resolved = resolveNextVersion({
        baseVersionCode: defaults.versionCode,
        baseVersionName: defaults.versionName,
        refType,
        refName,
        eventName,
        commitSha,
        bumpOnSameCommit: bumpOnSameCommit && eventName === 'workflow_dispatch',
        releases,
        latestManifest
    });

    const outPath = process.env.GITHUB_OUTPUT;
    if (outPath) {
        fs.appendFileSync(
            outPath,
            `version_code=${resolved.versionCode}\n` +
            `version_name=${resolved.versionName}\n` +
            `semver=${resolved.semver}\n` +
            `release_tag=${resolved.releaseTag}\n`,
            'utf8'
        );
    }

    process.stdout.write(JSON.stringify(resolved) + '\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    main();
}
