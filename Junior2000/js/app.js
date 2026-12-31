/* Junior 2000 — static picture-book reader (no server, no build step).
   Four books, 20 readings. English + per-sentence Traditional Chinese
   toggle + English read-aloud (en-US). Bold vocabulary words come from
   each story's marks[] (token_index counts word tokens only, punctuation
   excluded); tapping one shows its part of speech, Chinese meaning and
   the unit it belongs to. Reading progress is kept in localStorage. */
(function () {
  "use strict";

  var CATALOG = window.JUNIOR2000_CATALOG || [];
  var BY_ID = {};
  CATALOG.forEach(function (c) { BY_ID[c.id] = c; });
  var BOOKS = ["I", "II", "III", "IV"];
  var PROGRESS_KEY = "junior2000-progress";
  var ZH_KEY = "junior2000-show-zh";
  var SLOW_KEY = "junior2000-slow";
  var cache = {};
  var current = null; // {story, sentences:[{el,en}]} while reading

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
  function imgPath(id, name) { return "images/" + id + "/" + name + ".webp"; }

  /* ---------------- progress ---------------- */
  function loadProgress() {
    try { return JSON.parse(localStorage.getItem(PROGRESS_KEY) || "{}") || {}; }
    catch (e) { return {}; }
  }
  function saveProgress(id, pct, done) {
    var all = loadProgress();
    var prev = all[id] || {};
    all[id] = {
      pct: Math.max(prev.pct || 0, Math.round(pct * 100)),
      done: !!(prev.done || done)
    };
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(all)); } catch (e) {}
    return all[id];
  }
  function statusText(p) {
    if (!p || !p.pct) return '<span class="status">未讀</span>';
    if (p.done || p.pct >= 95) return '<span class="status done">✓ 已讀完</span>';
    return '<span class="status">閱讀中 ' + p.pct + '%</span>';
  }

  /* ---------------- speech (en-US) ---------------- */
  var SPEECH_OK = "speechSynthesis" in window &&
    typeof SpeechSynthesisUtterance !== "undefined";
  var speechSession = 0;
  function isSlow() { return localStorage.getItem(SLOW_KEY) === "1"; }
  function pickVoice() {
    var voices = window.speechSynthesis.getVoices(), i;
    for (i = 0; i < voices.length; i++)
      if (voices[i].lang === "en-US") return voices[i];
    for (i = 0; i < voices.length; i++)
      if (voices[i].lang.indexOf("en") === 0) return voices[i];
    return null;
  }
  if (SPEECH_OK) window.speechSynthesis.addEventListener("voiceschanged", pickVoice);

  function clearSpeaking() {
    document.querySelectorAll(".sent.speaking").forEach(function (el) {
      el.classList.remove("speaking");
    });
  }
  function stopSpeech() {
    speechSession += 1;
    if (SPEECH_OK) window.speechSynthesis.cancel();
    clearSpeaking();
  }
  // items: [{text, el}] read in order; only the English sentence text is
  // spoken, never the vocabulary markings. all=true marks whole-page
  // read-aloud so AutoRead can turn the page when narration finishes.
  function speakList(items, all) {
    if (!SPEECH_OK || !items.length) return;
    var session = ++speechSession;
    window.speechSynthesis.cancel();
    if (window.AutoRead) {
      // Whole-page narration: AutoRead follow-scrolls with the spoken
      // sentence. Single-sentence/word playback replaces it.
      if (all) AutoRead.speechStarted();
      else AutoRead.speechStoppedManual();
    }
    var step = function (idx) {
      if (speechSession !== session) return;
      clearSpeaking();
      if (idx >= items.length) {
        if (all && window.AutoRead) AutoRead.speechEnded();
        return;
      }
      var item = items[idx];
      if (item.el) {
        item.el.classList.add("speaking");
      }
      var utter = new SpeechSynthesisUtterance(item.text);
      utter.lang = "en-US";
      utter.rate = isSlow() ? 0.75 : 1;
      var voice = pickVoice();
      if (voice) utter.voice = voice;
      utter.onend = utter.onerror = function () { step(idx + 1); };
      window.speechSynthesis.speak(utter);
    };
    step(0);
  }
  function speakWord(word) {
    speakList([{ text: word, el: null }]);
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

  // Read one example sentence aloud; speakList cancels current
  // narration and stops follow-read first, like a single sentence.
  function speakExample(text) {
    var clean = cleanExampleText(text);
    if (clean) speakList([{ text: clean, el: null }]);
  }

  /* ---------------- vocabulary marks ---------------- */
  var TRIM_RE = /^[.,;:!?()\[\]{}"“”‘’—–\-…]+|[.,;:!?()\[\]{}"“”‘’—–\-…]+$/g;
  function cleanToken(t) {
    return t.replace(TRIM_RE, "").replace(/’/g, "'").toLowerCase();
  }
  // Character span [start,end) of a mark inside its sentence, or null.
  // token_index counts whitespace-separated tokens that contain a letter
  // or digit (punctuation-only tokens do not count); a multi-word form
  // spans that many tokens. If the span does not match the recorded form,
  // fall back to finding the form as a standalone phrase in the sentence.
  function markSpan(en, mark) {
    var tokens = [], re = /\S+/g, m;
    while ((m = re.exec(en)) !== null) {
      if (/[A-Za-z0-9]/.test(m[0]))
        tokens.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    var n = String(mark.form).trim().split(/\s+/).length;
    var first = tokens[mark.token_index];
    var last = tokens[mark.token_index + n - 1];
    if (first && last) {
      var got = tokens.slice(mark.token_index, mark.token_index + n)
        .map(function (t) { return cleanToken(t.text); }).join(" ");
      var want = String(mark.form).trim().split(/\s+/)
        .map(cleanToken).join(" ");
      if (got === want) return [first.start, last.end];
    }
    var pattern = String(mark.form).trim().split(/\s+/)
      .map(function (w) {
        return w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      }).join("\\s+");
    var hit = new RegExp("(?<![A-Za-z-])" + pattern + "(?![A-Za-z-])", "i")
      .exec(en);
    if (hit) return [hit.index, hit.index + hit[0].length];
    if (window.console && console.warn)
      console.warn("Vocabulary mark not found: " + mark.form + " in: " + en);
    return null;
  }

  // Sentence HTML with bold, tappable vocabulary words.
  function sentenceHtml(story, paraIdx, sentIdx, en) {
    var spans = [];
    story.marks.forEach(function (mark, markIdx) {
      if (mark.para !== paraIdx || mark.sent !== sentIdx) return;
      var span = markSpan(en, mark);
      if (span) spans.push({ start: span[0], end: span[1], markIdx: markIdx });
    });
    spans.sort(function (a, b) { return a.start - b.start; });
    var html = "", pos = 0;
    spans.forEach(function (sp) {
      if (sp.start < pos) return; // overlapping mark: keep the first
      var raw = en.slice(sp.start, sp.end);
      var lead = (raw.match(/^[.,;:!?()\[\]{}"“”‘’—–\-…]+/) || [""])[0];
      var trail = (raw.slice(lead.length)
        .match(/[.,;:!?()\[\]{}"“”‘’—–\-…]+$/) || [""])[0];
      var core = raw.slice(lead.length, raw.length - trail.length);
      if (!core) return;
      html += esc(en.slice(pos, sp.start)) + esc(lead) +
        '<b class="vocab" data-mark="' + sp.markIdx + '" role="button" ' +
        'tabindex="0" title="點按看單字">' + esc(core) + "</b>" + esc(trail);
      pos = sp.end;
    });
    return html + esc(en.slice(pos));
  }

  /* ---------------- word popover ---------------- */
  function closePopover() {
    document.getElementById("popover-root").innerHTML = "";
  }
  function showWord(mark) {
    var root = document.getElementById("popover-root");
    var formNote = mark.form &&
      mark.form.toLowerCase() !== String(mark.word).toLowerCase()
      ? "文中形式：" + esc(mark.form) + "　" : "";
    root.innerHTML =
      '<div class="pop-backdrop"></div><div class="pop" role="dialog">' +
      '<button class="close" aria-label="關閉">×</button>' +
      "<h3>" + esc(mark.word) + "</h3>" +
      '<div><span class="pos">' + esc(mark.pos) + '</span>' +
      '<span class="gloss">' + esc(mark.gloss_zh) + "</span></div>" +
      '<p class="unit">' + formNote + "所屬單元：" + esc(mark.unit_id) + "</p>" +
      (mark.example_en ? '<div class="example-row"><p class="example">' + esc(mark.example_en) + "</p>" +
        (SPEECH_OK ? '<button type="button" class="btn-ex-speak" id="pop-ex-speak" aria-label="朗讀例句">🔊</button>' : "") + "</div>" : "") +
      (mark.example_zh ? '<p class="example-zh">' + esc(mark.example_zh) + "</p>" : "") +
      '<button class="btn primary" id="pop-speak">🔊 唸這個單字</button></div>';
    root.querySelector(".pop-backdrop").addEventListener("click", closePopover);
    root.querySelector(".close").addEventListener("click", closePopover);
    root.querySelector("#pop-speak").addEventListener("click", function () {
      speakWord(mark.word);
    });
    var exSpeak = root.querySelector("#pop-ex-speak");
    if (exSpeak) exSpeak.addEventListener("click", function (e) {
      e.stopPropagation(); speakExample(mark.example_en);
    });
  }

  /* ---------------- shared chrome ---------------- */
  function footerHtml() {
    return '<footer class="site">' +
      "<p>會考2000單 · Junior 2000</p>" +
      "<p>線上閱讀，尊重版權 · © Tr. Shirley Du 杜老師，保留所有權利</p>" +
      "</footer>";
  }
  function fixImages(scope) {
    scope.querySelectorAll("img[data-ph]").forEach(function (img) {
      img.addEventListener("error", function () {
        var ph = document.createElement("div");
        ph.className = "ph";
        ph.textContent = img.getAttribute("data-ph");
        img.replaceWith(ph);
      });
    });
  }

  /* ---------------- home / catalog ---------------- */
  function renderHome() {
    if (window.AutoRead) AutoRead.leave();
    stopSpeech();
    current = null;
    document.title = "會考2000單 · Junior 2000 線上繪本";
    var progress = loadProgress();
    var doneCount = CATALOG.filter(function (c) {
      var p = progress[c.id];
      return p && (p.done || p.pct >= 95);
    }).length;
    var totalVocab = CATALOG.reduce(function (s, c) { return s + c.vocabCount; }, 0);
    function stepHead(n, cls, title, en, note) {
      return '<div class="step-head ' + cls + '"><span class="step-num">' + n + "</span>" +
        "<h2>" + title + '</h2><span class="step-en">' + en + "</span>" +
        '<span class="step-note">' + note + "</span></div>";
    }
    var html =
      '<main class="wrap"><header class="hero">' +
      '<p class="eyebrow"><span class="cap-pill">會考字彙 CAP</span></p>' +
      "<h1>會考2000單</h1>" +
      '<p class="slogan">讀故事 · 練單字 · 補文法 · 做考古題</p>' +
      '<p class="meta">Junior 2000 · 四冊共 20 篇 · Tr. Shirley Du 杜老師</p>' +
      "</header>" +
      '<nav class="path-nav" aria-label="學習路徑">' +
      '<button type="button" data-go="step-read"><b>1</b>讀繪本</button><span class="path-arrow">→</span>' +
      '<button type="button" data-go="step-game"><b>2</b>單字環島</button><span class="path-arrow">→</span>' +
      '<button type="button" data-go="step-grammar"><b>3</b>會考文法</button><span class="path-arrow">→</span>' +
      '<button type="button" data-go="step-cap"><b>4</b>考古題練習</button></nav>' +
      '<section class="step" id="step-read">' +
      stepHead(1, "s1", "讀繪本", "Reading", "已讀完 " + doneCount + " / " + CATALOG.length +
        " 篇 · 全書用到單字 " + totalVocab.toLocaleString() + " 個");
    html += '<div class="book-cards">';
    BOOKS.forEach(function (book) {
      var items = CATALOG.filter(function (c) { return c.book === book; });
      if (!items.length) return;
      var bookDone = items.filter(function (c) {
        var pr = progress[c.id];
        return pr && (pr.done || pr.pct >= 95);
      }).length;
      html += '<a class="book-card" href="#/book/' + book + '">' +
        '<div class="book-cover"><img data-ph="Book ' + book + '" src="' +
        imgPath(items[0].id, "cover") + '" alt="Book ' + book + ' 封面" loading="lazy">' +
        '<span class="book-roman">' + book + "</span></div>" +
        '<div class="book-body"><h3>Book ' + book + "</h3>" +
        '<p class="book-meta">' + items.length + " 篇 · 已讀完 " + bookDone + " / " + items.length + "</p>" +
        '<div class="book-progress"><i style="width:' +
        Math.round(bookDone / items.length * 100) + '%"></i></div>' +
        '<span class="book-go">進入 →</span></div></a>';
    });
    html += "</div>";
    html += "</section>" +
      '<div class="step-pair">' +
      '<section class="step" id="step-game">' +
      stepHead(2, "s2", "單字環島", "Word Odyssey", "練單字") +
      '<a class="zone-card z2" href="https://ducj-creator.github.io/iVocab-Self-Practice/odyssey/junior2000.html" ' +
      'target="_blank" rel="noopener"><span class="zone-icon">🏝️</span>' +
      '<span class="zone-name">環島挑戰 Junior 2000</span>' +
      '<span class="zone-note">闖關練單字，看成長軌跡</span>' +
      '<span class="zone-go">開始 →</span></a></section>' +
      '<section class="step" id="step-grammar">' +
      stepHead(3, "s3", "會考文法", "CAP Grammar", "補知識") +
      '<div class="grammar-cards">' +
      '<a class="zone-card z3" href="https://ducj-creator.github.io/Grammar/cap-grammar/" ' +
      'target="_blank" rel="noopener"><span class="zone-icon">📘</span>' +
      '<span class="zone-name">會考文法</span>' +
      '<span class="zone-note">Key Points 一次看懂</span>' +
      '<span class="zone-go">開始 →</span></a>' +
      '<a class="zone-card z3" href="https://ducj-creator.github.io/Grammar/music-garden/learning/" ' +
      'target="_blank" rel="noopener"><span class="zone-icon">🎵</span>' +
      '<span class="zone-name">聽歌學文法</span>' +
      '<span class="zone-note">11 首歌學文法</span>' +
      '<span class="zone-go">開始 →</span></a></div></section></div>' +
      '<section class="step" id="step-cap">' +
      stepHead(4, "s4", "考古題練習", "CAP Past Papers", "用歷屆題驗收") +
      '<div class="cap-cards">' +
      '<a class="cap-card" href="https://ducj-creator.github.io/Standard-Tests/cap/listening.html" ' +
      'target="_blank" rel="noopener"><span class="cap-icon">🎧</span>' +
      '<span class="cap-name">聽力理解</span><span class="cap-en">Listening</span></a>' +
      '<a class="cap-card" href="https://ducj-creator.github.io/Standard-Tests/cap/vocabulary-grammar.html" ' +
      'target="_blank" rel="noopener"><span class="cap-icon">📝</span>' +
      '<span class="cap-name">詞彙與文法</span><span class="cap-en">Vocabulary &amp; Grammar</span></a>' +
      '<a class="cap-card" href="https://ducj-creator.github.io/Standard-Tests/cap/reading.html" ' +
      'target="_blank" rel="noopener"><span class="cap-icon">📖</span>' +
      '<span class="cap-name">閱讀理解</span><span class="cap-en">Reading</span></a>' +
      "</div></section>";
    html += "</main>" + footerHtml();
    var app = document.getElementById("app");
    app.innerHTML = html;
    fixImages(app);
    app.querySelectorAll(".path-nav button").forEach(function (b) {
      b.addEventListener("click", function () {
        var t = document.getElementById(b.getAttribute("data-go"));
        if (t) t.scrollIntoView({ behavior: "smooth", block: "start" });
      });
    });
    window.scrollTo(0, 0);
  }

  function storyCard(c, progress) {
    return '<a class="card" href="#/story/' + c.id + '">' +
      '<div class="cover"><img data-ph="' + c.id + '" src="' +
      imgPath(c.id, "cover") + '" alt="' + esc(c.titleEn) + ' 封面" loading="lazy"></div>' +
      '<div class="body"><span class="range">' + c.id + " · " + c.range + "</span>" +
      "<h3>" + esc(c.titleEn) + "</h3>" +
      '<p class="zh">' + esc(c.titleZh) + "</p>" +
      '<p class="facts"><span>用到單字 ' + c.vocabCount + " 個</span>" +
      "<span>" + c.paragraphCount + " 段</span>" +
      statusText(progress[c.id]) + "</p></div></a>";
  }

  /* ---------------- one book: its 5 readings ---------------- */
  function renderBook(book) {
    if (window.AutoRead) AutoRead.leave();
    stopSpeech();
    current = null;
    document.title = "Book " + book + " · 會考2000單";
    var progress = loadProgress();
    var items = CATALOG.filter(function (c) { return c.book === book; });
    var bookDone = items.filter(function (c) {
      var pr = progress[c.id];
      return pr && (pr.done || pr.pct >= 95);
    }).length;
    var html = '<main class="wrap">' +
      '<p class="book-back-row"><a class="btn" href="#/">← 回四冊</a></p>' +
      '<header class="book-page-head"><p class="eyebrow">' +
      '<span class="cap-pill">讀繪本 Reading</span></p>' +
      "<h1>Book " + book + "</h1>" +
      '<p class="meta">第 ' + book + " 冊 · " + items.length + " 篇 · 已讀完 " +
      bookDone + " / " + items.length + "</p></header>" +
      '<div class="cards">';
    items.forEach(function (c) { html += storyCard(c, progress); });
    html += "</div></main>" + footerHtml();
    var app = document.getElementById("app");
    app.innerHTML = html;
    fixImages(app);
    window.scrollTo(0, 0);
  }

  /* ---------------- reader (paged, like L1/L2) ---------------- */
  function showZhDefault() { return localStorage.getItem(ZH_KEY) !== "0"; }

  // Slides: 0 = cover, 1..N = one paragraph each,
  // N+1 = 「讀完了」completion (Reading Comprehension + Story Chart),
  // N+2 = vocabulary list. Quiz/Story Chart live only on the
  // completion page, never after the word list (DU 2026-12-27).
  function lastSlide(story) { return story.paragraphs.length + 2; }
  function completionSlide(story) { return story.paragraphs.length + 1; }

  /* ---------------- Reading Comprehension ---------------- */
  var rcCache = null, rcPromise = null;
  function loadRC() {
    if (rcCache) return Promise.resolve(rcCache);
    if (!rcPromise) {
      rcPromise = fetch("data/rc.json?v=1")
        .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); })
        .then(function (d) { rcCache = d; return d; })
        .catch(function () { rcPromise = null; return null; });
    }
    return rcPromise;
  }
  var RC_TYPE = { main_idea: "主旨 Main Idea", detail: "細節 Detail",
    inference: "推論 Inference", vocabulary: "字彙 Vocabulary",
    reference: "指涉 Reference", author_purpose: "作者目的 Author's Purpose" };
  function renderRC(story) {
    var box = document.getElementById("rc-box");
    if (!box) return;
    loadRC().then(function (data) {
      if (!document.getElementById("rc-box")) return; // page changed
      var entry = data && data[story.id];
      if (!entry || !entry.questions || !entry.questions.length) {
        box.innerHTML = '<p class="rc-note">Reading Comprehension 載入失敗，' +
          '可以先看單字表，稍後再回來。</p>';
        return;
      }
      var qs = entry.questions, answered = 0, correct = 0, done = {};
      var html = '<div class="rc-progress"><i id="rc-bar"></i></div>' +
        '<p class="rc-score" id="rc-score">已答 0 / ' + qs.length + "</p>";
      qs.forEach(function (q, qi) {
        html += '<div class="rc-q"><div class="rc-type">' + (qi + 1) + " · " +
          esc(RC_TYPE[q.type] || q.type_zh || "") + "</div>" +
          '<h3 class="rc-stem">' + esc(q.stem) + '</h3><div class="rc-opts">';
        q.options.forEach(function (o, oi) {
          html += '<button type="button" class="rc-opt" data-q="' + qi +
            '" data-o="' + oi + '"><span class="rc-k">(' + "ABCD"[oi] +
            ")</span>" + esc(o) + "</button>";
        });
        html += '</div><p class="rc-fb" id="rc-fb-' + qi + '"></p></div>';
      });
      box.innerHTML = html;
      box.querySelectorAll(".rc-opt").forEach(function (btn) {
        btn.addEventListener("click", function () {
          var qi = +btn.getAttribute("data-q"), oi = +btn.getAttribute("data-o");
          if (done[qi]) return;
          done[qi] = true; answered++;
          var q = qs[qi], right = oi === q.answer;
          if (right) correct++;
          box.querySelectorAll('.rc-opt[data-q="' + qi + '"]').forEach(function (el) {
            el.disabled = true;
            if (+el.getAttribute("data-o") === q.answer) el.classList.add("correct");
          });
          if (!right) btn.classList.add("wrong");
          var fb = document.getElementById("rc-fb-" + qi);
          fb.innerHTML = (right ? '<b class="ok">✓ 答對了！</b> '
            : '<b class="no">再想想，正確答案是 (' + "ABCD"[q.answer] + ")。</b> ") +
            esc(q.explanation_zh || "");
          fb.classList.add("show");
          document.getElementById("rc-bar").style.width =
            Math.round(answered / qs.length * 100) + "%";
          document.getElementById("rc-score").textContent = answered < qs.length
            ? "已答 " + answered + " / " + qs.length + " · 答對 " + correct
            : "完成！答對 " + correct + " / " + qs.length +
              (correct === qs.length ? " 🌟 全部答對，太棒了！"
                : " 💪 很好的嘗試，解析看完就記住了。");
        });
      });
    });
  }

  function renderStory(story, slide) {
    var meta = BY_ID[story.id] || {};
    document.title = story.title_en + " · 會考2000單";
    var zhOn = showZhDefault();
    var LAST = lastSlide(story);
    slide = Math.max(0, Math.min(LAST, slide || 0));
    var label = slide === 0 ? "封面" : slide === LAST ? "生詞表"
      : slide === completionSlide(story) ? "讀完了"
      : "第 " + slide + " 頁，共 " + story.paragraphs.length + " 頁";
    var courseLink = '<p class="course-link"><a href="https://ducj-creator.github.io/iVocab-Self-Practice/Junior2000ns.html?unit=' +
      story.id + '" target="_blank" rel="noopener">自然科學課程（' + story.id + "）</a></p>";

    var body = "";
    if (slide === 0) {
      body = '<div class="cover-slide">' +
        '<span class="range">Book ' + story.book + " · " + story.id + " · " +
        (meta.range || "") + " · 初三</span>" +
        "<h1>" + esc(story.title_en) + "</h1>" +
        '<p class="title-zh">' + esc(story.title_zh) + "</p>" +
        '<p class="facts">涵蓋單元 ' + story.unit_ids.join("、") +
        " · 本篇用到單字 " + story.marks.length + " 個（粗體，點按看詞性／中文／所屬單元）" +
        " · Tr. Shirley Du 杜老師</p>" + courseLink +
        '<figure class="illus"><img data-ph="' + story.id + '" src="' +
        imgPath(story.id, "cover") + '" alt="' + esc(story.title_en) + ' 封面"></figure>' +
        '<p class="start-row"><button class="btn primary" id="btn-start">📖 開始閱讀</button></p></div>';
    } else if (slide <= story.paragraphs.length) {
      var pIdx = slide - 1;
      var para = story.paragraphs[pIdx];
      body = '<figure class="illus"><img data-ph="' + story.id + " · " + slide +
        '" src="' + imgPath(story.id, "p" + slide) + '" alt="插圖 ' + slide + '"></figure>' +
        '<div class="para">';
      para.sentences.forEach(function (sent, sIdx) {
        body += '<p class="sent" id="sent-' + pIdx + "-" + sIdx + '">' +
          '<span class="en">' + sentenceHtml(story, pIdx, sIdx, sent.en) + "</span>" +
          '<span class="sent-tools">' +
          '<button class="mini speak-one" data-p="' + pIdx + '" data-s="' + sIdx +
          '" title="朗讀這一句">🔊</button>' +
          '<button class="mini zh-one" aria-pressed="' + zhOn +
          '" title="這一句的中文">中</button></span>' +
          '<span class="zh"' + (zhOn ? "" : " hidden") + ">" + esc(sent.zh) +
          "</span></p>";
      });
      body += "</div>";
    } else if (slide === completionSlide(story)) {
      body = '<section class="endbox rc-box-wrap">' +
        '<span class="range">Book ' + story.book + " · " + story.id + " · " +
        (meta.range || "") + " · 讀完了</span>" +
        "<h2>" + esc(story.title_en) + "</h2>" +
        '<p class="rc-done">🎉 你讀完這個故事了！來試試 Reading Comprehension（5 題）</p>' +
        '<div id="rc-box"><p class="rc-note">題目載入中…</p></div>' +
        '<p class="rc-actions"><button class="btn primary" id="btn-vocab">📖 看本篇單字表 →</button> ' +
        '<button class="btn" id="btn-storychart">📝 Story Chart 故事圖表</button> ' +
        '<button class="btn" id="btn-cover">再看一次封面</button></p>' +
        '<p class="rc-note">不作答也可以直接往下看單字表，不擋進度。</p>' +
        courseLink.replace("自然科學課程", "進入自然科學課程") + "</section>";
    } else {
      var vocab = story.vocabulary || [];
      var usedCount = vocab.filter(function (v) { return v.used; }).length;
      body = '<section class="endbox"><h2>本篇單字表（共 ' + vocab.length +
        " 個，文中用到 " + usedCount + " 個）</h2>" +
        '<p class="vocab-note">點單字聽發音並看例句 · 點例句旁的喇叭聽例句</p>';
      story.unit_ids.forEach(function (unitId) {
        var entries = vocab.map(function (v, i) { return { v: v, i: i }; })
          .filter(function (x) { return x.v.unit_id === unitId; });
        if (!entries.length) return;
        body += '<div class="vocab-group"><h3>' + esc(unitId) + "（" + entries.length +
          ' 個）</h3><ul class="vocab-list">';
        entries.forEach(function (x) {
          var v = x.v;
          body += '<li><button type="button" class="vocab-main" data-vocab="' + x.i +
            '" aria-label="播放生詞 ' + esc(v.word) + ' 的發音">' +
            '<span class="n">' + v.n + '</span><span class="w">' +
            '<span class="word">' + esc(v.word) + '</span> <span class="pos">' + esc(v.pos) + "</span>" +
            (v.used ? "" : '<span class="unused">未用於本篇</span>') +
            '<span class="zh">' + esc(v.gloss_zh) + "</span>" +
            "</span>🔊</button>" +
            (v.example_en || v.example_zh ? '<div class="example-block">' +
              (v.example_en ? '<div class="example-row"><span class="example">' + esc(v.example_en) + "</span>" +
                (SPEECH_OK ? '<button type="button" class="btn-ex-speak" data-ex-i="' + x.i + '" aria-label="朗讀 ' + esc(v.word) + ' 的例句">🔊</button>' : "") + "</div>" : "") +
              (v.example_zh ? '<span class="example-zh">' + esc(v.example_zh) + "</span>" : "") +
              "</div>" : "") +
            "</li>";
        });
        body += "</ul></div>";
      });
      body += '<p><button class="btn" id="btn-cover">再看一次封面</button> ' +
        '<a class="btn" href="#/book/' + story.book + '">← 回 Book ' + story.book + "</a></p></section>";
      var idx = CATALOG.findIndex(function (c) { return c.id === story.id; });
      var prev = CATALOG[idx - 1], next = CATALOG[idx + 1];
      body += '<nav class="pager">';
      body += prev
        ? '<a href="#/story/' + prev.id + '"><small>← 上一篇 · ' + prev.id + " · " +
          prev.range + "</small>" + esc(prev.titleEn) + "</a>"
        : "<span></span>";
      body += next
        ? '<a class="next" href="#/story/' + next.id + '"><small>下一篇 · ' + next.id +
          " · " + next.range + " →</small>" + esc(next.titleEn) + "</a>"
        : "<span></span>";
      body += "</nav>";
    }

    var html =
      '<div class="topbar"><div class="topbar-in">' +
      '<a class="btn" href="#/book/' + story.book + '">← Book ' + story.book + "</a>" +
      (slide >= 1 && slide <= story.paragraphs.length
        ? '<button class="btn primary" id="btn-read-page">🔊 朗讀整頁</button>' : "") +
      '<button class="btn" id="btn-stop">⏹ 停止</button>' +
      '<button class="btn" id="btn-slow" aria-pressed="' + isSlow() + '">🐢 慢速</button>' +
      (window.PageFlip ? PageFlip.soundButtonHtml("btn") : "") +
      (window.AutoRead ? AutoRead.controlsHtml("btn") : "") +
      '<span class="spacer"></span>' +
      '<span class="page-count">' + (slide + 1) + " / " + (LAST + 1) + "</span>" +
      '<button class="btn" id="btn-zh" aria-pressed="' + zhOn + '">中文翻譯</button>' +
      '</div><div class="read-progress"><i id="read-bar" style="width:' +
      Math.round((slide + 1) / (LAST + 1) * 100) + '%"></i></div></div>' +
      '<main class="reader" id="reader-main">' + body + "</main>" +
      '<nav class="pagenav" aria-label="翻頁"><div class="pagenav-row">' +
      '<button class="btn" id="btn-prev"' + (slide === 0 ? " disabled" : "") + ">← 上一頁</button>" +
      '<span class="dots">' + esc(label) + "</span>" +
      '<button class="btn" id="btn-next"' + (slide === LAST ? " disabled" : "") + ">下一頁 →</button>" +
      "</div></nav>" + footerHtml();

    var app = document.getElementById("app");
    app.innerHTML = html;
    fixImages(app);
    window.scrollTo(0, 0);
    current = { story: story, slide: slide };
    saveProgress(story.id, (slide + 1) / (LAST + 1), slide >= completionSlide(story));
    wireReader(story, slide);
    if (window.AutoRead) {
      var isContent = slide >= 1 && slide <= story.paragraphs.length;
      var words = isContent
        ? story.paragraphs[slide - 1].sentences.reduce(function (n, s) {
            return n + s.en.split(/\s+/).filter(Boolean).length; }, 0)
        : (slide === 0 ? story.title_en.split(/\s+/).length : story.marks.length);
      AutoRead.pageChanged({
        key: story.id + "-" + slide, slide: slide, last: LAST,
        words: words, canSpeak: isContent && SPEECH_OK, isContent: isContent
      });
    }
  }

  function goToSlide(next) {
    if (!current) return;
    var story = current.story;
    var clamped = Math.max(0, Math.min(lastSlide(story), next));
    if (clamped === current.slide) return;
    var direction = clamped > current.slide ? 1 : -1;
    var wasSpeaking = SPEECH_OK && window.speechSynthesis.speaking;
    stopSpeech();
    closePopover();
    var swap = function () { renderStory(story, clamped); };
    if (window.PageFlip) {
      PageFlip.turn({
        container: document.getElementById("reader-main"),
        direction: direction, quiet: wasSpeaking, swap: swap
      });
    } else swap();
  }

  function wireReader(story, slide) {
    var readPage = document.getElementById("btn-read-page");
    if (readPage) readPage.addEventListener("click", function () {
      var pIdx = slide - 1;
      speakPageAloud(story, slide);
    });
    document.getElementById("btn-stop").addEventListener("click", function () {
      if (window.AutoRead) AutoRead.speechStoppedManual();
      stopSpeech();
    });
    var slowBtn = document.getElementById("btn-slow");
    slowBtn.addEventListener("click", function () {
      var next = !isSlow();
      try { localStorage.setItem(SLOW_KEY, next ? "1" : "0"); } catch (e) {}
      slowBtn.setAttribute("aria-pressed", String(next));
    });
    var zhBtn = document.getElementById("btn-zh");
    zhBtn.addEventListener("click", function () {
      var next = zhBtn.getAttribute("aria-pressed") !== "true";
      zhBtn.setAttribute("aria-pressed", String(next));
      try { localStorage.setItem(ZH_KEY, next ? "1" : "0"); } catch (e) {}
      document.querySelectorAll(".sent").forEach(function (el) {
        el.querySelector(".zh").hidden = !next;
        el.querySelector(".zh-one").setAttribute("aria-pressed", String(next));
      });
    });
    document.querySelectorAll(".speak-one").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var p = +btn.getAttribute("data-p"), s = +btn.getAttribute("data-s");
        speakList([{
          text: story.paragraphs[p].sentences[s].en,
          el: document.getElementById("sent-" + p + "-" + s)
        }]);
      });
    });
    document.querySelectorAll(".zh-one").forEach(function (btn) {
      btn.addEventListener("click", function () {
        var zh = btn.closest(".sent").querySelector(".zh");
        zh.hidden = !zh.hidden;
        btn.setAttribute("aria-pressed", String(!zh.hidden));
      });
    });
    document.querySelectorAll("[data-ex-i]").forEach(function (btn) {
      btn.addEventListener("click", function (e) {
        e.stopPropagation();
        var v = story.vocabulary[+btn.getAttribute("data-ex-i")];
        if (v) speakExample(v.example_en);
      });
    });
    document.querySelectorAll("[data-vocab]").forEach(function (el) {
      el.addEventListener("click", function () {
        var v = story.vocabulary[+el.getAttribute("data-vocab")];
        showWord(v); speakWord(v.word);
      });
    });
    document.querySelectorAll("[data-mark]").forEach(function (el) {
      var open = function () { showWord(story.marks[+el.getAttribute("data-mark")]); };
      el.addEventListener("click", open);
      el.addEventListener("keydown", function (ev) {
        if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); }
      });
    });
    var chartBtn = document.getElementById("btn-storychart");
    if (chartBtn) chartBtn.addEventListener("click", function () {
      if (window.StoryChart) StoryChart.open({
        book: "Junior2000", level: "Junior 2000 · Book " + story.book,
        unit: story.id + "（" + story.unit_ids.join("、") + "）",
        unitKey: story.id, title: story.title_en
      });
    });
    var doneBtn = document.getElementById("btn-done");
    if (doneBtn) doneBtn.addEventListener("click", function () {
      saveProgress(story.id, 1, true);
      this.textContent = "✓ 已記錄讀完";
    });
    var vocabBtn = document.getElementById("btn-vocab");
    if (vocabBtn) vocabBtn.addEventListener("click", function () {
      goToSlide(slide + 1);
    });
    var coverBtn = document.getElementById("btn-cover");
    if (coverBtn) coverBtn.addEventListener("click", function () { goToSlide(0); });
    if (slide === completionSlide(story)) renderRC(story);
    var startBtn = document.getElementById("btn-start");
    if (startBtn) startBtn.addEventListener("click", function () { goToSlide(1); });
    document.getElementById("btn-prev").addEventListener("click", function () {
      goToSlide(slide - 1);
    });
    document.getElementById("btn-next").addEventListener("click", function () {
      goToSlide(slide + 1);
    });
    if (!SPEECH_OK) {
      ["btn-read-page", "btn-stop", "btn-slow"].forEach(function (id) {
        var el = document.getElementById(id);
        if (el) el.disabled = true;
      });
    }
    // Swipe to turn pages (horizontal-dominant gestures only, so vertical
    // scrolling on long vocabulary pages still works).
    var main = document.getElementById("reader-main");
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
        goToSlide(current.slide + (dx < 0 ? 1 : -1));
      }
    }, { passive: true });
  }

  document.addEventListener("keydown", function (ev) {
    if (ev.key === "Escape") closePopover();
    if (!current) return;
    if (ev.key === "ArrowRight") goToSlide(current.slide + 1);
    if (ev.key === "ArrowLeft") goToSlide(current.slide - 1);
  });

  function speakPageAloud(story, slide) {
    var pIdx = slide - 1;
    if (!SPEECH_OK || !story.paragraphs[pIdx]) return false;
    speakList(story.paragraphs[pIdx].sentences.map(function (sent, sIdx) {
      return { text: sent.en, el: document.getElementById("sent-" + pIdx + "-" + sIdx) };
    }), true);
    return true;
  }
  if (window.AutoRead) {
    AutoRead.setHooks({
      next: function () { if (current) goToSlide(current.slide + 1); },
      speakPage: function () {
        return current ? speakPageAloud(current.story, current.slide) : false;
      }
    });
  }

  /* ---------------- routing ---------------- */
  function route() {
    closePopover();
    var bm = location.hash.match(/^#\/book\/(I|II|III|IV)$/);
    if (bm) { renderBook(bm[1]); return; }
    var m = location.hash.match(/^#\/story\/([A-Za-z0-9-]+)/);
    if (!m || !BY_ID[m[1]]) { renderHome(); return; }
    var id = m[1];
    stopSpeech();
    if (cache[id]) { renderStory(cache[id]); return; }
    document.getElementById("app").innerHTML =
      '<main class="wrap"><p class="loading">載入中…</p></main>';
    fetch("data/" + id + ".json?v=4")
      .then(function (r) {
        if (!r.ok) throw new Error(r.status);
        return r.json();
      })
      .then(function (story) { cache[id] = story; renderStory(story); })
      .catch(function () {
        document.getElementById("app").innerHTML =
          '<main class="wrap"><p class="loading">這一篇載入失敗，' +
          '<a href="#/">回目錄</a>再試一次。</p></main>';
      });
  }
  window.addEventListener("hashchange", route);
  route();
})();
