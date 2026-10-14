import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(here, '..');
const scriptPath = path.join(projectRoot, 'instagram-carousel-downloader.user.js');
const artifactsDir = path.join(projectRoot, 'artifacts');
const ownedTempDir = path.join(artifactsDir, 'playwright-owned-temp');
const resultsPath = path.join(artifactsDir, 'test-results.json');
const ledgerPath = path.join(artifactsDir, 'browser-ledger.json');

fs.mkdirSync(artifactsDir, { recursive: true });
fs.mkdirSync(ownedTempDir, { recursive: true });
process.env.TEMP = ownedTempDir;
process.env.TMP = ownedTempDir;

const require = createRequire(import.meta.url);

const playwrightVersion = require('playwright/package.json').version;
const { chromium } = require('playwright');
const source = fs.readFileSync(scriptPath, 'utf8');

const CODE = 'TESTCAROUSEL_12345';
const SECOND_CODE = 'SECONDPOST_67890';
const coverDataUri = 'data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 width=%22720%22 height=%22900%22 viewBox=%220 0 720 900%22%3E%3Cdefs%3E%3ClinearGradient id=%22g%22 x1=%220%22 x2=%221%22 y1=%220%22 y2=%221%22%3E%3Cstop stop-color=%22%234c1d95%22/%3E%3Cstop offset=%221%22 stop-color=%22%23e1306c%22/%3E%3C/linearGradient%3E%3C/defs%3E%3Crect width=%22720%22 height=%22900%22 fill=%22url(%23g)%22/%3E%3Ccircle cx=%22360%22 cy=%22360%22 r=%22120%22 fill=%22%23ffffff%22 fill-opacity=%22.16%22/%3E%3Ctext x=%22360%22 y=%22700%22 text-anchor=%22middle%22 fill=%22white%22 font-family=%22Arial%22 font-size=%2248%22 font-weight=%22700%22%3EInstagram carousel%3C/text%3E%3C/svg%3E';

function makeMixedPost({ code = CODE, declaredCount = 3, duplicateIds = false } = {}) {
    return {
        code,
        pk: '900000000000000001',
        id: '900000000000000001_100',
        media_type: 8,
        product_type: 'carousel_container',
        carousel_media_count: declaredCount,
        user: { username: 'fixture_user' },
        carousel_media: [
            {
                id: '900000000000000101_100',
                image_versions2: {
                    candidates: [
                        { url: 'https://cdn.example.test/media/photo-small.jpg?secret=redacted-one', width: 320, height: 400 },
                        { url: 'https://cdn.example.test/media/photo-large.jpg?secret=redacted-one', width: 1440, height: 1800 },
                    ],
                },
            },
            {
                id: duplicateIds ? '900000000000000101_100' : '900000000000000102_100',
                video_versions: [
                    { url: 'https://cdn.example.test/media/video-small.mp4?secret=redacted-two', width: 360, height: 450, type: 101 },
                    { url: 'https://cdn.example.test/media/video-large.mp4?secret=redacted-two', width: 720, height: 900, type: 103 },
                ],
                image_versions2: {
                    candidates: [
                        { url: 'https://cdn.example.test/media/video-poster.jpg?secret=redacted-two', width: 720, height: 900 },
                    ],
                },
            },
            {
                id: '900000000000000103_100',
                image_versions2: {
                    candidates: [
                        { url: 'https://cdn.example.test/media/animation-small.gif?secret=redacted-three', width: 400, height: 400 },
                        { url: 'https://cdn.example.test/media/animation-large.gif?secret=redacted-three', width: 800, height: 800 },
                    ],
                },
            },
        ],
    };
}

function hydrationScript(post) {
    const payload = {
        require: [[0, 3, 0, {
            __bbox: {
                result: {
                    data: {
                        xdt_api__v1__media__shortcode__web_info: {
                            items: [post],
                        },
                    },
                },
            },
        }]],
    };
    return JSON.stringify(payload).replaceAll('<', '\\u003c');
}

function fixtureHtml({ post, includeHydration = true, directRoute = false, title = 'Fixture Instagram' }) {
    const media = directRoute
        ? `<div class="opened-post"><div class="opened-media"><img alt="Fixture carousel" src="${coverDataUri}"></div><div class="post-copy"><strong>fixture_user</strong><p>Fixture carousel content</p></div></div>`
        : `<div class="tile"><a href="/fixture_user/p/${post.code}/" aria-label="Fixture carousel post"><img alt="Fixture carousel" src="${coverDataUri}"></a></div>`;
    const hydration = includeHydration
        ? `<script type="application/json">${hydrationScript(post)}</script>`
        : '';
    return `<!doctype html>
<html>
<head>
    <meta charset="utf-8">
    <title>${title}</title>
    <style>
        * { box-sizing: border-box; }
        html, body { margin: 0; min-height: 100%; background: #0f0f10; color: #f3f4f6; font-family: Arial, sans-serif; }
        main { width: min(1100px, calc(100% - 32px)); margin: 40px auto; }
        h1 { margin: 0 0 24px; font-size: 28px; }
        .grid { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
        .tile, .tile > a { position: relative; display: block; width: 100%; aspect-ratio: 4 / 5; overflow: hidden; background: #1f1f22; }
        .tile img { display: block; width: 100%; height: 100%; object-fit: cover; }
        .opened-post { position: relative; display: grid; grid-template-columns: minmax(0, 560px) minmax(260px, 1fr); width: min(960px, 100%); margin: 0 auto; overflow: hidden; border: 1px solid rgba(255,255,255,.12); border-radius: 12px; background: #17171a; }
        .opened-media { position: relative; width: 100%; }
        .opened-media img { display: block; width: 100%; height: auto; }
        .post-copy { padding: 24px; }
        @media (max-width: 600px) {
            main { width: calc(100% - 20px); margin: 20px auto; }
            h1 { font-size: 21px; }
            .grid { grid-template-columns: 1fr; }
            .opened-post { grid-template-columns: 1fr; }
            .post-copy { padding: 16px; }
        }
    </style>
</head>
<body>
    <main>
        <h1>Instagram carousel downloader fixture</h1>
        ${directRoute ? media : `<div class="grid">${media}</div>`}
    </main>
    ${hydration}
</body>
</html>`;
}

function crc32(buffer) {
    let crc = 0xFFFF_FFFF;
    for (const byte of buffer) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc & 1) ? (0xEDB8_8320 ^ (crc >>> 1)) : (crc >>> 1);
        }
    }
    return (crc ^ 0xFFFF_FFFF) >>> 0;
}

function parseStoredZip(bytes) {
    const buffer = Buffer.from(bytes);
    assert.ok(buffer.length >= 22, 'ZIP was shorter than an EOCD record');
    const eocdOffset = buffer.length - 22;
    assert.equal(buffer.readUInt32LE(eocdOffset), 0x0605_4B50, 'ZIP EOCD signature was missing');
    const entryCount = buffer.readUInt16LE(eocdOffset + 10);
    const centralSize = buffer.readUInt32LE(eocdOffset + 12);
    const centralOffset = buffer.readUInt32LE(eocdOffset + 16);
    assert.equal(centralOffset + centralSize, eocdOffset, 'ZIP central directory bounds were inconsistent');

    const entries = [];
    let offset = centralOffset;
    for (let index = 0; index < entryCount; index += 1) {
        assert.equal(buffer.readUInt32LE(offset), 0x0201_4B50, `Central entry ${index + 1} signature was invalid`);
        const flags = buffer.readUInt16LE(offset + 8);
        const method = buffer.readUInt16LE(offset + 10);
        const expectedCrc = buffer.readUInt32LE(offset + 16);
        const compressedSize = buffer.readUInt32LE(offset + 20);
        const uncompressedSize = buffer.readUInt32LE(offset + 24);
        const nameLength = buffer.readUInt16LE(offset + 28);
        const extraLength = buffer.readUInt16LE(offset + 30);
        const commentLength = buffer.readUInt16LE(offset + 32);
        const localOffset = buffer.readUInt32LE(offset + 42);
        const name = buffer.subarray(offset + 46, offset + 46 + nameLength).toString('utf8');

        assert.equal(flags & 0x0800, 0x0800, `Entry ${name} did not use UTF-8 filenames`);
        assert.equal(method, 0, `Entry ${name} was not store-only`);
        assert.equal(compressedSize, uncompressedSize, `Entry ${name} sizes differed`);
        assert.equal(buffer.readUInt32LE(localOffset), 0x0403_4B50, `Entry ${name} local signature was invalid`);
        assert.equal(buffer.readUInt16LE(localOffset + 6), flags, `Entry ${name} local flags differed`);
        assert.equal(buffer.readUInt16LE(localOffset + 8), method, `Entry ${name} local method differed`);
        assert.equal(buffer.readUInt32LE(localOffset + 14), expectedCrc, `Entry ${name} local CRC-32 differed`);
        assert.equal(buffer.readUInt32LE(localOffset + 18), compressedSize, `Entry ${name} local compressed size differed`);
        assert.equal(buffer.readUInt32LE(localOffset + 22), uncompressedSize, `Entry ${name} local uncompressed size differed`);
        const localNameLength = buffer.readUInt16LE(localOffset + 26);
        const localExtraLength = buffer.readUInt16LE(localOffset + 28);
        assert.equal(
            buffer.subarray(localOffset + 30, localOffset + 30 + localNameLength).toString('utf8'),
            name,
            `Entry ${name} local filename differed`,
        );
        const dataOffset = localOffset + 30 + localNameLength + localExtraLength;
        const data = buffer.subarray(dataOffset, dataOffset + uncompressedSize);
        assert.equal(crc32(data), expectedCrc, `Entry ${name} CRC-32 was invalid`);
        entries.push({ name, data });
        offset += 46 + nameLength + extraLength + commentLength;
    }
    assert.equal(offset, eocdOffset, 'ZIP central directory entry count was inconsistent');
    return entries;
}

function mockBootstrap(mode) {
    return `
globalThis.__IGCDL_TEST_MODE__ = true;
globalThis.__IGCDL_TEST_DOWNLOAD_MODE__ = ${JSON.stringify(mode)};
globalThis.__IGCDL_TEST_YIELD_DELAY_MS__ = globalThis.__IGCDL_TEST_DOWNLOAD_MODE__ === 'pack-slow' ? 100 : 0;
globalThis.__IGCDL_TEST_REQUESTS__ = [];
globalThis.__IGCDL_TEST_REQUEST_EVENTS__ = [];
globalThis.__IGCDL_TEST_DOWNLOADS__ = [];
globalThis.__IGCDL_TEST_ARCHIVE_BLOB__ = null;
globalThis.__IGCDL_TEST_ABORTS__ = 0;
globalThis.__IGCDL_TEST_ACTIVE__ = 0;
globalThis.__IGCDL_TEST_MAX_ACTIVE__ = 0;
globalThis.GM_xmlhttpRequest = function (options) {
    const record = {
        url: options.url,
        responseType: options.responseType,
        timeout: options.timeout,
        index: globalThis.__IGCDL_TEST_REQUESTS__.length,
    };
    globalThis.__IGCDL_TEST_REQUESTS__.push(record);
    globalThis.__IGCDL_TEST_REQUEST_EVENTS__.push('start:' + record.index);
    globalThis.__IGCDL_TEST_ACTIVE__ += 1;
    globalThis.__IGCDL_TEST_MAX_ACTIVE__ = Math.max(globalThis.__IGCDL_TEST_MAX_ACTIVE__, globalThis.__IGCDL_TEST_ACTIVE__);
    let finished = false;
    const finish = function () {
        if (finished) return;
        finished = true;
        globalThis.__IGCDL_TEST_ACTIVE__ -= 1;
        globalThis.__IGCDL_TEST_REQUEST_EVENTS__.push('finish:' + record.index);
    };
    const mode = globalThis.__IGCDL_TEST_DOWNLOAD_MODE__;
    if (mode !== 'hang') {
        setTimeout(function () {
            if (finished) return;
            if (mode === 'oversized-progress') {
                if (typeof options.onprogress === 'function') {
                    options.onprogress({ lengthComputable: true, loaded: 600 * 1024 * 1024, total: 600 * 1024 * 1024 });
                }
                if (finished) return;
            }
            if (mode === 'fetch-failure' && /video-large\.mp4/.test(record.url)) {
                finish();
                options.onload({ status: 403, finalUrl: record.url, response: new ArrayBuffer(0), responseHeaders: 'content-type: text/html' });
                return;
            }
            let payload = 'fixture-generic-media';
            let contentType = 'application/octet-stream';
            if (/photo-large\.jpg/.test(record.url)) {
                payload = 'fixture-photo-large';
                contentType = 'image/jpeg';
            } else if (/video-large\.mp4/.test(record.url)) {
                payload = 'fixture-video-large';
                contentType = 'video/mp4';
            } else if (/animation-large\.gif/.test(record.url)) {
                payload = 'fixture-animation-large';
                contentType = 'image/gif';
            }
            const response = new TextEncoder().encode(payload).buffer;
            if (typeof options.onprogress === 'function') {
                options.onprogress({ lengthComputable: true, loaded: response.byteLength, total: response.byteLength });
            }
            finish();
            options.onload({ status: 200, finalUrl: record.url, response, responseHeaders: 'content-type: ' + contentType });
        }, 8);
    }
    return {
        abort: function () {
            if (finished) return;
            globalThis.__IGCDL_TEST_ABORTS__ += 1;
            finish();
            if (typeof options.onabort === 'function') options.onabort();
        },
    };
};
globalThis.GM_download = function (options) {
    const record = {
        name: options.name,
        saveAs: options.saveAs,
        conflictAction: options.conflictAction,
        size: options.url instanceof Blob ? options.url.size : -1,
        type: options.url instanceof Blob ? options.url.type : '',
    };
    globalThis.__IGCDL_TEST_DOWNLOADS__.push(record);
    globalThis.__IGCDL_TEST_ARCHIVE_BLOB__ = options.url;
    let finished = false;
    const mode = globalThis.__IGCDL_TEST_DOWNLOAD_MODE__;
    if (mode !== 'save-hang') {
        setTimeout(function () {
            if (finished) return;
            finished = true;
            if (mode === 'capability') {
                options.onerror({ error: 'not_permitted', details: 'secret=must-not-log' });
            } else {
                options.onload({});
            }
        }, 8);
    }
    return {
        abort: function () {
            if (finished) return;
            finished = true;
            globalThis.__IGCDL_TEST_ABORTS__ += 1;
        },
    };
};
`;
}

function metadataChecks() {
    assert.match(source, /@name\s+Instagram Carousel Downloader/);
    assert.match(source, /@version\s+1\.2\.1/);
    assert.match(source, /const VERSION = '1\.2\.1'/);
    assert.match(source, /@license\s+MIT/);
    assert.match(source, /@homepageURL\s+https:\/\/github\.com\/saintordevil\/instagram-carousel-downloader/);
    assert.match(source, /@supportURL\s+https:\/\/github\.com\/saintordevil\/instagram-carousel-downloader\/issues/);
    assert.match(source, /@updateURL\s+https:\/\/raw\.githubusercontent\.com\/saintordevil\/instagram-carousel-downloader\/master\/instagram-carousel-downloader\.user\.js/);
    assert.match(source, /@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/saintordevil\/instagram-carousel-downloader\/master\/instagram-carousel-downloader\.user\.js/);
    assert.match(source, /@match\s+https:\/\/www\.instagram\.com\/\*/);
    assert.match(source, /@grant\s+GM_xmlhttpRequest/);
    assert.match(source, /@grant\s+GM_download/);
    assert.match(source, /@connect\s+cdninstagram\.com/);
    assert.match(source, /@connect\s+fbcdn\.net/);
    assert.match(source, /@run-at\s+document-start/);
    assert.match(source, /@noframes/);
    assert.doesNotMatch(source, /@connect\s+\*/);
    assert.doesNotMatch(source, /@require\b/);
    assert.doesNotMatch(source, /\bunsafeWindow\b/);
    assert.doesNotMatch(source, /\beval\s*\(/);
    assert.doesNotMatch(source, /new\s+Function\s*\(/);
}

async function createFixtureContext(browser, { mode = 'success', initialHtml, postHtml }) {
    const context = await browser.newContext({
        viewport: { width: 1280, height: 800 },
        acceptDownloads: true,
        colorScheme: 'dark',
    });
    await context.addInitScript({ content: `${mockBootstrap(mode)}\n${source}` });
    const page = await context.newPage();
    const logs = [];
    const pageErrors = [];
    page.on('console', (message) => logs.push(message.text()));
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await page.route('https://www.instagram.com/**', async (route) => {
        const url = new URL(route.request().url());
        const isPostRequest = /\/(p|reels?|tv)\/[^/]+\/?$/.test(url.pathname);
        await route.fulfill({
            status: 200,
            contentType: 'text/html; charset=utf-8',
            body: isPostRequest ? postHtml : initialHtml,
        });
    });
    return { context, page, logs, pageErrors };
}

async function waitForButtonCount(page, expected) {
    await page.waitForFunction((count) => document.querySelectorAll('.igcdl-download-button').length === count, expected);
}

async function waitForButtonState(page, state) {
    await page.waitForFunction((value) => document.querySelector('.igcdl-download-button')?.dataset.state === value, state);
}

async function runCase(results, name, operation) {
    const started = Date.now();
    try {
        await operation();
        results.push({ name, status: 'passed', durationMs: Date.now() - started });
    } catch (error) {
        results.push({ name, status: 'failed', durationMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
        throw error;
    }
}

async function closeContext(context) {
    if (context) await context.close();
}

async function main() {
    const results = [];
    metadataChecks();
    results.push({ name: 'metadata-and-static-contract', status: 'passed', durationMs: 0 });

    const server = await chromium.launchServer({
        channel: 'chrome',
        headless: true,
        args: ['--mute-audio', '--disable-background-networking'],
    });
    const browserProcess = server.process();
    const profileArgument = browserProcess.spawnargs.find((argument) => argument.startsWith('--user-data-dir=')) || null;
    const profilePath = profileArgument ? profileArgument.slice('--user-data-dir='.length) : null;
    fs.writeFileSync(ledgerPath, `${JSON.stringify({
        owner: 'instagram-carousel-downloader fixture tests',
        browser: `Google Chrome through Playwright ${playwrightVersion}`,
        executable: browserProcess.spawnfile,
        rootPid: browserProcess.pid,
        commandLine: browserProcess.spawnargs,
        userDataDir: profilePath,
        remoteDebuggingPort: 'Playwright-managed pipe',
        visible: false,
        target: 'Synthetic Instagram-compatible fixtures only',
        startedAt: new Date().toISOString(),
        cleanupOwner: 'tests/run-tests.mjs',
    }, null, 2)}\n`);

    const browser = await chromium.connect(server.wsEndpoint());
    try {
        await runCase(results, 'real-reel-schema-and-both-url-forms', async () => {
            const post = JSON.parse(fs.readFileSync(path.join(here, 'reel-capture.json'), 'utf8'));
            const html = fixtureHtml({ post, directRoute: true }).replace(
                `<img alt="Fixture carousel" src="${coverDataUri}">`,
                '<div style="position:relative;width:360px;height:640px"><div style="position:relative;z-index:0"><div style="position:relative;z-index:0"><video style="display:block;width:360px;height:640px"></video></div></div><div data-playback-overlay style="position:absolute;inset:0;z-index:1"></div></div>',
            );
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto(`https://www.instagram.com/reels/${post.code}/`);
                await waitForButtonCount(fixture.page, 1);
                const references = await fixture.page.evaluate((code) => {
                    const parse = globalThis.__IGCDL_TEST_API__.parsePostReference;
                    return {
                        plural: parse(`/reels/${code}/`),
                        profile: parse(`/fixture_user/reel/${code}/`),
                        grid: parse('/fixture_user/reels/'),
                        audio: parse('/reels/audio/123456/'),
                        audioRoot: parse('/reels/audio/'),
                    };
                }, post.code);
                assert.equal(references.plural.code, post.code);
                assert.equal(references.plural.kind, 'reel');
                assert.equal(references.plural.permalink, `https://www.instagram.com/reel/${post.code}/`);
                assert.equal(references.profile.username, 'fixture_user');
                assert.equal(references.grid, null);
                assert.equal(references.audio, null);
                assert.equal(references.audioRoot, null);
                assert.equal(await fixture.page.locator('.igcdl-download-button').evaluate(b => {
                    const r = b.getBoundingClientRect();
                    return b.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
                }), true, 'reel button must receive clicks above playback overlays');
                await fixture.page.locator('.igcdl-download-button').click();
                await waitForButtonState(fixture.page, 'complete');
                const bytes = await fixture.page.evaluate(async () => Array.from(new Uint8Array(await globalThis.__IGCDL_TEST_ARCHIVE_BLOB__.arrayBuffer())));
                const entries = parseStoredZip(bytes);
                assert.equal(entries.length, 1);
                assert.match(entries[0].name, /Dec_xKUP044.*video\.mp4$/);
                assert.equal(entries[0].data.toString(), 'fixture-video-large');
                assert.deepEqual(fixture.pageErrors, []);
            } finally { await closeContext(fixture.context); }
        });

        await runCase(results, 'background-reel-grid-downloads-via-permalink', async () => {
            const post = JSON.parse(fs.readFileSync(path.join(here, 'reel-capture.json'), 'utf8'));
            const html = fixtureHtml({ post, includeHydration: false })
                .replace(`/fixture_user/p/${post.code}/`, `/fixture_user/reel/${post.code}/`)
                .replace(`<img alt="Fixture carousel" src="${coverDataUri}">`,
                    `<div style="background-image:url('${coverDataUri}');display:block;width:100%;height:100%"></div>`);
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: fixtureHtml({ post, directRoute: true }) });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/reels/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.locator('.igcdl-download-button').click();
                await waitForButtonState(fixture.page, 'complete');
                assert.equal(await fixture.page.evaluate(() => globalThis.__IGCDL_TEST_DOWNLOADS__.length), 1);
                assert.ok(fixture.logs.some(line => line.includes('post-fetch-complete')));
                assert.deepEqual(fixture.pageErrors, []);
            } finally { await closeContext(fixture.context); }
        });

        await runCase(results, 'reel-scroll-rebinds-one-button-to-visible-video', async () => {
            const post = JSON.parse(fs.readFileSync(path.join(here, 'reel-capture.json'), 'utf8'));
            const html = `<main><div><video style="width:360px;height:640px"></video></div><div style="margin-top:400px"><video style="width:800px;height:1000px"></video></div></main>`;
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto(`https://www.instagram.com/reels/${post.code}/`);
                await waitForButtonCount(fixture.page, 1);
                assert.equal(await fixture.page.locator('.igcdl-download-button').evaluate(b => b.parentElement.querySelector('video') === document.querySelector('video')), true);
                await fixture.page.evaluate(() => {
                    history.pushState({}, '', '/reels/SECONDPOST_67890/');
                    document.querySelectorAll('video')[1].scrollIntoView();
                });
                await fixture.page.waitForFunction(() => document.querySelector('.igcdl-download-button')?.dataset.igcdlCode === 'SECONDPOST_67890');
                await waitForButtonCount(fixture.page, 1);
                assert.equal(await fixture.page.locator('.igcdl-download-button').evaluate(b => b.parentElement.querySelector('video') === document.querySelectorAll('video')[1]), true);
                assert.deepEqual(fixture.pageErrors, []);
            } finally { await closeContext(fixture.context); }
        });

        await runCase(results, 'mixed-carousel-builds-one-valid-clearly-named-zip', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);

                const button = fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' });
                assert.equal(await button.count(), 1);
                assert.equal(await button.textContent(), 'Download');
                const placement = await button.evaluate((element) => {
                    const style = getComputedStyle(element);
                    const box = element.getBoundingClientRect();
                    return {
                        top: style.top,
                        left: style.left,
                        position: style.position,
                        visible: style.opacity,
                        minHeight: style.minHeight,
                        fontSize: style.fontSize,
                        width: box.width,
                        height: box.height,
                    };
                });
                assert.deepEqual({
                    top: placement.top,
                    left: placement.left,
                    position: placement.position,
                    visible: placement.visible,
                    minHeight: placement.minHeight,
                    fontSize: placement.fontSize,
                }, {
                    top: '6px',
                    left: '6px',
                    position: 'absolute',
                    visible: '0.96',
                    minHeight: '24px',
                    fontSize: '10px',
                });
                assert.ok(placement.width <= 90, `Expected compact button width, received ${placement.width}px`);
                assert.ok(placement.height <= 24, `Expected compact button height, received ${placement.height}px`);

                await fixture.page.screenshot({ path: path.join(artifactsDir, 'desktop-button.png'), fullPage: true });
                await button.click();
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_DOWNLOADS__.length === 1);
                await fixture.page.waitForFunction(() => document.querySelector('.igcdl-download-label')?.textContent === 'Done 3');

                const evidence = await fixture.page.evaluate(async () => ({
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__,
                    requests: globalThis.__IGCDL_TEST_REQUESTS__,
                    events: globalThis.__IGCDL_TEST_REQUEST_EVENTS__,
                    maxActive: globalThis.__IGCDL_TEST_MAX_ACTIVE__,
                    archiveBytes: Array.from(new Uint8Array(await globalThis.__IGCDL_TEST_ARCHIVE_BLOB__.arrayBuffer())),
                }));
                assert.equal(evidence.requests.length, 3);
                assert.match(evidence.requests[0].url, /photo-large\.jpg/);
                assert.match(evidence.requests[1].url, /video-large\.mp4/);
                assert.match(evidence.requests[2].url, /animation-large\.gif/);
                assert.equal(evidence.downloads.length, 1);
                assert.equal(evidence.downloads[0].name, 'instagram_fixture_user_TESTCAROUSEL_12345_03-items.zip');
                assert.equal(evidence.downloads[0].saveAs, false);
                assert.equal(evidence.downloads[0].conflictAction, 'uniquify');
                assert.equal(evidence.downloads[0].type, 'application/zip');
                assert.ok(evidence.downloads[0].size > 0);
                assert.ok(evidence.maxActive <= 2);

                const entries = parseStoredZip(evidence.archiveBytes);
                assert.deepEqual(entries.map((entry) => entry.name), [
                    'instagram_fixture_user_TESTCAROUSEL_12345_01-of-03_image.jpg',
                    'instagram_fixture_user_TESTCAROUSEL_12345_02-of-03_video.mp4',
                    'instagram_fixture_user_TESTCAROUSEL_12345_03-of-03_gif.gif',
                ]);
                assert.deepEqual(entries.map((entry) => entry.data.toString('utf8')), [
                    'fixture-photo-large',
                    'fixture-video-large',
                    'fixture-animation-large',
                ]);
                assert.equal(fixture.logs.some((entry) => entry.includes('secret=')), false);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'zip-writer-preserves-utf8-local-and-central-filenames', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                const bytes = await fixture.page.evaluate(async () => {
                    const controller = new AbortController();
                    const blob = await globalThis.__IGCDL_TEST_API__.createStoredZip([{
                        filename: 'café_🙂.txt',
                        bytes: new TextEncoder().encode('unicode-entry'),
                    }], controller.signal, () => {});
                    return Array.from(new Uint8Array(await blob.arrayBuffer()));
                });
                const entries = parseStoredZip(bytes);
                assert.equal(entries.length, 1);
                assert.equal(entries[0].name, 'café_🙂.txt');
                assert.equal(entries[0].data.toString('utf8'), 'unicode-entry');
                assert.equal(
                    await fixture.page.evaluate(() => globalThis.__IGCDL_TEST_API__.filenameForArchive('fixture_user', 'TESTCAROUSEL_12345', 1)),
                    'instagram_fixture_user_TESTCAROUSEL_12345_01-item.zip',
                );
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'spa-replacement-reinjects-without-duplicates', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.evaluate(({ secondCode, image }) => {
                    const tile = document.createElement('div');
                    tile.className = 'tile';
                    const link = document.createElement('a');
                    link.href = `/fixture_user/p/${secondCode}/`;
                    const img = document.createElement('img');
                    img.src = image;
                    img.alt = 'Second fixture carousel';
                    link.appendChild(img);
                    tile.appendChild(link);
                    document.querySelector('.grid').appendChild(tile);
                }, { secondCode: SECOND_CODE, image: coverDataUri });
                await waitForButtonCount(fixture.page, 2);
                await fixture.page.evaluate(() => document.querySelector('.igcdl-download-button').remove());
                await waitForButtonCount(fixture.page, 2);
                assert.equal(await fixture.page.locator('.igcdl-download-button').count(), 2);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'permalink-fetch-fallback-resolves-complete-carousel', async () => {
            const post = makeMixedPost();
            const initial = fixtureHtml({ post, includeHydration: false });
            const fetched = fixtureHtml({ post, includeHydration: true, directRoute: true });
            const fixture = await createFixtureContext(browser, { initialHtml: initial, postHtml: fetched });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_DOWNLOADS__.length === 1);
                await fixture.page.waitForFunction(() => document.querySelector('.igcdl-download-button')?.dataset.state === 'complete');
                const logs = fixture.logs.join('\n');
                assert.match(logs, /post-fetch-start/);
                assert.match(logs, /post-fetch-complete/);
                assert.match(logs, /media-resolved/);
                assert.equal(logs.includes('secret='), false);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'canonical-permalink-without-owner-fails-before-zip', async () => {
            const post = makeMixedPost();
            delete post.user;
            const html = fixtureHtml({ post, includeHydration: true, directRoute: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto(`https://www.instagram.com/p/${CODE}/`);
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await waitForButtonState(fixture.page, 'failed');
                assert.deepEqual(await fixture.page.evaluate(() => ({
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                })), { requests: 0, downloads: 0 });
                assert.match((await fixture.page.locator('#igcdl-toast').textContent()) || '', /account name/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'incomplete-carousel-fails-closed-before-download', async () => {
            const post = makeMixedPost({ declaredCount: 4 });
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await waitForButtonState(fixture.page, 'failed');
                const calls = await fixture.page.evaluate(() => ({
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                }));
                assert.deepEqual(calls, { requests: 0, downloads: 0 });
                const toast = fixture.page.locator('#igcdl-toast');
                assert.match((await toast.textContent()) || '', /incomplete carousel/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'duplicate-child-ids-fail-closed', async () => {
            const post = makeMixedPost({ duplicateIds: true });
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await waitForButtonState(fixture.page, 'failed');
                assert.deepEqual(await fixture.page.evaluate(() => ({
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                })), { requests: 0, downloads: 0 });
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'progressive-memory-budget-aborts-before-buffering-oversized-media', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { mode: 'oversized-progress', initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await waitForButtonState(fixture.page, 'failed');
                const evidence = await fixture.page.evaluate(() => ({
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                    aborts: globalThis.__IGCDL_TEST_ABORTS__,
                }));
                assert.equal(evidence.requests, 2);
                assert.equal(evidence.downloads, 0);
                assert.equal(evidence.aborts, 2);
                assert.match((await fixture.page.locator('#igcdl-toast').textContent()) || '', /too large/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'media-fetch-failure-produces-no-partial-zip', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { mode: 'fetch-failure', initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                await fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' }).click();
                await waitForButtonState(fixture.page, 'failed');
                const evidence = await fixture.page.evaluate(() => ({
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                    archiveCreated: Boolean(globalThis.__IGCDL_TEST_ARCHIVE_BLOB__),
                }));
                assert.ok(evidence.requests >= 2);
                assert.equal(evidence.downloads, 0);
                assert.equal(evidence.archiveCreated, false);
                assert.match((await fixture.page.locator('#igcdl-toast').textContent()) || '', /carousel item 2/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'second-click-cancels-during-zip-packing', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { mode: 'pack-slow', initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                const button = fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' });
                await button.click();
                await fixture.page.waitForFunction(() => /^Pack [1-3]\/3$/.test(document.querySelector('.igcdl-download-label')?.textContent || ''));
                await button.click();
                await waitForButtonState(fixture.page, 'cancelled');
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_API__.activeRunCount() === 0);
                assert.equal(await fixture.page.evaluate(() => globalThis.__IGCDL_TEST_DOWNLOADS__.length), 0);
                assert.match((await fixture.page.locator('#igcdl-toast').textContent()) || '', /cancelled/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'second-click-cancels-pending-final-zip-save', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { mode: 'save-hang', initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                const button = fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' });
                await button.click();
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_DOWNLOADS__.length === 1 && globalThis.__IGCDL_TEST_API__.activeRunCount() === 1);
                await button.click();
                await waitForButtonState(fixture.page, 'cancelled');
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_API__.activeRunCount() === 0);
                const evidence = await fixture.page.evaluate(() => ({
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                    aborts: globalThis.__IGCDL_TEST_ABORTS__,
                    toast: document.querySelector('#igcdl-toast')?.textContent || '',
                }));
                assert.equal(evidence.downloads, 1);
                assert.equal(evidence.aborts, 1);
                assert.match(evidence.toast, /cancelled/i);
                assert.doesNotMatch(evidence.toast, /downloaded/i);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'second-click-cancels-active-media-fetches', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true });
            const fixture = await createFixtureContext(browser, { mode: 'hang', initialHtml: html, postHtml: html });
            try {
                await fixture.page.goto('https://www.instagram.com/fixture_user/');
                await waitForButtonCount(fixture.page, 1);
                const button = fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' });
                await button.click();
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_REQUESTS__.length === 2 && globalThis.__IGCDL_TEST_API__.activeRunCount() === 1);
                await button.click();
                await waitForButtonState(fixture.page, 'cancelled');
                await fixture.page.waitForFunction(() => globalThis.__IGCDL_TEST_API__.activeRunCount() === 0);
                const cancellation = await fixture.page.evaluate(() => ({
                    aborts: globalThis.__IGCDL_TEST_ABORTS__,
                    requests: globalThis.__IGCDL_TEST_REQUESTS__.length,
                    downloads: globalThis.__IGCDL_TEST_DOWNLOADS__.length,
                }));
                assert.equal(cancellation.aborts, 2);
                assert.equal(cancellation.requests, 2);
                assert.equal(cancellation.downloads, 0);
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });

        await runCase(results, 'direct-route-and-mobile-button-render', async () => {
            const post = makeMixedPost();
            const html = fixtureHtml({ post, includeHydration: true, directRoute: true });
            const fixture = await createFixtureContext(browser, { initialHtml: html, postHtml: html });
            try {
                await fixture.page.setViewportSize({ width: 390, height: 844 });
                await fixture.page.goto(`https://www.instagram.com/p/${CODE}/`);
                await waitForButtonCount(fixture.page, 1);
                const button = fixture.page.getByRole('button', { name: 'Download all media from this Instagram post as one ZIP' });
                assert.equal(await button.isVisible(), true);
                const box = await button.boundingBox();
                assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 390);
                assert.ok(box && box.width <= 84 && box.height <= 22);
                await fixture.page.screenshot({ path: path.join(artifactsDir, 'mobile-button.png'), fullPage: true });
                assert.deepEqual(fixture.pageErrors, []);
            } finally {
                await closeContext(fixture.context);
            }
        });
    } finally {
        await browser.close().catch(() => {});
        await server.close().catch(() => {});
        const ownedRoot = path.resolve(ownedTempDir);
        assert.ok(ownedRoot.startsWith(path.resolve(projectRoot) + path.sep));
        fs.rmSync(ownedRoot, { recursive: true, force: true });
    }

    fs.writeFileSync(resultsPath, `${JSON.stringify({
        script: scriptPath,
        completedAt: new Date().toISOString(),
        passed: results.filter((result) => result.status === 'passed').length,
        failed: results.filter((result) => result.status === 'failed').length,
        results,
    }, null, 2)}\n`);
    process.stdout.write(`${results.length} tests passed.\n`);
}

main().catch((error) => {
    fs.writeFileSync(resultsPath, `${JSON.stringify({
        script: scriptPath,
        completedAt: new Date().toISOString(),
        fatalError: error instanceof Error ? error.stack : String(error),
    }, null, 2)}\n`);
    process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
    process.exitCode = 1;
});
