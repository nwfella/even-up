/* EVEN UP — game logic core. Pure functions over the vendored perft engine.
   No DOM, no network, no timers, no Math.random: everything below is what the
   tier-1 gate can lift out of index.html and prove in Node. */
function EvenCoreFactory(CH) {
  "use strict";

  const WHITE = 0, BLACK = 1;
  const FILES = "abcdefgh";
  const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
  const TYPE_NAME = { p: "pawn", n: "knight", b: "bishop", r: "rook", q: "queen", k: "king" };
  const ORDER = ["q", "r", "b", "n", "p"];

  /* Standard army: square name -> piece letter, for both colours. */
  const INITIAL = (function () {
    const m = {};
    const back = "RNBQKBNR";
    for (let f = 0; f < 8; f++) {
      m[FILES[f] + "1"] = back[f];
      m[FILES[f] + "2"] = "P";
      m[FILES[f] + "7"] = "p";
      m[FILES[f] + "8"] = back[f].toLowerCase();
    }
    return m;
  })();

  /* Squares of each colour's army, by type, in the order a preset gives them up. */
  const ARMY = (function () {
    const out = { w: {}, b: {} };
    Object.keys(INITIAL).forEach(function (name) {
      const ch = INITIAL[name];
      const side = ch === ch.toLowerCase() ? "b" : "w";
      const t = ch.toLowerCase();
      (out[side][t] = out[side][t] || []).push(name);
    });
    // pawns: take from the middle first so the outer files keep their shape
    ["w", "b"].forEach(function (s) {
      const p = out[s].p;
      if (p) out[s].p = ["e", "d", "c", "f", "b", "g", "a", "h"].map(function (f) { return f + p[0][1]; });
    });
    return out;
  })();

  /* ---------------- modest helpers ---------------- */
  function other(side) { return side === "w" ? "b" : "w"; }
  function colorOf(ch) { return ch === ch.toLowerCase() ? "b" : "w"; }
  function placeSq(name) {
    return ((String(name).charCodeAt(1) - 49) << 4) | (String(name).charCodeAt(0) - 97);
  }
  function pchar(p) { const t = "pnbrqk"[(p & 7) - 1]; return (p >> 3) === WHITE ? t.toUpperCase() : t; }
  function cleanName(x) {
    if (typeof x !== "string") return "";
    return x.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 22);
  }

  /* ---------------- handicap: build a start position ---------------- */
  /* removed: array of square names to leave empty. Kings are never removed —
     a position without a king is not chess (and the engine rightly rejects it). */
  function buildFen(removed) {
    const rm = new Set();
    (removed || []).forEach(function (s) {
      if (typeof s === "string" && INITIAL[s] && INITIAL[s].toLowerCase() !== "k") rm.add(s);
    });
    let board = "";
    for (let rank = 8; rank >= 1; rank--) {
      let empty = 0;
      for (let f = 0; f < 8; f++) {
        const name = FILES[f] + rank;
        const ch = rm.has(name) ? "" : INITIAL[name];
        if (ch) { if (empty) { board += empty; empty = 0; } board += ch; }
        else empty++;
      }
      if (empty) board += empty;
      if (rank > 1) board += "/";
    }
    const has = function (n, ch) { return INITIAL[n] === ch && !rm.has(n); };
    let cast = "";
    if (has("e1", "K") && has("h1", "R")) cast += "K";
    if (has("e1", "K") && has("a1", "R")) cast += "Q";
    if (has("e8", "k") && has("h8", "r")) cast += "k";
    if (has("e8", "k") && has("a8", "r")) cast += "q";
    return board + " w " + (cast || "-") + " - 0 1";
  }

  /* Parse the placement field of a FEN into square -> letter. null if malformed. */
  function placementMap(fen) {
    const rows = String(fen || "").split(" ")[0].split("/");
    if (rows.length !== 8) return null;
    const m = {};
    for (let i = 0; i < 8; i++) {
      const rank = 8 - i;
      let f = 0;
      for (let k = 0; k < rows[i].length; k++) {
        const ch = rows[i][k];
        if (ch >= "1" && ch <= "8") f += +ch;
        else if (FILES.indexOf(ch) >= 0 || "KQRBNPkqrbnp".indexOf(ch) >= 0) {
          if (f > 7) return null;
          m[FILES[f] + rank] = ch;
          f++;
        } else return null;
      }
      if (f !== 8) return null;
    }
    return m;
  }

  /* Which pieces of the standard army are missing from this position. */
  function removedFromFen(fen) {
    const cur = placementMap(fen);
    const out = { w: [], b: [] };
    if (!cur) return out;
    Object.keys(INITIAL).forEach(function (name) {
      const std = INITIAL[name];
      if (cur[name] === std) return;
      out[colorOf(std)].push(std.toLowerCase());
    });
    out.w.sort(function (a, b) { return ORDER.indexOf(a) - ORDER.indexOf(b); });
    out.b.sort(function (a, b) { return ORDER.indexOf(a) - ORDER.indexOf(b); });
    return out;
  }

  function points(list) {
    let n = 0;
    (list || []).forEach(function (t) { n += VALUE[t] || 0; });
    return n;
  }

  function materialOf(fen) {
    const cur = placementMap(fen) || {};
    let w = 0, b = 0;
    Object.keys(cur).forEach(function (name) {
      const ch = cur[name];
      const v = VALUE[ch.toLowerCase()] || 0;
      if (colorOf(ch) === "w") w += v; else b += v;
    });
    return { w: w, b: b, diff: w - b };
  }

  /* ---------------- the shared game state ---------------- */
  /* One object travels everywhere: link hash, relay message, localStorage.
     { fen, mv[], wn, bn, host, hostId, gen, res } */
  function newState(o) {
    const s = Object.assign({ fen: CH.START_FEN, mv: [], wn: "White", bn: "Black", host: "w", hostId: "", gen: 1, res: "" }, o || {});
    return normalizeState(s);
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== "object") return null;
    const st = {
      v: 1,
      fen: typeof raw.fen === "string" ? raw.fen.trim() : "",
      mv: Array.isArray(raw.mv)
        ? raw.mv.filter(function (x) { return typeof x === "string" && /^[a-h][1-8][a-h][1-8][nbrq]?$/.test(x); }).slice(0, 800)
        : [],
      wn: cleanName(raw.wn) || "White",
      bn: cleanName(raw.bn) || "Black",
      host: raw.host === "b" ? "b" : "w",
      hostId: typeof raw.hostId === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(raw.hostId) ? raw.hostId : "",
      gen: Math.max(1, Math.min(9999, Math.floor(+raw.gen || 1))),
      res: raw.res === "w" || raw.res === "b" ? raw.res : ""
    };
    try { new CH.Position(st.fen); } catch (e) { return null; }
    return st;
  }

  /* ---------------- replay: moves -> position + SAN ---------------- */
  function replay(state) {
    const out = { pos: null, sans: [], error: null, plies: 0, truncatedAt: -1 };
    if (!state || typeof state !== "object" || typeof state.fen !== "string" || !state.fen.trim()) {
      out.error = "the starting position could not be read";
      return out;
    }
    let pos;
    try { pos = new CH.Position(state.fen); }
    catch (e) { out.error = "the starting position could not be read: " + ((e && e.message) || e); return out; }
    const mv = (state && state.mv) || [];
    for (let i = 0; i < mv.length; i++) {
      let m = 0;
      try { m = pos.uciToMove(mv[i]); } catch (e) { m = 0; }
      if (!m) { out.error = "move " + (i + 1) + " (" + mv[i] + ") is not legal here"; out.truncatedAt = i; break; }
      out.sans.push(pos.san(m));
      pos.make(m);
      out.plies++;
    }
    out.pos = pos;
    return out;
  }

  /* The result of a game, independent of any wording. */
  function statusOf(rep, state) {
    if (!rep || !rep.pos) return { kind: "broken" };
    const st = state || {};
    const pos = rep.pos;
    if (st.res === "w" || st.res === "b") return { kind: "resign", winner: other(st.res), loser: st.res };
    let legal = 0;
    try { legal = pos.legalMoves().length; } catch (e) { return { kind: "broken" }; }
    if (!legal) {
      if (pos.inCheck()) return { kind: "checkmate", winner: other(pos.side === WHITE ? "w" : "b") };
      return { kind: "stalemate" };
    }
    if (pos.half >= 100) return { kind: "draw", why: "fifty-move rule" };
    if (pos.repCount() >= 3) return { kind: "draw", why: "threefold repetition" };
    if (pos.insufficientMaterial()) return { kind: "draw", why: "not enough material to mate" };
    return { kind: "play", turn: pos.side === WHITE ? "w" : "b", check: pos.inCheck() };
  }

  /* ---------------- the single view model every panel renders from ---------------- */
  function view(state) {
    const s = state && typeof state === "object" ? state : { fen: "", mv: [] };
    const rep = replay(s);
    const out = {
      ok: false, state: state, fen: "", side: "w", pieces: {}, bySq: {}, legal: [],
      sans: [], rows: [], last: null, checkSq: -1, status: { kind: "broken" },
      material: { w: 0, b: 0, diff: 0 }, handicap: { w: [], b: [] },
      error: rep.error, truncatedAt: rep.truncatedAt, plies: rep.plies
    };
    out.material = materialOf(s.fen);
    out.handicap = removedFromFen(s.fen);
    if (!rep.pos) { out.status = { kind: "broken" }; return out; }
    const pos = rep.pos;
    out.ok = true;
    out.fen = pos.fen();
    out.side = pos.side === WHITE ? "w" : "b";
    for (let sq = 0; sq < 128; sq++) {
      if (sq & 0x88) continue;
      const p = pos.b[sq];
      if (!p) continue;
      const ch = pchar(p);
      out.pieces[sq] = ch;
      out.bySq[ch + "@" + sq] = true;
    }
    let legal = [];
    try { legal = pos.legalMoves(); } catch (e) { legal = []; }
    out.legal = legal.map(function (m) {
      return {
        from: m & 127, to: (m >> 7) & 127, promo: (m >> 14) & 7, flag: (m >> 17) & 7,
        uci: pos.moveToUci(m)
      };
    });
    out.sans = rep.sans.slice();
    for (let i = 0; i < rep.sans.length; i += 2) {
      out.rows.push({ n: (i >> 1) + 1, w: rep.sans[i], b: rep.sans[i + 1] || "" });
    }
    const mv = s.mv || [];
    if (mv.length) {
      const u = mv[mv.length - 1];
      out.last = { from: CH.nameSq(u.slice(0, 2)), to: CH.nameSq(u.slice(2, 4)) };
    }
    out.status = statusOf(rep, s);
    if ((out.status.kind === "play" && out.status.check) || out.status.kind === "checkmate") {
      out.checkSq = pos.kingSq[pos.side];
    }
    out.material = materialOf(out.fen);
    return out;
  }

  /* ---------------- state <-> link ---------------- */
  function b64u(bytes) {
    let s = "";
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }
  function ub64u(str) {
    if (typeof str !== "string" || !/^[A-Za-z0-9_-]{1,4096}$/.test(str)) throw new Error("bad base64url");
    let s = str.replace(/-/g, "+").replace(/_/g, "/");
    while (s.length % 4) s += "=";
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  /* Compact, URL-safe, lossless. Fields are pipe separated; only the two names
     are percent-escaped (they are the only free text). */
  function encodeState(s) {
    const payload = [
      s.fen, (s.mv || []).join(","), encodeURIComponent(s.wn || ""), encodeURIComponent(s.bn || ""),
      s.host === "b" ? "b" : "w", String(s.gen || 1), s.res || "", s.hostId || ""
    ].join("|");
    return b64u(new TextEncoder().encode(payload));
  }

  function decodeState(str) {
    let txt;
    try { txt = new TextDecoder().decode(ub64u(str)); } catch (e) { return null; }
    const f = txt.split("|");
    if (f.length < 7) return null;
    let wn = "", bn = "";
    try { wn = decodeURIComponent(f[2]); bn = decodeURIComponent(f[3]); } catch (e) { return null; }
    return normalizeState({
      fen: f[0], mv: f[1] ? f[1].split(",") : [], wn: wn, bn: bn,
      host: f[4], gen: +f[5], res: f[6], hostId: f[7] || ""
    });
  }

  /* ---------------- convergence rule for two copies of one game ---------------- */
  /* Progress is a single number: newer game generation, then more moves, then a
     resignation. Equal progress with different content (two people moved at once)
     is broken deterministically on the serialised state, so both ends pick the
     same winner without talking to each other. */
  function progress(s) {
    return (s.gen || 1) * 1e7 + (s.mv ? s.mv.length : 0) * 10 + (s.res ? 1 : 0);
  }
  function compareStates(a, b) {
    const d = progress(a) - progress(b);
    if (d) return d < 0 ? -1 : 1;
    const ja = JSON.stringify(a), jb = JSON.stringify(b);
    return ja === jb ? 0 : (ja < jb ? -1 : 1);
  }
  function merge(local, remote) {
    const adopted = compareStates(remote, local) > 0;
    return { state: adopted ? remote : local, adopted: adopted };
  }

  /* ---------------- PGN export ----------------
     A plain PGN: the seven-tag roster, SetUp/FEN when the game did not start
     from the standard position (every handicap game), SAN movetext numbered
     from the FEN's move counter, and the result. Nothing is fetched or looked
     up; the header date is handed in so the core stays pure. */
  const PGN_START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  function pgnResult(st) {
    const s = st || {};
    if (s.kind === "checkmate" || s.kind === "resign") return s.winner === "w" ? "1-0" : "0-1";
    if (s.kind === "draw" || s.kind === "stalemate") return "1/2-1/2";
    return "*";
  }

  function pgn(state, opt) {
    const s = normalizeState(state);
    if (!s) return "";
    const v = view(s);
    if (!v.ok) return "";
    const o = opt || {};
    const esc = function (x) {
      return String(x == null ? "" : x).replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/[\r\n]+/g, " ").trim();
    };
    const date = /^\d{4}\.\d{2}\.\d{2}$/.test(String(o.date || "")) ? o.date : "????.??.??";
    const result = pgnResult(v.status);
    const tags = [
      ["Event", o.event || "EVEN UP"],
      ["Site", o.site || "even-up"],
      ["Date", date],
      ["Round", o.round || "-"],
      ["White", s.wn || "White"],
      ["Black", s.bn || "Black"],
      ["Result", result]
    ];
    if (s.fen !== PGN_START) {
      tags.push(["SetUp", "1"]);
      tags.push(["FEN", s.fen]);
    }
    tags.push(["Termination", v.status.kind === "play" || v.status.kind === "broken" ? "unterminated" : "normal"]);
    const head = tags.map(function (t) { return "[" + t[0] + ' "' + esc(t[1]) + '"]'; }).join("\n");

    const words = [];
    const parts = s.fen.split(" ");
    const whiteFirst = (parts[1] || "w") !== "b";
    let moveNo = parseInt(parts[5], 10) || 1;
    v.sans.forEach(function (san, i) {
      const whiteMove = whiteFirst ? i % 2 === 0 : i % 2 === 1;
      if (whiteMove) {
        if (!whiteFirst && i === 0) words.push(moveNo + "...");
        else words.push(moveNo + ".");
        words.push(san);
        if (!whiteFirst) moveNo++;
      } else {
        if (i === 0) words.push(moveNo + "...");
        words.push(san);
        if (whiteFirst) moveNo++;
      }
    });
    words.push(result);
    const lines = [];
    let line = "";
    words.forEach(function (w) {
      if (!line) line = w;
      else if ((line + " " + w).length > 79) { lines.push(line); line = w; }
      else line += " " + w;
    });
    if (line) lines.push(line);
    return head + "\n\n" + lines.join("\n") + "\n";
  }

  /* ---------------- presets and random handicaps ---------------- */
  const PRESETS = [
    { id: "even", label: "Even armies", take: [] },
    { id: "queen", label: "No queen", take: ["q"] },
    { id: "rooks", label: "No rooks", take: ["r", "r"] },
    { id: "qrooks", label: "No queen or rooks", take: ["q", "r", "r"] },
    { id: "qrb", label: "No queen, rook or bishop", take: ["q", "r", "b"] }
  ];

  /* Squares removed for a preset applied to one side. */
  function presetRemoval(side, take) {
    const out = [];
    (take || []).forEach(function (type) {
      const pool = ARMY[side][type] || [];
      // the nth of a type: count how many of this type are already in out
      const used = out.filter(function (n) { return INITIAL[n] === (side === "w" ? type.toUpperCase() : type); }).length;
      if (pool[used]) out.push(pool[used]);
    });
    return out;
  }

  /* ---------------- sound: pure note plans, synthesised by the page ----------------
     Nothing is downloaded and nothing is stored: every effect is a short list of
     voices the DOM layer plays through WebAudio. { t: start ms, f: Hz, d: ms,
     g: 0..1, w: wave } is a tone; { t, n: band-pass Hz, d, g } is a noise knock
     for a piece landing on wood. Checkmate is the one multi-tone figure. */
  const SOUND = {
    move:    [{ t: 0, f: 300, d: 70, g: 0.20, w: "triangle" }, { t: 0, n: 1500, d: 40, g: 0.10 }],
    capture: [{ t: 0, f: 172, d: 110, g: 0.24, w: "triangle" }, { t: 0, n: 900, d: 60, g: 0.16 },
              { t: 45, f: 118, d: 95, g: 0.12, w: "sine" }],
    check:   [{ t: 0, f: 300, d: 70, g: 0.20, w: "triangle" }, { t: 0, n: 1500, d: 40, g: 0.10 },
              { t: 95, f: 660, d: 120, g: 0.15, w: "sine" }],
    promote: [{ t: 0, f: 392, d: 90, g: 0.18, w: "triangle" }, { t: 100, f: 587, d: 140, g: 0.18, w: "triangle" }],
    mate:    [{ t: 0, f: 392, d: 130, g: 0.20, w: "triangle" }, { t: 150, f: 523, d: 130, g: 0.20, w: "triangle" },
              { t: 300, f: 659, d: 130, g: 0.20, w: "triangle" }, { t: 450, f: 784, d: 280, g: 0.22, w: "triangle" },
              { t: 450, f: 196, d: 520, g: 0.10, w: "sine" }],
    draw:    [{ t: 0, f: 392, d: 150, g: 0.16, w: "sine" }, { t: 165, f: 277, d: 230, g: 0.16, w: "sine" }],
    resign:  [{ t: 0, f: 330, d: 150, g: 0.16, w: "sine" }, { t: 165, f: 220, d: 270, g: 0.14, w: "sine" }]
  };
  const SOUND_EVENTS = Object.keys(SOUND);

  /* a copy, so a caller cannot edit the table by accident */
  function soundPlan(ev) {
    const p = SOUND[ev];
    return Array.isArray(p) ? p.map(function (v) { return Object.assign({}, v); }) : [];
  }

  /* which sound a change of position calls for. prev/next are plain summaries:
     { mv, kind, pieces, check, promo }. A single move is one sound; the end of
     the game outranks whatever the move itself would have said. */
  function soundEvent(prev, next) {
    if (!prev || !next) return "";
    const k = next.kind;
    if (k === "checkmate") return "mate";
    if (k === "stalemate" || k === "draw") return "draw";
    if (k === "resign") return "resign";
    if (next.mv > prev.mv) {
      if (next.promo) return "promote";
      if (next.pieces < prev.pieces) return "capture";
      if (next.check) return "check";
      return "move";
    }
    return "";
  }

  return {
    WHITE, BLACK, VALUE, TYPE_NAME, INITIAL, ARMY, ORDER, PRESETS,
    SOUND_EVENTS, soundPlan, soundEvent,
    PGN_START, pgnResult, pgn,
    other, colorOf, placeSq, cleanName, points,
    buildFen, placementMap, removedFromFen, materialOf,
    newState, normalizeState, replay, statusOf, view,
    encodeState, decodeState, compareStates, merge, progress, presetRemoval
  };
}
const Core = EvenCoreFactory(ChessCore);
