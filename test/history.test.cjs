const { test } = require('node:test');
const assert = require('node:assert/strict');
const { appendPlace, latestPlace } = require('../dist/model');
const { host } = require('./support/host.cjs');

function checkpoint(index, source = 'manual', branch = 'main') {
  const savedAt = new Date(Date.parse('2026-12-22T10:00:00Z') + index * 1000).toISOString();
  return { id: `id-${index}`, project: 'file:///project', branch, note: `Goal ${index}`, savedAt, createdAt: savedAt, source, changedFiles: [] };
}

test('history retains ten entries per branch without evicting other projects', () => {
  const other = { ...checkpoint(100), project: 'file:///other' };
  let places = [other, checkpoint(101, 'manual', 'feature')];
  for (let i = 0; i < 15; i++) places = appendPlace(places, checkpoint(i));
  assert.equal(places.length, 12);
  assert.equal(places.filter(p => p.project === 'file:///project' && p.branch === 'main').length, 10);
  assert.equal(latestPlace(places, 'file:///project', 'main').id, 'id-14');
  assert.ok(places.includes(other));
  assert.equal(places.some(p => p.id === 'id-4'), false);
});

test('autosaves coalesce for a minute without replacing manual entries', () => {
  let places = [checkpoint(0)];
  places = appendPlace(places, checkpoint(1, 'auto'));
  places = appendPlace(places, checkpoint(59, 'auto'));
  assert.equal(places.length, 2);
  assert.equal(places[1].id, 'id-1');
  assert.equal(places[1].note, 'Goal 59');
  places = appendPlace(places, checkpoint(61, 'auto'));
  assert.equal(places.length, 3);
  places = appendPlace(places, checkpoint(62));
  assert.equal(places.length, 4);
});

test('marking done keeps history but prevents older entries becoming current', () => {
  const places = [checkpoint(0), { ...checkpoint(1), done: true }];
  assert.equal(latestPlace(places, 'file:///project', 'main'), undefined);
  assert.equal(places.length, 2);
});

test('older prototype checkpoints migrate without losing notes or positions', async () => {
  const old = { ...checkpoint(0), location: { path: 'src/app.ts', line: 5, character: 1 } };
  delete old.id;
  delete old.createdAt;
  const h = host(new Map([['places.v1', [old]]]));
  await h.start();
  assert.ok(h.places()[0].id);
  assert.equal(h.places()[0].note, old.note);
  assert.deepEqual(h.places()[0].location, old.location);
  const id = h.places()[0].id;
  await h.stop();
  const reopened = host(h.data);
  await reopened.start();
  assert.equal(reopened.places()[0].id, id);
  await reopened.stop();
});

test('history is viewable, single deletion is confirmed, and latest falls back correctly', async () => {
  const h = host();
  await h.start();
  for (let i = 0; i < 12; i++) { h.inputs.push(`Goal ${i}`); await h.command('save'); }
  assert.equal(h.places().length, 10);
  assert.equal(h.places()[0].note, 'Goal 2');
  await h.command('history');
  assert.match(h.panels.at(-1).webview.html, /Goal 11/);
  assert.match(h.panels.at(-1).webview.html, /Delete checkpoint/);
  assert.doesNotMatch(h.panels.at(-1).webview.html, /Edit note/);
  h.panels.at(-1).receive({ action: 'delete' });
  await h.command('history');
  assert.equal(h.places().length, 10, 'cancel preserves the entry');
  h.inputs.push('Delete checkpoint');
  h.panels.at(-1).receive({ action: 'delete' });
  await h.command('open');
  assert.equal(h.places().length, 9);
  assert.match(h.panels.at(-1).webview.html, /Goal 10/);
  h.inputs.push('Delete all');
  await h.command('deleteAll');
  await h.stop();
  assert.equal(h.data.size, 0);
});

test('mark done cancels queued edits and survives restart without an automatic card', async () => {
  const h = host();
  await h.start();
  h.inputs.push('Finish this task');
  await h.command('save');
  h.edit(30);
  h.panels.at(-1).receive({ action: 'done' });
  await h.command('open');
  assert.equal(h.places().at(-1).done, true);
  assert.match(h.panels.at(-1).webview.html, /Leave a short note/);
  await h.stop();
  const reopened = host(h.data);
  reopened.config.set('breakMinutes', 0);
  await reopened.start();
  assert.equal(reopened.panels.length, 0);
  await reopened.command('history');
  assert.match(reopened.panels.at(-1).webview.html, /Finish this task/);
  assert.match(reopened.panels.at(-1).webview.html, /Done/);
  await reopened.stop();
});
