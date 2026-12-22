const { test } = require('node:test');
const assert = require('node:assert/strict');
const { host } = require('./support/host.cjs');

test('autosave batches edits, preserves the note, and stores only the edit location', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  await h.start();
  h.inputs.push('Finish the parser');
  await h.command('save');
  const cards = h.panels.length;
  h.edit(12);
  h.edit(16);
  assert.equal(h.places()[0].location.line, 3);
  t.mock.timers.tick(1500);
  await h.command('open');
  assert.equal(h.places().at(-1).location.line, 16);
  assert.equal(h.places().at(-1).note, 'Finish the parser');
  assert.equal(h.places().at(-1).source, 'auto');
  assert.equal(h.panels.length, cards + 1, 'only the explicit Open command displays a card');
  assert.doesNotMatch(JSON.stringify(h.places()), /test edit/);
  await h.stop();
});

test('pending saves respect disabled autosave and sensitive paths', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  await h.start();
  h.edit();
  h.config.set('autoSave', false);
  h.events.config.fire({ affectsConfiguration: () => true });
  t.mock.timers.tick(1500);
  await h.command('open');
  assert.equal(h.places().length, 0);
  h.config.set('autoSave', true);
  h.edit(1, '/project/.env');
  await h.stop();
  assert.equal(h.places().length, 0);
});

test('shutdown flushes pending edits; branch switches never misattribute them', async () => {
  const h = host();
  await h.start();
  h.edit(23);
  h.repo.state.HEAD.name = 'feature';
  h.events.save.fire({});
  await h.command('open');
  assert.equal(h.places().length, 0);
  h.edit(30);
  await h.stop();
  assert.equal(h.places()[0].branch, 'feature');
  assert.equal(h.places()[0].location.line, 30);
});

test('delete all cancels pending autosaves instead of recreating deleted data', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = host();
  await h.start();
  h.edit(20);
  h.inputs.push('Delete all');
  await h.command('deleteAll');
  t.mock.timers.tick(1500);
  await h.stop();
  assert.equal(h.data.size, 0);
});

test('a manual save consumes older queued edits without creating a stale autosave afterward', async () => {
  const h = host();
  await h.start();
  h.edit(21);
  h.inputs.push('Manual checkpoint includes this edit');
  await h.command('save');
  await h.stop();
  assert.equal(h.places().length, 1);
  assert.equal(h.places()[0].source, 'manual');
  assert.equal(h.places()[0].location.line, 21);
});
