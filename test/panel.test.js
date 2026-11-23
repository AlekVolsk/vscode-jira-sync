'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { panelHtml } = require('../out/panel-html');
const fs = require('node:fs');
const path = require('node:path');

test('панель использует CSP nonce и внешние локальные ресурсы', () => {
    const html = panelHtml('fixture-nonce', 'https://local/panel.js', 'https://local/panel.css', 'https://local');
    assert.ok(html.includes("default-src 'none'"));
    assert.ok(html.includes("script-src 'nonce-fixture-nonce'"));
    assert.ok(!html.includes('unsafe-inline'));
    assert.ok(html.includes('type="password"'));
    assert.ok(html.includes('id="foldersSection" hidden'));
    assert.ok(html.includes('<span data-i18n="settings.token">'));
    assert.ok(!html.includes('<label for="token" data-i18n='));
    assert.ok(!html.includes('type="checkbox" data-i18n='));
});

test('клиент панели не вставляет данные через innerHTML', () => {
    const script = fs.readFileSync(path.join(__dirname, '../media/panel.js'), 'utf8');
    assert.ok(!script.includes('innerHTML'));
    assert.ok(script.includes("byId('token').value = ''"));
    assert.ok(script.includes('textContent'));
    assert.ok(!/[А-Яа-яЁё]/.test(script));
    assert.ok(script.includes('document.documentElement.lang = locale'));
});
