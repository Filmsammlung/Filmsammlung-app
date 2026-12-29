import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveNextVersion, readGradleDefaults } from './resolve-next-version.mjs';

test('starts at Gradle defaults when no releases exist yet', () => {
    const res = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        refType: 'branch',
        refName: 'main',
        commitSha: 'sha111',
        releases: [],
        latestManifest: null
    });
    assert.deepEqual(res, {
        versionCode: 1,
        versionName: '1.0',
        semver: '1.0.0',
        releaseTag: 'latest'
    });
});

test('auto-increments from 1.0 (versionCode 1) to 1.1 (versionCode 2), then 1.2 (versionCode 3)', () => {
    const v2 = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        commitSha: 'sha222',
        releases: [{ tag_name: 'latest', body: 'versionCode: 1', manifest: { versionCode: 1, versionName: '1.0' } }],
        latestManifest: { versionCode: 1, versionName: '1.0' }
    });
    assert.deepEqual(v2, {
        versionCode: 2,
        versionName: '1.1',
        semver: '1.1.0',
        releaseTag: 'latest'
    });

    const v3 = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        commitSha: 'sha333',
        releases: [{ tag_name: 'latest', manifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' } }],
        latestManifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' }
    });
    assert.deepEqual(v3, {
        versionCode: 3,
        versionName: '1.2',
        semver: '1.2.0',
        releaseTag: 'latest'
    });
});

test('keeps 1.x numbering past 1.9 -> 1.10', () => {
    const res = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        commitSha: 'sha10',
        releases: [{ tag_name: 'latest', manifest: { versionCode: 10, versionName: '1.9', commitSha: 'sha9' } }],
        latestManifest: { versionCode: 10, versionName: '1.9', commitSha: 'sha9' }
    });
    assert.deepEqual(res, {
        versionCode: 11,
        versionName: '1.10',
        semver: '1.10.0',
        releaseTag: 'latest'
    });
});

test('reuses same-commit version across sibling workflows, but bumps on explicit workflow_dispatch flag', () => {
    const reused = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        eventName: 'push',
        commitSha: 'sha222',
        bumpOnSameCommit: false,
        releases: [{ tag_name: 'latest', manifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' } }],
        latestManifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' }
    });
    assert.equal(reused.versionCode, 2);
    assert.equal(reused.versionName, '1.1');

    const bumped = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        eventName: 'workflow_dispatch',
        commitSha: 'sha222',
        bumpOnSameCommit: true,
        releases: [{ tag_name: 'latest', manifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' } }],
        latestManifest: { versionCode: 2, versionName: '1.1', commitSha: 'sha222' }
    });
    assert.equal(bumped.versionCode, 3);
    assert.equal(bumped.versionName, '1.2');
});

test('respects v1.x git tags while ensuring monotonic versionCode', () => {
    const res = resolveNextVersion({
        baseVersionCode: 1,
        baseVersionName: '1.0',
        refType: 'tag',
        refName: 'v1.4',
        commitSha: 'sha444',
        releases: [{ tag_name: 'latest', manifest: { versionCode: 4, versionName: '1.3', commitSha: 'sha333' } }],
        latestManifest: { versionCode: 4, versionName: '1.3', commitSha: 'sha333' }
    });
    assert.deepEqual(res, {
        versionCode: 5,
        versionName: '1.4',
        semver: '1.4.0',
        releaseTag: 'v1.4'
    });
});

test('readGradleDefaults still parses app/build.gradle.kts fallback literals', () => {
    const rootDefaults = readGradleDefaults('app/build.gradle.kts');
    const repoDefaults = readGradleDefaults('repos/filmsammlung-app/app/build.gradle.kts');
    assert.deepEqual(rootDefaults, { versionCode: 1, versionName: '1.0' });
    assert.deepEqual(repoDefaults, { versionCode: 1, versionName: '1.0' });
});
