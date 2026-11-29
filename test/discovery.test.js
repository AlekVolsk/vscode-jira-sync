'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { JiraService } = require('../out/jira-service');

test('задачи скилла обнаруживаются и ищутся без внутреннего каталога', async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-discovery-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));
    const root = path.join(base, 'tasks');
    await fs.mkdir(path.join(root, 'EP-123'), { recursive: true });
    await fs.writeFile(path.join(root, 'EP-123', 'task.jira'), 'h1. EP-123 Заголовок\nПостановка');
    await fs.writeFile(path.join(root, 'EP-123', 'comments.jira'), 'Искомый комментарий');
    const service = new JiraService({ rootPath: root, storagePath: path.join(base, 'storage'),
        connectionId: 'fixture', serverUrl: 'https://jira.test', client: {} });
    const issues = await service.list();
    assert.equal(issues.length, 1);
    assert.equal(issues[0].summary, 'Заголовок');
    assert.equal((await service.search('Искомый'))[0].key, 'EP-123');
    await fs.rm(path.join(root, 'EP-123'), { recursive: true });
    assert.equal((await service.list()).length, 0);
});

test('локальные папки с произвольными именами видны по task.jira', async (t) => {
    const base = await fs.mkdtemp(path.join(os.tmpdir(), 'jira-local-'));
    t.after(() => fs.rm(base, { recursive: true, force: true }));
    for (const name of ['EP-n', 'local[1]', 'Без ключа']) {
        await fs.mkdir(path.join(base, name));
        await fs.writeFile(path.join(base, name, 'task.jira'), `h1. ${name} Заголовок`);
    }
    await fs.mkdir(path.join(base, 'empty'));
    const service = new JiraService({ rootPath: base, storagePath: path.join(base, 'storage'),
        connectionId: 'fixture', serverUrl: 'https://jira.test', client: {} });
    const issues = await service.list();
    assert.equal(issues.length, 3);
    assert.ok(issues.some((issue) => issue.key === 'EP-n'));
    assert.ok(issues.every((issue) => issue.summary === 'Заголовок'));
});
