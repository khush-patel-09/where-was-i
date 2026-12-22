const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

test('manual save survives reactivation, separates branches, navigates, and deletes', async t => {
  const commands = new Map();
  const data = new Map();
  const panels = [];
  const opened = [];
  const warnings = [];
  const disposable = { dispose() {} };
  const uri = path => ({ scheme: 'file', path, fsPath: path, toString: () => `file://${path}` });
  const folder = { name: 'Project', uri: uri('/project') };
  const repo = { rootUri: folder.uri, state: { HEAD: { name: 'main' }, workingTreeChanges: [{ uri: uri('/project/src/main.ts') }, { uri: uri('/project/.env') }], indexChanges: [], mergeChanges: [] } };
  let note = 'Finish <parser>';
  let confirm;
  let editorListener;
  let gitAvailable = true;
  let missingFile = false;
  class Position { constructor(line, character) { this.line = line; this.character = character; } }
  class Range { constructor(start, end) { this.start = start; this.end = end; } }
  const vscode = {
    env: {}, Position, Range,
    Uri: { joinPath: (root, path) => uri(`${root.path}/${path}`) },
    ViewColumn: { Beside: 2 }, StatusBarAlignment: { Left: 1 },
    extensions: { getExtension: () => gitAvailable ? ({ isActive: true, exports: { getAPI: () => ({ state: 'initialized', repositories: [repo] }) } }) : undefined },
    commands: { registerCommand: (name, handler) => { commands.set(name, handler); return disposable; } },
    workspace: {
      getConfiguration: () => ({ get: (_key, fallback) => fallback }),
      onDidChangeTextDocument: () => disposable,
      onDidSaveTextDocument: () => disposable,
      onDidChangeConfiguration: () => disposable,
      onDidChangeWorkspaceFolders: () => disposable,
      workspaceFolders: [folder], getWorkspaceFolder: () => folder,
      openTextDocument: async target => { if (missingFile) throw new Error('Missing'); opened.push(target.path); return { validatePosition: p => p }; }
    },
    window: {
      onDidChangeWindowState: () => disposable,
      onDidChangeTextEditorSelection: () => disposable,
      activeTextEditor: { document: { uri: uri('/project/src/main.ts') }, selection: { active: new Position(8, 3) } },
      onDidChangeActiveTextEditor: callback => { editorListener = callback; return disposable; },
      showInputBox: async () => note,
      showWarningMessage: async message => { warnings.push(message); return confirm; },
      showInformationMessage: async () => undefined,
      showErrorMessage: message => assert.fail(message),
      showTextDocument: async (doc, options) => { assert.equal(options.selection.start.line, 8); },
      createStatusBarItem: () => ({ ...disposable, show() {} }),
      createWebviewPanel: () => {
        const panel = { dispose() {}, onDidDispose() {}, webview: { html: '', onDidReceiveMessage(callback) { panel.receive = callback; } } };
        panels.push(panel); return panel;
      }
    }
  };
  const originalLoad = Module._load;
  Module._load = function (id, ...args) { return id === 'vscode' ? vscode : originalLoad.call(this, id, ...args); };
  let activate, deactivate;
  try { ({ activate, deactivate } = require('../dist/extension')); } finally { Module._load = originalLoad; }
  t.after(() => deactivate());
  const context = () => ({ subscriptions: [], globalState: {
    get: (key, fallback) => data.has(key) ? structuredClone(data.get(key)) : fallback,
    update: async (key, value) => value === undefined ? data.delete(key) : data.set(key, structuredClone(value))
  } });
  await activate(context());
  await commands.get('whereWasI.open')();
  assert.match(panels.at(-1).webview.html, /Leave a short note/);
  await commands.get('whereWasI.save')();
  const saved = data.get('places.v1')[0];
  assert.equal(saved.note, note);
  assert.deepEqual(saved.changedFiles, ['src/main.ts']);
  assert.equal(saved.location.line, 8);
  assert.match(panels.at(-1).webview.html, /Finish &lt;parser&gt;/);
  assert.doesNotMatch(JSON.stringify(data.get('places.v1')), /\.env/);

  await deactivate();
  await activate(context());
  await commands.get('whereWasI.open')();
  assert.match(panels.at(-1).webview.html, /Finish &lt;parser&gt;/);
  panels.at(-1).receive({ action: 'resume' });
  await new Promise(setImmediate);
  assert.deepEqual(opened, ['/project/src/main.ts']);
  missingFile = true;
  panels.at(-1).receive({ action: 'resume' });
  await new Promise(setImmediate);
  assert.match(warnings.pop(), /may have moved/);
  missingFile = false;

  repo.state.HEAD.name = 'feature';
  await commands.get('whereWasI.open')();
  assert.match(panels.at(-1).webview.html, /Leave a short note/);
  // Saving from the card retains the last editor when the webview has focus.
  vscode.window.activeTextEditor = undefined;
  editorListener(undefined);
  note = 'Feature goal';
  await commands.get('whereWasI.save')();
  assert.equal(data.get('places.v1').length, 2);
  assert.equal(data.get('places.v1')[1].location.line, 8);
  note = undefined;
  await commands.get('whereWasI.save')();
  assert.equal(data.get('places.v1').length, 2);
  await commands.get('whereWasI.deleteAll')();
  assert.equal(data.get('places.v1').length, 2);
  confirm = 'Delete all';
  await commands.get('whereWasI.deleteAll')();
  assert.equal(data.size, 0);
  assert.equal(warnings.length, 2);
  gitAvailable = false;
  note = 'Works without Git';
  await commands.get('whereWasI.save')();
  assert.equal(data.get('places.v1')[0].branch, 'no-git');
  assert.equal(data.get('places.v1')[0].location.line, 8);
  assert.deepEqual(data.get('places.v1')[0].changedFiles, []);
});
