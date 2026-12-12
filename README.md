# Instagram Video Downloader

Download videos, Reels, photos, and GIFs from Instagram posts as individual files right from your browser. Instagram Video Downloader is a Tampermonkey userscript by **[Saint](https://github.com/saintordevil)** that runs locally with no external server, converter, or tracking.

**[Install userscript](https://raw.githubusercontent.com/saintordevil/instagram-video-downloader/master/instagram-video-downloader.user.js)** · **[Start here](#start-here)** · **[Previews](#previews)**

## Start here

### Manual install

1. Install **[Tampermonkey](https://www.tampermonkey.net/)** (5.4.6226 or newer for Blob downloads) in a desktop browser, and enable userscripts in your browser's extension settings if prompted.
2. Open the **[raw userscript](https://raw.githubusercontent.com/saintordevil/instagram-video-downloader/master/instagram-video-downloader.user.js)** and click **Install** in Tampermonkey. Updates use the same URL automatically.
3. Visit Instagram and click the **Download** button at the top-left of any post, Reel, or profile tile. Click it again while active to cancel.

### Install with an AI agent

Paste this prompt into your AI agent:

> Help me install the Instagram Video Downloader Tampermonkey userscript from `https://github.com/saintordevil/instagram-video-downloader`. Walk me through checking that Tampermonkey 5.4.6226 or newer is enabled in my browser, opening `https://raw.githubusercontent.com/saintordevil/instagram-video-downloader/master/instagram-video-downloader.user.js` to confirm installation, and verifying that the Download button appears on an Instagram post.

## Previews

Shown on public NASA [`@nasawebb`](https://www.instagram.com/nasawebb/) posts (NASA is not affiliated with this project).

<table align="center" width="100%">
<tr><th width="50%">Profile grid controls</th><th width="50%">Opened post control</th></tr>
<tr>
<td width="50%" align="center" valign="top"><a href="assets/nasawebb-profile-buttons.png"><img src="assets/nasawebb-profile-buttons.png" width="100%" alt="Compact Download controls on public NASA Webb profile posts"></a></td>
<td width="50%" align="center" valign="top"><a href="assets/nasawebb-post-button.png"><img src="assets/nasawebb-post-button.png" width="100%" alt="Compact Download control on an opened public NASA Webb post"></a></td>
</tr>
<tr>
<td width="50%" valign="top">Adds a compact Download button to profile grid and Reels tiles so you can save videos, photos, and multi-item carousels directly in order.</td>
<td width="50%" valign="top">Works on opened posts, Reels, and permalinks with live fetch/save progress, partial-failure status, and click-again cancellation.</td>
</tr>
</table>

<details>
<summary><strong>Supported pages, filenames, permissions, and limits</strong></summary>

**Supported pages & behavior**

- Works on profile grids, profile Reels tabs, opened posts, `/p/`, `/reel/`, `/reels/`, and legacy `/tv/` permalinks.
- Saves each video, image, or GIF individually in order (no ZIP bundling) using the highest-resolution candidate Instagram exposes.

**Filenames**

- Single item: `instagram_<username>_<post-code>_<type>.<ext>`
- Multi-item post: `instagram_<username>_<post-code>_<NN>-of-<TT>_<type>.<ext>`

**Permissions**

| Permission | Purpose |
|---|---|
| `GM_xmlhttpRequest` | Fetches media bytes from Instagram CDN hosts |
| `GM_download` | Saves each video, image, or GIF through Tampermonkey |
| `@connect cdninstagram.com` | Allows media requests to Instagram CDN subdomains |
| `@connect fbcdn.net` | Allows media requests to Meta CDN subdomains |

**Limits & notes**

- No `unsafeWindow`, wildcard hosts, `@require`, or remote code. Media requests are restricted to HTTPS `cdninstagram.com` and `fbcdn.net`.
- Caps posts at 50 items, 15s metadata timeout, 90s per-file media timeout, and 512 MiB per file.
- Fails closed on incomplete multi-item posts, duplicate child IDs, or untrusted redirect hosts.
- Private, removed, or expired posts remain subject to your active Instagram session.
- Only download media you are authorized to save and respect creators' rights and platform rules.

</details>

## Author and license

Created by **[Saint](https://github.com/saintordevil)** and licensed under the [MIT License](LICENSE).
