import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_EXTENSIONS, unsupportedExtensions } from '../src/shared/extensionlist.js';

test('only listed extensions are supported; anything else is picked out to unload', () => {
  for (const id of SUPPORTED_EXTENSIONS.keys()) assert.match(id, /^[a-p]{32}$/);
  const lastpass = { id: 'hdokiejnpimakedhajhdlcegeplioahd', name: 'LastPass' };
  const other = { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Something else' };
  assert.deepEqual(unsupportedExtensions([lastpass, other]), [other]);
  assert.deepEqual(unsupportedExtensions([]), []);
});
