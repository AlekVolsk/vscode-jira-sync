// @ts-check
'use strict';
const { SyncError } = require('./sync-error');

/** @param {string} value @returns {string} */
function normalizeServerUrl(value) {
    let url;
    try { url = new URL(value); }
    catch { throw new SyncError('invalidServerUrl'); }
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) {
        throw new SyncError('invalidServerUrl');
    }
    return url.href.replace(/\/+$/, '');
}

/** @param {string} id @returns {string} */
function secretKey(id) {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
        throw new SyncError('invalidConnectionId');
    }
    return `jiraSync.connection.${id}.credentials.v1`;
}

/** @param {string} raw @param {string} serverUrl @returns {{serverUrl: string, token: string}} */
function parseCredentials(raw, serverUrl) {
    let value;
    try { value = JSON.parse(raw); }
    catch { throw new SyncError('invalidCredentials'); }
    if (!value || typeof value.serverUrl !== 'string' || typeof value.token !== 'string'
        || !value.token.trim() || /[\r\n]/.test(value.token)) {
        throw new SyncError('invalidCredentials');
    }
    const normalized = normalizeServerUrl(serverUrl);
    if (normalizeServerUrl(value.serverUrl) !== normalized) {
        throw new SyncError('serverChanged');
    }
    return { serverUrl: normalized, token: value.token };
}

module.exports.normalizeServerUrl = normalizeServerUrl;
module.exports.secretKey = secretKey;
module.exports.parseCredentials = parseCredentials;
