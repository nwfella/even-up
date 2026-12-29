# EVEN UP

**Chess with a head start.** A two-player chess board where one side can start a piece — or four — down, built for playing a beginner remotely.

One `index.html`, zero dependencies, no build step for what ships, no server, no account.

## What it does

- **Set the handicap on the board.** Click any piece to take it off (ghosts mark the gap), click the empty square to put it back. Kings stay. Presets: even armies, no queen, no rooks, no queen or rooks, no queen + rook + bishop, and a random one. Works on either colour — you can also hand *her* extra by taking pieces off your own side.
- **Full rules**, from the perft-verified move generator in [perft](https://github.com/nwfella/perft): castling rights recomputed from what is actually on the board, en passant, under-promotion, checkmate/stalemate, threefold, fifty-move, insufficient material.
- **Three ways to play**: pass & play on one device, a live room across two devices, or a link you send after each move.
- **Hint** — asks the built-in engine (Web Worker) for a move and highlights it. Never plays it for you.
- **Full screen** — one click puts the board over the whole window (real browser full screen where
  allowed, a fill-the-viewport fallback where it is not). The status line, Hint/Flip/Resign and an
  *Exit full screen* button stay on a strip underneath; Esc leaves, and the board keeps working at
  that size on a phone or a desktop.
- A score card (names, material, whose turn it is), SAN move list, resign, rematch with colours swapped.
- Five colour themes, including an amber low-blue one, all measured for contrast.

## Why there is no backend

Two mechanisms, both serverless:

1. **The position lives in the link.** The whole game is a compact base64url blob in the URL hash:
   `#r=<room>&s=<fen|moves|names|host|gen|res>`. Every move rewrites the address bar, so copy
   the link and the other browser rebuilds the exact position — no relay involved. A 120-ply
   game is ~900 characters.
2. **A public MQTT broker relays moves live** while both pages are open. The client is a
   hand-rolled MQTT 3.1.1 over WebSocket (~120 lines, subprotocol `mqtt`), trying three free
   public brokers in turn. State snapshots are published with `retain`, so someone joining a
   room gets the latest position with no round trip.

The relay is never the source of truth: every state carries a progress rank
(`generation × 1e7 + plies × 10 + resigned`), and the higher rank always wins; on an exact tie
the two copies are ordered by their serialised JSON, which is deterministic — so two people
moving at the same moment converge on the same board without talking to each other. A missed
message, a reconnect, or a stale link self-heals on the next exchange.

If the relay is unreachable the app says so and degrades to "send the link after your move" —
the same code path, no extra UI.

## Using it

Open the page, take pieces off, then:

- **Pass & play** — one device, both sides.
- **Play remotely** — creates a room and shows an invite link. Send it; her page joins the same
  room and tells her which colour she is. The board flips for her side.
- Whoever has the link can always open it. The newest state wins, so send the newest link.

## Gates

```bash
node scripts/verify_app.js      # tier 1: 240 assertions, Node only
node scripts/browser_check.js   # tier 2: 311 assertions, real Chrome over CDP
npm run verify:all
```

Tier 1 lifts the shipped core out of `index.html` by marker and proves: published perft counts
against the vendored engine, 128 back-rank handicap positions, the handicap FEN builder, SAN and
result detection, the link codec (round trips, unicode names, hostile input), the merge rule, and
the static packaging.

Tier 2 drives real Chrome: real mouse clicks on the squares, the handicap flow, promotion bar,
resign/rematch, checkmate, **full screen** (a trusted click, the header stepping aside, the board
growing to the short side of the window, a move played at that size, a 390 px pass, exit by button
and by Esc, and the exact restoration of the normal layout), the link fallback with nobody in the
room, **two separate browsers in one live room** (both directions), a stale link catching up,
responsive layout at 1500/1024/768/390/320 px with cell geometry, the five themes' computed
contrast ratios, and zero console errors throughout.

`node scripts/browser_check.js --url=https://nwfella.github.io/even-up/` gates the deployed copy.

## Layout

```
index.html            built artifact (committed, readable: core spliced in by markers)
src/shell.html        markup + CSS with /*__CORE__*/ and /*__APP__*/ placeholders
src/perft_core.js     vendored engine from ~/projects/perft, verbatim (MIT)
src/even_core.js      handicap builder, replay, status, view model, link codec, merge rule
src/app.js            DOM layer + minimal MQTT client + hint worker
build.js              splices src/ into index.html
scripts/              verify_app.js (tier 1), browser_check.js + cdp.js (tier 2)
screenshots/          review shots from the last tier-2 run
```

## Limitations, plainly

- The room code is the only secret; anyone with the link can see and play the game.
- The relay is a free public broker. It is not ours, it is not reliable, and the link fallback
  exists because of that.
- Opening the page from `file://` produces a link that only works on that machine — play
  remotely from the hosted URL.
- No clocks, no analysis, no undo (a chess game between two people, not a study tool).

MIT licence.
