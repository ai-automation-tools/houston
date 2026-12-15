// Loaded before app.js on the remote window's page (page.js): window.acc over HTTP, and a class
// the stylesheet uses to hide what only works on the PC.
import { remoteApi } from './acc.js';

/** @type {any} */ (window).acc = remoteApi();
document.documentElement.classList.add('remote');
