// @ts-check
'use strict';
const vscode = require('vscode');
const { SyncView } = require('./sync-view');

/** @param {vscode.ExtensionContext} context */
function activate(context) {
    const provider = new SyncView(context);
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('jiraSync.main', provider));
}

module.exports.activate = activate;
