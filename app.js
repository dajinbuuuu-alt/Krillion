/* Krillion — daily dive game logic. No dependencies. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const DAY = 86400000;
  const ROUND_SECONDS = 25;
  const ROUNDS = 7;
  const PX_PER_M = 0.11;
  const STORE_KEY = "krillion.v1";
  const LAUNCH_KEY = "2026-01-01";

  /* ---------- Date helpers (all UTC) ---------- */
  function keyOf(d) { return d.toISOString().slice(0, 10); }
  function todayKey() { return keyOf(new Date()); }
  function addDays(key, delta) {
    const d = new Date(key + "T00:00:00Z");
    d.setUTCDate(d.getUTCDate() + delta);
    return keyOf(d);
  }
  function diveNumber(key) {
    return Math.round((Date.parse(key + "T00:00:00Z") - Date.parse(LAUNCH_KEY + "T00:00:00Z")) / DAY) + 1;
  }
  function prettyDate(key, withYear) {
    const d = new Date(key + "T00:00:00Z");
    return d.toLocaleDateString(undefined, {
      weekday: "short", month: "short", day: "numeric", timeZone: "UTC",
      year: withYear ? "numeric" : undefined,
    });
  }

  /* ---------- Storage ---------- */
  function loadStore() {
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY) || "{}");
      return {
        results: raw.results && typeof raw.results === "object" ? raw.results : {},
        archive: raw.archive && typeof raw.archive === "object" ? raw.archive : {},
        unlimitedBest: typeof raw.unlimitedBest === "number" ? raw.unlimitedBest : 0,
      };
    } catch (e) {
      return { results: {}, archive: {}, unlimitedBest: 0 };
    }
  }
  let store = loadStore();
  function saveStore() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch (e) { /* private mode */ }
  }

  /* ---------- Deterministic prompt picking ---------- */
  function hashStr(s) {
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function shuffled(arr, rng) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function dailyPrompts(key) {
    return shuffled(PROMPTS, mulberry32(hashStr("krillion:" + key))).slice(0, ROUNDS);
  }
  function randomPrompts() {
    return shuffled(PROMPTS, Math.random).slice(0, ROUNDS);
  }

  /* ---------- Answer matching ---------- */
  function norm(s) {
    return String(s || "")
      .toLowerCase()
      .normalize("NFD").replace(/[\u0300-\u036f]/g, "")
      .replace(/&/g, " and ")
      .replace(/['’`]/g, "")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .replace(/^(a|an|the) /, "");
  }
  function variants(n) {
    const out = new Set([n]);
    const compact = n.replace(/ /g, "");
    if (compact && compact !== n) out.add(compact);
    if (n.endsWith("ies")) out.add(n.slice(0, -3) + "y");
    if (n.endsWith("es")) { out.add(n.slice(0, -2)); out.add(n.slice(0, -1)); }
    if (n.endsWith("s")) out.add(n.slice(0, -1));
    else {
      out.add(n + "s");
      if (n.endsWith("y")) out.add(n.slice(0, -1) + "ies");
    }
    return out;
  }
  const lookupCache = new Map();
  function getLookup(p) {
    let cached = lookupCache.get(p);
    if (cached) return cached;
    const map = new Map();
    for (const t of TIER_ORDER) {
      for (const ans of (p.tiers[t] || [])) {
        for (const v of variants(norm(ans))) {
          if (v && !map.has(v)) map.set(v, { tier: t, label: ans });
        }
      }
    }
    cached = { map, keys: Array.from(map.keys()) };
    lookupCache.set(p, cached);
    return cached;
  }
  function editDistance(a, b) {
    if (a === b) return 0;
    const m = a.length, n = b.length;
    if (Math.abs(m - n) > 2) return 3;
    let prev = new Array(n + 1);
    for (let j = 0; j <= n; j++) prev[j] = j;
    for (let i = 1; i <= m; i++) {
      const cur = [i];
      for (let j = 1; j <= n; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      }
      prev = cur;
    }
    return prev[n];
  }
  function findSuggestion(p, n) {
    const { keys } = getLookup(p);
    const threshold = n.length <= 4 ? 0 : n.length <= 8 ? 1 : 2;
    if (!threshold) return null;
    let best = null, bestDist = threshold + 1;
    for (const k of keys) {
      if (Math.abs(k.length - n.length) > threshold) continue;
      const d = editDistance(n, k);
      if (d > 0 && d < bestDist) { bestDist = d; best = k; }
    }
    return best ? getLookup(p).map.get(best) : null;
  }

  /* ---------- Tier / zone helpers ---------- */
  function zoneInfo(depth) {
    if (depth >= 6000) return { key: "hadal", name: "Hadal trench" };
    if (depth >= 4000) return { key: "abyssal", name: "Midnight zone" };
    if (depth >= 1000) return { key: "twilight", name: "Twilight zone" };
    if (depth > 0) return { key: "sunlight", name: "Sunlight zone" };
    return { key: "surface", name: "Surface" };
  }
  function tierChipHTML(t) {
    return '<div class="tier-chip" data-tier="' + t + '" style="border-color:' + TIERS[t].color + '55">' +
      '<span class="pts" style="color:' + TIERS[t].color + '">' + TIERS[t].points + '</span>' +
      '<span class="tname">' + TIERS[t].name + '</span></div>';
  }
  function renderLadders() {
    const home = TIER_ORDER.map(tierChipHTML).join("");
    $("homeTiers").innerHTML = home;
    $("diveTiers").innerHTML = home;
  }
  function highlightLadder(tier) {
    $("diveTiers").querySelectorAll(".tier-chip").forEach((el) => {
      const active = tier != null && Number(el.dataset.tier) === tier;
      el.classList.toggle("active", active);
      el.style.borderColor = active ? TIERS[tier].color : TIERS[Number(el.dataset.tier)].color + "55";
    });
  }

  /* ---------- Depth gauge ---------- */
  // Zone labels sit just below their depth tick so the two never overlap.
  const ZONES = [
    { d: 180, label: "Surface" },
    { d: 380, label: "Sunlight zone" },
    { d: 1180, label: "Twilight zone" },
    { d: 4180, label: "Midnight zone" },
    { d: 6180, label: "Abyssal zone" },
    { d: 6750, label: "Hadal zone" },
  ];
  const MAX_DEPTH = 7000;
  function buildRuler() {
    let html = "";
    for (let d = 0; d <= MAX_DEPTH; d += 1000) {
      html += '<div class="tick" style="top:' + (d * PX_PER_M) + 'px"><span class="t-label">' +
        (d === 0 ? "0 m" : d.toLocaleString("en-US") + " m") + '</span><span class="t-line"></span></div>';
    }
    for (const z of ZONES) {
      html += '<div class="tick zone" style="top:' + (z.d * PX_PER_M) + 'px"><span class="t-label">' + z.label +
        '</span><span class="t-line"></span></div>';
    }
    $("ruler").innerHTML = html;
  }
  function setGauge(depth) {
    const track = document.querySelector(".gauge-track");
    if (!track) return;
    const h = track.clientHeight || window.innerHeight;
    const y = h / 2 - depth * PX_PER_M;
    $("ruler").style.transform = "translateY(" + y + "px)";
    document.body.dataset.zone = zoneInfo(depth).key;
  }
  function spawnBubbles() {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const box = $("bubbles");
    for (let i = 0; i < 16; i++) {
      const b = document.createElement("span");
      const size = 3 + Math.random() * 7;
      b.className = "bubble";
      b.style.width = size + "px";
      b.style.height = size + "px";
      b.style.left = (Math.random() * 100) + "%";
      b.style.animationDuration = (9 + Math.random() * 14) + "s";
      b.style.animationDelay = (-Math.random() * 20) + "s";
      box.appendChild(b);
    }
  }

  /* ---------- Screens ---------- */
  const SCREENS = ["home", "dive", "result", "archive"];
  function show(name) {
    for (const s of SCREENS) $("screen-" + s).classList.toggle("hidden", s !== name);
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  /* ---------- Game state ---------- */
  let state = null;
  let timerId = null;
  let endTs = 0;
  let locked = true;
  let pendingSuggestion = null;

  function startTimer() {
    stopTimer();
    endTs = performance.now() + ROUND_SECONDS * 1000;
    locked = false;
    tickTimer();
    timerId = setInterval(tickTimer, 60);
  }
  function stopTimer() {
    if (timerId) { clearInterval(timerId); timerId = null; }
  }
  function tickTimer() {
    const remaining = Math.max(0, (endTs - performance.now()) / 1000);
    const secs = Math.ceil(remaining);
    $("hudTime").textContent = secs;
    $("timeFill").style.width = (remaining / ROUND_SECONDS * 100) + "%";
    const low = remaining <= 5;
    $("timeFill").classList.toggle("low", low);
    $("timeFill").parentElement.parentElement.querySelector(".hud-item.timer").classList.toggle("low", low);
    if (remaining <= 0 && !locked) timeUp();
  }

  function updateHud() {
    $("hudDepth").textContent = state.depth.toLocaleString("en-US") + " m";
    $("hudScore").textContent = state.score + " / 700";
    $("hudPrompt").textContent = (state.idx + 1) + " / " + ROUNDS;
    setGauge(state.depth);
  }

  function modeLabel() {
    if (state.mode === "daily") return "Daily dive · #" + diveNumber(state.dateKey);
    if (state.mode === "archive") return "Archive dive · " + prettyDate(state.dateKey, true);
    return "Unlimited · free play";
  }

  function startDive(mode, dateKey) {
    const prompts = mode === "unlimited" ? randomPrompts() : dailyPrompts(dateKey);
    state = {
      mode: mode,
      dateKey: dateKey || todayKey(),
      prompts: prompts,
      idx: 0,
      score: 0,
      depth: 0,
      entries: [],
    };
    show("dive");
    updateHud();
    renderPrompt();
  }

  function renderPrompt() {
    const p = state.prompts[state.idx];
    pendingSuggestion = null;
    locked = false;
    $("diveMode").textContent = modeLabel();
    $("promptText").textContent = p.q;
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    $("reveal").classList.add("hidden");
    $("answerInput").disabled = false;
    $("diveBtn").disabled = false;
    $("answerInput").value = "";
    $("nextBtn").textContent = state.idx === ROUNDS - 1 ? "See result →" : "Next prompt →";
    highlightLadder(null);
    updateHud();
    $("answerInput").focus();
    startTimer();
  }

  function onSubmit(e) {
    e.preventDefault();
    if (locked) return;
    const p = state.prompts[state.idx];
    const raw = $("answerInput").value.trim();
    if (!raw) { setFeedback("Type an answer first.", "bad"); return; }
    const n = norm(raw);
    if (!n) { setFeedback("Type a word or two.", "bad"); return; }

    if (pendingSuggestion && n === pendingSuggestion.key) {
      acceptAnswer(pendingSuggestion.tier, pendingSuggestion.label);
      return;
    }

    const lookup = getLookup(p);
    const hit = lookup.map.get(n) || (n.replace(/ /g, "") !== n ? lookup.map.get(n.replace(/ /g, "")) : null);
    if (hit) { acceptAnswer(hit.tier, hit.label); return; }

    const sug = findSuggestion(p, n);
    if (sug) {
      pendingSuggestion = { key: norm(sug.label), tier: sug.tier, label: sug.label };
      setFeedback("No echo — did you mean “" + sug.label + "”? Press Dive again to keep it.", "hint");
      return;
    }
    pendingSuggestion = null;
    setFeedback("No echo. Try another answer while the clock runs.", "bad");
  }

  function setFeedback(text, cls) {
    const el = $("feedback");
    el.textContent = text;
    el.className = "feedback" + (cls ? " " + cls : "");
    $("answerInput").focus();
  }

  function missedFor(p, fromTier) {
    const out = [];
    for (let t = (fromTier || 0) + 1; t <= 6; t++) {
      const list = p.tiers[t] || [];
      if (list.length) out.push({ tier: t, label: list[list.length - 1] });
    }
    // Prefer the rarest few, and always show them in tier order.
    return out.slice(-3);
  }

  function acceptAnswer(tier, label) {
    const p = state.prompts[state.idx];
    locked = true;
    stopTimer();
    pendingSuggestion = null;
    const points = TIERS[tier].points;
    state.score += points;
    state.depth = state.score * 10;
    state.entries.push({ q: p.q, answer: label, tier: tier, points: points, missed: missedFor(p, tier) });
    $("answerInput").disabled = true;
    $("diveBtn").disabled = true;
    updateHud();
    highlightLadder(tier);
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    showReveal("+ " + points + " points · " + TIERS[tier].name);
    $("revealTier").style.color = TIERS[tier].color;
    $("revealDetail").textContent = "“" + label + "” is " + TIERS[tier].name + ". You sank " +
      (points * 10).toLocaleString("en-US") + " m to " + state.depth.toLocaleString("en-US") +
      " m (" + zoneInfo(state.depth).name + ").";
  }

  function timeUp() {
    if (locked) return;
    locked = true;
    stopTimer();
    pendingSuggestion = null;
    const p = state.prompts[state.idx];
    state.entries.push({ q: p.q, answer: null, tier: null, points: 0, missed: missedFor(p, 3) });
    $("answerInput").disabled = true;
    $("diveBtn").disabled = true;
    $("hudTime").textContent = "0";
    $("timeFill").style.width = "0%";
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    showReveal("Time's up — no echo");
    $("revealTier").style.color = "#a3b6d6";
    $("revealDetail").textContent = "No answer this time. You stay at " + state.depth.toLocaleString("en-US") + " m.";
  }

  function showReveal(title, detail, tierColor) {
    $("revealTier").textContent = title;
    if (tierColor) $("revealTier").style.color = tierColor;
    if (detail !== undefined) $("revealDetail").textContent = detail;
    $("reveal").classList.remove("hidden");
    $("nextBtn").focus();
  }

  function nextPrompt() {
    if (!locked) return;
    if (state.idx >= ROUNDS - 1) { finishDive(); return; }
    state.idx += 1;
    renderPrompt();
  }

  function finishDive() {
    stopTimer();
    locked = true;
    const record = {
      dateKey: state.dateKey,
      mode: state.mode,
      score: state.score,
      depth: state.depth,
      entries: state.entries,
      ts: Date.now(),
    };
    if (state.mode === "daily") {
      store.results[state.dateKey] = record;
    } else if (state.mode === "archive") {
      store.archive[state.dateKey] = record;
    } else if (state.depth > store.unlimitedBest) {
      store.unlimitedBest = state.depth;
    }
    saveStore();
    renderResult(record);
    show("result");
    refreshHomeMeta();
  }

  /* ---------- Result screen ---------- */
  const SHARE_EMOJI = { 1: "🟢", 2: "🟡", 3: "🔵", 4: "🟣", 5: "🟠", 6: "🟡" };
  function verdict(depth) {
    if (depth >= 7000) return "A perfect dive. Seven in a krillion answers. You hit the trench floor.";
    if (depth >= 5000) return "Trench-adjacent. You think in rare answers.";
    if (depth >= 3000) return "Deep water. You skipped the obvious and it paid off.";
    if (depth >= 1500) return "You made it into the twilight. The rarest answers are still below.";
    if (depth > 0) return "A shallow dive. Skip the first thought tomorrow.";
    return "Back on the boat. Even the plankton got away today.";
  }
  function renderResult(record, options) {
    const opts = options || {};
    const zone = zoneInfo(record.depth);
    $("resultEyebrow").textContent =
      record.mode === "daily" ? "Daily dive #" + diveNumber(record.dateKey) + " · " + prettyDate(record.dateKey, true) :
      record.mode === "archive" ? "Archive dive · " + prettyDate(record.dateKey, true) :
      "Unlimited dive";
    $("resultDepth").textContent = record.depth.toLocaleString("en-US") + " m";
    $("resultZone").textContent = zone.name;
    setGauge(record.depth);
    $("resultSummary").textContent = opts.summary || verdict(record.depth);

    const streak = computeStreak();
    const best = Math.max(store.unlimitedBest || 0, ...Object.values(store.results).map((r) => r.depth || 0), 0);
    const pills = [
      "<span class='pill'>Score <strong>" + record.score + " / 700</strong></span>",
      "<span class='pill'>Daily streak <strong>" + streak + (streak === 1 ? " day" : " days") + "</strong></span>",
      "<span class='pill'>Best dive <strong>" + best.toLocaleString("en-US") + " m</strong></span>",
    ];
    if (record.mode === "unlimited") {
      pills.push("<span class='pill'>Unlimited best <strong>" + (store.unlimitedBest || 0).toLocaleString("en-US") + " m</strong></span>");
    }
    $("resultStats").innerHTML = pills.join("");

    $("resultList").innerHTML = record.entries.map((en, i) => {
      const tier = en.tier ? TIERS[en.tier] : null;
      const answer = en.answer
        ? '<span class="r-answer">' + escapeHtml(en.answer) + "</span>"
        : '<span class="r-answer none">— no answer —</span>';
      const tierHtml = tier
        ? '<span class="r-tier" style="color:' + tier.color + '">' + tier.name + " · +" + en.points + "</span>"
        : '<span class="r-tier" style="color:#7d93b8">missed</span>';
      let missedHtml = "";
      if (en.missed && en.missed.length) {
        missedHtml = '<p class="r-missed"><strong>Still out there:</strong> ' +
          en.missed.map((m) => escapeHtml(m.label) + " (" + TIERS[m.tier].name + ")").join(", ") + "</p>";
      }
      return "<li><span class='r-prompt'>" + (i + 1) + ". " + escapeHtml(en.q) + "</span>" +
        answer + tierHtml + missedHtml + "</li>";
    }).join("");

    $("resultEyebrow").className = "eyebrow";

    const again = $("againBtn");
    if (record.mode === "unlimited") again.textContent = "Dive again ∞";
    else again.textContent = "Play unlimited ∞";
    again.classList.remove("hidden");

    $("shareBtn").onclick = () => shareResult(record);
  }
  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  }
  function shareResult(record) {
    const label = record.mode === "daily" ? "Daily dive #" + diveNumber(record.dateKey) :
      record.mode === "archive" ? "Archive dive " + record.dateKey : "Unlimited dive";
    const line = record.entries.map((en) => en.tier ? SHARE_EMOJI[en.tier] : "⚫").join("");
    const text = "KRILLION — " + label + "\n" +
      record.depth.toLocaleString("en-US") + " m deep (" + record.score + "/700)\n" +
      line + "\n" + "Rarer answers sink deeper.";
    const done = () => {
      $("shareBtn").textContent = "Copied ✓";
      setTimeout(() => { $("shareBtn").textContent = "Copy result"; }, 1800);
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(done, () => fallbackCopy(text, done));
    } else {
      fallbackCopy(text, done);
    }
  }
  function fallbackCopy(text, done) {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand("copy"); done(); } catch (e) { /* ignore */ }
    document.body.removeChild(ta);
  }

  /* ---------- Streak ---------- */
  function computeStreak() {
    let streak = 0;
    let key = todayKey();
    if (!(store.results[key] && store.results[key].daily !== false)) key = addDays(key, -1);
    // Daily results are stored under their own date, so any entry there is a daily result.
    while (store.results[key]) {
      streak += 1;
      key = addDays(key, -1);
    }
    return streak;
  }

  /* ---------- Home / archive ---------- */
  function refreshHomeMeta() {
    const key = todayKey();
    const played = store.results[key];
    const streak = computeStreak();
    if (played) {
      $("startDaily").textContent = "See today's result";
      $("dailyNote").textContent = "Dive #" + diveNumber(key) + " is done: " + played.depth.toLocaleString("en-US") +
        " m. A new dive arrives at midnight UTC." + (streak ? " Streak: " + streak + (streak === 1 ? " day." : " days.") : "");
    } else {
      $("startDaily").textContent = "▼ Begin descent ▼";
      $("dailyNote").textContent = "Dive #" + diveNumber(key) + " · " + prettyDate(key, true) +
        (streak ? " · Streak: " + streak + (streak === 1 ? " day" : " days") : "");
    }
    $("topMeta").textContent = "Dive #" + diveNumber(key) + " · " + prettyDate(key, true);
  }

  function renderArchive() {
    const key = todayKey();
    const rows = [];
    for (let i = 0; i < 14; i++) {
      const k = addDays(key, -i);
      const isToday = i === 0;
      const daily = store.results[k];
      const archived = store.archive[k];
      const done = isToday ? daily : (archived || daily);
      let right;
      if (done) {
        right = '<span class="a-done">' + done.depth.toLocaleString("en-US") + " m</span>" +
          '<button class="btn ghost" type="button" data-view="' + (isToday ? "daily" : "archive") + '" data-key="' + k + '">View</button>';
      } else {
        right = '<button class="btn primary" type="button" data-play="' + k + '">Dive</button>';
      }
      rows.push('<li><div><div class="a-date">' + prettyDate(k, true) + (isToday ? " · today" : "") + "</div>" +
        '<div class="a-sub">Dive #' + diveNumber(k) + "</div></div><div class='a-spacer'></div>" + right + "</li>");
    }
    $("archiveList").innerHTML = rows.join("");
  }

  /* ---------- Wiring ---------- */
  function goHome() {
    stopTimer();
    locked = true;
    refreshHomeMeta();
    show("home");
    setGauge(0);
  }
  function openDaily() {
    const key = todayKey();
    const played = store.results[key];
    if (played) {
      renderResult(played, { summary: "Today's dive is done. Verdict: " + verdict(played.depth) });
      show("result");
    } else {
      startDive("daily", key);
    }
  }
  function openArchive() {
    stopTimer();
    locked = true;
    renderArchive();
    show("archive");
    setGauge(0);
  }
  function openUnlimited() {
    startDive("unlimited", null);
  }

  function init() {
    renderLadders();
    buildRuler();
    spawnBubbles();
    refreshHomeMeta();
    setGauge(0);

    $("brandBtn").addEventListener("click", goHome);
    $("navDaily").addEventListener("click", openDaily);
    $("navArchive").addEventListener("click", openArchive);
    $("navUnlimited").addEventListener("click", openUnlimited);
    $("startDaily").addEventListener("click", openDaily);
    $("homeArchive").addEventListener("click", openArchive);
    $("homeUnlimited").addEventListener("click", openUnlimited);
    $("archiveHome").addEventListener("click", goHome);
    $("resultHome").addEventListener("click", goHome);
    $("answerForm").addEventListener("submit", onSubmit);
    $("nextBtn").addEventListener("click", nextPrompt);
    $("againBtn").addEventListener("click", openUnlimited);

    $("archiveList").addEventListener("click", (e) => {
      const play = e.target.closest("[data-play]");
      if (play) { startDive("archive", play.dataset.play); return; }
      const view = e.target.closest("[data-view]");
      if (view) {
        const k = view.dataset.key;
        const rec = view.dataset.view === "daily" ? store.results[k] : (store.archive[k] || store.results[k]);
        if (rec) {
          renderResult(rec, { summary: rec.mode === "daily" ? "That was the daily dive for " + prettyDate(k, true) + ". " + verdict(rec.depth) : verdict(rec.depth) });
          show("result");
        }
      }
    });

    window.addEventListener("resize", () => { if (state) setGauge(state.depth); });
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !locked) tickTimer();
    });
    goHome();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
