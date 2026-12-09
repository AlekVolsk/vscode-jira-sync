// @ts-check
'use strict';
const { SyncError } = require('./sync-error');
const vscode = require('vscode');
const path = require('node:path');
const { createHash } = require('node:crypto');

/** @param {vscode.WorkspaceFolder} folder */
function folderSettings(folder) {
    const config = vscode.workspace.getConfiguration('jiraSync', folder.uri);
    return {
        enabled: config.get('enabled', true),
        connectionId: config.get('connectionId', ''),
        serverUrl: config.get('serverUrl', ''),
        workFolder: config.get('workFolder', '.jira'),
        includeIssueHeading: config.get('includeIssueHeading', false),
        own: config.inspect('connectionId')?.workspaceFolderValue !== undefined,
    };
}

/** @param {vscode.WorkspaceFolder} folder @param {vscode.ExtensionContext} context */
function folderPaths(folder, context) {
    if (!context.storageUri || !['file', 'vscode-remote'].includes(folder.uri.scheme)
        || !['file', 'vscode-remote'].includes(context.storageUri.scheme)) {
        throw new SyncError('workspaceStorageRequired');
    }
    const settings = folderSettings(folder);
    const rootPath = path.resolve(folder.uri.fsPath, settings.workFolder);
    for (const other of vscode.workspace.workspaceFolders || []) {
        if (other.uri.toString() === folder.uri.toString()) {
            continue;
        }
        const otherSettings = folderSettings(other);
        if (otherSettings.enabled && path.resolve(other.uri.fsPath, otherSettings.workFolder) === rootPath
            && (otherSettings.connectionId !== settings.connectionId
                || otherSettings.serverUrl !== settings.serverUrl)) {
            throw new SyncError('sharedTaskFolder');
        }
    }
    const hash = createHash('sha256').update(rootPath).digest('hex');
    return { rootPath, storagePath: path.join(context.storageUri.fsPath, hash) };
}

module.exports.folderSettings = folderSettings;
module.exports.folderPaths = folderPaths;
