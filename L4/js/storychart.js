/* Interactive Story Chart, built into each iVocab picture-book reader
   (L1, L2, Junior 2000) — no external link. Fields follow DU's
   iVocab Story-Reading Chart: Class/Seat No./Name/Level/Unit/Title/Date,
   key words & phrases, story elements (character, setting, plot,
   conflict, theme), summary (writing or drawing), reflection.
   Each story's chart autosaves separately in localStorage; class/seat/
   name are shared across stories. Print stylesheet yields a clean A4
   worksheet. */
(function () {
  "use strict";
  var ID_KEY = "ivocab-storychart-identity";
  var THEME_KEY = "ivocab-storychart-theme";
  var FIELDS = ["klass", "seat", "name", "level", "unit", "title", "date",
    "keywords", "character", "when", "where", "beginning", "middle", "end",
    "conflict", "theme", "summary", "reflection"];
  var STORY_FIELDS = FIELDS.slice(7);

  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function load(key) {
    try { return JSON.parse(localStorage.getItem(key) || "{}"); } catch (e) { return {}; }
  }
  function save(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (e) {}
  }
  function today() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
  }

  function field(label, k, opts) {
    opts = opts || {};
    var input = opts.area
      ? '<textarea data-k="' + k + '" rows="' + (opts.rows || 3) + '" aria-label="' + esc(label) + '"></textarea>'
      : '<input data-k="' + k + '"' + (opts.type ? ' type="' + opts.type + '"' : "") +
        (opts.readonly ? " readonly" : "") + ' autocomplete="off" aria-label="' + esc(label) + '">';
    return '<label class="sc-field' + (opts.wide ? " sc-wide" : "") + '">' +
      '<span class="sc-label">' + label + "</span>" + input + "</label>";
  }

  function open(opts) {
    close();
    var storeKey = "ivocab-storychart-" + opts.book + "-" + opts.unitKey;
    var data = load(storeKey);
    var identity = load(ID_KEY);
    var root = document.createElement("div");
    root.id = "storychart-root";
    root.innerHTML =
      '<div class="sc-backdrop"></div>' +
      '<div class="sc-sheet" role="dialog" aria-modal="true" aria-label="Story Chart 故事圖表">' +
      '<div class="sc-toolbar">' +
      '<span class="sc-toolbar-title">📝 Story Chart 故事圖表</span>' +
      '<span class="sc-saved" aria-live="polite"></span>' +
      '<button type="button" class="sc-btn" id="sc-theme">深色 / 淺色</button>' +
      '<button type="button" class="sc-btn" id="sc-clear">清除全部</button>' +
      '<button type="button" class="sc-btn sc-primary" id="sc-print">列印 / 存成 PDF</button>' +
      '<button type="button" class="sc-btn" id="sc-close" aria-label="關閉">✕ 關閉</button>' +
      "</div>" +
      '<div class="sc-paper">' +
      '<p class="sc-eyebrow">CHHS FRP Bilingual Series · iVocab Reader Workbook</p>' +
      '<h2 class="sc-title">iVocab Story-Reading Chart</h2>' +
      '<p class="sc-intro">After reading the story, fill out the following chart for a more ' +
      "comprehensive understanding of the story.<br>讀完故事後，請填寫此表，以更完整地理解故事。" +
      "直接在表格中輸入，內容會自動儲存在此瀏覽器。</p>" +
      '<div class="sc-grid sc-grid-id">' +
      field("Class 班級", "klass") + field("Seat No. 座號", "seat") +
      field("Name 姓名", "name") + field("Date 日期", "date", { type: "date" }) +
      field("Level 級別", "level", { readonly: true }) +
      field("Unit 單元", "unit", { readonly: true }) +
      field("Title 篇名", "title", { readonly: true, wide: true }) +
      "</div>" +
      '<h3 class="sc-h">Key words, phrases, and sentences in the story ' +
      "<span>故事中的關鍵字、片語與句子</span></h3>" +
      field("", "keywords", { area: true, rows: 4, wide: true }) +
      '<h3 class="sc-h">Story Elements <span>故事元素</span></h3>' +
      '<div class="sc-grid">' +
      field("Character(s) (who) 人物", "character", { area: true, wide: true }) +
      field("Setting — When 時間", "when", { area: true }) +
      field("Setting — Where 地點", "where", { area: true }) +
      field("Plot — Beginning 開始", "beginning", { area: true }) +
      field("Plot — Middle 經過", "middle", { area: true }) +
      field("Plot — End 結局", "end", { area: true, wide: true }) +
      field("Conflict 衝突", "conflict", { area: true }) +
      field("Theme(s) 主題", "theme", { area: true }) +
      "</div>" +
      '<h3 class="sc-h">Summary of the story ' +
      "<span>故事摘要：用自己的話寫下來，或畫圖</span></h3>" +
      field("", "summary", { area: true, rows: 5, wide: true }) +
      '<div class="sc-draw-tools">' +
      "<span>Drawing 繪圖</span>" +
      '<button type="button" class="sc-btn sc-tool" id="sc-pen" aria-pressed="true">✏️ 筆</button>' +
      '<button type="button" class="sc-btn sc-tool" id="sc-eraser" aria-pressed="false">橡皮擦</button>' +
      ["#332619", "#1e5fa8", "#c0392b", "#2e8b57"].map(function (c, i) {
        return '<button type="button" class="sc-sw" data-c="' + c + '" style="background:' + c +
          '" aria-label="顏色 ' + c + '" aria-pressed="' + (i === 0) + '"></button>';
      }).join("") +
      '<button type="button" class="sc-btn" id="sc-clear-draw">清除圖畫</button>' +
      "</div>" +
      '<canvas id="sc-canvas" width="1200" height="360" aria-label="Drawing area 繪圖區"></canvas>' +
      '<h3 class="sc-h">Your reflection on the story <span>你的心得</span></h3>' +
      field("", "reflection", { area: true, rows: 5, wide: true }) +
      '<p class="sc-foot">Online Story Reading Chart designed by Shirley Du · ' +
      esc(opts.level) + "</p>" +
      "</div></div>";
    document.body.appendChild(root);
    document.body.classList.add("sc-open");

    var sheet = root.querySelector(".sc-sheet");
    var savedNote = root.querySelector(".sc-saved");
    function applyTheme() {
      var dark = false;
      try { dark = localStorage.getItem(THEME_KEY) === "dark"; } catch (e) {}
      sheet.classList.toggle("sc-dark", dark);
    }
    applyTheme();

    // Prefill: identity shared, level/unit/title always from the story.
    var values = {};
    FIELDS.forEach(function (k) { values[k] = data[k] || ""; });
    ["klass", "seat", "name"].forEach(function (k) {
      if (!values[k] && identity[k]) values[k] = identity[k];
    });
    values.level = opts.level; values.unit = opts.unit; values.title = opts.title;
    if (!values.date) values.date = today();
    root.querySelectorAll("[data-k]").forEach(function (el) {
      el.value = values[el.getAttribute("data-k")] || "";
    });

    var saveTimer = null;
    function persist() {
      var out = {};
      root.querySelectorAll("[data-k]").forEach(function (el) {
        out[el.getAttribute("data-k")] = el.value;
      });
      out.drawing = data.drawing || "";
      data = out;
      save(storeKey, out);
      save(ID_KEY, { klass: out.klass, seat: out.seat, name: out.name });
      savedNote.textContent = "已自動儲存 ✓";
      clearTimeout(saveTimer);
      saveTimer = setTimeout(function () { savedNote.textContent = ""; }, 1600);
    }
    root.querySelectorAll("[data-k]").forEach(function (el) {
      el.addEventListener("input", persist);
    });

    /* ---- drawing canvas ---- */
    var canvas = root.querySelector("#sc-canvas");
    var ctx = canvas.getContext("2d");
    ctx.lineCap = ctx.lineJoin = "round";
    var tool = "pen", color = "#332619", drawing = false, last = null;
    if (data.drawing) {
      var img = new Image();
      img.onload = function () { ctx.drawImage(img, 0, 0, canvas.width, canvas.height); };
      img.src = data.drawing;
    }
    function pos(e) {
      var r = canvas.getBoundingClientRect();
      return {
        x: (e.clientX - r.left) * canvas.width / r.width,
        y: (e.clientY - r.top) * canvas.height / r.height
      };
    }
    canvas.addEventListener("pointerdown", function (e) {
      drawing = true; last = pos(e);
      canvas.setPointerCapture(e.pointerId);
      e.preventDefault();
    });
    canvas.addEventListener("pointermove", function (e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.globalCompositeOperation = tool === "eraser" ? "destination-out" : "source-over";
      ctx.strokeStyle = color;
      ctx.lineWidth = tool === "eraser" ? 26 : 4;
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p;
    });
    function endStroke() {
      if (!drawing) return;
      drawing = false;
      data.drawing = canvas.toDataURL("image/png");
      persist();
    }
    canvas.addEventListener("pointerup", endStroke);
    canvas.addEventListener("pointercancel", endStroke);
    var penBtn = root.querySelector("#sc-pen"), eraserBtn = root.querySelector("#sc-eraser");
    function setTool(t) {
      tool = t;
      penBtn.setAttribute("aria-pressed", String(t === "pen"));
      eraserBtn.setAttribute("aria-pressed", String(t === "eraser"));
    }
    penBtn.addEventListener("click", function () { setTool("pen"); });
    eraserBtn.addEventListener("click", function () { setTool("eraser"); });
    root.querySelectorAll(".sc-sw").forEach(function (b) {
      b.addEventListener("click", function () {
        color = b.getAttribute("data-c"); setTool("pen");
        root.querySelectorAll(".sc-sw").forEach(function (x) {
          x.setAttribute("aria-pressed", String(x === b));
        });
      });
    });
    root.querySelector("#sc-clear-draw").addEventListener("click", function () {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      data.drawing = ""; persist();
    });

    /* ---- toolbar ---- */
    root.querySelector("#sc-close").addEventListener("click", close);
    root.querySelector(".sc-backdrop").addEventListener("click", close);
    root.querySelector("#sc-theme").addEventListener("click", function () {
      var dark = !sheet.classList.contains("sc-dark");
      try { localStorage.setItem(THEME_KEY, dark ? "dark" : "light"); } catch (e) {}
      applyTheme();
    });
    root.querySelector("#sc-clear").addEventListener("click", function () {
      if (!window.confirm("清除這一篇 Story Chart 的全部內容？（班級、座號、姓名會保留）")) return;
      STORY_FIELDS.forEach(function (k) {
        var el = root.querySelector('[data-k="' + k + '"]');
        if (el) el.value = "";
      });
      root.querySelector('[data-k="date"]').value = today();
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      data.drawing = "";
      persist();
    });
    root.querySelector("#sc-print").addEventListener("click", function () {
      persist();
      document.body.classList.add("sc-printing");
      window.print();
      setTimeout(function () { document.body.classList.remove("sc-printing"); }, 400);
    });
    document.addEventListener("keydown", onKey);
    sheet.scrollTop = 0;
  }

  function onKey(e) { if (e.key === "Escape") close(); }
  function close() {
    var root = document.getElementById("storychart-root");
    if (root) root.remove();
    document.body.classList.remove("sc-open");
    document.removeEventListener("keydown", onKey);
  }

  window.StoryChart = { open: open, close: close };
})();
