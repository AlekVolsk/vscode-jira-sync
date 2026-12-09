'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

async function run(options = {}) {
    const deleted = [];
    const notices = [];
    const documents = [];
    let prompts = 0;
    const stub = {
        Uri: { file: (value) => value },
        workspace: { textDocuments: documents, isTrusted: options.trusted !== false, fs: {
            delete: async (directory) => {
                if (options.fail && deleted.length) throw Error('disk error');
                deleted.push(directory);
            },
        } },
        window: {
            showInformationMessage: (text) => notices.push(text),
            showWarningMessage: async () => {
                prompts++;
                if (options.dirtyAfter) documents.push({ isDirty: true, uri: { fsPath: '/tasks/EP-2/task.jira' } });
                return options.cancel ? undefined : 'actions.deleteIssue';
            },
        },
    };
    const original = Module._load;
    const target = require.resolve('../out/sync-view');
    delete require.cache[target];
    Module._load = function (name, ...args) {
        return name === 'vscode' ? stub : original.call(this, name, ...args);
    };
    try {
        const { SyncView } = require(target);
        const { IssueResolutions } = require('../out/issue-resolutions');
        const view = Object.create(SyncView.prototype);
        view.i18n = { t: (key, ...args) => [key, ...args].join('|'), error: (error) => error.message };
        view.resolutions = new IssueResolutions();
        await view.resolutions.refresh('scope', ['EP-1', 'EP-2'], {
            getJson: async () => ({ total: 2, issues: ['EP-1', 'EP-2'].map((key) =>
                ({ key, fields: { resolution: options.none ? null : { id: '1' } } })) }),
        });
        view.resolutionScope = () => 'scope';
        view.client = () => { throw Error('Deletion must not access Jira'); };
        view.service = async (_folder, online) => {
            assert.equal(online, false);
            return {
                list: async () => ['EP-1', 'EP-2', 'EP-3'].map((key) => ({ key, directory: `/tasks/${key}` })),
                store: { root: '/tasks', safe: async () => {}, acquire: async () => async () => {},
                    forget: async () => {} },
            };
        };
        if (options.dirty) documents.push({ isDirty: true, uri: { fsPath: '/tasks/EP-2/task.jira' } });
        let error;
        try { await view.deleteClosed({}); } catch (caught) { error = caught; }
        return { deleted, notices, prompts, error, view, stub };
    } finally { Module._load = original; delete require.cache[target]; }
}

test('bulk deletion uses cached resolutions without Jira and excludes unknown issues', async () => {
    const result = await run();
    assert.equal(result.error, undefined);
    assert.deepEqual(result.deleted, ['/tasks/EP-1', '/tasks/EP-2']);
    assert.equal(result.prompts, 1);
    assert.equal(result.view.resolutions.isClosed('scope', 'EP-1'), false);
});

test('issue reading remains available during a pending sync without releasing its busy state', async () => {
    const { view } = await run({ none: true });
    const events = [];
    let finishSync;
    const pending = new Promise((resolve) => { finishSync = resolve; });
    view.busy = false;
    view.output = { appendLine: () => {} };
    view.folder = () => ({});
    view.render = async () => {};
    view.initialization = Promise.resolve();
    view.execute = async (command) => { events.push(command); await pending; };
    view.issueCommand = async (command) => events.push(command);
    const sync = view.dispatch({ command: 'sync' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(view.busy, true);
    for (const command of ['task', 'comments', 'files', 'external', 'fileManagerLeft', 'fileManagerRight']) {
        await view.dispatch({ command, key: 'EP-1' });
        assert.ok(events.includes(command), command);
        assert.equal(view.busy, true);
    }
    for (const command of ['sync', 'links', 'comment', 'delete', 'import', 'save']) {
        await view.dispatch({ command, key: 'EP-1' });
    }
    assert.deepEqual(events, ['sync', 'task', 'comments', 'files', 'external', 'fileManagerLeft', 'fileManagerRight']);
    finishSync();
    await sync;
    assert.equal(view.busy, false);
});

test('synchronization notice state resets after success, failure and cancellation', async () => {
    for (const command of ['sync', 'import', 'save']) {
        for (const failure of [null, new Error('network'), new Error('cancelled')]) {
            const { view, stub } = await run({ none: true });
            const states = [];
            view.busy = false;
            view.folder = () => ({});
            view.initialization = Promise.resolve();
            view.output = { appendLine: () => {}, show: () => {} };
            stub.window.showErrorMessage = async () => undefined;
            view.render = async () => states.push({ busy: view.busy, synchronizing: view.synchronizing });
            view.execute = async () => { if (failure) throw failure; };
            await view.dispatch({ command });
            assert.deepEqual(states, [
                { busy: true, synchronizing: command !== 'save' },
                { busy: false, synchronizing: false },
            ]);
        }
    }
});

test('concurrent issue reading never opens the registry or recovers an active transaction', async () => {
    const { view, stub } = await run({ none: true });
    const opened = [];
    stub.commands = { executeCommand: async (...args) => opened.push(args) };
    view.service = async () => ({
        list: () => { throw Error('Must not recover the active transaction'); },
        store: { root: '/tasks', safe: async () => {} },
    });
    await view.issueCommand('task', { key: 'EP-1' }, {}, true);
    await view.issueCommand('comments', { key: 'EP-1' }, {}, true);
    await view.issueCommand('files', { key: 'EP-1' }, {}, true);
    assert.deepEqual(opened, [
        ['vscode.open', '/tasks/EP-1/task.jira'],
        ['vscode.open', '/tasks/EP-1/comments.jira'],
        ['revealInExplorer', '/tasks/EP-1'],
    ]);
    await assert.rejects(view.issueCommand('task', { key: '../escape' }, {}, true), /errors.selectIssue/);
});

test('cancelling confirmation deletes nothing', async () => {
    assert.deepEqual((await run({ cancel: true })).deleted, []);
});

test('dirty documents block the entire batch before and after confirmation', async () => {
    for (const options of [{ dirty: true }, { dirtyAfter: true }]) {
        const result = await run(options);
        assert.deepEqual(result.deleted, []);
        assert.match(result.error.message, /errors.unsavedIssue/);
    }
});

test('partial failure names both deleted and remaining issues', async () => {
    const result = await run({ fail: true });
    assert.deepEqual(result.deleted, ['/tasks/EP-1']);
    assert.match(result.error.message, /errors.deleteClosed\|EP-1\|EP-2\|disk error/);
});

test('activation checks resolutions and local actions do not wait for Jira', async () => {
    const { view, stub } = await run({ none: true });
    const events = [];
    view.render = async () => events.push('render');
    view.refreshResolutions = async () => events.push('check');
    stub.workspace.workspaceFolders = [];
    await view.initializeResolutions();
    view.initialization = new Promise(() => {});
    view.busy = false;
    view.output = { appendLine: () => {} };
    view.folder = () => ({});
    view.execute = async (command) => events.push(command);
    await view.dispatch({ command: 'task' });
    assert.ok(events.includes('task'));
    view.initialization = Promise.resolve();
    view.execute = async () => { view.networkUsed = true; events.push('network'); };
    await view.dispatch({ command: 'sync' });
    assert.equal(events.filter((event) => event === 'check').length, 1);
    assert.ok(events.indexOf('network') < events.indexOf('check'));
    view.execute = async () => { events.push('local'); };
    await view.dispatch({ command: 'deleteClosed' });
    assert.equal(events.filter((event) => event === 'check').length, 1);
});

test('no cached closed issues produces no confirmation or deletion', async () => {
    const result = await run({ none: true });
    assert.equal(result.prompts, 0);
    assert.deepEqual(result.deleted, []);
    assert.equal(result.notices.length, 1);
});
