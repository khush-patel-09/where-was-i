const Module = require('node:module');

function event() {
  const listeners = new Set();
  return {
    subscribe: callback => { listeners.add(callback); return { dispose: () => listeners.delete(callback) }; },
    fire: value => { for (const callback of listeners) callback(value); }
  };
}

exports.host = function host(data = new Map()) {
  const commands = new Map();
  const panels = [];
  const messages = [];
  const inputs = [];
  const config = new Map();
  const events = Object.fromEntries(['edit', 'save', 'focus', 'config', 'folders', 'editor', 'selection'].map(name => [name, event()]));
  const uri = path => ({ scheme: 'file', path, fsPath: path, toString: () => `file://${path}` });
  const folder = { name: 'Project', uri: uri('/project') };
  const repo = { rootUri: folder.uri, state: { HEAD: { name: 'main' }, workingTreeChanges: [], indexChanges: [], mergeChanges: [] } };
  const disposable = { dispose() {} };
  const state = {
    get: (key, fallback) => data.has(key) ? structuredClone(data.get(key)) : fallback,
    update: async (key, value) => { if (value === undefined) data.delete(key); else data.set(key, structuredClone(value)); }
  };
  class Position { constructor(line, character) { this.line = line; this.character = character; } }
  class Range { constructor(start, end) { this.start = start; this.end = end; } }
  const mock = {
    env: {}, Position, Range,
    Uri: { joinPath: (root, path) => uri(`${root.path}/${path}`) },
    ViewColumn: { Beside: 2 }, StatusBarAlignment: { Left: 1 },
    extensions: { getExtension: () => ({ isActive: true, exports: { getAPI: () => ({ state: 'initialized', repositories: [repo] }) } }) },
    commands: { registerCommand: (name, callback) => { commands.set(name, callback); return disposable; } },
    workspace: {
      workspaceFolders: [folder], getWorkspaceFolder: target => target.path.startsWith('/project/') ? folder : undefined,
      getConfiguration: () => ({ get: (key, fallback) => config.has(key) ? config.get(key) : fallback }),
      onDidChangeTextDocument: events.edit.subscribe,
      onDidSaveTextDocument: events.save.subscribe,
      onDidChangeConfiguration: events.config.subscribe,
      onDidChangeWorkspaceFolders: events.folders.subscribe,
      openTextDocument: async () => ({ validatePosition: p => p })
    },
    window: {
      activeTextEditor: { document: { uri: uri('/project/src/app.ts') }, selection: { active: new Position(3, 2) } },
      onDidChangeActiveTextEditor: events.editor.subscribe,
      onDidChangeWindowState: events.focus.subscribe,
      onDidChangeTextEditorSelection: events.selection.subscribe,
      showInputBox: async () => inputs.shift(),
      showQuickPick: async items => items[0],
      showWarningMessage: async message => { messages.push(message); return inputs.shift(); },
      showInformationMessage: async message => { messages.push(message); },
      showErrorMessage: message => { messages.push(message); },
      showTextDocument: async () => {},
      createStatusBarItem: () => ({ ...disposable, show() {} }),
      createWebviewPanel: () => {
        const close = event();
        const panel = { disposed: false, dispose() { this.disposed = true; close.fire(); }, onDidDispose: close.subscribe,
          webview: { html: '', onDidReceiveMessage(callback) { panel.receive = callback; } } };
        panels.push(panel); return panel;
      }
    }
  };
  const oldLoad = Module._load;
  Module._load = function (id, ...args) { return id === 'vscode' ? mock : oldLoad.call(this, id, ...args); };
  let extension;
  try { delete require.cache[require.resolve('../../dist/extension')]; extension = require('../../dist/extension'); }
  finally { Module._load = oldLoad; }
  const context = { subscriptions: [], globalState: state };
  return {
    data, config, events, repo, inputs, panels, messages, mock, context,
    start: () => extension.activate(context),
    stop: async () => { await extension.deactivate(); for (const d of context.subscriptions) d.dispose(); },
    command: name => commands.get(`whereWasI.${name}`)(),
    edit: (line = 10, path = '/project/src/app.ts') => {
      const document = { uri: uri(path) };
      mock.window.activeTextEditor = { document, selection: { active: new Position(line, 0) } };
      events.edit.fire({ document, contentChanges: [{ range: { start: new Position(line, 0) }, text: 'a test edit that must never be stored' }] });
    },
    places: () => data.get('places.v1') ?? []
  };
};
