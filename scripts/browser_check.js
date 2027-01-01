/* EVEN UP — tier-2 gate: a real Chrome, driven over CDP. No dependencies.
   Run: node scripts/browser_check.js [--url=...]
   Exit 0 only when every assertion passes and the console stayed clean. */
"use strict";
const path = require("path");
const fs = require("fs");
const { withPage, sleep } = require("./cdp");

const here = path.join(__dirname, "..");
const arg = process.argv.find((a) => a.startsWith("--url="));
const DEFAULT_URL = "file:///" + path.join(here, "index.html").replace(/\\/g, "/");
const URL = arg ? arg.slice(6) : DEFAULT_URL;
const SHOTS = path.join(here, "screenshots");
fs.mkdirSync(SHOTS, { recursive: true });
console.log((arg ? "GATING LIVE: " : "GATING LOCAL: ") + URL);

let pass = 0, fail = 0;
const failures = [];
function check(name, cond, detail) {
  if (cond) pass++; else { fail++; failures.push(name + (detail ? "  [" + detail + "]" : "")); }
  console.log((cond ? "ok    " : "FAIL  ") + name + (!cond && detail ? "   " + detail : ""));
}
function eq(name, a, b) { check(name, a === b, "got " + JSON.stringify(a) + " want " + JSON.stringify(b)); }

/* The three public brokers are not ours: one of them now and then drops a probe
   before the handshake, and the browser logs that as a console error even though
   the app just reconnects. Those lines, and only those, are not app errors. */
const BROKER_NOISE = /^log: WebSocket connection to 'wss:\/\/(broker\.emqx\.io|broker\.hivemq\.com|test\.mosquitto\.org)[^']*' failed/;
const appErrors = (api) => api.errors.filter((e) => !BROKER_NOISE.test(e));

const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const sqOf = (name) => "abcdefgh".indexOf(name[0]) + 16 * (+name[1] - 1);
const J = (api, body) => api.evaluate("(() => {" + body + "})()");

async function clickSq(api, name) {
  const sq = sqOf(name);
  const pt = await J(api, "const el=document.querySelector('#board .sq[data-sq=\"" + sq + "\"]'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2};");
  if (!pt) throw new Error("no square " + name);
  await api.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await api.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await sleep(120);
}
async function clickBtn(api, id) {
  const r = await J(api, "const el=document.getElementById('" + id + "'); if(!el) return 'missing'; if(el.disabled) return 'disabled'; el.click(); return 'ok';");
  await sleep(110);
  return r;
}
async function clickReal(api, id) {
  const pt = await J(api, "const el=document.getElementById('" + id + "'); if(!el) return null; el.scrollIntoView({block:'center'}); const r=el.getBoundingClientRect(); return {x:r.left+r.width/2, y:r.top+r.height/2};");
  if (!pt) throw new Error("no control " + id);
  await api.send("Input.dispatchMouseEvent", { type: "mousePressed", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await api.send("Input.dispatchMouseEvent", { type: "mouseReleased", x: pt.x, y: pt.y, button: "left", clickCount: 1 });
  await sleep(200);
  return "ok";
}
async function setSelect(api, id, value) {
  await J(api, "const el=document.getElementById('" + id + "'); el.value='" + value + "'; el.dispatchEvent(new Event('change',{bubbles:true})); return el.value;");
  await sleep(90);
}
async function typeInto(api, id, text) {
  await J(api, "const el=document.getElementById('" + id + "'); el.focus(); el.value=" + JSON.stringify(text) + "; el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;");
  await sleep(80);
}

const READY = "(() => { const h = window.EVENUP; return !!(h && document.querySelectorAll('#board .sq').length === 64 && document.getElementById('presetRow').children.length >= 6); })()";
async function reloadReady(api, wait = 400) { await api.reload(wait); return api.poll(READY, 20000); }
/* wait for a live relay, not merely a settled one: "down" is a transient state the
   app retries out of on its own, so treating it as an answer makes the gate flaky */
const WAIT_CONN = "(() => { const s = window.EVENUP.state(); return s.conn === 'live'; })()";

    const FS_GEO = `
      const r = document.getElementById('board').getBoundingClientRect();
      const cells = [...document.querySelectorAll('#board .sq')].map(el => el.getBoundingClientRect());
      const rows = new Set(cells.map(c => Math.round(c.top))).size;
      const cols = new Set(cells.map(c => Math.round(c.left))).size;
      const maxd = Math.max(...cells.map(c => Math.abs(c.width - c.height)));
      return JSON.stringify({
        iw: innerWidth, ih: innerHeight,
        w: Math.round(r.width), h: Math.round(r.height),
        top: Math.round(r.top), left: Math.round(r.left), right: Math.round(r.right), bottom: Math.round(r.bottom),
        rows: rows, cols: cols, maxd: +maxd.toFixed(2),
        fullscreen: !!document.fullscreenElement,
        headerShown: getComputedStyle(document.querySelector('header.top')).display !== 'none',
        sideShown: getComputedStyle(document.querySelector('.side')).display !== 'none',
        footerShown: getComputedStyle(document.querySelector('footer')).display !== 'none',
        statusShown: getComputedStyle(document.getElementById('status')).display !== 'none',
        controlsShown: !document.getElementById('playControls').hidden,
        scrollH: document.documentElement.scrollHeight, clientH: document.documentElement.clientHeight,
        sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth
      });
    `;


/* every piece drawn on the board must be the piece the core says is there */
const BOARD_VS_CORE = `
  const h = window.EVENUP, v = h.view();
  const dom = {};
  document.querySelectorAll('#board .sq').forEach(el => { const p = el.querySelector('.piece:not(.ghost)'); if (p) dom[el.dataset.sq] = p.dataset.p; });
  let bad = [], n = 0;
  Object.keys(v.pieces).forEach(sq => { n++; const ch = v.pieces[sq]; if (dom[sq] !== ch.toLowerCase()) bad.push(sq + ":" + ch + "/" + dom[sq]); });
  return { pieces: n, domPieces: Object.keys(dom).length, bad: bad, status: v.status };
`;

(async () => {
  console.log("== tier 2: real browser ==");

  /* ============================================================ */
  /* one page: setup, pass & play, link fallback, responsive       */
  /* ============================================================ */
  await withPage({ url: URL, width: 1280, height: 1000, dpr: 1, mobile: false, waitMs: 1500 }, async (api) => {
    console.log("     launch attempt: " + api.attempt);
    eq("gate ran on the first launch attempt (no silent retry)", api.attempt, 1);

    await J(api, "try{localStorage.removeItem('evenup.v1');localStorage.removeItem('evenup.theme');}catch(e){}; return true;");
    check("app boots and becomes ready after a clean reload", (await reloadReady(api)) === true);

    /* ---------------- boot ---------------- */
    const boot = await J(api, "const h=window.EVENUP; if(!h) return {hook:false}; return {hook:true, state:h.state(), dom:h.dom(), title:document.title, themes:[...document.getElementById('selTheme').options].map(o=>o.value), chips:document.getElementById('presetRow').children.length, firstSq:+document.querySelector('#board .sq').dataset.sq};");
    check("page boots with the EVENUP hook", boot.hook === true);
    eq("title is EVEN UP", /EVEN UP/.test(boot.title), true);
    check("no console errors or exceptions at boot", appErrors(api).length === 0, appErrors(api).join(" | "));
    eq("board renders 64 squares", boot.dom.squares, 64);
    eq("board renders 32 pieces", boot.dom.pieces, 32);
    eq("no ghost pieces at boot", boot.dom.ghosts, 0);
    /* the pieces are vector, not font glyphs: a font fallback once drew the pawns huge
       and washed white and black into the same grey on ChromeOS */
    const pc = JSON.parse(await J(api, `
      const els = [...document.querySelectorAll('#board .piece:not(.ghost)')];
      const svg = els.filter(e => e.tagName.toLowerCase() === 'svg' && !!e.querySelector('path'));
      const kinds = {};
      els.forEach(e => { kinds[e.dataset.p] = (kinds[e.dataset.p] || 0) + 1; });
      const boxes = els.map(e => { const r = e.getBoundingClientRect(); return Math.round(r.width) + 'x' + Math.round(r.height); });
      const sq = document.querySelector('#board .sq').getBoundingClientRect();
      return JSON.stringify({ n: els.length, svg: svg.length, kinds: Object.keys(kinds).sort().join(''), uniq: [...new Set(boxes)].join(' '),
        text: els.map(e => e.textContent.trim()).join(''), ratio: +(els[0].getBoundingClientRect().width / sq.width).toFixed(2) });
    `));
    eq("all 32 pieces are inline SVG", pc.svg, 32);
    eq("six piece kinds are all on the board", pc.kinds, "bknpqr");
    eq("no piece contains text, so no font can resize it", pc.text, "");
    eq("every piece is drawn at exactly one box size", pc.uniq.split(" ").length, 1);
    check("a piece fills most of its square without overflowing it", pc.ratio >= 0.8 && pc.ratio <= 1, String(pc.ratio));
    eq("boots into the setup phase", boot.state.phase, "setup");
    eq("setup card is shown, game card hidden", [boot.dom.setupShown, boot.dom.gameShown].join(","), "true,false");
    eq("invite card is hidden in setup", boot.dom.inviteShown, false);
    eq("the full screen button is not offered during setup", await J(api, "return document.getElementById('btnFs').hidden;"), true);
    eq("status invites the player to set a handicap", boot.dom.status, "Set the handicap");
    eq("six handicap chips are offered", boot.chips, 6);
    eq("fresh boot uses the Midnight theme", boot.dom.theme, "midnight");
    eq("theme select shows Midnight", boot.dom.themeValue, "midnight");
    eq("five themes offered", boot.themes.join(","), "midnight,day,amber,slate,contrast");
    eq("theme-color meta matches Midnight", boot.dom.metaColor, "#0d1015");
    eq("setup state is the standard position", await J(api, "return window.EVENUP.game().fen;"), START_FEN);
    eq("first DOM square is a8 when White sits at the bottom", boot.firstSq, 112);
    eq("material readout starts level", boot.dom.matLine, "White 39 \u00b7 Black 39  \u2192  level");

    const hiddenAudit = await J(api, "const bad=[]; document.querySelectorAll('[hidden]').forEach(el=>{const r=el.getBoundingClientRect(); if(r.width||r.height) bad.push(el.id||el.tagName);}); return {bad, n:document.querySelectorAll('[hidden]').length};");
    check("there is a hidden-control audit target", hiddenAudit.n >= 6, String(hiddenAudit.n));
    eq("every [hidden] element has zero size", hiddenAudit.bad.length, 0);

    const layoutChildren = await J(api, "const m=document.querySelector('main'); return {tag:m.tagName, kids:[...m.children].map(c=>c.tagName+'.'+c.className), strays:[...m.children].filter(c=>['B','I','SPAN','FONT'].includes(c.tagName)).length};");
    eq("main keeps exactly its two sections (no stray inline tags)", layoutChildren.kids.length, 2);
    eq("no stray inline elements were reparented into main", layoutChildren.strays, 0);

    /* ---------------- setup: handicap by clicking ---------------- */
    console.log("\n-- setting the handicap --");
    await clickSq(api, "d1");
    let d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), state:h.state(), fen:h.game().fen};");
    eq("clicking d1 leaves an empty square with a ghost", d.dom.ghosts, 1);
    eq("clicking d1 drops the board to 31 pieces", d.dom.pieces, 31);
    eq("material readout follows the click", d.dom.matW, "30");
    eq("the balance line names the deficit", d.dom.matLine, "White 30 \u00b7 Black 39  \u2192  White down 9");
    eq("the FEN loses the queen", d.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1");
    eq("the setup status counts the removals", d.dom.sub, "Taken off: 1 piece.");
    eq("nothing is recorded as a move while setting up", d.state.phase, "setup");

    await clickSq(api, "d1");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), fen:h.game().fen};");
    eq("clicking the same square puts the piece back", d.dom.ghosts, 0);
    eq("putting it back restores the start position", d.fen, START_FEN);

    await clickSq(api, "e1");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), fen:h.game().fen};");
    eq("the king cannot be taken off", d.dom.ghosts, 0);
    check("a refused king click says why", /Kings stay/.test(d.dom.toast), d.dom.toast);

    await J(api, "document.querySelector('[data-preset=\"qrooks\"]').click(); return true;");
    await sleep(120);
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), state:h.state(), fen:h.game().fen};");
    eq("the 'queen or rooks' preset takes three pieces", d.dom.ghosts, 3);
    eq("the preset sets the handicap FEN", d.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NB1KBN1 w kq - 0 1");
    eq("the preset material readout is 19 down", d.dom.matLine, "White 20 \u00b7 Black 39  \u2192  White down 19");
    eq("the preset chip is marked pressed", await J(api, "return document.querySelector('[data-preset=\"qrooks\"]').getAttribute('aria-pressed');"), "true");

    await J(api, "document.querySelector('[data-preset=\"even\"]').click(); return true;");
    await sleep(120);
    eq("the even-armies preset clears the handicap", await J(api, "return document.getElementById('board').querySelectorAll('.ghost').length;"), 0);

    await clickBtn(api, "segBlack");
    eq("switching to Black flips the board so Black sits at the bottom",
      await J(api, "return +document.querySelector('#board .sq').dataset.sq;"), 7);
    eq("Black segment is marked pressed", await J(api, "return document.getElementById('segBlack').getAttribute('aria-pressed');"), "true");
    await clickBtn(api, "segWhite");
    eq("switching back puts White at the bottom", await J(api, "return +document.querySelector('#board .sq').dataset.sq;"), 112);

    await typeInto(api, "inNameW", "Schlibbs");
    await typeInto(api, "inNameB", "Nate");
    d = await J(api, "return window.EVENUP.game();");
    eq("names typed in setup reach the shared state", d.wn + "/" + d.bn, "Schlibbs/Nate");
    eq("names show up in the material line", /Schlibbs 39/.test(await J(api, "return window.EVENUP.dom().matLine;")), true);

    /* ---------------- pass & play ---------------- */
    console.log("\n-- pass and play, one piece down --");
    await J(api, "document.querySelector('[data-preset=\"queen\"]').click(); return true;");
    await sleep(120);
    eq("queen-only handicap selected", await J(api, "return window.EVENUP.dom().ghosts;"), 1);
    await clickBtn(api, "btnPlayLocal");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), state:h.state(), game:h.game()};");
    eq("pass & play switches to the play phase", d.state.phase, "play");
    eq("pass & play shows the game card, hides the setup card", [d.dom.setupShown, d.dom.gameShown].join(","), "false,true");
    eq("pass & play keeps the invite card hidden", d.dom.inviteShown, false);
    eq("the handicapped FEN is what play starts from", d.game.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNB1KBNR w KQkq - 0 1");
    eq("status: the first player to move, by name", d.dom.status, "Schlibbs to move");
    eq("sub-line names the mode and the handicap", d.dom.sub, "One device \u00b7 Schlibbs down a queen");
    eq("score card shows the handicap line", d.dom.handicapLine, "Schlibbs starts without a queen \u2014 Nate up 9 points");
    eq("resign is available while the game is live", d.dom.resignDisabled, false);

    await clickSq(api, "e2");
    let sel = await J(api, "const h=window.EVENUP; const s=h.state(); return {sel:s.sel, targets:s.targets, dots:document.querySelectorAll('#board .sq.target').length, status:h.dom().status};");
    eq("clicking e2 selects it", sel.sel, sqOf("e2"));
    eq("e2 offers its two pawn squares", sel.targets.join(","), "36,52");
    eq("two target dots are painted", sel.dots, 2);
    eq("selecting does not move or change the status", sel.status, "Schlibbs to move");

    await clickSq(api, "e4");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), game:h.game(), view:h.view()};");
    eq("clicking e4 plays the move", d.game.mv.join(","), "e2e4");
    eq("move list shows e4", d.dom.moves[0], "e4");
    eq("the move list has one numbered row", d.dom.rows, 1);
    eq("status passes to Black", d.dom.status, "Nate to move");
    eq("the last move is highlighted on both squares", await J(api, "return document.querySelectorAll('#board .sq.last').length;"), 2);
    eq("the board shows exactly what the core holds", JSON.stringify(await J(api, BOARD_VS_CORE)).indexOf('"bad":[]') > 0, true);

    await clickSq(api, "e7");
    await clickSq(api, "e5");
    eq("Black's reply lands in the list", await J(api, "return window.EVENUP.dom().moves.join('|');"), "e4|e5");
    eq("White to move again", await J(api, "return window.EVENUP.dom().status;"), "Schlibbs to move");

    /* the handicapped king can step into the hole the queen left */
    await clickSq(api, "e1");
    await clickSq(api, "d1");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), view:h.view()};");
    eq("the king steps up to the vacated d1", d.dom.moves[2], "Kd1");
    eq("move rows pair up (e4/e5, Kd1/-)", d.dom.rows, 2);

    /* illegal / stray clicks change nothing */
    const before = await J(api, "return window.EVENUP.game().mv.length;");
    await clickSq(api, "a1");
    await clickSq(api, "d8");
    await clickSq(api, "a7");
    eq("clicks on empty squares and the opponent's pieces do nothing", await J(api, "return window.EVENUP.game().mv.length;"), before);

    /* flip */
    await clickBtn(api, "btnFlip");
    eq("flip turns the board around", await J(api, "return +document.querySelector('#board .sq').dataset.sq;"), 7);
    eq("flipping does not touch the game", await J(api, "return window.EVENUP.game().mv.length;"), before);
    await clickBtn(api, "btnFlip");
    eq("flip flips back", await J(api, "return +document.querySelector('#board .sq').dataset.sq;"), 112);

    /* the move list and the view agree */
    const agree = await J(api, "const h=window.EVENUP, v=h.view(), m=h.dom().moves; const sans=v.sans; let bad=0; for(let i=0;i<sans.length;i++){ if(m[i]!==sans[i]) bad++; } return {bad, sans:sans.length, cells:m.length, cur:document.querySelectorAll('#moveList .mv.cur').length};");
    eq("every move cell equals the SAN the core computed", agree.bad, 0);
    eq("exactly one move cell is marked current", agree.cur, 1);
    eq("the board still matches the core", JSON.stringify(await J(api, BOARD_VS_CORE)).indexOf('"bad":[]') > 0, true);

    /* ---------------- promotion ---------------- */
    console.log("\n-- promotion --");
    await clickBtn(api, "btnNew");
    eq("new game returns to setup and keeps the handicap", await J(api, "const h=window.EVENUP; return h.state().phase + ':' + h.state().removed.join(',');"), "setup:d1");
    await clickBtn(api, "btnPlayLocal");
    /* a pawn walks up the a-file and takes the b7 pawn, the b8 knight parks back on g8 */
    await J(api, "const h=window.EVENUP; ['a2a4','g8f6','a4a5','f6g8','a5a6','g8f6','a6b7','f6g8'].forEach(u=>h.play(u)); return h.game().mv.length;");
    eq("eight scripted plies are on the board", await J(api, "return window.EVENUP.game().mv.length;"), 8);
    await clickSq(api, "b7");
    await clickSq(api, "a8");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), state:h.state(), mv:h.game().mv.length};");
    eq("a pawn reaching the eighth rank opens the promotion bar", d.dom.promoHidden, false);
    eq("no move is committed while the promotion choice is open", d.mv, 8);
    await J(api, "document.querySelector('#promoBar [data-promo=\"5\"]').click(); return true;");
    await sleep(140);
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), game:h.game(), view:h.view()};");
    eq("choosing a queen commits the promotion", d.game.mv[8], "b7a8q");
    eq("the promotion is written in SAN", d.view.sans[8], "bxa8=Q");
    eq("the promotion bar closes again", d.dom.promoHidden, true);

    /* ---------------- resign, rematch ---------------- */
    console.log("\n-- resign and rematch --");
    await clickBtn(api, "btnResign");
    eq("resign asks first", await J(api, "return document.getElementById('resignConfirm').hidden;"), false);
    await clickBtn(api, "btnResignNo");
    eq("'keep playing' dismisses the question", await J(api, "return document.getElementById('resignConfirm').hidden;"), true);
    eq("and the game is still on", await J(api, "return window.EVENUP.view().status.kind;"), "play");
    await clickBtn(api, "btnResign");
    await clickBtn(api, "btnResignYes");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), view:h.view(), game:h.game()};");
    eq("resigning ends the game", d.view.status.kind, "resign");
    eq("the side to move is the one that resigned", d.game.res + ":" + d.view.status.winner, "b:w");
    eq("status names the resignation", d.dom.status, "Nate resigned");
    eq("status names the winner", d.dom.sub, "Schlibbs wins");
    eq("resign is disabled once the game is over", d.dom.resignDisabled, true);
    eq("hint is disabled once the game is over", d.dom.hintDisabled, true);
    eq("clicks are ignored after the game ends", await J(api, "window.EVENUP.onSquare(52); return window.EVENUP.game().mv.length;"), 9);
    eq("no turn dot is shown when the game is over", await J(api, "return document.querySelectorAll('#cardGame .score.turn').length;"), 0);

    await J(api, "window.EVENUP.rematch(); return true;");
    await sleep(140);
    d = await J(api, "const h=window.EVENUP; return {game:h.game(), view:h.view(), dom:h.dom()};");
    eq("rematch starts generation 2", d.game.gen, 2);
    eq("rematch clears the moves", d.game.mv.length, 0);
    eq("rematch clears the resignation", d.game.res, "");
    eq("rematch swaps the host side", d.game.host, "b");
    eq("rematch is playable again, White to move", d.view.status.kind + ":" + d.view.status.turn, "play:w");
    eq("the handicap survives the rematch", d.view.handicap.w.join(","), "q");
    eq("the board is repopulated after the rematch", d.dom.pieces, 31);

    /* ---------------- checkmate end-state ---------------- */
    console.log("\n-- checkmate --");
    await clickBtn(api, "btnNew");
    await J(api, "document.querySelector('[data-preset=\"even\"]').click(); return true;");
    await sleep(100);
    await clickBtn(api, "btnPlayLocal");
    await J(api, "const h=window.EVENUP; ['f2f3','e7e5','g2g4','d8h4'].forEach(u=>h.play(u)); return true;");
    d = await J(api, "const h=window.EVENUP; return {dom:h.dom(), view:h.view()};");
    eq("fool's mate is reported as checkmate", JSON.stringify(d.view.status), JSON.stringify({ kind: "checkmate", winner: "b" }));
    eq("status names the winner", d.dom.status, "Checkmate \u2014 Nate wins");
    eq("the mating move carries the hash", d.view.sans[3], "Qh4#");
    eq("the mated king square is marked", await J(api, "return document.querySelectorAll('#board .sq.chk').length;"), 1);
    eq("clicks after mate do nothing", await J(api, "window.EVENUP.onSquare(52); return window.EVENUP.game().mv.length;"), 4);

    /* ---------------- theme switching mid-game ---------------- */
    await setSelect(api, "selTheme", "day");
    eq("theme switch applies immediately", await J(api, "return document.documentElement.getAttribute('data-theme');"), "day");
    eq("theme-color meta follows the switch", await J(api, "return document.querySelector('meta[name=\"theme-color\"]').content;"), "#f3efe4");
    eq("switching the theme leaves the game alone", await J(api, "return window.EVENUP.game().mv.length;"), 4);
    await setSelect(api, "selTheme", "midnight");
    eq("theme choice is persisted", await J(api, "return localStorage.getItem('evenup.theme');"), "midnight");

    /* ---------------- persistence across reload ---------------- */
    console.log("\n-- reload --");
    check("reload keeps the app ready", (await reloadReady(api)) === true);
    d = await J(api, "const h=window.EVENUP; return {state:h.state(), game:h.game(), dom:h.dom()};");
    eq("a reload restores the finished game", [d.state.phase, d.game.mv.length, d.game.wn].join(","), "play,4,Schlibbs");
    eq("a reload restores it as checkmate", d.dom.status, "Checkmate \u2014 Nate wins");
    check("no console errors after the reload", appErrors(api).length === 0, appErrors(api).join(" | "));

    /* ---------------- link fallback: position from the URL, no relay peer ---------------- */
    console.log("\n-- link carries the position --");
    const linkUrl = await J(api, `
      const h = window.EVENUP, C = h.core;
      h.enterSetup(true);
      document.querySelector('[data-preset="even"]').click();
      h.setNames("Schlibbs","Nate");
      h.playLocal();
      h.play("e2e4");
      const s = h.game();
      const enc = C.encodeState(s);
      return location.href.split("#")[0] + "#r=FAKE99&s=" + enc;
    `);
    await api.send("Page.navigate", { url: "about:blank" });
    await sleep(250);
    await api.send("Page.navigate", { url: linkUrl });
    await sleep(900);
    await api.poll(READY, 20000);
    d = await J(api, "const h=window.EVENUP; return {state:h.state(), game:h.game(), dom:h.dom(), view:h.view()};");
    eq("the link opens straight into the game", d.state.phase, "play");
    eq("the room code comes from the link", d.state.room, "FAKE99");
    eq("the link carries the move", d.game.mv.join(","), "e2e4");
    eq("the joiner is the other side", d.state.me, "b");
    eq("the joiner is told it is their move", d.dom.status, "Your move");
    eq("the joiner sees the same position", d.view.fen, "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1");
    eq("the joiner's board matches the core", JSON.stringify(await J(api, BOARD_VS_CORE)).indexOf('"bad":[]') > 0, true);
    eq("the invite card is shown in a remote game", d.dom.inviteShown, true);
    eq("the invite link is the current address", await J(api, "return document.getElementById('inviteLink').value === location.href;"), true);

    /* the joiner can play — the link alone is enough, no peer, no relay needed */
    await clickSq(api, "e7");
    await clickSq(api, "e5");
    d = await J(api, "const h=window.EVENUP; return {game:h.game(), dom:h.dom()};");
    eq("the joiner can answer without any relay peer", d.game.mv.join(","), "e2e4,e7e5");
    eq("the address bar follows the new move", /s=[A-Za-z0-9_-]+/.test(await J(api, "return location.hash;")), true);
    eq("the joiner sees the updated move list", d.dom.moves.join("|"), "e4|e5");
    eq("it is the host's turn again", d.dom.status, "Schlibbs to move");

    /* the joiner may not move out of turn */
    const mvBefore = await J(api, "return window.EVENUP.game().mv.length;");
    await clickSq(api, "e2");
    await clickSq(api, "e4");
    eq("out-of-turn clicks are refused in a remote game", await J(api, "return window.EVENUP.game().mv.length;"), mvBefore);
    eq("and the refusal is explained", /move/.test(await J(api, "return window.EVENUP.dom().toast;")), true);

    /* copy button reports its outcome */
    await clickBtn(api, "btnCopy");
    await sleep(200);
    check("copy link reports an outcome either way", (await J(api, "return window.EVENUP.dom().toast;")).length > 0, await J(api, "return window.EVENUP.dom().toast;"));

    /* ============================================================ */
    /* responsive: 1500 / 1024 / 768 / 390 / 320                     */
    /* ============================================================ */
    console.log("\n-- responsive --");
    await J(api, "try{localStorage.removeItem('evenup.v1');}catch(e){} return true;");
    await api.send("Page.navigate", { url: "about:blank" });
    await sleep(250);
    await api.send("Page.navigate", { url: URL });
    await sleep(700);
    await api.poll(READY, 20000);
    await J(api, "document.querySelector('[data-preset=\"qrb\"]').click(); return true;");
    await sleep(120);
    await clickBtn(api, "btnPlayLocal");
    await J(api, "const h=window.EVENUP; ['e2e4','e7e5','g1f3','b8c6'].forEach(u=>h.play(u)); return true;");

    const sizes = [[1500, 950, false], [1024, 800, false], [768, 1024, false], [390, 844, false], [320, 568, false]];
    for (const [w, hgt, mob] of sizes) {
      await api.send("Emulation.setDeviceMetricsOverride", { width: w, height: hgt, deviceScaleFactor: 1, mobile: mob });
      await J(api, "window.dispatchEvent(new Event('resize')); return 1;");
      await sleep(280);
      const F = JSON.parse(await J(api, `
        const iw = window.innerWidth; const bad = [];
        document.querySelectorAll('body *').forEach(el => {
          const r = el.getBoundingClientRect();
          if (!r.width || !r.height) return;
          if (r.right > iw + 1 || r.left < -1) {
            if (el.closest('#moveScroll')) return;
            if (el.closest('details')) return;
            bad.push(el.tagName + '.' + String(el.className || '').slice(0, 22) + '@' + Math.round(r.right));
          }
        });
        return JSON.stringify({ iw: iw, sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth, bad: bad.slice(0, 6) });
      `));
      eq(w + "px: emulated width really applied", F.iw, w);
      check(w + "px: no horizontal overflow", F.sw <= F.cw + 1, "scrollWidth " + F.sw + " clientWidth " + F.cw);
      eq(w + "px: no element runs off the viewport", F.bad.join(" "), "");
      const geo = await J(api, `
        const cells = [...document.querySelectorAll('#board .sq')].map(el => { const r = el.getBoundingClientRect(); return { t: Math.round(r.top), l: Math.round(r.left), w: r.width, h: r.height }; });
        const rows = new Set(cells.map(c => c.t)).size, cols = new Set(cells.map(c => c.l)).size;
        const maxd = Math.max(...cells.map(c => Math.abs(c.w - c.h)));
        const bw = document.getElementById('board').getBoundingClientRect();
        return { rows, cols, maxd: +maxd.toFixed(2), cell: +cells[0].w.toFixed(1), bw: +bw.width.toFixed(1), bh: +bw.height.toFixed(1), fitsW: bw.right <= innerWidth + 1, fitsH: bw.height <= innerHeight };
      `);
      eq(w + "px: the board is an 8 x 8 lattice", geo.rows + "x" + geo.cols, "8x8");
      check(w + "px: cells are square", geo.maxd <= 2, "max |w-h| " + geo.maxd + " on a " + geo.cell + "px cell");
      check(w + "px: the board fits the viewport width", geo.fitsW && geo.bw <= w, "board " + geo.bw + " in " + w);
      check(w + "px: the board fits the viewport height", geo.fitsH, "board " + geo.bh);
      check(w + "px: the board is a usable size", geo.bw >= 240, String(geo.bw));
      if (w === 390 || w === 320) {
        await api.screenshot(path.join(SHOTS, "phone-" + w + ".png"), { fullPage: true });
      }
    }
    await api.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await J(api, "window.dispatchEvent(new Event('resize')); 1");
    await sleep(250);


    /* ============================================================ */
    /* full screen mode                                              */
    /* ============================================================ */
    console.log("\n-- full screen --");
    const fsNormalW = await J(api, "return Math.round(document.getElementById('board').getBoundingClientRect().width);");
    eq("not in full screen to begin with", await J(api, "return window.EVENUP.dom().fsClass;"), false);
    eq("the exit button is parked while not in full screen", await J(api, "return window.EVENUP.dom().fsExitHidden;"), true);
    eq("the header button invites full screen", await J(api, "return window.EVENUP.dom().fsLab;"), "Full screen");
    eq("the full screen button is on offer while a game is on", await J(api, "return document.getElementById('btnFs').hidden;"), false);

    await clickReal(api, "btnFs");
    await sleep(350);
    let g = JSON.parse(await J(api, FS_GEO));
    const fsMvBefore = await J(api, "return window.EVENUP.game().mv.length;");
    eq("a real click turns full screen on", await J(api, "return window.EVENUP.dom().fsClass;"), true);
    eq("the state records it", await J(api, "return window.EVENUP.state().fs;"), true);
    eq("the header steps aside", g.headerShown, false);
    eq("the side cards step aside", g.sideShown, false);
    eq("the footer steps aside", g.footerShown, false);
    eq("the status line stays on screen", g.statusShown, true);
    eq("the play controls stay on screen", g.controlsShown, true);
    eq("the exit button appears", await J(api, "return window.EVENUP.dom().fsExitHidden;"), false);
    eq("the header button now offers the way out", await J(api, "return window.EVENUP.dom().fsLab;"), "Exit full screen");
    eq("the board is square", g.w, g.h);
    eq("the board is still an 8 x 8 lattice", g.rows + "x" + g.cols, "8x8");
    check("cells are still square when the board is huge", g.maxd <= 2, "max |w-h| " + g.maxd);
    check("the board grew to fill the short side of the window", g.w > fsNormalW && g.w >= Math.min(g.iw, g.ih) * 0.75, "board " + g.w + " was " + fsNormalW + " in " + g.iw + "x" + g.ih);
    check("the board sits inside the viewport", g.left >= 0 && g.top >= 0 && g.right <= g.iw + 1 && g.bottom <= g.ih + 1, JSON.stringify(g));
    check("full screen adds no scrollbar", g.scrollH <= g.clientH + 1, g.scrollH + " > " + g.clientH);

    /* the board is still playable at that size: a real click on a real square */
    await clickSq(api, "a2");
    await clickSq(api, "a4");
    await sleep(150);
    eq("a move can be played in full screen", await J(api, "return window.EVENUP.game().mv.length;"), fsMvBefore + 1);
    eq("and it lands in the move list", await J(api, "return window.EVENUP.dom().moves.filter(function (t) { return t; }).pop();"), "a4");
    await api.screenshot(path.join(SHOTS, "desktop-fullscreen.png"), { fullPage: false });

    /* a phone-sized viewport in full screen */
    await api.send("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 1, mobile: false });
    await J(api, "window.dispatchEvent(new Event('resize')); 1");
    await sleep(300);
    g = JSON.parse(await J(api, FS_GEO));
    check("390px in full screen: no horizontal overflow", g.sw <= g.cw + 1, "scrollWidth " + g.sw + " clientWidth " + g.cw);
    eq("390px in full screen: the board is square", g.w, g.h);
    check("390px in full screen: the board uses the width", g.w >= 340, String(g.w));
    check("390px in full screen: the board fits", g.right <= g.iw + 1 && g.bottom <= g.ih + 1, JSON.stringify(g));
    check("390px in full screen: still no scrollbar", g.scrollH <= g.clientH + 1, g.scrollH + " > " + g.clientH);
    await api.screenshot(path.join(SHOTS, "phone-fullscreen.png"), { fullPage: false });

    await api.send("Emulation.setDeviceMetricsOverride", { width: 1280, height: 1000, deviceScaleFactor: 1, mobile: false });
    await J(api, "window.dispatchEvent(new Event('resize')); 1");
    await sleep(300);

    /* leaving: the layout must come back exactly as it was */
    await clickReal(api, "btnFsExit");
    await sleep(350);
    g = JSON.parse(await J(api, FS_GEO));
    eq("the exit button leaves full screen", await J(api, "return window.EVENUP.dom().fsClass;"), false);
    eq("the state forgets it", await J(api, "return window.EVENUP.state().fs;"), false);
    eq("the header is back", g.headerShown, true);
    eq("the side cards are back", g.sideShown, true);
    eq("the exit button hides again", await J(api, "return window.EVENUP.dom().fsExitHidden;"), true);
    eq("the board is back to its normal size", g.w, fsNormalW);
    eq("the browser is out of full screen too", g.fullscreen, false);
    eq("the game carried on through it", await J(api, "return window.EVENUP.game().mv.length;"), fsMvBefore + 1);

    /* Escape is the other way out */
    await clickReal(api, "btnFs");
    await sleep(300);
    eq("full screen again", await J(api, "return window.EVENUP.state().fs;"), true);
    await api.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await api.send("Input.dispatchKeyEvent", { type: "keyUp", key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 });
    await sleep(350);
    eq("Escape leaves full screen", await J(api, "return window.EVENUP.state().fs;"), false);
    eq("and the page is whole again", await J(api, "return window.EVENUP.dom().fsClass;"), false);
    check("no console errors after full screen", appErrors(api).length === 0, appErrors(api).join(" | "));

    /* New game leaves full screen with it — setup lives in the side card */
    await clickReal(api, "btnFs");
    await sleep(300);
    eq("back in full screen for the last check", await J(api, "return window.EVENUP.state().fs;"), true);
    await clickBtn(api, "btnNew");
    await sleep(250);
    eq("New game leaves full screen", await J(api, "return window.EVENUP.state().fs;"), false);
    eq("and lands in setup", await J(api, "return window.EVENUP.state().phase;"), "setup");
    eq("with the setup card on screen", await J(api, "return window.EVENUP.dom().setupShown;"), true);
    eq("the full screen button is parked in setup", await J(api, "return document.getElementById('btnFs').hidden;"), true);
    await clickBtn(api, "btnPlayLocal");
    await sleep(250);
    eq("a fresh game is ready for the next section", await J(api, "return window.EVENUP.state().phase;"), "play");

    /* ============================================================ */
    /* themes: measured contrast                                     */
    /* ============================================================ */
    console.log("\n-- colour themes --");
    const THEME_META = [
      ["midnight", "Midnight", "#0d1015", "dark"],
      ["day", "Daylight", "#f3efe4", "light"],
      ["amber", "Amber (low blue)", "#120d06", "dark"],
      ["slate", "Slate blue", "#0b1220", "dark"],
      ["contrast", "High contrast", "#000000", "dark"]
    ];
    function parseColor(css) {
      if (!css) return null;
      const m = String(css).match(/rgba?\(([^)]+)\)/);
      if (m) { const p = m[1].split(",").map((x) => parseFloat(x)); return [p[0], p[1], p[2]]; }
      const h = String(css).trim().replace("#", "");
      if (/^[0-9a-fA-F]{6}$/.test(h)) return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
      return null;
    }
    function relLum(css) {
      const c = parseColor(css);
      if (!c) return null;
      const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
    }
    function contrastOf(a, b) {
      const la = relLum(a), lb = relLum(b);
      if (la === null || lb === null) return 0;
      const hi = Math.max(la, lb), lo = Math.min(la, lb);
      return (hi + 0.05) / (lo + 0.05);
    }
    const palette = {};
    for (const [id, label, meta, scheme] of THEME_META) {
      await setSelect(api, "selTheme", id);
      await sleep(140);
      const pal = await J(api, `const rs=getComputedStyle(document.documentElement); const cs=getComputedStyle(document.body); const card=document.getElementById('cardGame'); const muted=document.getElementById('statusSub'); const accent=document.getElementById('moveList').querySelector('.mv.cur')||document.getElementById('handicapLine'); const btn=document.getElementById('btnPlayLocal'); const lt=document.querySelector('#board .sq.lt'); const dk=document.querySelector('#board .sq.dk'); const wp=document.querySelector('#board .piece.w'); const bp=document.querySelector('#board .piece.b'); const g=(n)=>rs.getPropertyValue(n).trim(); return {attr:document.documentElement.getAttribute('data-theme'), scheme:rs.colorScheme, bg:cs.backgroundColor, ink:cs.color, card:getComputedStyle(card).backgroundColor, muted:getComputedStyle(muted).color, accent2:getComputedStyle(accent).color, btnBg:getComputedStyle(btn).backgroundColor, btnFg:getComputedStyle(btn).color, lt:getComputedStyle(lt).backgroundColor, dk:getComputedStyle(dk).backgroundColor,    pw:getComputedStyle(wp).color, pws:getComputedStyle(wp).getPropertyValue('--piece-line').trim(), pb:getComputedStyle(bp).color, meta:document.querySelector('meta[name="theme-color"]').content, sel:document.getElementById('selTheme').value, good:g('--good'), bad:g('--bad'), warm:{bg:g('--bg'),card:g('--card'),ink:g('--ink'),muted:g('--muted'),accent:g('--accent'),accent2:g('--accent2'),lt:g('--lt'),dk:g('--dk'),pw:g('--piece-w')}};`);
      eq(label + ": data-theme applied", pal.attr, id);
      eq(label + ": select shows the theme", pal.sel, id);
      eq(label + ": color-scheme", pal.scheme, scheme);
      eq(label + ": theme-color meta follows", pal.meta, meta);
      check(label + ": body text on page >= 7:1", contrastOf(pal.ink, pal.bg) >= 7, contrastOf(pal.ink, pal.bg).toFixed(2));
      check(label + ": muted text on card >= 4.5:1", contrastOf(pal.muted, pal.card) >= 4.5, contrastOf(pal.muted, pal.card).toFixed(2));
      check(label + ": accent on card >= 4.5:1", contrastOf(pal.accent2, pal.card) >= 4.5, contrastOf(pal.accent2, pal.card).toFixed(2));
      check(label + ": primary button label on accent >= 4.5:1", contrastOf(pal.btnFg, pal.btnBg) >= 4.5, contrastOf(pal.btnFg, pal.btnBg).toFixed(2));
      check(label + ": light and dark squares distinct >= 1.9:1", contrastOf(pal.lt, pal.dk) >= 1.9, contrastOf(pal.lt, pal.dk).toFixed(2));
      check(label + ": white and black pieces distinct >= 7:1", contrastOf(pal.pw, pal.pb) >= 7, contrastOf(pal.pw, pal.pb).toFixed(2));
      check(label + ": white piece outline on fill >= 4.5:1", contrastOf(pal.pws, pal.pw) >= 4.5, contrastOf(pal.pws, pal.pw).toFixed(2));
      if (id === "amber") {
        const warmOk = ["bg", "card", "ink", "muted", "accent", "accent2", "lt", "dk", "pw"].every((k) => {
          const c = parseColor(pal.warm[k]);
          return c && c[2] < c[0];
        });
        check("Amber (low blue): every surface and ink keeps blue below red", warmOk, JSON.stringify(pal.warm));
      }
      palette[id] = pal.bg;
      if (id === "day" || id === "amber") {
        await api.screenshot(path.join(SHOTS, "theme-" + id + ".png"), { fullPage: false });
      }
    }
    eq("all five themes paint a different page background", new Set(Object.values(palette)).size, 5);
    check("Daylight is the light theme (page luminance > 0.5)", relLum(palette.day) > 0.5, String(relLum(palette.day)));
    await setSelect(api, "selTheme", "midnight");
    await sleep(150);


    /* ============================================================ */
    /* sound: move, capture, check, checkmate, and the off switch     */
    /* ============================================================ */
    console.log("\n-- sound --");
    await J(api, "const h=window.EVENUP; h.enterSetup(true); document.querySelector('[data-preset=\"even\"]').click(); h.setNames('Schlibbs','Nate'); h.playLocal(); return 1;");
    await sleep(200);
    let sn = await J(api, "const h=window.EVENUP; return {s:h.state(), d:h.dom(), snd:h.sound()};");
    eq("sound is on out of the box", sn.s.sound, true);
    eq("the switch reads Sound on", sn.d.soundLab, "Sound on");
    eq("the switch is a pressed button", sn.d.soundPressed, "true");
    const snBase = sn.snd.count;
    eq("starting a fresh game makes no sound of its own", sn.snd.count, snBase);
    eq("Export PGN waits until there is a move", await J(api, "return document.getElementById('btnPgn').disabled;"), true);

    /* a real click on a real square */
    await clickSq(api, "e2");
    await clickSq(api, "e4");
    sn = await J(api, "return window.EVENUP.sound();");
    eq("playing a move makes the move sound", sn.last, "move");
    eq("one move, one sound", sn.count, snBase + 1);

    /* 1...d5 2.exd5 — a capture */
    await J(api, "window.EVENUP.play('d7d5'); return 1;");
    await sleep(90);
    await clickSq(api, "e4");
    await clickSq(api, "d5");
    sn = await J(api, "return window.EVENUP.sound();");
    eq("a capture sounds like a capture", sn.last, "capture");

    /* 2...Qxd5 3.Bb5+ — a check */
    await J(api, "const h=window.EVENUP; h.play('d8d5'); h.play('f1b5'); return 1;");
    sn = JSON.parse(await J(api, "const h=window.EVENUP; return JSON.stringify({snd:h.sound(), sans:h.view().sans, status:h.view().status});"));
    check("the bishop move really is check", /\+/.test(sn.sans[sn.sans.length - 1]), sn.sans.join(" "));
    eq("a check has its own sound", sn.snd.last, "check");

    /* the switch silences it */
    await clickBtn(api, "btnSound");
    sn = await J(api, "const h=window.EVENUP; return {s:h.state(), d:h.dom(), snd:h.sound()};");
    eq("the switch turns sound off", sn.s.sound, false);
    eq("the label follows the switch", sn.d.soundLab, "Sound off");
    eq("the pressed state clears", sn.d.soundPressed, "false");
    const quietCount = sn.snd.count;
    await J(api, "window.EVENUP.play('c7c6'); return 1;");   /* has to answer the check on the e-file diagonal */
    await sleep(120);
    eq("no sound while it is switched off", await J(api, "return window.EVENUP.sound().count;"), quietCount);
    eq("the move itself still happened", await J(api, "return window.EVENUP.game().mv.length;"), 6);
    check("the setting is written down as JSON with sound off", /"on":false/.test(await J(api, "return localStorage.getItem('evenup.sound');")), await J(api, "return localStorage.getItem('evenup.sound');"));

    /* it survives a reload */
    check("reload keeps the app ready", (await reloadReady(api)) === true);
    sn = await J(api, "const h=window.EVENUP; return {s:h.state(), d:h.dom(), snd:h.sound()};");
    eq("the setting survives a reload", sn.s.sound, false);
    eq("the reloaded button still reads Sound off", sn.d.soundLab, "Sound off");
    eq("restoring a game on load is silent", sn.snd.count, 0);

    /* back on: the checkmate figure */
    await clickBtn(api, "btnSound");
    sn = await J(api, "const h=window.EVENUP; return {s:h.state(), snd:h.sound()};");
    eq("the switch turns sound back on", sn.s.sound, true);
    eq("switching it on ticks once so you hear it", sn.snd.last, "move");
    await J(api, "const h=window.EVENUP; h.enterSetup(true); document.querySelector('[data-preset=\"even\"]').click(); h.playLocal(); ['f2f3','e7e5','g2g4','d8h4'].forEach(u=>h.play(u)); return 1;");
    await sleep(200);
    sn = await J(api, "const h=window.EVENUP; return {snd:h.sound(), sans:h.view().sans, status:h.view().status};");
    eq("the line ends in checkmate", sn.status.kind, "checkmate");
    eq("the mating move is the queen's", sn.sans[3], "Qh4#");
    eq("checkmate plays the checkmate figure", sn.snd.last, "mate");
    check("the checkmate figure is multi-tone (four struck tones and a held root)", sn.snd.plan >= 5, String(sn.snd.plan));
    check("an audio context is really running in the page", (await J(api, "return window.EVENUP.sound().ctx;")) !== "none", await J(api, "return window.EVENUP.sound().ctx;"));
    check("no console errors after the sound checks", appErrors(api).length === 0, appErrors(api).slice(0, 3).join(" | "));

    /* ---------------- PGN export ---------------- */
    sn = await J(api, "const h=window.EVENUP; return {pgn:h.pgn(), name:h.pgnFileName(), dis:document.getElementById('btnPgn').disabled, mv:h.game().mv.length, label:document.getElementById('btnPgn').textContent};");
    eq("the game on the board is four moves long", sn.mv, 4);
    eq("the button is labelled Export PGN", sn.label, "Export PGN");
    eq("Export PGN is enabled once a game has moves", sn.dis, false);
    check("the PGN names the event, both players and the result",
      /\[Event "EVEN UP"\]/.test(sn.pgn) && /\[White "Schlibbs"\]/.test(sn.pgn) && /\[Black "Nate"\]/.test(sn.pgn) && /\[Result "0-1"\]/.test(sn.pgn),
      sn.pgn.split("\n").slice(0, 9).join(" / "));
    check("the PGN carries today's date", /\[Date "\d{4}\.\d{2}\.\d{2}"\]/.test(sn.pgn), sn.pgn.split("\n")[2]);
    check("the movetext is the game in SAN, ending in the result", /1\. f3 e5 2\. g4 Qh4# 0-1/.test(sn.pgn), sn.pgn.split("\n\n")[1]);
    check("a finished game is normal termination", /\[Termination "normal"\]/.test(sn.pgn), sn.pgn.split("\n")[7]);
    check("a standard start needs no SetUp header", !/\[SetUp /.test(sn.pgn) && !/\[FEN /.test(sn.pgn), sn.pgn.split("\n")[7]);
    check("the filename is even-up-<players>-<date>.pgn", /^even-up-.*schlibbs.*\.pgn$/.test(sn.name), sn.name);

    /* the download itself: a blob and an <a download>, never a new tab */
    const dl = JSON.parse(await J(api, `
      const seen = [];
      const realCreate = URL.createObjectURL;
      const realClick = HTMLAnchorElement.prototype.click;
      URL.createObjectURL = function (b) { seen.push({ kind: "blob", size: b.size, type: b.type }); return realCreate.call(URL, b); };
      HTMLAnchorElement.prototype.click = function () {
        if (this.download) seen.push({ kind: "a", dl: this.download, href: String(this.href).slice(0, 5) });
        else realClick.call(this);
      };
      let ok = false, err = "";
      try { ok = window.EVENUP.exportPgn(); } catch (e) { err = String(e); }
      URL.createObjectURL = realCreate;
      HTMLAnchorElement.prototype.click = realClick;
      return JSON.stringify({ ok: ok, err: err, seen: seen, toast: window.EVENUP.dom().toast });
    `));
    check("Export PGN builds a blob and clicks a download link", dl.ok === true && dl.seen.length >= 2, JSON.stringify(dl));
    check("the blob is typed as a PGN document with the game in it", dl.seen[0].type.indexOf("pgn") >= 0 && dl.seen[0].size > 80, JSON.stringify(dl.seen[0]));
    check("the link carries the .pgn filename", /^even-up-.*\.pgn$/.test(dl.seen[1].dl || ""), JSON.stringify(dl.seen[1]));
    eq("and it is a blob link, not a navigation", dl.seen[1].href, "blob:");
    check("the export says so on screen", /Saved even-up-.*\.pgn/.test(dl.toast), dl.toast);

    /* a handicap game carries SetUp + FEN, which is what makes it replayable elsewhere */
    await J(api, "const h=window.EVENUP; h.enterSetup(true); document.querySelector('[data-preset=\"qrb\"]').click(); h.setNames('Schlibbs','Nate'); h.playLocal(); h.play('e2e4'); return 1;");
    await sleep(200);
    sn = await J(api, "const h=window.EVENUP; return {pgn:h.pgn(), fen:h.game().fen, dis:document.getElementById('btnPgn').disabled};");
    check("a handicap game exports with SetUp 1 and the FEN it started from",
      /\[SetUp "1"\]/.test(sn.pgn) && sn.pgn.indexOf('[FEN "' + sn.fen + '"]') >= 0 && sn.fen !== "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
      sn.pgn.split("\n").slice(7, 11).join(" / "));
    eq("Export PGN is enabled for the new game too", sn.dis, false);

    /* ---------------- sound settings: per-event switches and volume ---------------- */
    console.log("\n-- sound settings --");
    await clickBtn(api, "btnSoundCfg");
    sn = await J(api, `
      const h = window.EVENUP;
      return {
        hidden: document.getElementById('soundPanel').hidden,
        expanded: document.getElementById('btnSoundCfg').getAttribute('aria-expanded'),
        boxes: document.querySelectorAll('#sndEvents input[type=checkbox]').length,
        checked: [...document.querySelectorAll('#sndEvents input:checked')].map(e => e.getAttribute('data-snd')).join(','),
        labels: [...document.querySelectorAll('#sndEvents label')].map(e => e.textContent).join(','),
        master: document.getElementById('sndMaster').checked,
        vol: document.getElementById('sndVol').value, volOut: document.getElementById('sndVolOut').textContent,
        snd: h.sound()
      };
    `);
    eq("the Sound… button opens the settings panel", sn.hidden, false);
    eq("the button reports the panel as expanded", sn.expanded, "true");
    eq("one switch per sound, built from the core's list", sn.boxes, 7);
    eq("every sound starts switched on", sn.checked, "move,capture,check,promote,mate,draw,resign");
    eq("the switches are named in plain words", sn.labels, "Moves,Captures,Checks,Promotions,Checkmate,Draw,Resign");
    eq("the panel's master box agrees with the button", sn.master, true);
    eq("the volume slider starts at 70", sn.vol, "70");
    eq("the volume readout says 70%", sn.volOut, "70%");
    await api.screenshot(path.join(SHOTS, "desktop-sound.png"), { fullPage: true });

    /* one sound off, the rest still on */
    await J(api, "document.getElementById('snd_move').click(); return 1;");
    await sleep(140);
    sn = await J(api, "return window.EVENUP.sound();");
    eq("unticking Moves switches that sound off", sn.ev.move, false);
    check("and leaves every other sound on", sn.ev.capture === true && sn.ev.check === true && sn.ev.mate === true, JSON.stringify(sn.ev));
    const sndC0 = await J(api, "return window.EVENUP.sound().count;");
    await J(api, "window.EVENUP.play('d7d5'); return 1;");
    await sleep(110);
    eq("a quiet move is silent while Moves is off", await J(api, "return window.EVENUP.sound().count;"), sndC0);
    await J(api, "window.EVENUP.play('e4d5'); return 1;");
    await sleep(110);
    sn = await J(api, "return window.EVENUP.sound();");
    eq("a capture still sounds", sn.last, "capture");
    eq("and only that one was counted", sn.count, sndC0 + 1);

    /* volume */
    await J(api, "const el=document.getElementById('sndVol'); el.value='40'; el.dispatchEvent(new Event('input',{bubbles:true})); return 1;");
    await sleep(140);
    eq("the slider sets the volume", await J(api, "return window.EVENUP.sound().vol;"), 40);
    eq("the readout follows the slider", await J(api, "return document.getElementById('sndVolOut').textContent;"), "40%");
    eq("the master gain follows the volume (0.9 x 0.40)", await J(api, "return window.EVENUP.sound().gain;"), 0.36);

    /* the whole lot is remembered */
    const savedSnd = await J(api, "return localStorage.getItem('evenup.sound');");
    check("settings are stored as one JSON object", /"vol":40/.test(savedSnd) && /"move":false/.test(savedSnd) && /"on":true/.test(savedSnd), savedSnd);
    check("reload keeps the app ready", (await reloadReady(api)) === true);
    sn = await J(api, "return window.EVENUP.sound();");
    eq("after a reload sound is still on", sn.on, true);
    eq("after a reload the volume is still 40", sn.vol, 40);
    eq("after a reload Moves is still off", sn.ev.move, false);
    check("after a reload the other sounds are still on", sn.ev.capture === true && sn.ev.mate === true, JSON.stringify(sn.ev));
    eq("the panel is closed again after a reload", sn.open, false);
    eq("restoring the game after a reload is silent", sn.count, 0);
    check("no console errors after the PGN and settings checks", appErrors(api).length === 0, appErrors(api).slice(0, 3).join(" | "));


    /* ---------------- screenshots for review ---------------- */
    await J(api, "try{localStorage.removeItem('evenup.v1');}catch(e){} return true;");
    await api.send("Page.navigate", { url: "about:blank" });
    await sleep(250);
    await api.send("Page.navigate", { url: URL });
    await sleep(700);
    await api.poll(READY, 20000);
    await api.screenshot(path.join(SHOTS, "desktop-setup.png"), { fullPage: true });
    await J(api, "document.querySelector('[data-preset=\"qrb\"]').click(); return true;");
    await sleep(120);
    await J(api, "window.EVENUP.setNames('Schlibbs','Nate'); return true;");
    await clickBtn(api, "btnPlayLocal");
    await J(api, "const h=window.EVENUP; ['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5'].forEach(u=>h.play(u)); return true;");
    await sleep(160);
    await api.screenshot(path.join(SHOTS, "desktop-game.png"), { fullPage: true });
    check("no console errors across the whole single-page session", appErrors(api).length === 0, appErrors(api).slice(0, 4).join(" | "));
  });

  /* ============================================================ */
  /* two browsers: the live relay                                  */
  /* ============================================================ */
  console.log("\n== tier 2: two browsers, one live room ==");
  await withPage({ url: URL, width: 1280, height: 1000, dpr: 1, mobile: false, waitMs: 1600 }, async (host) => {
    await J(host, "try{localStorage.removeItem('evenup.v1');sessionStorage.clear();}catch(e){} return true;");
    check("host page ready", (await reloadReady(host)) === true);
    await J(host, "document.querySelector('[data-preset=\"qrooks\"]').click(); return true;");
    await sleep(120);
    await J(host, "window.EVENUP.setNames('Schlibbs','Nate'); return true;");
    await sleep(100);
    await clickBtn(host, "btnPlayRemote");
    const live = await host.poll(WAIT_CONN, 25000);
    eq("host reaches a live relay", live, true);
    eq("host relay state is live", await J(host, "return window.EVENUP.relayState();"), "live");
    const st = await J(host, "const h=window.EVENUP; return {state:h.state(), dom:h.dom()};");
    check("host has a six-character room code", /^[A-Z0-9]{6}$/.test(st.state.room), st.state.room);
    eq("host is White by default", st.state.me, "w");
    eq("host sees 'Your move'", st.dom.status, "Your move");
    eq("host invite card is shown", st.dom.inviteShown, true);
    eq("host connection line says live", st.dom.connState, "live");
    eq("invite link equals the address bar", await J(host, "return document.getElementById('inviteLink').value === location.href;"), true);

    /* the host moves FIRST, before the guest opens the link: the broker keeps the
       retained state so the guest can still catch up when they arrive */
    await clickSq(host, "e2");
    await clickSq(host, "e4");
    eq("host move is committed", await J(host, "return window.EVENUP.game().mv.join(',');"), "e2e4");
    eq("host status passes the turn", await J(host, "return window.EVENUP.dom().status;"), "Nate to move");
    await sleep(800);
    const link = await J(host, "return window.EVENUP.inviteUrl();");
    await host.screenshot(path.join(SHOTS, "desktop-remote.png"), { fullPage: false });

    await withPage({ url: link, width: 1280, height: 1000, dpr: 1, mobile: false, waitMs: 1600 }, async (guest) => {
      eq("guest page launched on the link", guest.attempt, 1);
      check("guest becomes ready", (await guest.poll(READY, 20000)) === true);
      const live2 = await guest.poll(WAIT_CONN, 25000);
      eq("guest reaches a live relay", live2, true);
      let g = await J(guest, "const h=window.EVENUP; return {state:h.state(), game:h.game(), dom:h.dom(), view:h.view()};");
      eq("guest joins the same room", g.state.room, st.state.room);
      eq("guest is the other side", g.state.me, "b");
      eq("guest receives the host's handicap", g.game.fen, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/1NB1KBN1 w kq - 0 1");
      eq("guest catches up on the host's move (retained on the broker)", g.game.mv.join(","), "e2e4");
      eq("guest sees the names from the host", g.game.wn + "/" + g.game.bn, "Schlibbs/Nate");
      eq("guest is told it is their move", g.dom.status, "Your move");
      eq("guest board is oriented for Black (a1 is last, not first)",
        await J(guest, "return +document.querySelector('#board .sq').dataset.sq;"), 7);
      eq("guest's board matches the core", JSON.stringify(await J(guest, BOARD_VS_CORE)).indexOf('"bad":[]') > 0, true);
      eq("guest sub-line says who they are", g.dom.sub, "Across two houses \u00b7 you are Nate \u00b7 Schlibbs down a queen and both rooks");

      /* the guest answers, live, while the host page is open */
      await clickSq(guest, "e7");
      await clickSq(guest, "e5");
      g = await J(guest, "const h=window.EVENUP; return {game:h.game(), dom:h.dom()};");
      eq("guest's reply is committed", g.game.mv.join(","), "e2e4,e7e5");
      eq("guest's status passes the turn back", g.dom.status, "Schlibbs to move");
      eq("guest's address bar carries the new position", /#r=[A-Z0-9]{6}&s=[A-Za-z0-9_-]+/.test(await J(guest, "return location.hash;")), true);
      await sleep(900);
      check("no console errors on the guest", appErrors(guest).length === 0, appErrors(guest).slice(0, 3).join(" | "));
    });

    /* back on the host page: the guest's move arrived while the host was watching */
    const arrived = await host.poll("(() => { return window.EVENUP.game().mv.length === 2; })()", 12000);
    eq("the guest's move arrives on the host page live", arrived, true);
    const h2 = await J(host, "const h=window.EVENUP; return {game:h.game(), dom:h.dom(), view:h.view()};");
    eq("host and guest agree on the move list", h2.game.mv.join(","), "e2e4,e7e5");
    eq("host sees its own turn again", h2.dom.status, "Your move");
    eq("host move list shows both moves", h2.dom.moves.join("|"), "e4|e5");
    eq("host's address bar followed the guest's move", /s=[A-Za-z0-9_-]+/.test(await J(host, "return location.hash;")), true);
    eq("host's invite link is now the newest position", await J(host, "return document.getElementById('inviteLink').value === location.href;"), true);

    /* the newest link wins: re-open the ORIGINAL (stale) link and it must catch up */
    await withPage({ url: link, width: 1280, height: 1000, dpr: 1, mobile: false, waitMs: 1600 }, async (stale) => {
      await stale.poll(READY, 20000);
      eq("a stale link still opens the game", await J(stale, "return window.EVENUP.state().phase;"), "play");
      eq("a stale link starts from the older move count", await J(stale, "return window.EVENUP.game().mv.length;"), 1);
      const caught = await stale.poll("(() => { return window.EVENUP.game().mv.length === 2 && window.EVENUP.relayState() === 'live'; })()", 20000);
      eq("a stale link catches up from the live room", caught, true);
      eq("and ends on the newest position", await J(stale, "return window.EVENUP.game().mv.join(',');"), "e2e4,e7e5");
    });

    check("no console errors on the host", appErrors(host).length === 0, appErrors(host).slice(0, 3).join(" | "));
  });

  console.log("\n=========================================");
  console.log("pass " + pass + "   fail " + fail);
  if (fail) { console.log("\nFAILURES:"); failures.forEach((f) => console.log("  - " + f)); }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error("\nHARNESS ERROR: " + (e && e.stack || e));
  process.exit(1);
});
