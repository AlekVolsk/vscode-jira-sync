// @ts-check
'use strict';
const fs = require('node:fs');
const path = require('node:path');

/** Shared UI dictionary with English fallback. */
class I18n {
    /** Supported VS Code language-pack locales. */
    static languages = ['en', 'cs', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pl', 'pt-br', 'ru', 'tr', 'zh-cn', 'zh-tw'];

    /** @param {string} locale */
    static normalize(locale) {
        const name = locale.toLowerCase();
        if (['zh-tw', 'zh-hk', 'zh-mo', 'zh-hant'].includes(name)) { return 'zh-tw'; }
        if (name.startsWith('zh')) { return 'zh-cn'; }
        if (name.startsWith('pt')) { return 'pt-br'; }
        const base = name.split('-')[0];
        return I18n.languages.includes(base) ? base : 'en';
    }

    /** @param {string} extensionPath @param {string} locale @param {string} [customFile] */
    constructor(extensionPath, locale, customFile = '') {
        this.strings = I18n.read(path.join(extensionPath, 'i18n', 'en.json'));
        const language = I18n.normalize(locale);
        if (language !== 'en') {
            try {
                this.strings = { ...this.strings, ...I18n.read(path.join(extensionPath, 'i18n', `${language}.json`)) };
            } catch { this.strings = { ...this.strings }; }
        }
        this.warning = '';
        if (customFile) {
            try {
                if (!path.isAbsolute(customFile)) { throw new Error('An absolute path is required.'); }
                const custom = I18n.read(customFile);
                for (const [key, value] of Object.entries(custom)) {
                    const base = this.strings[key];
                    if (base !== undefined) {
                        const parameters = (/** @type {string} */ text) =>
                            [...new Set(text.match(/\{\w+\}/g) || [])].sort().join(',');
                        if (parameters(base) !== parameters(value)) {
                            throw new Error('Translation parameters do not match.');
                        }
                    }
                }
                this.strings = { ...this.strings, ...custom };
            } catch {
                this.strings = I18n.read(path.join(extensionPath, 'i18n', 'en.json'));
                this.warning = this.t("errors.customTranslations");
            }
        }
    }

    /** @param {string} file @returns {Record<string,string>} */
    static read(file) {
        const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
        if (!data || typeof data !== 'object' || Array.isArray(data)
            || Object.values(data).some((value) => typeof value !== 'string')) {
            throw new Error('The translation dictionary must contain string values.');
        }
        return data;
    }

    /** @param {string} key @param {...(string|number)} params */
    t(key, ...params) {
        return (this.strings[key] || key).replace(/\{(\d+)\}/g, (match, index) =>
            params[Number(index)] === undefined ? match : String(params[Number(index)]));
    }

    /** @param {unknown} error */
    error(error) {
        if (!(error instanceof Error) && error && typeof error === 'object'
            && 'code' in error && typeof error.code === 'string' && 'params' in error
            && error.params && typeof error.params === 'object') {
            const params = /** @type {Record<string,unknown>} */ (error.params);
            return (this.strings[`errors.${error.code}`] || error.code).replace(/\{(\w+)\}/g, (match, key) =>
                params[key] === undefined ? match : String(params[key]));
        }
        if (error instanceof Error) {
            if ('code' in error && typeof error.code === 'string' && 'params' in error
                && error.params && typeof error.params === 'object') {
                const template = this.strings[`errors.${error.code}`] || error.message;
                const params = /** @type {Record<string,unknown>} */ (error.params);
                return template.replace(/\{(\w+)\}/g, (match, key) =>
                    params[key] === undefined ? match : String(params[key]));
            }
            return this.t(error.message);
        }
        return this.t("errors.unknown");
    }
}

module.exports.I18n = I18n;
