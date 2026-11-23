'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { normalizeServerUrl, secretKey, parseCredentials } = require('../out/connection');

test('HTTPS и context path нормализуются', () => {
    assert.equal(normalizeServerUrl('https://EXAMPLE.org/jira/'), 'https://example.org/jira');
});
test('небезопасные адреса отклоняются', () => {
    for (const url of ['http://example.org', 'https://user:pass@example.org', 'https://example.org?a=1']) {
        assert.throws(() => normalizeServerUrl(url));
    }
});
test('ключ секрета зависит от UUID, не от адреса', () => {
    assert.equal(secretKey('4bf021f3-54a0-43c0-9249-2b003d35b6b4'),
        'jiraSync.connection.4bf021f3-54a0-43c0-9249-2b003d35b6b4.credentials.v1');
    assert.throws(() => secretKey('../invalid'));
});
test('токен привязан к серверу и context path', () => {
    const raw = JSON.stringify({ serverUrl: 'https://example.org/jira', token: 'fixture' });
    assert.equal(parseCredentials(raw, 'https://example.org/jira/').token, 'fixture');
    assert.throws(() => parseCredentials(raw, 'https://other.example.org/jira'));
    assert.throws(() => parseCredentials(raw, 'https://example.org/other'));
});
test('пустой токен и переносы отклоняются', () => {
    for (const token of ['', ' ', 'a\nb']) {
        assert.throws(() => parseCredentials(JSON.stringify({ serverUrl: 'https://example.org', token }),
            'https://example.org'));
    }
});
