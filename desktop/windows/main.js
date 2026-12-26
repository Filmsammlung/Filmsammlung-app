const { app, BrowserWindow, Menu, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const APP_SCHEME = 'app';
const APP_HOST = 'filmsammlung.local';
const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`;
const WEB_ROOT = path.join(__dirname, 'web-dist');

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
                'X-Content-Type-Options': 'nosniff'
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

    win.loadURL(`${APP_ORIGIN}/filmsammlung.html`);
}

app.setAppUserModelId('com.filmsammlung.chvklm');

app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    registerAppProtocol();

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
