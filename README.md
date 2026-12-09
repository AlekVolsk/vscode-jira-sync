# Jira Sync

Keep the Jira issues you work on beside your code. Download descriptions, comments, and attachments, read and search them locally, and refresh them when you need the latest context — without leaving VS Code.

Your downloaded issues remain ordinary files. You can read them offline, share them with other local tools, or keep notes alongside them. Jira Sync does not replace Jira's boards or workflows; it brings the information needed for your current work into the editor.

> This extension was created and is maintained with the help of AI tools.

## Installation

Download `jira-sync.vsix` from the project's GitHub releases. In VS Code, run **Extensions: Install from VSIX…** from the Command Palette and select the file.

Alternatively:

```bash
code --install-extension jira-sync.vsix --force
```

Reload the window if prompted. When working in WSL or over a remote connection, install the extension in that environment.

For a rendered preview and formatting of downloaded Jira markup, install **Jira Markup Preview** separately. Jira Sync also works without it: the downloaded files can be opened as text.

## Integrations

- **File Manager** (`alekvolsk.file-manager`): adds issue menu actions to open the issue folder in its left or right pane. Install and enable it in the current environment, then reload the window.

## Connect your project

1. Open a folder or workspace in VS Code and select **Jira Sync** in the Activity Bar.
2. Expand **Project settings** and enter your Jira server URL, personal access token, and the folder where you want to keep issues. A token can be created in your Jira account if your server allows it.
3. Choose a shared workspace connection, or a separate connection for a particular folder.
4. Select **Save**, then **Test connection** to check access.

The issue folder accepts an absolute path or a path relative to the selected workspace folder. For example, `.jira` keeps issues inside the project. You can also point it at an existing collection of issue folders exported by another tool.

If your workspace contains several folders, select the one you want to work with in **Workspace folders**. They can share a connection, use different connections, or have Jira disabled individually. Settings are collapsed by default once the connection is configured.

Your token is stored securely by VS Code, not in the project's settings files. Leave the token field blank when changing other settings to keep the saved token.

## Bring issues into your workspace

Select **Import issues**, enter one or more keys separated by spaces or commas, and confirm:

```text
N-12345 N-12346
```

Jira Sync downloads each issue's description, comments, and attachments into its own folder. Any existing subfolder containing `task.jira` also appears, regardless of its name. Synchronization and publication require a valid Jira issue key. **Open**, beside **Import issues**, reveals the configured issues folder in the built-in Explorer.

The list shows each issue's key and summary. Hover over a truncated summary to read it in full. Use the arrow beside **Issues** to switch alphabetical sort direction; descending is the default.

## Work with an issue

Click an issue's key or summary to open `task.jira`. The **Jira Sync: Issue Click Action** setting (`jiraSync.issueClickAction`) can instead reveal the issue folder in the VS Code Explorer (`folder`) or disable the link (`none`). The default is `task`. You can override this setting for each workspace folder; the **⋮** menu remains available in every mode.

Open the **⋮** menu beside an issue to choose an action:

| Action | What it does |
| --- | --- |
| **Description** | Opens the local issue description. |
| **Comments** | Opens the downloaded comments. |
| **Files** | Reveals the issue folder in the Explorer. |
| **Synchronize** | Downloads the current description, comments, and attachments from Jira. |
| **In Jira** | Opens the issue in your browser. |
| **Related** | Lets you select linked issues to import. Links become available after importing or synchronizing the issue. |
| **Comment** | Starts a new comment draft for publication to Jira. |
| **Delete** | Permanently deletes the entire local folder after confirmation showing its path and file count. Unsaved documents inside it block deletion; the Jira issue is untouched. |

Use **Local search** to find text in downloaded descriptions, comments, and issue metadata. Reading files and searching downloaded content do not require a live connection to Jira. Search shows up to 200 matches; narrow the query if you reach the limit.

The **↻** button refreshes the local list and checks Jira resolutions without downloading descriptions or attachments. Issue titles are dimmed when Jira reports a resolution, regardless of status names. Resolutions are also checked silently when the extension activates and after explicit network operations. Results stay in memory; failed checks report an error code and retain the last known results.

The **×** button beside refresh permanently deletes all issue folders currently known to be closed in the selected task folder, including your local files, after confirmation. It uses the last known resolutions without contacting Jira. Unknown issues are excluded, and unsaved documents block deletion. Jira issues themselves are never deleted.

## Keep context up to date

Enable **Jira Sync: Include Issue Heading** (`jiraSync.includeIssueHeading`) to prepend `h1. KEY. Title` followed by a blank line to `task.jira` during import or synchronization. Disabled by default; configurable per workspace folder. The original Jira description follows unchanged, and automatic formatting runs after the complete file is written.

Enable **Jira Sync: Format On Download** (`jiraSync.formatOnDownload`) to format and save downloaded `task.jira` and `comments.jira` using an available Jira formatter, without opening tabs. Disabled by default; outgoing comments are not formatted. Unsaved or concurrently changed documents are left untouched.

Synchronization runs only when you request it. Use **Synchronize** when you want the latest information from Jira.

**Synchronizing replaces the saved local description and comments.** Keep your own notes in separate files beside them. If an issue document has unsaved edits, save or close it before synchronizing.

Attachments removed from Jira are kept locally in `_obsolete`, with links in a clearly marked section at the end of the downloaded description. This preserves files that would otherwise disappear from your working context. Other files you add to the issue folder are retained; a conflicting attachment name can stop the update rather than silently overwrite an unknown file.

## Send a comment and attachments

1. Choose **Comment** from the issue's **⋮** menu.
2. Write your comment in the draft opened by the extension and save it.
3. Continue using **Select attachments and send** in the notification.
4. Select any files to attach. Cancel the file picker if you do not need attachments.
5. Review the Jira server, issue key, comment text, and files, then confirm **Publish**.

Saving a draft does not send it to Jira. Publication always requires the final confirmation.

If some files were uploaded but the comment failed, or the result could not be confirmed, Jira Sync reports that outcome. **Check the issue in Jira before sending again** to avoid duplicate comments or attachments.

## Language and troubleshooting

The interface follows your VS Code display language. You can choose another language through the **Jira Sync: Language** setting. Fourteen languages are included; downloaded issue text stays in its original language.

Operation results are recorded in **Output → Jira Sync**, not in the sidebar. On operation errors, Output opens automatically with the issue name and failure reason, and a VS Code notification appears. A failed connection does not remove downloaded files.

- **Access rejected:** check or replace your personal access token in **Project settings**.
- **Access forbidden:** check whether your Jira account has permission to read the issue or perform the requested action.
- **Server unavailable:** keep working with the local files and try synchronization later.
- **Issue folder locked after a crash:** make sure no other VS Code window or operation is using that folder before removing the leftover `.jira-sync-lock` folder.

Jira Sync requires a trusted workspace and a Jira server that supports personal access tokens and the Jira wiki markup used by the downloaded descriptions and comments.
