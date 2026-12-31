import { ipcRenderer } from 'electron';

// Hands the main process's request, and the port to answer on, over to the page.
ipcRenderer.on('light', (e, ask) => window.postMessage(ask, '*', e.ports));
