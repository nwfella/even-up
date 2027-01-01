# EVEN UP

**Chess with a head start.** A two-player chess board where one side can start a piece — or four — down, built for playing a beginner remotely.

One `index.html`, zero dependencies, no build step for what ships, no server, no account.

## What it does

- **Set the handicap on the board.** Click any piece to take it off (ghosts mark the gap), click the empty square to put it back. Kings stay. Presets: even armies, no queen, no rooks, no queen or rooks, no queen + rook + bishop, and a random one. Works on either colour — you can also hand *her* extra by taking pieces off your own side.
- **Full rules**, from the perft-verified move generator in [perft](https://github.com/nwfella/perft): castling rights recomputed from what is actually on the board, en passant, under-promotion, checkmate/stalemate, threefold, fifty-move, insufficient material.
- **Vector pieces, not font glyphs.** The board draws inline SVG silhouettes filled from the theme's piece tokens. Unicode chess glyphs come from whatever font the OS falls back to — on a Chromebook the pawn came from a different face than the rest and drew huge, and the solid-glyph trick that separates white from black washed out into one grey. Every platform now draws the same board.
- **Three ways to play**: pass & play on one device, a live room across two devices, or a link you send after each move.
- **Hint** — asks the built-in engine (Web Worker) for a move and highlights it. Never plays it for you.
- **Sound, with a switch — and settings.** Move, capture, check, promotion, resignation, draw — and
  a four-tone rising figure with a held root for checkmate. Every effect is synthesised in the page
  with WebAudio (no audio files, nothing downloaded): a tone for the piece plus a band-passed noise
  knock for it landing. **Sound on / Sound off** mutes everything in one click; **Sound…** opens a
  small panel with a switch per sound (Moves, Captures, Checks, Promotions, Checkmate, Draw, Resign)
  and a volume slider — ticking a sound plays it once so you hear what you chose. All of it is
  remembered per browser as one JSON object. A move arriving from the other device sounds too,
  because the sound is decided from the same view model as the board; restoring a game or opening a
  link is silent, and the audio context is unlocked on the first pointer press so a browser's
  autoplay policy never swallows the first move.
- **Export PGN.** One click downloads the game as a `.pgn` file — seven-tag roster, both names, the
  result and termination, `SetUp "1"` + `FEN` for any handicap start (so it replays correctly in
  lichess, chess.com, Stockfish or anything else), SAN movetext numbered from the position's own
  move counter and wrapped at 80 columns. Built in the page from the same view model; the file is
  named `even-up-<players>-<date>.pgn`. The button waits until there is a move to export.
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
2. **Public MQTT brokers relay moves live** while both pages are open. The client is a
   hand-rolled MQTT 3.1.1 over WebSocket (~150 lines, subprotocol `mqtt`). A room is mirrored on
   **all three** free public brokers at once — every one is subscribed and every message goes to
   each that is up, so the two ends need only one broker in common. (Picking a single broker and
   failing over to the next on error splits them: both look "live" on different brokers and never
   hear each other.) State snapshots are published with `retain` on each, so someone joining a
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
node scripts/verify_app.js      # tier 1: 346 assertions, Node only
node scripts/browser_check.js   # tier 2: 385 assertions, real Chrome over CDP
npm run verify:all
```

Tier 1 lifts the shipped core out of `index.html` by marker and proves: published perft counts
against the vendored engine, 128 back-rank handicap positions, the handicap FEN builder, SAN and
result detection, the link codec (round trips, unicode names, hostile input), the merge rule, and
the static packaging.

Tier 1 also refuses to ship a chess font glyph (the page must contain no U+2654–U+265F and all
six silhouettes must be present as inline SVG), and checks every sound plan: bounded voices, the
checkmate figure's four rising tones landing on a held root, a capture lower and heavier than a
quiet move, and which sound each kind of position change calls for (checkmate outranking the move
that made it, the same position again silent). It builds PGNs and checks them: tags, escaping of
quotes and backslashes in names, `SetUp`/`FEN` for handicap starts and none for a standard one,
the `1...` ellipsis form when Black moves first, results for mate both ways, resignation, stalemate,
threefold and the fifty-move rule, 80-column wrapping that loses no move, and that a date which is
not a date degrades to `????.??.??`.

Tier 2 drives real Chrome: real mouse clicks on the squares, the handicap flow, promotion bar,
resign/rematch, checkmate, the pieces (32 inline SVG, six kinds, one box size, no text that a font
could resize), **sound** (the switch, a real move ticking, a capture sounding lower, check, the
checkmate figure firing on a real fool's mate, silence when switched off, the setting surviving a
reload), **sound settings** (seven switches built from the core's list, unticking Moves silences a
quiet move while a capture still sounds, the volume slider moving the master gain, everything
surviving a reload), **PGN** (the exported text, the blob and the `<a download>` the button really
clicks, and `SetUp`/`FEN` on a handicap game), **full screen** (a trusted click, the header stepping aside, the board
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
src/even_core.js      handicap builder, replay, status, view model, link codec, merge rule, sound plans
src/app.js            DOM layer + piece silhouettes + MQTT client (one link per broker) + hint worker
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
