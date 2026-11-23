// @ts-check
'use strict';

/**
 * @typedef {{
 * invalidPat: Record<string, never>,
 * invalidRestPath: Record<string, never>,
 * unsafeAttachmentUrl: Record<string, never>,
 * responseTooLarge: Record<string, never>,
 * timeout: Record<string, never>,
 * network: Record<string, never>,
 * invalidIssueKey: Record<string, never>,
 * invalidCommentsPage: Record<string, never>,
 * incompleteComments: Record<string, never>,
 * invalidJiraObject: Record<string, never>,
 * invalidFileName: Record<string, never>,
 * invalidUploadResponse: Record<string, never>,
 * unauthorized: Record<string, never>,
 * forbidden: Record<string, never>,
 * notFound: Record<string, never>,
 * redirect: Record<string, never>,
 * unexpectedResponse: Record<string, never>,
 * operationBusy: Record<string, never>,
 * invalidIssue: Record<string, never>,
 * invalidAttachments: Record<string, never>,
 * invalidAttachment: Record<string, never>,
 * attachmentSizeMismatch: Record<string, never>,
 * invalidComment: Record<string, never>,
 * folderLocked: Record<string, never>,
 * symlinkForbidden: Record<string, never>,
 * invalidRegistry: Record<string, never>,
 * registryCorrupt: Record<string, never>,
 * invalidRecoveryJournal: Record<string, never>,
 * unsafeJournal: Record<string, never>,
 * missingTaskFile: Record<string, never>,
 * unsafePath: Record<string, never>,
 * specialFileForbidden: Record<string, never>,
 * invalidServerUrl: Record<string, never>,
 * invalidConnectionId: Record<string, never>,
 * invalidCredentials: Record<string, never>,
 * serverChanged: Record<string, never>,
 * workspaceStorageRequired: Record<string, never>,
 * sharedTaskFolder: Record<string, never>,
 * httpStatus: {status:number},
 * attachmentConflict: {path:string},
 * publishUnknown: {detail:string},
 * publishFailed: Record<string, never>,
 * publishNotRecorded: {detail:string},
 * }} SyncErrorParams
 */

/** Stable core error codes with English diagnostic messages; no UI dependencies.
 * @template {keyof SyncErrorParams} [C=keyof SyncErrorParams]
 */
class SyncError extends Error {
    static messages = {
        "invalidPat": "Invalid PAT.",
        "invalidRestPath": "Invalid REST API path.",
        "unsafeAttachmentUrl": "Unsafe attachment URL: only the Jira HTTPS origin is allowed.",
        "responseTooLarge": "Jira response exceeds the size limit.",
        "timeout": "Jira request timed out.",
        "network": "Jira network, TLS, or request cancellation error.",
        "invalidIssueKey": "Invalid issue key.",
        "invalidCommentsPage": "Invalid comments page.",
        "incompleteComments": "Incomplete comments pagination.",
        "invalidJiraObject": "Invalid Jira object.",
        "invalidFileName": "Invalid file name.",
        "invalidUploadResponse": "Invalid attachment upload response.",
        "unauthorized": "Authentication rejected (401). Replace the personal access token.",
        "forbidden": "Access forbidden (403). Check account permissions and server restrictions.",
        "notFound": "Resource not found or unavailable (404).",
        "redirect": "Jira redirected the request. Check the server URL; the token was not forwarded.",
        "unexpectedResponse": 
            "Unexpected Jira response instead of JSON. The server may be unavailable or returning a login page.",
        "operationBusy": "A local operation is already running.",
        "invalidIssue": "Invalid Jira issue.",
        "invalidAttachments": "Invalid attachment list.",
        "invalidAttachment": "Invalid Jira attachment.",
        "attachmentSizeMismatch": "Attachment size differs from Jira; synchronization cancelled.",
        "invalidComment": "Invalid comment body.",
        "folderLocked": "Folder locked by another operation; check the remaining lock and PID.",
        "symlinkForbidden": "Symbolic links are forbidden.",
        "invalidRegistry": "Invalid registry.",
        "registryCorrupt": "Registry is corrupt; unknown files were not changed.",
        "invalidRecoveryJournal": "Invalid recovery journal.",
        "unsafeJournal": "Unsafe recovery journal.",
        "missingTaskFile": "Existing folder has no task.jira; files were not changed.",
        "unsafePath": "Unsafe path.",
        "specialFileForbidden": "Special files are forbidden.",
        "invalidServerUrl": "An HTTPS URL without credentials, query, or fragment is required.",
        "invalidConnectionId": "Invalid connection identifier.",
        "invalidCredentials": "Stored credentials are corrupt. Set the PAT again.",
        "serverChanged": "Server URL changed. The stored token will not be sent to another server.",
        "workspaceStorageRequired": "A filesystem workspace with accessible extension storage is required.",
        "sharedTaskFolder": "Multiple workspace folders share a task folder. Choose separate destinations.",
        "httpStatus": "Jira returned HTTP {status}. Operation did not complete.",
        "attachmentConflict": "Local attachment conflict: {path}",
        "publishUnknown": "{detail} The outcome of the last POST may be unknown; automatic retry is forbidden.",
        "publishFailed": "Publication failed.",
        "publishNotRecorded": "{detail} The result was not recorded; check Jira before retrying."
};

    /** @param {C} code @param {SyncErrorParams[C]} params */
    constructor(code, params = /** @type {SyncErrorParams[C]} */ ({})) {
        const template = SyncError.messages[code];
        super(template.replace(/\{(\w+)\}/g, (match, key) =>
            String(Object.entries(params).find(([name]) => name === key)?.[1] ?? match)));
        this.name = 'SyncError';
        this.code = code;
        this.params = params;
    }
}

module.exports.SyncError = SyncError;
