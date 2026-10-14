# Instagram Carousel Downloader

A Tampermonkey userscript that adds a compact `Download` button to Instagram posts and saves every available image, video, and GIF as one clearly named ZIP.

Everything is fetched and packaged inside the browser. There is no converter server, Node service, analytics, telemetry, or remote code dependency.

## Highlights

- One click downloads the entire post as one ZIP
- Supports single posts, multi-item carousels, and Reels
- Preserves image, video, and actual GIF media in carousel order
- Selects the largest valid media candidate Instagram exposes
- Compact top-left `Download` control on profile tiles and opened posts
- Live progress, clear failure states, and click-again cancellation
- Dependency-free ZIP creation in the browser
- Clear filenames containing the Instagram account name and post code
- Automatic GitHub update and download URLs in the userscript metadata

## Version 1.2.1

- Recognizes both `/reel/<code>/` and `/reels/<code>/` links.
- Adds the Download button to profile Reels tiles that use background thumbnails.
- Places the reel button above playback controls so it receives clicks.
- Keeps one route button attached to the visible reel as the feed scrolls.
- Preserves the compact control, carousel ZIP workflow, and existing permissions.

## Requirements

- A current desktop version of Google Chrome
- [Tampermonkey](https://www.tampermonkey.net/) 5.4.6226 or newer for Blob downloads
- Access to the Instagram post in the current browser session

## Permissions

| Permission | Why it is used |
|---|---|
| `GM_xmlhttpRequest` | Fetches the media bytes from Instagram CDN hosts |
| `GM_download` | Saves the completed ZIP through Tampermonkey |
| `@connect cdninstagram.com` | Allows media requests to Instagram CDN subdomains |
| `@connect fbcdn.net` | Allows media requests to Meta CDN subdomains |

The script does not request `unsafeWindow`, wildcard network access, or remote JavaScript.

## Install

Open the [raw userscript](https://raw.githubusercontent.com/saintordevil/instagram-carousel-downloader/master/instagram-carousel-downloader.user.js), then confirm **Install** in Tampermonkey.

Future updates use the same raw GitHub URL.

## Usage

1. Open an Instagram profile, post, Reel, or legacy TV permalink.
2. Select the compact **Download** control at the top-left of the post media.
3. Wait while the button reports discovery, download, packing, and save progress.
4. Select the active control again if you want to cancel.

The archive uses this pattern:

```text
instagram_<username>_<post-code>_<TT>-items.zip
```

Each entry preserves its carousel position:

```text
instagram_<username>_<post-code>_<NN>-of-<TT>_<type>.<extension>
```

Tampermonkey chooses a unique filename when the same archive already exists.

## Screenshots

These examples use public carousel content from NASA's official [`@nasawebb`](https://www.instagram.com/nasawebb/) account. The screenshots exclude the logged-in viewer sidebar, messages, notifications, comments, and other private browser UI. NASA is not affiliated with or endorsing this project.

| Profile carousel controls | Opened carousel control |
|---|---|
| ![Compact Download controls on public NASA Webb carousel posts](assets/nasawebb-profile-buttons.png) | ![Compact Download control on an opened public NASA Webb carousel](assets/nasawebb-post-button.png) |

## How it works

1. The script observes Instagram's changing page DOM and identifies `/p/`, `/reel/`, `/reels/`, and legacy `/tv/` permalinks. Profile Reels grids with CSS background thumbnails are supported.
2. It matches the permalink code to Instagram's embedded hydration data. If necessary, it fetches the same-origin permalink HTML once and parses the same payload there.
3. It validates the declared carousel count, stable child IDs, HTTPS media URLs, and supported Instagram CDN hosts.
4. It selects the largest valid image or video candidate for every child while preserving carousel order.
5. At most two `GM_xmlhttpRequest` workers fetch media with timeouts, progress reporting, and abort handles.
6. A dependency-free ZIP32 writer creates store-only entries with CRC-32 checksums and UTF-8 filenames.
7. `GM_download` saves one final ZIP. If any required item fails, no partial archive is emitted.

## Safety limits

| Limit | Value |
|---|---:|
| Media items per post | 50 |
| Concurrent media requests | 2 |
| Shared completed and in-flight media budget | 512 MiB |
| Metadata request timeout | 15 seconds |
| Media request timeout | 90 seconds |
| ZIP format | ZIP32, store-only |

The script fails visibly when a post exceeds a limit or Instagram returns incomplete data. It does not silently substitute a cover image for missing carousel children.

## Privacy

- No custom server, converter, analytics, or telemetry
- No remote library loaded with `@require`
- No cookies, request headers, captions, comments, signed media URLs, or raw response bodies written to logs
- Media requests are restricted to HTTPS subdomains of `cdninstagram.com` and `fbcdn.net`
- ZIP creation happens locally in the active browser tab
- GitHub is contacted only when you install the script or Tampermonkey checks the configured update URL
- All console messages use the `[IGCarouselDL]` prefix

Internet access is still required to load Instagram and fetch the post media. No separate Node server or companion app is required.

## Compatibility notes

- Instagram uses private hydration structures and generated page markup that can change without notice.
- The largest candidate Instagram exposes is downloaded, which may not be the uploader's original file.
- Animated content is usually exposed as MP4. A file is treated as GIF only when Instagram supplies an actual GIF URL.
- Signed CDN URLs can expire. Starting the download again refreshes the post metadata.
- Private, removed, expired, or access-restricted posts remain subject to the current Instagram session.
- Browser download settings can still prompt for a location or alter the final filename.

Only download media you are authorized to save. Respect creators' rights, Instagram's rules, and applicable law.

## Development and verification

Install the test dependency and run the deterministic browser harness:

```text
npm install
npm test
```

The 17-case suite checks metadata, compact desktop and mobile controls, highest-resolution media selection, ordered mixed-media ZIP output, UTF-8 ZIP headers, SPA reinjection, same-origin permalink fallback, required account naming, incomplete carousels, duplicate IDs, media request failure, the shared memory limit, and cancellation during fetch, packing, and final save. Reel regressions cover both URL forms, a sanitized real media schema, CSS background tiles, overlapping playback controls, and button rebinding after scrolling.

## File overview

| File | Purpose |
|---|---|
| `instagram-carousel-downloader.user.js` | Installable Tampermonkey userscript |
| `assets/nasawebb-profile-buttons.png` | Public profile-grid example |
| `assets/nasawebb-post-button.png` | Public opened-post example |
| `tests/instagram-carousel-downloader.test.mjs` | Deterministic browser and ZIP test suite |
| `package.json` | Test command and Playwright development dependency |

## Project details

- Userscript: `Instagram Carousel Downloader`
- Version: `1.2.1`
- Author: [saintordevil](https://github.com/saintordevil)
- License: MIT

## License

Licensed under the [MIT License](LICENSE).
