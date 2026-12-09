'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { JiraService } = require('../out/jira-service');
const { JiraStore } = require('../out/jira-store');
const { JiraClient } = require('../out/jira-client');

async function fixture(t, options = {}) {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-service-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));
    let attachments = [{ id: '1', filename: '../file.txt', content: 'https://jira.test/a', size: 3 }];
    const client = {
        getIssue: async () => ({ fields: { summary: 'Title', description: 'wiki *raw*',
            attachment: attachments, issuelinks: [{ outwardIssue: { key: 'EP-2' } }] },
        comments: [{ body: 'comment needle', author: { displayName: 'User' }, created: 'today' }] }),
        downloadAttachment: async () => Buffer.from('abc'),
        publish: async () => ({ uploaded: [], commentPublished: true }),
    };
    const service = new JiraService({ rootPath: path.join(base, 'tasks'), storagePath: path.join(base, 'storage'),
        connectionId: 'test', serverUrl: 'https://jira.test', client, ...options });
    return { service, base, setAttachments: (value) => { attachments = value; } };
}

test('import, raw wiki, search, obsolete archive, unknown files preserved', async (t) => {
    const { service, setAttachments } = await fixture(t);
    const entry = await service.importIssue('EP-1');
    assert.equal(entry.links[0].key, 'EP-2');
    assert.ok((await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8'))
        .includes('* Jira: [https://jira.test/browse/EP-1|https://jira.test/browse/EP-1]'));
    assert.match(await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8'), /^wiki \*raw\*/);
    await fs.writeFile(path.join(entry.directory, 'mine.txt'), 'keep');
    assert.equal((await service.search('needle'))[0].source, 'comments.jira');
    setAttachments([]);
    const next = await service.syncIssue('EP-1');
    assert.equal(next.attachments[0].obsolete, true);
    assert.equal(await fs.readFile(path.join(entry.directory, next.attachments[0].path), 'utf8'), 'abc');
    await assert.rejects(fs.stat(path.join(entry.directory, entry.attachments[0].path)));
    assert.equal(await fs.readFile(path.join(entry.directory, 'mine.txt'), 'utf8'), 'keep');
    await service.syncIssue('EP-1');
    const task = await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8');
    assert.equal(task.match(/h2\. Jira Sync/g).length, 1);
});

test('issue heading is optional, precedes the description and does not accumulate on sync', async (t) => {
    const { service } = await fixture(t, { includeIssueHeading: true });
    const entry = await service.importIssue('EP-1');
    const taskPath = path.join(entry.directory, 'task.jira');
    const commentsPath = path.join(entry.directory, 'comments.jira');
    const expectedPrefix = 'h1. EP-1. Title\n\nwiki *raw*\n\n----\nh2. Jira Sync\n';
    assert.ok((await fs.readFile(taskPath, 'utf8')).startsWith(expectedPrefix));
    assert.equal(entry.description, 'wiki *raw*');
    const comments = await fs.readFile(commentsPath, 'utf8');
    assert.ok(comments.startsWith('h2. ID '));
    await service.syncIssue('EP-1');
    const task = await fs.readFile(taskPath, 'utf8');
    assert.ok(task.startsWith(expectedPrefix));
    assert.equal(task.match(/h1\. EP-1\. Title/g).length, 1);
    assert.equal(await fs.readFile(commentsPath, 'utf8'), comments);
    service.includeIssueHeading = false;
    await service.syncIssue('EP-1');
    assert.equal(await fs.readFile(taskPath, 'utf8'), task.slice('h1. EP-1. Title\n\n'.length));
});

test('issue heading is disabled when explicitly set to false', async (t) => {
    const { service } = await fixture(t, { includeIssueHeading: false });
    const entry = await service.importIssue('EP-1');
    assert.ok((await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8')).startsWith('wiki *raw*\n\n'));
});

test('папки остаются видимыми и обновляются после потери метаданных', async (t) => {
    const { service } = await fixture(t);
    const entry = await service.importIssue('EP-1');
    await fs.unlink(path.join(service.store.storage, 'registry.json'));
    assert.equal((await service.list())[0].key, 'EP-1');
    await service.syncIssue('EP-1');
    assert.match(await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8'), /wiki/);
});

test('symlinks rejected and size mismatch fails before commit', async (t) => {
    const { service, base, setAttachments } = await fixture(t);
    setAttachments([{ id: '1', filename: 'x', content: 'https://jira.test/a', size: 4 }]);
    await assert.rejects(service.importIssue('EP-1'), /Attachment size/);
    await fs.mkdir(service.store.root, { recursive: true });
    await fs.symlink(base, path.join(service.store.root, 'EP-1'));
    setAttachments([]);
    await assert.rejects(service.importIssue('EP-1'), /Symbolic links/);
});

test('unsafe attachment origin rejected before request and safe filenames', async () => {
    const client = new JiraClient('https://jira.test', 'secret');
    await assert.rejects(client.downloadAttachment('https://other.test/a'), /origin/);
    await assert.rejects(client.downloadAttachment('http://jira.test/a'), /origin/);
    assert.equal(JiraStore.safeName('CON'), '_CON');
    assert.equal(JiraStore.relative('../escape'), false);
});

test('pagination fetches every page', async () => {
    const client = new JiraClient('https://jira.test', 'secret');
    const calls = [];
    client.getJson = async (endpoint) => {
        calls.push(endpoint);
        if (!endpoint.includes('/comment')) { return { fields: {} }; }
        return { total: 2, comments: [{ body: String(calls.length) }] };
    };
    assert.equal((await client.getIssue('EP-1')).comments.length, 2);
    assert.match(calls[2], /startAt=1/);
});

test('publication partial outcome never retries POST and uses accepted names', async () => {
    const client = new JiraClient('https://jira.test', 'secret');
    const calls = [];
    client.request = async (_url, method, body) => {
        calls.push({ method, body: body.toString() });
        if (calls.length === 1) {
            return { status: 200, data: Buffer.from('[{"filename":"accepted.txt"}]') };
        }
        throw new Error('network');
    };
    const result = await client.publish('EP-1', 'body', [{ name: 'input.txt', data: Buffer.from('x') }]);
    assert.deepEqual(result.uploaded, ['accepted.txt']);
    assert.equal(result.commentPublished, false);
    assert.match(result.error, /may be unknown/);
    assert.equal(calls.length, 2);
    assert.match(calls[1].body, /\[\^accepted.txt\]/);
});


test('HTTPS transport sends PAT, retries GET only, and never follows redirect', async (t) => {
    const https = require('node:https');
    const { EventEmitter } = require('node:events');
    const original = https.request;
    t.after(() => { https.request = original; });
    const calls = [];
    const statuses = [503, 200, 302];
    https.request = (url, options, callback) => {
        calls.push({ url: String(url), options });
        const request = new EventEmitter();
        request.setTimeout = () => request;
        request.end = () => {
            const response = new EventEmitter();
            response.statusCode = statuses.shift();
            callback(response);
            process.nextTick(() => {
                response.emit('data', Buffer.from('{"ok":true}'));
                response.emit('end');
            });
        };
        return request;
    };
    const client = new JiraClient('https://jira.test/context', 'secret');
    client.pause = async () => {};
    assert.deepEqual(await client.getJson('myself'), { ok: true });
    assert.equal(calls.length, 2);
    assert.equal(calls[0].options.headers.Authorization, 'Bearer secret');
    assert.equal(calls[0].url, 'https://jira.test/context/rest/api/2/myself');
    await assert.rejects(client.downloadAttachment('https://jira.test/attachment'), /redirected/);
    assert.equal(calls.length, 3);
});

test('transaction journal rolls back interrupted swap', async (t) => {
    const { service } = await fixture(t);
    const entry = await service.importIssue('EP-1');
    const stage = path.join(service.store.root, '.stage-test');
    const backup = path.join(service.store.root, '.backup-test');
    await fs.mkdir(stage);
    await fs.rename(entry.directory, backup);
    await fs.writeFile(path.join(service.store.storage, 'journal.json'), JSON.stringify({
        target: entry.directory, stage, backup, registry: '{}',
    }));
    assert.equal((await service.list()).length, 1);
    assert.match(await fs.readFile(path.join(entry.directory, 'task.jira'), 'utf8'), /wiki/);
    await assert.rejects(fs.stat(stage));
});


test('metadata search cancellation, exclusive lock and publication journal', async (t) => {
    const { service } = await fixture(t);
    await service.importIssue('EP-1');
    assert.equal((await service.search('EP-2'))[0].source, 'metadata');
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(service.search('wiki', controller.signal));
    const release = await service.store.acquire();
    await assert.rejects(service.store.acquire(), /locked/);
    await release();
    await service.publish('EP-1', 'body', []);
    const attempts = (await fs.readdir(service.store.storage)).filter((name) => name.startsWith('publish-'));
    assert.equal(attempts.length, 1);
    const attempt = JSON.parse(await fs.readFile(path.join(service.store.storage, attempts[0]), 'utf8'));
    assert.equal(attempt.outcome.commentPublished, true);
});

test('new unknown attachment collision aborts without overwriting', async (t) => {
    const { service, setAttachments } = await fixture(t);
    setAttachments([]);
    const entry = await service.importIssue('EP-1');
    await fs.writeFile(path.join(entry.directory, 'new.txt'), 'mine');
    setAttachments([{ id: '2', filename: 'new.txt', content: 'https://jira.test/a', size: 3 }]);
    await assert.rejects(service.syncIssue('EP-1'), /Local attachment conflict/);
    assert.equal(await fs.readFile(path.join(entry.directory, 'new.txt'), 'utf8'), 'mine');
});
