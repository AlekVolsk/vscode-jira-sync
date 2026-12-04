// @ts-check
'use strict';
const { SyncError } = require('./sync-error');
const https = require('node:https');
const { normalizeServerUrl } = require('./connection');

/** REST v2 with PAT authentication, never forwarded across redirects. */
class JiraClient {
    static timeout = 60000;
    static maxBody = 16 * 1024 * 1024;

    /** @param {string} serverUrl @param {string} token @param {(() => void)} [onRequest] */
    constructor(serverUrl, token, onRequest) {
        this.onRequest = onRequest;
        this.serverUrl = normalizeServerUrl(serverUrl);
        if (!token.trim() || /[\r\n]/.test(token)) {
            throw new SyncError('invalidPat');
        }
        this.token = token;
    }

    /** @param {string} endpoint @param {AbortSignal} [signal] @returns {Promise<unknown>} */
    async getJson(endpoint, signal) {
        if (!/^[a-zA-Z0-9/_?=&%-]+$/.test(endpoint) || endpoint.includes('..')) {
            throw new SyncError('invalidRestPath');
        }
        const result = await this.request(new URL(`${this.serverUrl}/rest/api/2/${endpoint}`), 'GET', undefined,
            {}, signal);
        try { return JiraClient.parseResponse(result.status, result.data.toString('utf8')); }
        catch (error) {
            if (error instanceof SyncError) {
                Object.assign(error, { httpStatus: result.status });
            }
            throw error;
        }
    }

    /**
     * @param {URL} url @param {'GET'|'POST'} method @param {Buffer|undefined} body
     * @param {Record<string,string>} headers @param {AbortSignal} [signal]
     * @returns {Promise<{status:number,data:Buffer}>}
     */
    async request(url, method, body, headers, signal) {
        if (url.protocol !== 'https:' || url.origin !== new URL(this.serverUrl).origin ||
            url.username || url.password) {
            throw new SyncError('unsafeAttachmentUrl');
        }
        this.onRequest?.();
        for (let attempt = 0; ; attempt++) {
            signal?.throwIfAborted();
            try {
                const result = await new Promise((resolve, reject) => {
                    const request = https.request(url, {
                        method, signal,
                        headers: { Authorization: `Bearer ${this.token}`, Accept: 'application/json', ...headers },
                    }, (response) => {
                        /** @type {Buffer[]} */
                        const chunks = [];
                        let size = 0;
                        response.on('data', (chunk) => {
                            size += chunk.length;
                            if (size > JiraClient.maxBody) {
                                response.destroy(new SyncError('responseTooLarge'));
                            } else {
                                chunks.push(chunk);
                            }
                        });
                        response.on('error', reject);
                        response.on('end', () => resolve({
                            status: response.statusCode || 0, data: Buffer.concat(chunks),
                        }));
                    });
                    request.setTimeout(JiraClient.timeout, () => request.destroy(new SyncError('timeout')));
                    request.on('error', () => reject(new SyncError('network')));
                    request.end(body);
                });
                if (method === 'GET' && attempt < 2 && [429, 502, 503, 504].includes(result.status)) {
                    await this.pause(attempt, signal);
                    continue;
                }
                return result;
            } catch (error) {
                if (method !== 'GET' || attempt >= 2 || signal?.aborted) { throw error; }
                await this.pause(attempt, signal);
            }
        }
    }

    /** @param {number} attempt @param {AbortSignal} [signal] */
    async pause(attempt, signal) {
        await require('node:timers/promises').setTimeout(250 * (attempt + 1), undefined, { signal });
    }

    /** @param {string} key @param {AbortSignal} [signal]
     * @returns {Promise<Record<string,unknown> & {comments:Record<string,unknown>[]}>} */
    async getIssue(key, signal) {
        if (!/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key)) { throw new SyncError('invalidIssueKey'); }
        const issue = JiraClient.record(await this.getJson(`issue/${key}`, signal));
        /** @type {Record<string,unknown>[]} */
        const comments = [];
        for (let start = 0; ; ) {
            const page = JiraClient.record(await this.getJson(
                `issue/${key}/comment?startAt=${start}&maxResults=100`, signal));
            if (!Array.isArray(page.comments) || typeof page.total !== 'number') {
                throw new SyncError('invalidCommentsPage');
            }
            comments.push(...page.comments.map(JiraClient.record));
            start += page.comments.length;
            if (start >= page.total) { break; }
            if (!page.comments.length) { throw new SyncError('incompleteComments'); }
        }
        return { ...issue, comments };
    }

    /** @param {unknown} value @returns {Record<string,unknown>} */
    static record(value) {
        if (!value || typeof value !== 'object' || Array.isArray(value)) {
            throw new SyncError('invalidJiraObject');
        }
        return /** @type {Record<string,unknown>} */ (value);
    }

    /** @param {string} url @param {AbortSignal} [signal] */
    async downloadAttachment(url, signal) {
        const result = await this.request(new URL(url), 'GET', undefined, {}, signal);
        if (result.status < 200 || result.status >= 300) {
            JiraClient.parseResponse(result.status, '');
        }
        return result.data;
    }

    /**
     * @param {string} key @param {string} body @param {{name:string,data:Buffer}[]} files
     * @param {AbortSignal} [signal]
     */
    async publish(key, body, files, signal) {
        if (!/^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/.test(key)) { throw new SyncError('invalidIssueKey'); }
        /** @type {{uploaded:string[],commentPublished:boolean,error?:string,
         * errorCode?:import('./sync-error').SyncError['code'],
         * errorParams?:import('./sync-error').SyncError['params'],
         * errorCause?:{code:import('./sync-error').SyncError['code'],
         * params:import('./sync-error').SyncError['params']}}} */
        const outcome = { uploaded: [], commentPublished: false };
        try {
            for (const file of files) {
                if (!file.name || /[\r\n"\\/]/.test(file.name)) { throw new SyncError('invalidFileName'); }
                const boundary = `jira-${require('node:crypto').randomUUID()}`;
                const data = Buffer.concat([
                    Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="file"; ` +
                        `filename="${file.name}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
                    file.data, Buffer.from(`\r\n--${boundary}--\r\n`),
                ]);
                const result = await this.request(new URL(`${this.serverUrl}/rest/api/2/issue/${key}/attachments`),
                    'POST', data, { 'Content-Type': `multipart/form-data; boundary=${boundary}`,
                        'X-Atlassian-Token': 'no-check' }, signal);
                if (result.status < 200 || result.status >= 300) { JiraClient.parseResponse(result.status, ''); }
                const accepted = JSON.parse(result.data.toString('utf8'));
                if (!Array.isArray(accepted) || !accepted.length ||
                    accepted.some((item) => typeof item.filename !== 'string')) {
                    throw new SyncError('invalidUploadResponse');
                }
                outcome.uploaded.push(...accepted.map((item) => String(item.filename)));
            }
            const result = await this.request(new URL(`${this.serverUrl}/rest/api/2/issue/${key}/comment`),
                'POST', Buffer.from(JSON.stringify({ body: [body,
                    ...outcome.uploaded.map((name) => `[^${name}]`)].join('\n') })),
                { 'Content-Type': 'application/json' }, signal);
            JiraClient.parseResponse(result.status, result.data.toString('utf8'));
            outcome.commentPublished = true;
        } catch (error) {
            const cause = error instanceof SyncError ? error : new SyncError('publishFailed');
            outcome.errorCause = { code: cause.code, params: cause.params };
            const failure = new SyncError('publishUnknown', {
                detail: error instanceof Error ? error.message : new SyncError('publishFailed').message,
            });
            outcome.error = failure.message;
            outcome.errorCode = failure.code;
            outcome.errorParams = failure.params;
        }
        return outcome;
    }

    /** @param {number} status @param {string} body @returns {unknown} */
    static parseResponse(status, body) {
        if (status === 401) {
            throw new SyncError('unauthorized');
        }
        if (status === 403) {
            throw new SyncError('forbidden');
        }
        if (status === 404) {
            throw new SyncError('notFound');
        }
        if (status >= 300 && status < 400) {
            throw new SyncError('redirect');
        }
        if (status < 200 || status >= 300) {
            throw new SyncError('httpStatus', { status });
        }
        try {
            const value = JSON.parse(body);
            if (!value || typeof value !== 'object' || Array.isArray(value)) {
                throw new SyncError('unexpectedResponse');
            }
            return value;
        } catch {
            throw new SyncError('unexpectedResponse');
        }
    }
}

module.exports.JiraClient = JiraClient;
