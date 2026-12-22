const { test } = require('node:test');
const assert = require('node:assert/strict');
const { host } = require('./support/host.cjs');
const { shouldShowOnReturn } = require('../dist/model');

test('break threshold includes the boundary and handles clock rollback', () => {
  const start = Date.parse('2026-12-22T10:00:00Z');
  assert.equal(shouldShowOnReturn(new Date(start).toISOString(), undefined, start + 120 * 60_000 - 1, 120), false);
  assert.equal(shouldShowOnReturn(new Date(start).toISOString(), undefined, start + 120 * 60_000, 120), true);
  assert.equal(shouldShowOnReturn(new Date(start).toISOString(), start + 1, start, 0), false);
});

test('a reopen after a break shows the old checkpoint before recording current activity', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-22T10:00:00Z') });
  const first = host();
  await first.start();
  first.inputs.push('Continue this goal');
  await first.command('save');
  await first.stop();
  t.mock.timers.tick(121 * 60_000);
  const second = host(first.data);
  await second.start();
  assert.equal(second.panels.length, 1);
  assert.match(second.panels[0].webview.html, /Continue this goal/);
  await second.stop();
  t.mock.timers.tick(1000);
  const third = host(first.data);
  await third.start();
  assert.equal(third.panels.length, 0, 'a quick reopen does not repeat the card');
  await third.stop();
});

test('autoShow off and branch isolation suppress the automatic card', async t => {
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: Date.parse('2026-12-22T10:00:00Z') });
  const first = host();
  await first.start();
  first.inputs.push('Main goal');
  await first.command('save');
  await first.stop();
  t.mock.timers.tick(121 * 60_000);
  const second = host(first.data);
  second.config.set('autoShow', false);
  await second.start();
  assert.equal(second.panels.length, 0);
  await second.command('open');
  assert.equal(second.panels.length, 1, 'manual Open still works');
  await second.stop();
  const third = host(first.data);
  third.config.set('breakMinutes', 0);
  third.repo.state.HEAD.name = 'feature';
  await third.start();
  assert.equal(third.panels.length, 0);
  await third.stop();
});
