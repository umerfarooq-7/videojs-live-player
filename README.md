# Live Stream Player

A polished, reliable live-stream player built on [Video.js 8](https://videojs.com/) with HLS support.

## Files

| File | What it is |
| --- | --- |
| `index.html` | The page. Contains the **settings block** (stream URL, colour). |
| `js/live-player.js` | Player logic: reconnect, status messages, unmute, quality menu, live edge, mobile gestures. |
| `css/live-player.css` | Player skin (colours, sizes, layout). |

No build step and no extra plugins. Upload the three files (keeping the folders) to any web host and open `index.html`.

> The page must be served over `http(s)://`. Opening the file directly from disk (`file://`) will not play the stream.

## Change the stream URL

Open `index.html` and edit the `src` line near the bottom:

```js
window.livePlayer = LivePlayer.init('live-player', {
  src: 'https://your-server.com/path/index.m3u8',   // <-- your HLS stream
  accentColor: '#3b82f6',
  poster: ''
});
```

That is the only change needed for a new stream.

### Try a stream without editing anything

The demo page has a box under the player: paste any `.m3u8` URL and press **Load**. The URL is kept in the page address (`#src=...`), so the link can be reopened or shared. **Reset** goes back to the built-in test video. The box is marked "demo only" in `index.html` and can be deleted for the final page.

The stream must be `https://` and its server must allow other sites to load it (CORS), see the checklist below.

## What the player does

- **Autoplay with sound when the browser allows it**, otherwise starts muted and shows a "Tap to unmute" button. The button disappears for good once the viewer has sound.
- **Auto-reconnect.** If the stream has not started, drops, or freezes, the player retries by itself (after 2s, 4s, 8s, then every 15s) for as long as the page is open. Viewers never need to refresh.
- **Clear status messages:** "Stream is offline", "Connection lost", "No internet connection", "The stream has ended", each with a countdown and a **Try again** button.
- **Quality selector:** `Auto` plus every quality in the stream (for example 1080p / 720p / 480p / 360p). The list is read from the stream itself, so if you change the encoder from 4 qualities to 3 the menu updates on its own. With a single quality the button is hidden.
- **Stays live.** After a long pause, or after the tab/app was in the background, playback jumps back to the live edge. The LIVE button in the control bar turns grey when the viewer is behind and returns them to live when clicked.
- **Fullscreen and Picture-in-Picture** buttons; double-click (desktop) or double-tap (mobile) toggles fullscreen; phones lock to landscape in fullscreen where the device allows it.
- **Mobile friendly:** larger touch targets, no volume slider on phones (hardware buttons are used), plays inline instead of being forced into fullscreen.
- **Keyboard:** `Space` / `K` play-pause, `M` mute, `F` fullscreen.
- Remembers the viewer's volume between visits.

## Settings

All settings go in the `LivePlayer.init(...)` block in `index.html`. Only `src` is required.

| Setting | Default | Meaning |
| --- | --- | --- |
| `src` | `''` | HLS stream URL (`.m3u8`). |
| `accentColor` | `#3b82f6` | Brand colour for sliders, highlights and the main button. |
| `poster` | `''` | Image shown before the stream starts. |
| `aspectRatio` | `'16:9'` | Player shape. |
| `autoplay` | `true` | Start playing on page load. |
| `startMuted` | `false` | `false` tries sound first and falls back to muted. `true` always starts muted. |
| `showLiveBadge` | `true` | Red LIVE badge in the top-left corner. |
| `qualitySelector` | `true` | Show the quality menu (when the stream has 2+ qualities). |
| `resumeAtLiveEdge` | `true` | Jump back to live after a long pause / background tab. Set `false` to let viewers pause and continue from where they stopped. |
| `liveEdgeResumeAfter` | `8` | Seconds of pause before the jump to live applies. |
| `reconnect.enabled` | `true` | Automatic reconnect. |
| `reconnect.initialDelay` | `2000` | First retry delay in ms (doubles each attempt). |
| `reconnect.maxDelay` | `15000` | Longest delay between retries in ms. |
| `reconnect.stallTimeout` | `15000` | If the picture is frozen for this long (ms), reconnect. |
| `text` | see file | Every on-screen message. Override any of them to reword or translate. |

Example with more options:

```js
LivePlayer.init('live-player', {
  src: 'https://your-server.com/path/index.m3u8',
  accentColor: '#e11d48',
  startMuted: true,
  reconnect: { maxDelay: 10000 },
  text: { unmute: 'Click for sound', offlineTitle: 'We are not live right now' }
});
```

## Change the look

Colours and sizes are variables at the top of `css/live-player.css`:

```css
.lp-player {
  --lp-accent: #3b82f6;       /* brand colour (same as accentColor) */
  --lp-live: #ff3b30;         /* LIVE dot and badge */
  --lp-radius: 12px;          /* rounded corners, 0 for square */
  --lp-control-size: 14px;    /* size of the control bar and its icons */
}
```

The player fills the width of whatever container it is placed in. In `index.html` that is `.player-wrapper` (92% wide, max 1100px); change those two values to resize it.

## Add the player to another page

```html
<link href="https://vjs.zencdn.net/8.23.4/video-js.css" rel="stylesheet">
<link href="css/live-player.css" rel="stylesheet">

<video id="live-player" class="video-js" playsinline></video>

<script src="https://vjs.zencdn.net/8.23.4/video.min.js"></script>
<script src="js/live-player.js"></script>
<script>
  window.livePlayer = LivePlayer.init('live-player', { src: 'https://.../index.m3u8' });
</script>
```

## Controlling it from your own code (optional)

`LivePlayer.init()` returns a small object:

```js
livePlayer.setSource('https://.../other.m3u8');  // switch stream without reloading the page
livePlayer.reconnect();                          // retry now
livePlayer.goLive();                             // jump to the live edge
livePlayer.player;                               // the Video.js player (full Video.js API)
livePlayer.destroy();                            // remove the player
```

## Stream / server checklist

The player can only be as reliable as the stream it is given. These matter most:

1. **HTTPS.** The stream URL must be `https://` if the page is.
2. **CORS.** The streaming server must send `Access-Control-Allow-Origin` for the playlist and the segments, otherwise browsers refuse to load them.
3. **Master playlist with resolutions.** Each quality should be listed with `RESOLUTION=` and `BANDWIDTH=` so the menu can show "1080p", "720p", and so on.
4. **Aligned keyframes.** Use the same keyframe interval (2 seconds is a good choice) on every quality so switching is seamless.
5. **Suggested ladder** for 1920x1080 / 1280x720 / 854x480 / 640x360: roughly 5000 / 2800 / 1400 / 800 kbps video. Dropping to three (1080 / 720 / 480 or 720 / 480 / 360) works without touching the player.

## Browser notes

- **Chrome, Edge, Firefox, Android:** full feature set, including the quality menu.
- **Safari (Mac, iPhone, iPad):** uses Apple's built-in HLS playback, which is the most stable option there. Quality switching is automatic, so the quality menu is hidden.
- **iPhone fullscreen** uses the iOS system player, so the custom controls are replaced by Apple's while in fullscreen.
- **Picture-in-Picture** appears only in browsers that support it (not Firefox).
- Browsers decide whether sound is allowed on autoplay. Most block it on a first visit, which is why the unmute button exists.

## Updating Video.js

The version is pinned in the two CDN links in `index.html` (`8.23.4`). To update, change the number in both links. For full independence from the CDN, download those two files and point the links at your own copies.
