import * as vscode from 'vscode';

export function activate(context: vscode.ExtensionContext): void {
  for (const command of ['whereWasI.save', 'whereWasI.open']) {
    context.subscriptions.push(vscode.commands.registerCommand(command, () => {
      void vscode.window.showInformationMessage('Where Was I? The resume card is coming in the next milestone.');
    }));
  }
}
