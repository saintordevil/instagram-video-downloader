// ==UserScript==
// @name         Instagram Carousel Downloader
// @namespace    https://github.com/saintordevil
// @version      1.2.1
// @description  Download every image, video, and GIF from an Instagram post as one clearly named ZIP.
// @author       saintordevil
// @license      MIT
// @homepageURL  https://github.com/saintordevil/instagram-carousel-downloader
// @supportURL   https://github.com/saintordevil/instagram-carousel-downloader/issues
// @updateURL    https://raw.githubusercontent.com/saintordevil/instagram-carousel-downloader/master/instagram-carousel-downloader.user.js
// @downloadURL  https://raw.githubusercontent.com/saintordevil/instagram-carousel-downloader/master/instagram-carousel-downloader.user.js
// @match        https://www.instagram.com/*
// @grant        GM_xmlhttpRequest
// @grant        GM_download
// @connect      cdninstagram.com
// @connect      fbcdn.net
// @run-at       document-start
// @noframes
// ==/UserScript==

(function () {
    'use strict';

    const VERSION = '1.2.1';
    const PREFIX = '[IGCarouselDL]';
    const BUTTON_CLASS = 'igcdl-download-button';
    const LABEL_CLASS = 'igcdl-download-label';
    const STYLE_ID = 'igcdl-styles';
    const TOAST_ID = 'igcdl-toast';
    const SINGLETON_ATTR = 'data-igcdl-version';
    const MAX_MEDIA_ITEMS = 50;
    const FETCH_TIMEOUT_MS = 15_000;
    const MEDIA_FETCH_TIMEOUT_MS = 90_000;
    const URL_EXPIRY_MARGIN_SECONDS = 15 * 60;
    const FETCH_CONCURRENCY = 2;
    const MAX_ARCHIVE_BYTES = 512 * 1024 * 1024;
    const ZIP32_MAX_VALUE = 0xFFFF_FFFF;
    const ZIP_UTF8_FLAG = 0x0800;
    const CRC_YIELD_BYTES = 4 * 1024 * 1024;
    const CAPABILITY_ERRORS = new Set([
        'not_enabled',
        'not_whitelisted',
        'not_permitted',
        'not_supported',
    ]);

    const activeRuns = new Map();
    const resetTimers = new Map();
    const crc32Table = createCrc32Table();
    let mutationObserver = null;
    let scanFrame = 0;
    let toastTimer = 0;

    function log(level, event, details) {
        const method = typeof console[level] === 'function' ? console[level] : console.log;
        if (details === undefined) {
            method.call(console, `${PREFIX} ${event}`);
            return;
        }
        method.call(console, `${PREFIX} ${event}`, details);
    }

    function shortCode(code) {
        return String(code || 'unknown').slice(0, 12);
    }

    function sanitizeSegment(value, fallback, maximumLength = 48) {
        const cleaned = String(value || '')
            .normalize('NFKC')
            .replace(/[<>:"/\\|?*\u0000-\u001F]/g, '_')
            .replace(/\s+/g, '_')
            .replace(/_+/g, '_')
            .replace(/^\.+|\.+$/g, '')
            .replace(/^_+|_+$/g, '')
            .slice(0, maximumLength);
        return cleaned || fallback;
    }

    function parsePostReference(input) {
        let url;
        try {
            url = new URL(input, location.href);
        } catch {
            return null;
        }

        const hostname = url.hostname.toLowerCase();
        if (hostname !== 'instagram.com' && !hostname.endsWith('.instagram.com')) {
            return null;
        }

        const match = url.pathname.match(/^\/(?:([A-Za-z0-9._]+)\/)?(p|reels?|tv)\/([^/?#]+)\/?$/i);
        if (!match) return null;

        const kind = match[2].toLowerCase().replace(/^reels$/, 'reel');
        let code;
        try {
            code = decodeURIComponent(match[3]);
        } catch {
            code = match[3];
        }
        if (kind === 'reel' && /^(audio|liked_by)$/i.test(code)) return null;
        if (!/^[A-Za-z0-9_-]{5,100}$/.test(code)) return null;

        const username = match[1] || '';

        return {
            code,
            kind,
            username,
            permalink: `https://www.instagram.com/${kind}/${encodeURIComponent(code)}/`,
        };
    }

    function codesMatch(left, right) {
        const a = String(left || '');
        const b = String(right || '');
        if (!a || !b) return false;
        if (a === b) return true;
        const minimumLength = Math.min(a.length, b.length);
        return minimumLength >= 10 && (a.startsWith(b) || b.startsWith(a));
    }

    function mediaObjectScore(value, code) {
        if (!value || typeof value !== 'object' || !codesMatch(value.code, code)) return -1;

        let score = 0;
        if (Array.isArray(value.carousel_media)) score += 10_000 + value.carousel_media.length * 100;
        if (Array.isArray(value.video_versions)) score += 2_000 + value.video_versions.length;
        if (value.image_versions2 && Array.isArray(value.image_versions2.candidates)) {
            score += 1_000 + value.image_versions2.candidates.length;
        }
        if (value.display_uri || value.display_url) score += 250;
        if (value.user && typeof value.user === 'object') score += 100;
        if (value.pk || value.id) score += 50;
        return score;
    }

    function findMediaObject(root, code) {
        if (!root || typeof root !== 'object') return null;

        const stack = [root];
        const seen = new WeakSet();
        let best = null;
        let bestScore = -1;
        let visited = 0;

        while (stack.length > 0 && visited < 300_000) {
            const value = stack.pop();
            if (!value || typeof value !== 'object' || seen.has(value)) continue;
            seen.add(value);
            visited += 1;

            const score = mediaObjectScore(value, code);
            if (score > bestScore) {
                best = value;
                bestScore = score;
            }

            if (Array.isArray(value)) {
                for (let index = value.length - 1; index >= 0; index -= 1) {
                    const child = value[index];
                    if (child && typeof child === 'object') stack.push(child);
                }
                continue;
            }

            for (const child of Object.values(value)) {
                if (child && typeof child === 'object') stack.push(child);
            }
        }

        return bestScore >= 0 ? best : null;
    }

    function findMediaInDocument(targetDocument, code) {
        const scripts = targetDocument.querySelectorAll('script[type="application/json"]');
        const needle = String(code).slice(0, 10);
        let parsedScripts = 0;
        let malformedScripts = 0;

        for (const script of scripts) {
            const text = script.textContent || '';
            if (!text || !text.includes(needle)) continue;

            let parsed;
            try {
                parsed = JSON.parse(text);
                parsedScripts += 1;
            } catch {
                malformedScripts += 1;
                continue;
            }

            const media = findMediaObject(parsed, code);
            if (media) {
                return { media, parsedScripts, malformedScripts };
            }
        }

        return { media: null, parsedScripts, malformedScripts };
    }

    function toPositiveNumber(value) {
        const number = Number(value);
        return Number.isFinite(number) && number > 0 ? number : 0;
    }

    function normalizeCandidate(candidate, sourceOrder) {
        if (!candidate || typeof candidate !== 'object' || typeof candidate.url !== 'string') {
            return null;
        }

        let url;
        try {
            url = new URL(candidate.url, location.href);
        } catch {
            return null;
        }
        if (url.protocol !== 'https:') return null;

        const width = toPositiveNumber(candidate.width);
        const height = toPositiveNumber(candidate.height);
        return {
            url: url.href,
            width,
            height,
            area: width * height,
            sourceOrder,
        };
    }

    function chooseBestCandidate(candidates) {
        const valid = [];
        for (let index = 0; index < candidates.length; index += 1) {
            const normalized = normalizeCandidate(candidates[index], index);
            if (normalized) valid.push(normalized);
        }

        valid.sort((left, right) => (
            right.area - left.area
            || right.width - left.width
            || right.height - left.height
            || left.sourceOrder - right.sourceOrder
        ));
        return valid[0] || null;
    }

    function imageCandidatesFor(item) {
        const candidates = [];
        const imageVersions = item && item.image_versions2;
        if (imageVersions && Array.isArray(imageVersions.candidates)) {
            candidates.push(...imageVersions.candidates);
        }
        if (imageVersions && imageVersions.additional_candidates && typeof imageVersions.additional_candidates === 'object') {
            for (const value of Object.values(imageVersions.additional_candidates)) {
                if (value && typeof value === 'object' && typeof value.url === 'string') {
                    candidates.push(value);
                }
            }
        }
        if (item && typeof item.display_uri === 'string') {
            candidates.push({
                url: item.display_uri,
                width: item.original_width,
                height: item.original_height,
            });
        }
        if (item && typeof item.display_url === 'string') {
            candidates.push({
                url: item.display_url,
                width: item.original_width,
                height: item.original_height,
            });
        }
        return candidates;
    }

    function extensionFromUrl(url, fallback) {
        try {
            const pathname = new URL(url).pathname.toLowerCase();
            const match = pathname.match(/\.([a-z0-9]{2,5})$/);
            if (!match) return fallback;
            const extension = match[1] === 'jpeg' ? 'jpg' : match[1];
            return new Set(['jpg', 'png', 'webp', 'gif', 'mp4', 'm4v', 'mov']).has(extension)
                ? extension
                : fallback;
        } catch {
            return fallback;
        }
    }

    function filenameForItem(username, code, index, total, kind, extension) {
        const safeUsername = sanitizeSegment(username, 'instagram', 40);
        const safeCode = sanitizeSegment(code, 'post', 32);
        const width = Math.max(2, String(total).length);
        const ordinal = String(index + 1).padStart(width, '0');
        const totalText = String(total).padStart(width, '0');
        return `instagram_${safeUsername}_${safeCode}_${ordinal}-of-${totalText}_${kind}.${extension}`;
    }

    function filenameForArchive(username, code, total) {
        const safeUsername = sanitizeSegment(username, 'instagram', 40);
        const safeCode = sanitizeSegment(code, 'post', 64);
        const itemCount = String(total).padStart(2, '0');
        const suffix = total === 1 ? 'item' : 'items';
        return `instagram_${safeUsername}_${safeCode}_${itemCount}-${suffix}.zip`;
    }

    function buildDownloadPlan(post, reference) {
        if (!post || typeof post !== 'object') {
            throw new Error('Instagram post data was missing.');
        }
        if (!codesMatch(post.code, reference.code)) {
            throw new Error('Instagram returned data for a different post.');
        }

        const isCarousel = Array.isArray(post.carousel_media);
        const rawItems = isCarousel ? post.carousel_media : [post];
        if (rawItems.length === 0) {
            throw new Error('Instagram returned an empty carousel.');
        }
        if (rawItems.length > MAX_MEDIA_ITEMS) {
            throw new Error(`Instagram returned more than ${MAX_MEDIA_ITEMS} media items.`);
        }

        if (isCarousel && post.carousel_media_count !== undefined && post.carousel_media_count !== null) {
            const declaredCount = Number(post.carousel_media_count);
            if (!Number.isInteger(declaredCount) || declaredCount !== rawItems.length) {
                throw new Error('Instagram returned an incomplete carousel.');
            }
        }

        const postUsername = post.user && typeof post.user.username === 'string'
            ? post.user.username.trim()
            : '';
        const referenceUsername = typeof reference.username === 'string'
            ? reference.username.trim()
            : '';
        const username = postUsername || referenceUsername;
        if (!/^[A-Za-z0-9._]{1,30}$/.test(username)) {
            throw new Error('Instagram did not provide a valid post account name.');
        }
        const code = typeof post.code === 'string' ? post.code : reference.code;
        const seenIds = new Set();
        const items = [];

        for (let index = 0; index < rawItems.length; index += 1) {
            const item = rawItems[index];
            if (!item || typeof item !== 'object') {
                throw new Error(`Carousel item ${index + 1} was invalid.`);
            }

            const itemId = String(item.pk ?? item.id ?? '').trim();
            if (!itemId) {
                throw new Error(`Carousel item ${index + 1} had no stable ID.`);
            }
            if (seenIds.has(itemId)) {
                throw new Error('Instagram returned duplicate carousel item IDs.');
            }
            seenIds.add(itemId);

            const videoCandidates = Array.isArray(item.video_versions) ? item.video_versions : [];
            let best;
            let kind;
            let extension;

            if (videoCandidates.length > 0 || Number(item.media_type) === 2) {
                best = chooseBestCandidate(videoCandidates);
                if (!best) {
                    throw new Error(`Video ${index + 1} had no downloadable source.`);
                }
                kind = 'video';
                extension = extensionFromUrl(best.url, 'mp4');
                if (!['mp4', 'm4v', 'mov'].includes(extension)) extension = 'mp4';
            } else {
                best = chooseBestCandidate(imageCandidatesFor(item));
                if (!best) {
                    throw new Error(`Image ${index + 1} had no downloadable source.`);
                }
                extension = extensionFromUrl(best.url, 'jpg');
                kind = extension === 'gif' ? 'gif' : 'image';
                if (!['jpg', 'png', 'webp', 'gif'].includes(extension)) extension = 'jpg';
            }

            items.push({
                itemId,
                kind,
                extension,
                url: best.url,
                width: best.width,
                height: best.height,
                filename: filenameForItem(username, code, index, rawItems.length, kind, extension),
                index,
            });
        }

        return {
            code,
            username,
            total: items.length,
            isCarousel,
            items,
        };
    }

    function mediaUrlNearExpiry(url) {
        try {
            const expiryValue = new URL(url).searchParams.get('oe');
            if (!expiryValue || !/^[0-9a-f]+$/i.test(expiryValue)) return false;
            const expirySeconds = Number.parseInt(expiryValue, 16);
            if (!Number.isFinite(expirySeconds)) return false;
            return expirySeconds <= Math.floor(Date.now() / 1000) + URL_EXPIRY_MARGIN_SECONDS;
        } catch {
            return false;
        }
    }

    async function fetchPostDocument(reference, parentSignal) {
        const controller = new AbortController();
        let timedOut = false;
        const abortFromParent = () => controller.abort();

        if (parentSignal.aborted) {
            controller.abort();
        } else {
            parentSignal.addEventListener('abort', abortFromParent, { once: true });
        }

        const timeout = setTimeout(() => {
            timedOut = true;
            controller.abort();
        }, FETCH_TIMEOUT_MS);

        try {
            log('log', 'post-fetch-start', { post: shortCode(reference.code) });
            const response = await fetch(reference.permalink, {
                method: 'GET',
                credentials: 'include',
                cache: 'no-store',
                redirect: 'follow',
                headers: {
                    Accept: 'text/html,application/xhtml+xml',
                },
                signal: controller.signal,
            });

            if (!response.ok) {
                throw new Error(`Instagram post request failed with HTTP ${response.status}.`);
            }
            if (/\/accounts\/login\//i.test(response.url)) {
                throw new Error('Instagram redirected the post request to login.');
            }

            const contentType = response.headers.get('content-type') || '';
            if (!contentType.toLowerCase().includes('text/html')) {
                throw new Error('Instagram returned an unexpected post response.');
            }

            const contentLength = Number(response.headers.get('content-length') || 0);
            if (Number.isFinite(contentLength) && contentLength > 12_000_000) {
                throw new Error('Instagram returned an unexpectedly large post response.');
            }

            const html = await response.text();
            if (html.length > 12_000_000) {
                throw new Error('Instagram returned an unexpectedly large post document.');
            }

            const parsedDocument = new DOMParser().parseFromString(html, 'text/html');
            log('log', 'post-fetch-complete', {
                post: shortCode(reference.code),
                status: response.status,
                bytes: html.length,
            });
            return parsedDocument;
        } catch (error) {
            if (timedOut) throw new Error('Instagram post request timed out.');
            throw error;
        } finally {
            clearTimeout(timeout);
            parentSignal.removeEventListener('abort', abortFromParent);
        }
    }

    async function resolveDownloadPlan(reference, signal) {
        const currentResult = findMediaInDocument(document, reference.code);
        let currentPlan = null;

        if (currentResult.media) {
            try {
                currentPlan = buildDownloadPlan(currentResult.media, reference);
                const needsRefresh = currentPlan.items.some((item) => mediaUrlNearExpiry(item.url));
                if (!needsRefresh) {
                    return { plan: currentPlan, source: 'current-hydration' };
                }
                log('warn', 'current-media-near-expiry', { post: shortCode(reference.code) });
            } catch (error) {
                log('warn', 'current-hydration-invalid', {
                    post: shortCode(reference.code),
                    reason: error instanceof Error ? error.message : 'invalid data',
                });
            }
        }

        try {
            const fetchedDocument = await fetchPostDocument(reference, signal);
            const fetchedResult = findMediaInDocument(fetchedDocument, reference.code);
            if (!fetchedResult.media) {
                throw new Error('The complete post media data was not present in Instagram\'s response.');
            }
            return {
                plan: buildDownloadPlan(fetchedResult.media, reference),
                source: 'permalink-hydration',
            };
        } catch (error) {
            if (signal.aborted) throw error;
            if (currentPlan) {
                log('warn', 'post-fetch-fallback', {
                    post: shortCode(reference.code),
                    reason: error instanceof Error ? error.message : 'request failed',
                });
                return { plan: currentPlan, source: 'current-hydration-fallback' };
            }
            throw error;
        }
    }

    function safeDownloadError(value, fallbackCode) {
        const candidate = value && typeof value === 'object'
            ? value.error ?? value.code
            : value;
        const code = sanitizeSegment(candidate, fallbackCode, 48).toLowerCase();
        return {
            code,
            capabilityFailure: CAPABILITY_ERRORS.has(code),
        };
    }

    function getDownloadApi() {
        return typeof GM_download === 'function' ? GM_download : null;
    }

    function getRequestApi() {
        return typeof GM_xmlhttpRequest === 'function' ? GM_xmlhttpRequest : null;
    }

    function cancellationError() {
        const error = new Error('Instagram ZIP preparation was cancelled.');
        error.name = 'AbortError';
        return error;
    }

    function isAllowedMediaUrl(value) {
        try {
            const url = new URL(value);
            if (url.protocol !== 'https:') return false;
            const hostname = url.hostname.toLowerCase();
            const isInstagramCdn = hostname === 'cdninstagram.com' || hostname.endsWith('.cdninstagram.com');
            const isFacebookCdn = hostname === 'fbcdn.net' || hostname.endsWith('.fbcdn.net');
            const isTestHost = Boolean(globalThis.__IGCDL_TEST_MODE__) && hostname.endsWith('.example.test');
            return isInstagramCdn || isFacebookCdn || isTestHost;
        } catch {
            return false;
        }
    }

    function responseHeaderValue(headers, name) {
        if (typeof headers !== 'string') return '';
        const target = String(name).toLowerCase();
        for (const line of headers.split(/\r?\n/)) {
            const separator = line.indexOf(':');
            if (separator <= 0) continue;
            if (line.slice(0, separator).trim().toLowerCase() === target) {
                return line.slice(separator + 1).trim();
            }
        }
        return '';
    }

    async function normalizeResponseBytes(value) {
        if (value instanceof ArrayBuffer) return new Uint8Array(value);
        if (ArrayBuffer.isView(value)) {
            return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
        }
        if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
        throw new Error('Instagram returned an invalid media response.');
    }

    function recordInFlightProgress(run, itemIndex, loadedValue) {
        const loaded = Number(loadedValue);
        if (!Number.isFinite(loaded) || loaded < 0 || run.sizeLimitExceeded) return;
        const previous = run.inFlightBytes.get(itemIndex) || 0;
        run.inFlightBytes.set(itemIndex, Math.max(previous, loaded));
        let inFlightTotal = 0;
        for (const value of run.inFlightBytes.values()) inFlightTotal += value;
        if (run.bytesFetched + inFlightTotal > MAX_ARCHIVE_BYTES) {
            run.sizeLimitExceeded = true;
            run.haltNew = true;
            abortActiveHandles(run);
        }
    }

    function fetchMediaBytes(item, run) {
        return new Promise((resolve) => {
            const requestApi = getRequestApi();
            if (!requestApi) {
                resolve({ status: 'failed', code: 'request_not_supported' });
                return;
            }
            if (!isAllowedMediaUrl(item.url)) {
                resolve({ status: 'failed', code: 'untrusted_media_host' });
                return;
            }

            let settled = false;
            let handle = null;

            const finish = (result) => {
                if (settled) return;
                settled = true;
                run.controller.signal.removeEventListener('abort', onAbort);
                run.inFlightBytes.delete(item.index);
                if (handle) run.handles.delete(handle);
                resolve(result);
            };

            const onAbort = () => {
                try {
                    if (handle && typeof handle.abort === 'function') handle.abort();
                } catch {
                    // A concurrent completion can make a request handle stale.
                }
                finish({ status: 'cancelled', code: 'cancelled' });
            };

            if (run.controller.signal.aborted) {
                onAbort();
                return;
            }
            run.controller.signal.addEventListener('abort', onAbort, { once: true });
            run.inFlightBytes.set(item.index, 0);

            try {
                handle = requestApi({
                    method: 'GET',
                    url: item.url,
                    responseType: 'arraybuffer',
                    timeout: MEDIA_FETCH_TIMEOUT_MS,
                    headers: { Accept: '*/*' },
                    onprogress: (progress) => recordInFlightProgress(run, item.index, progress && progress.loaded),
                    onload: async (response) => {
                        try {
                            const status = Number(response && response.status);
                            if (!Number.isFinite(status) || status < 200 || status >= 300) {
                                finish({ status: 'failed', code: `http_${status || 0}` });
                                return;
                            }
                            if (response.finalUrl && !isAllowedMediaUrl(response.finalUrl)) {
                                finish({ status: 'failed', code: 'untrusted_redirect_host' });
                                return;
                            }

                            const contentType = responseHeaderValue(response.responseHeaders, 'content-type')
                                .split(';', 1)[0]
                                .trim()
                                .toLowerCase();
                            const typeAllowed = !contentType
                                || contentType === 'application/octet-stream'
                                || (item.kind === 'video' ? contentType.startsWith('video/') : contentType.startsWith('image/'));
                            if (!typeAllowed) {
                                finish({ status: 'failed', code: 'unexpected_media_type' });
                                return;
                            }

                            const bytes = await normalizeResponseBytes(response.response);
                            if (bytes.byteLength === 0) {
                                finish({ status: 'failed', code: 'empty_media' });
                                return;
                            }
                            finish({ status: 'success', code: 'success', bytes, contentType });
                        } catch {
                            finish({ status: 'failed', code: 'invalid_media_response' });
                        }
                    },
                    onerror: () => finish({ status: 'failed', code: 'request_failed' }),
                    ontimeout: () => finish({ status: 'failed', code: 'request_timeout' }),
                    onabort: () => finish({ status: 'cancelled', code: 'cancelled' }),
                });

                if (handle && typeof handle.abort === 'function') {
                    run.handles.add(handle);
                }
                if (run.controller.signal.aborted) onAbort();
            } catch {
                finish({ status: 'failed', code: 'request_exception' });
            }
        });
    }

    function setButtonState(code, state, label) {
        for (const button of document.querySelectorAll(`.${BUTTON_CLASS}`)) {
            if (button.dataset.igcdlCode !== code) continue;
            button.dataset.state = state;
            button.setAttribute('aria-busy', String(state === 'resolving' || state === 'downloading'));
            button.title = state === 'resolving' || state === 'downloading'
                ? 'Click again to cancel this ZIP preparation'
                : 'Download all media from this Instagram post as one ZIP';
            const labelNode = button.querySelector(`.${LABEL_CLASS}`);
            if (labelNode) labelNode.textContent = label;
        }
    }

    function scheduleButtonReset(code, expectedState) {
        const existingTimer = resetTimers.get(code);
        if (existingTimer) clearTimeout(existingTimer);

        const timer = setTimeout(() => {
            resetTimers.delete(code);
            if (activeRuns.has(code)) return;
            for (const button of document.querySelectorAll(`.${BUTTON_CLASS}`)) {
                if (button.dataset.igcdlCode !== code || button.dataset.state !== expectedState) continue;
                button.dataset.state = 'idle';
                button.setAttribute('aria-busy', 'false');
                button.title = 'Download all media from this Instagram post as one ZIP';
                const labelNode = button.querySelector(`.${LABEL_CLASS}`);
                if (labelNode) labelNode.textContent = 'Download';
            }
        }, 4_500);
        resetTimers.set(code, timer);
    }

    function showToast(message, tone = 'info') {
        if (!document.body) return;
        const existing = document.getElementById(TOAST_ID);
        if (existing) existing.remove();
        if (toastTimer) clearTimeout(toastTimer);

        const toast = document.createElement('div');
        toast.id = TOAST_ID;
        toast.dataset.tone = tone;
        toast.setAttribute('role', tone === 'error' ? 'alert' : 'status');
        toast.textContent = message;
        document.body.appendChild(toast);

        toastTimer = setTimeout(() => {
            toast.classList.add('igcdl-toast-hide');
            setTimeout(() => toast.remove(), 220);
        }, 3_800);
    }

    function abortActiveHandles(run) {
        for (const handle of [...run.handles]) {
            try {
                handle.abort();
            } catch {
                // A concurrent completion can make an abort handle stale.
            }
        }
    }

    async function fetchArchiveItems(plan, run) {
        run.total = plan.total;
        run.files = new Array(plan.total);
        setButtonState(run.code, 'downloading', `Fetch 0/${plan.total}`);

        let nextIndex = 0;
        let firstFailure = null;
        const worker = async () => {
            while (!run.haltNew && !run.controller.signal.aborted) {
                const itemIndex = nextIndex;
                nextIndex += 1;
                if (itemIndex >= plan.items.length) return;

                const item = plan.items[itemIndex];
                const result = await fetchMediaBytes(item, run);
                if (run.sizeLimitExceeded) {
                    firstFailure = firstFailure || {
                        index: itemIndex,
                        code: 'archive_too_large',
                        message: 'The Instagram post is too large to package safely in memory.',
                    };
                    run.haltNew = true;
                    abortActiveHandles(run);
                    return;
                }
                if (result.status === 'success') {
                    if (run.bytesFetched + result.bytes.byteLength > MAX_ARCHIVE_BYTES) {
                        run.sizeLimitExceeded = true;
                        firstFailure = firstFailure || {
                            index: itemIndex,
                            code: 'archive_too_large',
                            message: 'The Instagram post is too large to package safely in memory.',
                        };
                        run.haltNew = true;
                        abortActiveHandles(run);
                        return;
                    }
                    run.files[itemIndex] = { ...item, bytes: result.bytes, contentType: result.contentType };
                    run.fetched += 1;
                    run.bytesFetched += result.bytes.byteLength;

                    setButtonState(run.code, 'downloading', `Fetch ${run.fetched}/${run.total}`);
                    log('log', 'media-fetched', {
                        post: shortCode(run.code),
                        item: `${item.index + 1}/${run.total}`,
                        kind: item.kind,
                        bytes: result.bytes.byteLength,
                    });
                    continue;
                }

                if (result.status === 'cancelled' && (run.userCancelled || run.controller.signal.aborted)) return;
                if (!firstFailure) {
                    firstFailure = {
                        index: itemIndex,
                        code: result.code,
                        message: `Could not fetch carousel item ${itemIndex + 1}.`,
                    };
                    log('error', 'media-fetch-failed', {
                        post: shortCode(run.code),
                        item: `${item.index + 1}/${run.total}`,
                        kind: item.kind,
                        reason: result.code,
                    });
                }
                run.haltNew = true;
                abortActiveHandles(run);
                return;
            }
        };

        const workerCount = Math.min(FETCH_CONCURRENCY, plan.items.length);
        await Promise.all(Array.from({ length: workerCount }, () => worker()));

        if (run.userCancelled || run.controller.signal.aborted) throw cancellationError();
        if (firstFailure) {
            run.failure = { index: firstFailure.index, code: firstFailure.code };
            throw new Error(firstFailure.message);
        }
        if (run.files.filter(Boolean).length !== plan.total) {
            throw new Error('Instagram media collection ended before every item was fetched.');
        }
        return run.files;
    }

    function createCrc32Table() {
        const table = new Uint32Array(256);
        for (let index = 0; index < 256; index += 1) {
            let value = index;
            for (let bit = 0; bit < 8; bit += 1) {
                value = (value & 1) ? (0xEDB8_8320 ^ (value >>> 1)) : (value >>> 1);
            }
            table[index] = value >>> 0;
        }
        return table;
    }

    function yieldToBrowser() {
        const testDelay = globalThis.__IGCDL_TEST_MODE__
            ? Math.max(0, Number(globalThis.__IGCDL_TEST_YIELD_DELAY_MS__) || 0)
            : 0;
        return new Promise((resolve) => setTimeout(resolve, testDelay));
    }

    async function crc32Bytes(bytes, signal) {
        let crc = 0xFFFF_FFFF;
        for (let offset = 0; offset < bytes.byteLength; offset += CRC_YIELD_BYTES) {
            if (signal.aborted) throw cancellationError();
            const end = Math.min(bytes.byteLength, offset + CRC_YIELD_BYTES);
            for (let index = offset; index < end; index += 1) {
                crc = crc32Table[(crc ^ bytes[index]) & 0xFF] ^ (crc >>> 8);
            }
            if (end < bytes.byteLength) await yieldToBrowser();
        }
        return (crc ^ 0xFFFF_FFFF) >>> 0;
    }

    function dosTimestamp(date) {
        const year = Math.min(2107, Math.max(1980, date.getFullYear()));
        return {
            time: ((date.getHours() & 0x1F) << 11)
                | ((date.getMinutes() & 0x3F) << 5)
                | (Math.floor(date.getSeconds() / 2) & 0x1F),
            date: (((year - 1980) & 0x7F) << 9)
                | (((date.getMonth() + 1) & 0x0F) << 5)
                | (date.getDate() & 0x1F),
        };
    }

    function createLocalFileHeader(nameLength, size, crc, timestamp) {
        const header = new Uint8Array(30);
        const view = new DataView(header.buffer);
        view.setUint32(0, 0x0403_4B50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, ZIP_UTF8_FLAG, true);
        view.setUint16(8, 0, true);
        view.setUint16(10, timestamp.time, true);
        view.setUint16(12, timestamp.date, true);
        view.setUint32(14, crc, true);
        view.setUint32(18, size, true);
        view.setUint32(22, size, true);
        view.setUint16(26, nameLength, true);
        view.setUint16(28, 0, true);
        return header;
    }

    function createCentralDirectoryHeader(nameLength, size, crc, timestamp, localOffset) {
        const header = new Uint8Array(46);
        const view = new DataView(header.buffer);
        view.setUint32(0, 0x0201_4B50, true);
        view.setUint16(4, 20, true);
        view.setUint16(6, 20, true);
        view.setUint16(8, ZIP_UTF8_FLAG, true);
        view.setUint16(10, 0, true);
        view.setUint16(12, timestamp.time, true);
        view.setUint16(14, timestamp.date, true);
        view.setUint32(16, crc, true);
        view.setUint32(20, size, true);
        view.setUint32(24, size, true);
        view.setUint16(28, nameLength, true);
        view.setUint16(30, 0, true);
        view.setUint16(32, 0, true);
        view.setUint16(34, 0, true);
        view.setUint16(36, 0, true);
        view.setUint32(38, 0, true);
        view.setUint32(42, localOffset, true);
        return header;
    }

    function createEndOfCentralDirectory(entryCount, centralSize, centralOffset) {
        const record = new Uint8Array(22);
        const view = new DataView(record.buffer);
        view.setUint32(0, 0x0605_4B50, true);
        view.setUint16(4, 0, true);
        view.setUint16(6, 0, true);
        view.setUint16(8, entryCount, true);
        view.setUint16(10, entryCount, true);
        view.setUint32(12, centralSize, true);
        view.setUint32(16, centralOffset, true);
        view.setUint16(20, 0, true);
        return record;
    }

    async function createStoredZip(files, signal, onProgress) {
        if (!Array.isArray(files) || files.length === 0 || files.length >= 0xFFFF) {
            throw new Error('The ZIP entry count was invalid.');
        }

        const encoder = new TextEncoder();
        const localParts = [];
        const centralParts = [];
        const timestamp = dosTimestamp(new Date());
        let localOffset = 0;
        let centralSize = 0;

        for (let index = 0; index < files.length; index += 1) {
            if (signal.aborted) throw cancellationError();
            const file = files[index];
            const bytes = file && file.bytes;
            if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
                throw new Error(`ZIP entry ${index + 1} had no media bytes.`);
            }
            if (bytes.byteLength >= ZIP32_MAX_VALUE) {
                throw new Error(`ZIP entry ${index + 1} exceeded the ZIP32 size limit.`);
            }

            const nameBytes = encoder.encode(file.filename);
            if (nameBytes.byteLength === 0 || nameBytes.byteLength > 0xFFFF) {
                throw new Error(`ZIP entry ${index + 1} had an invalid filename.`);
            }

            const crc = await crc32Bytes(bytes, signal);
            const localHeader = createLocalFileHeader(nameBytes.byteLength, bytes.byteLength, crc, timestamp);
            const centralHeader = createCentralDirectoryHeader(
                nameBytes.byteLength,
                bytes.byteLength,
                crc,
                timestamp,
                localOffset,
            );
            localParts.push(localHeader, nameBytes, bytes);
            centralParts.push(centralHeader, nameBytes);

            localOffset += localHeader.byteLength + nameBytes.byteLength + bytes.byteLength;
            centralSize += centralHeader.byteLength + nameBytes.byteLength;
            if (localOffset >= ZIP32_MAX_VALUE || centralSize >= ZIP32_MAX_VALUE) {
                throw new Error('The Instagram ZIP exceeded the ZIP32 archive limit.');
            }
            onProgress(index + 1, files.length);
            await yieldToBrowser();
        }

        if (localOffset + centralSize + 22 >= ZIP32_MAX_VALUE) {
            throw new Error('The Instagram ZIP exceeded the ZIP32 archive limit.');
        }
        const endRecord = createEndOfCentralDirectory(files.length, centralSize, localOffset);
        return new Blob([...localParts, ...centralParts, endRecord], { type: 'application/zip' });
    }

    function downloadArchive(blob, filename, run) {
        return new Promise((resolve) => {
            const downloadApi = getDownloadApi();
            if (!downloadApi) {
                resolve({ status: 'failed', code: 'not_supported', capabilityFailure: true });
                return;
            }

            let settled = false;
            let handle = null;
            const finish = (result) => {
                if (settled) return;
                settled = true;
                run.controller.signal.removeEventListener('abort', onAbort);
                if (handle) run.handles.delete(handle);
                resolve(result);
            };
            const onAbort = () => {
                try {
                    if (handle && typeof handle.abort === 'function') handle.abort();
                } catch {
                    // The browser may have already completed the one archive download.
                }
                finish({ status: 'cancelled', code: 'cancelled', capabilityFailure: false });
            };

            if (run.controller.signal.aborted) {
                onAbort();
                return;
            }
            run.controller.signal.addEventListener('abort', onAbort, { once: true });

            try {
                handle = downloadApi({
                    url: blob,
                    name: filename,
                    saveAs: false,
                    conflictAction: 'uniquify',
                    onload: () => finish({ status: 'success', code: 'success', capabilityFailure: false }),
                    onerror: (error) => finish({ status: 'failed', ...safeDownloadError(error, 'not_succeeded') }),
                    ontimeout: () => finish({ status: 'failed', code: 'timeout', capabilityFailure: false }),
                });
                if (handle && typeof handle.abort === 'function') run.handles.add(handle);
                if (run.controller.signal.aborted) onAbort();
            } catch (error) {
                finish({ status: 'failed', ...safeDownloadError(error, 'download_exception') });
            }
        });
    }

    function cancelRun(run) {
        if (!run || run.userCancelled || run.controller.signal.aborted) return;
        run.userCancelled = true;
        run.haltNew = true;
        run.controller.abort();
        abortActiveHandles(run);
        setButtonState(run.code, 'cancelled', 'Cancelled');
        showToast('Instagram ZIP preparation cancelled.', 'info');
        log('warn', 'zip-cancelled', {
            post: shortCode(run.code),
            fetched: run.fetched,
            total: run.total || null,
        });
    }

    async function startDownload(reference) {
        const existing = activeRuns.get(reference.code);
        if (existing) {
            cancelRun(existing);
            return;
        }

        const resetTimer = resetTimers.get(reference.code);
        if (resetTimer) {
            clearTimeout(resetTimer);
            resetTimers.delete(reference.code);
        }

        const run = {
            code: reference.code,
            controller: new AbortController(),
            handles: new Set(),
            total: 0,
            fetched: 0,
            bytesFetched: 0,
            inFlightBytes: new Map(),
            sizeLimitExceeded: false,
            files: [],
            failure: null,
            userCancelled: false,
            haltNew: false,
            capabilityFailure: null,
        };
        activeRuns.set(reference.code, run);

        setButtonState(reference.code, 'resolving', 'Finding media');
        log('log', 'zip-click', { post: shortCode(reference.code) });

        let terminalState = 'failed';
        try {
            const { plan, source } = await resolveDownloadPlan(reference, run.controller.signal);
            if (run.controller.signal.aborted) return;

            run.total = plan.total;
            log('log', 'media-resolved', {
                post: shortCode(reference.code),
                source,
                total: plan.total,
                images: plan.items.filter((item) => item.kind === 'image').length,
                videos: plan.items.filter((item) => item.kind === 'video').length,
                gifs: plan.items.filter((item) => item.kind === 'gif').length,
            });

            const files = await fetchArchiveItems(plan, run);
            setButtonState(reference.code, 'downloading', `Pack 0/${plan.total}`);
            const archive = await createStoredZip(files, run.controller.signal, (completed, total) => {
                setButtonState(reference.code, 'downloading', `Pack ${completed}/${total}`);
            });
            if (run.controller.signal.aborted) throw cancellationError();

            const archiveName = filenameForArchive(plan.username, plan.code, plan.total);
            setButtonState(reference.code, 'downloading', 'Saving ZIP');
            const result = await downloadArchive(archive, archiveName, run);
            if (result.status === 'cancelled') throw cancellationError();
            if (result.status !== 'success') {
                run.capabilityFailure = result.capabilityFailure ? result.code : null;
                throw new Error(result.capabilityFailure
                    ? 'Tampermonkey ZIP download permission is unavailable.'
                    : 'The Instagram ZIP could not be saved.');
            }

            terminalState = 'complete';
            setButtonState(reference.code, 'complete', `Done ${plan.total}`);
            showToast(`Downloaded one ZIP containing all ${plan.total} Instagram items.`, 'success');
            log('log', 'zip-complete', {
                post: shortCode(reference.code),
                files: plan.total,
                mediaBytes: run.bytesFetched,
                archiveBytes: archive.size,
            });
        } catch (error) {
            if (run.userCancelled || run.controller.signal.aborted) {
                terminalState = 'cancelled';
                setButtonState(reference.code, 'cancelled', 'Cancelled');
                return;
            }

            terminalState = 'failed';
            const message = error instanceof Error ? error.message : 'Unknown extraction error.';
            setButtonState(reference.code, 'failed', 'Try again');
            showToast(message, 'error');
            log('error', 'batch-exception', {
                post: shortCode(reference.code),
                reason: message,
            });
        } finally {
            run.handles.clear();
            run.inFlightBytes.clear();
            run.files.length = 0;
            if (activeRuns.get(reference.code) === run) activeRuns.delete(reference.code);
            scheduleButtonReset(reference.code, terminalState);
        }
    }

    function createDownloadIcon() {
        const namespace = 'http://www.w3.org/2000/svg';
        const svg = document.createElementNS(namespace, 'svg');
        svg.setAttribute('class', 'igcdl-download-icon');
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '12');
        svg.setAttribute('height', '12');
        svg.setAttribute('aria-hidden', 'true');
        svg.setAttribute('focusable', 'false');

        const path = document.createElementNS(namespace, 'path');
        path.setAttribute('fill', 'currentColor');
        path.setAttribute('d', 'M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-1 14.5v-5H7l5-7 5 7h-4v5h-2z');
        path.setAttribute('transform', 'rotate(180 12 12)');
        svg.appendChild(path);
        return svg;
    }

    function createButton(reference, context) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = BUTTON_CLASS;
        button.dataset.igcdlCode = reference.code;
        button.dataset.igcdlPermalink = reference.permalink;
        button.dataset.igcdlContext = context;
        button.dataset.state = 'idle';
        button.setAttribute('aria-label', 'Download all media from this Instagram post as one ZIP');
        button.setAttribute('aria-busy', 'false');
        button.title = 'Download all media from this Instagram post as one ZIP';

        const spinner = document.createElement('span');
        spinner.className = 'igcdl-spinner';
        spinner.setAttribute('aria-hidden', 'true');

        const label = document.createElement('span');
        label.className = LABEL_CLASS;
        label.textContent = 'Download';

        button.append(createDownloadIcon(), spinner, label);
        button.addEventListener('click', (event) => {
            event.preventDefault();
            event.stopPropagation();
            event.stopImmediatePropagation();
            if (context === 'reel-route') {
                const current = parsePostReference(location.href);
                if (!current || current.code !== reference.code) {
                    scheduleScan();
                    return;
                }
            }
            void startDownload(reference);
        }, true);
        return button;
    }

    function dimensionsMatch(first, second, tolerance = 8) {
        return Math.abs(first.width - second.width) <= tolerance
            && Math.abs(first.height - second.height) <= tolerance;
    }

    function ensurePositioned(host) {
        if (getComputedStyle(host).position === 'static') {
            host.style.position = 'relative';
            host.dataset.igcdlPositioned = 'true';
        }
    }

    function directButtons(host) {
        return Array.from(host.children).filter((child) => child.classList && child.classList.contains(BUTTON_CLASS));
    }

    function addButton(host, reference, context) {
        if (!host || !reference) return false;

        const existingButtons = directButtons(host);
        for (const existing of existingButtons) {
            if (existing.dataset.igcdlCode === reference.code) return false;
            existing.remove();
        }

        ensurePositioned(host);
        host.appendChild(createButton(reference, context));
        return true;
    }

    function tileHost(link) {
        const linkRect = link.getBoundingClientRect();
        const parent = link.parentElement;
        if (parent) {
            const parentRect = parent.getBoundingClientRect();
            if (dimensionsMatch(linkRect, parentRect)) return parent;
        }
        return parent || link;
    }

    function isLargeMediaElement(element) {
        const rect = element.getBoundingClientRect();
        return rect.width >= 180 && rect.height >= 180;
    }

    function findReferenceInScope(scope) {
        for (const link of scope.querySelectorAll('a[href]')) {
            const reference = parsePostReference(link.href);
            if (!reference) continue;
            const path = new URL(link.href, location.href).pathname;
            if (/\/(liked_by|c)\//i.test(path)) continue;
            return reference;
        }
        return null;
    }

    function chooseLargestMedia(scope, reference) {
        const candidates = [];
        for (const element of scope.querySelectorAll('img, video')) {
            if (!isLargeMediaElement(element)) continue;
            const alt = element.getAttribute('alt') || '';
            if (/profile picture/i.test(alt)) continue;

            const enclosingPostLink = element.closest('a[href]');
            if (enclosingPostLink) {
                const linkedReference = parsePostReference(enclosingPostLink.href);
                if (linkedReference && !codesMatch(linkedReference.code, reference.code)) continue;
            }

            const rect = element.getBoundingClientRect();
            candidates.push({ element, rect, area: rect.width * rect.height });
        }

        candidates.sort((left, right) => (
            right.area - left.area
            || left.rect.y - right.rect.y
            || left.rect.x - right.rect.x
        ));
        return candidates[0] ? candidates[0].element : null;
    }

    function mediaHost(element) {
        const mediaRect = element.getBoundingClientRect();
        let host = element.parentElement;
        for (let depth = 0; host && depth < 3; depth += 1) {
            const hostRect = host.getBoundingClientRect();
            if (dimensionsMatch(mediaRect, hostRect, 12)) return host;
            host = host.parentElement;
        }
        return element.parentElement;
    }

    function scopeHasButton(scope, code) {
        for (const button of scope.querySelectorAll(`.${BUTTON_CLASS}`)) {
            if (button.dataset.igcdlCode === code) return true;
        }
        return false;
    }

    function chooseVisibleReel(scope) {
        let best = null;
        let bestArea = 0;
        for (const video of scope.querySelectorAll('video')) {
            const rect = video.getBoundingClientRect();
            if (rect.width < 180 || rect.height < 180) continue;
            const width = Math.max(0, Math.min(rect.right, innerWidth) - Math.max(rect.left, 0));
            const height = Math.max(0, Math.min(rect.bottom, innerHeight) - Math.max(rect.top, 0));
            const area = width * height;
            if (area > bestArea) {
                best = video;
                bestArea = area;
            }
        }
        return best;
    }

    function reelMediaHost(video) {
        const rect = video.getBoundingClientRect();
        let host = video.parentElement;
        let best = host;
        // Playback controls sit above several nested stacking contexts.
        // Mount on the outer video-sized wrapper, without crossing into the feed.
        for (let depth = 0; host && depth < 16; depth += 1, host = host.parentElement) {
            const candidate = host.getBoundingClientRect();
            if (!dimensionsMatch(rect, candidate, 12)
                || Math.abs(rect.x - candidate.x) > 12
                || Math.abs(rect.y - candidate.y) > 12) break;
            best = host;
        }
        return best;
    }

    function scanForButtons() {
        if (!document.body) return 0;
        let added = 0;

        for (const link of document.querySelectorAll('main a[href], article a[href], [role="dialog"] a[href]')) {
            const reference = parsePostReference(link.href);
            if (!reference) continue;
            const path = new URL(link.href, location.href).pathname;
            if (/\/(liked_by|c)\//i.test(path)) continue;

            // Reel grids use a CSS background thumbnail rather than an img.
            const media = link.querySelector('img, video, [style*="background-image"]');
            if (!media || !isLargeMediaElement(media)) continue;
            const linkRect = link.getBoundingClientRect();
            if (linkRect.width < 180 || linkRect.height < 180) continue;
            if (addButton(tileHost(link), reference, 'tile')) added += 1;
        }

        for (const scope of document.querySelectorAll('article, [role="dialog"]')) {
            const reference = findReferenceInScope(scope);
            if (!reference || scopeHasButton(scope, reference.code)) continue;
            const media = chooseLargestMedia(scope, reference);
            if (media && addButton(mediaHost(media), reference, 'post')) added += 1;
        }

        const currentReference = parsePostReference(location.href);
        const main = document.querySelector('main');
        const reelMedia = currentReference && currentReference.kind === 'reel' && main
            ? chooseVisibleReel(main) : null;
        const reelHost = reelMedia ? reelMediaHost(reelMedia) : null;
        for (const button of document.querySelectorAll(`.${BUTTON_CLASS}[data-igcdl-context="reel-route"]`)) {
            if (!currentReference || button.dataset.igcdlCode !== currentReference.code || button.parentElement !== reelHost) {
                button.remove();
            }
        }
        if (currentReference) {
            if (main && !scopeHasButton(main, currentReference.code)) {
                const media = reelMedia || chooseLargestMedia(main, currentReference);
                if (media && addButton(reelHost || mediaHost(media), currentReference, reelMedia ? 'reel-route' : 'route')) added += 1;
            }
        }

        if (added > 0) {
            log('log', 'buttons-injected', { added, total: document.querySelectorAll(`.${BUTTON_CLASS}`).length });
        }
        return added;
    }

    function scheduleScan() {
        if (scanFrame) return;
        scanFrame = requestAnimationFrame(() => {
            scanFrame = 0;
            scanForButtons();
        });
    }

    function injectStyles() {
        if (document.getElementById(STYLE_ID)) return;
        const style = document.createElement('style');
        style.id = STYLE_ID;
        style.textContent = `
            .${BUTTON_CLASS} {
                position: absolute;
                top: 6px;
                left: 6px;
                z-index: 2147483000;
                display: inline-flex;
                align-items: center;
                justify-content: center;
                gap: 4px;
                min-height: 24px;
                max-width: calc(100% - 12px);
                padding: 3px 7px;
                border: 1px solid rgba(255, 255, 255, 0.34);
                border-radius: 999px;
                background: rgba(0, 0, 0, 0.78);
                color: #fff;
                box-shadow: 0 2px 8px rgba(0, 0, 0, 0.34);
                -webkit-backdrop-filter: blur(4px);
                backdrop-filter: blur(4px);
                cursor: pointer;
                font: 700 10px/1 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                letter-spacing: 0;
                opacity: 0.96;
                transform: translateZ(0);
                transition: background-color 160ms ease, border-color 160ms ease, opacity 160ms ease, transform 160ms ease;
                user-select: none;
                -webkit-user-select: none;
            }

            .${BUTTON_CLASS}:hover {
                background: rgba(225, 48, 108, 0.94);
                border-color: rgba(255, 255, 255, 0.82);
                opacity: 1;
                transform: translateY(-1px);
            }

            .${BUTTON_CLASS}:active {
                transform: translateY(0) scale(0.98);
            }

            .${BUTTON_CLASS}:focus-visible {
                outline: 2px solid #fff;
                outline-offset: 1px;
            }

            .${BUTTON_CLASS}[data-state="resolving"],
            .${BUTTON_CLASS}[data-state="downloading"] {
                background: rgba(76, 29, 149, 0.94);
                border-color: rgba(196, 181, 253, 0.95);
                cursor: progress;
            }

            .${BUTTON_CLASS}[data-state="complete"] {
                background: rgba(5, 122, 85, 0.95);
                border-color: rgba(167, 243, 208, 0.95);
            }

            .${BUTTON_CLASS}[data-state="partial"] {
                background: rgba(180, 83, 9, 0.95);
                border-color: rgba(253, 230, 138, 0.95);
            }

            .${BUTTON_CLASS}[data-state="failed"] {
                background: rgba(185, 28, 28, 0.95);
                border-color: rgba(254, 202, 202, 0.95);
            }

            .${BUTTON_CLASS}[data-state="cancelled"] {
                background: rgba(55, 65, 81, 0.95);
                border-color: rgba(209, 213, 219, 0.9);
            }

            .${BUTTON_CLASS} .igcdl-download-icon {
                flex: 0 0 auto;
            }

            .${BUTTON_CLASS} .igcdl-spinner {
                display: none;
                width: 10px;
                height: 10px;
                flex: 0 0 auto;
                border: 1px solid rgba(255, 255, 255, 0.38);
                border-top-color: #fff;
                border-radius: 50%;
                animation: igcdl-spin 700ms linear infinite;
            }

            .${BUTTON_CLASS}[data-state="resolving"] .igcdl-download-icon,
            .${BUTTON_CLASS}[data-state="downloading"] .igcdl-download-icon {
                display: none;
            }

            .${BUTTON_CLASS}[data-state="resolving"] .igcdl-spinner,
            .${BUTTON_CLASS}[data-state="downloading"] .igcdl-spinner {
                display: block;
            }

            .${BUTTON_CLASS} .${LABEL_CLASS} {
                overflow: hidden;
                text-overflow: ellipsis;
                white-space: nowrap;
            }

            #${TOAST_ID} {
                position: fixed;
                left: 50%;
                bottom: 24px;
                z-index: 2147483647;
                max-width: min(560px, calc(100vw - 32px));
                padding: 12px 20px;
                border: 1px solid rgba(255, 255, 255, 0.22);
                border-radius: 999px;
                background: rgba(17, 24, 39, 0.96);
                color: #fff;
                box-shadow: 0 10px 30px rgba(0, 0, 0, 0.38);
                font: 650 14px/1.35 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                text-align: center;
                opacity: 1;
                transform: translateX(-50%) translateY(0);
                transition: opacity 220ms ease, transform 220ms ease;
            }

            #${TOAST_ID}[data-tone="success"] { background: rgba(5, 122, 85, 0.97); }
            #${TOAST_ID}[data-tone="warning"] { background: rgba(180, 83, 9, 0.97); }
            #${TOAST_ID}[data-tone="error"] { background: rgba(185, 28, 28, 0.97); }
            #${TOAST_ID}.igcdl-toast-hide {
                opacity: 0;
                transform: translateX(-50%) translateY(8px);
            }

            @keyframes igcdl-spin { to { transform: rotate(360deg); } }

            @media (max-width: 520px) {
                .${BUTTON_CLASS} {
                    top: 5px;
                    left: 5px;
                    min-height: 22px;
                    max-width: calc(100% - 10px);
                    padding: 3px 6px;
                    font-size: 9px;
                }
            }

            @media (prefers-reduced-motion: reduce) {
                .${BUTTON_CLASS}, #${TOAST_ID} { transition: none; }
                .${BUTTON_CLASS} .igcdl-spinner { animation-duration: 1.4s; }
            }
        `;
        (document.head || document.documentElement).appendChild(style);
    }

    function boot() {
        if (!document.documentElement || !document.body) return;
        const existingVersion = document.documentElement.getAttribute(SINGLETON_ATTR);
        if (existingVersion) {
            log('warn', 'duplicate-injection-skipped', { existingVersion, version: VERSION });
            return;
        }

        document.documentElement.setAttribute(SINGLETON_ATTR, VERSION);
        injectStyles();
        scanForButtons();

        mutationObserver = new MutationObserver(scheduleScan);
        mutationObserver.observe(document.body, { childList: true, subtree: true });
        window.addEventListener('popstate', scheduleScan);
        window.addEventListener('hashchange', scheduleScan);
        document.addEventListener('scroll', () => {
            const reference = parsePostReference(location.href);
            if (reference && reference.kind === 'reel') scheduleScan();
        }, { capture: true, passive: true });
        log('log', 'ready', { version: VERSION, route: location.pathname });
    }

    if (globalThis.__IGCDL_TEST_MODE__) {
        Object.defineProperty(globalThis, '__IGCDL_TEST_API__', {
            configurable: true,
            value: Object.freeze({
                version: VERSION,
                parsePostReference,
                codesMatch,
                findMediaObject,
                findMediaInDocument,
                buildDownloadPlan,
                filenameForItem,
                filenameForArchive,
                mediaUrlNearExpiry,
                createStoredZip,
                scanForButtons,
                scheduleScan,
                activeRunCount: () => activeRuns.size,
            }),
        });
    }

    log('log', 'loaded', { version: VERSION });
    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', boot, { once: true });
    } else {
        boot();
    }
}());
