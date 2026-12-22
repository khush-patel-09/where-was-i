# Where Was I?

A VS Code extension that helps you pick up a project where you left off.

## Development

Requires Node.js 22+ and VS Code 1.96+.

```sh
npm install
npm run check
npm run compile
npm test
```

Open this repository in VS Code and press F5 to launch an Extension Development Host. The command palette contains **Where Was I: Save My Place** and **Where Was I: Open Resume Card**.

This is an incremental prototype. See [the roadmap](docs/ROADMAP.md) for scope, known capture limitations, and the planned AI integration after the prototype.

## Try the prototype

1. Press F5, then open a local project in the Extension Development Host.
2. Put the cursor in a source file. Run **Where Was I: Save My Place** and enter an optional goal.
3. Use **Take me there** on the card to reopen the saved file at the saved line.
4. Restart the development host and run **Where Was I: Open Resume Card**. The saved note and position should remain.
5. Save on a different Git branch to keep a separate checkpoint. The extension never switches branches for you.

The card supports editing the note, dismissing it, and marking the current task done. **Where Was I: View History** (also available on the card) lists up to ten checkpoints per project and branch. Select one to inspect it or delete it with confirmation. Completed checkpoints stay in history and do not automatically reappear.

Manual saves create separate history entries. Consecutive autosaves within a one-minute window update a single entry; its timestamp and position stay current. **Where Was I: Delete All Saved Data** clears checkpoints and activity timestamps in the current VS Code profile after confirmation. Existing prototype saves migrate automatically.

## Test autosave, returning, and history

1. Launch with F5, save a goal, then edit a normal source file at a different line. Wait two seconds and open the resume card. The note should remain and the line should reflect the last edit.
2. In the development host's Settings, search for **Where Was I**. Set **Break Minutes** to `0`, restart the host, and reopen the project: the saved card should appear. Restore it to `120` afterward. Turning **Auto Show** off should suppress only the automatic card.
3. Make a few manual saves with different notes. Run **Where Was I: View History**, inspect an older entry, and delete one. The other entries should remain.
4. Mark the current task done and restart: the completed card should remain in history without automatically opening.
5. Disable **Auto Save**, edit another line, and reopen the card: it should retain the previous checkpoint until you manually save.

## Current limits and privacy

- Autosave records the last edit location in the active editor, batching updates about every 1.5 seconds. Saving a document or leaving the window flushes pending edits; normal extension shutdown attempts a final flush. Your manual note is preserved. Disable this with `whereWasI.autoSave`.
- Manual saves use your last edit location in the current branch, falling back to the cursor if no edit has been observed. This does not save unsaved document contents. A crash can lose edits since the last completed checkpoint.
- On reopening a project after a break, the saved card appears automatically. `whereWasI.breakMinutes` defaults to 120; use 0 for a quick smoke test. Disable automatic cards with `whereWasI.autoShow`. Recent activity is recorded separately so reopening a project briefly does not repeatedly show an old checkpoint.
- Failure capture and AI are upcoming milestones.
- Snapshots contain the note, project/branch identifiers, changed-file paths, location coordinates, timestamps, and checkpoint metadata. Last-active timestamps support break detection. Edit event text is never retained; only the location of an edit is recorded. No source contents or terminal output are stored. Do not enter secrets in notes; arbitrary secrets in user text cannot be reliably detected.
- Environment files and common credential paths are excluded. Custom exclusions are still planned.
- Data uses VS Code extension global state, scoped to the current profile; no keys are enrolled in Settings Sync. No network calls, telemetry, or AI requests are made.
- Local folders only for this prototype. Git metadata comes from VS Code's built-in Git extension. Without Git, notes and file positions still work.
- Automated tests cover the model and a mocked VS Code save/reopen/navigation flow. The F5 walkthrough above is the real-host acceptance check; Windows behavior still needs verification.
