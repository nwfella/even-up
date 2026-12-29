function PerftCoreFactory() {
  "use strict";

  const WHITE = 0, BLACK = 1;
  const PAWN = 1, KNIGHT = 2, BISHOP = 3, ROOK = 4, QUEEN = 5, KING = 6;
  const F_QUIET = 0, F_DOUBLE = 1, F_KCASTLE = 2, F_QCASTLE = 3, F_CAPTURE = 4, F_EP = 5;
  const MATE = 30000, INF = 1000000, MAXPLY = 120;
  const START_FEN = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

  const KN_OFF = [31, 33, 14, 18, -31, -33, -14, -18];
  const BI_OFF = [15, 17, -15, -17];
  const RO_OFF = [16, -16, 1, -1];
  const QU_OFF = [15, 17, -15, -17, 16, -16, 1, -1];

  const PIECE_FROM = { p: 9, n: 10, b: 11, r: 12, q: 13, k: 14, P: 1, N: 2, B: 3, R: 4, Q: 5, K: 6 };
  const PIECE_TO_CHAR = { 1: "P", 2: "N", 3: "B", 4: "R", 5: "Q", 6: "K", 9: "p", 10: "n", 11: "b", 12: "r", 13: "q", 14: "k" };

  /* ---------------- Zobrist (deterministic PRNG: no Math.random in the core) ---------------- */
  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return (t ^ (t >>> 14)) >>> 0;
    };
  }
  const rng = mulberry32(0x51ED270B);
  const ZP1 = new Uint32Array(16 * 128), ZP2 = new Uint32Array(16 * 128);
  for (let i = 0; i < ZP1.length; i++) { ZP1[i] = rng(); ZP2[i] = rng(); }
  const ZC1 = new Uint32Array(16), ZC2 = new Uint32Array(16);
  for (let i = 0; i < 16; i++) { ZC1[i] = rng(); ZC2[i] = rng(); }
  const ZE1 = new Uint32Array(8), ZE2 = new Uint32Array(8);
  for (let i = 0; i < 8; i++) { ZE1[i] = rng(); ZE2[i] = rng(); }
  const ZS1 = rng(), ZS2 = rng();

  /* ---------------- move encoding ---------------- */
  function mkMove(from, to, promo, flag) { return (from | (to << 7) | (promo << 14) | (flag << 17)) >>> 0; }
  const mFrom = (m) => m & 127;
  const mTo = (m) => (m >> 7) & 127;
  const mPromo = (m) => (m >> 14) & 7;
  const mFlag = (m) => (m >> 17) & 7;
  function sqName(sq) { return "abcdefgh"[sq & 7] + (1 + (sq >> 4)); }
  function nameSq(s) { return ((s.charCodeAt(1) - 49) << 4) | (s.charCodeAt(0) - 97); }

  /* ---------------- evaluation tables (simplified-eval set, rank 8 first) ---------------- */
  const PST_PAWN = [
    0, 0, 0, 0, 0, 0, 0, 0,
    50, 50, 50, 50, 50, 50, 50, 50,
    10, 10, 20, 30, 30, 20, 10, 10,
    5, 5, 10, 25, 25, 10, 5, 5,
    0, 0, 0, 20, 20, 0, 0, 0,
    5, -5, -10, 0, 0, -10, -5, 5,
    5, 10, 10, -20, -20, 10, 10, 5,
    0, 0, 0, 0, 0, 0, 0, 0];
  const PST_KNIGHT = [
    -50, -40, -30, -30, -30, -30, -40, -50,
    -40, -20, 0, 0, 0, 0, -20, -40,
    -30, 0, 10, 15, 15, 10, 0, -30,
    -30, 5, 15, 20, 20, 15, 5, -30,
    -30, 0, 15, 20, 20, 15, 0, -30,
    -30, 5, 10, 15, 15, 10, 5, -30,
    -40, -20, 0, 5, 5, 0, -20, -40,
    -50, -40, -30, -30, -30, -30, -40, -50];
  const PST_BISHOP = [
    -20, -10, -10, -10, -10, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 10, 10, 5, 0, -10,
    -10, 5, 5, 10, 10, 5, 5, -10,
    -10, 0, 10, 10, 10, 10, 0, -10,
    -10, 10, 10, 10, 10, 10, 10, -10,
    -10, 5, 0, 0, 0, 0, 5, -10,
    -20, -10, -10, -10, -10, -10, -10, -20];
  const PST_ROOK = [
    0, 0, 0, 0, 0, 0, 0, 0,
    5, 10, 10, 10, 10, 10, 10, 5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    -5, 0, 0, 0, 0, 0, 0, -5,
    0, 0, 0, 5, 5, 0, 0, 0];
  const PST_QUEEN = [
    -20, -10, -10, -5, -5, -10, -10, -20,
    -10, 0, 0, 0, 0, 0, 0, -10,
    -10, 0, 5, 5, 5, 5, 0, -10,
    -5, 0, 5, 5, 5, 5, 0, -5,
    0, 0, 5, 5, 5, 5, 0, -5,
    -10, 5, 5, 5, 5, 5, 0, -10,
    -10, 0, 5, 0, 0, 0, 0, -10,
    -20, -10, -10, -5, -5, -10, -10, -20];
  const PST_KING_MG = [
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -30, -40, -40, -50, -50, -40, -40, -30,
    -20, -30, -30, -40, -40, -30, -30, -20,
    -10, -20, -20, -20, -20, -20, -20, -10,
    20, 20, 0, 0, 0, 0, 20, 20,
    20, 30, 10, 0, 0, 10, 30, 20];
  const PST_KING_EG = [
    -50, -40, -30, -20, -20, -30, -40, -50,
    -30, -20, -10, 0, 0, -10, -20, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 30, 40, 40, 30, -10, -30,
    -30, -10, 20, 30, 30, 20, -10, -30,
    -30, -30, 0, 0, 0, 0, -30, -30,
    -50, -30, -30, -30, -30, -30, -30, -50];
  const VALUE = [0, 100, 320, 330, 500, 900, 0];
  const PST = [null, PST_PAWN, PST_KNIGHT, PST_BISHOP, PST_ROOK, PST_QUEEN, null];

  /* ---------------- transposition table (shared across searches) ---------------- */
  const TT_BITS = 19, TT_SIZE = 1 << TT_BITS, TT_MASK = TT_SIZE - 1;
  const TT_K1 = new Int32Array(TT_SIZE), TT_K2 = new Int32Array(TT_SIZE);
  const TT_MV = new Int32Array(TT_SIZE), TT_SC = new Int16Array(TT_SIZE);
  const TT_DP = new Int8Array(TT_SIZE), TT_FL = new Int8Array(TT_SIZE);
  const TT_EXACT = 1, TT_ALPHA = 2, TT_BETA = 3;
  function clearTT() { TT_FL.fill(0); TT_K1.fill(0); TT_K2.fill(0); }

  /* ---------------- Position ---------------- */
  class Position {
    constructor(fen) {
      this.b = new Int8Array(128);
      this.kingSq = new Int32Array(2);
      this.uCap = new Int8Array(512);
      this.uCapSq = new Int16Array(512);
      this.uCastling = new Int8Array(512);
      this.uEp = new Int16Array(512);
      this.uHalf = new Int16Array(512);
      this.hist1 = new Uint32Array(4096);
      this.hist2 = new Uint32Array(4096);
      this.histLen = 0;
      this.ply = 0;
      this._b = [];
      this.setFen(fen || START_FEN);
    }

    /* independent, from-scratch hash — used at load and by the gate to verify the incremental hash */
    computeHash() {
      let h1 = 0, h2 = 0;
      for (let sq = 0; sq < 128; sq++) {
        if (sq & 0x88) continue;
        const p = this.b[sq];
        if (p) { const k = p * 128 + sq; h1 ^= ZP1[k]; h2 ^= ZP2[k]; }
      }
      if (this.side === BLACK) { h1 ^= ZS1; h2 ^= ZS2; }
      h1 ^= ZC1[this.castling]; h2 ^= ZC2[this.castling];
      if (this.ep >= 0) { const f = this.ep & 7; h1 ^= ZE1[f]; h2 ^= ZE2[f]; }
      return [h1 >>> 0, h2 >>> 0];
    }

    setFen(fen) {
      if (typeof fen !== "string") throw new Error("FEN must be a string");
      const parts = fen.trim().split(/\s+/);
      if (parts.length < 4) throw new Error("FEN needs at least 4 fields");
      this.b.fill(0);
      let rank = 7, file = 0;
      for (let i = 0; i < parts[0].length; i++) {
        const ch = parts[0][i];
        if (ch === "/") { rank--; file = 0; }
        else if (ch >= "1" && ch <= "8") file += +ch;
        else {
          const p = PIECE_FROM[ch];
          if (!p) throw new Error("bad FEN piece '" + ch + "'");
          if (rank < 0 || file > 7) throw new Error("FEN board does not fit 8x8");
          const sq = (rank << 4) | file;
          if (this.b[sq]) throw new Error("FEN board square used twice");
          this.b[sq] = p;
          if ((p & 7) === KING) this.kingSq[p >> 3] = sq;
          file++;
        }
      }
      if (rank !== 0) throw new Error("FEN board has too few ranks");
      if (this.b[this.kingSq[WHITE]] !== KING) throw new Error("FEN has no white king");
      if (this.b[this.kingSq[BLACK]] !== 14) throw new Error("FEN has no black king");
      this.side = parts[1] === "b" ? BLACK : parts[1] === "w" ? WHITE : (() => { throw new Error("bad FEN side"); })();
      let cr = 0;
      const cstr = parts[2];
      if (cstr !== "-") {
        if (cstr.indexOf("K") >= 0) cr |= 1;
        if (cstr.indexOf("Q") >= 0) cr |= 2;
        if (cstr.indexOf("k") >= 0) cr |= 4;
        if (cstr.indexOf("q") >= 0) cr |= 8;
      }
      this.castling = cr;
      if (parts[3] === "-") this.ep = -1;
      else {
        if (!/^[a-h][1-8]$/.test(parts[3])) throw new Error("bad FEN en-passant square");
        this.ep = nameSq(parts[3]);
      }
      this.half = parts[4] !== undefined ? +parts[4] : 0;
      this.fullmove = parts[5] !== undefined ? +parts[5] : 1;
      if (!(this.half >= 0) || !(this.fullmove >= 1)) throw new Error("bad FEN clocks");
      this.ply = 0;
      this.histLen = 0;
      const h = this.computeHash();
      this.h1 = h[0]; this.h2 = h[1];
      this.pushKey();
      return this;
    }

    fen() {
      let s = "";
      for (let rank = 7; rank >= 0; rank--) {
        let empty = 0;
        for (let file = 0; file < 8; file++) {
          const p = this.b[(rank << 4) | file];
          if (!p) empty++;
          else { if (empty) { s += empty; empty = 0; } s += PIECE_TO_CHAR[p]; }
        }
        if (empty) s += empty;
        if (rank) s += "/";
      }
      let cast = "";
      if (this.castling & 1) cast += "K";
      if (this.castling & 2) cast += "Q";
      if (this.castling & 4) cast += "k";
      if (this.castling & 8) cast += "q";
      return s + " " + (this.side === WHITE ? "w" : "b") + " " + (cast || "-") + " " +
        (this.ep >= 0 ? sqName(this.ep) : "-") + " " + this.half + " " + this.fullmove;
    }

    pushKey() {
      this.hist1[this.histLen] = this.h1;
      this.hist2[this.histLen] = this.h2;
      this.histLen++;
    }

    /* append position hashes that occurred BEFORE the current position (game history) */
    setPrior(keys) {
      if (!keys || !keys.length) return this;
      const cur1 = this.h1, cur2 = this.h2;
      const n = this.histLen - 1; // entries before the current position
      const extra = Math.min(keys.length, 4095 - n);
      for (let i = n - 1; i >= 0; i--) { this.hist1[i + extra] = this.hist1[i]; this.hist2[i + extra] = this.hist2[i]; }
      for (let i = 0; i < extra; i++) { this.hist1[i] = keys[i][0]; this.hist2[i] = keys[i][1]; }
      this.hist1[n + extra] = cur1; this.hist2[n + extra] = cur2;
      this.histLen = n + extra + 1;
      return this;
    }

    repCount() {
      let c = 0;
      const h1 = this.h1, h2 = this.h2, n = this.histLen;
      for (let i = 0; i < n; i++) if (this.hist1[i] === h1 && this.hist2[i] === h2) c++;
      return c;
    }

    isThreefold() { return this.repCount() >= 3; }

    buf(ply) { let a = this._b[ply]; if (!a) { a = new Int32Array(256); this._b[ply] = a; } return a; }

    attacked(sq, by) {
      const b = this.b;
      const pd = by === WHITE ? -16 : 16;
      let t = sq + pd - 1;
      if (!(t & 0x88) && b[t] === (PAWN | (by << 3))) return true;
      t = sq + pd + 1;
      if (!(t & 0x88) && b[t] === (PAWN | (by << 3))) return true;
      const kn = KNIGHT | (by << 3);
      for (let i = 0; i < 8; i++) { t = sq + KN_OFF[i]; if (!(t & 0x88) && b[t] === kn) return true; }
      const kg = KING | (by << 3);
      for (let i = 0; i < 8; i++) { t = sq + QU_OFF[i]; if (!(t & 0x88) && b[t] === kg) return true; }
      const bq = QUEEN | (by << 3), bq2 = BISHOP | (by << 3), rq = ROOK | (by << 3);
      for (let i = 0; i < 4; i++) {
        const d = BI_OFF[i]; t = sq + d;
        while (!(t & 0x88)) { const p = b[t]; if (p) { if (p === bq || p === bq2) return true; break; } t += d; }
      }
      for (let i = 0; i < 4; i++) {
        const d = RO_OFF[i]; t = sq + d;
        while (!(t & 0x88)) { const p = b[t]; if (p) { if (p === bq || p === rq) return true; break; } t += d; }
      }
      return false;
    }

    inCheck(color) {
      if (color === undefined) color = this.side;
      return this.attacked(this.kingSq[color], color ^ 1);
    }

    insufficientMaterial() {
      let minors = 0, knights = 0, light = 0, dark = 0;
      for (let sq = 0; sq < 128; sq++) {
        if (sq & 0x88) continue;
        const p = this.b[sq]; if (!p) continue;
        const t = p & 7;
        if (t === KING) continue;
        if (t === PAWN || t === ROOK || t === QUEEN) return false;
        minors++;
        if (t === KNIGHT) knights++;
        else { if ((((sq >> 4) + (sq & 7)) & 1) === 0) dark++; else light++; }
      }
      if (minors <= 1) return true;                 // K vs K, K+N vs K, K+B vs K
      if (knights === 0 && (light === 0 || dark === 0)) return true; // all bishops on one square colour
      return false;
    }

    /* ---------------- make / unmake ---------------- */
    make(m) {
      const b = this.b;
      const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, flag = (m >> 17) & 7;
      const piece = b[from], color = piece >> 3, type = piece & 7, them = color ^ 1;
      const ply = this.ply;
      let capSq = -1, capPiece = 0;
      if (flag === F_EP) { capSq = to + (color === WHITE ? -16 : 16); capPiece = b[capSq]; }
      else if (flag === F_CAPTURE) { capSq = to; capPiece = b[to]; }
      this.uCap[ply] = capPiece; this.uCapSq[ply] = capSq;
      this.uCastling[ply] = this.castling; this.uEp[ply] = this.ep; this.uHalf[ply] = this.half;

      let h1 = this.h1, h2 = this.h2;
      if (this.ep >= 0) { const f = this.ep & 7; h1 ^= ZE1[f]; h2 ^= ZE2[f]; }
      h1 ^= ZC1[this.castling]; h2 ^= ZC2[this.castling];
      h1 ^= ZS1; h2 ^= ZS2;

      let k = piece * 128 + from; h1 ^= ZP1[k]; h2 ^= ZP2[k];
      k = piece * 128 + to; h1 ^= ZP1[k]; h2 ^= ZP2[k];
      b[from] = 0;
      if (capPiece) {
        k = capPiece * 128 + capSq; h1 ^= ZP1[k]; h2 ^= ZP2[k];
        b[capSq] = 0;
      }
      b[to] = piece;
      if (promo) {
        const np = promo | (color << 3);
        k = piece * 128 + to; h1 ^= ZP1[k]; h2 ^= ZP2[k];
        k = np * 128 + to; h1 ^= ZP1[k]; h2 ^= ZP2[k];
        b[to] = np;
      }
      if (flag === F_KCASTLE) {
        const rf = from + 3, rt = from + 1, rp = ROOK | (color << 3);
        b[rf] = 0; b[rt] = rp;
        k = rp * 128 + rf; h1 ^= ZP1[k]; h2 ^= ZP2[k];
        k = rp * 128 + rt; h1 ^= ZP1[k]; h2 ^= ZP2[k];
      } else if (flag === F_QCASTLE) {
        const rf = from - 4, rt = from - 1, rp = ROOK | (color << 3);
        b[rf] = 0; b[rt] = rp;
        k = rp * 128 + rf; h1 ^= ZP1[k]; h2 ^= ZP2[k];
        k = rp * 128 + rt; h1 ^= ZP1[k]; h2 ^= ZP2[k];
      }
      if (type === KING) this.kingSq[color] = to;

      let cr = this.castling;
      if (type === KING) cr &= color === WHITE ? ~3 : ~12;
      if (from === 0 || to === 0) cr &= ~2;
      if (from === 7 || to === 7) cr &= ~1;
      if (from === 112 || to === 112) cr &= ~8;
      if (from === 119 || to === 119) cr &= ~4;
      this.castling = cr;
      h1 ^= ZC1[cr]; h2 ^= ZC2[cr];

      if (flag === F_DOUBLE) {
        this.ep = from + (color === WHITE ? 16 : -16);
        const f = this.ep & 7; h1 ^= ZE1[f]; h2 ^= ZE2[f];
      } else this.ep = -1;

      this.half = (type === PAWN || capPiece) ? 0 : this.half + 1;
      if (color === BLACK) this.fullmove++;
      this.side = them;
      this.h1 = h1 >>> 0; this.h2 = h2 >>> 0;
      this.ply = ply + 1;
      this.pushKey();
    }

    unmake(m) {
      const b = this.b;
      const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, flag = (m >> 17) & 7;
      const ply = this.ply - 1;
      const movedNow = b[to];
      const color = movedNow >> 3;
      const piece = promo ? (PAWN | (color << 3)) : movedNow;
      const type = piece & 7;
      const capPiece = this.uCap[ply], capSq = this.uCapSq[ply];

      b[from] = piece; b[to] = 0;
      if (capPiece) b[capSq] = capPiece;
      if (flag === F_KCASTLE) {
        const rp = ROOK | (color << 3);
        b[from + 1] = 0; b[from + 3] = rp;
      } else if (flag === F_QCASTLE) {
        const rp = ROOK | (color << 3);
        b[from - 1] = 0; b[from - 4] = rp;
      }
      if (type === KING) this.kingSq[color] = from;
      this.castling = this.uCastling[ply];
      this.ep = this.uEp[ply];
      this.half = this.uHalf[ply];
      if (color === BLACK) this.fullmove--;
      this.side = color;
      this.ply = ply;
      this.histLen--;
      this.h1 = this.hist1[this.histLen - 1];
      this.h2 = this.hist2[this.histLen - 1];
    }

    /* ---------------- move generation ---------------- */
    gen(out, capsOnly) {
      const b = this.b, us = this.side, them = us ^ 1, ep = this.ep;
      const them8 = them << 3;
      let n = 0;
      for (let rank = 0; rank < 8; rank++) {
        for (let file = 0; file < 8; file++) {
          const sq = (rank << 4) | file, p = b[sq];
          if (!p || (p >> 3) !== us) continue;
          const type = p & 7;
          if (type === PAWN) {
            const fwd = us === WHITE ? 16 : -16;
            const promoRank = us === WHITE ? 6 : 1;
            const startRank = us === WHITE ? 1 : 6;
            const one = sq + fwd;
            if (b[one] === 0) {
              if (rank === promoRank) {
                out[n++] = mkMove(sq, one, QUEEN, F_QUIET);
                out[n++] = mkMove(sq, one, ROOK, F_QUIET);
                out[n++] = mkMove(sq, one, BISHOP, F_QUIET);
                out[n++] = mkMove(sq, one, KNIGHT, F_QUIET);
              } else {
                if (!capsOnly) out[n++] = mkMove(sq, one, 0, F_QUIET);
                if (rank === startRank && b[sq + 2 * fwd] === 0) out[n++] = mkMove(sq, sq + 2 * fwd, 0, F_DOUBLE);
              }
            }
            const d1 = fwd - 1, d2 = fwd + 1;
            for (let di = 0; di < 2; di++) {
              const t = sq + (di ? d2 : d1);
              if (t & 0x88) continue;
              const tp = b[t];
              if (tp) {
                if ((tp >> 3) === them) {
                  if (rank === promoRank) {
                    out[n++] = mkMove(sq, t, QUEEN, F_CAPTURE);
                    out[n++] = mkMove(sq, t, ROOK, F_CAPTURE);
                    out[n++] = mkMove(sq, t, BISHOP, F_CAPTURE);
                    out[n++] = mkMove(sq, t, KNIGHT, F_CAPTURE);
                  } else out[n++] = mkMove(sq, t, 0, F_CAPTURE);
                }
              } else if (t === ep && ep >= 0) out[n++] = mkMove(sq, t, 0, F_EP);
            }
          } else if (type === KNIGHT) {
            for (let i = 0; i < 8; i++) {
              const t = sq + KN_OFF[i];
              if (t & 0x88) continue;
              const tp = b[t];
              if (!tp) { if (!capsOnly) out[n++] = mkMove(sq, t, 0, F_QUIET); }
              else if ((tp >> 3) === them) out[n++] = mkMove(sq, t, 0, F_CAPTURE);
            }
          } else if (type === KING) {
            for (let i = 0; i < 8; i++) {
              const t = sq + QU_OFF[i];
              if (t & 0x88) continue;
              const tp = b[t];
              if (!tp) { if (!capsOnly) out[n++] = mkMove(sq, t, 0, F_QUIET); }
              else if ((tp >> 3) === them) out[n++] = mkMove(sq, t, 0, F_CAPTURE);
            }
            if (!capsOnly) {
              if (us === WHITE) {
                if ((this.castling & 1) && b[5] === 0 && b[6] === 0 && b[7] === ROOK && b[4] === KING &&
                    !this.attacked(4, BLACK) && !this.attacked(5, BLACK)) out[n++] = mkMove(4, 6, 0, F_KCASTLE);
                if ((this.castling & 2) && b[1] === 0 && b[2] === 0 && b[3] === 0 && b[0] === ROOK && b[4] === KING &&
                    !this.attacked(4, BLACK) && !this.attacked(3, BLACK) && !this.attacked(2, BLACK)) out[n++] = mkMove(4, 2, 0, F_QCASTLE);
              } else {
                if ((this.castling & 4) && b[117] === 0 && b[118] === 0 && b[119] === 12 && b[116] === 14 &&
                    !this.attacked(116, WHITE) && !this.attacked(117, WHITE)) out[n++] = mkMove(116, 118, 0, F_KCASTLE);
                if ((this.castling & 8) && b[113] === 0 && b[114] === 0 && b[115] === 0 && b[112] === 12 && b[116] === 14 &&
                    !this.attacked(116, WHITE) && !this.attacked(115, WHITE) && !this.attacked(114, WHITE)) out[n++] = mkMove(116, 114, 0, F_QCASTLE);
              }
            }
          } else {
            const offs = type === BISHOP ? BI_OFF : type === ROOK ? RO_OFF : QU_OFF;
            const cnt = (type === BISHOP || type === ROOK) ? 4 : 8;
            for (let i = 0; i < cnt; i++) {
              const d = offs[i];
              let t = sq + d;
              while (!(t & 0x88)) {
                const tp = b[t];
                if (!tp) { if (!capsOnly) out[n++] = mkMove(sq, t, 0, F_QUIET); }
                else { if ((tp >> 3) === them) out[n++] = mkMove(sq, t, 0, F_CAPTURE); break; }
                t += d;
              }
            }
          }
        }
      }
      return n;
    }

    legalMoves() {
      const out = this.buf(this.ply);
      const n = this.gen(out, false);
      const us = this.side;
      const res = [];
      for (let i = 0; i < n; i++) {
        const m = out[i];
        this.make(m);
        if (!this.attacked(this.kingSq[us], us ^ 1)) res.push(m);
        this.unmake(m);
      }
      return res;
    }

    perft(depth) {
      if (depth <= 0) return 1;
      const out = this.buf(this.ply);
      const n = this.gen(out, false);
      const us = this.side;
      let total = 0;
      for (let i = 0; i < n; i++) {
        const m = out[i];
        this.make(m);
        if (!this.attacked(this.kingSq[us], us ^ 1)) total += depth === 1 ? 1 : this.perft(depth - 1);
        this.unmake(m);
      }
      return total;
    }

    /* ---------------- notation ---------------- */
    moveToUci(m) {
      const promo = (m >> 14) & 7;
      return sqName(m & 127) + sqName((m >> 7) & 127) + (promo ? "nbrq"[promo - 2] : "");
    }

    uciToMove(uci) {
      if (!/^[a-h][1-8][a-h][1-8][nbrq]?$/.test(uci)) return 0;
      const from = nameSq(uci.slice(0, 2)), to = nameSq(uci.slice(2, 4));
      const promoChar = uci.length === 5 ? uci[4] : "";
      const moves = this.legalMoves();
      for (let i = 0; i < moves.length; i++) {
        const m = moves[i];
        if ((m & 127) !== from || ((m >> 7) & 127) !== to) continue;
        const promo = (m >> 14) & 7;
        if (promoChar) { if (promo && "nbrq"[promo - 2] === promoChar) return m; }
        else if (!promo) return m;
      }
      return 0;
    }

    san(m) {
      const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, flag = (m >> 17) & 7;
      const p = this.b[from];
      if (!p) return "?";
      const type = p & 7, color = p >> 3;
      let s;
      if (flag === F_KCASTLE) s = "O-O";
      else if (flag === F_QCASTLE) s = "O-O-O";
      else if (type === PAWN) {
        s = "";
        if (flag === F_CAPTURE || flag === F_EP) s += "abcdefgh"[from & 7] + "x";
        s += sqName(to);
        if (promo) s += "=" + "NBRQ"[promo - 2];
      } else {
        s = "PNBRQK"[type - 1];
        let ambig = 0, sameFile = false, sameRank = false;
        const lm = this.legalMoves();
        for (let i = 0; i < lm.length; i++) {
          const x = lm[i];
          if (x === m) continue;
          const xf = x & 127, xt = (x >> 7) & 127;
          if (xt !== to || xf === from) continue;
          const xp = this.b[xf];
          if ((xp & 7) !== type || (xp >> 3) !== color) continue;
          ambig++;
          if ((xf & 7) === (from & 7)) sameFile = true;
          if ((xf >> 4) === (from >> 4)) sameRank = true;
        }
        if (ambig) {
          if (!sameFile) s += "abcdefgh"[from & 7];
          else if (!sameRank) s += (1 + (from >> 4));
          else s += sqName(from);
        }
        if (flag === F_CAPTURE) s += "x";
        s += sqName(to);
      }
      this.make(m);
      const chk = this.inCheck();
      if (chk) s += this.legalMoves().length ? "+" : "#";
      this.unmake(m);
      return s;
    }

    /* ---------------- evaluation ---------------- */
    evalWhite() {
      const b = this.b;
      let score = 0, npm = 0, wK = -1, bK = -1, wB = 0, bB = 0;
      const wpf = [0, 0, 0, 0, 0, 0, 0, 0], bpf = [0, 0, 0, 0, 0, 0, 0, 0];
      for (let rank = 0; rank < 8; rank++) {
        for (let file = 0; file < 8; file++) {
          const sq = (rank << 4) | file, p = b[sq];
          if (!p) continue;
          const type = p & 7, col = p >> 3;
          const idx = col === WHITE ? (((7 - rank) << 3) | file) : ((rank << 3) | file);
          let v;
          if (type === PAWN) { v = 100 + PST_PAWN[idx]; if (col === WHITE) wpf[file]++; else bpf[file]++; }
          else if (type === KNIGHT) { v = 320 + PST_KNIGHT[idx]; npm += 320; }
          else if (type === BISHOP) { v = 330 + PST_BISHOP[idx]; npm += 330; if (col === WHITE) wB++; else bB++; }
          else if (type === ROOK) { v = 500 + PST_ROOK[idx]; npm += 500; }
          else if (type === QUEEN) { v = 900 + PST_QUEEN[idx]; npm += 900; }
          else { if (col === WHITE) wK = sq; else bK = sq; continue; }
          if (col === WHITE) score += v; else score -= v;
        }
      }
      const KGT = npm < 2400 ? PST_KING_EG : PST_KING_MG;
      score += KGT[(((7 - (wK >> 4)) << 3) | (wK & 7))];
      score -= KGT[(((bK >> 4) << 3) | (bK & 7))];
      if (wB >= 2) score += 30;
      if (bB >= 2) score -= 30;
      for (let f = 0; f < 8; f++) {
        if (wpf[f] > 1) score -= 12 * (wpf[f] - 1);
        if (bpf[f] > 1) score += 12 * (bpf[f] - 1);
      }
      return score;
    }

    evaluate() { const s = this.evalWhite(); if (s === 0) return 0; return this.side === WHITE ? s : -s; }

    /* ---------------- search ---------------- */
    makeCtx(timeMs) {
      return {
        nodes: 0, timeUp: false,
        deadline: timeMs > 0 ? Date.now() + timeMs : Infinity,
        pvLen: new Int32Array(MAXPLY),
        pv: new Int32Array(MAXPLY * MAXPLY),
        killer: new Int32Array(MAXPLY * 2),
        hist: new Int32Array(16 * 128),
        mb: new Int32Array(MAXPLY * 256),
        sc: new Int32Array(MAXPLY * 256)
      };
    }

    quiesce(alpha, beta, ply, ctx) {
      if (((ctx.nodes++) & 2047) === 0 && Date.now() > ctx.deadline) ctx.timeUp = true;
      if (ctx.timeUp) return 0;
      if (ply >= MAXPLY - 2) return this.evaluate();
      const inChk = this.inCheck();
      let best;
      if (!inChk) {
        const stand = this.evaluate();
        if (stand >= beta) return stand;
        if (stand > alpha) alpha = stand;
        best = stand;
      } else best = -INF;
      const pb = this.buf(ply);
      const n = this.gen(pb, !inChk);
      const base = ply * 256, mb = ctx.mb, sc = ctx.sc;
      const us = this.side;
      let k = 0;
      for (let i = 0; i < n; i++) {
        const m = pb[i];
        const to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = (m >> 17) & 7;
        const aType = this.b[m & 127] & 7;
        const vType = fl === F_EP ? PAWN : fl === F_CAPTURE ? (this.b[to] & 7) : 0;
        this.make(m);
        if (!this.attacked(this.kingSq[us], us ^ 1)) {
          let s = vType ? 1000000 + VALUE[vType] * 10 - VALUE[aType] : 0;
          if (promo) s += 900000 + VALUE[promo] * 10;
          mb[base + k] = m; sc[base + k] = s; k++;
        }
        this.unmake(m);
      }
      if (inChk && k === 0) return -MATE + ply;
      for (let i = 1; i < k; i++) {
        const mv = mb[base + i], sv = sc[base + i];
        let j = i - 1;
        while (j >= 0 && sc[base + j] < sv) { mb[base + j + 1] = mb[base + j]; sc[base + j + 1] = sc[base + j]; j--; }
        mb[base + j + 1] = mv; sc[base + j + 1] = sv;
      }
      for (let i = 0; i < k; i++) {
        const m = mb[base + i];
        this.make(m);
        const s = -this.quiesce(-beta, -alpha, ply + 1, ctx);
        this.unmake(m);
        if (ctx.timeUp) return 0;
        if (s > best) {
          best = s;
          if (s > alpha) { alpha = s; if (alpha >= beta) break; }
        }
      }
      return best;
    }

    negamax(depth, alpha, beta, ply, ctx) {
      if (((ctx.nodes++) & 2047) === 0 && Date.now() > ctx.deadline) ctx.timeUp = true;
      if (ctx.timeUp) return 0;
      if (ply >= MAXPLY - 2) return this.evaluate();
      if (ply > 0) {
        if (this.half >= 100) return 0;
        if (this.repCount() >= 2) return 0;
        if (this.insufficientMaterial()) return 0;
      }
      if (depth <= 0) return this.quiesce(alpha, beta, ply, ctx);

      ctx.pvLen[ply] = 0;
      const ttI = this.h1 & TT_MASK;
      let ttMove = 0;
      if (TT_FL[ttI] !== 0 && TT_K1[ttI] === (this.h1 | 0) && TT_K2[ttI] === (this.h2 | 0)) {
        ttMove = TT_MV[ttI];
        if (ply > 0 && TT_DP[ttI] >= depth) {
          let s = TT_SC[ttI];
          if (s > MATE - 1000) s -= ply; else if (s < -MATE + 1000) s += ply;
          const f = TT_FL[ttI];
          if (f === TT_EXACT) return s;
          if (f === TT_BETA && s >= beta) return s;
          if (f === TT_ALPHA && s <= alpha) return s;
        }
      }

      const inChk = this.inCheck();
      const pb = this.buf(ply);
      const n = this.gen(pb, false);
      const us = this.side;
      const base = ply * 256, mb = ctx.mb, sc = ctx.sc;
      let k = 0;
      for (let i = 0; i < n; i++) {
        const m = pb[i];
        const from = m & 127, to = (m >> 7) & 127, promo = (m >> 14) & 7, fl = (m >> 17) & 7;
        const aType = this.b[from] & 7;
        const capType = fl === F_EP ? PAWN : fl === F_CAPTURE ? (this.b[to] & 7) : 0;
        this.make(m);
        if (!this.attacked(this.kingSq[us], us ^ 1)) {
          let s;
          if (m === ttMove) s = 20000000;
          else if (capType) s = 1000000 + VALUE[capType] * 10 - VALUE[aType] + (promo ? 500 : 0);
          else if (promo) s = 900000 + VALUE[promo] * 10;
          else if (ctx.killer[ply * 2] === m) s = 800000;
          else if (ctx.killer[ply * 2 + 1] === m) s = 790000;
          else s = ctx.hist[(this.b[from] & 15) * 128 + to];
          mb[base + k] = m; sc[base + k] = s; k++;
        }
        this.unmake(m);
      }

      if (k === 0) {
        const sc0 = inChk ? -MATE + ply : 0;
        TT_K1[ttI] = this.h1 | 0; TT_K2[ttI] = this.h2 | 0; TT_MV[ttI] = 0;
        TT_SC[ttI] = inChk ? -MATE : 0;
        TT_DP[ttI] = depth; TT_FL[ttI] = TT_EXACT;
        return sc0;
      }

      for (let i = 1; i < k; i++) {
        const mv = mb[base + i], sv = sc[base + i];
        let j = i - 1;
        while (j >= 0 && sc[base + j] < sv) { mb[base + j + 1] = mb[base + j]; sc[base + j + 1] = sc[base + j]; j--; }
        mb[base + j + 1] = mv; sc[base + j + 1] = sv;
      }

      let best = -INF, bestMove = 0, flag = TT_ALPHA;
      for (let i = 0; i < k; i++) {
        const m = mb[base + i];
        const moverType = this.b[m & 127] & 15;
        this.make(m);
        let s;
        if (i === 0) s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, ctx);
        else {
          s = -this.negamax(depth - 1, -alpha - 1, -alpha, ply + 1, ctx);
          if (s > alpha && s < beta) s = -this.negamax(depth - 1, -beta, -alpha, ply + 1, ctx);
        }
        this.unmake(m);
        if (ctx.timeUp) return 0;
        if (s > best) {
          best = s; bestMove = m;
          if (s > alpha) {
            alpha = s; flag = TT_EXACT;
            const cl = ctx.pvLen[ply + 1];
            ctx.pv[ply * MAXPLY] = m;
            for (let j = 0; j < cl && j < MAXPLY - 1; j++) ctx.pv[ply * MAXPLY + 1 + j] = ctx.pv[(ply + 1) * MAXPLY + j];
            ctx.pvLen[ply] = cl + 1;
            if (alpha >= beta) {
              flag = TT_BETA;
              if (!this.isCaptureMove(m)) {
                if (ctx.killer[ply * 2] !== m) { ctx.killer[ply * 2 + 1] = ctx.killer[ply * 2]; ctx.killer[ply * 2] = m; }
                const hI = moverType * 128 + ((m >> 7) & 127);
                ctx.hist[hI] += depth * depth;
                if (ctx.hist[hI] > 500000) { for (let z = 0; z < ctx.hist.length; z++) ctx.hist[z] >>= 1; }
              }
              break;
            }
          }
        }
      }
      TT_K1[ttI] = this.h1 | 0; TT_K2[ttI] = this.h2 | 0; TT_MV[ttI] = bestMove;
      let stored = best;
      if (stored > MATE - 1000) stored += ply; else if (stored < -MATE + 1000) stored -= ply;
      TT_SC[ttI] = stored; TT_DP[ttI] = depth; TT_FL[ttI] = flag;
      return best;
    }

    isCaptureMove(m) {
      const fl = (m >> 17) & 7;
      return fl === F_CAPTURE || fl === F_EP;
    }

    /* walk the transposition table from the root to rebuild a full principal variation */
    pvFromTT(firstMove, maxLen) {
      const out = [];
      if (!firstMove) return out;
      const made = [];
      const seen = { };
      let m = firstMove;
      const lim = maxLen || 24;
      for (let i = 0; i < lim; i++) {
        out.push(m);
        this.make(m);
        made.push(m);
        const k = this.h1 + ":" + this.h2;
        if (seen[k]) break;
        seen[k] = 1;
        const ttI = this.h1 & TT_MASK;
        let next = 0;
        if (TT_FL[ttI] !== 0 && TT_K1[ttI] === (this.h1 | 0) && TT_K2[ttI] === (this.h2 | 0)) {
          const tm = TT_MV[ttI];
          if (tm) {
            const lm = this.legalMoves();
            for (let z = 0; z < lm.length; z++) if (lm[z] === tm) { next = tm; break; }
          }
        }
        if (!next) break;
        m = next;
      }
      for (let i = made.length - 1; i >= 0; i--) this.unmake(made[i]);
      return out;
    }

    mateInOf(score) {
      if (score > MATE - 1000) return Math.ceil((MATE - score) / 2);
      if (score < -MATE + 1000) return -Math.ceil((MATE + score) / 2);
      return 0;
    }

    /* searchBest: iterative deepening; onInfo called after each completed depth */
    searchBest(opts) {
      opts = opts || {};
      const maxDepth = Math.min(opts.maxDepth || 4, MAXPLY - 4);
      const timeMs = opts.timeMs || 0;
      const onInfo = opts.onInfo || null;
      const ctx = this.makeCtx(timeMs);
      const t0 = Date.now();
      const roots = this.legalMoves();
      const rootCount = roots.length;
      if (rootCount === 0) {
        const mated = this.inCheck();
        return { bestMove: 0, bestUci: null, bestSan: null, score: mated ? -MATE : 0, mateIn: 0,
          depth: 0, nodes: 0, nps: 0, timeMs: 0, pv: [], legal: 0, rootScores: [], mated, stalemate: !mated };
      }
      let ordered = roots.slice();
      let bestMove = ordered[0], bestScore = 0, completed = 0, finalPv = [], finalRootScores = [];
      let totalNodes = 0;
      for (let d = 1; d <= maxDepth; d++) {
        ctx.nodes = 0; ctx.timeUp = false;
        ctx.killer.fill(0);
        ctx.pvLen.fill(0);
        let alpha = -INF;
        let localBest = 0, localScore = -INF, rootScores = [], aborted = false;
        for (let i = 0; i < ordered.length; i++) {
          const m = ordered[i];
          this.make(m);
          let s;
          if (i === 0) s = -this.negamax(d - 1, -INF, -alpha, 1, ctx);
          else {
            s = -this.negamax(d - 1, -alpha - 1, -alpha, 1, ctx);
            if (s > alpha) s = -this.negamax(d - 1, -INF, -alpha, 1, ctx);
          }
          this.unmake(m);
          if (ctx.timeUp) { aborted = true; break; }
          rootScores.push({ move: m, score: s });
          if (s > localScore) { localScore = s; localBest = m; if (s > alpha) alpha = s; }
        }
        totalNodes += ctx.nodes;
        if (aborted) break;
        completed = d; bestMove = localBest; bestScore = localScore;
        finalRootScores = rootScores;
        finalPv = this.pvFromTT(bestMove, 20);
        const idx = ordered.indexOf(bestMove);
        if (idx > 0) { ordered.splice(idx, 1); ordered.unshift(bestMove); }
        const elapsed = Math.max(1, Date.now() - t0);
        const info = {
          depth: d, score: bestScore, mateIn: this.mateInOf(bestScore), nodes: totalNodes,
          timeMs: elapsed, nps: Math.round(totalNodes / elapsed * 1000),
          pv: finalPv.map((x) => this.moveToUci(x))
        };
        if (onInfo) onInfo(info);
        if (Math.abs(bestScore) > MATE - 1000) break;
        if (timeMs > 0 && Date.now() - t0 > timeMs) break;
      }
      const elapsed = Math.max(1, Date.now() - t0);
      return {
        bestMove, bestUci: this.moveToUci(bestMove), bestSan: this.san(bestMove), score: bestScore,
        mateIn: this.mateInOf(bestScore), depth: completed, nodes: totalNodes,
        nps: Math.round(totalNodes / elapsed * 1000), timeMs: elapsed,
        pv: finalPv.map((x) => this.moveToUci(x)), legal: rootCount, rootScores: finalRootScores,
        mated: false, stalemate: false
      };
    }
  }

  /* ---------------- convenience wrappers ---------------- */
  function parseFen(fen) { return new Position(fen); }
  function startpos() { return new Position(START_FEN); }
  function perftFen(fen, depth) { return new Position(fen).perft(depth); }
  function searchDepth(fen, depth, priorKeys) {
    const pos = new Position(fen);
    if (priorKeys) pos.setPrior(priorKeys);
    return pos.searchBest({ maxDepth: depth, timeMs: 0 });
  }
  function moveToSan(fen, uci) { const p = new Position(fen); const m = p.uciToMove(uci); return m ? p.san(m) : null; }
  function uciToSan(fen, uci) { return moveToSan(fen, uci); }
  function keyOf(fen) { const p = new Position(fen); return [p.h1, p.h2]; }
  function pvSan(fen, pv) {
    const p = new Position(fen);
    const out = [];
    for (let i = 0; i < pv.length; i++) {
      const m = p.uciToMove(pv[i]);
      if (!m) break;
      out.push(p.san(m));
      p.make(m);
    }
    return out;
  }
  function perftSuiteRun(id, depth, onDepth) {
    const e = PERFT_SUITE.find((x) => x.id === id);
    if (!e) throw new Error("unknown perft preset " + id);
    const pos = new Position(e.fen);
    const rows = [];
    for (let d = 1; d <= Math.min(depth, e.expected.length); d++) {
      const t0 = Date.now();
      const got = pos.perft(d);
      const row = { depth: d, got, expected: e.expected[d - 1], ok: got === e.expected[d - 1], ms: Date.now() - t0 };
      rows.push(row);
      if (onDepth) onDepth(row);
    }
    return rows;
  }

  const PERFT_SUITE = [
    { id: "start", name: "Initial position", fen: START_FEN, expected: [20, 400, 8902, 197281, 4865609], maxDepth: 5 },
    { id: "kiwipete", name: "Kiwipete", fen: "r3k2r/p1ppqpb1/bn2pnp1/3PN3/1p2P3/2N2Q1p/PPPBBPPP/R3K2R w KQkq - 0 1", expected: [48, 2039, 97862, 4085603], maxDepth: 4 },
    { id: "pos3", name: "Endgame (position 3)", fen: "8/2p5/3p4/KP5r/1R3p1k/8/4P1P1/8 w - - 0 1", expected: [14, 191, 2812, 43238, 674624], maxDepth: 5 },
    { id: "pos4", name: "Promotions (position 4)", fen: "r3k2r/Pppp1ppp/1b3nbN/nP6/BBP1P3/q4N2/Pp1P2PP/R2Q1RK1 w kq - 0 1", expected: [6, 264, 9467, 422333, 15833292], maxDepth: 4 },
    { id: "pos5", name: "Position 5", fen: "rnbq1k1r/pp1Pbppp/2p5/8/2B5/8/PPP1NnPP/RNBQK2R w KQ - 1 8", expected: [44, 1486, 62379, 2103487], maxDepth: 4 },
    { id: "pos6", name: "Position 6", fen: "r4rk1/1pp1qppp/p1np1n2/2b1p1B1/2B1P1b1/P1NP1N2/1PP1QPPP/R4RK1 w - - 0 10", expected: [46, 2079, 89890, 3894594], maxDepth: 4 }
  ];

  return {
    WHITE, BLACK, PAWN, KNIGHT, BISHOP, ROOK, QUEEN, KING,
    F_QUIET, F_DOUBLE, F_KCASTLE, F_QCASTLE, F_CAPTURE, F_EP,
    MATE, INF, MAXPLY, START_FEN, PERFT_SUITE,
    Position, parseFen, startpos, perftFen, searchDepth, moveToSan, uciToSan, keyOf, pvSan,
    perftSuiteRun, clearTT, sqName, nameSq, mkMove, mFrom, mTo, mPromo, mFlag
  };
}
/* Vendored verbatim from ~/projects/perft (MIT, nwfella) — the perft-verified
   move generator (0x88 mailbox, make/unmake legality filter, SAN, FEN, alpha-beta
   search). The only edit is the binding name on the next line, so the two
   factories cannot collide in one scope. scripts/verify_app.js re-runs published
   perft counts against this copy, so a silent edit here fails the gate. */
const ChessCore = PerftCoreFactory();
