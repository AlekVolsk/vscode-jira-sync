'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { IssueResolutions } = require('../out/issue-resolutions');
const { JiraClient } = require('../out/jira-client');

const issue = (key, resolution) => ({ key, fields: { resolution } });

test('resolution IDs determine closure independently of names; unknown and omitted issues stay unknown', async () => {
    const state = new IssueResolutions();
    const calls = [];
    await state.refresh('scope', ['EP-1', 'EP-2', 'EP-3', 'EP-4', 'EP-n'], {
        getJson: async (endpoint) => {
            calls.push(endpoint);
            return { total: 3, issues: [issue('EP-1', { id: '10000', name: 'Anything' }),
                issue('EP-2', null), issue('EP-3', { name: 'Done' })] };
        },
    });
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes('fields=resolution'));
    assert.ok(!decodeURIComponent(calls[0]).includes('EP-n'));
    assert.equal(state.isClosed('scope', 'EP-1'), true);
    for (const key of ['EP-2', 'EP-3', 'EP-4']) assert.equal(state.isClosed('scope', key), false);
    assert.equal(state.isClosed('other', 'EP-1'), false);
    state.forget('scope', 'EP-1');
    assert.equal(state.isClosed('scope', 'EP-1'), false);
});

test('pagination follows actual server page size and batches long lists', async () => {
    const state = new IssueResolutions();
    const keys = Array.from({ length: 205 }, (_, i) => `EP-${i + 1}`);
    const calls = [];
    await state.refresh('scope', keys, { getJson: async (endpoint) => {
        const params = new URLSearchParams(endpoint.split('?')[1]);
        const batch = params.get('jql').match(/EP-\d+/g);
        const start = Number(params.get('startAt'));
        calls.push(endpoint);
        return { total: batch.length, issues: batch.slice(start, start + 40).map((key) => issue(key, { id: '1' })) };
    } });
    assert.equal(calls.length, 7);
    assert.ok(keys.every((key) => state.isClosed('scope', key)));
});

test('failed checks preserve last snapshot; successful reopen or omission clears closure', async () => {
    const state = new IssueResolutions();
    await state.refresh('scope', ['EP-1'], {
        getJson: async () => ({ total: 1, issues: [issue('EP-1', { id: '1' })] }),
    });
    await assert.rejects(state.refresh('scope', ['EP-1'], { getJson: async () => { throw Error('offline'); } }));
    assert.equal(state.isClosed('scope', 'EP-1'), true);
    await state.refresh('scope', ['EP-1'], { getJson: async () => ({ total: 1, issues: [issue('EP-1', null)] }) });
    assert.equal(state.isClosed('scope', 'EP-1'), false);
    await state.refresh('scope', ['EP-1'], { getJson: async () => ({ total: 0, issues: [] }) });
    assert.equal(state.isClosed('scope', 'EP-1'), false);
});

test('invalid pages, duplicates and keys outside the request are rejected', async () => {
    for (const page of [ {}, { total: 1, issues: [] },
        { total: 1, issues: [issue('EP-2', null)] },
        { total: 2, issues: [issue('EP-1', null), issue('EP-1', null)] } ]) {
        await assert.rejects(new IssueResolutions().refresh('scope', ['EP-1'], { getJson: async () => page }));
    }
});

test('resolution query passes real client path validation and retains HTTP error codes', async () => {
    const client = new JiraClient('https://jira.example.org/jira', 'fixture');
    let requests = 0;
    client.request = async (url) => {
        requests++;
        assert.equal(url.searchParams.get('jql'), 'key in (EP-1) ORDER BY key ASC');
        return { status: 200, data: Buffer.from(JSON.stringify({ total: 1,
            issues: [issue('EP-1', { id: '1' })] })) };
    };
    const state = new IssueResolutions();
    await state.refresh('scope', ['EP-1'], client);
    assert.equal(requests, 1);
    assert.equal(state.isClosed('scope', 'EP-1'), true);
    client.request = async () => ({ status: 503, data: Buffer.from('private response') });
    await assert.rejects(state.refresh('scope', ['EP-1'], client), (error) =>
        error.httpStatus === 503 && error.code === 'httpStatus' && !error.message.includes('private response'));
});

test('no valid keys causes no Jira request', async () => {
    await new IssueResolutions().refresh('scope', ['EP-n'], { getJson: () => { throw Error('network'); } });
});
