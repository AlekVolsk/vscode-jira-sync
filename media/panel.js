'use strict';
const vscode = acquireVsCodeApi();
const byId = (id) => document.getElementById(id);
let strings = {};
let locale = 'en';
let renderedConnection;
let settingsContext;
let busy = false;

function t(key, ...params) {
    return (strings[key] ?? key).replace(/\{(\d+)\}/g, (match, index) => String(params[Number(index)] ?? match));
}

function translate() {
    document.documentElement.lang = locale;
    for (const element of document.querySelectorAll('[data-i18n]')) {
        element.textContent = t(element.dataset.i18n);
    }
    for (const [marker, attribute] of [['title', 'title'], ['aria', 'aria-label'], ['placeholder', 'placeholder']]) {
        for (const element of document.querySelectorAll(`[data-i18n-${marker}]`)) {
            element.setAttribute(attribute, t(element.getAttribute(`data-i18n-${marker}`)));
        }
    }
}
let descending = vscode.getState()?.descending ?? true;
let lastState;
byId('sort').addEventListener('click', () => {
    descending = !descending;
    vscode.setState({ descending });
    if (lastState) window.dispatchEvent(new MessageEvent('message', { data: lastState }));
});

function send(command, extra = {}) {
    vscode.postMessage({ command, folder: byId('folders').value, scope: byId('scope').value, ...extra });
}

byId('folders').addEventListener('change', () => send('select'));
byId('scope').addEventListener('change', () => send('select'));
byId('enabled').addEventListener('change', () => send('enable', { enabled: byId('enabled').checked }));
for (const button of document.querySelectorAll('[data-command]')) {
    button.addEventListener('click', () => {
        const command = button.dataset.command;
        if (command === 'save') {
            const token = byId('token').value;
            byId('token').value = '';
            send(command, {
                url: byId('url').value, token, workFolder: byId('workFolder').value,
                enabled: byId('enabled').checked,
            });
        } else {
            send(command);
        }
    });
}

function addButton(parent, text, command, key) {
    const button = document.createElement('button');
    button.className = 'secondary';
    button.textContent = text;
    button.disabled = busy && ['sync', 'links', 'comment', 'delete'].includes(command);
    button.addEventListener('click', () => send(command, { key }));
    parent.append(button);
}

window.addEventListener('message', ({ data }) => {
    if (data.type !== 'state') return;
    lastState = data;
    strings = data.strings ?? {};
    locale = data.locale ?? 'en';
    translate();
    busy = data.busy;
    byId('operationButtons').hidden = !!data.synchronizing;
    byId('syncNotice').hidden = !data.synchronizing;
    byId('sort').textContent = descending ? '↓' : '↑';
    byId('sort').title = descending ? t("sort.descending") : t("sort.ascending");
    byId('operations').hidden = !data.configured;
    byId('tasksSection').hidden = !data.configured;
    const nextSettingsContext = JSON.stringify([data.folder, data.configured]);
    if (settingsContext !== nextSettingsContext) {
        byId('settings').open = !data.configured;
        settingsContext = nextSettingsContext;
    }
    for (const command of ['check', 'deleteToken']) {
        document.querySelector(`[data-command="${command}"]`).hidden = !data.hasToken;
    }
    byId('foldersSection').hidden = data.folders.length < 2;
    byId('folders').replaceChildren();
    for (const folder of data.folders) {
        const option = document.createElement('option');
        option.value = folder.uri;
        option.textContent = `${folder.name} — ${folder.state}`;
        option.selected = folder.uri === data.folder;
        byId('folders').append(option);
    }
    byId('workspaceTitle').textContent = data.workspaceName;
    byId('connectionState').textContent = data.connectionState;
    byId('folderState').textContent = data.folderName;
    const connection = JSON.stringify([data.folder, data.scope, data.url]);
    if (renderedConnection !== undefined && renderedConnection !== connection) byId('token').value = '';
    renderedConnection = connection;
    byId('url').value = data.url;
    byId('workFolder').value = data.workFolder;
    byId('enabled').checked = data.enabled;
    byId('tokenState').textContent = data.hasToken ? t("settings.tokenSaved") : t("settings.tokenMissing");
    for (const button of document.querySelectorAll('button')) button.disabled = busy || !data.folder;
    byId('folders').disabled = busy;
    byId('scope').disabled = busy;
    for (const id of ['url', 'token', 'workFolder', 'enabled']) byId(id).disabled = busy;
    byId('issues').replaceChildren();
    if (!data.issues.length) {
        const text = document.createElement('p');
        text.className = 'empty';
        text.textContent = t("issues.empty");
        byId('issues').append(text);
    }
    const sorted = [...data.issues].sort((a, b) => {
        const order = `${a.key} ${a.summary}`.localeCompare(`${b.key} ${b.summary}`, locale);
        return descending ? -order : order;
    });
    for (const issue of sorted) {
        const row = document.createElement('div');
        row.className = issue.closed ? 'issue closed' : 'issue';
        const title = document.createElement('h3');
        const key = document.createElement('strong');
        key.textContent = issue.key;
        if (data.issueClickAction === 'task' || data.issueClickAction === 'folder') {
            const link = document.createElement('a');
            link.href = '#';
            link.append(key, document.createTextNode(` ${issue.summary}`));
            link.addEventListener('click', (event) => {
                event.preventDefault();
                send(data.issueClickAction === 'folder' ? 'files' : 'task', { key: issue.key });
            });
            title.append(link);
        } else {
            title.append(key, document.createTextNode(` ${issue.summary}`));
        }
        title.title = `${issue.key} ${issue.summary}`;
        row.append(title);
        const menu = document.createElement('details');
        menu.className = 'issue-menu';
        const toggle = document.createElement('summary');
        toggle.textContent = '⋮';
        toggle.setAttribute('aria-label', t("issues.actionsLabel", issue.key));
        toggle.addEventListener('click', () => {
            for (const other of document.querySelectorAll('.issue-menu[open]')) {
                if (other !== menu) other.open = false;
            }
        });
        menu.append(toggle);
        const actions = document.createElement('div');
        actions.className = 'issue-menu-items';
        actions.addEventListener('click', () => { menu.open = false; });
        for (const [text, command] of [
            [t("actions.description"), 'task'], [t("actions.comments"), 'comments'], [t("actions.files"), 'files'],
            [t("actions.sync"), 'sync'], [t("actions.openInJira"), 'external'], [t("actions.related"), 'links'],
            [t("actions.comment"), 'comment'],
        ]) {
            if (command === 'sync' || command === 'links') {
                actions.append(document.createElement('hr'));
            }
            addButton(actions, text, command, issue.key);
        }
        if (data.fileManagerAvailable) {
            actions.append(document.createElement('hr'));
            addButton(actions, t('actions.fileManagerLeft'), 'fileManagerLeft', issue.key);
            addButton(actions, t('actions.fileManagerRight'), 'fileManagerRight', issue.key);
        }
        actions.append(document.createElement('hr'));
        addButton(actions, t('actions.deleteIssue'), 'delete', issue.key);
        menu.append(actions);
        row.append(menu);
        byId('issues').append(row);
    }
});
document.addEventListener('click', (event) => {
    for (const menu of document.querySelectorAll('.issue-menu[open]')) {
        if (!menu.contains(event.target)) menu.open = false;
    }
});
document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
        for (const menu of document.querySelectorAll('.issue-menu[open]')) {
            menu.open = false;
            menu.querySelector('summary').focus();
        }
    }
});
send('ready');
