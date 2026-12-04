// @ts-check
'use strict';
const { JiraClient } = require('./jira-client');
const { SyncError } = require('./sync-error');

/** Session-only resolution snapshots isolated by connection, server, and task root. */
class IssueResolutions {
    constructor() {
        /** @type {Map<string, Map<string, boolean>>} */
        this.snapshots = new Map();
    }

    /** @param {string} scope @param {string} key */
    isClosed(scope, key) {
        return this.snapshots.get(scope)?.get(key) === true;
    }

    /** @param {string} scope @param {string} key */
    forget(scope, key) {
        this.snapshots.get(scope)?.delete(key);
    }

    /** @param {string} scope @param {string[]} keys @param {JiraClient} client */
    async refresh(scope, keys, client) {
        const validKeys = [...new Set(keys.filter((key) => /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key)))];
        /** @type {Map<string, boolean>} */
        const snapshot = new Map();
        for (let offset = 0; offset < validKeys.length; offset += 100) {
            const batch = validKeys.slice(offset, offset + 100);
            const requested = new Set(batch);
            const seen = new Set();
            for (let start = 0; ; ) {
                const query = encodeURIComponent(`key in (${batch.join(',')}) ORDER BY key ASC`)
                    .replace(/\(/g, '%28').replace(/\)/g, '%29');
                const page = JiraClient.record(await client.getJson(
                    `search?jql=${query}&fields=resolution&startAt=${start}&maxResults=100`));
                if (!Array.isArray(page.issues) || !Number.isSafeInteger(page.total) || Number(page.total) < 0) {
                    throw new SyncError('unexpectedResponse');
                }
                for (const raw of page.issues) {
                    const issue = JiraClient.record(raw);
                    if (typeof issue.key !== 'string' || !requested.has(issue.key) || seen.has(issue.key)) {
                        throw new SyncError('unexpectedResponse');
                    }
                    seen.add(issue.key);
                    const fields = JiraClient.record(issue.fields);
                    if (fields.resolution === null) { snapshot.set(issue.key, false); }
                    else if (fields.resolution && typeof fields.resolution === 'object') {
                        const resolution = JiraClient.record(fields.resolution);
                        if (typeof resolution.id === 'string' && /^\d+$/.test(resolution.id)) {
                            snapshot.set(issue.key, true);
                        }
                    }
                }
                start += page.issues.length;
                if (start >= Number(page.total)) { break; }
                if (!page.issues.length) { throw new SyncError('unexpectedResponse'); }
            }
        }
        this.snapshots.set(scope, snapshot);
    }
}

module.exports.IssueResolutions = IssueResolutions;
