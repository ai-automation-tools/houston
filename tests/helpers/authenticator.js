// A software passkey for tests: makes the registration and assertion responses a browser's
// navigator.credentials would return (as toJSON() shapes them), with a P-256 key and "none"
// attestation, so the remote window's server is tested against the real WebAuthn checks.
import { createHash, generateKeyPairSync, randomBytes, sign } from 'node:crypto';

const b64u = (/** @type {Uint8Array} */ b) => Buffer.from(b).toString('base64url');
const sha256 = (/** @type {Uint8Array | string} */ b) => createHash('sha256').update(b).digest();

/** Just enough CBOR for a COSE key and an attestation object: maps, ints, byte and text strings. @param {unknown} v @returns {Buffer} */
function cbor(v) {
  /** @param {number} major @param {number} n */
  const head = (major, n) => {
    if (n < 24) return Buffer.from([(major << 5) | n]);
    if (n < 256) return Buffer.from([(major << 5) | 24, n]);
    return Buffer.from([(major << 5) | 25, n >> 8, n & 255]);
  };
  if (typeof v === 'number') return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === 'string') { const b = Buffer.from(v, 'utf8'); return Buffer.concat([head(3, b.length), b]); }
  if (v instanceof Uint8Array) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error('cbor: unsupported value');
}

/** @param {{ uv?: boolean }} [opts] */
export function softAuthenticator({ uv = true } = {}) {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const jwk = publicKey.export({ format: 'jwk' });
  const cose = cbor(new Map(/** @type {[number, unknown][]} */ ([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(/** @type {string} */ (jwk.x), 'base64url')], [-3, Buffer.from(/** @type {string} */ (jwk.y), 'base64url')]])));
  const credId = randomBytes(16);
  let counter = 0;
  const flags = 0x01 | (uv ? 0x04 : 0);
  const count = () => { const b = Buffer.alloc(4); b.writeUInt32BE(counter); return b; };

  return {
    id: b64u(credId),
    /** @param {{ challenge: string, origin: string, rpId: string }} o */
    register({ challenge, origin, rpId }) {
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.create', challenge, origin, crossOrigin: false }));
      const len = Buffer.alloc(2);
      len.writeUInt16BE(credId.length);
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags | 0x40]), count(), Buffer.alloc(16), len, credId, cose]);
      const attestationObject = cbor(new Map(/** @type {[string, unknown][]} */ ([['fmt', 'none'], ['attStmt', new Map()], ['authData', authData]])));
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ['internal'] } };
    },
    /** @param {{ challenge: string, origin: string, rpId: string }} o */
    assert({ challenge, origin, rpId }) {
      counter += 1;
      const clientDataJSON = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge, origin, crossOrigin: false }));
      const authData = Buffer.concat([sha256(rpId), Buffer.from([flags]), count()]);
      const signature = sign('sha256', Buffer.concat([authData, sha256(clientDataJSON)]), privateKey);
      return { id: b64u(credId), rawId: b64u(credId), type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authData), signature: b64u(signature) } };
    },
  };
}
