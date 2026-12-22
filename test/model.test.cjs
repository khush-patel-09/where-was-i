const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowedPath, appendPlace, escapeHtml, isPlace } = require('../dist/model');

const place = { project: 'file:///project', branch: 'main', note: 'Continue tests', savedAt: '2026-12-22T12:00:00Z', changedFiles: ['src/main.ts'], location: { path: 'src/main.ts', line: 4, character: 2 } };

test('history changes only the matching project and branch', () => {
  const otherBranch = { ...place, branch: 'feature' };
  const otherProject = { ...place, project: 'file:///other' };
  const replacement = { ...place, note: 'Updated goal' };
  assert.deepEqual(appendPlace([place, otherBranch, otherProject], replacement), [otherBranch, otherProject, place, replacement]);
});

test('credential locations and traversal never enter a snapshot', () => {
  for (const path of ['.env', '.env.local', 'config/.env.production', '.aws/credentials', '.ssh/id_rsa', 'private.key', 'cert.pem', '../outside', 'src/../../outside', 'C:\\secret', '/absolute', 'src\\..\\secret']) {
    assert.equal(allowedPath(path), false, path);
  }
  assert.equal(allowedPath('src/main.ts'), true);
});

test('untrusted notes and filenames are escaped for the card', () => {
  assert.equal(escapeHtml('<img src="x" onerror=\'alert(1)\'> &'), '&lt;img src=&quot;x&quot; onerror=&#39;alert(1)&#39;&gt; &amp;');
});

test('invalid persisted data is rejected before navigation', () => {
  assert.equal(isPlace(place), true);
  for (const value of [null, {}, { ...place, location: null }, { ...place, savedAt: 'bad date' }, { ...place, changedFiles: ['../escape'] }, { ...place, location: { ...place.location, line: -1 } }]) {
    assert.equal(isPlace(value), false);
  }
});
