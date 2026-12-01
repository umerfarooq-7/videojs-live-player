/*!
 * Live Player: a polished live-stream player built on Video.js 8.
 *
 * Usage:
 *   const live = LivePlayer.init('video-element-id', { src: 'https://.../index.m3u8' });
 *
 * What this file adds on top of plain Video.js:
 *   1. Auto-reconnect   - retries when the stream is offline, drops, or stalls
 *   2. Status overlay   - offline / connection lost / ended messages + "Try again"
 *   3. Unmute button    - shown when the browser forced autoplay to start muted
 *   4. Quality selector - built from the stream's own renditions (Auto + each size)
 *   5. Live edge        - jumps back to live after a long pause or a background tab
 *   6. Mobile           - double-tap for fullscreen, landscape lock in fullscreen
 *
 * Requires: video.js 8.x (HLS support and quality levels are bundled with it).
 */
(function (window, document, videojs) {
  'use strict';

  if (!videojs) {
    throw new Error('LivePlayer: video.js must be loaded before live-player.js');
  }

  /* ====================================================================
   * Default settings. Anything here can be overridden in LivePlayer.init()
   * ==================================================================== */
  var DEFAULTS = {
    src: '',                          // HLS stream URL (.m3u8)
    type: 'application/x-mpegURL',    // MIME type of the stream
    poster: '',                       // optional image shown before playback
    accentColor: '',                  // brand colour, e.g. '#3b82f6' (empty = skin default)
    aspectRatio: '16:9',              // keeps the layout stable while loading

    autoplay: true,                   // start playing as soon as the page loads
    startMuted: false,                // false = try with sound first, fall back to muted
                                      // true  = always start muted

    showLiveBadge: true,              // "LIVE" badge in the top-left corner
    qualitySelector: true,            // quality menu (only appears with 2+ qualities)

    // Jump back to the live edge when playback resumes after a pause / hidden tab
    // longer than `liveEdgeResumeAfter` seconds. Set false to allow "pause and continue".
    resumeAtLiveEdge: true,
    liveEdgeResumeAfter: 8,

    reconnect: {
      enabled: true,
      initialDelay: 2000,             // first retry after 2s...
      maxDelay: 15000,                // ...doubling each time up to 15s, then every 15s
      stallTimeout: 15000             // no playback progress for this long = reconnect
    },

    // All on-screen text in one place (translate or reword here)
    text: {
      unmute: 'Tap to unmute',
      live: 'LIVE',
      quality: 'Quality',
      auto: 'Auto',
      offlineTitle: 'Stream is offline',
      offlineText: 'The broadcast has not started yet or is temporarily unavailable.',
      lostTitle: 'Connection lost',
      lostText: 'We are trying to get the stream back.',
      noInternetTitle: 'No internet connection',
      noInternetText: 'Playback will resume as soon as you are back online.',
      endedTitle: 'The stream has ended',
      endedText: 'Thanks for watching. Playback will resume automatically if the broadcast restarts.',
      retryIn: 'Retrying in {s}s…',
      retrying: 'Reconnecting…',
      tryAgain: 'Try again'
    }
  };

  var VOLUME_KEY = 'livePlayer.volume';

  /* ====================================================================
   * Small helpers
   * ==================================================================== */

  /** Merge settings objects one level deep (enough for `reconnect` and `text`). */
  function mergeConfig(base, extra) {
    var out = {};
    Object.keys(base).forEach(function (key) {
      var b = base[key];
      var e = extra ? extra[key] : undefined;
      if (b && typeof b === 'object' && !Array.isArray(b)) {
        out[key] = Object.assign({}, b, e || {});
      } else {
        out[key] = e === undefined ? b : e;
      }
    });
    return out;
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  function readSavedVolume() {
    try {
      var v = parseFloat(window.localStorage.getItem(VOLUME_KEY));
      return v >= 0 && v <= 1 ? v : null;
    } catch (e) { return null; }
  }

  function saveVolume(v) {
    try { window.localStorage.setItem(VOLUME_KEY, String(v)); } catch (e) { /* private mode */ }
  }

  var ICONS = {
    muted: '<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="currentColor" d="M16.5 12A4.5 4.5 0 0 0 14 7.97v2.21l2.45 2.45c.03-.2.05-.41.05-.63zm2.5 0c0 .94-.2 1.82-.54 2.64l1.51 1.51A8.8 8.8 0 0 0 21 12c0-4.28-2.99-7.86-7-8.77v2.06c2.89.86 5 3.54 5 6.71zM4.27 3 3 4.27 7.73 9H3v6h4l5 5v-6.73l4.25 4.25c-.67.52-1.42.93-2.25 1.18v2.06a8.99 8.99 0 0 0 3.69-1.81L19.73 21 21 19.73l-9-9L4.27 3zM12 4 9.91 6.09 12 8.18V4z"/></svg>',
    offline: '<svg viewBox="0 0 24 24" width="44" height="44" aria-hidden="true"><path fill="currentColor" d="M21 6h-7.59l3.29-3.29L16 2l-4 4-4-4-.71.71L10.59 6H3a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h18a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2zm0 14H3V8h18v12z"/><path fill="currentColor" d="m9.4 11-1.1 1.1 1.9 1.9-1.9 1.9L9.4 17l1.9-1.9 1.9 1.9 1.1-1.1-1.9-1.9 1.9-1.9-1.1-1.1-1.9 1.9z" transform="translate(.7 0)"/></svg>'
  };

  /* ====================================================================
   * Quality menu button (registered once as a Video.js component)
   * ==================================================================== */
  function registerQualityComponents() {
    if (videojs.getComponent('LpQualityButton')) return;

    var MenuButton = videojs.getComponent('MenuButton');
    var MenuItem = videojs.getComponent('MenuItem');

    /** One row in the quality menu. */
    class LpQualityItem extends MenuItem {
      constructor(player, options) {
        super(player, Object.assign({ selectable: true, multiSelectable: false }, options));
      }
      handleClick(event) {
        super.handleClick(event);
        this.options_.onSelect(this.options_.value);
      }
    }

    /** Control-bar button that shows the current quality and opens the menu. */
    class LpQualityButton extends MenuButton {
      constructor(player, options) {
        super(player, options);
        this.addClass('lp-quality-button');
        this.labelEl_ = el('span', 'lp-quality-label');
        this.labelEl_.setAttribute('aria-hidden', 'true');
        this.menuButton_.el().appendChild(this.labelEl_);
        this.refreshLabel();
      }

      /** Called by Video.js every time the menu is (re)built. */
      createItems() {
        var state = this.player_.lpQuality_;
        // Fewer than 2 real qualities = nothing to choose, Video.js hides the button.
        if (!state || state.options.length < 2) return [];

        this.controlText(state.text.quality);
        var player = this.player_;
        var items = [new LpQualityItem(player, {
          label: state.text.auto,
          value: 'auto',
          selected: state.selected === 'auto',
          onSelect: state.select
        })];
        state.options.forEach(function (opt) {
          items.push(new LpQualityItem(player, {
            label: opt.label,
            value: opt.value,
            selected: state.selected === opt.value,
            onSelect: state.select
          }));
        });
        return items;
      }

      /** Button text: "Auto" or the chosen size, e.g. "720p". */
      refreshLabel() {
        var state = this.player_.lpQuality_;
        if (!state || !this.labelEl_) return;
        var chosen = state.options.filter(function (o) { return o.value === state.selected; })[0];
        this.labelEl_.textContent = chosen ? chosen.label : state.text.auto;

        // Keep the tick on the chosen row only.
        (this.items || []).forEach(function (item) {
          item.selected(item.options_.value === state.selected);
        });

        // In Auto mode, show which quality is currently playing: "Auto (720p)"
        var autoItem = this.items && this.items[0];
        if (autoItem) {
          var textEl = autoItem.el().querySelector('.vjs-menu-item-text');
          var suffix = state.selected === 'auto' && state.activeLabel ? ' (' + state.activeLabel + ')' : '';
          if (textEl) textEl.textContent = state.text.auto + suffix;
        }
      }
    }

    videojs.registerComponent('LpQualityItem', LpQualityItem);
    videojs.registerComponent('LpQualityButton', LpQualityButton);
  }

  /**
   * Wires the quality menu to the stream's renditions.
   * The list is read from the stream itself, so changing the encoder's
   * ladder (e.g. 4 qualities -> 3) needs no change here.
   */
  function setupQuality(player, cfg) {
    if (typeof player.qualityLevels !== 'function') return;
    registerQualityComponents();

    var levels = player.qualityLevels();
    var rebuildTimer = null;

    // A rendition is identified by its height (1080, 720, ...) or, if the
    // stream does not declare resolutions, by its bitrate.
    function valueOf(level) {
      if (level.height) return 'h' + level.height;
      return 'b' + Math.round((level.bitrate || 0) / 1000);
    }
    function labelOf(level) {
      if (level.height) return level.height + 'p';
      return Math.round((level.bitrate || 0) / 1000) + ' kbps';
    }

    var state = player.lpQuality_ = {
      options: [],          // [{ value, label, sort }]
      selected: 'auto',     // 'auto' or an option value
      activeLabel: '',      // label of the rendition playing right now
      text: cfg.text,
      select: function (value) {
        state.selected = value;
        apply();
        button.refreshLabel();
      }
    };

    /** Enable only the chosen rendition(s); Auto enables all (adaptive). */
    function apply() {
      var exists = state.options.some(function (o) { return o.value === state.selected; });
      if (!exists) state.selected = 'auto';
      for (var i = 0; i < levels.length; i++) {
        levels[i].enabled = state.selected === 'auto' || valueOf(levels[i]) === state.selected;
      }
    }

    function rebuild() {
      var seen = {};
      var options = [];
      for (var i = 0; i < levels.length; i++) {
        var level = levels[i];
        var value = valueOf(level);
        if (seen[value] || value === 'b0') continue;
        seen[value] = true;
        options.push({ value: value, label: labelOf(level), sort: level.height || level.bitrate || 0 });
      }
      options.sort(function (a, b) { return b.sort - a.sort; });   // best quality first
      state.options = options;
      apply();
      button.update();        // rebuilds the menu (and hides the button if < 2 options)
      button.refreshLabel();
    }

    function scheduleRebuild() {
      window.clearTimeout(rebuildTimer);
      rebuildTimer = window.setTimeout(rebuild, 50);
    }

    // Insert the button just before Picture-in-Picture / Fullscreen.
    var bar = player.getChild('ControlBar');
    var anchor = bar.getChild('PictureInPictureToggle') || bar.getChild('FullscreenToggle');
    var index = anchor ? bar.children().indexOf(anchor) : bar.children().length;
    var button = bar.addChild('LpQualityButton', {}, index);

    levels.on('addqualitylevel', scheduleRebuild);
    levels.on('removequalitylevel', scheduleRebuild);
    levels.on('change', function () {
      var active = levels[levels.selectedIndex];
      state.activeLabel = active ? labelOf(active) : '';
      button.refreshLabel();
    });
    player.on('dispose', function () { window.clearTimeout(rebuildTimer); });
  }

  /* ====================================================================
   * Main entry point
   * ==================================================================== */
  function init(elementId, userConfig) {
    var cfg = mergeConfig(DEFAULTS, userConfig || {});
    var text = cfg.text;
    var browser = videojs.browser;

    // Safari (and every iOS browser) plays HLS natively and very reliably, so
    // we leave it alone there. Everywhere else Video.js' own HLS engine is used,
    // which is what makes the quality selector possible.
    var useNativeHls = browser.IS_IOS || browser.IS_ANY_SAFARI;

    var player = videojs(elementId, {
      controls: true,
      preload: 'auto',
      playsinline: true,
      liveui: true,
      fluid: true,
      aspectRatio: cfg.aspectRatio,
      poster: cfg.poster || undefined,
      // 'any' = try with sound, and if the browser blocks that, start muted.
      autoplay: cfg.autoplay ? (cfg.startMuted ? 'muted' : 'any') : false,
      errorDisplay: false,            // replaced by our own status overlay
      inactivityTimeout: 3000,
      userActions: { hotkeys: true, doubleClick: true },   // space/k, m, f + double-click fullscreen
      liveTracker: { trackingThreshold: 20, liveTolerance: 15 },
      controlBar: {
        children: [
          'playToggle',
          'volumePanel',
          'liveDisplay',            // "LIVE" label (streams without a rewind window)
          'seekToLive',             // "LIVE" button (streams with a rewind window)
          'progressControl',
          'customControlSpacer',
          'pictureInPictureToggle',
          'fullscreenToggle'
        ],
        volumePanel: { inline: true }
      },
      html5: {
        vhs: {
          overrideNative: !useNativeHls,
          limitRenditionByPlayerDimensions: true,   // don't download 1080p into a small player
          useDevicePixelRatio: true                 // ...but do account for retina screens
        },
        nativeAudioTracks: useNativeHls,
        nativeVideoTracks: useNativeHls
      }
    });

    var root = player.el();
    root.classList.add('lp-player', 'vjs-big-play-centered');
    if (cfg.accentColor) root.style.setProperty('--lp-accent', cfg.accentColor);

    /* ------------------------------------------------------------------
     * State
     * ------------------------------------------------------------------ */
    var source = { src: cfg.src, type: cfg.type };
    var status = 'connecting';   // connecting | playing | retry-wait | ended
    var retryCount = 0;          // failed attempts since the last successful playback
    var retryTimer = null;
    var countdownTimer = null;
    var watchdogTimer = null;
    var hasEverPlayed = false;   // has this viewer seen video at all?
    var sawLive = false;         // was the source ever a live stream (not VOD)?
    var lastProgressAt = Date.now();
    var lastTime = -1;
    var userPaused = false;      // paused by the viewer (not by the browser / a reload)
    var pausedAt = 0;
    var hiddenAt = 0;
    var autoMuted = false;       // muted by autoplay rules rather than by the viewer
    var hadSound = false;        // true once the viewer has heard audio
    var reloading = false;       // true while we swap the source during a reconnect
    var disposed = false;

    /* ------------------------------------------------------------------
     * Extra UI: LIVE badge, unmute button, status overlay.
     * They are added INSIDE the player element so they stay visible in fullscreen.
     * ------------------------------------------------------------------ */
    var badge = el('div', 'lp-live-badge', text.live);
    badge.setAttribute('aria-hidden', 'true');
    if (cfg.showLiveBadge) root.appendChild(badge);

    var unmuteBtn = el('button', 'lp-unmute lp-hidden');
    unmuteBtn.type = 'button';
    unmuteBtn.innerHTML = ICONS.muted;
    unmuteBtn.appendChild(el('span', '', text.unmute));
    root.appendChild(unmuteBtn);

    var overlay = el('div', 'lp-overlay lp-hidden');
    overlay.setAttribute('role', 'status');
    overlay.setAttribute('aria-live', 'polite');
    var overlayIcon = el('div', 'lp-overlay__icon');
    overlayIcon.innerHTML = ICONS.offline;
    var overlayTitle = el('div', 'lp-overlay__title');
    var overlayText = el('div', 'lp-overlay__text');
    var overlayCount = el('div', 'lp-overlay__count');
    var overlayBtn = el('button', 'lp-overlay__btn', text.tryAgain);
    overlayBtn.type = 'button';
    [overlayIcon, overlayTitle, overlayText, overlayCount, overlayBtn].forEach(function (n) {
      overlay.appendChild(n);
    });
    root.appendChild(overlay);

    function showOverlay(title, body, countText) {
      overlayTitle.textContent = title;
      overlayText.textContent = body;
      overlayCount.textContent = countText || '';
      overlay.classList.remove('lp-hidden');
      root.classList.add('lp-has-overlay');
    }

    function hideOverlay() {
      overlay.classList.add('lp-hidden');
      root.classList.remove('lp-has-overlay');
    }

    function setStatus(next) {
      status = next;
      root.classList.toggle('lp-connecting', next === 'connecting');
    }

    /* ------------------------------------------------------------------
     * Playback helpers
     * ------------------------------------------------------------------ */

    /** play() that falls back to muted if the browser refuses sound. */
    function safePlay() {
      var attempt = player.play();
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(function (err) {
          if (err && err.name === 'NotAllowedError' && !player.muted()) {
            autoMuted = true;
            player.muted(true);
            var second = player.play();
            if (second && typeof second.catch === 'function') second.catch(function () {});
          }
        });
      }
    }

    function isLive() {
      return player.duration() === Infinity || (player.liveTracker && player.liveTracker.isLive());
    }

    function goToLiveEdge() {
      var tracker = player.liveTracker;
      if (!tracker || !tracker.isLive()) return;
      // Video.js treats anything within ~20s of the edge as "live" and would not
      // seek, so after a short pause the viewer would stay behind. Seek ourselves.
      var edge = tracker.liveCurrentTime();
      if (isFinite(edge) && edge - player.currentTime() > 4) {
        player.currentTime(edge);
      } else {
        tracker.seekToLiveEdge();
      }
    }

    /* ------------------------------------------------------------------
     * Unmute button
     * ------------------------------------------------------------------ */
    function refreshUnmute() {
      var show = autoMuted && (player.muted() || player.volume() === 0);
      unmuteBtn.classList.toggle('lp-hidden', !show);
    }

    unmuteBtn.addEventListener('click', function () {
      player.muted(false);
      if (player.volume() < 0.05) player.volume(1);
      safePlay();
    });

    player.on('volumechange', function () {
      if (!player.muted() && player.volume() > 0) {
        hadSound = true;
        autoMuted = false;                 // the viewer has sound now, never nag again
        saveVolume(player.volume());
      }
      refreshUnmute();
    });

    /* ------------------------------------------------------------------
     * Reconnect logic
     *
     * Any failure (stream not started, network drop, stalled playback, decode
     * error) ends up in handleFailure(). We then reload the stream with a
     * growing delay (2s, 4s, 8s, then every 15s) for as long as the page is open,
     * so viewers who arrive early or lose signal never have to refresh.
     * ------------------------------------------------------------------ */
    function clearTimers() {
      window.clearTimeout(retryTimer);
      window.clearInterval(countdownTimer);
      retryTimer = countdownTimer = null;
    }

    function failureCopy() {
      if (window.navigator.onLine === false) return [text.noInternetTitle, text.noInternetText];
      if (hasEverPlayed) return [text.lostTitle, text.lostText];
      return [text.offlineTitle, text.offlineText];
    }

    /** Load the stream again from scratch. */
    function reconnect() {
      if (disposed) return;
      clearTimers();
      setStatus('connecting');
      lastProgressAt = Date.now();
      lastTime = -1;
      if (!overlay.classList.contains('lp-hidden')) overlayCount.textContent = text.retrying;

      reloading = true;
      player.error(null);
      player.src(source);
      if (cfg.autoplay || hasEverPlayed) {
        if (!userPaused) safePlay();
      }
      window.setTimeout(function () { reloading = false; }, 0);
    }

    function handleFailure() {
      if (disposed || status === 'retry-wait') return;
      clearTimers();

      if (!cfg.reconnect.enabled) {
        setStatus('retry-wait');
        var copyOff = failureCopy();
        showOverlay(copyOff[0], copyOff[1], '');
        return;
      }

      // First hiccup during playback: retry instantly and silently (spinner only).
      if (retryCount === 0 && status === 'playing') {
        retryCount++;
        reconnect();
        return;
      }

      var delay = Math.min(cfg.reconnect.initialDelay * Math.pow(2, retryCount), cfg.reconnect.maxDelay);
      retryCount++;
      setStatus('retry-wait');

      var copy = failureCopy();
      var remaining = Math.ceil(delay / 1000);
      showOverlay(copy[0], copy[1], text.retryIn.replace('{s}', remaining));
      countdownTimer = window.setInterval(function () {
        remaining = Math.max(remaining - 1, 0);
        overlayCount.textContent = remaining > 0 ? text.retryIn.replace('{s}', remaining) : text.retrying;
      }, 1000);
      retryTimer = window.setTimeout(reconnect, delay);
    }

    /**
     * After a clean end of broadcast the playlist stays online but is marked as
     * finished. Reloading the player would replay the recording, so instead we
     * quietly check the playlist and only reconnect once it is live again.
     */
    function probeIsLive() {
      return window.fetch(source.src, { cache: 'no-store' }).then(function (res) {
        if (!res.ok) return false;
        return res.text().then(function (body) {
          if (body.indexOf('#EXT-X-STREAM-INF') === -1) return body;
          // Master playlist: follow the first rendition to see its segments.
          var uri = body.split(/\r?\n/).map(function (l) { return l.trim(); })
            .filter(function (l) { return l && l.charAt(0) !== '#'; })[0];
          if (!uri) return '';
          return window.fetch(new URL(uri, res.url || source.src).href, { cache: 'no-store' })
            .then(function (r2) { return r2.ok ? r2.text() : ''; });
        });
      }).then(function (media) {
        return !!media && media.indexOf('#EXTINF') !== -1 && media.indexOf('#EXT-X-ENDLIST') === -1;
      }).catch(function () { return false; });
    }

    function waitForRestart() {
      if (disposed || status !== 'ended') return;
      retryTimer = window.setTimeout(function () {
        probeIsLive().then(function (live) {
          if (disposed || status !== 'ended') return;
          if (live) { retryCount = 0; reconnect(); } else { waitForRestart(); }
        });
      }, cfg.reconnect.maxDelay);
    }

    /** Manual retry: used by the "Try again" button and the public API. */
    function retryNow() {
      retryCount = 0;
      userPaused = false;
      reconnect();
    }

    overlayBtn.addEventListener('click', retryNow);

    player.on('error', handleFailure);

    player.on('ended', function () {
      if (!sawLive) return;               // a normal video file: leave default behaviour
      clearTimers();
      setStatus('ended');
      showOverlay(text.endedTitle, text.endedText, '');
      if (cfg.reconnect.enabled) waitForRestart();
    });

    // Watchdog: playback should be moving. If the clock has not advanced for
    // `stallTimeout` while we are supposed to be playing, treat it as a failure.
    watchdogTimer = window.setInterval(function () {
      if (disposed || !cfg.reconnect.enabled) return;
      if (status !== 'connecting' && status !== 'playing') return;
      if (document.hidden || player.paused() || player.ended()) {
        lastProgressAt = Date.now();
        return;
      }
      if (Date.now() - lastProgressAt > cfg.reconnect.stallTimeout) {
        handleFailure();
      }
    }, 1000);

    player.on('timeupdate', function () {
      var t = player.currentTime();
      if (t !== lastTime) {
        lastTime = t;
        lastProgressAt = Date.now();
      }
    });

    player.on('playing', function () {
      hasEverPlayed = true;
      retryCount = 0;
      clearTimers();
      setStatus('playing');
      hideOverlay();
      lastProgressAt = Date.now();
      // Muted before the viewer ever had sound = the browser's autoplay rule did it.
      // Playing with sound = any later mute is the viewer's own choice.
      if (!player.muted() && player.volume() > 0) hadSound = true;
      else if (!hadSound) autoMuted = true;
      refreshUnmute();
    });

    player.on('durationchange', function () {
      if (player.duration() === Infinity) sawLive = true;
      root.classList.toggle('lp-is-live', isLive());
    });

    // Back online after losing the network: don't wait for the countdown.
    function onOnline() {
      if (status === 'retry-wait') retryNow();
    }
    window.addEventListener('online', onOnline);

    /* ------------------------------------------------------------------
     * Stay at the live edge
     * ------------------------------------------------------------------ */
    player.on('pause', function () {
      if (reloading || player.seeking() || player.ended()) return;
      pausedAt = Date.now();
      // A pause while the tab is hidden comes from the browser, not the viewer.
      if (!document.hidden) userPaused = true;
    });

    player.on('play', function () {
      var pausedFor = pausedAt ? (Date.now() - pausedAt) / 1000 : 0;
      userPaused = false;
      pausedAt = 0;
      lastProgressAt = Date.now();
      if (cfg.resumeAtLiveEdge && pausedFor > cfg.liveEdgeResumeAfter) goToLiveEdge();
    });

    function onVisibilityChange() {
      if (document.hidden) {
        hiddenAt = Date.now();
        return;
      }
      var awayFor = hiddenAt ? (Date.now() - hiddenAt) / 1000 : 0;
      hiddenAt = 0;
      lastProgressAt = Date.now();
      if (status !== 'playing' || userPaused || !isLive()) return;

      // Mobile browsers pause video in the background: pick it up again, at live.
      if (player.paused()) {
        safePlay();
      } else if (cfg.resumeAtLiveEdge && awayFor > cfg.liveEdgeResumeAfter &&
                 player.liveTracker && player.liveTracker.behindLiveEdge()) {
        goToLiveEdge();
      }
    }
    document.addEventListener('visibilitychange', onVisibilityChange);

    /* ------------------------------------------------------------------
     * Mobile: double-tap fullscreen + landscape lock
     * ------------------------------------------------------------------ */
    var lastTapAt = 0;
    root.addEventListener('touchend', function (event) {
      // Only taps on the video itself, not on buttons, menus or the overlay.
      var target = event.target;
      if (!target || !target.classList ||
          !(target.classList.contains('vjs-tech') || target.classList.contains('vjs-poster') ||
            target.classList.contains('vjs-text-track-display'))) {
        return;
      }
      var now = Date.now();
      if (now - lastTapAt < 300) {
        lastTapAt = 0;
        if (event.cancelable) event.preventDefault();
        if (player.isFullscreen()) player.exitFullscreen(); else player.requestFullscreen();
      } else {
        lastTapAt = now;
      }
    });

    player.on('fullscreenchange', function () {
      var orientation = window.screen && window.screen.orientation;
      if (!browser.TOUCH_ENABLED || !orientation || typeof orientation.lock !== 'function') return;
      try {
        if (player.isFullscreen() && player.videoWidth() >= player.videoHeight()) {
          var locking = orientation.lock('landscape');
          if (locking && locking.catch) locking.catch(function () { /* not allowed on this device */ });
        } else if (!player.isFullscreen() && typeof orientation.unlock === 'function') {
          orientation.unlock();
        }
      } catch (e) { /* unsupported: ignore */ }
    });

    /* ------------------------------------------------------------------
     * Keep pop-up menus inside the player.
     * On a phone the player is short, so the quality list gets a maximum
     * height equal to the free space above the control bar (it scrolls if needed).
     * ------------------------------------------------------------------ */
    function fitMenus() {
      var bar = player.getChild('ControlBar');
      var barHeight = bar ? bar.el().offsetHeight : 0;
      var free = root.offsetHeight - barHeight - 12;
      if (free > 0) root.style.setProperty('--lp-menu-max', Math.max(free, 90) + 'px');
    }
    player.on(['playerresize', 'fullscreenchange', 'loadedmetadata'], fitMenus);
    window.addEventListener('resize', fitMenus);

    /* ------------------------------------------------------------------
     * Start
     * ------------------------------------------------------------------ */
    player.ready(function () {
      var savedVolume = readSavedVolume();
      if (savedVolume !== null && savedVolume > 0) player.volume(savedVolume);

      if (cfg.qualitySelector) setupQuality(player, cfg);
      fitMenus();

      setStatus('connecting');
      lastProgressAt = Date.now();
      if (source.src) {
        player.src(source);
      } else {
        handleFailure();
      }
    });

    player.on('dispose', function () {
      disposed = true;
      clearTimers();
      window.clearInterval(watchdogTimer);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('resize', fitMenus);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    });

    /* ------------------------------------------------------------------
     * Public API
     * ------------------------------------------------------------------ */
    return {
      /** The underlying Video.js player, for anything not covered here. */
      player: player,

      /** Switch to another stream without reloading the page. */
      setSource: function (src, type) {
        source = { src: src, type: type || cfg.type };
        hasEverPlayed = false;
        sawLive = false;
        retryNow();
      },

      /** Force a reconnect right now. */
      reconnect: retryNow,

      /** Jump to the live edge. */
      goLive: goToLiveEdge,

      /** Remove the player and all its timers / listeners. */
      destroy: function () { player.dispose(); }
    };
  }

  window.LivePlayer = { init: init, defaults: DEFAULTS };

})(window, document, window.videojs);
