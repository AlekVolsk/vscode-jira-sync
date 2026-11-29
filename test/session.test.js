'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

function load(extension) {
    const original = Module._load;
    const target = require.resolve('../out/session');
    delete require.cache[target];
    const stub = { extensions: { getExtension(id) {
        assert.equal(id, 'alekvolsk.file-manager');
        return extension;
    } } };
    Module._load = function (name, ...args) {
        return name === 'vscode' ? stub : original.call(this, name, ...args);
    };
    try { return require(target).Session; }
    finally { Module._load = original; delete require.cache[target]; }
}

test('unavailable file manager leaves the session flag false', () => {
    const session = load(undefined);
    session.initialize();
    assert.equal(session.fileManagerAvailable, false);
});

test('enabled but not activated file manager is available without activation', () => {
    const session = load({ isActive: false, activate() { assert.fail('Must not activate file manager'); } });
    session.initialize();
    assert.equal(session.fileManagerAvailable, true);
    assert.equal(session.fileManagerAvailable, true);
});

test('activated file manager is available', () => {
    const session = load({ isActive: true });
    session.initialize();
    assert.equal(session.fileManagerAvailable, true);
});
