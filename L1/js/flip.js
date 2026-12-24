/* Page-flip animation + synthesized paper sound, shared by the three
   iVocab picture-book sites (L1, L2, Junior 2000). No external assets:
   the rustle is generated with WebAudio noise, so there is no audio file
   to load and no licensing issue.

   Usage:
     PageFlip.turn({ container: el, direction: 1|-1, quiet: bool,
                     swap: function () { render new page } });
     PageFlip.soundButtonHtml("chip")  -> mute toggle button markup
   direction 1 = next page (page turns to the left, pivoting on its left
   edge like a book spine); -1 = previous page (page swings back in from
   the left). The swap callback runs immediately so the new page sits
   underneath while the old page (next) or the incoming page (prev)
   rotates over it. Sound only plays inside this user-gesture call. */
(function () {
  "use strict";

  var SOUND_KEY = "ivocab-flip-sound";
  var animating = null; // current overlay element, if any
  var audioCtx = null;

  function soundOn() {
    try { return localStorage.getItem(SOUND_KEY) !== "0"; }
    catch (e) { return true; }
  }
  function setSound(on) {
    try { localStorage.setItem(SOUND_KEY, on ? "1" : "0"); } catch (e) {}
    refreshButtons();
  }
  function refreshButtons() {
    var on = soundOn();
    document.querySelectorAll("[data-flip-sound]").forEach(function (btn) {
      btn.setAttribute("aria-pressed", String(on));
      btn.textContent = on ? "🔊 翻頁聲：開" : "🔇 翻頁聲：關";
    });
  }
  function soundButtonHtml(cls) {
    var on = soundOn();
    return '<button type="button" class="' + (cls || "btn") +
      '" data-flip-sound aria-pressed="' + on + '" title="翻頁音效開關">' +
      (on ? "🔊 翻頁聲：開" : "🔇 翻頁聲：關") + "</button>";
  }
  document.addEventListener("click", function (e) {
    var btn = e.target.closest && e.target.closest("[data-flip-sound]");
    if (btn) setSound(!soundOn());
  });

  /* Paper rustle: filtered noise with a sweeping band-pass, like a sheet
     sliding and settling. quiet=true (read-aloud was playing) drops the
     volume so the flip never talks over the narration. */
  function playRustle(quiet) {
    if (!soundOn()) return;
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!audioCtx) audioCtx = new AC();
      if (audioCtx.state === "suspended") audioCtx.resume();
      var ctx = audioCtx;
      var dur = 0.55;
      var t0 = ctx.currentTime;
      var buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * dur), ctx.sampleRate);
      var data = buffer.getChannelData(0);
      var last = 0;
      for (var i = 0; i < data.length; i++) {
        // Slightly pink-ish noise reads more like paper than white hiss.
        var white = Math.random() * 2 - 1;
        last = last * 0.55 + white * 0.45;
        data[i] = last * 1.6;
      }
      var src = ctx.createBufferSource();
      src.buffer = buffer;
      var band = ctx.createBiquadFilter();
      band.type = "bandpass";
      band.Q.value = 0.9;
      band.frequency.setValueAtTime(500, t0);
      band.frequency.exponentialRampToValueAtTime(2100, t0 + dur * 0.45);
      band.frequency.exponentialRampToValueAtTime(650, t0 + dur);
      var low = ctx.createBiquadFilter();
      low.type = "lowpass";
      low.frequency.value = 4200;
      var gain = ctx.createGain();
      var peak = quiet ? 0.045 : 0.16;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(peak, t0 + 0.09);
      gain.gain.exponentialRampToValueAtTime(peak * 0.55, t0 + dur * 0.55);
      gain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(band); band.connect(low); low.connect(gain);
      gain.connect(ctx.destination);
      src.start(t0);
      src.stop(t0 + dur + 0.05);
    } catch (e) { /* audio unavailable: flip silently */ }
  }

  function reducedMotion() {
    return window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  // Snapshot the visible part of a page element as a fixed overlay sheet.
  function snapshot(el) {
    var rect = el.getBoundingClientRect();
    var top = Math.max(rect.top, 0);
    var height = Math.min(rect.height - (top - rect.top),
      window.innerHeight - top);
    if (rect.width < 40 || height < 40) return null;
    var sheet = document.createElement("div");
    // Opening/closing the hardcover board turns slower and heavier
    // than a parchment page (see .flip-cover in flip.css/parchment.css).
    sheet.className = "flip-sheet" +
      (el.querySelector(".cover-slide") ? " flip-cover" : "");
    sheet.setAttribute("aria-hidden", "true");
    var inner = document.createElement("div");
    inner.className = "flip-sheet-inner";
    inner.style.width = rect.width + "px";
    inner.style.marginTop = (-(top - rect.top)) + "px";
    inner.innerHTML = el.innerHTML;
    // Strip ids in the clone so nothing duplicates live controls.
    inner.querySelectorAll("[id]").forEach(function (n) { n.removeAttribute("id"); });
    var shade = document.createElement("div");
    shade.className = "flip-shade";
    sheet.appendChild(inner);
    sheet.appendChild(shade);
    sheet.style.left = rect.left + "px";
    sheet.style.top = top + "px";
    sheet.style.width = rect.width + "px";
    sheet.style.height = height + "px";
    // Match the page background (parchment layers included) so the sheet
    // reads as the same paper, not glass.
    var cs = window.getComputedStyle(el);
    sheet.style.backgroundColor = cs.backgroundColor;
    sheet.style.backgroundImage = cs.backgroundImage;
    sheet.style.color = cs.color;
    inner.style.padding = cs.padding;
    return sheet;
  }

  function turn(opts) {
    var container = opts.container;
    var direction = opts.direction < 0 ? -1 : 1;
    if (!container || reducedMotion()) { opts.swap(); return; }
    if (animating) { // rapid paging: finish instantly, never queue up lag
      animating.remove();
      animating = null;
    }
    playRustle(!!opts.quiet);

    var sheet = null;
    if (direction > 0) {
      sheet = snapshot(container); // old page flips away to the left
      opts.swap();
    } else {
      opts.swap();
      var fresh = document.getElementById(container.id) || container;
      sheet = snapshot(fresh); // incoming page swings in from the left
    }
    if (!sheet) return;
    sheet.classList.add(direction > 0 ? "flip-next" : "flip-prev");
    document.body.appendChild(sheet);
    animating = sheet;
    var done = function () {
      if (animating === sheet) animating = null;
      sheet.remove();
    };
    sheet.addEventListener("animationend", done);
    setTimeout(done, 1250); // safety net if animationend is missed
  }

  window.PageFlip = {
    turn: turn,
    soundButtonHtml: soundButtonHtml,
    refreshButtons: refreshButtons
  };
})();
