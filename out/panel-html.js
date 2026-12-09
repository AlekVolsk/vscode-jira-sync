// @ts-check
'use strict';

/** @param {string} nonce @param {string} scriptUri @param {string} styleUri @param {string} source */
function panelHtml(nonce, scriptUri, styleUri, source) {
    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta
    http-equiv="Content-Security-Policy"
    content="default-src 'none'; style-src ${source}; script-src 'nonce-${nonce}'"
>
<link rel="stylesheet" href="${styleUri}">
<title>Jira Sync</title>
</head>
<body>
<section id="foldersSection" hidden>
<h2 data-i18n="workspace.folders">Workspace folders</h2>
<select id="folders" aria-label="Workspace folder" data-i18n-aria="workspace.folder"></select>
<p id="folderState" class="muted"></p>
</section>
<section id="operations" hidden>
<h2 id="workspaceTitle" data-i18n="workspace.heading">Workspace</h2>
<p id="connectionState" class="muted"></p>
<p id="syncNotice" class="sync-notice" role="status" data-i18n="status.syncingIssues" hidden></p>
<div id="operationButtons">
<div class="actions">
<button data-command="import" data-i18n="actions.import">Import issues</button>
<button data-command="openTasks" class="secondary" data-i18n="actions.openTasks">Open</button>
</div>
<div class="actions">
<button data-command="search" class="secondary" data-i18n="actions.search">Local search</button>
<button
    data-command="refresh"
    class="secondary"
    title="Refresh issues and resolutions"
    data-i18n-title="actions.refreshLocal"
>↻</button>
<button
    data-command="deleteClosed"
    class="secondary"
    title="Delete all closed issues"
    aria-label="Delete all closed issues"
    data-i18n-title="actions.deleteClosed"
    data-i18n-aria="actions.deleteClosed"
>×</button>
</div>
</div>
</section>
<section id="tasksSection" hidden>
<div class="section-heading">
<h2 data-i18n="issues.heading">Issues</h2>
<button id="sort" class="secondary" aria-label="Change sort direction" data-i18n-aria="sort.toggle">↓</button>
</div>
<div id="issues"></div>
</section>
<details id="settings" open>
<summary data-i18n="settings.heading">Project settings</summary>
<label for="scope" data-i18n="settings.scope">Settings scope</label>
<select id="scope">
<option value="workspace" data-i18n="settings.workspaceScope">Shared workspace connection</option>
<option value="folder" data-i18n="settings.folderScope">Separate folder connection</option>
</select>
<label>
<input id="enabled" type="checkbox">
<span data-i18n="settings.enabled">Use Jira for this folder</span>
</label>
<label for="url" data-i18n="settings.serverUrl">Jira URL</label>
<input id="url" type="url" placeholder="https://jira.example.org">
<label for="token">
<span data-i18n="settings.token">Personal access token</span> <span id="tokenState"></span>
</label>
<input
    id="token"
    type="password"
    autocomplete="off"
    placeholder="New PAT; leave blank to keep the saved token"
    data-i18n-placeholder="settings.tokenPlaceholder"
>
<label for="workFolder" data-i18n="settings.workFolder">Issue folder (relative or absolute path)</label>
<input id="workFolder" type="text" placeholder=".jira">
<div class="actions">
<button data-command="save" data-i18n="actions.save">Save</button>
<button data-command="check" class="secondary" data-i18n="actions.checkConnection">Test connection</button>
<button data-command="deleteToken" class="secondary" data-i18n="actions.removeAccess">Remove access</button>
</div>
</details>
<script nonce="${nonce}" src="${scriptUri}"></script>
</body>
</html>`;
}

module.exports.panelHtml = panelHtml;
