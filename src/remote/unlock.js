// The remote window's unlock page (ADR-007): pair this device with the PC's one-time code and a
// new passkey, or unlock it with the passkey it has. The browser's own WebAuthn calls; the PC
// checks every answer. Text only through textContent.

const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
const status = $('unlock-status');
const error = $('unlock-error');

/** @param {string} url @param {unknown} body */
async function post(url, body) {
  const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data?.error ?? `HTTP ${r.status}`);
  return data;
}

/** What went wrong with a passkey prompt, in words. @param {unknown} err */
function passkeyError(err) {
  const name = err instanceof Error ? err.name : '';
  if (name === 'NotAllowedError') return 'The passkey prompt was cancelled or timed out. Try again.';
  if (name === 'SecurityError') return "This page's address doesn't match the PC's host name in Settings › Remote.";
  if (name === 'InvalidStateError') return 'This device already has a passkey for Houston. Revoke the old device on the PC, then pair again.';
  return err instanceof Error ? err.message : String(err);
}

const supported = typeof PublicKeyCredential !== 'undefined'
  && typeof PublicKeyCredential.parseCreationOptionsFromJSON === 'function'
  && typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function';

async function pair(/** @type {SubmitEvent} */ e) {
  e.preventDefault();
  error.textContent = '';
  const form = /** @type {HTMLFormElement} */ (e.target);
  const data = new FormData(form);
  const btn = /** @type {HTMLButtonElement} */ (form.querySelector('button'));
  btn.disabled = true;
  try {
    const { pending, options } = await post('/api/pair/options', { code: data.get('code'), name: data.get('name') });
    status.textContent = 'Make a passkey for Houston on this device…';
    let credential;
    try {
      credential = /** @type {PublicKeyCredential} */ (await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options) }));
    } catch (err) {
      throw new Error(passkeyError(err));
    }
    await post('/api/pair/verify', { pending, response: credential.toJSON() });
    location.assign('/index.html');
  } catch (err) {
    error.textContent = err instanceof Error ? err.message : String(err);
    status.textContent = 'Not paired.';
  } finally {
    btn.disabled = false;
  }
}

async function unlock() {
  error.textContent = '';
  const btn = /** @type {HTMLButtonElement} */ ($('unlock-btn'));
  btn.disabled = true;
  try {
    const options = await post('/api/unlock/options', {});
    let credential;
    try {
      credential = /** @type {PublicKeyCredential} */ (await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options) }));
    } catch (err) {
      throw new Error(passkeyError(err));
    }
    await post('/api/unlock/verify', { response: credential.toJSON() });
    location.assign('/index.html');
  } catch (err) {
    error.textContent = err instanceof Error ? err.message : String(err);
  } finally {
    btn.disabled = false;
  }
}

async function main() {
  if (!supported) {
    status.textContent = "This browser can't use passkeys here. Update it, or use another browser.";
    return;
  }
  /** @type {{ paired: boolean, unlocked: boolean, name: string | null }} */
  let s;
  try {
    const r = await fetch('/api/state');
    if (!r.ok) throw new Error(r.status === 403 ? 'The PC refused this device. Check the host name and Tailscale login in Settings › Remote.' : `HTTP ${r.status}`);
    s = await r.json();
  } catch (err) {
    status.textContent = err instanceof Error ? err.message : String(err);
    return;
  }
  if (s.unlocked) { location.assign('/index.html'); return; }
  if (s.paired) {
    status.textContent = 'Locked.';
    $('unlock-who').textContent = `This is ${s.name}.`;
    $('unlock-box').hidden = false;
    $('unlock-btn').addEventListener('click', unlock);
    return;
  }
  status.textContent = 'This device is not paired.';
  $('pair-form').hidden = false;
  $('pair-form').addEventListener('submit', pair);
}

main();
