// Loaded before app.js on the remote window's page (page.js): window.acc over HTTP, and a class
// the stylesheet uses to hide what only works on the PC. The native menu and folder dialogs would
// open on the PC's screen, so the device answers those calls itself (R3).
import { remoteApi } from './acc.js';
import { htmlMenu } from './menu.js';
import { pickFolder } from './picker.js';

/** @type {any} */
const acc = remoteApi({
  local: {
    'menu:popup': htmlMenu,
    'workspace:pick': () => pickFolder(acc, 'Open a folder as a workspace'),
    'agents:pickFolder': () => pickFolder(acc, 'Choose the folder this agent may read and change'),
  },
});
/** @type {any} */ (window).acc = acc;
document.documentElement.classList.add('remote');
