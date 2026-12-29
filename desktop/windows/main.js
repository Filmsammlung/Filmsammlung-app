const { app, BrowserWindow, Menu, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'filmsammlung.local';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const DEEP_LINK_SCHEME = 'filmsammlung';
const WEB_ROOT = path.join(__dirname, 'web-dist');

// Deployed Cloudflare Workers allow https://filmsammlung.local & https://filmsammlung.github.io.
// Bridge the custom Electron origin (app://filmsammlung.local) strictly for trusted worker hosts
// so login (/auth/login, /auth/register, /auth/recover, /auth/me), cloud sync, and metadata APIs succeed.
const WORKER_CORS_ORIGIN = 'https://filmsammlung.local';
const TRUSTED_WORKER_ORIGINS = new Set([
    'https://filmsammlung-db.luca-mathias.workers.dev',
    'https://tmdb.luca-mathias.workers.dev',
    'https://ddd-proxy.luca-mathias.workers.dev',
    'https://translate.luca-mathias.workers.dev'
]);
const TRUSTED_WORKER_URL_FILTERS = Array.from(TRUSTED_WORKER_ORIGINS, (origin) => `${origin}/*`);

// YouTube rejects embedded players (Error 153: "Video player configuration error") when the
// Referer header is omitted or uses a custom scheme like app://filmsammlung.local.
const YOUTUBE_EMBED_ORIGIN = 'https://filmsammlung.github.io';
const YOUTUBE_EMBED_REFERER = `${YOUTUBE_EMBED_ORIGIN}/`;
const YOUTUBE_EMBED_HOSTS = new Set([
    'www.youtube-nocookie.com',
    'youtube-nocookie.com',
    'www.youtube.com',
    'youtube.com'
]);
const YOUTUBE_EMBED_URL_FILTERS = Array.from(YOUTUBE_EMBED_HOSTS, (host) => `https://${host}/*`);
const COMBINED_BEFORE_SEND_FILTERS = [...TRUSTED_WORKER_URL_FILTERS, ...YOUTUBE_EMBED_URL_FILTERS];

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

let mainWindow = null;
let rendererReady = false;
let pendingDeepLink = extractDeepLinkFromArgv(process.argv);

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

// Pin persistent profile directory so auth sessions (localStorage/IndexedDB) survive restarts & upgrades.
app.setName('Filmsammlung');
app.setPath('userData', path.join(app.getPath('appData'), 'Filmsammlung'));
app.setAppUserModelId('com.filmsammlung.chvklm');

function isValidDeepLink(rawUrl) {
    if (!rawUrl || typeof rawUrl !== 'string') return false;
    try {
        const u = new URL(rawUrl.trim());
        return u.protocol === `${DEEP_LINK_SCHEME}:`;
    } catch {
        return false;
    }
}

function extractDeepLinkFromArgv(argv) {
    if (!Array.isArray(argv)) return null;
    for (const arg of argv) {
        if (typeof arg === 'string' && arg.trim().toLowerCase().startsWith(`${DEEP_LINK_SCHEME}://`) && isValidDeepLink(arg)) {
            return arg.trim();
        }
    }
    return null;
}

function findHeaderKey(headers, targetLowerName) {
    if (!headers || typeof headers !== 'object') return null;
    return Object.keys(headers).find((k) => k.toLowerCase() === targetLowerName) || null;
}

function isTrustedWorkerUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return u.protocol === 'https:' && TRUSTED_WORKER_ORIGINS.has(u.origin);
    } catch {
        return false;
    }
}

function isYouTubeEmbedUrl(rawUrl) {
    try {
        const u = new URL(rawUrl);
        return u.protocol === 'https:' && YOUTUBE_EMBED_HOSTS.has(u.hostname.toLowerCase());
    } catch {
        return false;
    }
}

function registerWorkerCorsBridge() {
    // Electron allows only one onBeforeSendHeaders listener per session; merge Worker + YouTube filters here.
    session.defaultSession.webRequest.onBeforeSendHeaders(
        { urls: COMBINED_BEFORE_SEND_FILTERS },
        (details, callback) => {
            const isWorker = isTrustedWorkerUrl(details.url);
            const isYouTube = !isWorker && isYouTubeEmbedUrl(details.url);
            if (!isWorker && !isYouTube) {
                callback({ requestHeaders: details.requestHeaders });
                return;
            }
            const requestHeaders = { ...(details.requestHeaders || {}) };
            const originKey = findHeaderKey(requestHeaders, 'origin');
            const currentOrigin = originKey ? String(requestHeaders[originKey] || '').trim() : '';
            const refererKey = findHeaderKey(requestHeaders, 'referer');
            const currentReferer = refererKey ? String(requestHeaders[refererKey] || '').trim() : '';
            const initiator = String(details.initiator || '').trim();

            if (isWorker) {
                if (currentOrigin === APP_ORIGIN || (!currentOrigin && initiator === APP_ORIGIN)) {
                    if (originKey && originKey !== 'Origin') {
                        delete requestHeaders[originKey];
                    }
                    requestHeaders.Origin = WORKER_CORS_ORIGIN;
                }
                if (currentReferer.startsWith(APP_ORIGIN)) {
                    if (refererKey && refererKey !== 'Referer') {
                        delete requestHeaders[refererKey];
                    }
                    requestHeaders.Referer = `${WORKER_CORS_ORIGIN}/`;
                }
            } else if (isYouTube) {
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
            }

            callback({ requestHeaders });
        }
    );

    session.defaultSession.webRequest.onHeadersReceived(
        { urls: TRUSTED_WORKER_URL_FILTERS },
        (details, callback) => {
            if (!isTrustedWorkerUrl(details.url)) {
                callback({ responseHeaders: details.responseHeaders });
                return;
            }
            const responseHeaders = { ...(details.responseHeaders || {}) };
            const acaoKey = findHeaderKey(responseHeaders, 'access-control-allow-origin');
            if (acaoKey) {
                const rawVal = responseHeaders[acaoKey];
                const vals = Array.isArray(rawVal) ? rawVal : [rawVal];
                if (vals.some((v) => String(v || '').trim() === WORKER_CORS_ORIGIN)) {
                    responseHeaders[acaoKey] = [APP_ORIGIN];
                }
            }
            callback({ responseHeaders });
        }
    );
}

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

function dispatchPendingDeepLink() {
    if (!mainWindow || mainWindow.isDestroyed() || !rendererReady || !pendingDeepLink) {
        return;
    }
    const payload = pendingDeepLink;
    pendingDeepLink = null;
    mainWindow.webContents.executeJavaScript(
        `window.handleIncomingInviteCode && window.handleIncomingInviteCode(${JSON.stringify(payload)});`
    ).catch(() => {});
}

function handleIncomingDeepLink(rawUrl) {
    if (!isValidDeepLink(rawUrl)) return;
    pendingDeepLink = rawUrl.trim();
    dispatchPendingDeepLink();
}

function focusMainWindow() {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
}

function createMainWindow() {
    rendererReady = false;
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
    mainWindow = win;

    win.on('closed', () => {
        if (mainWindow === win) {
            mainWindow = null;
            rendererReady = false;
        }
    });

    win.webContents.on('did-finish-load', () => {
        rendererReady = true;
        dispatchPendingDeepLink();
    });

    win.webContents.setWindowOpenHandler(({ url }) => {
        if (isValidDeepLink(url)) {
            handleIncomingDeepLink(url);
        } else if (isSafeExternalUrl(url)) {
            shell.openExternal(url);
        }
        return { action: 'deny' };
    });

    win.webContents.on('will-navigate', (event, url) => {
        if (!url.startsWith(`${APP_ORIGIN}/`)) {
            event.preventDefault();
            if (isValidDeepLink(url)) {
                handleIncomingDeepLink(url);
            } else if (isSafeExternalUrl(url)) {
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

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
    app.quit();
} else {
    app.on('second-instance', (_event, argv) => {
        const deepLink = extractDeepLinkFromArgv(argv);
        if (deepLink) {
            handleIncomingDeepLink(deepLink);
        }
        focusMainWindow();
    });

    app.whenReady().then(() => {
        if (process.defaultApp && process.argv.length >= 2) {
            app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
        } else {
            app.setAsDefaultProtocolClient(DEEP_LINK_SCHEME);
        }

        Menu.setApplicationMenu(null);
        registerAppProtocol();
        registerWorkerCorsBridge();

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
}
