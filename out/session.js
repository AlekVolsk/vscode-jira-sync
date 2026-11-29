// @ts-check
'use strict';
const vscode = require('vscode');

/** Extension availability snapshot for the current activation session. */
class Session {
    static fileManagerAvailable = false;

    /** Capture enabled extensions without activating them. */
    static initialize() {
        Session.fileManagerAvailable = vscode.extensions.getExtension('alekvolsk.file-manager') !== undefined;
    }
}

module.exports.Session = Session;
