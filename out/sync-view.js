// @ts-check
'use strict';
const vscode = require('vscode');
const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID } = require('node:crypto');
const { normalizeServerUrl, secretKey, parseCredentials } = require('./connection');
const { folderSettings, folderPaths } = require('./workspace-context');
const { panelHtml } = require('./panel-html');
const { JiraClient } = require('./jira-client');
const { DownloadFormat } = require('./download-format');
const { Session } = require('./session');
const { I18n } = require('./i18n');
const { SyncError } = require('./sync-error');
const { IssueResolutions } = require('./issue-resolutions');

/** Jira panel with explicit operations and isolated workspace context. */
class SyncView {
    /** @param {vscode.ExtensionContext} context */
    constructor(context) {
        this.context = context;
        this.resolutions = new IssueResolutions();
        this.networkUsed = false;
        this.initialization = Promise.resolve();
        const config = vscode.workspace.getConfiguration('jiraSync');
        const language = config.get('language', 'auto');
        this.locale = I18n.normalize(language === 'auto' ? vscode.env.language : language);
        this.i18n = new I18n(context.extensionPath, this.locale, config.get('customTranslationsFile', ''));
        /** @type {vscode.WebviewView | undefined} */
        this.view = undefined;
        this.folderUri = '';
        this.scope = 'workspace';
        this.busy = false;
        this.synchronizing = false;
        this.status = '';
        this.error = false;
        this.output = vscode.window.createOutputChannel('Jira Sync');
        context.subscriptions.push(this.output);
        context.subscriptions.push(vscode.workspace.onDidChangeWorkspaceFolders(() => void this.render()));
        context.subscriptions.push(vscode.workspace.onDidChangeConfiguration((event) => {
            if (!event.affectsConfiguration('jiraSync')) { return; }
            const config = vscode.workspace.getConfiguration('jiraSync');
            const language = config.get('language', 'auto');
            this.locale = I18n.normalize(language === 'auto' ? vscode.env.language : language);
            this.i18n = new I18n(context.extensionPath, this.locale, config.get('customTranslationsFile', ''));
            void this.render();
        }));
    }

    /** Start one silent check per configured task root. */
    initialize() {
        this.initialization = this.initializeResolutions();
    }

    /** Check configured folders without blocking local panel rendering. */
    async initializeResolutions() {
        if (!vscode.workspace.isTrusted) { return; }
        const checked = new Set();
        for (const folder of vscode.workspace.workspaceFolders || []) {
            const settings = folderSettings(folder);
            if (!settings.enabled || !settings.connectionId || !settings.serverUrl) { continue; }
            try {
                const scope = this.resolutionScope(folder);
                if (checked.has(scope)) { continue; }
                checked.add(scope);
                if (!await this.context.secrets.get(secretKey(settings.connectionId))) { continue; }
                await this.refreshResolutions(folder);
            } catch (error) { await this.resolutionError(error); }
        }
        await this.render();
    }

    /** @param {vscode.WorkspaceFolder} folder */
    resolutionScope(folder) {
        const settings = folderSettings(folder);
        return JSON.stringify([settings.connectionId, normalizeServerUrl(settings.serverUrl),
            folderPaths(folder, this.context).rootPath]);
    }

    /** @param {vscode.WorkspaceFolder} folder */
    async refreshResolutions(folder) {
        if (!vscode.workspace.isTrusted || !folderSettings(folder).enabled) { return; }
        const scope = this.resolutionScope(folder);
        const service = await this.service(folder, false);
        const issues = await service.list();
        await this.resolutions.refresh(scope, issues.map((issue) => issue.key), await this.client(folder, false));
    }

    /** @param {unknown} error */
    async resolutionError(error) {
        const code = error instanceof SyncError && 'httpStatus' in error ? String(error.httpStatus)
            : error instanceof SyncError ? error.code : 'unknown';
        const detail = this.i18n.t('errors.resolutionCheck', this.i18n.error(error), code);
        this.output.appendLine(`${new Date().toISOString()} ${detail}`);
        void vscode.window.showErrorMessage(detail);
    }

    /** @param {vscode.WebviewView} view */
    resolveWebviewView(view) {
        this.view = view;
        const media = vscode.Uri.joinPath(this.context.extensionUri, 'media');
        view.webview.options = { enableScripts: true, localResourceRoots: [media] };
        view.webview.html = panelHtml(randomUUID(),
            view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.js')).toString(),
            view.webview.asWebviewUri(vscode.Uri.joinPath(media, 'panel.css')).toString(), view.webview.cspSource);
        const listener = view.webview.onDidReceiveMessage((message) => void this.dispatch(message));
        view.onDidDispose(() => { listener.dispose(); this.view = undefined; });
    }

    /** @returns {vscode.WorkspaceFolder | undefined} */
    folder() {
        const folders = vscode.workspace.workspaceFolders || [];
        return folders.find((item) => item.uri.toString() === this.folderUri)
            || folders.find((item) => folderSettings(item).enabled && folderSettings(item).connectionId)
            || folders[0];
    }

    /** @param {unknown} raw */
    async dispatch(raw) {
        if (!raw || typeof raw !== 'object' || !('command' in raw) || typeof raw.command !== 'string') { return; }
        const message = /** @type {Record<string, unknown>} */ (raw);
        if (this.busy) {
            if (!['task', 'comments', 'files', 'external', 'fileManagerLeft', 'fileManagerRight']
                .includes(raw.command)) { return; }
            if (!vscode.workspace.isTrusted) { return; }
            const folder = this.folder();
            if (!folder || (message.folder !== undefined && message.folder !== folder.uri.toString())) { return; }
            try {
                await this.issueCommand(raw.command, message, folder, true);
            } catch (error) {
                const message = this.i18n.error(error);
                this.output.appendLine(`${new Date().toISOString()} Failed: ${raw.command}; ${message}`);
                this.output.show(true);
                void vscode.window.showErrorMessage(this.i18n.t('notification.error', message));
            }
            return;
        }
        if (typeof message.folder === 'string') { this.folderUri = message.folder; }
        if (message.scope === 'folder' || message.scope === 'workspace') { this.scope = message.scope; }
        if (['ready', 'select'].includes(raw.command)) { await this.render(); return; }
        if (['refresh', 'deleteClosed', 'check', 'sync', 'import', 'links', 'comment'].includes(raw.command)) {
            await this.initialization;
        }
        if (this.busy) { return; }
        try {
            this.networkUsed = false;
            if (!vscode.workspace.isTrusted) {
                throw new Error(this.i18n.t("errors.workspaceUntrusted"));
            }
            const folder = this.folder();
            if (!folder) { throw new Error(this.i18n.t("errors.workspaceRequired")); }
            this.busy = true;
            this.synchronizing = ['sync', 'import'].includes(raw.command);
            await this.render();
            const key = typeof message.key === 'string' ? ` ${JSON.stringify(message.key)}` : '';
            this.output.appendLine(`${new Date().toISOString()} Started: ${raw.command}${key}`);
            this.status = '';
            await this.execute(raw.command, message, folder);
            const result = this.status ? `; ${this.status}` : '';
            this.output.appendLine(`${new Date().toISOString()} Finished: ${raw.command}${key}${result}`);
        } catch (error) {
            this.error = true;
            this.status = this.i18n.error(error);
            const failedKey = typeof message.key === 'string' ? JSON.stringify(message.key) : '';
            this.output.appendLine(`${new Date().toISOString()} Failed: ${raw.command} ${failedKey}; ${this.status}`);
            this.output.show(true);
            const action = await vscode.window.showErrorMessage(this.i18n.t("notification.error",
                this.status), this.i18n.t("actions.diagnostics"));
            if (action) { this.output.show(true); }
        } finally {
            if (this.networkUsed) {
                this.networkUsed = false;
                const folder = this.folder();
                if (folder) {
                    try { await this.refreshResolutions(folder); }
                    catch (error) { await this.resolutionError(error); }
                }
                this.networkUsed = false;
            }
            this.busy = false;
            this.synchronizing = false;
            await this.render();
        }
    }

    /** @param {string} command @param {Record<string,unknown>} message @param {vscode.WorkspaceFolder} folder */
    async execute(command, message, folder) {
        this.error = false;
        if (command === 'enable' && typeof message.enabled === 'boolean') {
            await vscode.workspace.getConfiguration('jiraSync', folder.uri).update(
                'enabled', message.enabled, vscode.ConfigurationTarget.WorkspaceFolder);
            this.status = message.enabled ? this.i18n.t("status.folderEnabled")
                : this.i18n.t("status.folderDisabled");
            return;
        }
        if (command === 'save') { await this.save(message, folder); return; }
        const settings = folderSettings(folder);
        if (command === 'deleteToken') {
            const config = vscode.workspace.getConfiguration('jiraSync', folder.uri);
            const inspected = config.inspect('connectionId');
            const scopedId = this.scope === 'workspace' ? inspected?.workspaceValue : inspected?.workspaceFolderValue;
            if (typeof scopedId !== 'string' || !scopedId) {
                throw new Error(this.i18n.t("errors.scopeConnectionMissing"));
            }
            const approved = await vscode.window.showWarningMessage(
                this.i18n.t("confirm.removeToken"),
                    { modal: true }, this.i18n.t("actions.remove"));
            if (approved) { await this.context.secrets.delete(secretKey(scopedId)); }
            this.status = approved ? this.i18n.t("status.accessRemoved")
                : this.i18n.t("status.removalCancelled");
            return;
        }
        if (!settings.enabled) { throw new Error(this.i18n.t("errors.folderDisabled")); }
        if (command === 'refresh') {
            try { await this.refreshResolutions(folder); }
            catch (error) { await this.resolutionError(error); }
            finally { this.networkUsed = false; }
            return;
        }
        if (command === 'deleteClosed') { await this.deleteClosed(folder); return; }
        if (command === 'openTasks') {
            const paths = folderPaths(folder, this.context);
            await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(paths.rootPath));
            return;
        }
        if (command === 'check') {
            const client = await this.client(folder);
            const result = JiraClient.record(await this.progress(this.i18n.t("progress.checkConnection"),
                (signal) => client.getJson('myself', signal)));
            if (typeof result.name !== 'string' && typeof result.accountId !== 'string') {
                throw new Error(this.i18n.t("errors.invalidUserResponse"));
            }
            this.status = this.i18n.t("connection.verified");
            return;
        }
        await this.issueCommand(command, message, folder);
    }

    /** @param {vscode.WorkspaceFolder} folder @param {boolean} [trackRequest] */
    async client(folder, trackRequest = true) {
        const settings = folderSettings(folder);
        if (!settings.connectionId || !settings.serverUrl) {
            throw new Error(this.i18n.t("errors.connectionRequired"));
        }
        const raw = await this.context.secrets.get(secretKey(settings.connectionId));
        if (!raw) { throw new Error(this.i18n.t("errors.tokenMissing")); }
        const credentials = parseCredentials(raw, settings.serverUrl);
        return new JiraClient(credentials.serverUrl, credentials.token,
            trackRequest ? () => { this.networkUsed = true; } : undefined);
    }

    /** @param {Record<string,unknown>} message @param {vscode.WorkspaceFolder} folder */
    async save(message, folder) {
        if (typeof message.url !== 'string' || typeof message.token !== 'string'
            || typeof message.workFolder !== 'string' || typeof message.enabled !== 'boolean') {
            throw new Error(this.i18n.t("errors.invalidSettings"));
        }
        const serverUrl = normalizeServerUrl(message.url.trim());
        if (!message.workFolder.trim() || /[\0\r\n]/.test(message.workFolder)) {
            throw new Error(this.i18n.t("errors.invalidWorkFolder"));
        }
        const config = vscode.workspace.getConfiguration('jiraSync', folder.uri);
        const target = this.scope === 'folder'
            ? vscode.ConfigurationTarget.WorkspaceFolder : vscode.ConfigurationTarget.Workspace;
        const keys = ['serverUrl', 'workFolder', 'connectionId', 'enabled'];
        const previous = keys.map((key) => {
            const value = config.inspect(key);
            return target === vscode.ConfigurationTarget.WorkspaceFolder
                ? value?.workspaceFolderValue : value?.workspaceValue;
        });
        const ownId = previous[2];
        const oldUrl = previous[0];
        const id = typeof ownId === 'string' && oldUrl === serverUrl ? ownId : randomUUID();
        const oldSecret = await this.context.secrets.get(secretKey(id));
        const token = message.token.trim();
        if (!token && !oldSecret) { throw new Error(this.i18n.t("errors.tokenRequired")); }
        if (/[\r\n]/.test(token)) { throw new Error(this.i18n.t("errors.tokenLineBreaks")); }
        const affected = (vscode.workspace.workspaceFolders || []).filter(
            (item) => folderSettings(item).connectionId === id).length;
        const approved = await vscode.window.showWarningMessage(
            this.i18n.t("confirm.saveConnection",
                this.scope === 'workspace' ? this.i18n.t("settings.workspaceScope")
                    : this.i18n.t("settings.folderScope"), affected), { modal: true }, this.i18n.t("actions.save"));
        if (!approved) { return; }
        try {
            if (token) { await this.context.secrets.store(secretKey(id), JSON.stringify({ serverUrl, token })); }
            const values = [serverUrl, message.workFolder.trim(), id, message.enabled];
            for (let i = 0; i < keys.length; i++) { await config.update(keys[i], values[i], target); }
        } catch (error) {
            for (let i = 0; i < keys.length; i++) { await config.update(keys[i], previous[i], target); }
            if (oldSecret) { await this.context.secrets.store(secretKey(id), oldSecret); }
            else { await this.context.secrets.delete(secretKey(id)); }
            throw error;
        }
        this.status = this.i18n.t("status.settingsSaved");
    }

    /** @param {vscode.WorkspaceFolder} folder @param {boolean} [online] */
    async service(folder, online = true) {
        const settings = folderSettings(folder);
        const paths = folderPaths(folder, this.context);
        const { JiraService } = require('./jira-service');
        return new JiraService({ ...paths, connectionId: settings.connectionId, serverUrl: settings.serverUrl,
            includeIssueHeading: settings.includeIssueHeading,
            client: online ? await this.client(folder) : new JiraClient(settings.serverUrl, 'offline') });
    }

    /**
     * @param {string} command @param {Record<string,unknown>} message
     * @param {vscode.WorkspaceFolder} folder @param {boolean} [readingWhileBusy]
     */
    async issueCommand(command, message, folder, readingWhileBusy = false) {
        const offline = ['task', 'comments', 'files', 'search', 'external', 'comment', 'links',
            'fileManagerLeft', 'fileManagerRight', 'delete'].includes(command);
        const service = await this.service(folder, !offline);
        const issues = readingWhileBusy ? [] : await service.list();
        let issue = issues.find((item) => item.key === message.key);
        if (readingWhileBusy && typeof message.key === 'string'
            && message.key !== '.' && message.key !== '..' && message.key.length > 0
            && !/[\/\\\x00]/.test(message.key)) {
            const directory = path.join(service.store.root, message.key);
            await service.store.safe(directory);
            issue = { key: message.key, directory, summary: '', syncedAt: '', links: [],
                description: '', attachments: [], managed: [] };
        }
        if (command === 'import') {
            const input = await vscode.window.showInputBox({
                title: this.i18n.t("import.keysPrompt"),
            });
            if (!input) { return; }
            const keys = [...new Set(input.toUpperCase().split(/[\s,;]+/).filter(Boolean))];
            if (!keys.length || keys.some((key) => !/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key))) {
                throw new Error(this.i18n.t("errors.invalidIssueKeys"));
            }
            const approved = await vscode.window.showInformationMessage(
                this.i18n.t("confirm.importIssues", keys.join(', ')), { modal: true }, this.i18n.t("actions.confirmImport"));
            if (approved) { await this.importKeys(service, keys); }
            return;
        }
        if (command === 'search') {
            const query = await vscode.window.showInputBox({ title: this.i18n.t("search.prompt") });
            if (!query?.trim()) { return; }
            const results = await this.progress(this.i18n.t("actions.search"), (signal) => service.search(query, signal));
            if (results.length >= 200) {
                void vscode.window.showWarningMessage(
                    this.i18n.t("search.limitReached"));
            }
            const chosen = await vscode.window.showQuickPick(results.map((result) => ({
                label: result.key, description: `${result.source}: ${result.fragment}`, result,
            })), { title: this.i18n.t("search.results") });
            if (chosen) {
                await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(chosen.result.file));
            }
            return;
        }
        if (!issue) { throw new Error(this.i18n.t("errors.selectIssue")); }
        if (command === 'sync') {
            this.assertClean(issue.directory);
            await this.progress(this.i18n.t("progress.sync",
                issue.key), (signal) => service.syncIssue(issue.key,
                signal));
            await DownloadFormat.apply(issue.directory, this.output);
            this.status = this.i18n.t("status.issueUpdated", issue.key);
        } else if (command === 'task' || command === 'comments') {
            await vscode.commands.executeCommand('vscode.open',
                vscode.Uri.file(path.join(issue.directory, `${command}.jira`)));
        } else if (command === 'fileManagerLeft' || command === 'fileManagerRight') {
            const side = command === 'fileManagerLeft' ? 'left' : 'right';
            try {
                if (!Session.fileManagerAvailable
                    || !vscode.extensions.getExtension('alekvolsk.file-manager')) {
                    throw new Error(this.i18n.t('errors.fileManagerUnavailable'));
                }
                const uri = vscode.Uri.file(issue.directory);
                const stat = await vscode.workspace.fs.stat(uri);
                if (!(stat.type & vscode.FileType.Directory)) {
                    throw new Error(this.i18n.t('errors.fileManagerFolder'));
                }
                await vscode.commands.executeCommand(
                    side === 'left' ? 'fileManager.openLeft' : 'fileManager.openRight', uri);
                this.status = this.i18n.t(`status.fileManager${side === 'left' ? 'Left' : 'Right'}`, issue.key);
                this.output.appendLine(`${new Date().toISOString()} ${this.status}`);
            } catch (error) {
                this.output.appendLine(`${new Date().toISOString()} File Manager: ${issue.key}; ${side}; `
                    + this.i18n.error(error));
                throw error;
            }
        } else if (command === 'delete') {
            await service.store.safe(issue.directory);
            if (path.dirname(issue.directory) !== service.store.root || path.basename(issue.directory) !== issue.key) {
                throw new Error(this.i18n.t('errors.selectIssue'));
            }
            this.assertClean(issue.directory);
            const count = await this.countFiles(vscode.Uri.file(issue.directory));
            const confirm = this.i18n.t('actions.deleteIssue');
            const approved = await vscode.window.showWarningMessage(
                this.i18n.t('confirm.deleteIssue', issue.key, issue.directory, count), { modal: true }, confirm);
            if (approved !== confirm) {
                this.output.appendLine(`${new Date().toISOString()} Delete cancelled: ${issue.key}`);
                return;
            }
            this.assertClean(issue.directory);
            const release = await service.store.acquire();
            try {
                await service.store.safe(issue.directory);
                await vscode.workspace.fs.delete(vscode.Uri.file(issue.directory), { recursive: true, useTrash: false });
                this.resolutions.forget(this.resolutionScope(folder), issue.key);
                await service.store.forget(issue.key);
            } finally { await release(); }
            this.status = this.i18n.t('status.issueDeleted', issue.key, count);
            this.output.appendLine(`${new Date().toISOString()} ${this.status}`);
        } else if (command === 'files') {
            await vscode.commands.executeCommand('revealInExplorer', vscode.Uri.file(issue.directory));
        } else if (command === 'external') {
            await vscode.env.openExternal(vscode.Uri.parse(
                `${normalizeServerUrl(folderSettings(folder).serverUrl)}/browse/${issue.key}`));
        } else if (command === 'links') {
            const choices = issue.links.map((link) => ({ label: link.key,
                description: `${link.type} · ${link.direction}`, link }));
            const selected = await vscode.window.showQuickPick(choices,
                { canPickMany: true, title: this.i18n.t("links.selectIssues") });
            if (!selected?.length) { return; }
            const keys = selected.map((item) => item.link.key);
            await this.importKeys(await this.service(folder), keys);
        } else if (command === 'comment') {
            await this.publish(folder, issue.key);
        }
    }

    /** Delete only folders confirmed closed by the current session snapshot. @param {vscode.WorkspaceFolder} folder */
    async deleteClosed(folder) {
        const service = await this.service(folder, false);
        const scope = this.resolutionScope(folder);
        const issues = (await service.list()).filter((issue) => this.resolutions.isClosed(scope, issue.key));
        if (!issues.length) {
            void vscode.window.showInformationMessage(this.i18n.t('status.noClosedIssues'));
            return;
        }
        for (const issue of issues) {
            await service.store.safe(issue.directory);
            if (path.dirname(issue.directory) !== service.store.root || path.basename(issue.directory) !== issue.key) {
                throw new Error(this.i18n.t('errors.selectIssue'));
            }
            this.assertClean(issue.directory);
        }
        const confirm = this.i18n.t('actions.deleteIssue');
        const approved = await vscode.window.showWarningMessage(
            this.i18n.t('confirm.deleteClosed', issues.length, service.store.root,
                issues.map((issue) => issue.key).join(', ')), { modal: true }, confirm);
        if (approved !== confirm) { return; }
        const release = await service.store.acquire();
        /** @type {string[]} */
        const deleted = [];
        try {
            for (const issue of issues) { this.assertClean(issue.directory); }
            for (const issue of issues) {
                this.assertClean(issue.directory);
                await service.store.safe(issue.directory);
                await vscode.workspace.fs.delete(vscode.Uri.file(issue.directory), { recursive: true, useTrash: false });
                this.resolutions.forget(scope, issue.key);
                deleted.push(issue.key);
                await service.store.forget(issue.key);
            }
        } catch (error) {
            throw new Error(this.i18n.t('errors.deleteClosed', deleted.join(', ') || this.i18n.t('common.none'),
                issues.filter((issue) => !deleted.includes(issue.key)).map((issue) => issue.key).join(', '),
                this.i18n.error(error)));
        } finally { await release(); }
        this.status = this.i18n.t('status.closedDeleted', deleted.length);
    }

    /** Count leaf entries without following symbolic links. @param {vscode.Uri} directory */
    async countFiles(directory) {
        let count = 0;
        for (const [name, type] of await vscode.workspace.fs.readDirectory(directory)) {
            count += (type & vscode.FileType.Directory) && !(type & vscode.FileType.SymbolicLink)
                ? await this.countFiles(vscode.Uri.joinPath(directory, name)) : 1;
        }
        return count;
    }

    /** @param {string} directory */
    assertClean(directory) {
        const dirty = vscode.workspace.textDocuments.some((document) => document.isDirty
            && (document.uri.fsPath === directory || document.uri.fsPath.startsWith(directory + path.sep)));
        if (dirty) { throw new Error(this.i18n.t("errors.unsavedIssue")); }
    }

    /** @template T @param {string} title @param {(signal:AbortSignal)=>Promise<T>} operation */
    async progress(title, operation) {
        return vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title, cancellable: true },
            async (_progress, token) => {
                const controller = new AbortController();
                const subscription = token.onCancellationRequested(() => controller.abort());
                try { return await operation(controller.signal); }
                finally { subscription.dispose(); }
            });
    }

    /** @param {import('./jira-service').JiraService} service @param {string[]} keys */
    async importKeys(service, keys) {
        if (!this.synchronizing) {
            this.synchronizing = true;
            await this.render();
        }
        /** @type {string[]} */
        const failures = [];
        let count = 0;
        await this.progress(this.i18n.t("progress.import"), async (signal) => {
            for (const key of keys) {
                if (signal.aborted) { break; }
                try {
                    const existing = (await service.list()).find((item) => item.key === key);
                    if (existing) { this.assertClean(existing.directory); }
                    this.output.appendLine(`${new Date().toISOString()} Import started: ${key}`);
                    const imported = await service.importIssue(key, signal);
                    await DownloadFormat.apply(imported.directory, this.output);
                    count++;
                    this.output.appendLine(`${new Date().toISOString()} Import completed: ${key}`);
                } catch (error) {
                    this.output.appendLine(`${new Date().toISOString()} Import failed: ${key}; ${this.i18n.error(error)}`);
                    failures.push(`${key}: ${this.i18n.error(error)}`);
                    if (error instanceof SyncError && (['unauthorized', 'network', 'timeout'].includes(error.code)
                        || (error.code === 'httpStatus' && Number(error.params.status) >= 500))) { break; }
                }
            }
        });
        this.status = this.i18n.t("import.outcome", count, keys.length);
        if (failures.length) { throw new Error(`${this.status}\n${failures.join('\n')}`); }
    }

    /** @param {vscode.WorkspaceFolder} folder @param {string} key */
    async publish(folder, key) {
        const base = this.context.storageUri;
        if (!base) { throw new Error(this.i18n.t("errors.storageUnavailable")); }
        const draft = vscode.Uri.joinPath(base, 'drafts', `${randomUUID()}.jira`);
        await vscode.workspace.fs.createDirectory(vscode.Uri.joinPath(base, 'drafts'));
        await vscode.workspace.fs.writeFile(draft, Buffer.from(''));
        const document = await vscode.workspace.openTextDocument(draft);
        await vscode.window.showTextDocument(document);
        const proceed = await vscode.window.showInformationMessage(
            this.i18n.t("draft.editBeforePublish", key),
            this.i18n.t("publish.continue"));
        if (!proceed) { this.status = this.i18n.t("draft.saved"); return; }
        if (document.isDirty) { throw new Error(this.i18n.t("errors.unsavedDraft")); }
        const body = document.getText();
        if (!body.trim()) { throw new Error(this.i18n.t("errors.emptyComment")); }
        const uris = await vscode.window.showOpenDialog({ canSelectMany: true,
            openLabel: this.i18n.t("actions.attachFiles") });
        const files = await Promise.all((uris || []).map(async (uri) => ({
            name: path.basename(uri.fsPath), data: await fs.readFile(uri.fsPath),
        })));
        const approved = await vscode.window.showWarningMessage(
            this.i18n.t("publish.confirm",
                folderSettings(folder).serverUrl, key, body,
                files.map((file) => file.name).join(', ') || this.i18n.t("common.none")),
            { modal: true }, this.i18n.t("actions.publish"));
        if (!approved) { return; }
        const service = await this.service(folder);
        const result = await this.progress(this.i18n.t("progress.publish"),
            (signal) => service.publish(key, body, files, signal));
        this.status = this.i18n.t("publish.outcome",
            result.commentPublished ? this.i18n.t("publish.confirmed") : this.i18n.t("publish.notConfirmed"),
            result.uploaded.join(', ') || this.i18n.t("common.none"));
        if (result.error) {
            const detail = result.errorCause ? this.i18n.error(result.errorCause) : undefined;
            const error = this.i18n.error({ code: result.errorCode,
                params: detail ? { ...result.errorParams, detail } : result.errorParams });
            throw new Error(`${this.status} ${error}`);
        }
    }

    async render() {
        const folders = vscode.workspace.workspaceFolders || [];
        const folder = this.folder();
        if (folder) { this.folderUri = folder.uri.toString(); }
        const settings = folder ? folderSettings(folder) : undefined;
        const config = vscode.workspace.getConfiguration('jiraSync', folder?.uri);
        const value = (/** @type {string} */ key, /** @type {string} */ fallback) => {
            const inspected = config.inspect(key);
            const raw = this.scope === 'folder' ? inspected?.workspaceFolderValue : inspected?.workspaceValue;
            return typeof raw === 'string' ? raw : fallback;
        };
        const id = value('connectionId', '');
        let hasToken = false;
        if (/^[0-9a-f-]{36}$/i.test(id)) {
            try { hasToken = !!await this.context.secrets.get(secretKey(id)); }
            catch { hasToken = false; }
        }
        /** @type {{key:string,summary:string,syncedAt:string}[]} */
        let issues = [];
        if (folder && settings?.connectionId && settings.serverUrl) {
            try { issues = await (await this.service(folder, false)).list(); }
            catch (error) {
                this.error = true;
                this.status = this.i18n.t("errors.readIssueFolder", this.i18n.error(error));
            }
        }
        let configured = false;
        if (settings?.enabled && settings.connectionId && settings.serverUrl) {
            try {
                const raw = await this.context.secrets.get(secretKey(settings.connectionId));
                if (raw) { parseCredentials(raw, settings.serverUrl); configured = true; }
            } catch { configured = false; }
        }
        await this.view?.webview.postMessage({
            configured, fileManagerAvailable: Session.fileManagerAvailable,
            type: 'state', strings: this.i18n.strings,
                locale: this.locale, busy: this.busy, synchronizing: this.synchronizing,
                folder: this.folderUri, scope: this.scope,
                
            folders: folders.map((item) => {
                const current = folderSettings(item);
                return { uri: item.uri.toString(), name: item.name,
                    state: !current.enabled ? this.i18n.t("connection.disabled")
                        : !current.connectionId ? this.i18n.t("connection.unconfigured")
                        : current.own ? this.i18n.t("connection.own") : this.i18n.t("settings.workspaceScope") };
            }),
            workspaceName: vscode.workspace.name || this.i18n.t("workspace.openFolder"),
                folderName: folder?.name || '',
                
            connectionState: settings?.enabled ? settings.serverUrl || this.i18n.t("connection.notConfigured")
                : this.i18n.t("connection.disabled"),
                
            url: value('serverUrl', ''), workFolder: value('workFolder', '.jira'), hasToken,
            enabled: settings?.enabled ?? false,
            issues: issues.map((issue) => ({ ...issue,
                closed: folder ? this.resolutions.isClosed(this.resolutionScope(folder), issue.key) : false })),
            issueClickAction: config.get('issueClickAction', 'task'),
            status: this.i18n.warning || this.status, error: !!this.i18n.warning || this.error,
        });
    }
}

module.exports.SyncView = SyncView;
