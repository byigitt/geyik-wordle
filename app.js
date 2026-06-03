/* Geyikle: Türkçe Wordle. Cevap her gün aynı: "geyik". Özgün uygulama. */
(function () {
  "use strict";

  // ---- Sabitler ----
  const ANSWER = "geyik";
  const ANSWER_LETTERS = Array.from(ANSWER);
  const WORD_LENGTH = ANSWER_LETTERS.length; // 5
  const MAX_GUESSES = 6;
  const SITE_URL = "https://geyikle.bayburt.lu";
  const EPOCH = new Date(2026, 5, 2); // 2 Haziran 2026 = Geyikle #1 (ay 0-indeksli)
  const ALPHABET = "abcçdefgğhıijklmnoöprsştuüvyz";
  const LETTERS = new Set(Array.from(ALPHABET));
  const VALID = new Set(window.GEYIKDLE_WORDS || []);
  VALID.add(ANSWER);

  const KEY_ROWS = [
    ["e", "r", "t", "y", "u", "ı", "o", "p", "ğ", "ü"],
    ["a", "s", "d", "f", "g", "h", "j", "k", "l", "ş", "i"],
    ["enter", "z", "c", "v", "b", "n", "m", "ö", "ç", "back"],
  ];

  const STATE_RANK = { absent: 1, present: 2, correct: 3 };
  const WIN_MESSAGES = ["Efsane!", "Müthiş!", "Harika!", "Süper!", "Çok iyi!", "Ucu ucuna!"];

  // ---- Türkçe yardımcılar ----
  const upper = (s) => s.toLocaleUpperCase("tr");
  const lower = (s) => s.toLocaleLowerCase("tr");

  // ---- DOM ----
  const boardEl = document.getElementById("board");
  const keyboardEl = document.getElementById("keyboard");
  const toaster = document.getElementById("toaster");

  // ---- Durum ----
  const puzzleNumber = computePuzzleNumber();
  let currentRow = 0;
  let currentGuess = []; // o anki satırdaki harfler (lowercase)
  let status = "in"; // in | won | lost
  let isAnimating = false;
  const submittedRows = []; // { letters: [...], result: [...] }
  const keyState = {}; // letter -> 'absent'|'present'|'correct'
  const tiles = []; // tiles[row][col]
  const keyEls = {}; // letter -> button

  let settings = loadSettings();
  let stats = loadStats();
  let countdownTimer = null;

  // ---- Kurulum ----
  applySettings();
  buildBoard();
  buildKeyboard();
  restoreGame();
  wireUI();

  // =====================================================================
  // Tahta & klavye kurulumu
  // =====================================================================
  function buildBoard() {
    boardEl.innerHTML = "";
    for (let r = 0; r < MAX_GUESSES; r++) {
      const row = document.createElement("div");
      row.className = "board-row";
      const rowTiles = [];
      for (let c = 0; c < WORD_LENGTH; c++) {
        const tile = document.createElement("div");
        tile.className = "tile";
        tile.setAttribute("role", "img");
        tile.dataset.row = String(r);
        tile.dataset.col = String(c);
        row.appendChild(tile);
        rowTiles.push(tile);
      }
      boardEl.appendChild(row);
      tiles.push(rowTiles);
    }
  }

  function buildKeyboard() {
    keyboardEl.innerHTML = "";
    for (const keys of KEY_ROWS) {
      const rowEl = document.createElement("div");
      rowEl.className = "kb-row";
      for (const k of keys) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "key";
        if (k === "enter") {
          btn.classList.add("key--wide");
          btn.textContent = "Gir";
          btn.dataset.key = "enter";
          btn.setAttribute("aria-label", "Gir");
        } else if (k === "back") {
          btn.classList.add("key--wide");
          btn.dataset.key = "back";
          btn.setAttribute("aria-label", "Sil");
          btn.innerHTML =
            '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 3H7c-.69 0-1.23.32-1.59.85L0 12l5.41 8.14c.36.53.9.86 1.59.86h15c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2Zm-3 12.59L17.59 17 14 13.41 10.41 17 9 15.59 12.59 12 9 8.41 10.41 7 14 10.59 17.59 7 19 8.41 15.41 12 19 15.59Z"/></svg>';
        } else {
          btn.textContent = upper(k);
          btn.dataset.key = k;
          btn.setAttribute("aria-label", upper(k));
          keyEls[k] = btn;
        }
        rowEl.appendChild(btn);
      }
      keyboardEl.appendChild(rowEl);
    }

    keyboardEl.addEventListener("click", (e) => {
      const btn = e.target.closest(".key");
      if (!btn) return;
      handleKey(btn.dataset.key);
    });
  }

  // =====================================================================
  // Girdi yönetimi
  // =====================================================================
  function handleKey(key) {
    if (status !== "in" || isAnimating) return;
    if (key === "enter") return submitGuess();
    if (key === "back") return removeLetter();
    if (LETTERS.has(key)) return addLetter(key);
  }

  function addLetter(letter) {
    if (currentGuess.length >= WORD_LENGTH) return;
    const tile = tiles[currentRow][currentGuess.length];
    tile.textContent = upper(letter);
    tile.dataset.filled = "true";
    currentGuess.push(letter);
  }

  function removeLetter() {
    if (currentGuess.length === 0) return;
    currentGuess.pop();
    const tile = tiles[currentRow][currentGuess.length];
    tile.textContent = "";
    delete tile.dataset.filled;
  }

  function submitGuess() {
    if (currentGuess.length < WORD_LENGTH) {
      shakeRow();
      toast("Yeterli harf yok");
      return;
    }
    const guess = currentGuess.join("");
    if (!VALID.has(guess)) {
      shakeRow();
      toast("Kelime listesinde yok");
      return;
    }
    if (settings.hardMode) {
      const violation = hardModeViolation(currentGuess);
      if (violation) {
        shakeRow();
        toast(violation);
        return;
      }
    }

    const result = evaluate(currentGuess);
    submittedRows.push({ letters: currentGuess.slice(), result });
    revealRow(currentRow, currentGuess.slice(), result, true);
  }

  // =====================================================================
  // Değerlendirme
  // =====================================================================
  function evaluate(guessArr) {
    const result = new Array(WORD_LENGTH).fill("absent");
    const counts = {};
    for (const c of ANSWER_LETTERS) counts[c] = (counts[c] || 0) + 1;
    for (let i = 0; i < WORD_LENGTH; i++) {
      if (guessArr[i] === ANSWER_LETTERS[i]) {
        result[i] = "correct";
        counts[guessArr[i]]--;
      }
    }
    for (let i = 0; i < WORD_LENGTH; i++) {
      if (result[i] === "correct") continue;
      const c = guessArr[i];
      if (counts[c] > 0) {
        result[i] = "present";
        counts[c]--;
      }
    }
    return result;
  }

  function hardModeViolation(guessArr) {
    // Önceki ipuçlarından birikimli kısıtlar
    const greens = {}; // index -> letter
    const minCounts = {}; // letter -> gereken asgari adet
    for (const row of submittedRows) {
      const perLetter = {};
      for (let i = 0; i < WORD_LENGTH; i++) {
        const st = row.result[i];
        const ch = row.letters[i];
        if (st === "correct") greens[i] = ch;
        if (st === "correct" || st === "present") perLetter[ch] = (perLetter[ch] || 0) + 1;
      }
      for (const ch in perLetter) {
        minCounts[ch] = Math.max(minCounts[ch] || 0, perLetter[ch]);
      }
    }
    for (const idx in greens) {
      const i = Number(idx);
      if (guessArr[i] !== greens[i]) {
        return `${i + 1}. harf ${upper(greens[i])} olmalı`;
      }
    }
    const guessCounts = {};
    for (const ch of guessArr) guessCounts[ch] = (guessCounts[ch] || 0) + 1;
    for (const ch in minCounts) {
      if ((guessCounts[ch] || 0) < minCounts[ch]) {
        return `Tahmin ${upper(ch)} içermeli`;
      }
    }
    return null;
  }

  // =====================================================================
  // Animasyon & açığa çıkarma
  // =====================================================================
  function revealRow(rowIndex, letters, result, animate) {
    const rowTiles = tiles[rowIndex];
    if (!animate) {
      for (let i = 0; i < WORD_LENGTH; i++) {
        rowTiles[i].textContent = upper(letters[i]);
        rowTiles[i].dataset.filled = "true";
        rowTiles[i].dataset.state = result[i];
      }
      applyKeyStates(letters, result);
      return;
    }

    isAnimating = true;
    const stagger = 300;
    for (let i = 0; i < WORD_LENGTH; i++) {
      const tile = rowTiles[i];
      setTimeout(() => {
        tile.classList.add("flip");
        setTimeout(() => {
          tile.dataset.state = result[i];
        }, 250);
      }, i * stagger);
    }

    const total = (WORD_LENGTH - 1) * stagger + 500;
    setTimeout(() => {
      for (const t of rowTiles) t.classList.remove("flip");
      applyKeyStates(letters, result);
      finishRow(rowIndex, result);
    }, total);
  }

  function finishRow(rowIndex, result) {
    const won = result.every((s) => s === "correct");
    if (won) {
      status = "won";
      recordResult(true, rowIndex + 1);
      saveGame();
      isAnimating = true;
      const rowTiles = tiles[rowIndex];
      rowTiles.forEach((t, i) =>
        setTimeout(() => t.classList.add("bounce"), i * 100)
      );
      setTimeout(() => {
        rowTiles.forEach((t) => t.classList.remove("bounce"));
        isAnimating = false;
        toast(WIN_MESSAGES[rowIndex] || "Tebrikler!");
        setTimeout(openStats, 1100);
      }, 600 + WORD_LENGTH * 100);
      return;
    }

    currentRow++;
    currentGuess = [];
    if (currentRow >= MAX_GUESSES) {
      status = "lost";
      recordResult(false, 0);
      saveGame();
      isAnimating = false;
      toast(upper(ANSWER), 4000);
      setTimeout(openStats, 1600);
    } else {
      saveGame();
      isAnimating = false;
    }
  }

  function applyKeyStates(letters, result) {
    for (let i = 0; i < letters.length; i++) {
      const ch = letters[i];
      const next = result[i];
      const prev = keyState[ch];
      if (!prev || STATE_RANK[next] > STATE_RANK[prev]) {
        keyState[ch] = next;
        const el = keyEls[ch];
        if (el) el.dataset.state = next;
      }
    }
  }

  function shakeRow() {
    const row = boardEl.children[currentRow];
    if (!row) return;
    row.classList.add("shake");
    setTimeout(() => row.classList.remove("shake"), 500);
  }

  // =====================================================================
  // Kalıcılık
  // =====================================================================
  function computePuzzleNumber() {
    const today = new Date();
    const a = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
    const b = Date.UTC(EPOCH.getFullYear(), EPOCH.getMonth(), EPOCH.getDate());
    return Math.floor((a - b) / 86400000) + 1;
  }

  function saveGame() {
    const data = {
      number: puzzleNumber,
      guesses: submittedRows.map((r) => r.letters.join("")),
      status,
    };
    try {
      localStorage.setItem("geyikdle-game", JSON.stringify(data));
    } catch (e) {
      /* yoksay */
    }
  }

  function restoreGame() {
    let data = null;
    try {
      data = JSON.parse(localStorage.getItem("geyikdle-game") || "null");
    } catch (e) {
      data = null;
    }
    if (!data || data.number !== puzzleNumber || !Array.isArray(data.guesses)) {
      maybeShowHelp();
      return;
    }
    for (const g of data.guesses) {
      const letters = Array.from(g);
      if (letters.length !== WORD_LENGTH) continue;
      const result = evaluate(letters);
      submittedRows.push({ letters, result });
      revealRow(currentRow, letters, result, false);
      currentRow++;
    }
    status = data.status || "in";
    if (status === "won") {
      currentRow = submittedRows.length - 1; // bilgi amaçlı
    }
    if (status !== "in") {
      // Oyun bugün zaten bitmiş: tekrar girişte paylaşım/istatistik ekranını otomatik aç
      setTimeout(openStats, 300);
    } else {
      currentGuess = [];
      maybeShowHelp();
    }
  }

  function maybeShowHelp() {
    if (!localStorage.getItem("geyikdle-seen-help")) {
      localStorage.setItem("geyikdle-seen-help", "1");
      openModal("helpModal");
    }
  }

  // ---- İstatistik ----
  function loadStats() {
    let s = null;
    try {
      s = JSON.parse(localStorage.getItem("geyikdle-stats") || "null");
    } catch (e) {
      s = null;
    }
    if (!s) {
      s = {
        played: 0,
        wins: 0,
        currentStreak: 0,
        maxStreak: 0,
        dist: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0, 6: 0 },
        lastNumber: null,
        lastWin: false,
      };
    }
    return s;
  }

  function recordResult(won, tries) {
    stats.played++;
    if (won) {
      stats.wins++;
      stats.dist[tries] = (stats.dist[tries] || 0) + 1;
      if (stats.lastNumber === puzzleNumber - 1 && stats.lastWin) {
        stats.currentStreak++;
      } else {
        stats.currentStreak = 1;
      }
      stats.maxStreak = Math.max(stats.maxStreak, stats.currentStreak);
      stats.lastWin = true;
    } else {
      stats.currentStreak = 0;
      stats.lastWin = false;
    }
    stats.lastNumber = puzzleNumber;
    try {
      localStorage.setItem("geyikdle-stats", JSON.stringify(stats));
    } catch (e) {
      /* yoksay */
    }
  }

  // ---- Ayarlar ----
  function loadSettings() {
    let s = null;
    try {
      s = JSON.parse(localStorage.getItem("geyikdle-settings") || "null");
    } catch (e) {
      s = null;
    }
    return Object.assign({ dark: false, contrast: false, hardMode: false }, s || {});
  }

  function applySettings() {
    document.documentElement.dataset.theme = settings.dark ? "dark" : "light";
    document.documentElement.dataset.contrast = settings.contrast ? "high" : "normal";
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", settings.dark ? "#121213" : "#ffffff");
  }

  function saveSettings() {
    try {
      localStorage.setItem("geyikdle-settings", JSON.stringify(settings));
    } catch (e) {
      /* yoksay */
    }
  }

  // =====================================================================
  // Toast
  // =====================================================================
  function toast(message, duration) {
    const el = document.createElement("div");
    el.className = "toast";
    el.textContent = message;
    toaster.appendChild(el);
    const ttl = duration || 1500;
    setTimeout(() => {
      el.classList.add("fade");
      setTimeout(() => el.remove(), 300);
    }, ttl);
  }

  // =====================================================================
  // Modallar & UI
  // =====================================================================
  function openModal(id) {
    const root = document.getElementById("modalRoot");
    root.hidden = false;
    for (const m of root.querySelectorAll(".modal")) {
      m.hidden = m.id !== id;
    }
  }

  function closeModal() {
    const root = document.getElementById("modalRoot");
    root.hidden = true;
    for (const m of root.querySelectorAll(".modal")) m.hidden = true;
    if (countdownTimer) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
  }

  function openStats() {
    renderStats();
    openModal("statsModal");
  }

  function renderStats() {
    document.getElementById("statPlayed").textContent = String(stats.played);
    const pct = stats.played ? Math.round((stats.wins / stats.played) * 100) : 0;
    document.getElementById("statWinPct").textContent = String(pct);
    document.getElementById("statStreak").textContent = String(stats.currentStreak);
    document.getElementById("statMaxStreak").textContent = String(stats.maxStreak);

    const chart = document.getElementById("distChart");
    chart.innerHTML = "";
    const max = Math.max(1, ...Object.values(stats.dist));
    const winningRow = status === "won" ? submittedRows.length : -1;
    for (let i = 1; i <= MAX_GUESSES; i++) {
      const count = stats.dist[i] || 0;
      const row = document.createElement("div");
      row.className = "dist-row";
      const label = document.createElement("div");
      label.className = "dist-row__label";
      label.textContent = String(i);
      const bar = document.createElement("div");
      bar.className = "dist-row__bar";
      if (i === winningRow) bar.classList.add("dist-row__bar--current");
      bar.style.width = Math.max(7, (count / max) * 100) + "%";
      bar.textContent = String(count);
      row.appendChild(label);
      row.appendChild(bar);
      chart.appendChild(row);
    }

    const footer = document.getElementById("statsFooter");
    if (status !== "in") {
      footer.hidden = false;
      startCountdown();
    } else {
      footer.hidden = true;
    }
  }

  function startCountdown() {
    const el = document.getElementById("countdown");
    const tick = () => {
      const now = new Date();
      const next = new Date(now);
      next.setHours(24, 0, 0, 0);
      let diff = Math.max(0, next - now);
      const h = Math.floor(diff / 3600000);
      diff -= h * 3600000;
      const m = Math.floor(diff / 60000);
      diff -= m * 60000;
      const s = Math.floor(diff / 1000);
      const pad = (n) => String(n).padStart(2, "0");
      el.textContent = `${pad(h)}:${pad(m)}:${pad(s)}`;
    };
    tick();
    if (countdownTimer) clearInterval(countdownTimer);
    countdownTimer = setInterval(tick, 1000);
  }

  function buildShareText() {
    const tries = status === "won" ? submittedRows.length : "X";
    const dark = settings.dark;
    const high = settings.contrast;
    const sym = {
      correct: high ? "🟧" : "🟩",
      present: high ? "🟦" : "🟨",
      absent: dark ? "⬛" : "⬜",
    };
    const grid = submittedRows
      .map((r) => r.result.map((s) => sym[s]).join(""))
      .join("\n");
    return `Geyikle #${puzzleNumber} ${tries}/${MAX_GUESSES}\n\n${grid}\n\n${SITE_URL}`;
  }

  async function share() {
    const text = buildShareText();
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return;
      }
    } catch (e) {
      /* paylaşım iptal edildi, panoya düş */
    }
    try {
      await navigator.clipboard.writeText(text);
      toast("Panoya kopyalandı");
    } catch (e) {
      toast("Kopyalanamadı");
    }
  }

  function setupAboutImage() {
    const fig = document.querySelector(".about-figure");
    const img = document.getElementById("aboutImage");
    if (!fig || !img) return;
    const markEmpty = () => fig.classList.add("is-empty");
    img.addEventListener("error", markEmpty);
    img.addEventListener("load", () => {
      if (!img.naturalWidth) markEmpty();
      else fig.classList.remove("is-empty");
    });
    if (img.complete && !img.naturalWidth) markEmpty();
  }

  function bindSwitch(id, getValue, onToggle) {
    const el = document.getElementById(id);
    if (!el) return;
    el.setAttribute("aria-checked", String(getValue()));
    el.addEventListener("click", () => {
      const next = !(el.getAttribute("aria-checked") === "true");
      el.setAttribute("aria-checked", String(next));
      onToggle(next);
    });
  }

  function wireUI() {
    document.getElementById("helpBtn").addEventListener("click", () => openModal("helpModal"));
    document.getElementById("aboutBtn").addEventListener("click", () => openModal("aboutModal"));
    document.getElementById("statsBtn").addEventListener("click", openStats);
    document.getElementById("settingsBtn").addEventListener("click", () => openModal("settingsModal"));
    document.getElementById("shareBtn").addEventListener("click", share);

    const root = document.getElementById("modalRoot");
    root.addEventListener("click", (e) => {
      if (e.target.hasAttribute("data-close")) closeModal();
    });

    document.addEventListener("keydown", (e) => {
      if (!root.hidden) {
        if (e.key === "Escape") closeModal();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Enter") {
        handleKey("enter");
      } else if (e.key === "Backspace") {
        e.preventDefault();
        handleKey("back");
      } else if (e.key.length === 1) {
        const ch = lower(e.key);
        if (LETTERS.has(ch)) handleKey(ch);
      }
    });

    bindSwitch("hardModeSwitch", () => settings.hardMode, (v) => {
      if (v && submittedRows.length > 0 && status === "in") {
        document.getElementById("hardModeSwitch").setAttribute("aria-checked", "false");
        toast("Zor mod oyun başında açılmalı");
        return;
      }
      settings.hardMode = v;
      saveSettings();
    });
    bindSwitch("darkModeSwitch", () => settings.dark, (v) => {
      settings.dark = v;
      applySettings();
      saveSettings();
    });
    bindSwitch("contrastSwitch", () => settings.contrast, (v) => {
      settings.contrast = v;
      applySettings();
      saveSettings();
    });

    setupAboutImage();
  }
})();
