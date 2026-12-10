import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SUPPORTED_EXTENSIONS, addedPermissions, extensionPermissions, permissionText, unsupportedExtensions } from '../src/shared/extensionlist.js';

test('only listed extensions are supported; anything else is picked out to unload', () => {
  for (const id of SUPPORTED_EXTENSIONS.keys()) assert.match(id, /^[a-p]{32}$/);
  const lastpass = { id: 'hdokiejnpimakedhajhdlcegeplioahd', name: 'LastPass' };
  const other = { id: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', name: 'Something else' };
  assert.deepEqual(unsupportedExtensions([lastpass, other]), [other]);
  assert.deepEqual(unsupportedExtensions([]), []);
});

test('an extension\'s permissions: APIs, hosts and content-script pages, sorted once; an update that adds any is caught (HOU-SEC-008)', () => {
  const v1 = { permissions: ['storage', 'tabs'], host_permissions: ['https://*.example.com/*'], content_scripts: [{ matches: ['https://*.example.com/*'] }], optional_permissions: ['history'] };
  assert.deepEqual(extensionPermissions(v1), ['https://*.example.com/*', 'storage', 'tabs']);
  assert.deepEqual(extensionPermissions({ permissions: 'nope', content_scripts: [{}] }), []);
  const v2 = { ...v1, host_permissions: ['<all_urls>'], permissions: ['storage', 'tabs', 'cookies'] };
  assert.deepEqual(addedPermissions(extensionPermissions(v1), extensionPermissions(v2)), ['<all_urls>', 'cookies']);
  assert.deepEqual(addedPermissions(extensionPermissions(v2), extensionPermissions(v1)), [], 'dropping a permission needs no consent');
  assert.equal(permissionText(['<all_urls>', 'https://a.com/*', 'cookies']), 'Read and change every site you visit\nRead and change https://a.com/*\nUse: cookies');
  assert.equal(permissionText([]), 'No special permissions');
});
