// @ts-check
'use strict';
const vscode = require('vscode');
const { SyncView } = require('./sync-view');
const { Session } = require('./session');

/** @param {vscode.ExtensionContext} context */
function activate(context) {
    Session.initialize();
    const provider = new SyncView(context);
    provider.initialize();
    context.subscriptions.push(vscode.window.registerWebviewViewProvider('jiraSync.main', provider));
}

module.exports.activate = activate;
