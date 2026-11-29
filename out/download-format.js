// @ts-check
'use strict';
const vscode = require('vscode');
const path = require('node:path');

/** Format downloaded documents without opening editor tabs. */
class DownloadFormat {
    /** @param {string} directory @param {vscode.OutputChannel} output */
    static async apply(directory, output) {
        for (const name of ['task.jira', 'comments.jira']) {
            const uri = vscode.Uri.file(path.join(directory, name));
            const label = `${path.basename(directory)}/${name}`;
            if (!vscode.workspace.getConfiguration('jiraSync', uri).get('formatOnDownload', false)) { continue; }
            try {
                const document = await vscode.workspace.openTextDocument(uri);
                if (document.isDirty) {
                    output.appendLine(`Formatting skipped: ${label}; unsaved document.`);
                    continue;
                }
                if (document.languageId !== 'jira') {
                    output.appendLine(`Formatting skipped: ${label}; language is ${document.languageId}.`);
                    continue;
                }
                const defaultId = vscode.workspace.getConfiguration('editor', document).get('defaultFormatter', '');
                if (defaultId) {
                    const extension = vscode.extensions.getExtension(defaultId);
                    if (extension && !extension.isActive) { await extension.activate(); }
                }
                const disk = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8').replace(/^﻿/, '');
                const deadline = Date.now() + 2000;
                while (!document.isDirty && DownloadFormat.normalize(document.getText()) !== DownloadFormat.normalize(disk)
                    && Date.now() < deadline) {
                    await new Promise((resolve) => setTimeout(resolve, 50));
                }
                if (document.isDirty) {
                    output.appendLine(`Formatting skipped: ${label}; unsaved document.`);
                    continue;
                }
                const source = document.getText();
                const version = document.version;
                if (DownloadFormat.normalize(source) !== DownloadFormat.normalize(disk)) {
                    output.appendLine(`Formatting skipped: ${label}; editor model differs from disk.`);
                    continue;
                }
                const config = vscode.workspace.getConfiguration('editor', document);
                const edits = await vscode.commands.executeCommand('vscode.executeFormatDocumentProvider', uri, {
                    tabSize: config.get('tabSize', 4), insertSpaces: config.get('insertSpaces', true),
                });
                if (!Array.isArray(edits) || !edits.length) {
                    output.appendLine(`Formatting completed: ${label}; no formatting edits.`);
                    continue;
                }
                const current = Buffer.from(await vscode.workspace.fs.readFile(uri)).toString('utf8')
                    .replace(/^﻿/, '');
                if (document.isDirty || document.version !== version
                    || DownloadFormat.normalize(current) !== DownloadFormat.normalize(source)) {
                    output.appendLine(`Formatting skipped: ${label}; document changed during formatting.`);
                    continue;
                }
                const update = new vscode.WorkspaceEdit();
                update.set(uri, edits);
                if (!await vscode.workspace.applyEdit(update)) { throw new Error('Formatting edits failed.'); }
                if (document.isDirty && !await document.save()) { throw new Error('Document save failed.'); }
                output.appendLine(`Formatting completed: ${label}; changed: ${document.getText() !== source}.`);
            } catch (error) {
                output.appendLine(`Formatting failed: ${label}; ${error instanceof Error ? error.message : 'Unknown'}`);
            }
        }
    }

    /** @param {string} text */
    static normalize(text) {
        return text.replace(/\r\n/g, '\n');
    }
}

module.exports.DownloadFormat = DownloadFormat;
