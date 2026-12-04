// @ts-check
'use strict';
const { SyncError } = require('./sync-error');
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');

/** Workspace registry and recoverable filesystem transactions. */
class JiraStore {
    /** @param {string} rootPath @param {string} storagePath @param {string} identity */
    constructor(rootPath, storagePath, identity) {
        this.root = path.resolve(rootPath);
        this.storage = path.join(path.resolve(storagePath), crypto.createHash('sha256').update(identity).digest('hex'));
        /** @type {Set<string>} */
        this.locks = new Set();
    }

    /** Interprocess lock; a remaining lock requires explicit owner verification. */
    async acquire() {
        await this.safe(this.root);
        await fs.mkdir(this.root, { recursive: true });
        const lock = path.join(this.root, '.jira-sync-lock');
        try { await fs.mkdir(lock); }
        catch { throw new SyncError('folderLocked'); }
        try { await fs.writeFile(path.join(lock, 'owner.json'), JSON.stringify({ pid: process.pid })); }
        catch (error) { await fs.rmdir(lock); throw error; }
        return async () => {
            await fs.unlink(path.join(lock, 'owner.json'));
            await fs.rmdir(lock);
        };
    }

    /** @param {string} target */
    async safe(target) {
        const absolute = path.resolve(target);
        const parts = absolute.split(path.sep);
        let current = path.parse(absolute).root;
        for (const part of parts.filter(Boolean)) {
            current = path.join(current, part);
            try {
                if ((await fs.lstat(current)).isSymbolicLink()) { throw new SyncError('symlinkForbidden'); }
            } catch (error) {
                if (!(error instanceof Error) || !('code' in error) || error.code !== 'ENOENT') { throw error; }
            }
        }
    }

    /** @param {string} value */
    static safeName(value) {
        const clean = value.normalize('NFC').replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
            .replace(/[. ]+$/g, '').slice(0, 100);
        return !clean || /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(clean) ? `_${clean}` : clean;
    }

    /** @param {unknown} value */
    static relative(value) {
        return typeof value === 'string' && !value.includes('\\') && !path.isAbsolute(value) &&
            value.split('/').every((part) => Boolean(part) && part !== '.' && part !== '..');
    }

    /** @returns {Promise<Record<string, import('./jira-service').IssueEntry>>} */
    async registry() {
        await this.safe(this.storage);
        await fs.mkdir(this.storage, { recursive: true });
        await this.recover();
        try {
            const value = JSON.parse(await fs.readFile(path.join(this.storage, 'registry.json'), 'utf8'));
            if (!value || typeof value !== 'object' || Array.isArray(value)) { throw new SyncError('invalidRegistry'); }
            for (const [key, entry] of Object.entries(value)) {
                if (!/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key) || !entry || entry.key !== key ||
                    !Array.isArray(entry.managed) || !Array.isArray(entry.attachments) ||
                    entry.managed.some((/** @type {unknown} */ name) => !JiraStore.relative(name)) ||
                    entry.attachments.some((/** @type {{path?:unknown}} */ item) => !JiraStore.relative(item.path))) {
                    throw new SyncError('invalidRegistry');
                }
            }
            return value;
        } catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return {}; }
            throw new SyncError('registryCorrupt');
        }
    }

    /** Drop metadata for a deleted task folder while the caller holds the root lock. @param {string} key */
    async forget(key) {
        const registry = await this.registry();
        if (!Object.prototype.hasOwnProperty.call(registry, key)) { return; }
        delete registry[key];
        await fs.writeFile(path.join(this.storage, 'registry.tmp'), JSON.stringify(registry));
        await fs.rename(path.join(this.storage, 'registry.tmp'), path.join(this.storage, 'registry.json'));
    }

    /** Recover the journal before reading the registry. */
    async recover() {
        const journalPath = path.join(this.storage, 'journal.json');
        await this.safe(journalPath);
        let journal;
        try { journal = JSON.parse(await fs.readFile(journalPath, 'utf8')); }
        catch (error) {
            if (error instanceof Error && 'code' in error && error.code === 'ENOENT') { return; }
            throw error;
        }
        if (!journal || typeof journal.target !== 'string' || typeof journal.backup !== 'string' ||
            typeof journal.stage !== 'string' || typeof journal.registry !== 'string') {
            throw new SyncError('invalidRecoveryJournal');
        }
        for (const target of [journal.target, journal.backup, journal.stage]) {
            if (path.dirname(target) !== this.root) { throw new SyncError('unsafeJournal'); }
            await this.safe(target);
        }
        const exists = async (/** @type {string} */ target) => fs.lstat(target).then(() => true, () => false);
        if (await exists(journal.stage)) {
            if (await exists(journal.backup)) {
                await fs.rm(journal.target, { recursive: true, force: true });
                await fs.rename(journal.backup, journal.target);
            }
            await fs.rm(journal.stage, { recursive: true, force: true });
        } else {
            await fs.writeFile(path.join(this.storage, 'registry.tmp'), journal.registry);
            await fs.rename(path.join(this.storage, 'registry.tmp'), path.join(this.storage, 'registry.json'));
            await fs.rm(journal.backup, { recursive: true, force: true });
        }
        await fs.unlink(journalPath);
    }

    /**
     * @param {import('./jira-service').IssueEntry} entry @param {Map<string,Buffer>} files
     * @param {Record<string,import('./jira-service').IssueEntry>} registry
     */
    async commit(entry, files, registry) {
        await this.safe(this.root);
        await fs.mkdir(this.root, { recursive: true });
        const target = path.join(this.root, entry.key);
        await this.safe(target);
        const previous = registry[entry.key];
        const present = await fs.lstat(target).then(() => true, () => false);
        if (present && !previous) {
            await this.safe(path.join(target, 'task.jira'));
            if (!(await fs.stat(path.join(target, 'task.jira'))).isFile()) {
                throw new SyncError('missingTaskFile');
            }
        }
        const suffix = crypto.randomUUID();
        const stage = path.join(this.root, `.stage-${suffix}`);
        const backup = path.join(this.root, `.backup-${suffix}`);
        await fs.mkdir(stage);
        try {
            if (present) {
                await this.checkTree(target);
                await fs.cp(target, stage, { recursive: true, dereference: false });
            }
            for (const relative of previous?.managed || []) {
                if (!files.has(relative)) {
                    const old = previous?.attachments.find((item) => item.path === relative);
                    if (!old) { continue; }
                    const target = path.join(stage, relative);
                    const data = await fs.readFile(target);
                    if (crypto.createHash('sha256').update(data).digest('hex') === old.checksum) {
                        await fs.rm(target);
                    }
                }
            }
            for (const [relative, data] of files) {
                const destination = path.resolve(stage, relative);
                if (!destination.startsWith(stage + path.sep)) { throw new SyncError('unsafePath'); }
                if (present && !previous?.managed.includes(relative)) {
                    const collision = await fs.lstat(destination).then(() => true, () => false);
                    const document = relative === 'task.jira' || relative === 'comments.jira';
                    if (collision && !document) {
                        const existing = await fs.readFile(destination);
                        if (!existing.equals(data)) { throw new SyncError('attachmentConflict', { path: relative }); }
                    }
                }
                await fs.mkdir(path.dirname(destination), { recursive: true });
                await fs.writeFile(destination, data);
            }
            const next = JSON.stringify({ ...registry, [entry.key]: entry });
            await fs.writeFile(path.join(this.storage, 'journal.json'),
                JSON.stringify({ target, backup, stage, registry: next }), { flag: 'wx' });
            if (present) { await fs.rename(target, backup); }
            await fs.rename(stage, target);
            await this.recover();
        } catch (error) {
            await this.recover();
            await fs.rm(stage, { recursive: true, force: true });
            throw error;
        }
    }

    /** @param {string} directory */
    async checkTree(directory) {
        for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
            const target = path.join(directory, entry.name);
            if (entry.isSymbolicLink()) { throw new SyncError('symlinkForbidden'); }
            if (entry.isDirectory()) { await this.checkTree(target); }
            else if (!entry.isFile()) { throw new SyncError('specialFileForbidden'); }
        }
    }
}
module.exports.JiraStore = JiraStore;
