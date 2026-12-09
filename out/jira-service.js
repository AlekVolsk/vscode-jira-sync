// @ts-check
'use strict';
const { SyncError } = require('./sync-error');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs/promises');
const { JiraClient } = require('./jira-client');
const { JiraStore } = require('./jira-store');

/**
 * @typedef {{id:string,name:string,path:string,obsolete:boolean,size:number,checksum:string}} AttachmentEntry
 * @typedef {{key:string,summary:string,directory:string,syncedAt:string,
 * links:{key:string,type:string,direction:string}[],description:string,
 * attachments:AttachmentEntry[],managed:string[]}} IssueEntry
 */

/** Explicit import and publication without background network operations. */
class JiraService {
    /** @type {Set<string>} */
    static activeRoots = new Set();

    /**
     * @param {{rootPath:string,storagePath:string,connectionId:string,serverUrl:string,
     * client:JiraClient,includeIssueHeading?:boolean}} options
     */
    constructor(options) {
        this.client = options.client;
        this.store = new JiraStore(options.rootPath, options.storagePath,
            `${options.connectionId}\n${options.serverUrl}\n${path.resolve(options.rootPath)}`);
        this.serverUrl = options.serverUrl;
        this.includeIssueHeading = options.includeIssueHeading ?? false;
        this.busy = false;
    }

    /** @returns {Promise<IssueEntry[]>} */
    async list() {
        /** @type {Record<string, IssueEntry>} */
        let metadata = {};
        try { metadata = await this.store.registry(); }
        catch { metadata = {}; }
        let folders;
        try { folders = await fs.readdir(this.store.root, { withFileTypes: true }); }
        catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return []; }
            throw error;
        }
        /** @type {IssueEntry[]} */
        const result = [];
        for (const folder of folders) {
            if (!folder.isDirectory()) { continue; }
            const directory = path.join(this.store.root, folder.name);
            await this.store.safe(directory);
            let text;
            try {
                await this.store.safe(path.join(directory, 'task.jira'));
                text = await fs.readFile(path.join(directory, 'task.jira'), 'utf8');
            } catch { continue; }
            const heading = text.split(/\r?\n/, 1)[0];
            const title = heading.replace(/^h1\.\s*/, '');
            const summary = title.startsWith(folder.name) ? title.slice(folder.name.length).trimStart() : title;
            result.push(metadata[folder.name] || {
                key: folder.name, summary: summary || folder.name, directory, syncedAt: '',
                links: [], description: text, attachments: [], managed: [],
            });
        }
        return result.sort((a, b) => a.key.localeCompare(b.key));
    }

    /** @param {string} key @param {AbortSignal} [signal] */
    async importIssue(key, signal) { return this.syncIssue(key, signal); }

    /** @param {string} key @param {AbortSignal} [signal] @returns {Promise<IssueEntry>} */
    async syncIssue(key, signal) {
        if (this.busy || JiraService.activeRoots.has(this.store.root)) {
            throw new SyncError('operationBusy');
        }
        JiraService.activeRoots.add(this.store.root);
        this.busy = true;
        let release;
        try {
            release = await this.store.acquire();
            const registry = await this.store.registry();
            const issue = await this.client.getIssue(key, signal);
            const fields = JiraClient.record(issue.fields);
            if (typeof fields.summary !== 'string' ||
                !(fields.description === null || typeof fields.description === 'string')) {
                throw new SyncError('invalidIssue');
            }
            /** @type {Map<string,Buffer>} */
            const files = new Map();
            /** @type {AttachmentEntry[]} */
            const attachments = [];
            if (!Array.isArray(fields.attachment)) { throw new SyncError('invalidAttachments'); }
            const names = fields.attachment.map((raw) => String(JiraClient.record(raw).filename).toLowerCase());
            for (const raw of fields.attachment) {
                const item = JiraClient.record(raw);
                if (typeof item.id !== 'string' || !/^\d+$/.test(item.id) ||
                    typeof item.filename !== 'string' || typeof item.content !== 'string') {
                    throw new SyncError('invalidAttachment');
                }
                const safe = JiraStore.safeName(item.filename);
                const conflict = safe !== item.filename || names.filter((name) =>
                    name === String(item.filename).toLowerCase()).length > 1 ||
                    ['task.jira', 'comments.jira', '_obsolete'].includes(safe.toLowerCase());
                const relative = conflict ? `${item.id}-${safe}` : safe;
                const old = registry[key]?.attachments.find((entry) => entry.id === item.id);
                let data;
                if (old) {
                    const oldPath = path.join(this.store.root, key, old.path);
                    await this.store.safe(oldPath);
                    data = await fs.readFile(oldPath);
                    if (crypto.createHash('sha256').update(data).digest('hex') !== old.checksum) {
                        data = await this.client.downloadAttachment(item.content, signal);
                    }
                } else { data = await this.client.downloadAttachment(item.content, signal); }
                if (typeof item.size !== 'number' || data.length !== item.size) {
                    throw new SyncError('attachmentSizeMismatch');
                }
                files.set(relative, data);
                attachments.push({ id: item.id, name: item.filename, path: relative, obsolete: false,
                    size: data.length, checksum: crypto.createHash('sha256').update(data).digest('hex') });
            }
            for (const old of registry[key]?.attachments || []) {
                if (attachments.some((entry) => entry.id === old.id)) { continue; }
                const source = path.join(this.store.root, key, old.path);
                await this.store.safe(source);
                const relative = `_obsolete/${old.id}-${JiraStore.safeName(old.name)}`;
                files.set(relative, await fs.readFile(source));
                attachments.push({ ...old, path: relative, obsolete: true });
            }
            const links = JiraService.links(fields.issuelinks);
            const section = ['----', 'h2. Jira Sync', `* Key: ${key}`, `* Summary: ${fields.summary}`,
                `* Jira: [${this.serverUrl}/browse/${key}|${this.serverUrl}/browse/${key}]`,
                ...links.map((link) => `* Link: ${link.direction} ${link.type} ${link.key}`),
                'h3. Attachments', ...attachments.map((item) =>
                    `* ${item.obsolete ? 'Archived: ' : ''}[${item.name}|${item.path}] (ID ${item.id})`)].join('\n');
            const heading = this.includeIssueHeading ? `h1. ${key}. ${fields.summary}\n\n` : '';
            files.set('task.jira', Buffer.from(`${heading}${fields.description || ''}\n\n${section}\n`));
            const comments = issue.comments.map((comment) => {
                if (typeof comment.body !== 'string') { throw new SyncError('invalidComment'); }
                const author = JiraClient.record(comment.author);
                return `h2. ID ${String(comment.id || "")} — ${String(author.displayName || '')} — ` +
                    `${String(comment.created || '')}\n\n${comment.body}`;
            });
            files.set('comments.jira', Buffer.from(comments.join('\n\n----\n\n') + '\n'));
            signal?.throwIfAborted();
            const entry = { key, summary: fields.summary, directory: path.join(this.store.root, key),
                syncedAt: new Date().toISOString(), links, description: fields.description || '', attachments,
                managed: [...new Set([...(registry[key]?.managed || []), ...files.keys()])] };
            await this.store.commit(entry, files, registry);
            return entry;
        } finally {
            await release?.();
            this.busy = false;
            JiraService.activeRoots.delete(this.store.root);
        }
    }

    /** @param {unknown} value @returns {{key:string,type:string,direction:string}[]} */
    static links(value) {
        if (!Array.isArray(value)) { return []; }
        /** @type {{key:string,type:string,direction:string}[]} */
        const keys = [];
        for (const raw of value) {
            const link = JiraClient.record(raw);
            for (const direction of ['inward', 'outward']) {
                const target = link[`${direction}Issue`];
                if (!target) { continue; }
                const issue = JiraClient.record(target);
                if (typeof issue.key === 'string' && /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(issue.key)) {
                    const type = link.type ? JiraClient.record(link.type) : {};
                    keys.push({ key: issue.key, type: String(type[direction] || type.name || ''), direction });
                }
            }
        }
        return [...keys];
    }

    /** @param {string} query @param {AbortSignal} [signal] */
    async search(query, signal) {
        /** @type {{key:string,source:string,file:string,fragment:string}[]} */
        const results = [];
        if (!query.trim()) { return results; }
        for (const entry of await this.list()) {
            signal?.throwIfAborted();
            if (results.length >= 200) { break; }
            const metadata = [entry.key, entry.summary, ...entry.links.map((link) =>
                `${link.key} ${link.type}`), ...entry.attachments.map((item) => item.name)].join(' ');
            if (metadata.toLocaleLowerCase().includes(query.toLocaleLowerCase())) {
                results.push({ key: entry.key, source: 'metadata',
                    file: path.join(entry.directory, 'task.jira'), fragment: metadata.slice(0, 200) });
            }
            for (const source of ['task.jira', 'comments.jira']) {
                signal?.throwIfAborted();
                if (results.length >= 200) { break; }
                const file = path.join(this.store.root, entry.key, source);
                await this.store.safe(file);
                const text = await fs.readFile(file, 'utf8');
                const offset = text.toLocaleLowerCase().indexOf(query.toLocaleLowerCase());
                if (offset >= 0) {
                    results.push({ key: entry.key, source, file,
                        fragment: text.slice(Math.max(0, offset - 40), offset + query.length + 80) });
                }
            }
        }
        return results;
    }

    /**
     * @param {string} key @param {string} body @param {{name:string,data:Buffer}[]} files
     * @param {AbortSignal} [signal]
     */
    async publish(key, body, files, signal) {
        if (this.busy || JiraService.activeRoots.has(this.store.root)) {
            throw new SyncError('operationBusy');
        }
        JiraService.activeRoots.add(this.store.root);
        this.busy = true;
        let release;
        try {
            release = await this.store.acquire();
            await this.store.registry();
            const attempt = path.join(this.store.storage, `publish-${crypto.randomUUID()}.json`);
            await fs.writeFile(attempt, JSON.stringify({ key, startedAt: new Date().toISOString(),
                state: 'pending', files: files.map((file) => file.name) }), { flag: 'wx' });
            const outcome = await this.client.publish(key, body, files, signal);
            try {
                await fs.writeFile(attempt, JSON.stringify({ key, finishedAt: new Date().toISOString(), outcome }));
            } catch {
                const failure = new SyncError('publishNotRecorded', { detail: outcome.error || '' });
                outcome.error = failure.message;
                outcome.errorCode = failure.code;
                outcome.errorParams = failure.params;
            }
            return outcome;
        }
        finally {
            await release?.();
            this.busy = false;
            JiraService.activeRoots.delete(this.store.root);
        }
    }
}
module.exports.JiraService = JiraService;
