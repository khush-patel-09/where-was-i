# Prototype roadmap

Each milestone is a separate reviewable commit. Major scope and architecture changes need the owner's approval.

1. Complete: TypeScript extension scaffold and development commands.
2. Complete: manual save and resume. Owner verified the save/restart smoke test.
3. Implemented: autosave, return after a configurable break, last ten checkpoints per project/branch, history and deletion. Automated coverage is in place; real-host acceptance of these new features remains to be done.
4. Failure capture, privacy verification and installable packaging.
5. AI integration after the prototype (explicitly requested by the owner): suggested goal and next step. Choose the provider and payload together before implementation. Off by default; disclose exactly what leaves the computer and who receives it, with explicit opt-in. The core resume flow must work offline without AI.

## Decisions still needed

- Failure capture: shell integration is not available in every terminal; exit codes/output may be unavailable.
- Secret handling: raw terminal output can contain arbitrary secrets, so pattern-based redaction cannot guarantee none are saved. Decide the capture policy before building this feature.
- Crash recovery: periodic/event saves can preserve the most recent completed snapshot, not every last edit before a crash.
- No telemetry in the prototype. Any future trial measurement needs explicit consent.

## Data boundary for the first prototype

Store only the developer's optional note, project/branch identifiers, paths, cursor coordinates and timestamp in VS Code's local extension storage. Never read file contents for snapshots. Exclude environment and common credential files. Notes are user-entered text: do not paste secrets into them. Remote workspaces are deferred so that storage stays on this computer.
