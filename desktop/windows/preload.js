// Minimal sandboxed preload for Filmsammlung Windows desktop wrapper.
// Keeps Node.js APIs completely isolated from the renderer process.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('FilmsammlungDesktop', {
    platform: 'windows'
});
