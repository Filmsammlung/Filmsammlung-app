// Minimal sandboxed preload for Filmsammlung Linux AppImage wrapper.
// Keeps Node.js APIs completely isolated from the renderer process.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('FilmsammlungDesktop', {
    platform: 'linux'
});
