# Changelog

## 1.3.0 — 2026-12-09

- Replace the buttons above the issue list with a synchronization notice during issue imports and synchronization, restoring them when the operation finishes, fails, or is cancelled.
- Keep issue menus, descriptions, comments, folders, and Jira links accessible during synchronization. Synchronization, related-issue imports, comment publication, and deletion remain disabled while an operation is running.
- Optionally prepend the issue key and title as an `h1.` heading to downloaded `task.jira` files before automatic formatting. Disabled by default; configurable per workspace folder.
- Render the Jira issue URL in the downloaded metadata section as a clickable Jira wiki link.

## 1.2.0 — 2026-12-04

- Dim titles of closed issues based on Jira resolutions, checked silently at activation, on refresh, and after explicit network operations. Resolution snapshots stay in memory; check failures report the error code without undoing successful operations.
- Delete all known closed issue folders from the current task folder after confirmation, without another Jira request. Unsaved documents block deletion; partial failures identify deleted and remaining issues.

## 1.1.0 — 2026-11-29

- Open the configured issues folder in the built-in Explorer using the button beside Import; local search and refresh occupy a separate row.
- Click an issue title to open its description, reveal its folder in the Explorer, or do nothing, according to the per-folder setting. Opening the description is the default.
- Optional automatic formatting of downloaded descriptions and comments using the VS Code formatting provider without opening editor tabs; disabled by default. Unsaved documents and files changed during formatting are left untouched.
- Output logs include operation starts and finishes, individual import results, and issue keys for downloaded file formatting.
- Keep operation results in the Jira Sync output channel instead of displaying a persistent status message in the sidebar; errors also appear as editor notifications.
- Integrate with File Manager (`alekvolsk.file-manager`) to open issue folders in its left or right pane.
- Delete an entire local issue folder after irreversible-action confirmation showing its path and recursive file count.
- Discover local issue folders containing task.jira regardless of their names; automatically reveal Output on operation errors with the issue name and failure reason.

## 1.0.0 — 2026-11-23

- Connect to Jira using personal access tokens, with shared workspace settings and per-folder overrides.
- Import issue descriptions, comments, and attachments into local folders, preserving Jira wiki markup.
- Discover existing local issue folders, including tasks exported by other tools.
- Synchronize issues on demand and retain obsolete attachments in a local archive with links from the issue description.
- Search local issue descriptions, comments, and metadata.
- View issue links and select related issues for import without recursive traversal.
- Publish new comments with attachments, with explicit confirmation and partial-result reporting.
