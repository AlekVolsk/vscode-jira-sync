'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { JiraClient } = require('../out/jira-client');

test('успешный объект JSON', () => {
    assert.deepEqual(JiraClient.parseResponse(200, '{"key":"EP-1"}'), { key: 'EP-1' });
});
test('ошибки статуса не раскрывают тело ответа', () => {
    for (const status of [301, 401, 403, 404, 429, 500, 503]) {
        assert.throws(() => JiraClient.parseResponse(status, 'private-fixture'), (error) => {
            assert.equal(error.message.includes('private-fixture'), false);
            return true;
        });
    }
});
test('200 с HTML, строкой недоступности или неверной формой не является успехом', () => {
    for (const body of ['<html>offline</html>', '123456 unavailable', 'null', '[]', '"text"']) {
        assert.throws(() => JiraClient.parseResponse(200, body), /instead of JSON/);
    }
});
test('401 и 403 различаются', () => {
    assert.throws(() => JiraClient.parseResponse(401, ''), /Replace/);
    assert.throws(() => JiraClient.parseResponse(403, ''), /Check account permissions/);
});
