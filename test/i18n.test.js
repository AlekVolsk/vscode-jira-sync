'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { I18n } = require('../out/i18n');
const { SyncError } = require('../out/sync-error');
const root = path.join(__dirname, '..');

const placeholders = (text) => [...new Set(text.match(/\{\w+\}/g) || [])].sort();

test('все языки имеют одинаковые ключи и параметры', () => {
    const english = I18n.read(path.join(root, 'i18n/en.json'));
    for (const language of I18n.languages) {
        const dictionary = I18n.read(path.join(root, `i18n/${language}.json`));
        assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(english).sort(), language);
        for (const key of Object.keys(english)) {
            assert.deepEqual(placeholders(dictionary[key]), placeholders(english[key]), `${language}: ${key}`);
        }
    }
});

test('все ключи панели имеют английский источник', () => {
    const english = I18n.read(path.join(root, 'i18n/en.json'));
    const html = fs.readFileSync(path.join(root, 'out/panel-html.js'), 'utf8');
    for (const [, key] of html.matchAll(/data-i18n(?:-title|-aria|-placeholder)?="([^"]+)"/g)) {
        assert.ok(key in english, key);
    }
    for (const file of ['out/sync-view.js', 'media/panel.js']) {
        const source = fs.readFileSync(path.join(root, file), 'utf8');
        for (const [, quote, key] of source.matchAll(/\bt\((['"])((?:\\.|(?!\1).)*)\1/g)) {
            const decoded = quote === '"' ? JSON.parse(`"${key}"`) : key.replace(/\\n/g, '\n').replace(/\\'/g, "'");
            assert.ok(decoded in english, decoded);
        }
    }
});

test('манифесты покрывают все базовые ключи', () => {
    const english = I18n.read(path.join(root, 'package.nls.json'));
    const manifest = fs.readFileSync(path.join(root, 'package.json'), 'utf8');
    for (const [, key] of manifest.matchAll(/%([^%]+)%/g)) assert.ok(key in english, key);
    for (const language of I18n.languages.filter((item) => item !== 'en')) {
        const dictionary = I18n.read(path.join(root, `package.nls.${language}.json`));
        assert.deepEqual(Object.keys(dictionary).sort(), Object.keys(english).sort());
        for (const key of Object.keys(english)) {
            assert.deepEqual(placeholders(dictionary[key]), placeholders(english[key]), `${language}: ${key}`);
        }
    }
});

test('core-коды покрыты словарями', () => {
    const messages = SyncError.messages;
    const english = I18n.read(path.join(root, 'i18n/en.json'));
    for (const key of Object.keys(messages)) assert.equal(english[`errors.${key}`], messages[key], key);
});

test('локали нормализуются и неизвестный язык использует английский', () => {
    assert.equal(I18n.normalize('ru-RU'), 'ru');
    assert.equal(I18n.normalize('zh-Hant'), 'zh-tw');
    assert.equal(I18n.normalize('pt-PT'), 'pt-br');
    assert.equal(I18n.normalize('xx'), 'en');
});

test('структурированные ошибки переводятся с именованными параметрами', () => {
    const i18n = new I18n(root, 'ru');
    const error = new SyncError('httpStatus', { status: 503 });
    assert.ok(i18n.error(error).includes('503'));
    assert.equal(i18n.error(error), i18n.error({ code: 'httpStatus', params: { status: 503 } }));
    assert.ok(!i18n.error(error).includes('{status}'));
});

test('пользовательский словарь дополняет английский, ошибки не ломают загрузку', (t) => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'jira-i18n-'));
    t.after(() => fs.rmSync(temporary, { recursive: true, force: true }));
    const file = path.join(temporary, 'custom.json');
    fs.writeFileSync(file, '{"Example {0}":"Пример {0}"}');
    const i18n = new I18n(root, 'en', file);
    assert.equal(i18n.t('Example {0}', 42), 'Пример 42');
    assert.equal(i18n.t('Unknown {0}', 'value'), 'Unknown value');
    fs.writeFileSync(file, '{"invalid":1}');
    assert.ok(new I18n(root, 'en', file).warning);
    assert.ok(new I18n(root, 'en', 'relative.json').warning);
    const english = I18n.read(path.join(root, 'i18n/en.json'));
    const parameterKey = Object.keys(english).find((key) => /\{\w+\}/.test(english[key]));
    assert.ok(parameterKey);
    fs.writeFileSync(file, JSON.stringify({ [parameterKey]: 'Missing parameters' }));
    assert.ok(new I18n(root, 'en', file).warning);
});
