'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { SyncError } = require('../out/sync-error');
const { JiraClient } = require('../out/jira-client');
const { normalizeServerUrl } = require('../out/connection');
const english = require('../i18n/en.json');
const russian = require('../i18n/ru.json');

test('SyncError preserves stable code and named parameters with an English diagnostic', () => {
    const error = new SyncError('httpStatus', { status: 503 });
    assert.ok(error instanceof Error);
    assert.equal(error.name, 'SyncError');
    assert.equal(error.code, 'httpStatus');
    assert.deepEqual(error.params, { status: 503 });
    assert.equal(error.message, 'Jira returned HTTP 503. Operation did not complete.');
    assert.throws(() => JiraClient.parseResponse(429, 'private response'), {
        code: 'httpStatus', params: { status: 429 },
    });
});

test('all diagnostic templates have English and Russian UI mappings with matching parameters', () => {
    for (const [code, template] of Object.entries(SyncError.messages)) {
        assert.equal(english[`errors.${code}`], template);
        const placeholders = (value) => (value.match(/\{\w+\}/g) || []).sort();
        assert.deepEqual(placeholders(russian[`errors.${code}`]), placeholders(template));
    }
});

test('invalid URLs and authentication failures expose structured codes', () => {
    assert.throws(() => normalizeServerUrl('not a URL'), { code: 'invalidServerUrl', params: {} });
    assert.throws(() => JiraClient.parseResponse(401, ''), { code: 'unauthorized', params: {} });
    assert.throws(() => JiraClient.parseResponse(403, ''), { code: 'forbidden', params: {} });
});

test('publication failure retains a structured cause and never retries POST', async () => {
    const client = new JiraClient('https://jira.test', 'token');
    let requests = 0;
    client.request = async () => {
        requests++;
        throw new SyncError('network');
    };
    const outcome = await client.publish('EP-1', 'Original Jira body', []);
    assert.equal(requests, 1);
    assert.equal(outcome.errorCode, 'publishUnknown');
    assert.deepEqual(outcome.errorCause, { code: 'network', params: {} });
    assert.deepEqual(outcome.errorParams, { detail: new SyncError('network').message });
    assert.match(outcome.error, /automatic retry is forbidden/);
});
