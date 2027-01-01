/* EVEN UP — DOM layer. One state object, one view model, every panel rendered
   from it in one direction, so the board, the score and the move list cannot
   disagree. The relay is a hand-rolled MQTT 3.1.1 client over WebSocket. */
(function () {
  "use strict";
  const $ = (id) => document.getElementById(id);
  /* ---------------- pieces: inline SVG, not font glyphs ----------------
     Unicode chess glyphs are drawn by whatever font the OS falls back to:
     on ChromeOS the pawn came from a different face than the rest (huge) and
     the solid-glyph trick that separates white from black washed out. These
     are plain vector silhouettes in a 45x45 box, filled from the theme's piece
     tokens, so every platform draws the same board. */
  const BASE_PATH = '<path d="M12.4 35.4h20.2a1.9 1.9 0 0 1 1.9 1.9v1.4a1.9 1.9 0 0 1-1.9 1.9H12.4a1.9 1.9 0 0 1-1.9-1.9v-1.4a1.9 1.9 0 0 1 1.9-1.9z"/>';
  const PIECES = {
    p: '<path d="M18.9 22.6C16.6 26.4 15.2 30.6 14.6 35.4h15.8c-.6-4.8-2-9-4.3-12.8z"/>' + BASE_PATH +
       '<path d="M18.3 18.7h8.4a1.1 1.1 0 0 1 1.1 1.1v1.3a1.1 1.1 0 0 1-1.1 1.1h-8.4a1.1 1.1 0 0 1-1.1-1.1v-1.3a1.1 1.1 0 0 1 1.1-1.1z"/>' +
       '<circle cx="22.5" cy="13.4" r="5.4"/>',
    r: '<path d="M12.8 9.4h4.8v3.5h3.1V9.4h3.6v3.5h3.1V9.4h4.8v9.6H12.8z"/>' +
       '<path d="M15.4 19c.2 5.6 1 11.2 2.2 16.4h9.8c1.2-5.2 2-10.8 2.2-16.4z"/>' + BASE_PATH,
    n: '<path d="M23.4 8.2l3 4.8c1.6.6 2.8 1.8 3.4 3.6.8 2.2.4 4.8-.4 7.2-.9 2.6-1.7 5.4-1.9 9.2-.1 1-.1 1.8-.1 2.4H18.8c.2-4.2 1-7.8 2.4-10.6-1.9.9-4 1.1-5.8.2-2.1-1-3-3.2-2.3-5.3.7-2.2 2.7-3.7 4.5-5.1 2-1.6 3.5-3.6 4.4-5.9z"/>' + BASE_PATH +
       '<path class="cut" d="M17.4 22.2c1.2.9 2.6 1 3.8.5"/><circle class="eye" cx="18.4" cy="16.6" r="1.05"/>',
    b: '<circle cx="22.5" cy="6.8" r="1.8"/>' +
       '<path d="M22.5 8.8c-3.9 3.8-7.1 7.8-7.1 11.8 0 3.8 3.2 6.6 7.1 6.6s7.1-2.8 7.1-6.6c0-4-3.2-8-7.1-11.8z"/>' +
       '<path class="cut" d="M25.6 13.8l-6.2 6.2"/>' +
       '<path d="M18.6 27.2h7.8a1.1 1.1 0 0 1 1.1 1.1v.8a1.1 1.1 0 0 1-1.1 1.1h-7.8a1.1 1.1 0 0 1-1.1-1.1v-.8a1.1 1.1 0 0 1 1.1-1.1z"/>' +
       '<path d="M18.6 30.4c-.8 2.4-1.4 4.2-1.8 5h11.4c-.4-.8-1-2.6-1.8-5z"/>' + BASE_PATH,
    q: '<path d="M12.4 24.4L11.8 13.4L14.5 19.6L17.2 12.6L19.85 19.6L22.5 11.4L25.15 19.6L27.8 12.6L30.5 19.6L33.2 13.4L32.6 24.4Z"/>' +
       '<circle cx="11.8" cy="12.6" r="1.6"/><circle cx="17.2" cy="11.8" r="1.7"/><circle cx="22.5" cy="10.6" r="1.9"/>' +
       '<circle cx="27.8" cy="11.8" r="1.7"/><circle cx="33.2" cy="12.6" r="1.6"/>' +
       '<path d="M13.1 24.4h18.8a1.1 1.1 0 0 1 1.1 1.1v1.1a1.1 1.1 0 0 1-1.1 1.1H13.1a1.1 1.1 0 0 1-1.1-1.1v-1.1a1.1 1.1 0 0 1 1.1-1.1z"/>' +
       '<path d="M15.2 27.8h14.6c.9 2.6 1.6 5.2 2 7.6H13.2c.4-2.4 1.1-5 2-7.6z"/>' + BASE_PATH,
    k: '<path d="M21.3 3.6h2.4v2.4h2.4v2.2h-2.4v3.6h-2.4V8.2h-2.4V6h2.4z"/>' +
       '<path d="M22.5 12.2c-4.8 0-8.6 3.2-9.2 7.4h18.4c-.6-4.2-4.4-7.4-9.2-7.4z"/>' +
       '<path d="M14 19.6h17a1.1 1.1 0 0 1 1.1 1.1v1.1a1.1 1.1 0 0 1-1.1 1.1H14a1.1 1.1 0 0 1-1.1-1.1v-1.1a1.1 1.1 0 0 1 1.1-1.1z"/>' +
       '<path d="M16.6 23.4h11.8c.9 4 1.6 8.2 2 12H14.6c.4-3.8 1.1-8 2-12z"/>' + BASE_PATH
  };
  function pieceSvg(ch, cls) {
    const k = String(ch || "").toLowerCase();
    /* the silhouettes are drawn in a 45x45 box with a 24-unit base; a small
       horizontal stretch gives them the weight of a real set on a square */
    return '<svg class="piece ' + (cls || "") + '" data-p="' + esc(k) + '" viewBox="0 0 45 45" aria-hidden="true" focusable="false">' +
      '<g transform="translate(22.5 0) scale(1.12 1) translate(-22.5 0)">' + (PIECES[k] || "") + "</g></svg>";
  }
  const TYPE_NAME = Core.TYPE_NAME;
  const FILES = "abcdefgh";
  const LS_GAME = "evenup.v1";
  const LS_THEME = "evenup.theme";
  const SS_CID = "evenup.cid";
  const TOPIC_PREFIX = "evenup/g/";
  const CODE_ALPHABET = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
  const THEMES = {
    midnight: { name: "Midnight", meta: "#0d1015" },
    day: { name: "Daylight", meta: "#f3efe4" },
    amber: { name: "Amber \u00b7 low blue", meta: "#120d06" },
    slate: { name: "Slate blue", meta: "#0b1220" },
    contrast: { name: "High contrast", meta: "#000000" }
  };
  /* Three independent public brokers, tried in order. Nothing here is ours:
     any of them only relays the JSON that both pages publish. */
  const BROKERS = [
    "wss://broker.emqx.io:8084/mqtt",
    "wss://broker.hivemq.com:8884/mqtt",
    "wss://test.mosquitto.org:8081/mqtt"
  ];

  const S = {
    phase: "setup",        // "setup" | "play"
    removed: [],           // square names taken off the standard army
    side: "w",             // "my side" while setting up
    wn: "", bn: "",        // raw name inputs (defaults applied in state)
    presetId: "even",
    state: null, view: null,
    mode: "local", room: null,
    flip: false,
    sel: -1, targets: [], promo: null, hint: null,
    conn: "off", thinking: false, confirmResign: false, waiting: false,
    fs: false               /* board fills the screen; nothing is persisted */
  };

  /* ---------------- small helpers ---------------- */
  function esc(s) {
    return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
      return c === "&" ? "&amp;" : c === "<" ? "&lt;" : c === ">" ? "&gt;" : "&quot;";
    });
  }
  function sqName(sq) { return FILES[sq & 7] + (1 + (sq >> 4)); }
  function randId(n) {
    const a = new Uint8Array(n);
    if (window.crypto && window.crypto.getRandomValues) window.crypto.getRandomValues(a);
    else for (let i = 0; i < n; i++) a[i] = (Math.random() * 256) | 0;
    let s = "";
    for (let i = 0; i < n; i++) s += CODE_ALPHABET[a[i] % CODE_ALPHABET.length];
    return s;
  }
  let _cid = "";
  function clientId() {
    if (_cid) return _cid;
    let v = "";
    try { v = sessionStorage.getItem(SS_CID) || ""; } catch (e) {}
    if (!/^[A-Za-z0-9_-]{6,40}$/.test(v)) {
      v = "p" + randId(12);
      try { sessionStorage.setItem(SS_CID, v); } catch (e) {}
    }
    _cid = v;
    return v;
  }
  let toastTimer = null;
  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, 2800);
  }

  /* ---------------- theme ---------------- */
  function loadTheme() {
    let t = "midnight";
    try { t = localStorage.getItem(LS_THEME) || "midnight"; } catch (e) {}
    return THEMES[t] ? t : "midnight";
  }
  function applyTheme(id) {
    if (!THEMES[id]) id = "midnight";
    document.documentElement.setAttribute("data-theme", id);
    const m = document.querySelector('meta[name="theme-color"]');
    if (m) m.setAttribute("content", THEMES[id].meta);
    try { localStorage.setItem(LS_THEME, id); } catch (e) {}
    const sel = $("selTheme");
    if (sel && sel.value !== id) sel.value = id;
  }

  /* ---------------- sound: WebAudio synthesis, no files ----------------
     Optional and remembered per browser. Move sounds are derived from the same
     view model as everything else, so a move made on the other device makes a
     sound here too. Browsers only let audio start after a gesture, so the
     context is also unlocked on the first pointerdown anywhere on the page. */
  const LS_SOUND = "evenup.sound";
  const SND_LABEL = { move: "Moves", capture: "Captures", check: "Checks", promote: "Promotions", mate: "Checkmate", draw: "Draw", resign: "Resign" };
  const Snd = { on: true, vol: 70, ev: {}, open: false, ctx: null, master: null, noise: null, key: "", prev: null, last: "", log: [], count: 0 };
  /* The setting is one JSON blob: { on, vol, ev:{event:bool} }. Older builds wrote
     the bare strings "on"/"off", which still read. */
  function loadSound() {
    let raw = null;
    try { raw = localStorage.getItem(LS_SOUND); } catch (e) { return; }
    if (!raw) return;
    if (raw === "off") { Snd.on = false; return; }
    if (raw === "on") { Snd.on = true; return; }
    try {
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return;
      Snd.on = o.on !== false;
      const v = Number(o.vol);
      Snd.vol = isFinite(v) && v >= 0 && v <= 100 ? Math.round(v) : 70;
      if (o.ev && typeof o.ev === "object") {
        Core.SOUND_EVENTS.forEach(function (k) { Snd.ev[k] = o.ev[k] !== false; });
      }
    } catch (e) {}
  }
  function saveSound() {
    try { localStorage.setItem(LS_SOUND, JSON.stringify({ on: Snd.on, vol: Snd.vol, ev: Snd.ev })); } catch (e) {}
  }
  function soundOff(ev) { return Snd.ev[ev] === false; }
  function applyGain() {
    if (Snd.master) { try { Snd.master.gain.value = 0.9 * (Snd.vol / 100); } catch (e) {} }
  }
  function soundCtx() {
    if (Snd.ctx) return Snd.ctx;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    try {
      Snd.ctx = new AC();
      Snd.master = Snd.ctx.createGain();
      Snd.master.gain.value = 0.9 * (Snd.vol / 100);
      Snd.master.connect(Snd.ctx.destination);
      /* a fifth of a second of white noise, reused for every knock */
      const n = Math.floor(Snd.ctx.sampleRate * 0.2);
      const buf = Snd.ctx.createBuffer(1, n, Snd.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      Snd.noise = buf;
    } catch (e) { Snd.ctx = null; return null; }
    return Snd.ctx;
  }
  function unlockSound() {
    const c = soundCtx();
    if (c && c.state === "suspended") { try { c.resume(); } catch (e) {} }
  }
  function playSound(ev, force) {
    if (!force && (!Snd.on || soundOff(ev))) return false;
    const plan = Core.soundPlan(ev);
    if (!plan.length) return false;
    const ctx = Snd.ctx || soundCtx();
    if (!ctx) return false;
    applyGain();
    const t0 = ctx.currentTime + 0.02;
    plan.forEach(function (v) {
      const at = t0 + (v.t || 0) / 1000;
      const dur = Math.max(0.02, (v.d || 60) / 1000);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(Math.max(0.0002, v.g || 0.1), at + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
      g.connect(Snd.master);
      if (v.n) {
        const src = ctx.createBufferSource();
        src.buffer = Snd.noise;
        const bp = ctx.createBiquadFilter();
        bp.type = "bandpass";
        bp.frequency.value = v.n;
        bp.Q.value = 1.1;
        src.connect(bp);
        bp.connect(g);
        src.start(at);
        src.stop(at + dur + 0.02);
      } else {
        const o = ctx.createOscillator();
        o.type = v.w || "sine";
        o.frequency.setValueAtTime(v.f, at);
        o.connect(g);
        o.start(at);
        o.stop(at + dur + 0.02);
      }
    });
    if (ctx.state === "suspended") { try { ctx.resume(); } catch (e) {} }
    Snd.last = ev;
    Snd.count++;
    Snd.log.push(ev);
    if (Snd.log.length > 16) Snd.log.shift();
    return true;
  }
  function toggleSound() {
    Snd.on = !Snd.on;
    saveSound();
    if (Snd.on) { unlockSound(); playSound("move", true); }   /* a tick so you hear it come back */
    render();
    return Snd.on;
  }
  function toggleSoundPanel() { Snd.open = !Snd.open; render(); return Snd.open; }
  function setSound(ev, on) {
    if (Core.SOUND_EVENTS.indexOf(ev) < 0) return;
    Snd.ev[ev] = !!on;
    saveSound();
    if (on) { unlockSound(); playSound(ev, true); }      /* preview what you just turned on */
    render();
  }
  function setVolume(v) {
    const n = Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    Snd.vol = n;
    saveSound();
    applyGain();
    render();
    return Snd.vol;
  }
  /* the per-event checkboxes are built once, from the core's own list */
  function buildSoundPanel() {
    const box = $("sndEvents");
    if (!box || box.children.length) return;
    box.innerHTML = Core.SOUND_EVENTS.map(function (ev) {
      return '<label class="sndchk"><input type="checkbox" id="snd_' + ev + '" data-snd="' + ev + '"><span>' +
        (SND_LABEL[ev] || ev) + "</span></label>";
    }).join("");
  }
  function renderSoundPanel() {
    const panel = $("soundPanel");
    if (!panel) return;
    panel.hidden = !Snd.open;
    $("btnSoundCfg").setAttribute("aria-expanded", Snd.open ? "true" : "false");
    $("sndMaster").checked = Snd.on;
    Core.SOUND_EVENTS.forEach(function (ev) {
      const cb = $("snd_" + ev);
      if (cb) cb.checked = !soundOff(ev);
    });
    const vol = $("sndVol");
    if (vol && +vol.value !== Snd.vol) vol.value = String(Snd.vol);
    $("sndVolOut").textContent = Snd.vol + "%";
  }

  /* ---------------- PGN export ---------------- */
  function pgnText() {
    if (!S.state || S.phase !== "play") return "";
    const d = new Date();
    const p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    return Core.pgn(S.state, {
      date: d.getFullYear() + "." + p2(d.getMonth() + 1) + "." + p2(d.getDate()),
      site: (location.host || "even-up") + (location.pathname || "/"),
      event: "EVEN UP"
    });
  }
  function pgnFileName() {
    const s = S.state || {};
    const d = new Date();
    const p2 = function (n) { return (n < 10 ? "0" : "") + n; };
    const who = [s.wn || "white", s.bn || "black"].join(" vs ")
      .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 44) || "game";
    return "even-up-" + who + "-" + d.getFullYear() + p2(d.getMonth() + 1) + p2(d.getDate()) + ".pgn";
  }
  function exportPgn() {
    const text = pgnText();
    if (!text) { toast("No game to export yet."); return false; }
    const name = pgnFileName();
    try {
      const blob = new Blob([text], { type: "application/x-chess-pgn" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      a.rel = "noopener";
      a.style.display = "none";
      document.body.appendChild(a);
      a.click();
      setTimeout(function () {
        try { document.body.removeChild(a); URL.revokeObjectURL(url); } catch (e) {}
      }, 1500);
      toast("Saved " + name);
      return true;
    } catch (e) {
      toast("This browser would not save the file.");
      return false;
    }
  }

  /* ---------------- who is who ---------------- */
  function nameOf(side) {
    if (S.state) return side === "w" ? S.state.wn : S.state.bn;
    return side === "w" ? "White" : "Black";
  }
  function meSide() {
    if (S.mode !== "remote" || !S.state) return null;
    if (S.state.hostId && S.state.hostId === clientId()) return S.state.host;
    return Core.other(S.state.host);
  }
  function bottomSide() {
    if (S.phase === "setup") return S.flip ? Core.other(S.side) : S.side;
    const me = meSide();
    if (me) return S.flip ? Core.other(me) : me;
    return S.flip ? "b" : "w";
  }
  function canMove() {
    if (S.waiting || !S.view || !S.view.ok) return false;
    if (S.view.status.kind !== "play") return false;
    if (S.mode === "remote") return meSide() === S.view.status.turn;
    return true;
  }

  /* ---------------- setup: handicap over the standard army ---------------- */
  function rebuildSetup() {
    S.state = Core.newState({
      fen: Core.buildFen(S.removed), wn: S.wn, bn: S.bn,
      host: S.side, hostId: "", gen: 1
    });
    S.view = Core.view(S.state);
  }
  function removedSquares(fen) {
    const cur = Core.placementMap(fen) || {};
    const out = [];
    Object.keys(Core.INITIAL).forEach(function (n) {
      if (cur[n] !== Core.INITIAL[n] && Core.INITIAL[n].toLowerCase() !== "k") out.push(n);
    });
    return out;
  }
  function setupClick(sq) {
    const name = sqName(sq);
    const ch = Core.INITIAL[name];
    if (!ch) { toast("Pieces start on the first two ranks."); return; }
    if (ch.toLowerCase() === "k") { toast("Kings stay — take anything else."); return; }
    if (S.removed.indexOf(name) >= 0) S.removed = S.removed.filter(function (n) { return n !== name; });
    else S.removed = S.removed.concat([name]);
    S.removed.sort();
    S.presetId = "";
    rebuildSetup();
    save();
    render();
  }
  function setSide(side) {
    S.side = side === "b" ? "b" : "w";
    S.flip = false;
    if (S.phase === "setup") rebuildSetup();
    render();
    save();
  }
  function applyPreset(id) {
    const p = Core.PRESETS.filter(function (x) { return x.id === id; })[0];
    if (!p || S.phase !== "setup") return;
    const other = Core.other(S.side);
    const keep = S.removed.filter(function (n) { return Core.colorOf(Core.INITIAL[n]) === other; });
    S.removed = keep.concat(Core.presetRemoval(S.side, p.take)).sort();
    S.presetId = p.id;
    rebuildSetup();
    save();
    render();
  }
  function randomHandicap() {
    if (S.phase !== "setup") return;
    const pool = (Core.ARMY[S.side].q || []).concat(Core.ARMY[S.side].r, Core.ARMY[S.side].b, Core.ARMY[S.side].n);
    const other = Core.other(S.side);
    const keep = S.removed.filter(function (n) { return Core.colorOf(Core.INITIAL[n]) === other; });
    const n = 1 + Math.floor(Math.random() * 3);
    const picked = [];
    for (let i = 0; i < n && pool.length; i++) {
      const k = Math.floor(Math.random() * pool.length);
      picked.push(pool.splice(k, 1)[0]);
    }
    S.removed = keep.concat(picked).sort();
    S.presetId = "random";
    rebuildSetup();
    save();
    render();
  }
  function setNames(w, b) {
    S.wn = String(w == null ? "" : w).slice(0, 22);
    S.bn = String(b == null ? "" : b).slice(0, 22);
    if (S.phase === "setup") rebuildSetup();
    render();
    save();
  }

  /* ---------------- one-way render ---------------- */
  function handicapParts(list) {
    const count = {};
    (list || []).forEach(function (t) { count[t] = (count[t] || 0) + 1; });
    const bits = Core.ORDER.filter(function (t) { return count[t]; }).map(function (t) {
      const n = count[t];
      const nm = TYPE_NAME[t] + "s";
      if (n === 1) return "a " + TYPE_NAME[t];
      if (n === 2 && (t === "r" || t === "b" || t === "n")) return "both " + nm;
      return n + " " + nm;
    });
    if (bits.length <= 1) return bits.join("");
    return bits.slice(0, -1).join(", ") + " and " + bits[bits.length - 1];
  }

  function render() {
    const inSetup = S.phase === "setup";
    $("cardSetup").hidden = !inSetup;
    $("cardGame").hidden = inSetup;
    $("playControls").hidden = inSetup;
    $("cardInvite").hidden = !(S.mode === "remote" && !inSetup);
    $("promoBar").hidden = !S.promo;
    $("resignConfirm").hidden = !S.confirmResign;
    renderBoard();
    renderStatus();
    renderScore();
    renderMoves();
    renderSetup();
    renderInvite();
    $("btnSound").textContent = Snd.on ? "Sound on" : "Sound off";
    $("btnSound").setAttribute("aria-pressed", Snd.on ? "true" : "false");
    $("btnPgn").disabled = !(S.state && (S.state.mv || []).length);
    renderSoundPanel();
    soundTick();
    $("btnFsExit").hidden = !S.fs;
    $("btnFs").hidden = inSetup;          /* setup is a side-card job; full screen is for play */
    $("btnFs").textContent = S.fs ? "Exit full screen" : "Full screen";
    if (S.fs) fitFs();
  }

  function renderBoard() {
    const v = S.view;
    const bottom = bottomSide();
    const flip = bottom === "b";
    const board = $("board");
    const active = document.activeElement;
    const focusSq = active && active.dataset && active.dataset.sq ? +active.dataset.sq : -1;
    const taken = {};
    if (S.phase === "setup") S.removed.forEach(function (n) { taken[n] = true; });
    let html = "";
    for (let row = 0; row < 8; row++) {
      const rank = flip ? row : 7 - row;
      for (let col = 0; col < 8; col++) {
        const file = flip ? 7 - col : col;
        const sq = (rank << 4) | file;
        const name = FILES[file] + (rank + 1);
        const cls = ["sq", ((rank + file) & 1) ? "lt" : "dk"];
        if (S.sel === sq) cls.push("sel");
        if (v && v.last && (v.last.from === sq || v.last.to === sq)) cls.push("last");
        if (S.targets.indexOf(sq) >= 0) cls.push(v && v.pieces[sq] ? "cap" : "target");
        if (v && v.checkSq === sq) cls.push("chk");
        if (S.hint && (S.hint.from === sq || S.hint.to === sq)) cls.push("hint");
        let inner = "";
        if (row === 7) inner += '<span class="cf">' + FILES[file] + "</span>";
        if (col === 0) inner += '<span class="cr">' + (rank + 1) + "</span>";
        const ch = v && v.pieces ? v.pieces[sq] : "";
        let label = name;
        if (ch) {
          inner += pieceSvg(ch, Core.colorOf(ch));
          label = name + " " + (Core.colorOf(ch) === "w" ? "white " : "black ") + TYPE_NAME[ch.toLowerCase()];
        } else if (taken[name]) {
          const oc = Core.INITIAL[name];
          inner += pieceSvg(oc, "ghost " + Core.colorOf(oc));
          label = name + " — " + TYPE_NAME[oc.toLowerCase()] + " taken off";
        }
        html += '<button class="' + cls.join(" ") + '" data-sq="' + sq + '" type="button" aria-label="' + label + '">' + inner + "</button>";
      }
    }
    board.innerHTML = html;
    const live = S.phase === "setup" || (!!v && v.ok && v.status.kind === "play" && canMove() && !S.promo && !S.waiting);
    board.classList.toggle("lock", !live);
    board.classList.toggle("waiting", !!S.waiting);
    if (focusSq >= 0) {
      const el = board.querySelector('.sq[data-sq="' + focusSq + '"]');
      if (el && el.focus) { try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); } }
    }
  }

  function subtitle() {
    const parts = [];
    if (S.mode === "remote") {
      const me = meSide();
      parts.push("Across two houses" + (me ? " · you are " + nameOf(me) : ""));
    } else {
      parts.push("One device");
    }
    const v = S.view;
    if (v && v.ok) {
      const h = [];
      if (v.handicap.w.length) h.push(nameOf("w") + " down " + handicapParts(v.handicap.w));
      if (v.handicap.b.length) h.push(nameOf("b") + " down " + handicapParts(v.handicap.b));
      if (h.length) parts.push(h.join(", "));
    }
    return parts.join(" · ");
  }

  function renderStatus() {
    const v = S.view;
    const st = v ? v.status : { kind: "broken" };
    let main = "Set the handicap", sub = "Take pieces off, then start a game.";
    if (S.phase === "play") {
      if (S.waiting) {
        main = "Joining the room…";
        sub = "Waiting for the other player's position to arrive.";
      } else if (st.kind === "broken") {
        main = "Position unreadable";
        sub = (v && v.error) || "";
      } else if (st.kind === "resign") {
        main = nameOf(st.loser) + " resigned";
        sub = nameOf(st.winner) + " wins";
      } else if (st.kind === "checkmate") {
        main = "Checkmate — " + nameOf(st.winner) + " wins";
        sub = "Tap Rematch for a new game with the sides swapped.";
      } else if (st.kind === "stalemate") {
        main = "Stalemate — a draw";
        sub = "No legal move, and no check.";
      } else if (st.kind === "draw") {
        main = "Draw — " + st.why;
        sub = "Tap Rematch for a new game.";
      } else {
        const mine = S.mode === "remote" && meSide() === st.turn;
        main = mine ? "Your move" : nameOf(st.turn) + " to move";
        if (st.check) main = "Check — " + main.toLowerCase();
        sub = subtitle();
      }
    } else if (S.removed.length) {
      sub = "Taken off: " + S.removed.length + (S.removed.length === 1 ? " piece" : " pieces") + ".";
    }
    $("status").textContent = main;
    $("statusSub").textContent = sub;
  }

  function renderScore() {
    const v = S.view;
    $("nameW").textContent = nameOf("w");
    $("nameB").textContent = nameOf("b");
    $("matW").textContent = String(v ? v.material.w : 0);
    $("matB").textContent = String(v ? v.material.b : 0);
    const turn = v && v.status.kind === "play" ? v.status.turn : null;
    $("scoreW").classList.toggle("turn", turn === "w");
    $("scoreB").classList.toggle("turn", turn === "b");
    let line = "";
    if (v && v.ok) {
      const bits = [];
      if (v.handicap.w.length) bits.push(nameOf("w") + " starts without " + handicapParts(v.handicap.w));
      if (v.handicap.b.length) bits.push(nameOf("b") + " starts without " + handicapParts(v.handicap.b));
      line = bits.length ? bits.join("; ") : "Even armies";
      const d = v.material.w - v.material.b;
      if (d > 0) line += " — " + nameOf("w") + " up " + d + " points";
      else if (d < 0) line += " — " + nameOf("b") + " up " + (-d) + " points";
    }
    $("handicapLine").textContent = line;
    const st = v ? v.status.kind : "";
    $("btnResign").disabled = !(S.phase === "play" && st === "play" && !S.waiting);
    $("btnHint").disabled = !(S.phase === "play" && st === "play" && !S.waiting) || S.thinking;
    $("btnHint").textContent = S.thinking ? "Thinking…" : "Hint";
  }

  function renderMoves() {
    const v = S.view;
    const list = $("moveList");
    if (!v || !v.rows.length) {
      list.innerHTML = '<li class="empty">No moves yet.</li>';
      return;
    }
    const lastN = v.rows.length;
    let html = "";
    for (let i = 0; i < v.rows.length; i++) {
      const r = v.rows[i];
      const cw = (r.n === lastN && !r.b) ? " cur" : "";
      const cb = (r.n === lastN && r.b) ? " cur" : "";
      html += '<li><span class="mn">' + r.n + '.</span><span class="mv' + cw + '">' + esc(r.w) +
        '</span><span class="mv' + cb + '">' + esc(r.b || "") + "</span></li>";
    }
    list.innerHTML = html;
    const sc = $("moveScroll");
    sc.scrollTop = sc.scrollHeight;
  }

  function renderSetup() {
    if (S.phase !== "setup") return;
    $("segWhite").setAttribute("aria-pressed", S.side === "w" ? "true" : "false");
    $("segBlack").setAttribute("aria-pressed", S.side === "b" ? "true" : "false");
    if ($("inNameW").value !== S.wn) $("inNameW").value = S.wn;
    if ($("inNameB").value !== S.bn) $("inNameB").value = S.bn;
    const chips = $("presetRow").querySelectorAll("[data-preset]");
    for (let i = 0; i < chips.length; i++) {
      chips[i].setAttribute("aria-pressed", chips[i].dataset.preset === S.presetId ? "true" : "false");
    }
    let rl = "";
    const rem = S.removed.filter(function (n) { return Core.INITIAL[n]; });
    if (!rem.length) rl = "Nothing taken off yet — both sides have a full army.";
    else {
      ["w", "b"].forEach(function (side) {
        const sqs = rem.filter(function (n) { return Core.colorOf(Core.INITIAL[n]) === side; });
        if (!sqs.length) return;
        const glyphs = sqs.map(function (n) {
          return '<span class="g">' + pieceSvg(Core.INITIAL[n], "pin " + side) + "</span>";
        }).join(" ");
        const pts = Core.points(sqs.map(function (n) { return Core.INITIAL[n].toLowerCase(); }));
        rl += "<span><b>" + esc(nameOf(side)) + "</b> " + glyphs + " &minus;" + pts + "</span>";
      });
    }
    $("removedList").innerHTML = rl;
    const v = S.view;
    let ml = "";
    if (v) {
      const d = v.material.w - v.material.b;
      ml = nameOf("w") + " " + v.material.w + " · " + nameOf("b") + " " + v.material.b;
      if (d > 0) ml += "  →  " + nameOf("b") + " down " + d;
      else if (d < 0) ml += "  →  " + nameOf("w") + " down " + (-d);
      else ml += "  →  level";
    }
    $("matLine").textContent = ml;
  }

  function renderInvite() {
    if (S.mode !== "remote" || S.phase !== "play" || !S.room) return;
    const url = inviteUrl();
    if ($("inviteLink").value !== url) $("inviteLink").value = url;
    const dot = $("connDot");
    dot.setAttribute("data-state", S.conn);
    $("connText").textContent =
      S.conn === "live" ? "Live — moves arrive by themselves" :
      S.conn === "connecting" ? "Connecting…" :
      S.conn === "down" ? "Relay unreachable — send the link after your move" :
      "Not connected";
  }

  /* ---------------- moves ---------------- */
  function commit(next) {
    S.state = next;
    S.view = Core.view(next);
    S.sel = -1; S.targets = []; S.promo = null; S.hint = null; S.confirmResign = false;
    save();
    syncHash();
    render();
    if (S.mode === "remote") publishState(120);
  }
  function playUci(uci) {
    if (!S.state || S.phase !== "play") return false;
    const next = Object.assign({}, S.state, { mv: S.state.mv.concat([uci]) });
    if (Core.replay(next).error) { toast("That move is not legal."); return false; }
    commit(Core.normalizeState(next));
    return true;
  }
  function select(sq) {
    S.sel = sq;
    S.targets = [];
    const v = S.view;
    if (v && v.ok) {
      v.legal.forEach(function (m) {
        if (m.from === sq && S.targets.indexOf(m.to) < 0) S.targets.push(m.to);
      });
    }
    render();
  }
  function onSquare(sq) {
    if (S.phase === "setup") { setupClick(sq); return; }
    const v = S.view;
    if (S.waiting || !v || !v.ok) return;
    if (v.status.kind !== "play") return;
    const ch = v.pieces[sq];
    if (!canMove()) {
      if (ch && Core.colorOf(ch) === v.status.turn) toast("It is " + nameOf(v.status.turn) + "'s move.");
      if (S.sel >= 0) { S.sel = -1; S.targets = []; render(); }
      return;
    }
    if (S.sel === sq) { S.sel = -1; S.targets = []; render(); return; }
    if (ch && Core.colorOf(ch) === v.side) { select(sq); return; }
    if (S.sel >= 0) {
      const cand = v.legal.filter(function (m) { return m.from === S.sel && m.to === sq; });
      if (cand.length) {
        if (cand.length > 1) { S.promo = { from: S.sel, to: sq }; render(); return; }
        playUci(cand[0].uci);
        return;
      }
    }
    S.sel = -1; S.targets = []; render();
  }
  function onPromo(type) {
    if (!S.promo) return;
    const ch = { 5: "q", 4: "r", 3: "b", 2: "n" }[+type];
    if (!ch) return;
    const from = S.promo.from, to = S.promo.to;
    S.promo = null;
    playUci(sqName(from) + sqName(to) + ch);
  }

  /* ---------------- session: local, link, live ---------------- */
  function playLocal() {
    relayStop();
    S.mode = "local"; S.room = null; S.phase = "play"; S.waiting = false;
    S.state = Core.newState({ fen: Core.buildFen(S.removed), wn: S.wn, bn: S.bn, host: S.side, hostId: "", gen: 1 });
    S.view = Core.view(S.state);
    save();
    syncHash();
    render();
  }
  function playRemote() {
    S.room = randId(6);
    S.mode = "remote"; S.phase = "play"; S.waiting = false;
    S.state = Core.newState({
      fen: Core.buildFen(S.removed), wn: S.wn, bn: S.bn,
      host: S.side, hostId: clientId(), gen: 1
    });
    S.view = Core.view(S.state);
    save();
    syncHash();
    render();
    relayStart();
    publishState(0);
  }
  function enterSetup(keep) {
    if (S.fs) setFs(false);
    relayStop();
    S.mode = "local"; S.room = null;
    S.waiting = false; S.conn = "off";
    S.sel = -1; S.targets = []; S.promo = null; S.hint = null; S.confirmResign = false;
    S.flip = false;
    if (!keep) { S.removed = []; S.presetId = "even"; }
    S.phase = "setup";
    rebuildSetup();
    save();
    syncHash();
    render();
  }
  function rematch() {
    if (!S.state) return;
    const mySide = S.mode === "remote" ? (meSide() || S.state.host) : Core.other(S.state.host);
    const next = Object.assign({}, S.state, {
      gen: (S.state.gen || 1) + 1, mv: [], res: "", host: mySide, hostId: clientId()
    });
    commit(Core.normalizeState(next));
  }
  function doResign() {
    if (!S.state || !S.view || S.view.status.kind !== "play") return;
    const loser = S.mode === "remote" ? (meSide() || S.view.status.turn) : S.view.status.turn;
    S.confirmResign = false;
    commit(Core.normalizeState(Object.assign({}, S.state, { res: loser })));
  }
  function flip() { S.flip = !S.flip; render(); save(); }

  /* One decision per render: compare the position we last saw with this one.
     The first render after boot only records the key, so restoring a game or
     opening a link is silent; a rematch (no moves) is silent too. */
  function soundTick() {
    const v = S.view;
    if (!v || !v.ok || !S.state) return;
    let pieces = 0;
    for (const k in v.pieces) pieces++;
    const sans = v.sans;
    const sig = {
      mv: (S.state.mv || []).length,
      kind: v.status.kind,
      check: !!v.status.check,
      pieces: pieces,
      promo: sans.length ? /[=]/.test(sans[sans.length - 1]) : false
    };
    const key = [sig.mv, sig.kind, sig.pieces].join(":");
    if (Snd.key === "") { Snd.key = key; Snd.prev = sig; return; }
    if (key === Snd.key) return;
    const prev = Snd.prev || sig;
    Snd.key = key;
    Snd.prev = sig;
    if (S.phase !== "play" || !Snd.on) return;
    if (sig.mv === 0) return;
    const ev = Core.soundEvent(prev, sig);
    if (ev) playSound(ev);
  }

  /* Full screen: the board fills the window and everything else steps aside.
     Two layers on purpose — the Fullscreen API where the browser allows it,
     and a CSS-only fill-the-viewport mode underneath, so a refused or
     unsupported request still gives a full-screen board. */
  function fitFs() {
    if (!S.fs) return;
    const col = document.querySelector(".boardcol");
    const wrap = $("boardWrap");
    if (!col || !wrap) return;
    const kids = [];
    for (let i = 0; i < col.children.length; i++) {
      const c = col.children[i];
      if (c !== wrap && !c.hidden) kids.push(c);
    }
    let used = 16 + 4 * (kids.length + 1);          /* padding + gaps */
    kids.forEach(function (c) { used += c.getBoundingClientRect().height; });
    const size = Math.max(180, Math.floor(Math.min(col.clientWidth - 16, col.clientHeight - used)));
    wrap.style.width = size + "px";
    wrap.style.height = size + "px";
  }
  function setFs(on) {
    on = !!on;
    if (S.fs === on) return;
    S.fs = on;
    document.documentElement.classList.toggle("fs", on);
    const el = document.documentElement;
    if (on) {
      const req = el.requestFullscreen || el.webkitRequestFullscreen;
      if (req) { try { const p = req.call(el); if (p && p.catch) p.catch(function () {}); } catch (e) {} }
    } else {
      $("boardWrap").style.width = "";
      $("boardWrap").style.height = "";
      const ex = document.exitFullscreen || document.webkitExitFullscreen;
      if ((document.fullscreenElement || document.webkitFullscreenElement) && ex) {
        try { const p = ex.call(document); if (p && p.catch) p.catch(function () {}); } catch (e) {}
      }
    }
    render();
  }
  function toggleFs() { setFs(!S.fs); }

  function save() {
    try {
      localStorage.setItem(LS_GAME, JSON.stringify({
        phase: S.phase, removed: S.removed, side: S.side, wn: S.wn, bn: S.bn,
        mode: S.mode, room: S.room, state: S.state, flip: S.flip, presetId: S.presetId
      }));
    } catch (e) {}
  }
  function loadSaved() {
    try {
      const raw = localStorage.getItem(LS_GAME);
      if (!raw) return null;
      const o = JSON.parse(raw);
      if (!o || typeof o !== "object") return null;
      if (!Core.normalizeState(o.state)) return null;
      return o;
    } catch (e) { return null; }
  }
  function parseHash() {
    const out = { room: null, state: null };
    const h = String(location.hash || "").replace(/^#/, "");
    if (!h) return out;
    h.split("&").forEach(function (pair) {
      const i = pair.indexOf("=");
      const k = i < 0 ? pair : pair.slice(0, i);
      const v = i < 0 ? "" : pair.slice(i + 1);
      if (k === "r" && /^[A-Za-z0-9]{4,24}$/.test(v)) out.room = v.toUpperCase();
      if (k === "s") out.state = Core.decodeState(v);
    });
    return out;
  }
  function inviteUrl() {
    if (!S.room || !S.state) return "";
    return location.href.split("#")[0] + "#r=" + S.room + "&s=" + Core.encodeState(S.state);
  }
  function syncHash() {
    let want = "";
    if (S.mode === "remote" && S.room && S.state) want = "#r=" + S.room + "&s=" + Core.encodeState(S.state);
    if (want === String(location.hash || "")) return;
    try { history.replaceState(null, "", want || (location.pathname + location.search)); }
    catch (e) { try { if (want) location.hash = want; } catch (e2) {} }
  }
  function copyInvite() {
    const url = inviteUrl();
    if (!url) return;
    function ok() { toast("Link copied — send it over."); }
    function manual() {
      const el = $("inviteLink");
      el.focus();
      try { el.select(); } catch (e) {}
      toast("Copy the link from the box above.");
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(ok, manual);
    } else manual();
  }

  /* ---------------- relay: minimal MQTT 3.1.1 over WebSocket ----------------
     A room is mirrored on ALL three public brokers at once: every one is
     subscribed, every message goes to every one that is up. Picking one broker
     and failing over to the next on error looks tidy and is the bug this
     replaced: if one end fails over and the other does not, both sit "live" on
     different brokers and never hear each other. With a link per broker the
     two ends only need one common broker, whichever it is. */
  const Mq = { want: false, topic: "", links: [], pubTimer: null, state: "off", heard: 0 };

  function encVar(n) {
    const o = [];
    do { let d = n % 128; n = Math.floor(n / 128); if (n > 0) d |= 128; o.push(d); } while (n > 0);
    return o;
  }
  function encStr(s) {
    const b = new TextEncoder().encode(s);
    return [b.length >> 8, b.length & 255].concat(Array.from(b));
  }
  function pkt(head, body) { return new Uint8Array([head].concat(encVar(body.length), body)); }

  function setConn(s) {
    if (Mq.state === s) return;
    Mq.state = s;
    S.conn = s;
    renderInvite();
  }
  function liveBroker() {
    for (let i = 0; i < Mq.links.length; i++) if (Mq.links[i].state === "live") return Mq.links[i].url;
    return BROKERS[0];
  }
  function refreshConn() {
    let live = 0, trying = 0;
    Mq.links.forEach(function (l) { if (l.state === "live") live++; else if (l.state === "connecting") trying++; });
    setConn(live ? "live" : (trying ? "connecting" : (Mq.want ? "down" : "off")));
  }
  function relayStart() {
    relayStop();
    Mq.want = true;
    Mq.topic = TOPIC_PREFIX + S.room;
    Mq.heard = 0;
    Mq.links = BROKERS.map(function (url) {
      return { url: url, ws: null, state: "off", fails: 0, retry: null, ping: null, openTimer: null };
    });
    Mq.links.forEach(connectLink);
  }
  function relayStop() {
    Mq.want = false;
    clearTimeout(Mq.pubTimer);
    Mq.links.forEach(function (l) {
      clearTimeout(l.retry); clearTimeout(l.ping); clearTimeout(l.openTimer);
      const ws = l.ws;
      l.ws = null;
      if (ws) { try { ws.close(); } catch (e) {} }
    });
    Mq.links = [];
    Mq.state = "off";
    S.conn = "off";
    renderInvite();
  }
  function connectLink(l) {
    if (!Mq.want || !S.room) return;
    clearTimeout(l.retry);
    let ws = null;
    try { ws = new WebSocket(l.url, "mqtt"); } catch (e) { linkLost(l); return; }
    l.ws = ws;
    ws.binaryType = "arraybuffer";
    l.state = "connecting";
    refreshConn();
    /* a socket that never opens is a failure, not a state to sit in */
    clearTimeout(l.openTimer);
    l.openTimer = setTimeout(function () {
      if (l.ws === ws && l.state === "connecting") { l.ws = null; try { ws.close(); } catch (e) {} linkLost(l); }
    }, 6000);
    ws.onopen = function () {
      try { ws.send(pkt(0x10, encStr("MQTT").concat([4, 2, 0, 45], encStr(clientId())))); }
      catch (e) { linkLost(l); }
    };
    ws.onmessage = function (ev) { if (l.ws === ws) linkPacket(l, new Uint8Array(ev.data)); };
    ws.onclose = function () { if (l.ws === ws) { l.ws = null; linkLost(l); } };
    ws.onerror = function () {};
  }
  function linkLost(l) {
    clearTimeout(l.ping); clearTimeout(l.openTimer);
    if (l.state === "down") return;
    l.state = "down";
    refreshConn();
    if (!Mq.want) return;
    l.fails++;
    const wait = Math.min(12000, Math.round(900 * Math.pow(1.6, Math.min(6, l.fails))));
    clearTimeout(l.retry);
    l.retry = setTimeout(function () { connectLink(l); }, wait);
  }
  function sendOn(l, m, retain) {
    if (!l.ws || l.state !== "live") return false;
    try {
      l.ws.send(pkt(retain ? 0x31 : 0x30,
        encStr(Mq.topic).concat(Array.from(new TextEncoder().encode(JSON.stringify(m))))));
      return true;
    } catch (e) { return false; }
  }
  function linkPacket(l, b) {
    const type = b[0] >> 4;
    if (type === 2) {
      if (b[3] !== 0) { linkLost(l); return; }
      l.fails = 0;
      l.state = "live";
      refreshConn();
      const ws = l.ws;
      if (!ws) return;
      try {
        ws.send(pkt(0x82, [0, 7].concat(encStr(Mq.topic), [0])));    /* subscribe */
        sendOn(l, { t: "hi", by: clientId() }, false);
        /* this broker gets our snapshot too, retained, so whoever joins here finds it */
        if (S.state) sendOn(l, { t: "s", st: S.state, by: clientId() }, true);
      } catch (e) { linkLost(l); return; }
      clearTimeout(l.openTimer);
      clearTimeout(l.ping);
      l.ping = setTimeout(function ping() {
        if (l.ws && l.state === "live") {
          try { l.ws.send(new Uint8Array([0xC0, 0])); } catch (e) {}
          l.ping = setTimeout(ping, 20000);
        }
      }, 20000);
    } else if (type === 3) {
      let i = 1, mul = 1, len = 0, d;
      do { d = b[i++]; len += (d & 127) * mul; mul *= 128; } while (d & 128);
      const qos = (b[0] >> 1) & 3;
      const tl = (b[i] << 8) | b[i + 1];
      i += 2;
      const topic = new TextDecoder().decode(b.slice(i, i + tl));
      i += tl;
      if (qos > 0) i += 2;
      if (topic !== Mq.topic) return;
      relayIn(new TextDecoder().decode(b.slice(i)));
    }
  }
  function relaySend(m, retain) {
    let any = false;
    Mq.links.forEach(function (l) { if (sendOn(l, m, retain)) any = true; });
    return any;
  }
  function publishState(delay) {
    if (S.mode !== "remote" || !S.room || !S.state) return;
    clearTimeout(Mq.pubTimer);
    Mq.pubTimer = setTimeout(function () {
      Mq.pubTimer = null;
      relaySend({ t: "s", st: S.state, by: clientId() }, true);
    }, delay || 0);
  }
  function relayIn(text) {
    let m = null;
    try { m = JSON.parse(text); } catch (e) { return; }
    if (!m || typeof m !== "object") return;
    if (m.by && m.by === clientId()) return;
    Mq.heard = (Mq.heard || 0) + 1;
    if (m.t === "hi") {
      if (S.state && Core.progress(S.state) > 0) publishState(150);
      return;
    }
    if (m.t !== "s") return;
    const rem = Core.normalizeState(m.st);
    if (!rem) return;
    const cmp = S.state ? Core.compareStates(rem, S.state) : 1;
    if (cmp > 0) adopt(rem);
    else if (cmp < 0) publishState(250);
  }
  function adopt(rem) {
    const prevGen = S.state ? S.state.gen : 0;
    const wasWaiting = S.waiting;
    S.state = rem;
    S.phase = "play";
    S.waiting = false;
    S.sel = -1; S.targets = []; S.promo = null; S.hint = null; S.confirmResign = false;
    S.view = Core.view(rem);
    save();
    syncHash();
    render();
    if (wasWaiting) toast("Joined — the position is here.");
    else if (rem.gen > prevGen) toast("New game started on the other side.");
    else toast("Move received.");
  }

  /* ---------------- hint worker (same engine, no opponent) ---------------- */
  function SearchGlue() {
    self.onmessage = function (ev) {
      const msg = ev.data;
      if (!msg || msg.cmd !== "search") return;
      try {
        const pos = new ChessCore.Position(msg.fen);
        const res = pos.searchBest({ maxDepth: msg.maxDepth || 4, timeMs: msg.timeMs || 0 });
        self.postMessage({ type: "best", id: msg.id, uci: res.bestUci, san: res.bestSan, score: res.score, depth: res.depth });
      } catch (e) {
        self.postMessage({ type: "err", id: msg.id, message: String((e && e.message) || e) });
      }
    };
  }
  let worker = null, workerUrl = null, jobId = 0;
  function ensureWorker() {
    if (worker) return worker;
    workerUrl = URL.createObjectURL(new Blob(
      ['"use strict";\nconst ChessCore = (' + PerftCoreFactory.toString() + ')();\n(' + SearchGlue.toString() + ')();\n'],
      { type: "text/javascript" }));
    worker = new Worker(workerUrl);
    worker.onmessage = function (ev) {
      const m = ev.data;
      if (!m || m.id !== jobId) return;
      S.thinking = false;
      if (m.type === "best" && m.uci) {
        const from = Core.placeSq(m.uci.slice(0, 2));
        const to = Core.placeSq(m.uci.slice(2, 4));
        S.hint = { from: from, to: to, san: m.san || m.uci };
        toast("Try " + S.hint.san);
      } else if (m.type === "err") {
        toast("No hint available.");
      }
      render();
    };
    worker.onerror = function () { S.thinking = false; render(); };
    return worker;
  }
  function askHint() {
    const v = S.view;
    if (!v || !v.ok || v.status.kind !== "play" || S.thinking || S.waiting) return;
    S.thinking = true;
    render();
    jobId++;
    ensureWorker().postMessage({ cmd: "search", id: jobId, fen: v.fen, maxDepth: 5, timeMs: 700 });
  }

  /* ---------------- boot ---------------- */
  function onBoardClick(ev) {
    const t = ev.target;
    const btn = t && t.closest ? t.closest(".sq") : null;
    if (!btn) return;
    onSquare(+btn.dataset.sq);
  }
  function onPresetClick(ev) {
    const t = ev.target;
    const chip = t && t.closest ? t.closest("[data-preset],[data-random]") : null;
    if (!chip) return;
    if (chip.dataset.random) randomHandicap();
    else applyPreset(chip.dataset.preset);
  }
  function onPromoClick(ev) {
    const t = ev.target;
    const btn = t && t.closest ? t.closest("[data-promo]") : null;
    if (btn) onPromo(btn.dataset.promo);
  }

  function joinFromHash(h) {
    S.mode = "remote";
    S.room = h.room || randId(6);
    if (h.state) {
      S.state = h.state;
      S.phase = "play";
      S.waiting = false;
      S.removed = removedSquares(h.state.fen);
      S.view = Core.view(h.state);
    } else {
      S.state = Core.newState({ fen: Core.buildFen([]), wn: "White", bn: "Black", host: "w", hostId: "", gen: 1 });
      S.view = Core.view(S.state);
      S.phase = "play";
      S.waiting = true;
    }
    save();
    syncHash();
    render();
    relayStart();
  }

  function restore(o) {
    S.removed = Array.isArray(o.removed) ? o.removed.filter(function (n) { return !!Core.INITIAL[n]; }) : [];
    S.side = o.side === "b" ? "b" : "w";
    S.wn = typeof o.wn === "string" ? o.wn : "";
    S.bn = typeof o.bn === "string" ? o.bn : "";
    S.flip = !!o.flip;
    S.presetId = typeof o.presetId === "string" ? o.presetId : "";
    S.state = Core.normalizeState(o.state);
    S.view = Core.view(S.state);
    S.phase = "play";
    if (o.mode === "remote" && o.room && /^[A-Za-z0-9]{4,24}$/.test(o.room)) {
      S.mode = "remote";
      S.room = String(o.room).toUpperCase();
      relayStart();
    } else {
      S.mode = "local";
      S.room = null;
    }
    syncHash();
  }

  function boot() {
    const sel = $("selTheme");
    Object.keys(THEMES).forEach(function (id) {
      const o = document.createElement("option");
      o.value = id;
      o.textContent = THEMES[id].name;
      sel.appendChild(o);
    });
    applyTheme(loadTheme());
    sel.addEventListener("change", function () { applyTheme(sel.value); });

    $("presetRow").innerHTML = Core.PRESETS.map(function (p) {
      return '<button class="chip" type="button" data-preset="' + p.id + '" aria-pressed="false">' + esc(p.label) + "</button>";
    }).join("") + '<button class="chip" type="button" data-random="1">Surprise me</button>';
    $("presetRow").addEventListener("click", onPresetClick);
    $("board").addEventListener("click", onBoardClick);
    $("promoBar").addEventListener("click", onPromoClick);
    $("segWhite").addEventListener("click", function () { setSide("w"); });
    $("segBlack").addEventListener("click", function () { setSide("b"); });
    $("inNameW").addEventListener("input", function () { setNames($("inNameW").value, S.bn); });
    $("inNameB").addEventListener("input", function () { setNames(S.wn, $("inNameB").value); });
    $("btnPlayLocal").addEventListener("click", playLocal);
    $("btnPlayRemote").addEventListener("click", playRemote);
    $("btnFlip").addEventListener("click", flip);
    $("btnHint").addEventListener("click", askHint);
    $("btnNew").addEventListener("click", function () { enterSetup(true); });
    $("btnResign").addEventListener("click", function () { S.confirmResign = true; render(); });
    $("btnResignNo").addEventListener("click", function () { S.confirmResign = false; render(); });
    $("btnResignYes").addEventListener("click", doResign);
    $("btnCopy").addEventListener("click", copyInvite);
    $("btnSound").addEventListener("click", toggleSound);
    $("btnSoundCfg").addEventListener("click", toggleSoundPanel);
    $("btnPgn").addEventListener("click", exportPgn);
    $("sndMaster").addEventListener("change", function () {
      Snd.on = !!$("sndMaster").checked;
      saveSound();
      if (Snd.on) { unlockSound(); playSound("move", true); }
      render();
    });
    $("sndEvents").addEventListener("change", function (e) {
      const ev = e.target && e.target.getAttribute ? e.target.getAttribute("data-snd") : "";
      if (ev) setSound(ev, !!e.target.checked);
    });
    $("sndVol").addEventListener("input", function () { setVolume($("sndVol").value); });
    $("sndVol").addEventListener("change", function () { unlockSound(); playSound("move", true); });
    document.addEventListener("pointerdown", function () { if (Snd.on) unlockSound(); }, { capture: true, passive: true });
    $("btnFs").addEventListener("click", toggleFs);
    $("btnFsExit").addEventListener("click", function () { setFs(false); });
    ["fullscreenchange", "webkitfullscreenchange"].forEach(function (ev) {
      document.addEventListener(ev, function () {
        /* the browser dropped full screen (Esc): leave the mode with it */
        if (S.fs && !(document.fullscreenElement || document.webkitFullscreenElement)) setFs(false);
      });
    });
    document.addEventListener("keydown", function (e) {
      if ((e.key === "Escape" || e.key === "Esc") && S.fs) setFs(false);
    });
    window.addEventListener("resize", function () { if (S.fs) fitFs(); });

    loadSound();
    buildSoundPanel();
    const h = parseHash();
    if (h.room || h.state) {
      joinFromHash(h);
    } else {
      const saved = loadSaved();
      if (saved && saved.phase === "play") {
        restore(saved);
        save();
      } else {
        if (saved) {
          S.removed = (saved.removed || []).filter(function (n) { return !!Core.INITIAL[n]; });
          S.side = saved.side === "b" ? "b" : "w";
          S.wn = typeof saved.wn === "string" ? saved.wn : "";
          S.bn = typeof saved.bn === "string" ? saved.bn : "";
          S.presetId = typeof saved.presetId === "string" ? saved.presetId : "even";
        }
        S.phase = "setup";
        rebuildSetup();
      }
    }
    render();
  }

  window.EVENUP = {
    state: function () {
      return {
        phase: S.phase, mode: S.mode, room: S.room, side: S.side, removed: S.removed.slice(),
        sel: S.sel, targets: S.targets.slice(), promo: S.promo, conn: Mq.state, waiting: S.waiting,
        me: meSide(), flip: S.flip, thinking: S.thinking, preset: S.presetId, fs: S.fs, sound: Snd.on,
        broker: liveBroker()
      };
    },
    game: function () { return S.state ? JSON.parse(JSON.stringify(S.state)) : null; },
    view: function () {
      if (!S.view) return null;
      return {
        fen: S.view.fen, status: S.view.status, material: S.view.material, handicap: S.view.handicap,
        sans: S.view.sans.slice(), legal: S.view.legal.length, pieces: Object.assign({}, S.view.pieces),
        rows: S.view.rows, last: S.view.last, checkSq: S.view.checkSq, error: S.view.error
      };
    },
    dom: function () {
      return {
        squares: document.querySelectorAll("#board .sq").length,
        pieces: document.querySelectorAll("#board .piece:not(.ghost)").length,
        ghosts: document.querySelectorAll("#board .piece.ghost").length,
        status: $("status").textContent, sub: $("statusSub").textContent,
        rows: document.querySelectorAll("#moveList li").length,
        emptyRow: document.querySelectorAll("#moveList li.empty").length,
        moves: [].map.call(document.querySelectorAll("#moveList .mv"), function (e) { return e.textContent; }),
        matW: $("matW").textContent, matB: $("matB").textContent,
        handicapLine: $("handicapLine").textContent,
        removed: $("removedList").textContent, matLine: $("matLine").textContent,
        invite: $("inviteLink").value, inviteShown: !$("cardInvite").hidden,
        setupShown: !$("cardSetup").hidden, gameShown: !$("cardGame").hidden,
        conn: $("connText").textContent, connState: $("connDot").getAttribute("data-state"),
        promoHidden: $("promoBar").hidden, toast: $("toast").hidden ? "" : $("toast").textContent,
        theme: document.documentElement.getAttribute("data-theme"),
        themeValue: $("selTheme").value,
        metaColor: document.querySelector('meta[name="theme-color"]').content,
        resignDisabled: $("btnResign").disabled, hintDisabled: $("btnHint").disabled,
        flipLab: $("btnFlip").textContent,
        fs: S.fs, fsClass: document.documentElement.classList.contains("fs"),
        fsExitHidden: $("btnFsExit").hidden, fsLab: $("btnFs").textContent,
        soundLab: $("btnSound").textContent,
        soundPressed: $("btnSound").getAttribute("aria-pressed"),
        boardW: Math.round($("board").getBoundingClientRect().width),
        boardH: Math.round($("board").getBoundingClientRect().height)
      };
    },
    core: Core, themes: THEMES, brokers: BROKERS, pieceSvg: pieceSvg,
    onSquare: onSquare, play: playUci, playLocal: playLocal, playRemote: playRemote,
    enterSetup: enterSetup, rematch: rematch, doResign: doResign, flip: flip, askHint: askHint,
    setSide: setSide, applyPreset: applyPreset, randomHandicap: randomHandicap, setNames: setNames,
    setFs: setFs, toggleFs: toggleFs, toggleSound: toggleSound, playSound: playSound,
    sound: function () {
      return {
        on: Snd.on, vol: Snd.vol, ev: Object.assign({}, Snd.ev), open: Snd.open,
        gain: Snd.master ? Math.round(Snd.master.gain.value * 100) / 100 : -1,
        last: Snd.last, log: Snd.log.slice(), count: Snd.count,
        ctx: Snd.ctx ? Snd.ctx.state : "none", plan: Core.soundPlan(Snd.last).length
      };
    },
    pgn: pgnText, exportPgn: exportPgn, pgnFileName: pgnFileName,
    setSound: setSound, setVolume: setVolume, toggleSoundPanel: toggleSoundPanel,
    inviteUrl: inviteUrl, copyInvite: copyInvite, relayState: function () { return Mq.state; }
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
