# Instagram Video Downloader

A lightweight Tampermonkey userscript that adds a compact `Download` button to Instagram Reels, videos, posts, and multi-item carousels, saving each video, image, and GIF directly as an individual file.

Everything runs locally in the browser with no external server, converter, `@require`, or telemetry.

## Install

Requires [Tampermonkey](https://www.tampermonkey.net/) (5.4.6226 or newer for Blob downloads) in a desktop browser.

Open the [raw userscript](https://raw.githubusercontent.com/saintordevil/instagram-video-downloader/master/instagram-video-downloader.user.js) and confirm **Install** in Tampermonkey. Updates use the same URL automatically.

## Highlights

<table align="center" width="100%">
<tr><th width="50%">Direct file downloads</th><th width="50%">Reels, videos &amp; multi-item posts</th></tr>
<tr><td width="50%" valign="top">Saves each video, photo, or actual GIF directly in order instead of bundling a ZIP. Picks the largest valid media candidate Instagram exposes.</td><td width="50%" valign="top">Works on profile grids, profile Reels tabs, opened posts, <code>/p/</code>, <code>/reel/</code>, <code>/reels/</code>, and legacy <code>/tv/</code> permalinks.</td></tr>
</table>

<table align="center" width="100%">
<tr><th width="50%">Compact overlay control</th><th width="50%">Bounded &amp; private</th></tr>
<tr><td width="50%" valign="top">Sits cleanly at the top-left of post media and above Reel playback controls with live fetch/save progress, partial-failure status, and click-again cancellation.</td><td width="50%" valign="top">No <code>unsafeWindow</code>, wildcard hosts, or remote code. Media requests are restricted to HTTPS <code>cdninstagram.com</code> and <code>fbcdn.net</code> with a 512 MiB per-file limit.</td></tr>
</table>

## Previews

Examples shown on public NASA [`@nasawebb`](https://www.instagram.com/nasawebb/) posts (NASA is not affiliated with this project).

<table align="center" width="100%">
<tr><th width="50%">Profile grid controls</th><th width="50%">Opened post control</th></tr>
<tr>
<td width="50%" align="center" valign="top"><a href="assets/nasawebb-profile-buttons.png"><img src="assets/nasawebb-profile-buttons.png" width="100%" alt="Compact Download controls on public NASA Webb posts"></a></td>
<td width="50%" align="center" valign="top"><a href="assets/nasawebb-post-button.png"><img src="assets/nasawebb-post-button.png" width="100%" alt="Compact Download control on an opened public NASA Webb post"></a></td>
</tr>
</table>

<details>
<summary><strong>Filenames, permissions &amp; notes</strong></summary>

**Filenames**

- Single video, Reel, or photo: `instagram_<username>_<post-code>_<type>.<ext>`
- Multi-item post: `instagram_<username>_<post-code>_<NN>-of-<TT>_<type>.<ext>`

**Permissions**

| Permission | Purpose |
|---|---|
| `GM_xmlhttpRequest` | Fetches media bytes from Instagram CDN hosts |
| `GM_download` | Saves each video, image, or GIF through Tampermonkey |
| `@connect cdninstagram.com` | Allows media requests to Instagram CDN subdomains |
| `@connect fbcdn.net` | Allows media requests to Meta CDN subdomains |

**Notes**

- Caps posts at 50 items, 15s metadata timeout, 90s per-file media timeout, and 512 MiB per file.
- Fails closed on incomplete multi-item posts, duplicate child IDs, or untrusted redirect hosts.
- Private, removed, or expired posts remain subject to your active Instagram session.
- Only download media you are authorized to save and respect creators' rights and platform rules.

</details>

## License

Created by [saintordevil](https://github.com/saintordevil) and licensed under the [MIT License](LICENSE).
