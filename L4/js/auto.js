/* Auto-read for the three iVocab picture-book sites (L1, L2, Junior 2000):
   teleprompter auto-scroll + auto page-turn + follow-along read-aloud.
   Shared verbatim by the three sites, like flip.js.

   App integration:
     AutoRead.setHooks({ next: fn, speakPage: fn })   once at boot
     AutoRead.controlsHtml("chip chip-off")           in the control bar
     AutoRead.pageChanged({key, slide, last, words, canSpeak, isContent})
                                                      at the end of each render
     AutoRead.speechStarted() / speechEnded()         whole-page read-aloud
     AutoRead.leave()                                 back to the shelf

   Behaviour:
   - Play/pause master button; toggles for scroll / flip / follow-aloud;
     one speed setting (slow/medium/fast) drives both scroll px/s and the
     reading-time estimate for auto-flip. Preferences (toggles + speed) are
     shared across the three sites via localStorage.
   - Auto-flip timing is estimated from the page's English word count.
     When auto-scroll is also on and the page can scroll, the flip happens
     shortly after the scroll reaches the bottom instead (the scroll pace
     is the reading pace); a page that fits the screen uses the timer.
   - Voice is opt-in only, never a side effect: scroll-only and
     flip-only are silent (hands-free silent reading). Turning 捲動 or
     翻頁 on clears 跟讀; 跟讀 is never persisted across sessions and
     ▶自動 alone is always silent scroll+flip. Only explicitly turning
     跟讀 on in this session (or pressing read-aloud by hand) speaks.
   - Follow-aloud (跟讀): each content page is read aloud automatically
     and the page turns ~0.8s after the narration finishes. Manually
     starting whole-page read-aloud while auto-flip runs also waits for
     the narration before turning.
   - Narration and scrolling run together, never instead of each other:
     while a page is being read aloud the view smoothly follows the
     sentence being spoken (kept in the upper-middle of the screen),
     whether narration was started by hand, by follow-aloud, or while
     teleprompter scrolling was already running; the fixed-pace
     teleprompter yields to sentence-following during narration and
     resumes afterwards. Turning scroll/follow on mid-narration joins
     the narration in progress instead of restarting it.
   - Manual scrolling during narration pauses only the following (the
     narration keeps playing); following resumes after a few idle
     seconds or when play/continue is pressed. Other manual interaction
     pauses auto mode (arrow keys, tapping text/vocabulary, manual
     prev/next): the play button becomes "▶ 繼續". */
(function () {
  "use strict";

  var PREF_KEY = "ivocab-auto-prefs";
  var SPEEDS = {
    slow:   { label: "慢速", px: 22, wpm: 100, minSec: 9, maxSec: 24 },
    medium: { label: "中速", px: 42, wpm: 150, minSec: 6, maxSec: 16 },
    fast:   { label: "快速", px: 68, wpm: 210, minSec: 4, maxSec: 10 }
  };

  var prefs = loadPrefs();
  savePrefs(); // scrub any stale stored 跟讀 from older versions at once
  var hooks = { next: null, speakPage: null };
  var info = null;          // current page info from pageChanged()
  var running = false;
  var everRan = false;
  var rafId = null;
  var lastTs = 0;
  var pageStart = 0;
  var flipAt = 0;           // timestamp when timer-mode flip is due
  var bottomSince = 0;      // when scroll first reached the bottom
  var speechActive = false;
  var waiveScroll = false;  // narration finished: flip without scroll wait
  var statusTick = 0;
  var scrollCarry = 0;      // fractional px owed: per-frame steps are <1px
                            // and some browsers truncate them away entirely
  var lastMoveAt = 0;       // last time scrollY actually changed (status)
  var followPauseUntil = 0; // manual scroll during narration: follow
                            // pauses until this timestamp, speech goes on
  var narrationByFollow = false; // current narration was started by 跟讀
                                 // mode (status 跟讀中) vs by hand (朗讀中)
  var followArmed = false; // 跟讀 explicitly turned on THIS session;
                           // the only state in which auto may speak
  var expectFollowSpeech = false;
  var playGraceUntil = 0; // ignore wheel/touch momentum right after ▶自動 // speakPage hook is about to call
                                  // speechStarted() for follow mode

  function loadPrefs() {
    var p = { scroll: true, flip: true, follow: false, speed: "medium" };
    try {
      var raw = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
      if (raw) {
        if (typeof raw.scroll === "boolean") p.scroll = raw.scroll;
        if (typeof raw.flip === "boolean") p.flip = raw.flip;
        // 跟讀 is NEVER restored from storage: voice must be opted into
        // explicitly in this session, every session. A remembered follow
        // made ▶自動 start speaking on its own (DU bug report).
        if (SPEEDS[raw.speed]) p.speed = raw.speed;
      }
    } catch (e) { /* private mode: defaults */ }
    return p;
  }
  function savePrefs() {
    try {
      var stored = { scroll: prefs.scroll, flip: prefs.flip,
                     follow: false, speed: prefs.speed };
      localStorage.setItem(PREF_KEY, JSON.stringify(stored));
    } catch (e) {}
  }
  function speed() { return SPEEDS[prefs.speed] || SPEEDS.medium; }

  /* ---------------- controls markup ---------------- */

  function controlsHtml(cls) {
    cls = cls || "btn";
    return '<span class="auto-controls" role="group" aria-label="自動閱讀">' +
      '<button type="button" class="' + cls + ' auto-play" data-auto-play ' +
        'aria-pressed="false" title="自動捲動／自動翻頁播放或暫停">▶ 自動</button>' +
      '<button type="button" class="' + cls + '" data-auto-toggle="scroll" ' +
        'aria-pressed="' + prefs.scroll + '" title="提詞器式自動往下捲（只捲動，不朗讀）">⬇ 捲動</button>' +
      '<button type="button" class="' + cls + '" data-auto-toggle="flip" ' +
        'aria-pressed="' + prefs.flip + '" title="依閱讀時間自動翻到下一頁（只翻頁，不朗讀）">📖 翻頁</button>' +
      '<button type="button" class="' + cls + '" data-auto-toggle="follow" ' +
        'aria-pressed="' + prefs.follow + '" title="自動朗讀整頁，唸完才翻頁">🔊 跟讀</button>' +
      '<select class="auto-speed" data-auto-speed aria-label="自動速度">' +
        Object.keys(SPEEDS).map(function (k) {
          return '<option value="' + k + '"' +
            (prefs.speed === k ? " selected" : "") + ">" + SPEEDS[k].label + "</option>";
        }).join("") +
      "</select>" +
      '<span class="auto-status" data-auto-status aria-live="off"></span>' +
      "</span>";
  }

  function refresh() {
    document.querySelectorAll("[data-auto-play]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(running));
      btn.classList.toggle("auto-on", running);
      btn.textContent = running ? "⏸ 暫停" : (everRan ? "▶ 繼續" : "▶ 自動");
    });
    document.querySelectorAll("[data-auto-toggle]").forEach(function (btn) {
      var on = !!prefs[btn.getAttribute("data-auto-toggle")];
      btn.setAttribute("aria-pressed", String(on));
      btn.classList.toggle("auto-on", on);
    });
    document.querySelectorAll("[data-auto-speed]").forEach(function (sel) {
      if (sel.value !== prefs.speed) sel.value = prefs.speed;
    });
    if (!running && !speechActive) setStatus("");
  }
  function setStatus(text) {
    document.querySelectorAll("[data-auto-status]").forEach(function (el) {
      if (el.textContent !== text) el.textContent = text;
    });
  }

  /* ---------------- core loop ---------------- */

  function estimateMs() {
    var s = speed();
    // Cover / vocab-list pages: brief dwell, then turn — a long silent
    // wait on a page that fits the screen looks like 自動 does nothing.
    if (info && !info.isContent) return 3500;
    var words = info ? Math.max(0, info.words || 0) : 0;
    var sec = words / s.wpm * 60 + 1.5;
    sec = Math.max(s.minSec, Math.min(s.maxSec, sec));
    // Page fits the screen: nothing scrolls, so don't sit still long.
    if (!scrollable()) sec = Math.min(sec, s.minSec + 2);
    return sec * 1000;
  }
  function scrollable() {
    return document.documentElement.scrollHeight > window.innerHeight + 4;
  }
  function atBottom() {
    var el = document.documentElement;
    return window.scrollY + window.innerHeight >= el.scrollHeight - 3;
  }
  function isLast() { return info && info.slide >= info.last; }
  // Instant (non-smooth) scrolling: CSS scroll-behavior:smooth would
  // animate every tiny step and fight the teleprompter pace.
  function scrollByInstant(dy) {
    try { window.scrollBy({ top: dy, left: 0, behavior: "instant" }); }
    catch (e) { try { window.scrollBy(0, dy); } catch (e2) {} }
  }
  function scrollTopInstant() {
    try { window.scrollTo({ top: 0, left: 0, behavior: "instant" }); }
    catch (e) { try { window.scrollTo(0, 0); } catch (e2) {} }
  }

  function schedulePage() {
    if (speechActive) {
      // Narration already in progress (started by hand or by follow):
      // joining auto mode mid-page must not restart it. The turn waits
      // for speechEnded(), exactly as if follow had started it.
      flipAt = performance.now() + 3600000;
      return;
    }
    pageStart = performance.now();
    bottomSince = 0;
    waiveScroll = false;
    scrollCarry = 0;
    lastMoveAt = 0;
    flipAt = pageStart + estimateMs();
    if (running && prefs.flip && prefs.follow && followArmed && info && info.canSpeak &&
        info.isContent && !isLast() && hooks.speakPage) {
      // Follow-along: narration drives the turn. Safety cap in case the
      // speech engine never fires its end event.
      flipAt = pageStart + Math.max(estimateMs() * 2.5, 60000);
      var started = false;
      expectFollowSpeech = true; // speechStarted() inside the hook is ours
      try { started = hooks.speakPage() !== false; } catch (e) { started = false; }
      expectFollowSpeech = false;
      if (started) { speechActive = true; narrationByFollow = true; }
      else { narrationByFollow = false; flipAt = pageStart + estimateMs(); }
    }
  }

  function loopWanted() { return !!info && (running || speechActive); }
  function startLoop() {
    if (rafId !== null) return;
    lastTs = performance.now();
    var step = function (ts) {
      rafId = null;
      if (!loopWanted()) return;
      var dt = Math.min(0.1, (ts - lastTs) / 1000);
      lastTs = ts;
      tick(ts, dt);
      // pageChanged() inside tick (auto-flip) may already have scheduled
      // the next frame via startLoop(); don't start a second loop chain.
      if (loopWanted() && rafId === null) rafId = requestAnimationFrame(step);
    };
    rafId = requestAnimationFrame(step);
  }
  function stopLoop() {
    if (rafId !== null) cancelAnimationFrame(rafId);
    rafId = null;
  }

  function following() {
    // Narration always comes with sentence-following auto-scroll,
    // however it was started; the 捲動 toggle governs silent
    // teleprompter scrolling, not whether listening follows along.
    return speechActive;
  }
  // Smoothly keep the sentence being spoken in the comfortable band of
  // the screen (top around the upper third). Downward only, like a
  // teleprompter, unless the sentence has scrolled completely above
  // the view (reader scrolled away and following resumed).
  function followScroll(now, dt) {
    if (now < followPauseUntil) { scrollCarry = 0; return; }
    var el = document.querySelector(".sentence.speaking, .sent.speaking");
    if (!el) { scrollCarry = 0; return; }
    var rect = el.getBoundingClientRect();
    var vh = window.innerHeight;
    if (rect.top >= vh * 0.12 && rect.top <= vh * 0.42 &&
        rect.bottom <= vh * 0.78) { scrollCarry = 0; return; } // comfortable
    var maxY = Math.max(0, document.documentElement.scrollHeight - vh);
    var target = window.scrollY + rect.top - vh * 0.38;
    target = Math.max(0, Math.min(maxY, target));
    var diff = target - window.scrollY;
    if (Math.abs(diff) < 2) { scrollCarry = 0; return; }
    if (diff < 0 && rect.bottom > vh * 0.1) { scrollCarry = 0; return; }
    var step = diff * Math.min(1, dt * 3.2);        // ease toward target
    var cap = 850 * dt + 2;                          // but never lurch
    step = Math.max(-cap, Math.min(cap, step));
    scrollCarry += step;
    var whole = scrollCarry >= 0 ? Math.floor(scrollCarry)
                                 : Math.ceil(scrollCarry);
    if (whole !== 0) {
      scrollCarry -= whole;
      var beforeY = window.scrollY;
      scrollByInstant(whole);
      if (window.scrollY !== beforeY) lastMoveAt = now;
    }
  }

  function tick(now, dt) {
    // During narration the sentence-following scroll is in charge; the
    // fixed-pace teleprompter yields so the two never fight, and picks
    // back up when narration ends.
    if (following()) {
      followScroll(now, dt);
    } else if (running && prefs.scroll && !speechActive &&
               scrollable() && !atBottom()) {
      // Accumulate fractional pixels and scroll whole pixels only:
      // 18-58px/s is 0.3-1px per frame, which truncating browsers
      // would otherwise discard every frame (status said 捲動中,
      // page never moved).
      scrollCarry += speed().px * dt;
      var whole = Math.floor(scrollCarry);
      if (whole >= 1) {
        scrollCarry -= whole;
        var beforeY = window.scrollY;
        scrollByInstant(whole);
        if (window.scrollY !== beforeY) lastMoveAt = now;
      }
    } else {
      scrollCarry = 0;
    }
    var bottom = !scrollable() || atBottom();
    if (bottom && prefs.scroll) {
      if (!bottomSince) bottomSince = now;
    } else bottomSince = 0;

    // Status readout (throttled). 捲動中 only when the page really
    // moved recently — never while parked at the bottom waiting to flip.
    if (now - statusTick > 250) {
      statusTick = now;
      var actuallyScrolling = running && prefs.scroll && !speechActive &&
        scrollable() && !atBottom() && lastMoveAt && now - lastMoveAt < 700;
      if (speechActive) {
        var label = narrationByFollow ? "跟讀中…" : "朗讀中…";
        setStatus(now < followPauseUntil ? label + " · 跟隨暫停" : label);
      }
      else if (actuallyScrolling) setStatus("捲動中…");
      else if (prefs.flip && !isLast()) {
        if (prefs.scroll && scrollable() && !waiveScroll && !bottom) {
          setStatus(""); // scroll intended but not moving: don't claim it is
        } else if (prefs.scroll && scrollable() && !waiveScroll && bottom) {
          var remain = Math.max(1200 - (now - bottomSince),
            speed().minSec * 1000 - (now - pageStart), 0);
          setStatus(Math.ceil(remain / 1000) + " 秒後翻頁");
        } else {
          setStatus(Math.max(0, Math.ceil((flipAt - now) / 1000)) + " 秒後翻頁");
        }
      } else setStatus("");
    }

    if (speechActive || !running) return; // narration decides when to turn

    if (prefs.flip && !isLast()) {
      var due;
      if (waiveScroll || !prefs.scroll || !scrollable()) {
        due = now >= flipAt;
      } else {
        // Scroll pace is the reading pace: turn shortly after the bottom,
        // but never sooner than a short minimum dwell.
        due = bottomSince && now - bottomSince >= 1200 &&
          now - pageStart >= speed().minSec * 1000;
      }
      if (due) { doNext(); return; }
    } else {
      // Scroll-only, or already on the last page: stop at the bottom
      // (or after the dwell timer when the page fits the screen).
      var done = prefs.scroll
        ? (bottomSince && now - bottomSince >= 800)
        : now >= flipAt;
      if (done) pause();
    }
  }

  function doNext() {
    if (!hooks.next || isLast()) { pause(); return; }
    var beforeKey = info && info.key;
    hooks.next();
    // pageChanged() normally fires synchronously inside the render. If the
    // slide did not actually change, stop rather than spin.
    if (running && info && info.key === beforeKey) pause();
  }

  function play() {
    if (!info) return;
    // ▶自動 by itself is silent scroll+flip. Unless 跟讀 was explicitly
    // turned on in this session, clear it so play can never speak.
    if (!followArmed && prefs.follow) { prefs.follow = false; savePrefs(); }
    // ▶自動 always means silent scroll+flip actually moving. A stored
    // scroll-only / flip-only preference left it parked (scroll-only
    // pauses at the bottom of a screen-fitting page; flip-only waits
    // out a long timer with nothing visibly moving) — DU: 點自動根本
    // 沒有動. Toggles can still turn one off while it runs.
    prefs.scroll = true; prefs.flip = true; savePrefs();
    // Stale narration flag (speech end event never fired) would block
    // both scrolling and flipping forever; clear it if the engine is idle.
    if (speechActive && window.speechSynthesis &&
        !window.speechSynthesis.speaking && !window.speechSynthesis.pending) {
      speechActive = false; narrationByFollow = false;
    }
    playGraceUntil = performance.now() + 700;
    if (isLast() && prefs.flip && !prefs.scroll && !speechActive) return;
    running = true;
    everRan = true;
    followPauseUntil = 0; // pressing play/continue resumes following now
    schedulePage();       // no-op restart-wise while narration is active
    startLoop();
    refresh();
    // Immediate feedback so pressing ▶自動 never looks like nothing happened.
    if (!speechActive) setStatus(scrollable() && !atBottom() ? "捲動中…" :
      Math.max(1, Math.ceil((flipAt - performance.now()) / 1000)) + " 秒後翻頁");
  }
  function pause() {
    if (!running) { refresh(); return; }
    running = false;
    if (!speechActive) stopLoop(); // narration following keeps its loop
    refresh();
  }

  /* ---------------- app-facing API ---------------- */

  function pageChanged(nextInfo) {
    var samePage = info && nextInfo && info.key === nextInfo.key;
    info = nextInfo;
    if (samePage) { refresh(); return; } // e.g. zh/slow toggle re-render
    speechActive = false;
    narrationByFollow = false;
    followPauseUntil = 0;
    if (running) {
      // Auto-turned page: start scrolling from the top. The app's own
      // scrollTo(0,0) can be a smooth animation (CSS scroll-behavior)
      // that leaves scrollY near the old page's bottom, where atBottom()
      // would block scrolling while the status claimed 捲動中.
      scrollTopInstant();
      schedulePage();
      startLoop();
    }
    refresh();
  }
  function leave() {
    running = false;
    info = null;
    speechActive = false;
    narrationByFollow = false;
    followPauseUntil = 0;
    stopLoop();
    refresh();
  }
  function speechStarted() {
    speechActive = true;
    narrationByFollow = expectFollowSpeech;
    followPauseUntil = 0;
    if (running && prefs.flip) flipAt = performance.now() + 3600000; // wait for end
    startLoop(); // sentence-following scroll runs even if auto is off
    refresh();
  }
  function speechEnded() {
    var wasActive = speechActive;
    speechActive = false;
    narrationByFollow = false;
    followPauseUntil = 0;
    if (running && prefs.flip && wasActive && !isLast()) {
      waiveScroll = true;
      flipAt = performance.now() + 800;
      startLoop();
    } else if (running) {
      startLoop(); // teleprompter resumes where narration left off
    }
    refresh();
  }
  function speechStoppedManual() {
    speechActive = false;
    narrationByFollow = false;
    followPauseUntil = 0;
    if (running) pause();
    else refresh();
  }

  /* ---------------- user controls + manual-interaction pause ---------------- */

  document.addEventListener("click", function (e) {
    var t = e.target;
    if (!t.closest) return;
    var playBtn = t.closest("[data-auto-play]");
    if (playBtn) { running ? pause() : play(); return; }
    var toggle = t.closest("[data-auto-toggle]");
    if (toggle) {
      var key = toggle.getAttribute("data-auto-toggle");
      prefs[key] = !prefs[key];
      if (key === "follow") followArmed = prefs.follow;
      if (key === "follow" && prefs.follow) prefs.flip = true;
      // Silent modes never produce voice: choosing 捲動 or 翻頁 means
      // hands-free silent reading, so it clears any remembered 跟讀.
      // Sound starts only when the reader explicitly turns 跟讀 on
      // (or presses read-aloud by hand).
      if ((key === "scroll" || key === "flip") && prefs[key]) {
        prefs.follow = false; followArmed = false;
      }
      if (key === "flip" && !prefs.flip) { prefs.follow = false; followArmed = false; }
      savePrefs();
      if (prefs[key] && info) play();          // turning a feature on starts it
      else if (running) { schedulePage(); }    // re-time with new settings
      refresh();
      return;
    }
    if (t.closest(".auto-controls")) return;
    // Starting whole-page read-aloud by hand: let auto-flip wait for it
    // (speechStarted/speechEnded handle the turn) instead of pausing.
    if (t.closest("#btn-play-all, #btn-read-page")) return;
    if (running && t.closest("#reader-main, .pagenav, #btn-prev, #btn-next, " +
        "#btn-start, #btn-vocab, #btn-again, #btn-back, #btn-shelf, #btn-stop, " +
        "#popover-root, a[href=\"#/\"]")) {
      pause();
    }
  }, true);

  document.addEventListener("change", function (e) {
    var sel = e.target.closest && e.target.closest("[data-auto-speed]");
    if (!sel) return;
    prefs.speed = sel.value;
    savePrefs();
    if (running && !speechActive) {
      // Keep elapsed progress, re-time the remainder at the new pace.
      flipAt = pageStart + estimateMs();
      if (flipAt < performance.now() + 600) flipAt = performance.now() + 600;
    }
    refresh();
  });

  // Manual scrolling during narration pauses only the sentence
  // following — the narration keeps playing and following resumes
  // after a few idle seconds. Without narration, manual scrolling /
  // swiping / arrow keys pause auto mode as before.
  function manualScroll() {
    if (performance.now() < playGraceUntil) return;
    if (speechActive) followPauseUntil = performance.now() + 4000;
    else if (running) pause();
  }
  window.addEventListener("wheel", manualScroll, { passive: true });
  window.addEventListener("touchmove", manualScroll, { passive: true });
  document.addEventListener("keydown", function (e) {
    if (e.key === "ArrowRight" || e.key === "ArrowLeft" ||
        e.key === "PageDown" || e.key === "PageUp" || e.key === " ") {
      if (speechActive && (e.key === " " || e.key === "PageDown" ||
          e.key === "PageUp")) manualScroll();
      else if (running) pause();
    }
  }, true);
  document.addEventListener("visibilitychange", function () {
    if (document.hidden && running) pause();
  });

  window.AutoRead = {
    controlsHtml: controlsHtml,
    setHooks: function (h) { hooks = h || hooks; },
    pageChanged: pageChanged,
    leave: leave,
    pause: pause,
    speechStarted: speechStarted,
    speechEnded: speechEnded,
    speechStoppedManual: speechStoppedManual
  };
})();
