/* iVocab Reader Level 2 — static reader (no server, no build step).
   Feature port of the Muse space preview:
   - bookshelf with search + per-story progress (localStorage)
   - reader: cover -> pages -> vocabulary list
   - English text with per-sentence Traditional Chinese toggle
   - browser speechSynthesis (en-US): whole page, single sentence, word,
     stop, slower speed, current-sentence highlight
   - vocabulary highlighting at the POS-checked positions recorded in each
     entry's marks[] (only the first occurrence matching the listed part of
     speech); tap a word for its part of speech / Chinese meaning / pronunciation
   Story data loads from data/story-XX.json; when fetch() is unavailable
   (e.g. file://), the generated js/data-fallback.js copy is used instead. */
(function () {
  "use strict";

  var BOOK = { titleEn: "iVocab Reader Level 2", titleZh: "初二英文繪本", totalStories: 50 };
  var CATALOG = window.IVOCAB_CATALOG || [];
  var CATALOG_BY_UNIT = {};
  CATALOG.forEach(function (c) { CATALOG_BY_UNIT[c.unit] = c; });

  /* ---------------- vocabulary marks (POS-checked positions) ---------------- */

  // Each vocabulary entry carries marks[]: the exact occurrences in the story
  // where the word is used with the part of speech listed for that entry
  // ({page, sentence, token, form, occurrence}; page is 1-based, sentence and
  // token are 0-based within the page / sentence). Only those positions are
  // highlighted, so e.g. Unit 31 "absent himself" (verb) is marked for the verb entry
  // but the adjective "was absent" is marked for the adjective entry. Entries with marks: [] stay in the vocabulary list unmarked, and
  // same-word entries with different parts of speech are told apart by their
  // own marks. Tokenising must treat the curly apostrophe as an apostrophe,
  // matching how the token indexes were counted.
  function buildVocabByN(story) {
    var map = {};
    story.vocabulary.forEach(function (v) { map[v.n] = v; });
    return map;
  }

  function buildMarkIndex(story) {
    var index = {};
    story.vocabulary.forEach(function (v) {
      (v.marks || []).forEach(function (mk) {
        index[mk.page + "|" + mk.sentence + "|" + mk.token] = { vocab: v, form: mk.form };
      });
    });
    return index;
  }

  // Splits a sentence into plain / vocabulary parts using the mark index.
  function splitSentence(markIndex, pageNo, sentenceIdx, en) {
    var parts = [];
    var re = /[A-Za-zÀ-ÖØ-öø-ÿ]+(?:['\u2019][A-Za-zÀ-ÖØ-öø-ÿ]+)?/g;
    var last = 0, tokenIdx = 0, m;
    while ((m = re.exec(en)) !== null) {
      if (m.index > last) parts.push({ text: en.slice(last, m.index) });
      var hit = markIndex[pageNo + "|" + sentenceIdx + "|" + tokenIdx];
      var vocab = undefined;
      if (hit) {
        // Guard against stale marks after a text edit: never mark a token
        // whose form no longer matches the recorded one.
        var tokLower = m[0].replace(/\u2019/g, "'").toLowerCase();
        var formLower = String(hit.form).toLowerCase();
        if (tokLower === formLower || tokLower === formLower + "'s") {
          vocab = hit.vocab;
        } else if (window.console && console.warn) {
          console.warn("Vocabulary mark mismatch at page " + pageNo +
            ", sentence " + sentenceIdx + ", token " + tokenIdx +
            ": expected \"" + hit.form + "\", found \"" + m[0] + "\"");
        }
      }
      parts.push({ text: m[0], vocab: vocab });
      last = m.index + m[0].length;
      tokenIdx += 1;
    }
    if (last < en.length) parts.push({ text: en.slice(last) });
    return parts;
  }

  /* ---------------- speech ---------------- */

  var SPEECH_OK = "speechSynthesis" in window && typeof SpeechSynthesisUtterance !== "undefined";
  var speechSession = 0;
  var speakingIdx = null;   // index within the current page's sentences
  var playingAll = false;

  function pickVoice() {
    var voices = window.speechSynthesis.getVoices();
    for (var i = 0; i < voices.length; i++) if (voices[i].lang === "en-US") return voices[i];
    for (var j = 0; j < voices.length; j++) if (voices[j].lang.indexOf("en") === 0) return voices[j];
    return null;
  }
  if (SPEECH_OK) {
    pickVoice();
    window.speechSynthesis.addEventListener("voiceschanged", pickVoice);
  }

  function isSlow() { return localStorage.getItem("pb-slow") === "1"; }

  function stopSpeech() {
    speechSession += 1;
    if (SPEECH_OK) window.speechSynthesis.cancel();
    speakingIdx = null;
    playingAll = false;
    refreshSpeechUI();
  }

  // texts: array of English strings; highlightFrom: sentence index of texts[0]
  // on the current page (so single-sentence playback highlights that sentence).
  function speakList(texts, highlightFrom, all) {
    if (!SPEECH_OK || texts.length === 0) return;
    var session = ++speechSession;
    window.speechSynthesis.cancel();
    playingAll = all;
    if (window.AutoRead) {
      // Whole-page narration: AutoRead follow-scrolls with the spoken
      // sentence. Single-sentence playback replaces it, so stop that.
      if (all) AutoRead.speechStarted();
      else AutoRead.speechStoppedManual();
    }
    var rate = isSlow() ? 0.75 : 1;
    var step = function (idx) {
      if (speechSession !== session) return;
      if (idx >= texts.length) {
        speakingIdx = null; playingAll = false; refreshSpeechUI();
        if (all && window.AutoRead) AutoRead.speechEnded();
        return;
      }
      speakingIdx = highlightFrom + idx;
      refreshSpeechUI();
      var utter = new SpeechSynthesisUtterance(texts[idx]);
      utter.lang = "en-US";
      utter.rate = rate;
      var voice = pickVoice();
      if (voice) utter.voice = voice;
      utter.onend = function () { step(idx + 1); };
      utter.onerror = function () {
        if (speechSession === session) {
          speakingIdx = null; playingAll = false; refreshSpeechUI();
          if (all && window.AutoRead) AutoRead.speechEnded();
        }
      };
      window.speechSynthesis.speak(utter);
    };
    step(0);
  }

  function speakWord(word) {
    if (!SPEECH_OK) return;
    if (window.AutoRead) AutoRead.speechStoppedManual();
    speechSession += 1;
    window.speechSynthesis.cancel();
    speakingIdx = null; playingAll = false; refreshSpeechUI();
    var utter = new SpeechSynthesisUtterance(word);
    utter.lang = "en-US";
    utter.rate = isSlow() ? 0.75 : 0.9;
    var voice = pickVoice();
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
  }

  // Example sentences: strip bracketed notes and markup symbols before
  // speaking; digits and normal punctuation are read as-is.
  function cleanExampleText(text) {
    return String(text || "")
      .replace(/\([^)]*\)/g, " ")
      .replace(/\[[^\]]*\]/g, " ")
      .replace(/[\/\\|*_#~^<>{}]/g, " ")
      .replace(/\s+([,.!?;:])/g, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }

  // Read one example sentence aloud. Replaces any current narration
  // (stops story read-aloud / follow-read first), like speakWord.
  function speakExample(text) {
    if (!SPEECH_OK) return;
    var clean = cleanExampleText(text);
    if (!clean) return;
    if (window.AutoRead) AutoRead.speechStoppedManual();
    speechSession += 1;
    window.speechSynthesis.cancel();
    speakingIdx = null; playingAll = false; refreshSpeechUI();
    var utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "en-US";
    utter.rate = isSlow() ? 0.75 : 1;
    var voice = pickVoice();
    if (voice) utter.voice = voice;
    window.speechSynthesis.speak(utter);
  }

  /* ---------------- progress (localStorage) ---------------- */

  var PROGRESS_KEY = "ivocab-l2-progress-v1";
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveProgress(unit, lastPage, finished) {
    var all = loadProgress();
    all[unit] = { lastPage: lastPage, finished: finished, updatedAt: new Date().toISOString() };
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(all)); } catch (e) { /* private mode */ }
  }
  function doneSlideOf(story) { return story.pages.length + 1; }
  function lastSlideOf(story) { return story.pages.length + 2; }
  function progressLabel(p, meta) {
    if (!p) return "尚未開始";
    if (p.finished) return "已讀完";
    if (p.lastPage === 0) return "讀到封面";
    if (p.lastPage >= meta.pageCount + 1) return "讀到生詞表";
    return "讀到第 " + p.lastPage + " 頁";
  }

  /* ---------------- helpers ---------------- */

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function pad2(n) { return (n < 10 ? "0" : "") + n; }
  function coverSrc(unit) { return "images/story-" + pad2(unit) + "/cover.webp"; }
  function pageSrc(unit, page) { return "images/story-" + pad2(unit) + "/p" + page + ".webp"; }
  function quizUrl(unit) { return "https://ducj-creator.github.io/iVocab-Readers/L2.html?unit=" + unit; }
  function courseUrl(unit) { return "https://ducj-creator.github.io/iVocab-Self-Practice/L2ss.html?unit=" + unit; }

  var ICON_SEARCH = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"></circle><path d="m21 21-4.3-4.3"></path></svg>';
  var ICON_BOOK = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"></path><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"></path></svg>';
  var ICON_CHECK = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>';
  var ICON_VOL = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M11 5 6 9H2v6h4l5 4V5Z"></path><path d="M15.54 8.46a5 5 0 0 1 0 7.07"></path><path d="M19.07 4.93a10 10 0 0 1 0 14.14"></path></svg>';
  var ICON_PLAY = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"></polygon></svg>';
  var ICON_STOP = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"></rect></svg>';
  var ICON_X = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"></path><path d="m6 6 12 12"></path></svg>';
  var ICON_LEFT = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6"></path></svg>';
  var ICON_RIGHT = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m9 18 6-6-6-6"></path></svg>';

  var app = document.getElementById("app");
  var popoverRoot = document.getElementById("popover-root");

  /* ---------------- story loading ---------------- */

  var storyCache = {};
  function loadStory(unit) {
    if (storyCache[unit]) return Promise.resolve(storyCache[unit]);
    var url = "data/story-" + pad2(unit) + ".json?v=4";
    var fromFallback = function () {
      var s = (window.IVOCAB_STORIES || {})[unit];
      if (!s) throw new Error("找不到故事資料");
      storyCache[unit] = s;
      return s;
    };
    if (window.location.protocol === "file:") {
      return Promise.resolve().then(fromFallback);
    }
    return fetch(url)
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (json) {
        var raw = json.story || json;
        var s = {
          unit: raw.unit, code: raw.code,
          titleEn: raw.title_en, titleZh: raw.title_zh,
          pages: raw.pages.map(function (p) { return { page: p.page, sentences: p.sentences }; }),
          vocabulary: raw.vocabulary
        };
        storyCache[unit] = s;
        return s;
      })
      .catch(fromFallback);
  }

  /* ---------------- bookshelf ---------------- */

  var shelfQuery = "";
  var tocOpen = false;
  function matchesQuery(meta) {
    var q = shelfQuery.trim().toLowerCase();
    if (q === "") return true;
    return meta.titleEn.toLowerCase().indexOf(q) !== -1 ||
      String(meta.unit).indexOf(q) !== -1 ||
      ("unit " + meta.unit).indexOf(q) !== -1 ||
      meta.titleZh.indexOf(shelfQuery.trim()) !== -1;
  }

  function renderShelf() {
    closePopover();
    var progress = loadProgress();
    var cards = CATALOG.filter(function (m) { return m.available !== false && matchesQuery(m); }).map(function (meta) {
      var p = progress[meta.unit];
      var label = progressLabel(p, meta);
      var resume = p && !p.finished && p.lastPage > 0;
      return '<article class="card">' +
        '<img src="' + coverSrc(meta.unit) + '" alt="《' + esc(meta.titleEn) + '》封面插圖" loading="lazy">' +
        '<div class="card-body"><div class="badges">' +
        '<span class="badge badge-unit">Unit ' + meta.unit + " · " + esc(meta.code) + "</span>" +
        '<span class="badge badge-soft">' + esc(label) + "</span>" +
        (p && p.finished ? '<span class="badge badge-done">' + ICON_CHECK + " 完成</span>" : "") +
        "</div>" +
        "<h2>" + esc(meta.titleEn) + "</h2>" +
        '<p class="zh">' + esc(meta.titleZh) + "</p>" +
        '<p class="meta">' + meta.pageCount + " 頁繪本 · " + meta.vocabCount + " 個生詞 · 點句子或生詞都可以聽發音</p>" +
        '<button type="button" class="btn-read" data-open="' + meta.unit + '">' + ICON_BOOK +
        (resume ? "繼續閱讀（" + esc(label) + "）" : "開始閱讀") + "</button>" +
        "</div></article>";
    }).join("");
    var rows = CATALOG.filter(matchesQuery).map(function (meta) {
      var p = progress[meta.unit];
      var label = progressLabel(p, meta);
      if (meta.available === false) {
        return '<li><button type="button" disabled aria-disabled="true">' +
          '<span class="unit">Unit ' + meta.unit + "</span>" +
          '<span class="titles"><span class="en">' + esc(meta.titleEn) + "</span>" +
          '<span class="sub">' + esc(meta.titleZh) + "</span></span>" +
          '<span class="tag tag-soon">製作中</span></button></li>';
      }
      return '<li><button type="button" data-open="' + meta.unit + '">' +
        '<span class="unit">Unit ' + meta.unit + "</span>" +
        '<span class="titles"><span class="en">' + esc(meta.titleEn) + "</span>" +
        '<span class="sub">' + esc(meta.titleZh) + " · " + esc(label) + "</span></span>" +
        '<span class="tag">可閱讀</span></button></li>';
    }).join("");
    var anyMatch = CATALOG.some(matchesQuery);
    var doneCount = CATALOG.filter(function (m) { var pp = progress[m.unit]; return pp && pp.finished; }).length;
    app.innerHTML =
      '<main class="wrap">' +
      '<header class="shelf-head"><p class="eyebrow">縱覽人間世 · To Explore the World</p><h1>' + esc(BOOK.titleZh) + "</h1>" +
      "<p>" + esc(BOOK.titleEn) + " · 共 " + BOOK.totalStories + " 個故事 · 英文＋中文＋朗讀</p>" +
      '<p class="tagline">把世界化作一張可展開的地圖，看見文化與生活的多種樣貌。Explore the many ways people, cultures, and communities shape our world.</p><p class="progress-summary">已讀完 ' + doneCount + " / " + CATALOG.length + " 個故事</p></header>" +
      '<div class="search-box">' + ICON_SEARCH +
      '<input type="search" id="search" aria-label="搜尋故事" placeholder="搜尋故事標題或單元編號…" value="' + esc(shelfQuery) + '"></div>' +
      '<div class="toc-bar"><button type="button" id="toc-toggle" class="toc-toggle" aria-expanded="' + tocOpen + '" aria-controls="toc-drawer">☰ 目錄</button></div>' +
      '<section id="toc-drawer" class="toc-drawer" aria-label="目錄"' + (tocOpen ? "" : " hidden") + '>' +
      '<ul class="story-list">' + rows + "</ul>" +
      (!anyMatch && shelfQuery.trim() !== "" ? '<p class="empty-note">找不到符合的故事。</p>' : "") +
      "</section>" +
      '<section aria-label="故事封面"><div class="card-grid">' + cards + "</div></section>" +
      '<footer class="site">看得更近，走得更遠。Look closer. Travel further.<br>iVocab Reader Level 2 · Tr. Shirley Du 杜老師 · 線上閱讀，尊重版權</footer>' +
      "</main>";
    var input = document.getElementById("search");
    input.addEventListener("input", function () {
      shelfQuery = input.value;
      var pos = input.selectionStart;
      renderShelf();
      var again = document.getElementById("search");
      again.focus();
      try { again.setSelectionRange(pos, pos); } catch (e) { /* noop */ }
    });
    var tocBtn = document.getElementById("toc-toggle");
    tocBtn.addEventListener("click", function () {
      tocOpen = !tocOpen;
      document.getElementById("toc-drawer").hidden = !tocOpen;
      tocBtn.setAttribute("aria-expanded", tocOpen);
    });
    app.querySelectorAll("[data-open]").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var unit = Number(btn.getAttribute("data-open"));
        var p = loadProgress()[unit];
        var meta = CATALOG_BY_UNIT[unit];
        var slide = p && !p.finished ? Math.min(p.lastPage, meta.pageCount + 1) : 0;
        openReader(unit, slide);
      });
    });
  }

  /* ---------------- reader ---------------- */

  var current = null; // { story, slide, vocabByN, markIndex, alreadyFinished }

  function openReader(unit, slide) {
    loadStory(unit).then(function (story) {
      var p = loadProgress()[unit];
      current = {
        story: story,
        slide: slide,
        vocabByN: buildVocabByN(story),
        markIndex: buildMarkIndex(story),
        alreadyFinished: !!(p && p.finished)
      };
      try { history.replaceState(null, "", "#story-" + unit); } catch (e) { /* file:// */ }
      renderReader();
      window.scrollTo(0, 0);
    }).catch(function () {
      app.innerHTML = '<main class="wrap"><p class="empty-note">故事資料載入失敗，請重新整理頁面再試一次。</p></main>';
    });
  }

  function exitReader() {
    if (window.AutoRead) AutoRead.leave();
    stopSpeech();
    closePopover();
    current = null;
    try { history.replaceState(null, "", window.location.pathname + window.location.search); } catch (e) { /* noop */ }
    renderShelf();
    window.scrollTo(0, 0);
  }

  function goTo(next) {
    if (!current) return;
    var LAST = lastSlideOf(current.story);
    var clamped = Math.max(0, Math.min(LAST, next));
    if (clamped === current.slide) return;
    var direction = clamped > current.slide ? 1 : -1;
    var wasSpeaking = playingAll || speakingIdx !== null;
    stopSpeech();
    closePopover();
    current.slide = clamped;
    saveProgress(current.story.unit, clamped, current.alreadyFinished || clamped >= doneSlideOf(current.story));
    if (clamped >= doneSlideOf(current.story)) current.alreadyFinished = true;
    var swap = function () { renderReader(); window.scrollTo(0, 0); };
    if (window.PageFlip) {
      PageFlip.turn({
        container: document.getElementById("reader-main"),
        direction: direction, quiet: wasSpeaking, swap: swap
      });
    } else swap();
  }

  function showZh() { return localStorage.getItem("pb-show-zh") !== "0"; }

  function refreshSpeechUI() {
    if (!current) return;
    document.querySelectorAll(".sentence").forEach(function (el) {
      var idx = Number(el.getAttribute("data-idx"));
      el.classList.toggle("speaking", speakingIdx === idx);
    });
    var playBtn = document.getElementById("btn-play-all");
    if (playBtn) {
      playBtn.innerHTML = (playingAll ? ICON_STOP + "停止" : ICON_PLAY + "朗讀整頁");
      playBtn.setAttribute("aria-label", playingAll ? "停止朗讀" : "朗讀整頁");
    }
    if (speakingIdx !== null && !playingAll) {
      // Single-sentence playback only: whole-page narration is
      // follow-scrolled smoothly by AutoRead, and scrollIntoView
      // jumps would fight it.
      var el = document.getElementById("sentence-" + current.slide + "-" + speakingIdx);
      if (el) el.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  }

  function openPopover(vocab) {
    popoverRoot.innerHTML =
      '<div class="popover-wrap"><div class="popover">' +
      '<div class="info"><p class="word">' + esc(vocab.word) +
      ' <span class="pos">' + esc(vocab.pos) + "</span></p>" +
      '<p class="zh">' + esc(vocab.zh) + "</p>" +
      (vocab.example_en ? '<div class="example-row"><p class="example">' + esc(vocab.example_en) + "</p>" +
        (SPEECH_OK ? '<button type="button" class="btn-ex-speak" id="pop-ex-speak" aria-label="朗讀例句">' + ICON_VOL + "</button>" : "") + "</div>" : "") +
      (vocab.example_zh ? '<p class="example-zh">' + esc(vocab.example_zh) + "</p>" : "") +
      "</div>" +
      (SPEECH_OK ? '<button type="button" class="round play" id="pop-speak" aria-label="播放 ' + esc(vocab.word) + ' 的發音">' + ICON_VOL + "</button>" : "") +
      '<button type="button" class="round close" id="pop-close" aria-label="關閉生詞說明">' + ICON_X + "</button>" +
      "</div></div>";
    var speak = document.getElementById("pop-speak");
    if (speak) speak.addEventListener("click", function () { speakWord(vocab.word); });
    var exSpeak = document.getElementById("pop-ex-speak");
    if (exSpeak) exSpeak.addEventListener("click", function (e) {
      e.stopPropagation(); speakExample(vocab.example_en);
    });
    document.getElementById("pop-close").addEventListener("click", closePopover);
  }
  function closePopover() { popoverRoot.innerHTML = ""; }

  function renderReader() {
    if (!current) return;
    var story = current.story;
    var slide = current.slide;
    var pageCount = story.pages.length;
    var LAST = lastSlideOf(story);
    var zh = showZh();
    var slow = isSlow();
    var slideLabel = slide === 0 ? "封面" : slide === LAST ? "生詞表" : slide === doneSlideOf(story) ? "讀完了" : "第 " + slide + " 頁，共 " + pageCount + " 頁";
    var page = slide >= 1 && slide <= pageCount ? story.pages[slide - 1] : null;

    var body = "";
    if (slide === 0) {
      body = '<div class="cover-slide">' +
        '<img src="' + coverSrc(story.unit) + '" alt="《' + esc(story.titleEn) + '》封面插圖">' +
        '<p class="kicker">Unit ' + story.unit + " · " + esc(story.code) + " · " + esc(BOOK.titleEn) + "</p>" +
        "<h2>" + esc(story.titleEn) + "</h2>" +
        '<p class="zh">' + esc(story.titleZh) + "</p>" +
        '<button type="button" class="btn-start" id="btn-start">' + ICON_BOOK + "開始閱讀</button>" +
        '<p class="quiz-link"><a href="' + courseUrl(story.unit) + '" target="_blank" rel="noopener">社會科學課程（L2U' + story.unit + "）</a></p>" +
        "</div>";
    } else if (page) {
      var seenVocab = {};
      story.pages.slice(0, slide - 1).forEach(function (pg) {
        pg.sentences.forEach(function (sn, snIdx) {
          splitSentence(current.markIndex, pg.page, snIdx, sn.en).forEach(function (pt) {
            if (pt.vocab) seenVocab[pt.vocab.n] = true;
          });
        });
      });
      var sentences = page.sentences.map(function (sentence, idx) {
        var parts = splitSentence(current.markIndex, page.page, idx, sentence.en).map(function (part) {
          if (part.vocab) {
            var sup = "";
            if (!seenVocab[part.vocab.n]) { seenVocab[part.vocab.n] = true; sup = '<sup class="vocab-n">' + part.vocab.n + "</sup>"; }
            return '<button type="button" class="vocab-word" data-vocab-n="' + part.vocab.n +
              '" aria-label="生詞 ' + part.vocab.n + " " + esc(part.vocab.word) + "，" + esc(part.vocab.pos) + " " + esc(part.vocab.zh) + '">' +
              esc(part.text) + sup + "</button>";
          }
          return "<span>" + esc(part.text) + "</span>";
        }).join("");
        return '<div class="sentence" data-idx="' + idx + '" id="sentence-' + slide + "-" + idx + '">' +
          '<div class="sentence-row">' +
          (SPEECH_OK ? '<button type="button" class="btn-speak" data-speak="' + idx + '" aria-label="朗讀第 ' + (idx + 1) + ' 句">' + ICON_VOL + "</button>" : "") +
          '<p class="sentence-text" data-speak="' + idx + '">' + parts + "</p></div>" +
          (zh ? '<p class="sentence-zh">' + esc(sentence.zh) + "</p>" : "") +
          "</div>";
      }).join("");
      body = "<article>" +
        '<img class="page-img" src="' + pageSrc(story.unit, slide) + '" alt="《' + esc(story.titleEn) + "》第 " + slide + ' 頁插圖">' +
        '<div class="sentences">' + sentences + "</div>" +
        '<p class="hint">點句子可以聽單句朗讀 · 點有底線的生詞看中文意思，右上角數字對應生詞表編號</p></article>';
    } else if (slide === doneSlideOf(story)) {
      body = '<section aria-label="讀完故事"><div class="done-box"><p>' + ICON_CHECK + " 你讀完這個故事了！</p>" +
        '<div class="done-actions"><button type="button" class="ghost" id="btn-again">再看一次封面</button>' +
        '<button type="button" class="solid" id="btn-shelf">回到書架</button></div>' +
        '<p class="quiz-link"><a href="' + courseUrl(story.unit) + '" target="_blank" rel="noopener">進入社會科學課程（L2U' + story.unit + "）</a></p>" +
        '<p class="quiz-link"><a href="' + quizUrl(story.unit) + '" target="_blank" rel="noopener">完成閱讀理解測驗（Unit ' + story.unit + "）</a></p>" +
        "<p class='quiz-link'><button type='button' class='solid' id='btn-storychart'>📝 Story Chart 故事圖表</button></p></div></section>";
    } else if (slide === LAST) {
      var items = story.vocabulary.map(function (v) {
        return '<li><button type="button" class="vocab-main" data-vocab-word="' + esc(v.word) + '" aria-label="播放生詞 ' + esc(v.word) + ' 的發音">' +
          '<span class="n">' + v.n + '</span><span class="w">' +
          '<span class="word">' + esc(v.word) + '</span> <span class="pos">' + esc(v.pos) + "</span>" +
          '<span class="zh">' + esc(v.zh) + "</span>" +
          "</span>" + ICON_VOL + "</button>" +
          (v.example_en || v.example_zh ? '<div class="example-block">' +
            (v.example_en ? '<div class="example-row"><span class="example">' + esc(v.example_en) + "</span>" +
              (SPEECH_OK ? '<button type="button" class="btn-ex-speak" data-ex-n="' + v.n + '" aria-label="朗讀 ' + esc(v.word) + ' 的例句">' + ICON_VOL + "</button>" : "") + "</div>" : "") +
            (v.example_zh ? '<span class="example-zh">' + esc(v.example_zh) + "</span>" : "") +
            "</div>" : "") +
          "</li>";
      }).join("");
      body = '<section aria-label="本課生詞"><h2 style="font-family:var(--font-story);font-size:1.5rem;margin:0">本課生詞</h2>' +
        '<p style="margin:.25rem 0 0;font-size:.875rem;color:var(--dim)">Unit ' + story.unit + " · 共 " + story.vocabulary.length + " 個生詞 · 點單字聽發音 · 點例句旁的喇叭聽例句</p>" +
        '<ul class="vocab-list">' + items + "</ul>" +
        '<div class="done-box">' +
        '<div class="done-actions"><button type="button" class="ghost" id="btn-again">再看一次封面</button>' +
        '<button type="button" class="solid" id="btn-shelf">回到書架</button></div></div></section>';
    }

    app.innerHTML =
      '<div class="reader">' +
      '<div class="topbar"><div class="topbar-row">' +
      '<button type="button" class="btn-back" id="btn-back">' + ICON_LEFT + "書架</button>" +
      '<div class="topbar-title"><p class="t">' + esc(story.titleEn) + '</p><p class="s">' + esc(slideLabel) + "</p></div>" +
      '<span class="topbar-count">' + (slide + 1) + " / " + (LAST + 1) + "</span></div>" +
      '<div class="controls">' +
      (page && SPEECH_OK ? '<button type="button" class="chip chip-play" id="btn-play-all" aria-label="朗讀整頁">' + ICON_PLAY + "朗讀整頁</button>" : "") +
      (page && !SPEECH_OK ? '<span class="note">此裝置的瀏覽器不支援朗讀功能</span>' : "") +
      '<button type="button" class="chip ' + (zh ? "chip-on" : "chip-off") + '" id="btn-zh" aria-pressed="' + zh + '">中文翻譯' + (zh ? "：開" : "：關") + "</button>" +
      '<button type="button" class="chip ' + (slow ? "chip-on" : "chip-off") + '" id="btn-slow" aria-pressed="' + slow + '">慢速' + (slow ? "：開" : "：關") + "</button>" +
      (window.PageFlip ? PageFlip.soundButtonHtml("chip chip-off") : "") +
      (window.AutoRead ? AutoRead.controlsHtml("chip chip-off") : "") +
      (slide !== LAST ? '<button type="button" class="chip chip-jump" id="btn-vocab">' + ICON_BOOK + "生詞表</button>" : "") +
      "</div></div>" +
      '<main class="reader-main" id="reader-main">' + body + "</main>" +
      '<nav class="pagenav" aria-label="翻頁"><div class="pagenav-row">' +
      '<button type="button" id="btn-prev" ' + (slide === 0 ? "disabled" : "") + ">" + ICON_LEFT + "上一頁</button>" +
      '<span class="dots">' + esc(slideLabel) + "</span>" +
      '<button type="button" id="btn-next" ' + (slide === LAST ? "disabled" : "") + ">下一頁" + ICON_RIGHT + "</button>" +
      "</div></nav></div>";

    // wire controls
    document.getElementById("btn-back").addEventListener("click", exitReader);
    document.getElementById("btn-prev").addEventListener("click", function () { goTo(slide - 1); });
    document.getElementById("btn-next").addEventListener("click", function () { goTo(slide + 1); });
    document.getElementById("btn-zh").addEventListener("click", function () {
      localStorage.setItem("pb-show-zh", showZh() ? "0" : "1");
      renderReader();
    });
    document.getElementById("btn-slow").addEventListener("click", function () {
      localStorage.setItem("pb-slow", isSlow() ? "0" : "1");
      if (playingAll) {
        if (window.AutoRead) AutoRead.speechStoppedManual();
        stopSpeech();
      }
      renderReader();
    });
    var vocabBtn = document.getElementById("btn-vocab");
    if (vocabBtn) vocabBtn.addEventListener("click", function () { goTo(LAST); });
    var playAll = document.getElementById("btn-play-all");
    if (playAll && page) playAll.addEventListener("click", function () {
      if (playingAll) { if (window.AutoRead) AutoRead.speechStoppedManual(); stopSpeech(); }
      else speakList(page.sentences.map(function (s) { return s.en; }), 0, true);
    });
    var start = document.getElementById("btn-start");
    if (start) start.addEventListener("click", function () { goTo(1); });
    var again = document.getElementById("btn-again");
    if (again) again.addEventListener("click", function () { goTo(0); });
    var chartBtn = document.getElementById("btn-storychart");
    if (chartBtn) chartBtn.addEventListener("click", function () {
      if (window.StoryChart) StoryChart.open({
        book: "L2", level: "Level 2", unit: "Unit " + story.unit,
        unitKey: String(story.unit), title: story.titleEn
      });
    });
    var shelf = document.getElementById("btn-shelf");
    if (shelf) shelf.addEventListener("click", exitReader);

    // sentence + vocabulary interactions (event delegation)
    var main = document.getElementById("reader-main");
    main.addEventListener("click", function (e) {
      var wordBtn = e.target.closest(".vocab-word");
      if (wordBtn) {
        e.stopPropagation();
        var entry = current.vocabByN[wordBtn.getAttribute("data-vocab-n")];
        if (entry) openPopover(entry);
        return;
      }
      var speakEl = e.target.closest("[data-speak]");
      if (speakEl && page) {
        var idx = Number(speakEl.getAttribute("data-speak"));
        speakList([page.sentences[idx].en], idx, false);
        return;
      }
      var exBtn = e.target.closest("[data-ex-n]");
      if (exBtn) {
        e.stopPropagation();
        var exEntry = current.vocabByN[exBtn.getAttribute("data-ex-n")];
        if (exEntry) speakExample(exEntry.example_en);
        return;
      }
      var vocabItem = e.target.closest("[data-vocab-word]");
      if (vocabItem) speakWord(vocabItem.getAttribute("data-vocab-word"));
    });

    // swipe to turn pages
    var touch = null;
    main.addEventListener("touchstart", function (e) {
      var t = e.touches[0];
      touch = t ? { x: t.clientX, y: t.clientY } : null;
    }, { passive: true });
    main.addEventListener("touchend", function (e) {
      if (!touch) return;
      var t = e.changedTouches[0];
      var startTouch = touch; touch = null;
      if (!t) return;
      var dx = t.clientX - startTouch.x;
      var dy = t.clientY - startTouch.y;
      if (Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.6) {
        goTo(current.slide + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });

    if (window.AutoRead) {
      var words = page
        ? page.sentences.reduce(function (n, s) {
            return n + s.en.split(/\s+/).filter(Boolean).length; }, 0)
        : (slide === 0 ? story.titleEn.split(/\s+/).length : story.vocabulary.length);
      AutoRead.pageChanged({
        key: story.unit + "-" + slide, slide: slide, last: LAST,
        words: words, canSpeak: !!page && SPEECH_OK, isContent: !!page
      });
    }
  }

  // arrow-key paging
  document.addEventListener("keydown", function (e) {
    if (!current) return;
    if (e.key === "ArrowRight") goTo(current.slide + 1);
    if (e.key === "ArrowLeft") goTo(current.slide - 1);
  });
  window.addEventListener("beforeunload", function () {
    if (SPEECH_OK) window.speechSynthesis.cancel();
  });

  if (window.AutoRead) {
    AutoRead.setHooks({
      next: function () { if (current) goTo(current.slide + 1); },
      speakPage: function () {
        if (!current || !SPEECH_OK) return false;
        var pg = current.story.pages[current.slide - 1];
        if (!pg) return false;
        speakList(pg.sentences.map(function (s) { return s.en; }), 0, true);
        return true;
      }
    });
  }

  /* ---------------- boot ---------------- */

  var hashMatch = /^#story-(\d+)$/.exec(window.location.hash || "");
  if (hashMatch && CATALOG_BY_UNIT[Number(hashMatch[1])]) {
    var unit = Number(hashMatch[1]);
    var p = loadProgress()[unit];
    var meta = CATALOG_BY_UNIT[unit];
    openReader(unit, p && !p.finished ? Math.min(p.lastPage, meta.pageCount + 1) : 0);
  } else {
    renderShelf();
  }
})();
