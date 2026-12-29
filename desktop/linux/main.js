const { app, BrowserWindow, Menu, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'filmsammlung.local';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const WEB_ROOT = path.join(__dirname, 'web-dist');

// YouTube rejects embedded players (Error 153) when Referer is missing or uses app://filmsammlung.local.
const YOUTUBE_EMBED_ORIGIN = 'https://filmsammlung.github.io';
const YOUTUBE_EMBED_REFERER = `${YOUTUBE_EMBED_ORIGIN}/`;
const YOUTUBE_EMBED_HOSTS = new Set([
    'www.youtube-nocookie.com',
    'youtube-nocookie.com',
    'www.youtube.com',
    'youtube.com'
]);
const YOUTUBE_EMBED_URL_FILTERS = Array.from(YOUTUBE_EMBED_HOSTS, (host) => `https://${host}/*`);

const MIME_TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.webmanifest': 'application/manifest+json; charset=utf-8',
    '.wasm': 'application/wasm',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.txt': 'text/plain; charset=utf-8'
};

protocol.registerSchemesAsPrivileged([
    {
        scheme: APP_SCHEME,
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            allowServiceWorkers: false
        }
    }
]);

function resolveSafeWebPath(requestUrl) {
    let parsed;
    try {
        parsed = new URL(requestUrl);
    } catch {
        return null;
    }
    if (parsed.protocol !== `${APP_SCHEME}:` || parsed.hostname !== APP_HOST) {
        return null;
    }
    let relPath = decodeURIComponent(parsed.pathname || '/');
    if (relPath === '/' || relPath === '' || relPath === '/index.html') {
        relPath = '/filmsammlung.html';
    }
    const normalized = path.normalize(relPath).replace(/^([/\\])+/, '');
    const candidate = path.resolve(WEB_ROOT, normalized);
    if (candidate !== WEB_ROOT && !candidate.startsWith(WEB_ROOT + path.sep)) {
        return null;
    }
    return candidate;
}

function findHeaderKey(headers, targetLowerName) {
    if (!headers || typeof headers !== 'object') return null;
    return Object.keys(headers).find((k) => k.toLowerCase() === targetLowerName) || null;
}

function isYouTubeEmbedUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return u.protocol === 'https:' && YOUTUBE_EMBED_HOSTS.has(u.hostname.toLowerCase());
    } catch {
        return false;
    }
}

function registerYouTubeRefererBridge() {
    session.defaultSession.webRequest.onBeforeSendHeaders(
        { urls: YOUTUBE_EMBED_URL_FILTERS },
        (details, callback) => {
            if (!isYouTubeEmbedUrl(details.url)) {
                callback({ requestHeaders: details.requestHeaders });
                return;
            }
            const requestHeaders = { ...(details.requestHeaders || {}) };
            const originKey = findHeaderKey(requestHeaders, 'origin');
            const currentOrigin = originKey ? String(requestHeaders[originKey] || '').trim() : '';
            const refererKey = findHeaderKey(requestHeaders, 'referer');
            const currentReferer = refererKey ? String(requestHeaders[refererKey] || '').trim() : '';
            const initiator = String(details.initiator || '').trim();
            const isAppInitiated = currentReferer.startsWith(APP_ORIGIN)
                || (!currentReferer && (initiator === APP_ORIGIN || details.resourceType === 'subFrame'));
            if (isAppInitiated) {
                if (refererKey && refererKey !== 'Referer') {
                    delete requestHeaders[refererKey];
                }
                requestHeaders.Referer = YOUTUBE_EMBED_REFERER;
            }
            if (currentOrigin === APP_ORIGIN) {
                if (originKey && originKey !== 'Origin') {
                    delete requestHeaders[originKey];
                }
                requestHeaders.Origin = YOUTUBE_EMBED_ORIGIN;
            }
            callback({ requestHeaders });
        }
    );
}

function registerAppProtocol() {
    protocol.handle(APP_SCHEME, async (request) => {
        const filePath = resolveSafeWebPath(request.url);
        if (!filePath || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            return new Response('Not Found', {
                status: 404,
                headers: { 'Content-Type': 'text/plain; charset=utf-8' }
            });
        }
        const ext = path.extname(filePath).toLowerCase();
        const mime = MIME_TYPES[ext] || 'application/octet-stream';
        const data = await fs.promises.readFile(filePath);
        return new Response(data, {
            status: 200,
            headers: {
                'Content-Type': mime,
                'X-Content-Type-Options': 'nosniff',
                'Referrer-Policy': 'strict-origin-when-cross-origin'
            }
        });
    });
}

function isSafeExternalUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return u.protocol === 'https:' || u.protocol === 'http:';
    } catch {
        return false;
    }
}

function createMainWindow() {
    const win = new BrowserWindow({
        width: 1280,
        height: 860,
        minWidth: 380,
        minHeight: 540,
        title: 'Filmsammlung',
        icon: path.join(WEB_ROOT, 'icons', 'icon-512.png'),
        autoHideMenuBar: true,
        backgroundColor: '#0f172a',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            sandbox: true,
            webSecurity: true,
            allowRunningInsecureContent: false
        }
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
        if (isSafeExternalUrl(url)) {
            shell.openExternal(url);
        }
        return { action: 'deny' };
    });

    win.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith(`${APP_ORIGIN}/`)) {
            event.preventDefault();
            if (isSafeExternalUrl(url)) {
                shell.openExternal(url);
            }
        }
    });

    win.webContents.on('before-input-event', (event, input) => {
        if ((input.control || input.meta) && !input.alt && !input.shift && String(input.key || '').toLowerCase() === 'p' && input.type === 'keyDown') {
            event.preventDefault();
            win.webContents.executeJavaScript('if (typeof window.print === "function") window.print();').catch(() => {});
        }
    });

    win.loadURL(`${APP_ORIGIN}/filmsammlung.html`);
}

app.setName('filmsammlung');

app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerAppProtocol();
    registerYouTubeRefererBridge();

    session.defaultSession.setPermissionRequestHandler((webContents, permission, callback) => {
        const url = webContents?.getURL() || '';
        const allowed = url.startsWith(`${APP_ORIGIN}/`) && (permission === 'media' || permission === 'clipboard-sanitized-write');
        callback(allowed);
    });

    createMainWindow();

    app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) {
            createMainWindow();
        }
    });
});

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
        app.quit();
    }
});
