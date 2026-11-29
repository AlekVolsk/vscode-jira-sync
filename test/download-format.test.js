'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

async function run(options = {}) {
    const events = [];
    const logs = [];
    let text = options.stale ? 'old' : 'downloaded';
    const document = {
        isDirty: !!options.dirty, languageId: 'jira', version: 1,
        getText: () => text,
        save: async () => { events.push('save'); document.isDirty = false; return true; },
    };
    const stub = {
        Uri: { file: (value) => value },
        WorkspaceEdit: class { set(_uri, edits) { assert.equal(edits.length, 1); events.push('set'); } },
        extensions: { getExtension: () => undefined },
        window: { showTextDocument: () => { throw new Error('Unexpected editor tab'); } },
        workspace: {
            fs: { readFile: async () => Buffer.from(options.crlf ? 'downloaded\n' : 'downloaded') },
            getConfiguration: (section) => ({ get: (_key, fallback) =>
                section === 'jiraSync' ? options.enabled !== false : fallback }),
            openTextDocument: async () => {
                text = options.stale || options.delayed ? 'old' : options.crlf ? 'downloaded\r\n' : 'downloaded';
                if (options.delayed) {
                    setTimeout(() => { text = 'downloaded'; document.version++; }, 20);
                }
                document.isDirty = !!options.dirty;
                return document;
            },
            applyEdit: async () => {
                events.push('apply'); text = 'formatted'; document.isDirty = true; document.version++;
                return true;
            },
        },
        commands: { executeCommand: async (command, uri, formatting) => {
            assert.equal(command, 'vscode.executeFormatDocumentProvider');
            assert.ok(uri.endsWith('.jira'));
            assert.deepEqual(formatting, { tabSize: 4, insertSpaces: true });
            events.push('format');
            if (options.concurrent) { document.version++; document.isDirty = true; }
            return options.noEdits ? [] : [{ newText: 'formatted' }];
        } },
    };
    const original = Module._load;
    const target = require.resolve('../out/download-format');
    delete require.cache[target];
    Module._load = function (name, ...args) {
        return name === 'vscode' ? stub : original.call(this, name, ...args);
    };
    try {
        await require(target).DownloadFormat.apply('/tasks/EP-21522', { appendLine: (line) => logs.push(line) });
    } finally { Module._load = original; delete require.cache[target]; }
    return { events, logs, document };
}

test('formats and saves both files without opening tabs', async () => {
    const { events, document } = await run();
    assert.deepEqual(events, ['format', 'set', 'apply', 'save', 'format', 'set', 'apply', 'save']);
    assert.equal(document.isDirty, false);
});

test('delayed model refresh is formatted without opening tabs', async () => {
    assert.deepEqual((await run({ delayed: true })).events,
        ['format', 'set', 'apply', 'save', 'format', 'set', 'apply', 'save']);
});

test('CRLF model matches LF disk without skipping formatting', async () => {
    assert.deepEqual((await run({ crlf: true })).events,
        ['format', 'set', 'apply', 'save', 'format', 'set', 'apply', 'save']);
});

test('disabled formatting performs no operations', async () => {
    assert.deepEqual((await run({ enabled: false })).events, []);
});

test('stale models are not dirtied or overwritten', async () => {
    const { events, logs, document } = await run({ stale: true });
    assert.deepEqual(events, []);
    assert.equal(document.isDirty, false);
    assert.ok(logs.every((line) => line.includes('differs from disk')));
});

test('unsaved user documents are not changed', async () => {
    assert.deepEqual((await run({ dirty: true })).events, []);
});

test('concurrent user edits prevent applying formatter edits', async () => {
    assert.deepEqual((await run({ concurrent: true })).events, ['format', 'format']);
});

test('empty formatter results do not dirty or save documents', async () => {
    assert.deepEqual((await run({ noEdits: true })).events, ['format', 'format']);
});
