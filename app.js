/* Krillion — daily dive game logic. No dependencies. */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const DAY = 86400000;
  const ROUND_SECONDS = 25;
  const ROUNDS = 7;
  const PX_PER_M = 2.0;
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
        sound: raw.sound !== false,
      };
    } catch (e) {
      return { results: {}, archive: {}, unlimitedBest: 0, sound: true };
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
    if ($("homeTiers")) $("homeTiers").innerHTML = home;
  }

  /* ---------- Depth scene: camera, markers, sea life ---------- */
  const MAX_DEPTH = 7000;
  const ART_VIEW = { fish: "24 10", kelp: "20 60", jelly: "20 24", angler: "26 18", squid: "22 30", whale: "46 16" };
  const LIFE = [
    { art: "kelp", cls: "kelp", m: 138, left: 2, w: 46, h: 210, delay: -1 },
    { art: "kelp", cls: "kelp", m: 120, left: 94, w: 42, h: 186, delay: -2.4 },
    { art: "kelp", cls: "kelp", m: 100, left: 13, w: 32, h: 124, delay: -0.8 },
    { art: "kelp", cls: "kelp", m: 420, left: 84, w: 38, h: 160, delay: -1.6 },
    { art: "kelp", cls: "kelp", m: 900, left: 4, w: 34, h: 140, delay: -3 },
    { art: "fish", cls: "fish lit", m: 42, w: 34, dur: 21, delay: -3 },
    { art: "fish", cls: "fish lit", m: 58, w: 26, dur: 26, delay: -12 },
    { art: "fish", cls: "fish lit", m: 74, w: 40, dur: 30, delay: -20 },
    { art: "fish", cls: "fish", m: 96, w: 30, dur: 24, delay: -7 },
    { art: "fish", cls: "fish", m: 122, w: 44, dur: 34, delay: -16 },
    { art: "fish", cls: "fish", m: 152, w: 28, dur: 27, delay: -23 },
    { art: "fish", cls: "fish", m: 196, w: 50, dur: 40, delay: -9 },
    { art: "fish", cls: "fish", m: 250, w: 32, dur: 29, delay: -14 },
    { art: "fish", cls: "fish", m: 330, w: 46, dur: 38, delay: -4 },
    { art: "fish", cls: "fish", m: 520, w: 36, dur: 31, delay: -19 },
    { art: "jelly", cls: "jelly", m: 262, left: 22, w: 36 },
    { art: "jelly", cls: "jelly", m: 760, left: 78, w: 28 },
    { art: "whale", cls: "whale", m: 1180, w: 210, dur: 85, delay: -26 },
    { art: "jelly", cls: "jelly", m: 1500, left: 16, w: 30 },
    { art: "squid", cls: "squid", m: 3300, left: 70, w: 64 },
    { art: "angler", cls: "angler", m: 4200, left: 14, w: 72 },
    { art: "angler", cls: "angler", m: 5300, left: 74, w: 56, delay: -2 },
    { art: "jelly", cls: "jelly", m: 6300, left: 30, w: 30 },
  ];
  let curDepth = 0;

  function buildWorld() {
    let marks = "";
    for (let d = 100; d <= MAX_DEPTH; d += 100) {
      marks += '<div class="mark' + (d % 500 === 0 ? " big" : "") + '" style="top:' + (d * PX_PER_M) +
        'px"><span>-' + d + "m</span></div>";
    }
    $("worldMarks").innerHTML = marks;

    let life = "";
    for (const it of LIFE) {
      let style = "top:" + (it.m * PX_PER_M) + "px;";
      if (it.left != null) style += "left:" + it.left + "%;";
      if (it.w) style += "width:" + it.w + "px;";
      if (it.h) style += "height:" + it.h + "px;";
      if (it.dur) style += "animation-duration:" + it.dur + "s;";
      if (it.delay != null) style += "animation-delay:" + it.delay + "s;";
      life += '<svg class="' + it.cls + '" style="' + style + '" viewBox="0 0 ' + ART_VIEW[it.art] +
        '" aria-hidden="true"><use href="#' + it.art + 'Art"/></svg>';
    }
    $("worldLife").innerHTML = life;

    $("hudSegs").innerHTML = Array.from({ length: ROUNDS }, () => '<span class="seg"></span>').join("");
  }

  function setGauge(depth, instant) {
    curDepth = depth;
    const world = $("world");
    if (!world) return;
    if (instant) world.classList.add("no-move");
    world.style.transform = "translateY(" + (-depth * PX_PER_M) + "px)";
    document.body.dataset.zone = zoneInfo(depth).key;
    const you = $("youMark");
    if (you) you.classList.toggle("hidden", depth < 50);
    if (instant) { void world.offsetWidth; world.classList.remove("no-move"); }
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
    const snow = $("snow");
    for (let i = 0; i < 34; i++) {
      const s = document.createElement("span");
      s.className = "flake";
      const size = 1 + Math.random() * 2;
      s.style.width = size + "px";
      s.style.height = size + "px";
      s.style.left = (Math.random() * 100) + "%";
      s.style.animationDuration = (14 + Math.random() * 26) + "s";
      s.style.animationDelay = (-Math.random() * 30) + "s";
      s.style.opacity = (0.25 + Math.random() * 0.5).toFixed(2);
      snow.appendChild(s);
    }
  }

  /* ---------- Number roll + effects ---------- */
  function roll(el, to, fmt) {
    const from = Number(el.dataset.val || 0);
    el.dataset.val = String(to);
    cancelAnimationFrame(el._raf || 0);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || from === to) {
      el.textContent = fmt(to);
      return;
    }
    const start = performance.now();
    const dur = 420;
    function step(now) {
      const t = Math.min(1, (now - start) / dur);
      const e = 1 - Math.pow(1 - t, 3);
      el.textContent = fmt(Math.round(from + (to - from) * e));
      if (t < 1) el._raf = requestAnimationFrame(step);
    }
    el._raf = requestAnimationFrame(step);
  }
  function retrigger(el, cls, ms) {
    if (!el) return;
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
    if (ms) setTimeout(() => el.classList.remove(cls), ms);
  }
  function fxPop(text, x, y, cls) {
    const el = document.createElement("span");
    el.className = "fx-pop" + (cls ? " " + cls : "");
    el.textContent = text;
    el.style.left = x + "px";
    el.style.top = y + "px";
    $("fx").appendChild(el);
    setTimeout(() => el.remove(), 1100);
  }
  function fxScore(points) {
    const box = document.querySelector(".hud-pod.score");
    if (box) {
      const r = box.getBoundingClientRect();
      fxPop("+" + points, r.left + r.width / 2, r.bottom + 6, "gold");
    }
    retrigger($("hudScore"), "slam", 520);
  }

  /* ---------- Sound (tiny synth, no files) ---------- */
  let audio = null;
  function tone(ctx, freq, start, dur, type, vol) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type || "square";
    o.frequency.setValueAtTime(freq, start);
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol || 0.07, start + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
    o.connect(g);
    g.connect(ctx.destination);
    o.start(start);
    o.stop(start + dur + 0.02);
  }
  function playSound(kind) {
    if (!store.sound) return;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
    } catch (e) {
      return;
    }
    const t = audio.currentTime + 0.01;
    if (kind === "good") { tone(audio, 520, t, 0.09); tone(audio, 780, t + 0.08, 0.14); }
    else if (kind === "big") { [523, 659, 784, 1047].forEach((f, i) => tone(audio, f, t + i * 0.07, 0.16)); }
    else if (kind === "miss") { tone(audio, 160, t, 0.12, "sawtooth", 0.05); }
    else if (kind === "hint") { tone(audio, 440, t, 0.08, "triangle", 0.05); }
    else if (kind === "time") { tone(audio, 300, t, 0.16, "triangle"); tone(audio, 200, t + 0.14, 0.22, "triangle"); }
    else if (kind === "dive") { tone(audio, 240, t, 0.12, "triangle"); tone(audio, 420, t + 0.1, 0.16, "triangle"); }
    else if (kind === "finish") { [392, 523, 659, 784].forEach((f, i) => tone(audio, f, t + i * 0.09, 0.22, "triangle")); }
    else if (kind === "tick") { tone(audio, 880, t, 0.04, "square", 0.03); }
  }
  function renderSoundBtn() {
    const btn = $("soundBtn");
    if (!btn) return;
    btn.classList.toggle("off", !store.sound);
    btn.setAttribute("aria-pressed", store.sound ? "true" : "false");
    btn.setAttribute("aria-label", store.sound ? "Sound on" : "Sound off");
  }
  function toggleSound() {
    store.sound = !store.sound;
    saveStore();
    renderSoundBtn();
    if (store.sound) playSound("hint");
  }

  /* ---------- Screens ---------- */
  const SCREENS = ["home", "dive", "result", "archive"];
  function show(name) {
    document.body.dataset.screen = name;
    for (const s of SCREENS) $("screen-" + s).classList.toggle("hidden", s !== name);
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
  }

  /* ---------- Game state ---------- */
  let state = null;
  let timerId = null;
  let endTs = 0;
  let locked = true;
  let pendingSuggestion = null;

  let lastSec = null;
  function startTimer() {
    stopTimer();
    endTs = performance.now() + ROUND_SECONDS * 1000;
    lastSec = null;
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
    $("sonar").classList.toggle("low", low);
    if (secs !== lastSec) {
      lastSec = secs;
      if (low && secs > 0 && !locked) playSound("tick");
    }
    if (remaining <= 0 && !locked) timeUp();
  }

  function updateHud() {
    roll($("hudDepth"), state.depth, (v) => v.toLocaleString("en-US") + "m");
    roll($("hudScore"), state.score, (v) => String(v));
    $("hudPrompt").textContent = "PROMPT " + (state.idx + 1) + " OF " + ROUNDS;
    const segs = $("hudSegs").children;
    for (let i = 0; i < segs.length; i++) {
      segs[i].className = "seg" + (i < state.entries.length ? " done" : (i === state.idx ? " now" : ""));
    }
    setGauge(state.depth);
  }

  function modeEyebrow() {
    const n = state.idx + 1;
    if (state.mode === "archive") return "ARCHIVE · " + n + " OF " + ROUNDS;
    if (state.mode === "unlimited") return "UNLIMITED · " + n + " OF " + ROUNDS;
    return "PROMPT " + n + " OF " + ROUNDS;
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
    $("hudDepth").dataset.val = "0";
    $("hudDepth").textContent = "0m";
    $("hudScore").dataset.val = "0";
    $("hudScore").textContent = "0";
    document.body.dataset.phase = "answering";
    setGauge(0, true);
    show("dive");
    playSound("dive");
    updateHud();
    renderPrompt();
  }

  function renderPrompt() {
    const p = state.prompts[state.idx];
    pendingSuggestion = null;
    locked = false;
    document.body.dataset.phase = "answering";
    $("diveMode").textContent = modeEyebrow();
    $("promptText").textContent = p.q;
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    $("reveal").classList.add("hidden");
    $("diveCard").classList.remove("hidden");
    $("answerForm").classList.remove("hidden");
    $("nextWrap").classList.add("hidden");
    $("playerKrill").classList.remove("reveal-on");
    $("answerInput").disabled = false;
    $("diveBtn").disabled = false;
    $("answerInput").value = "";
    $("nextBtn").textContent = state.idx === ROUNDS - 1 ? "FINISH ▼" : "DESCEND ▼";
    updateHud();
    retrigger($("diveCard"), "card-in", 420);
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
      playSound("hint");
      retrigger($("diveCard"), "jolt", 380);
      return;
    }
    pendingSuggestion = null;
    setFeedback("No echo. Try another answer while the clock runs.", "bad");
    playSound("miss");
    retrigger($("diveCard"), "jolt", 380);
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
    $("feedback").textContent = "";
    $("feedback").className = "feedback";
    showReveal({
      title: TIERS[tier].name,
      color: TIERS[tier].color,
      answer: "“" + cap(label) + "”",
      points: "+" + points + " PTS · sink " + (points * 10) + "m",
      sub: REVEAL_LINES[tier],
    });
    fxScore(points);
    if (tier >= 4) retrigger($("ocean"), "shake", 650);
    retrigger($("playerKrill"), "blub-on", 950);
    playSound(tier >= 4 ? "big" : "good");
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
    updateHud();
    showReveal({
      title: "NOTHING LANDED",
      color: "#ff9f43",
      answer: "—",
      points: "+0 PTS",
      sub: "the clock beat you to it.",
    });
    playSound("time");
  }

  const REVEAL_LINES = {
    1: "Correct, but everyone said it.",
    2: "Clever. A bit off the beaten path.",
    3: "Solid. Plenty of people know it.",
    4: "Rare. Few divers think of that one.",
    5: "A deep cut. Almost nobody said that.",
    6: "One in a krillion. You have the trench to yourself.",
  };
  function cap(s) {
    s = String(s || "");
    return s.charAt(0).toUpperCase() + s.slice(1);
  }

  function showReveal(o) {
    $("revealTier").textContent = o.title;
    $("revealTier").style.color = o.color;
    $("revealAnswer").textContent = o.answer;
    $("revealPoints").textContent = o.points;
    $("revealDetail").textContent = o.sub;
    $("diveCard").classList.add("hidden");
    $("answerForm").classList.add("hidden");
    $("nextWrap").classList.remove("hidden");
    $("reveal").classList.remove("hidden");
    $("playerKrill").classList.add("reveal-on");
    retrigger($("revealTier"), "gild", 800);
    document.body.dataset.phase = "feedback";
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
    document.body.dataset.phase = "";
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
    setGauge(record.depth, true);
    playSound("finish");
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
    $("resultDepth").dataset.val = "0";
    roll($("resultDepth"), record.depth, (v) => v.toLocaleString("en-US") + " m");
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
      return "<li class='res-row' style='animation-delay:" + (i * 70) + "ms'><span class='r-prompt'>" + (i + 1) + ". " +
        escapeHtml(en.q) + "</span>" + answer + tierHtml + missedHtml + "</li>";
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
    const btn = $("startDaily");
    const sub = $("promoDailySub");
    if (played) {
      if (btn) btn.textContent = "▼ SEE RESULT ▼";
      if (sub) sub.textContent = "Done · " + played.depth.toLocaleString("en-US") + "m";
    } else {
      if (btn) btn.textContent = "▼ Begin descent ▼";
      if (sub) sub.textContent = "Dive #" + diveNumber(key) + " · 7 prompts";
    }
    if ($("dailyNote")) $("dailyNote").textContent = "DIVE #" + diveNumber(key) + " · STREAK " + streak;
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
  let menuOpen = false;
  function toggleMenu(open) {
    menuOpen = open;
    $("menu").classList.toggle("hidden", !open);
    $("menuScrim").classList.toggle("hidden", !open);
    $("menuBtn").setAttribute("aria-expanded", open ? "true" : "false");
  }
  function openHowto(open) {
    const panel = $("howto");
    const on = open === undefined ? panel.classList.contains("hidden") : open;
    panel.classList.toggle("hidden", !on);
    $("howtoBtn").setAttribute("aria-expanded", on ? "true" : "false");
    $("howtoBtn").textContent = (on ? "▾" : "▸") + " HOW TO PLAY";
  }
  function closeNotice() {
    const card = $("noticeCard");
    if (card) { card.classList.remove("notice-open"); }
  }
  function goHome() {
    stopTimer();
    locked = true;
    document.body.dataset.phase = "";
    if (menuOpen) toggleMenu(false);
    refreshHomeMeta();
    show("home");
    setGauge(0, true);
  }
  function openDaily() {
    const key = todayKey();
    const played = store.results[key];
    if (played) {
      renderResult(played, { summary: "Today's dive is done. Verdict: " + verdict(played.depth) });
      show("result");
      setGauge(played.depth, true);
    } else {
      startDive("daily", key);
    }
  }
  function openArchive() {
    stopTimer();
    locked = true;
    renderArchive();
    show("archive");
    setGauge(0, true);
  }
  function openUnlimited() {
    startDive("unlimited", null);
  }

  function init() {
    renderLadders();
    buildWorld();
    spawnBubbles();
    renderSoundBtn();
    refreshHomeMeta();
    setGauge(0, true);

    $("soundBtn").addEventListener("click", toggleSound);
    $("menuBtn").addEventListener("click", () => toggleMenu(!menuOpen));
    $("menuClose").addEventListener("click", () => toggleMenu(false));
    $("menuScrim").addEventListener("click", () => toggleMenu(false));
    $("menuDaily").addEventListener("click", () => { toggleMenu(false); openDaily(); });
    $("menuUnlimited").addEventListener("click", () => { toggleMenu(false); openUnlimited(); });
    $("menuArchive").addEventListener("click", () => { toggleMenu(false); openArchive(); });
    $("menuHowto").addEventListener("click", () => { toggleMenu(false); goHome(); openHowto(true); });
    $("alertClose").addEventListener("click", () => { document.body.classList.add("no-alert"); });
    $("howtoBtn").addEventListener("click", () => openHowto());
    $("footHowto").addEventListener("click", () => { window.scrollTo({ top: 0 }); openHowto(true); });
    $("footArchive").addEventListener("click", openArchive);
    $("customBtn").addEventListener("click", openUnlimited);
    $("shirtBtn").addEventListener("click", () => $("noticeCard").classList.toggle("notice-open"));
    $("noticeClose").addEventListener("click", closeNotice);
    $("noticeStart").addEventListener("click", () => { closeNotice(); openDaily(); });
    $("moreAboutBtn").addEventListener("click", () => {
      const panel = $("aboutPanel");
      const hid = panel.classList.toggle("hidden");
      $("moreAboutBtn").textContent = "MORE ABOUT KRILLION.CA " + (hid ? "▾" : "▴");
      $("moreAboutBtn").setAttribute("aria-expanded", hid ? "false" : "true");
    });
    $("startDaily").addEventListener("click", openDaily);
    $("homeDaily").addEventListener("click", openDaily);
    $("homePlay").addEventListener("click", openDaily);
    $("homeUnlimited").addEventListener("click", openUnlimited);
    $("homeCreate").addEventListener("click", openUnlimited);
    $("homeArchive").addEventListener("click", openArchive);
    $("archiveHome").addEventListener("click", goHome);
    $("resultHome").addEventListener("click", goHome);
    $("answerForm").addEventListener("submit", onSubmit);
    $("nextBtn").addEventListener("click", nextPrompt);
    $("againBtn").addEventListener("click", openUnlimited);
    document.addEventListener("keydown", (e) => { if (e.key === "Escape" && menuOpen) toggleMenu(false); });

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

    window.addEventListener("resize", () => setGauge(curDepth, true));
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && !locked) tickTimer();
    });
    setTimeout(() => { const b = $("boot"); if (b) b.classList.add("gone"); }, 650);
    setTimeout(() => { const b = $("boot"); if (b) b.remove(); }, 1300);
    goHome();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
