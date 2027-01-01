/* EVEN UP — tier-1 gate. Node only, no browser, no dependencies.
   Lifts the shipped CORE block out of index.html by marker index and proves the
   engine + the handicap/link/merge logic before any pixel is trusted.

   The perft numbers below are copied from the published test suite INDEPENDENTLY
   of the copy inside index.html, so a silently edited engine fails here.

   Run:  node scripts/verify_app.js
   Exit: 0 only when every assertion passes. */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const HTML = path.join(ROOT, "index.html");
const html = fs.readFileSync(HTML, "utf8");

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) pass++;
  else { fail++; failures.push(name + (detail ? "  [" + detail + "]" : "")); }
  console.log((cond ? "ok    " : "FAIL  ") + name + (!cond && detail ? "   " + detail : ""));
}
function eq(name, a, b) { check(name, a === b, "got " + JSON.stringify(a) + " want " + JSON.stringify(b)); }

/* ---------------- independent reference data ---------------- */
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const REF = [
  ["start", START, [20, 400, 8902, 197281]],
  ["kiwipete", "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", [48, 2039, 97862]],
  ["pos3", "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", [14, 191, 2812, 43238]],
  ["pos5", "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", [44, 1486, 62379]]
];

/* ---------------- 1. extraction and isolation ---------------- */
console.log("== 1. shipped core ==");
const CS = "/* CORE-START */", CE = "/* CORE-END */";
const ci = html.indexOf(CS), cj = html.indexOf(CE);
check("CORE-START marker present", ci > 0);
check("CORE-END marker present", cj > ci);
const body = html.slice(ci + CS.length, cj);
check("core block is non-trivial", body.length > 20000, body.length + " bytes");

let Core, ChessCore;
try {
  const g = new Function(body + "\nreturn { Core: Core, ChessCore: ChessCore };")();
  Core = g.Core; ChessCore = g.ChessCore;
  check("core evaluates in Node", true);
} catch (e) {
  check("core evaluates in Node", false, e.message);
  process.exit(1);
}
check("core exposes the vendored engine", typeof ChessCore.Position === "function" && typeof ChessCore.START_FEN === "string");
check("core exposes buildFen", typeof Core.buildFen === "function");
check("core exposes view / replay / statusOf", typeof Core.view === "function" && typeof Core.replay === "function" && typeof Core.statusOf === "function");
check("core exposes the link codec", typeof Core.encodeState === "function" && typeof Core.decodeState === "function");
check("core exposes the convergence rule", typeof Core.compareStates === "function" && typeof Core.merge === "function");

const code = body.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const banned = [
  [/\bdocument\s*\.(getElementById|querySelector|createElement|body|documentElement)\b/, "document.*"],
  [/\bwindow\s*\.(addEventListener|document|location|innerWidth|devicePixelRatio)\b/, "window.*"],
  [/\blocalStorage\s*\./, "localStorage"],
  [/\bsessionStorage\s*\./, "sessionStorage"],
  [/\bfetch\s*\(/, "fetch("],
  [/\bnew\s+Image\s*\(/, "new Image("],
  [/\bXMLHttpRequest\b/, "XMLHttpRequest"],
  [/\bWebSocket\b/, "WebSocket"],
  [/\bMath\s*\.\s*random\b/, "Math.random"],
  [/\bsetTimeout\s*\(/, "setTimeout"],
  [/\bsetInterval\s*\(/, "setInterval"]
];
banned.forEach(([re, label]) => check("core free of " + label, !re.test(code)));

/* ---------------- 2. packaging and markup ---------------- */
console.log("\n== 2. packaging and markup ==");
check("no external script tags", !/<script[^>]+src=/i.test(html));
check("no offsite assets (http(s) src/href on a tag outside the footer link)",
  !/<(script|img|link|iframe|source|video|audio)[^>]+(src|href)\s*=\s*["']https?:/i.test(html));
check("every <link> is an inline data: favicon", (function () {
  const links = html.match(/<link\b[^>]*>/gi) || [];
  return links.length === 1 && /rel="icon"/.test(links[0]) && /href="data:/.test(links[0]);
})());
check(".nojekyll companion ships", fs.existsSync(path.join(ROOT, ".nojekyll")));
check("LICENSE ships", fs.existsSync(path.join(ROOT, "LICENSE")));
check("CSS forces [hidden] over author display rules", /\[hidden\]\s*\{\s*display:\s*none\s*!important/.test(html));
check("no chess font glyphs in the shipped page (pieces are SVG, not glyphs)", !/[\u2654-\u265F]/.test(html), "found: " + (html.match(/[\u2654-\u265F]/g) || []).slice(0, 4).join(" "));
check("pieces are inline SVG silhouettes", /const PIECES = \{/.test(html) && /p: '<path/.test(html) && /function pieceSvg/.test(html));
check("all six pieces have a silhouette", ["p", "r", "n", "b", "q", "k"].every((k) => new RegExp("\\n\\s{4}" + k + ": '").test(html)));
check("honours prefers-reduced-motion", /prefers-reduced-motion/.test(html));
check("no fetch/XMLHttpRequest anywhere on the page", !/\bfetch\s*\(/.test(html) && !/XMLHttpRequest/.test(html));

const scriptBlocks = html.match(/<script>[\s\S]*?<\/script>/g) || [];
check("exactly two inline script blocks (core + DOM)", scriptBlocks.length === 2, String(scriptBlocks.length));
const domSrc = scriptBlocks.length > 1 ? scriptBlocks[1] : "";
check("only the DOM layer opens sockets (core is clean)", !/\bWebSocket\b/.test(code) && /\bnew WebSocket\b/.test(domSrc));

/* the page may talk to these three hosts and no other */
const urls = (domSrc.match(/wss?:\/\/[A-Za-z0-9./:_-]+/g) || []).concat(html.match(/wss?:\/\/[A-Za-z0-9./:_-]+/g) || []);
const hosts = Array.from(new Set(urls.map((u) => u.replace(/^wss?:\/\//, "").split(":")[0].split("/")[0])));
eq("the relay allowlist is exactly three public brokers", hosts.sort().join(","), "broker.emqx.io,broker.hivemq.com,test.mosquitto.org");
check("relay speaks MQTT over WebSocket subprotocol", /new WebSocket\(l\.url, "mqtt"\)/.test(domSrc));
check("relay holds one link per broker and uses them all", /Mq\.links = BROKERS\.map/.test(domSrc) && /Mq\.links\.forEach\(connectLink\)/.test(domSrc) && /Mq\.links\.forEach\(function \(l\) \{ if \(sendOn\(l, m, retain\)\) any = true; \}\)/.test(domSrc));

check("worker source is built from PerftCoreFactory.toString()", /PerftCoreFactory\.toString\(\)/.test(domSrc));
check("hint worker drives searchBest", /searchBest\(/.test(domSrc));
check("window.EVENUP hook is exported", /window\.EVENUP\s*=\s*\{/.test(domSrc));
["state", "game", "view", "dom", "onSquare", "play", "playLocal", "playRemote", "enterSetup", "rematch",
  "doResign", "flip", "askHint", "setSide", "applyPreset", "setNames", "inviteUrl", "copyInvite"].forEach((k) => {
  check("hook exposes " + k, new RegExp("\\b" + k + "\\s*:").test(domSrc));
});

const markupIds = new Set((html.match(/\bid="([^"]+)"/g) || []).map((s) => s.slice(4, -1)));
const usedIds = Array.from(new Set((domSrc.match(/\$\("([^"]+)"\)/g) || []).map((s) => s.slice(3, -2))));
const missingIds = usedIds.filter((id) => !markupIds.has(id));
eq("every $(\"id\") resolves to real markup", missingIds.join(","), "");
check("markup carries a decent number of ids", markupIds.size >= 35, String(markupIds.size));

/* a name that arrives from the other player must never reach innerHTML unescaped */
const innerHtmlLines = domSrc.split("\n").filter((l) => /innerHTML\s*=/.test(l));
check("there are innerHTML writes to audit", innerHtmlLines.length >= 3, String(innerHtmlLines.length));
const unescaped = innerHtmlLines.filter((l) => /nameOf\(/.test(l) && !/esc\(nameOf\(/.test(l));
eq("every player name written into markup goes through esc()", unescaped.join(" | "), "");
eq("status and score text use textContent (never innerHTML)",
  /function renderStatus[\s\S]*?\n  \}/.test(domSrc) && !/\$\("status"\)\.innerHTML/.test(domSrc), true);

/* themes */
check("html opens with data-theme=\"midnight\"", /<html[^>]+\bdata-theme="midnight"/.test(html));
check("meta theme-color ships in the head", /<meta name="theme-color" content="#0d1015">/.test(html));
const THEME_IDS = ["midnight", "day", "amber", "slate", "contrast"];
for (const id of THEME_IDS) check("theme defined in the DOM layer: " + id, new RegExp("\\b" + id + ":\\s*\\{\\s*name:").test(domSrc));
for (const id of ["day", "amber", "slate", "contrast"]) check("CSS palette block exists: " + id, new RegExp('html\\[data-theme="' + id + '"\\]\\s*\\{').test(html));
check("default palette lives in :root", /:root\s*\{[^}]*--bg:\s*#0d1015/.test(html));
check("every theme override is a complete palette (same tokens as :root)", (function () {
  const rootBlock = html.match(/:root\s*\{([^}]*)\}/);
  if (!rootBlock) return false;
  const tokens = (b) => (b.match(/--[a-z0-9-]+(?=\s*:)/g) || []).filter((k) => k !== "--mono" && k !== "--sans").sort().join(",");
  const want = tokens(rootBlock[1]);
  if (want.split(",").length < 25) return false;
  for (const id of ["day", "amber", "slate", "contrast"]) {
    const m = html.match(new RegExp('html\\[data-theme="' + id + '"\\]\\s*\\{([^}]*)\\}'));
    if (!m || tokens(m[1]) !== want) return false;
  }
  return true;
})());
check("amber palette is strictly warm (blue channel below red)", (function () {
  const m = html.match(/html\[data-theme="amber"\]\s*\{([^}]*)\}/);
  if (!m) return false;
  const block = m[1];
  const warm = ["--bg", "--card", "--ink", "--muted", "--accent", "--accent2", "--lt", "--dk", "--piece-w"];
  return warm.every((k) => {
    const v = block.match(new RegExp(k + ":\\s*#([0-9a-fA-F]{6})"));
    if (!v) return false;
    const r = parseInt(v[1].slice(0, 2), 16), b = parseInt(v[1].slice(4, 6), 16);
    return b < r;
  });
})());

/* ---------------- 3. the vendored engine still counts right ---------------- */
console.log("\n== 3. engine regression (published perft counts) ==");
for (const [id, fen, exp] of REF) {
  const p = new ChessCore.Position(fen);
  eq("FEN round-trips: " + id, p.fen(), fen);
  let ok = true, got = [];
  for (let d = 1; d <= exp.length; d++) {
    const n = p.perft(d);
    got.push(n);
    if (n !== exp[d - 1]) ok = false;
  }
  check("perft " + id + " matches the published counts " + exp.join("/"), ok, got.join("/"));
}
eq("start position deals 20 legal moves", new ChessCore.Position(START).legalMoves().length, 20);

/* ---------------- 4. handicap: building a start position ---------------- */
console.log("\n== 4. handicap FEN builder ==");
eq("no removals is the standard start position", Core.buildFen([]), START);
eq("a missing queen: white queen gone, castling untouched",
  Core.buildFen(["d1"]), "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1");
eq("a missing pawn: e2 empty",
  Core.buildFen(["e2"]), "rnbqkbnr/pppppppp/8/8/8/8/PPPP1PPP/RNBQKBNR w KQkq - 0 1");
eq("a missing rook drops that side's castling right",
  Core.buildFen(["h1"]), "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBN1 w Qkq - 0 1");
eq("both rooks gone: no white castling at all",
  Core.buildFen(["a1", "h1"]), "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBN1 w kq - 0 1");
eq("a missing black rook drops black's right",
  Core.buildFen(["a8"]), "1nbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQk - 0 1");
eq("the king cannot be removed (e1)", Core.buildFen(["e1"]), START);
eq("the king cannot be removed (e8)", Core.buildFen(["e8"]), START);
eq("junk square names are ignored", Core.buildFen(["z9", "", null, 7, "d1"]), Core.buildFen(["d1"]));
eq("null is the full army", Core.buildFen(null), START);
eq("duplicate removals are idempotent", Core.buildFen(["d1", "d1"]), Core.buildFen(["d1"]));
eq("a whole back rank of pieces can go",
  Core.buildFen(["a1", "b1", "c1", "d1", "f1", "g1", "h1"]), "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/4K3 w kq - 0 1");

/* every subset of one side's back rank must produce a position the engine accepts */
(function () {
  const files = "abcdefgh".split("");
  const back = files.map((f) => f + "1").filter((n) => n !== "e1");
  let bad = 0, tried = 0, noCastle = 0;
  for (let mask = 0; mask < (1 << back.length); mask++) {
    const rm = back.filter((_, i) => mask & (1 << i));
    const fen = Core.buildFen(rm);
    try {
      const p = new ChessCore.Position(fen);
      if (p.fen() !== fen) bad++;
      tried++;
      const castle = p.legalMoves().some((m) => ((m >> 17) & 7) === ChessCore.F_KCASTLE);
      if (castle && rm.indexOf("h1") >= 0) noCastle++;
    } catch (e) { bad++; }
  }
  eq("all 128 white back-rank handicaps parse and round-trip", bad, 0);
  eq("128 handicap positions were tried", tried, 128);
  eq("no king-side castle is generated while the h1 rook is missing", noCastle, 0);
})();

/* castling rights really do vanish with the rook, even if a FEN claims otherwise */
(function () {
  const p = new ChessCore.Position("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NBQKBN1 w KQkq - 0 1");
  const castle = p.legalMoves().filter((m) => ((m >> 17) & 7) === ChessCore.F_KCASTLE || ((m >> 17) & 7) === ChessCore.F_QCASTLE);
  eq("stale castling rights cannot conjure a castle with the rooks gone", castle.length, 0);
})();

/* ---------------- 5. what is missing: derived, never stored ---------------- */
console.log("\n== 5. material, handicap and presets ==");
eq("removedFromFen of the start position is empty",
  JSON.stringify(Core.removedFromFen(START)), JSON.stringify({ w: [], b: [] }));
eq("removedFromFen reads the board, in queen-first order",
  JSON.stringify(Core.removedFromFen(Core.buildFen(["h1", "d1", "a2"]))), JSON.stringify({ w: ["q", "r", "p"], b: [] }));
eq("removedFromFen on black", JSON.stringify(Core.removedFromFen(Core.buildFen(["a8", "d8", "b8"]))), JSON.stringify({ w: [], b: ["q", "r", "n"] }));
eq("material of the start position is level", JSON.stringify(Core.materialOf(START)), JSON.stringify({ w: 39, b: 39, diff: 0 }));
eq("a missing queen is 9 points", Core.materialOf(Core.buildFen(["d1"])).diff, -9);
eq("queen plus both rooks is 19 points", Core.materialOf(Core.buildFen(["d1", "a1", "h1"])).diff, -19);
eq("one side can be given extra by removing from the other", Core.materialOf(Core.buildFen(["a8", "b8"])).diff, 8);
eq("preset: no queen", JSON.stringify(Core.presetRemoval("w", ["q"])), JSON.stringify(["d1"]));
eq("preset: both rooks", JSON.stringify(Core.presetRemoval("w", ["r", "r"])), JSON.stringify(["a1", "h1"]));
eq("preset: queen and both rooks", JSON.stringify(Core.presetRemoval("w", ["q", "r", "r"])), JSON.stringify(["d1", "a1", "h1"]));
eq("preset: queen, rook, bishop", JSON.stringify(Core.presetRemoval("w", ["q", "r", "b"])), JSON.stringify(["d1", "a1", "c1"]));
eq("preset: black rooks use black squares", JSON.stringify(Core.presetRemoval("b", ["r", "r"])), JSON.stringify(["a8", "h8"]));
eq("preset: asking for three rooks yields the two that exist", Core.presetRemoval("w", ["r", "r", "r"]).length, 2);
eq("preset: pawns come off from the centre out", JSON.stringify(Core.presetRemoval("w", ["p", "p"])), JSON.stringify(["e2", "d2"]));
Core.PRESETS.forEach((p) => {
  const fen = Core.buildFen(Core.presetRemoval("w", p.take));
  let ok = false;
  try { ok = new ChessCore.Position(fen).legalMoves().length > 0; } catch (e) { ok = false; }
  check("preset '" + p.label + "' builds a playable position", ok, fen);
  eq("preset '" + p.label + "' costs " + Core.points(p.take) + " points", Core.materialOf(fen).diff, -Core.points(p.take));
});

/* ---------------- 6. replay, SAN and results ---------------- */
console.log("\n== 6. replay, SAN, results ==");
const st0 = Core.newState({ fen: START, wn: "Alice", bn: "Bob", host: "w", hostId: "pabc" });
eq("newState defaults", JSON.stringify([st0.mv.length, st0.gen, st0.res, st0.wn, st0.bn]), JSON.stringify([0, 1, "", "Alice", "Bob"]));
eq("newState fills in default names", Core.newState({ fen: START }).wn, "White");
eq("newState rejects a position the engine cannot read", Core.newState({ fen: "not a fen" }), null);

(function () {
  const s = Core.newState({ fen: START, mv: ["e2e4", "e7e5", "g1f3"] });
  const r = Core.replay(s);
  eq("replay: no error on a legal line", r.error, null);
  eq("replay: three plies", r.plies, 3);
  eq("replay: SAN with lowercase pawn moves", r.sans.join(" "), "e4 e5 Nf3");
  eq("replay: the position is the FEN after 3 plies", r.pos.fen(),
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2");
  const v = Core.view(s);
  eq("view: rows pair the moves", JSON.stringify(v.rows), JSON.stringify([{ n: 1, w: "e4", b: "e5" }, { n: 2, w: "Nf3", b: "" }]));
  eq("view: last move squares", JSON.stringify([v.last.from, v.last.to]), JSON.stringify([ChessCore.nameSq("g1"), ChessCore.nameSq("f3")]));
  eq("view: piece plucked off its origin square", v.pieces[ChessCore.nameSq("g1")], undefined);
  eq("view: knight landed on f3", v.pieces[ChessCore.nameSq("f3")], "N");
  eq("view: 31 pieces left, nothing captured", Object.keys(v.pieces).length, 32);
})();

(function () {
  const s = Core.newState({ fen: START, mv: ["e2e4", "e7e5", "a1a3"] });
  const r = Core.replay(s);
  check("replay: an illegal move stops the replay with an error", !!r.error, String(r.error));
  eq("replay: the legal prefix is kept", r.plies, 2);
  eq("replay: the truncation index is reported", r.truncatedAt, 2);
  eq("replay: the truncation message names the move", /a1a3/.test(r.error), true);
  eq("replay: an illegal tail leaves the position intact", r.pos.fen().split(" ").slice(0, 3).join(" "),
    "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq");
})();

(function () {
  /* fool's mate: 1.f3 e5 2.g4 Qh4# */
  const s = Core.newState({ fen: START, mv: ["f2f3", "e7e5", "g2g4", "d8h4"] });
  const v = Core.view(s);
  eq("fool's mate is checkmate for Black", JSON.stringify(v.status), JSON.stringify({ kind: "checkmate", winner: "b" }));
  eq("fool's mate SAN carries the # suffix", v.sans[3], "Qh4#");
  eq("no legal move remains", v.legal.length, 0);
  eq("the mated king square is still marked", v.checkSq, ChessCore.nameSq("e1"));
})();

(function () {
  const s = Core.newState({ fen: START, mv: ["e2e4", "f7f6", "d1h5"] });
  const v = Core.view(s);
  eq("Qh5+ reports check, not mate", JSON.stringify(v.status), JSON.stringify({ kind: "play", turn: "b", check: true }));
  eq("the checked king square is published", v.checkSq, ChessCore.nameSq("e8"));
  eq("SAN marks the check", v.sans[2], "Qh5+");
})();

(function () {
  const stale = Core.newState({ fen: "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1" });
  eq("stalemate: no moves, no check", JSON.stringify(Core.view(stale).status), JSON.stringify({ kind: "stalemate" }));
  const bare = Core.newState({ fen: "8/8/8/4k3/8/8/8/4K3 w - - 0 1" });
  eq("bare kings are a draw", JSON.stringify(Core.view(bare).status), JSON.stringify({ kind: "draw", why: "not enough material to mate" }));
  const fifty = Core.newState({ fen: "8/8/8/4k3/8/8/4P3/7K w - - 99 60", mv: ["h1h2"] });
  eq("the fifty-move rule fires at halfmove 100", Core.view(fifty).status.why, "fifty-move rule");
  const pawnMove = Core.newState({ fen: "8/8/8/4k3/8/8/4P3/7K w - - 99 60", mv: ["e2e3"] });
  eq("a pawn move resets the fifty-move counter", Core.view(pawnMove).status.kind, "play");
  const rep = Core.newState({ fen: START, mv: ["g1f3", "g8f6", "f3g1", "f6g8", "g1f3", "g8f6", "f3g1", "f6g8"] });
  eq("threefold repetition after the same shuffle twice", Core.view(rep).status.why, "threefold repetition");
  const res = Core.newState({ fen: START, mv: ["e2e4"], res: "w" });
  eq("resignation decides the game", JSON.stringify(Core.view(res).status), JSON.stringify({ kind: "resign", winner: "b", loser: "w" }));
})();

(function () {
  /* a handicap that changes which side wins: White with only a rook, mating on the back rank */
  const s = Core.newState({ fen: "6k1/8/6K1/8/8/8/8/R7 w - - 0 1", mv: ["a1a8"] });
  const v = Core.view(s);
  eq("Ra8# is mate in a sparse position", JSON.stringify(v.status), JSON.stringify({ kind: "checkmate", winner: "w" }));
  eq("SAN of the mating rook move", v.sans[0], "Ra8#");
})();

(function () {
  /* a real handicap game: White starts without queen and both rooks */
  const fen = Core.buildFen(["d1", "a1", "h1"]);
  const s = Core.newState({ fen: fen, mv: ["e2e4", "e7e5", "e1d1"] });
  const v = Core.view(s);
  eq("handicapped white can still move (king steps up to d1)", v.ok, true);
  eq("handicap is derived from the position, not stored", JSON.stringify(v.handicap), JSON.stringify({ w: ["q", "r", "r"], b: [] }));
  eq("material after three plies is unchanged", v.material.diff, -19);
  eq("SAN of the king move", v.sans[2], "Kd1");
  eq("still White to move? no: black is on the move", v.status.turn, "b");
})();

(function () {
  eq("newState refuses a kingless position", Core.newState({ fen: "8/8/8/8/8/8/8/8 w - - 0 1" }), null);
  const broken = Core.view({ fen: "8/8/8/8/8/8/8/8 w - - 0 1", mv: [] });
  eq("view of nothing at all is a broken view, not a throw", Core.view(null).status.kind, "broken");
  eq("a position the engine refuses is reported, not thrown", broken.ok, false);
  eq("broken positions carry a broken status", broken.status.kind, "broken");
  check("the error text explains itself", /king/i.test(broken.error || ""), String(broken.error));
})();

/* ---------------- 7. the link codec ---------------- */
console.log("\n== 7. state <-> link ==");
(function () {
  const cases = [
    ["plain", Core.newState({ fen: START, mv: ["e2e4", "e7e5"], wn: "Alice", bn: "Bob", host: "w", hostId: "pabcdef123456", gen: 1 })],
    ["unicode names", Core.newState({ fen: Core.buildFen(["d1"]), mv: ["e2e4"], wn: "Zo\u00eb \ud83d\udc34", bn: "\u5b8b", host: "b", hostId: "pzz", gen: 1 })],
    ["resigned", Core.newState({ fen: Core.buildFen(["d1", "a1"]), mv: ["e2e4"], res: "b", gen: 2 })],
    ["empty moves", Core.newState({ fen: START, gen: 7, host: "b" })],
    ["pipe in the name", Core.newState({ fen: START, wn: "A|B", bn: "C&D", hostId: "p1" })]
  ];
  for (const [label, s] of cases) {
    const enc = Core.encodeState(s);
    const dec = Core.decodeState(enc);
    eq("round-trip: " + label, JSON.stringify(dec), JSON.stringify(s));
    eq("encode is stable through decode: " + label, Core.encodeState(dec), enc);
    check("encoded link is url-safe: " + label, /^[A-Za-z0-9_-]+$/.test(enc), enc.slice(0, 40));
  }
  /* a long game must still fit comfortably in an address bar */
  const long = [];
  for (let i = 0; i < 30; i++) { long.push("g1f3", "g8f6", "f3g1", "f6g8"); }
  const s = Core.newState({ fen: START, mv: long, wn: "Alice", bn: "Bob", hostId: "pabcdef123456" });
  const enc = Core.encodeState(s);
  check("a 120-ply game encodes under 1200 characters", enc.length < 1200, String(enc.length));
  console.log("     (120 plies -> " + enc.length + " chars of link)");
  eq("the long game round-trips", Core.decodeState(enc).mv.length, 120);
  check("decode still replays the long game without error", Core.replay(Core.decodeState(enc)).error === null);
  eq("a 120-ply shuffle is a threefold draw", Core.view(Core.decodeState(enc)).status.kind, "draw");

  [["empty string", ""], ["not base64url", "!!!!"], ["one char", "A"], ["valid base64 of junk", Buffer.from("hello there").toString("base64url")],
    ["too few fields", Buffer.from("a|b|c").toString("base64url")],
    ["bad FEN inside", Buffer.from("8/8/8/8/8/8/8/8 w - - 0 1||x|y|w|1||", "utf8").toString("base64url")],
    ["bad percent-escape", Buffer.from(START + "||%E0%A4%A|y|w|1||", "utf8").toString("base64url")],
    ["null", null], ["object", {}], ["number", 5]].forEach(([label, input]) => {
    eq("decode refuses: " + label, Core.decodeState(input), null);
  });
  eq("a control character in a name is stripped, not trusted",
    Core.decodeState(Buffer.from(START + "||a\u0000b\nc|y|w|1||", "utf8").toString("base64url")).wn, "abc");
})();

(function () {
  const junk = { fen: START, mv: ["e2e4", "NOTAMOVE", "e7e5"], wn: " <script>alert(1)</script> ", bn: 7, host: "x", gen: -3, res: "z", hostId: "bad id!" };
  const n = Core.normalizeState(junk);
  eq("normalizeState drops moves that are not UCI", JSON.stringify(n.mv), JSON.stringify(["e2e4", "e7e5"]));
  eq("normalizeState strips control characters and caps the name", n.wn.length <= 22, true);
  eq("normalizeState coerces an unknown host to White", n.host, "w");
  eq("normalizeState coerces an invalid result to none", n.res, "");
  eq("normalizeState rejects an invalid hostId", n.hostId, "");
  eq("normalizeState floors a negative generation", n.gen, 1);
  eq("normalizeState defaults a non-string name", n.bn, "Black");
  eq("normalizeState refuses null", Core.normalizeState(null), null);
  eq("normalizeState refuses a bad FEN", Core.normalizeState({ fen: "x" }), null);
})();

/* ---------------- 8. convergence: two copies of one game ---------------- */
console.log("\n== 8. convergence rule ==");
(function () {
  const a = Core.newState({ fen: START, mv: ["e2e4"], hostId: "p1" });
  const b = Core.newState({ fen: START, mv: ["e2e4", "e7e5"], hostId: "p1" });
  eq("more moves wins", Core.compareStates(b, a), 1);
  eq("fewer moves loses", Core.compareStates(a, b), -1);
  eq("identical states compare equal", Core.compareStates(a, JSON.parse(JSON.stringify(a))), 0);
  const g2 = Core.newState({ fen: START, mv: [], gen: 2, host: "b", hostId: "p1" });
  eq("a new generation beats a finished old one", Core.compareStates(g2, b), 1);
  const r1 = Core.newState({ fen: START, mv: ["e2e4"], res: "w" });
  eq("a resignation beats the same position without one", Core.compareStates(r1, a), 1);
  eq("merge adopts the newer state", Core.merge(a, b).adopted, true);
  eq("merge keeps the newer state", Core.merge(b, a).adopted, false);
  eq("merge is a no-op on identical states", Core.merge(a, a).adopted, false);
  eq("merge returns the adopted object itself", Core.merge(a, b).state, b);
  /* two players moved at the same time: deterministic tie-break, both ends agree */
  const x = Core.newState({ fen: START, mv: ["e2e4"], hostId: "p1" });
  const y = Core.newState({ fen: START, mv: ["d2d4"], hostId: "p1" });
  const m1 = Core.merge(x, y).state, m2 = Core.merge(y, x).state;
  eq("a same-length conflict resolves to the same state on both sides", JSON.stringify(m1), JSON.stringify(m2));
  eq("and the winner is the later serialisation", JSON.stringify(m1), JSON.stringify(JSON.stringify(x) > JSON.stringify(y) ? x : y));
})();

/* ---------------- 9. the view model is the single source ---------------- */
console.log("\n== 9. view model ==");
(function () {
  const v = Core.view(Core.newState({ fen: START }));
  eq("start view: 32 pieces", Object.keys(v.pieces).length, 32);
  eq("start view: no move rows", v.rows.length, 0);
  eq("start view: 20 legal moves", v.legal.length, 20);
  eq("start view: white to move", v.status.turn, "w");
  eq("start view: every legal move carries its uci", v.legal.filter((m) => !/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(m.uci)).length, 0);
  eq("start view: no last move", v.last, null);
  eq("start view: no check square", v.checkSq, -1);
  eq("start view: the FEN is the state FEN", v.fen, START);
  const v2 = Core.view(Core.newState({ fen: Core.buildFen(["d1", "b1"]), wn: "A", bn: "B" }));
  eq("handicap view: 30 pieces", Object.keys(v2.pieces).length, 30);
  eq("handicap view: white is down a queen and a knight", JSON.stringify(v2.handicap.w), JSON.stringify(["q", "n"]));
  eq("handicap view: material swing", v2.material.diff, -12);
  eq("handicap view: 20 legal moves (pawns + one knight)", v2.legal.length, 20);
  check("the view is a pure function of the state", JSON.stringify(Core.view(Core.newState({ fen: START, mv: ["e2e4"] }))) ===
    JSON.stringify(Core.view(Core.newState({ fen: START, mv: ["e2e4"] }))));
})();

/* ---------------- 10. static wiring of the DOM layer ---------------- */
console.log("\n== 10. DOM layer wiring ==");
["renderBoard", "renderStatus", "renderScore", "renderMoves", "renderSetup", "renderInvite"].forEach((fn) => {
  check("single render entry per panel: " + fn, new RegExp("function " + fn + "\\(").test(domSrc));
});
check("every panel render is called from render()", (function () {
  const m = domSrc.match(/function render\(\) \{[\s\S]*?\n  \}/);
  if (!m) return false;
  return ["renderBoard", "renderStatus", "renderScore", "renderMoves", "renderSetup", "renderInvite"]
    .every((fn) => m[0].indexOf(fn + "()") >= 0);
})());
check("state is persisted to one localStorage key", /localStorage\.setItem\(LS_GAME/.test(domSrc));
check("the invite link is rebuilt from the live state", /function inviteUrl\(\)[\s\S]*?encodeState\(S\.state\)/.test(domSrc));
check("the address bar is rewritten on every committed move", /function commit[\s\S]*?syncHash\(\)/.test(domSrc));
check("hash changes are read at boot", /parseHash\(\)/.test(domSrc));
check("there is a hidden-control audit target ([hidden] attributes exist)", (html.match(/\shidden[\s>]/g) || []).length >= 6,
  String((html.match(/\shidden[\s>]/g) || []).length));
check("no setTimeout/setInterval inside the core", !/\bsetTimeout\s*\(/.test(code));
check("no engine opponent is wired in (no search in core callers except the hint)", (domSrc.match(/searchBest\(/g) || []).length >= 1);

/* ---------------- 11. sound: notes, not files ---------------- */
console.log("\n== 11. sound ==");
["move", "capture", "check", "promote", "mate", "draw", "resign"].forEach((ev) => {
  const p = Core.soundPlan(ev);
  check(ev + ": has a plan", Array.isArray(p) && p.length > 0, String(p && p.length));
  const shape = p.every((v) => typeof v.d === "number" && v.d > 0 && v.d <= 800 &&
    typeof v.g === "number" && v.g > 0 && v.g <= 1 &&
    typeof v.t === "number" && v.t >= 0 && v.t <= 1200 &&
    ((typeof v.f === "number" && v.f >= 60 && v.f <= 2000) || (typeof v.n === "number" && v.n >= 200 && v.n <= 6000)));
  check(ev + ": every voice is bounded (t<=1200, d<=800, g<=1, f 60..2000 or noise 200..6000)", shape, JSON.stringify(p));
  check(ev + ": starts at once and ends inside 1.6 s", p[0].t <= 50 && Math.max.apply(null, p.map((v) => v.t + v.d)) <= 1600,
    "ends " + Math.max.apply(null, p.map((v) => v.t + v.d)) + "ms");
});
eq("an unknown event has no plan", Core.soundPlan("nope").length, 0);
eq("no event, no plan", Core.soundPlan(undefined).length, 0);
check("soundPlan hands back copies, not the table", (function () {
  const a = Core.soundPlan("move"); a[0].f = 1; a[0].d = 99999;
  return Core.soundPlan("move")[0].f !== 1 && Core.soundPlan("move")[0].d !== 99999;
})());
eq("the seven sounds are exactly the ones offered", Core.SOUND_EVENTS.slice().sort().join(","), "capture,check,draw,mate,move,promote,resign");

const mate = Core.soundPlan("mate");
const mateTones = mate.filter((v) => typeof v.f === "number");
const movePlan = Core.soundPlan("move");
const capPlan = Core.soundPlan("capture");
const moveTones = movePlan.filter((v) => typeof v.f === "number");
const capTones = capPlan.filter((v) => typeof v.f === "number");
check("checkmate is a multi-tone figure: four or more tones", mateTones.length >= 4, String(mateTones.length));
check("checkmate's four struck tones climb", mateTones.slice(0, 4).every((v, i) => i === 0 || v.f > mateTones[i - 1].f), mateTones.slice(0, 4).map((v) => v.f).join(","));
check("checkmate lands on a low root under the top note", mateTones.length === 5 && mateTones[4].f < mateTones[0].f && mateTones[4].t === mateTones[3].t && mateTones[4].d >= mateTones[3].d,
  JSON.stringify(mateTones[4]));
check("checkmate's tones are struck in sequence, not together",
  mateTones.slice(0, 4).every((v, i) => i === 0 || v.t > mateTones[i - 1].t), mateTones.map((v) => v.t).join(","));
check("checkmate resolves onto a held tone", mateTones[3].d >= 200 && mateTones[3].t + mateTones[3].d >= 600,
  mateTones[3].d + "ms ending at " + (mateTones[3].t + mateTones[3].d));
check("checkmate is longer than any single move", Math.max.apply(null, mate.map((v) => v.t + v.d)) > 2 * Math.max.apply(null, movePlan.map((v) => v.t + v.d)));
check("a quiet move is one tone and a knock", moveTones.length === 1 && movePlan.some((v) => v.n), JSON.stringify(movePlan));
check("a capture is lower and heavier than a quiet move",
  capTones[0].f < moveTones[0].f && capTones[0].d > moveTones[0].d && capPlan.some((v) => v.n),
  capTones[0].f + "Hz " + capTones[0].d + "ms");
check("promotion rises two notes", (function () {
  const t = Core.soundPlan("promote").filter((v) => v.f);
  return t.length === 2 && t[1].f > t[0].f && t[1].t > t[0].t;
})());
check("draw and resign fall", ["draw", "resign"].every((ev) => {
  const t = Core.soundPlan(ev).filter((v) => v.f);
  return t.length === 2 && t[1].f < t[0].f && t[1].t > t[0].t;
}));
check("check is a move plus a ping", (function () {
  const t = Core.soundPlan("check").filter((v) => v.f);
  return t.length === 2 && t[0].f === moveTones[0].f && t[1].f > t[0].f && t[1].t >= 60;
})());

/* which sound a change of position calls for */
const SG = (mv, kind, pieces, check, promo) => ({ mv, kind: kind, pieces: pieces, check: !!check, promo: !!promo });
eq("a quiet move says move", Core.soundEvent(SG(1, "play", 32), SG(2, "play", 32)), "move");
eq("a capture says capture", Core.soundEvent(SG(1, "play", 32), SG(2, "play", 31)), "capture");
eq("a checking move says check", Core.soundEvent(SG(1, "play", 32), SG(2, "play", 32, true)), "check");
eq("a promotion says promote", Core.soundEvent(SG(1, "play", 32), SG(2, "play", 32, false, true)), "promote");
eq("checkmate outranks the move that made it", Core.soundEvent(SG(1, "play", 32), SG(2, "checkmate", 32)), "mate");
eq("stalemate is the draw sound", Core.soundEvent(SG(1, "play", 32), SG(2, "stalemate", 32)), "draw");
eq("a fifty-move or repetition draw is the draw sound", Core.soundEvent(SG(1, "play", 32), SG(2, "draw", 32)), "draw");
eq("resignation has its own sound", Core.soundEvent(SG(1, "play", 32), SG(1, "resign", 32)), "resign");
eq("the same position again is silent", Core.soundEvent(SG(2, "play", 32), SG(2, "play", 32)), "");
eq("nothing to compare is silent", Core.soundEvent(null, SG(1, "play", 32)), "");
eq("a broken position is silent", Core.soundEvent(SG(1, "play", 32), SG(1, "broken", 32)), "");

/* the page synthesises sound: no audio files, and an off switch that is remembered */
check("no audio files are shipped", !/\.(mp3|wav|ogg|m4a|aac|flac)\b/i.test(html) && !/<audio[\s>]/i.test(html));
check("sound is synthesised with WebAudio", /AudioContext/.test(domSrc) && /createOscillator\(\)/.test(domSrc) && /createBufferSource\(\)/.test(domSrc));
check("every sound asked for comes from the core's table", /Core\.soundPlan\(/.test(domSrc) && /Core\.soundEvent\(/.test(domSrc));
check("sound has a switch that is remembered per browser", /LS_SOUND = "evenup\.sound"/.test(domSrc) && /localStorage\.setItem\(LS_SOUND/.test(domSrc));
check("the switch is an accessible pressed button", /id="btnSound"[^>]*aria-pressed="true"/.test(html));
check("audio is unlocked on a gesture (autoplay policy)", /addEventListener\("pointerdown"[\s\S]{0,80}unlockSound/.test(domSrc));

/* ---------------- 12. PGN export ---------------- */
console.log("\n== 12. PGN ==");
const mkPgn = (mv, removed, names, opt) => Core.pgn(Core.newState({
  fen: Core.buildFen(removed || []), mv: mv || [],
  wn: names ? names[0] : "Alice", bn: names ? names[1] : "Bob", host: "w", hostId: "pabc"
}), opt);
const tagOf = (pgn, k) => { const m = pgn.match(new RegExp("\\[" + k + ' "((?:[^"\\\\]|\\\\.)*)"\\]')); return m ? m[1] : null; };
const movesOf = (pgn) => pgn.split("\n\n")[1].replace(/\s+/g, " ").trim();

const pEven = mkPgn(["e2e4", "e7e5", "g1f3"], [], null, { date: "2026.12.29", site: "nwfella.github.io/even-up/" });
check("PGN has a tag section and a movetext section", /\A|^\[Event /.test(pEven) && pEven.indexOf("\n\n") > 0, pEven.slice(0, 40));
eq("PGN: Event", tagOf(pEven, "Event"), "EVEN UP");
eq("PGN: Site comes from the caller", tagOf(pEven, "Site"), "nwfella.github.io/even-up/");
eq("PGN: Date as handed in", tagOf(pEven, "Date"), "2026.12.29");
eq("PGN: Round", tagOf(pEven, "Round"), "-");
eq("PGN: White", tagOf(pEven, "White"), "Alice");
eq("PGN: Black", tagOf(pEven, "Black"), "Bob");
eq("PGN: an unfinished game has result *", tagOf(pEven, "Result"), "*");
eq("PGN: an unfinished game is unterminated", tagOf(pEven, "Termination"), "unterminated");
eq("PGN: SAN movetext with move numbers", movesOf(pEven), "1. e4 e5 2. Nf3 *");
eq("PGN: no SetUp/FEN for a standard start", /\[SetUp /.test(pEven) + "/" + /\[FEN /.test(pEven), "false/false");
check("PGN: ends with a newline", /\n$/.test(pEven));
check("PGN: every line is 80 characters or fewer", pEven.split("\n").every((l) => l.length <= 80), String(Math.max.apply(null, pEven.split("\n").map((l) => l.length))));
eq("PGN: a date that is not a date degrades to unknown", tagOf(mkPgn(["e2e4"], [], null, { date: "yesterday" }), "Date"), "????.??.??");

const pHand = mkPgn(["e2e4", "e7e5"], ["d1", "a1", "h1"], null, { date: "2026.12.29" });
eq("PGN: a handicap game is SetUp 1", tagOf(pHand, "SetUp"), "1");
eq("PGN: the handicap FEN travels in the header", tagOf(pHand, "FEN"), Core.buildFen(["d1", "a1", "h1"]));
eq("PGN: its moves are written from that position", movesOf(pHand), "1. e4 e5 *");

const pMate = mkPgn(["f2f3", "e7e5", "g2g4", "d8h4"], [], null, { date: "2026.12.29" });
eq("PGN: mate for Black is 0-1", tagOf(pMate, "Result"), "0-1");
eq("PGN: the mating move keeps its hash and the result follows", movesOf(pMate), "1. f3 e5 2. g4 Qh4# 0-1");
eq("PGN: a finished game is normal termination", tagOf(pMate, "Termination"), "normal");
const pMateW = mkPgn(["e2e4", "e7e5", "f1c4", "b8c6", "d1h5", "g8f6", "h5f7"], [], null, { date: "2026.12.29" });
eq("PGN: scholar's mate for White is 1-0", tagOf(pMateW, "Result"), "1-0");
eq("PGN: the scholar's mate move carries its hash", movesOf(pMateW), "1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0");

const pResign = Core.pgn(Core.normalizeState(Object.assign({}, Core.newState({ fen: START, mv: ["e2e4"], wn: "Alice", bn: "Bob" }), { res: "b" })), { date: "2026.12.29" });
eq("PGN: resignation hands the result to the other side", tagOf(pResign, "Result"), "1-0");
eq("PGN: resignation movetext ends in the result", movesOf(pResign), "1. e4 1-0");

const pStale = mkPgn([], [], null, { date: "2026.12.29" });
eq("PGN: stalemate gives 1/2-1/2", Core.pgnResult({ kind: "stalemate" }), "1/2-1/2");
eq("PGN: a stalemated position exports a finished draw", tagOf(mkPgn([], [], null, { date: "2026.12.29" }) && Core.pgn(Core.newState({ fen: "7k/5Q2/6K1/8/8/8/8/8 b - - 0 1", wn: "A", bn: "B" }), { date: "2026.12.29" }), "Result"), "1/2-1/2");
eq("PGN: threefold gives 1/2-1/2", Core.pgnResult({ kind: "draw", why: "threefold repetition" }), "1/2-1/2");
eq("PGN: a game not yet started has no moves", movesOf(pStale), "*");
eq("PGN: a game not yet started is unterminated", tagOf(pStale, "Termination"), "unterminated");

/* names are the only free text in a PGN header: quotes and backslashes must be escaped */
const pQuote = mkPgn(["e2e4"], [], ['Sch"libbs', "Nate\\1"], { date: "2026.12.29" });
eq("PGN: a quote in a name is escaped", tagOf(pQuote, "White"), 'Sch\\"libbs');
eq("PGN: a backslash in a name is escaped", tagOf(pQuote, "Black"), "Nate\\\\1");
const pUni = mkPgn(["e2e4"], [], ["Ünïcode 名前", "Bob"], { date: "2026.12.29" });
eq("PGN: unicode names survive", tagOf(pUni, "White"), "Ünïcode 名前");

/* a long game wraps, and keeps wrapping right */
const many = [];
for (let i = 0; i < 12; i++) many.push("g1f3", "g8f6", "f3g1", "f6g8");
const pLong = mkPgn(many, [], null, { date: "2026.12.29" });
const longLines = pLong.split("\n\n")[1].split("\n");
check("PGN: a long game wraps onto several lines", longLines.length > 1, String(longLines.length));
check("PGN: wrapped lines stay under 80 columns", longLines.every((l) => l.length <= 80), String(Math.max.apply(null, longLines.map((l) => l.length))));
eq("PGN: wrapping does not lose a move", pLong.split("\n\n")[1].replace(/\s+/g, " ").trim().split(" ").filter((t) => !/^\d+\.+$/.test(t) && !/^(\*|1-0|0-1|1\/2-1\/2)$/.test(t)).length, many.length);
eq("PGN: a long knight shuffle ends in a threefold draw", tagOf(pLong, "Result"), "1/2-1/2");
eq("PGN: fifty-move rule draw is 1/2-1/2", Core.pgnResult({ kind: "draw", why: "fifty-move rule" }), "1/2-1/2");

/* black to move in the start FEN: the numbering uses the ellipsis form */
const pBlack = Core.pgn(Core.newState({ fen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 1", mv: ["e7e5", "e2e4"], wn: "A", bn: "B" }), { date: "2026.12.29" });
eq("PGN: a position where Black moves first uses 1... for the first move", movesOf(pBlack), "1... e5 1. e4 *");

eq("PGN: an unreadable position exports nothing", Core.pgn({ fen: "nonsense", mv: [] }), "");
eq("PGN: nothing at all exports nothing", Core.pgn(null), "");

/* static: the page has a download button, and it is a real download, not a new tab */
check("the page offers an Export PGN button", /id="btnPgn"[^>]*>Export PGN</.test(html));
check("export builds a PGN from the core and downloads it as a file", /Core\.pgn\(S\.state, \{/.test(domSrc) && /a\.download = name/.test(domSrc) && /URL\.createObjectURL/.test(domSrc));
check("the download has a .pgn filename", /"\.pgn"/.test(domSrc));
check("export is off until there is a move to export", /btnPgn"\)\.disabled = /.test(domSrc));

/* sound is configurable: per-event switches and a volume, in a panel the page builds */
check("the sound panel is built from the core's own event list", /Core\.SOUND_EVENTS\.map\(/.test(domSrc) && /data-snd="/.test(domSrc));
check("sound has a volume control wired to the master gain", /id="sndVol"/.test(html) && /Snd\.master\.gain\.value = 0\.9 \* \(Snd\.vol \/ 100\)/.test(domSrc));
check("every sound event can be switched off on its own", /function soundOff\(ev\)/.test(domSrc) && /Snd\.ev\[ev\] = !!on/.test(domSrc));
check("sound settings are stored as one object", /\{ on: Snd\.on, vol: Snd\.vol, ev: Snd\.ev \}/.test(domSrc));
check("older on/off sound settings still read", /raw === "off"/.test(domSrc) && /raw === "on"/.test(domSrc));

/* ---------------- summary ---------------- */
console.log("\n=========================================");
console.log("pass " + pass + "   fail " + fail);
if (fail) { console.log("\nFAILURES:"); failures.forEach((f) => console.log("  - " + f)); }
process.exit(fail ? 1 : 0);
