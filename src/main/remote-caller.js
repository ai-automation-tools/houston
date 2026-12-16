// Which paired device a handler is running for, when the remote window called it (ADR-007, R4). The
// remote server runs each call inside `remoteCaller.run(deviceName, ...)`; a handler that tells the
// Core who answered (approvals.decide) reads it with `remoteVia()`. A call from the PC's own window
// runs outside it, so it reads null. No Electron imports, so the tests use it as-is.

import { AsyncLocalStorage } from 'node:async_hooks';

/** @type {AsyncLocalStorage<string>} */
export const remoteCaller = new AsyncLocalStorage();

/** The calling device's name, or null at the PC. */
export const remoteVia = () => remoteCaller.getStore() ?? null;
