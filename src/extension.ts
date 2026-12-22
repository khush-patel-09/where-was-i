import * as vscode from 'vscode';
import { randomBytes, randomUUID } from 'node:crypto';
import { allowedPath, appendPlace, escapeHtml as html, isPlace, latestPlace, Place, shouldShowOnReturn } from './model';

interface Repository {
  rootUri: vscode.Uri;
  state: {
    HEAD?: { name?: string; commit?: string };
    workingTreeChanges: { uri: vscode.Uri }[];
    indexChanges: { uri: vscode.Uri }[];
    mergeChanges: { uri: vscode.Uri }[];
  };
}
interface GitExtension {
  getAPI(version: 1): {
    repositories: Repository[];
    state: 'uninitialized' | 'initialized';
    onDidChangeState: vscode.Event<'uninitialized' | 'initialized'>;
  };
}
const storageKey = 'places.v1';
const activityKey = 'activity.v1';
let shutdown: (() => Promise<void>) | undefined;

export async function deactivate(): Promise<void> { await shutdown?.(); }

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  let panel: vscode.WebviewPanel | undefined;
  let queue = Promise.resolve();
  let stopped = false;
  let autoErrorShown = false;
  const repositories = new Map<string, Repository | undefined>();
  const lastEdits = new Map<string, NonNullable<Place['location']>>();
  const pending = new Map<string, { folder: vscode.WorkspaceFolder; place: Place }>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let activityTimer: ReturnType<typeof setTimeout> | undefined;
  const storedActivity = context.globalState.get<unknown>(activityKey, {});
  const activity: Record<string, number> = Object.fromEntries(
    Object.entries(storedActivity && typeof storedActivity === 'object' ? storedActivity : {})
      .filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1]))
  );
  const initialActivity = { ...activity };
  let activityDirty = false;
  const keyOf = (project: string, branch: string): string => JSON.stringify([project, branch]);
  const autoEnabled = (folder: vscode.WorkspaceFolder): boolean => vscode.workspace.getConfiguration('whereWasI', folder.uri).get('autoSave', true);
  let lastEditor = vscode.window.activeTextEditor;
  context.subscriptions.push(vscode.window.onDidChangeActiveTextEditor(editor => {
    if (editor) lastEditor = editor;
  }));
  const read = (): Place[] => {
    const stored = context.globalState.get<unknown>(storageKey, []);
    return Array.isArray(stored) ? stored.filter(isPlace) : [];
  };

  async function persistActivity(): Promise<void> {
    if (activityTimer) { clearTimeout(activityTimer); activityTimer = undefined; }
    if (!activityDirty) return;
    activityDirty = false;
    try { await context.globalState.update(activityKey, { ...activity }); }
    catch (error) { activityDirty = true; throw error; }
  }

  function touch(folder?: vscode.WorkspaceFolder, branch?: string): void {
    if (stopped || vscode.env.remoteName) return;
    if (!folder) {
      const editor = vscode.window.activeTextEditor ?? lastEditor;
      folder = editor && vscode.workspace.getWorkspaceFolder(editor.document.uri);
    }
    if (!folder || !repositories.has(folder.uri.toString())) return;
    branch ??= branchOf(repositories.get(folder.uri.toString()));
    const key = keyOf(folder.uri.toString(), branch);
    if (!pending.has(key) && !latestPlace(read(), folder.uri.toString(), branch)) return;
    activity[key] = Date.now();
    activityDirty = true;
    activityTimer ??= setTimeout(() => { activityTimer = undefined; void run(persistActivity, true); }, 30_000);
  }

  async function project(): Promise<vscode.WorkspaceFolder | undefined> {
    if (vscode.env.remoteName) {
      void vscode.window.showInformationMessage('This prototype supports local projects only.');
      return;
    }
    const folders = vscode.workspace.workspaceFolders?.filter(f => f.uri.scheme === 'file') ?? [];
    const active = vscode.window.activeTextEditor ?? lastEditor;
    const current = active && vscode.workspace.getWorkspaceFolder(active.document.uri);
    if (current && folders.includes(current)) return current;
    if (folders.length === 1) return folders[0];
    if (!folders.length) {
      void vscode.window.showInformationMessage('Open a local project folder to save your place.');
      return;
    }
    return (await vscode.window.showQuickPick(folders.map(folder => ({ label: folder.name, description: folder.uri.fsPath, folder })), { placeHolder: 'Choose a project' }))?.folder;
  }

  async function git(folder: vscode.WorkspaceFolder): Promise<Repository | undefined> {
    const extension = vscode.extensions.getExtension<GitExtension>('vscode.git');
    if (!extension) { repositories.set(folder.uri.toString(), undefined); return; }
    const api = (extension.isActive ? extension.exports : await extension.activate()).getAPI(1);
    if (api.state === 'uninitialized') {
      await new Promise<void>((resolve, reject) => {
        const listener = api.onDidChangeState(state => {
          if (state === 'initialized') { clearTimeout(timeout); listener.dispose(); resolve(); }
        });
        const timeout = setTimeout(() => { listener.dispose(); reject(new Error('Git is still initializing')); }, 5000);
      });
    }
    const repo = api.repositories.filter(repo => folder.uri.path === repo.rootUri.path || folder.uri.path.startsWith(repo.rootUri.path + '/'))
      .sort((a, b) => b.rootUri.path.length - a.rootUri.path.length)[0];
    repositories.set(folder.uri.toString(), repo);
    return repo;
  }

  function relative(folder: vscode.WorkspaceFolder, uri: vscode.Uri): string | undefined {
    if (uri.scheme !== 'file' || !uri.path.startsWith(folder.uri.path + '/')) return;
    const path = uri.path.slice(folder.uri.path.length + 1);
    return allowedPath(path) ? path : undefined;
  }
  const branchOf = (repo?: Repository): string => repo ? repo.state.HEAD?.name ?? (repo.state.HEAD?.commit ? `detached:${repo.state.HEAD.commit}` : 'unborn') : 'no-git';

  function changedFiles(folder: vscode.WorkspaceFolder, repo?: Repository): string[] {
    return [...new Set([...(repo?.state.workingTreeChanges ?? []), ...(repo?.state.indexChanges ?? []), ...(repo?.state.mergeChanges ?? [])]
      .map(change => relative(folder, change.uri)).filter((p): p is string => p !== undefined))];
  }

  function clearPending(project?: string, branch?: string): void {
    for (const [key, item] of pending) {
      if (!project || (item.place.project === project && (branch === undefined || item.place.branch === branch))) pending.delete(key);
    }
    if (!pending.size && timer) { clearTimeout(timer); timer = undefined; }
  }

  async function flush(): Promise<void> {
    if (timer) { clearTimeout(timer); timer = undefined; }
    await Promise.all([...pending].map(([key, item]) => run(async () => {
      if (pending.get(key) !== item) return;
      if (!autoEnabled(item.folder)) { pending.delete(key); return; }
      const repo = await git(item.folder);
      if (branchOf(repo) !== item.place.branch) { pending.delete(key); return; }
      const previous = latestPlace(read(), item.place.project, item.place.branch);
      const place = { ...item.place, id: randomUUID(), createdAt: item.place.savedAt, note: previous?.note ?? '', changedFiles: changedFiles(item.folder, repo) };
      await context.globalState.update(storageKey, appendPlace(read(), place));
      if (pending.get(key) === item) pending.delete(key);
    }, true)));
  }

  context.subscriptions.push(
    vscode.workspace.onDidChangeTextDocument(event => {
      if (stopped || vscode.env.remoteName || !event.contentChanges.length) return;
      const folder = vscode.workspace.getWorkspaceFolder(event.document.uri);
      if (!folder || !repositories.has(folder.uri.toString())) return;
      const path = relative(folder, event.document.uri);
      // Only track edits in the active editor, not disk reloads in background tabs.
      if (!path || vscode.window.activeTextEditor?.document.uri.toString() !== event.document.uri.toString()) return;
      const repo = repositories.get(folder.uri.toString());
      const branch = branchOf(repo);
      const key = keyOf(folder.uri.toString(), branch);
      const change = event.contentChanges[event.contentChanges.length - 1];
      const location = { path, line: change.range.start.line, character: change.range.start.character };
      lastEdits.set(key, location);
      touch(folder, branch);
      if (!autoEnabled(folder)) return;
      pending.set(key, { folder, place: { project: folder.uri.toString(), branch, note: '', savedAt: new Date().toISOString(), source: 'auto', locationKind: 'edit', location, changedFiles: [] } });
      touch(folder, branch);
      // A fixed batch window also saves during continuous typing.
      timer ??= setTimeout(() => { timer = undefined; void flush(); }, 1500);
    }),
    vscode.workspace.onDidSaveTextDocument(() => { void flush(); }),
    vscode.window.onDidChangeWindowState(state => {
      touch();
      if (!state.focused) { void flush(); void run(persistActivity, true); }
    }),
    vscode.window.onDidChangeTextEditorSelection(() => touch()),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration('whereWasI.autoSave')) {
        for (const [key, item] of pending) if (!autoEnabled(item.folder)) pending.delete(key);
      }
    }),
    vscode.workspace.onDidChangeWorkspaceFolders(event => {
      for (const folder of event.removed) { clearPending(folder.uri.toString()); repositories.delete(folder.uri.toString()); }
      for (const folder of event.added) if (folder.uri.scheme === 'file' && !vscode.env.remoteName) void run(async () => { await git(folder); }, true);
    })
  );

  async function navigate(folder: vscode.WorkspaceFolder, path: string, line = 0, character = 0): Promise<void> {
    if (!allowedPath(path)) return;
    try {
      const uri = vscode.Uri.joinPath(folder.uri, path);
      const document = await vscode.workspace.openTextDocument(uri);
      const position = document.validatePosition(new vscode.Position(line, character));
      await vscode.window.showTextDocument(document, { selection: new vscode.Range(position, position), preview: false });
    } catch {
      void vscode.window.showWarningMessage(`Cannot open ${path}. It may have moved, been deleted, or become inaccessible.`);
    }
  }

  async function save(folder?: vscode.WorkspaceFolder, edit?: Place): Promise<void> {
    folder ??= await project();
    if (!folder) return;
    const repo = await git(folder);
    const branch = branchOf(repo);
    if (edit && edit.branch !== branch) {
      void vscode.window.showWarningMessage('The branch changed. Open the current card before editing its note.');
      return;
    }
    const previous = latestPlace(read(), folder.uri.toString(), branch);
    const pendingAtStart = pending.get(keyOf(folder.uri.toString(), branch));
    const editor = vscode.window.activeTextEditor ?? lastEditor;
    const path = editor && relative(folder, editor.document.uri);
    const lastEdit = lastEdits.get(keyOf(folder.uri.toString(), branch));
    const location = lastEdit ?? (path && editor ? { path, line: editor.selection.active.line, character: editor.selection.active.character } : undefined);
    const note = await vscode.window.showInputBox({
      title: edit ? 'Edit your goal' : 'Save my place',
      prompt: 'Optional one-line goal, stored on this computer. Do not include passwords or API keys.',
      value: previous?.note ?? '',
      validateInput: value => value.length > 500 ? 'Keep your note under 500 characters.' : undefined
    });
    if (note === undefined) return;
    if (branchOf(await git(folder)) !== branch) {
      void vscode.window.showWarningMessage('The branch changed while saving. Please save again.');
      return;
    }
    const place: Place = edit ? { ...(previous ?? edit), note: note.trim(), savedAt: new Date().toISOString() } : {
      project: folder.uri.toString(), branch, note: note.trim(), savedAt: new Date().toISOString(), location,
      changedFiles: changedFiles(folder, repo), source: 'manual', locationKind: lastEdit ? 'edit' : 'cursor'
    };
    place.id = randomUUID();
    place.createdAt = place.savedAt;
    place.source = 'manual';
    place.done = false;
    await context.globalState.update(storageKey, appendPlace(read(), place));
    // A manual save already includes edits observed before its prompt opened.
    if (pendingAtStart && pending.get(keyOf(place.project, place.branch)) === pendingAtStart) clearPending(place.project, place.branch);
    touch(folder, branch);
    render(folder, place);
  }

  async function history(folder?: vscode.WorkspaceFolder): Promise<void> {
    folder ??= await project();
    if (!folder) return;
    const branch = branchOf(await git(folder));
    const places = read().filter(p => p.project === folder!.uri.toString() && p.branch === branch).reverse();
    if (!places.length) { void vscode.window.showInformationMessage('No saved history for this project and branch yet.'); return; }
    const selected = await vscode.window.showQuickPick(places.map(place => ({
      label: place.note || (place.done ? 'Completed checkpoint' : 'Saved checkpoint'),
      description: `${new Date(place.savedAt).toLocaleString()} · ${place.source === 'auto' ? 'Automatic' : 'Manual'}${place.done ? ' · Done' : ''}`,
      detail: place.location ? `${place.location.path}:${place.location.line + 1}` : undefined,
      place
    })), { title: `Saved places · ${branch}`, placeHolder: 'Choose a checkpoint to view or delete', matchOnDescription: true });
    if (selected) render(folder, selected.place, true);
  }

  function render(folder: vscode.WorkspaceFolder, place?: Place, historical = false): void {
    panel?.dispose();
    const card = vscode.window.createWebviewPanel('whereWasI.resume', 'Where Was I?', vscode.ViewColumn.Beside, { enableScripts: true, localResourceRoots: [] });
    panel = card;
    card.onDidDispose(() => { if (panel === card) panel = undefined; });
    const nonce = randomBytes(16).toString('hex');
    const button = (action: string, label: string): string => `<button data-action="${action}">${html(label)}</button>`;
    card.webview.html = `<!doctype html><html lang="en"><head><meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
      <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
      <style nonce="${nonce}">
        body{font-family:var(--vscode-font-family);color:var(--vscode-foreground);padding:24px;max-width:650px;margin:auto}
        h1{font-size:26px;margin-bottom:6px}h2{font-size:13px;text-transform:uppercase;letter-spacing:.08em;margin:24px 0 8px;color:var(--vscode-descriptionForeground)}
        p{line-height:1.5;overflow-wrap:anywhere}.meta{color:var(--vscode-descriptionForeground);font-size:12px}
        button{cursor:pointer;border:1px solid var(--vscode-button-border,transparent);border-radius:4px;padding:8px 12px;margin:4px 4px 4px 0;background:var(--vscode-button-background);color:var(--vscode-button-foreground)}
        button:hover{background:var(--vscode-button-hoverBackground)}button:focus-visible{outline:2px solid var(--vscode-focusBorder);outline-offset:2px}
        .file{display:block;text-align:left;background:transparent;color:var(--vscode-textLink-foreground);overflow-wrap:anywhere;max-width:100%}
        .files{max-height:180px;overflow:auto}footer{margin-top:24px;border-top:1px solid var(--vscode-panel-border);padding-top:12px}
      </style></head><body><p class="meta">${html(folder.name)} · YOUR LOCAL CHECKPOINT</p><h1>Where was I?</h1>
      ${place ? `<p class="meta">${html(place.branch === 'no-git' ? 'No Git repository' : place.branch)}${historical ? ' · History' : ''}${place.done ? ' · Done' : ''}</p>
        ${place.note ? `<h2>My goal</h2><p>${html(place.note)}</p>` : ''}
        ${place.location ? `<h2>Where I stopped</h2><button class="file" data-action="resume">${html(place.location.path)} : ${place.location.line + 1}</button><p class="meta">${place.locationKind === 'edit' ? 'Last edit location' : 'Cursor position when saved'}</p>` : ''}
        ${place.changedFiles.length ? `<h2>Unfinished work</h2><p class="meta">${place.changedFiles.length} changed files when saved</p><div class="files">${place.changedFiles.map((file, index) => `<button class="file" data-action="file" data-index="${index}">${html(file)}</button>`).join('')}</div>` : ''}
        <footer><p class="meta">Saved at ${html(new Date(place.savedAt).toLocaleString())}${place.source === 'auto' ? ' · Automatic' : ''}</p>${place.location ? button('resume', 'Take me there') : ''}${historical ? button('delete', 'Delete checkpoint') : button('edit', 'Edit note') + button('save', 'Save my place') + button('done', 'Mark done')}${button('history', 'History')}${button('dismiss', 'Dismiss')}</footer>` :
        `<p>Leave a short note and a file position for the next time you return.</p><p>Save your place while editing. Your checkpoint stays on this computer, separately for each project and branch.</p>${button('save', 'Save my place')}${button('history', 'History')}`}
      <script nonce="${nonce}">const vscode = acquireVsCodeApi();document.addEventListener('click', event => {const button = event.target.closest('button');if(button) vscode.postMessage({action:button.dataset.action,index:Number(button.dataset.index)});});</script>
      </body></html>`;
    card.webview.onDidReceiveMessage((message: unknown) => {
      if (!message || typeof message !== 'object' || !('action' in message)) return;
      const { action, index } = message as { action: unknown; index: unknown };
      void run(async () => {
        if (action === 'dismiss') card.dispose();
        if (action === 'save') await save(folder);
        if (action === 'edit' && place && !historical) await save(folder, place);
        if (action === 'history') await history(folder);
        if ((action === 'resume' || action === 'file') && place) {
          if (branchOf(await git(folder)) !== place.branch) {
            void vscode.window.showWarningMessage('This card belongs to a different branch. Switch back or open the current card.');
            return;
          }
          if (action === 'resume' && place.location) await navigate(folder, place.location.path, place.location.line, place.location.character);
          if (action === 'file' && typeof index === 'number' && Number.isInteger(index) && place.changedFiles[index]) await navigate(folder, place.changedFiles[index]);
        }
        if (action === 'delete' && place?.id && historical) {
          const answer = await vscode.window.showWarningMessage('Delete this saved checkpoint?', { modal: true }, 'Delete checkpoint');
          if (answer !== 'Delete checkpoint') return;
          const latest = latestPlace(read(), place.project, place.branch);
          if (latest?.id === place.id) { clearPending(place.project, place.branch); lastEdits.delete(keyOf(place.project, place.branch)); }
          await context.globalState.update(storageKey, read().filter(p => p.id !== place.id));
          if (!latestPlace(read(), place.project, place.branch)) {
            delete activity[keyOf(place.project, place.branch)]; activityDirty = true; await persistActivity();
          }
          const branch = branchOf(await git(folder));
          render(folder, latestPlace(read(), folder.uri.toString(), branch));
        }
        if (action === 'done' && place && !historical) {
          if (branchOf(await git(folder)) !== place.branch) {
            void vscode.window.showWarningMessage('The branch changed. Open the current card before marking it done.');
            return;
          }
          clearPending(place.project, place.branch);
          lastEdits.delete(keyOf(place.project, place.branch));
          delete activity[keyOf(place.project, place.branch)];
          activityDirty = true;
          const latest = latestPlace(read(), place.project, place.branch);
          await context.globalState.update(storageKey, read().map(p => p.id === latest?.id ? { ...p, done: true } : p));
          await persistActivity();
          render(folder);
        }
      });
    });
  }

  function run(action: () => Promise<void>, background = false): Promise<void> {
    queue = queue.then(action).catch(() => {
      if (!background) void vscode.window.showErrorMessage('Where Was I could not complete that action. Please try again.');
      else if (!autoErrorShown) {
        autoErrorShown = true;
        void vscode.window.showWarningMessage('Where Was I could not save automatically. Try Save My Place to keep your checkpoint.');
      }
    });
    return queue;
  }
  context.subscriptions.push(
    vscode.commands.registerCommand('whereWasI.save', () => run(() => save())),
    vscode.commands.registerCommand('whereWasI.history', () => run(() => history())),
    vscode.commands.registerCommand('whereWasI.open', () => run(async () => {
      const folder = await project();
      if (!folder) return;
      const branch = branchOf(await git(folder));
      render(folder, latestPlace(read(), folder.uri.toString(), branch));
      touch(folder, branch);
    })),
    vscode.commands.registerCommand('whereWasI.deleteAll', () => run(async () => {
      const confirmation = await vscode.window.showWarningMessage('Delete all saved places from every project in this VS Code profile?', { modal: true }, 'Delete all');
      if (confirmation !== 'Delete all') return;
      clearPending();
      lastEdits.clear();
      await context.globalState.update(storageKey, undefined);
      for (const key of Object.keys(activity)) delete activity[key];
      activityDirty = false;
      if (activityTimer) { clearTimeout(activityTimer); activityTimer = undefined; }
      await context.globalState.update(activityKey, undefined);
      panel?.dispose();
      void vscode.window.showInformationMessage('All saved places deleted.');
    })),
    { dispose: () => panel?.dispose() }
  );
  const status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 10);
  status.text = '$(bookmark) Save my place';
  status.tooltip = 'Where Was I: save a note and your current position';
  status.command = 'whereWasI.save';
  status.show();
  context.subscriptions.push(status);
  shutdown = async () => { stopped = true; await flush(); await run(persistActivity, true); await queue; };
  context.subscriptions.push({ dispose: () => { stopped = true; if (timer) clearTimeout(timer); if (activityTimer) clearTimeout(activityTimer); } });
  if (!vscode.env.remoteName) {
    await run(async () => {
      const existing = read();
      if (existing.some(p => !p.id)) await context.globalState.update(storageKey, existing.map(p => ({ ...p, id: p.id ?? randomUUID(), createdAt: p.createdAt ?? p.savedAt })));
      const candidates: { folder: vscode.WorkspaceFolder; place: Place }[] = [];
      for (const folder of vscode.workspace.workspaceFolders ?? []) {
        if (folder.uri.scheme !== 'file') continue;
        const branch = branchOf(await git(folder));
        const place = latestPlace(read(), folder.uri.toString(), branch);
        const config = vscode.workspace.getConfiguration('whereWasI', folder.uri);
        if (place && config.get('autoShow', true) && shouldShowOnReturn(place.savedAt, initialActivity[keyOf(place.project, branch)], Date.now(), config.get('breakMinutes', 120))) candidates.push({ folder, place });
        touch(folder, branch);
      }
      const activeFolder = lastEditor && vscode.workspace.getWorkspaceFolder(lastEditor.document.uri);
      const candidate = candidates.find(c => c.folder.uri.toString() === activeFolder?.uri.toString()) ?? candidates.sort((a, b) => Date.parse(b.place.savedAt) - Date.parse(a.place.savedAt))[0];
      if (candidate) render(candidate.folder, candidate.place);
      await persistActivity();
    }, true);
  }
}
