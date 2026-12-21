/* SlabReady - measures a straightened card image: centering, corner and edge whitening, photo quality.
   Everything runs in the browser on the visitor's own photo. */
const Analyze = (() => {

  // Per-pixel brightness and saturation of a canvas
  function pixels(c) {
    const W = c.width, H = c.height;
    const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const lum = new Float32Array(W * H), sat = new Float32Array(W * H);
    for (let p = 0, i = 0; p < W * H; p++, i += 4) {
      const r = d[i], g = d[i + 1], b = d[i + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      lum[p] = 0.299 * r + 0.587 * g + 0.114 * b;
      sat[p] = mx ? (mx - mn) / mx * 255 : 0;
    }
    return { W, H, d, lum, sat };
  }

  const median = a => { if (!a.length) return 0; const s = Float32Array.from(a).sort(); return s[s.length >> 1]; };

  /* ---------- centering ----------
     Average the colour along many lines across the middle of each side, then find where
     the border ends (the strongest, most consistent colour change between ~1% and 15% in). */
  function centering(px) {
    const { W, H, d } = px;
    function side(name) {
      const horiz = name === 'L' || name === 'R';
      const span = horiz ? W : H, depth = Math.round(span * 0.16);
      const across = horiz ? H : W, a0 = Math.round(across * 0.28), a1 = Math.round(across * 0.72);
      const prof = new Float32Array(depth * 3);
      let n = 0;
      for (let a = a0; a < a1; a += 2) {
        n++;
        for (let k = 0; k < depth; k++) {
          let x, y;
          if (name === 'L') { x = k; y = a; } else if (name === 'R') { x = W - 1 - k; y = a; }
          else if (name === 'T') { x = a; y = k; } else { x = a; y = H - 1 - k; }
          const i = (y * W + x) * 4;
          prof[k * 3] += d[i]; prof[k * 3 + 1] += d[i + 1]; prof[k * 3 + 2] += d[i + 2];
        }
      }
      for (let k = 0; k < prof.length; k++) prof[k] /= n;
      const g = new Float32Array(depth);
      for (let k = 3; k < depth - 3; k++) {
        let s = 0; for (let c = 0; c < 3; c++) s += Math.abs(prof[(k + 2) * 3 + c] - prof[(k - 2) * 3 + c]);
        g[k] = s;
      }
      const lo = Math.max(4, Math.round(span * 0.012)), hi = depth - 4;
      let mxg = 0; for (let k = lo; k < hi; k++) if (g[k] > mxg) mxg = g[k];
      // the border's inner edge is the FIRST strong edge coming in from the card's edge
      // (name bars, text boxes and artwork further in can be stronger, so don't just take the maximum)
      let best = -1;
      for (let k = lo; k < hi; k++) if (g[k] >= mxg * 0.45 && g[k] >= g[k - 1] && g[k] >= g[k + 1]) { best = k; break; }
      if (best < 0) { best = lo; for (let k = lo; k < hi; k++) if (g[k] > g[best]) best = k; }
      // settle on the peak of that edge
      while (best + 1 < hi && g[best + 1] > g[best]) best++;
      const bv = g[best];
      // confidence: how much the winning edge stands out from everything else in the search range
      const rest = []; for (let k = lo; k < hi; k++) if (Math.abs(k - best) > 6) rest.push(g[k]);
      rest.sort((a, b) => b - a);
      const second = rest[0] || 1, typical = median(rest) || 1;
      const conf = Math.min(1, Math.max(0, (bv / second - 1) * 1.5)) * 0.5 + Math.min(1, bv / typical / 6) * 0.5;
      return { px: best, conf };
    }
    const L = side('L'), R = side('R'), T = side('T'), B = side('B');
    const pct = (a, b) => [Math.round(a / (a + b) * 1000) / 10, Math.round(b / (a + b) * 1000) / 10];
    return {
      L: L.px, R: R.px, T: T.px, B: B.px,
      lr: pct(L.px, R.px), tb: pct(T.px, B.px),
      conf: Math.min(L.conf, R.conf, T.conf, B.conf),
    };
  }

  /* ---------- corners and edges ----------
     Compare a thin band right at the card's edge with the border colour just inside it.
     Whitening = pixels in the edge band that are much brighter and paler than the border.
     Foil/glitter borders sparkle everywhere, so the normal sparkle rate is subtracted. */
  function wear(px) {
    const { W, H, lum, sat } = px;
    const rr = W * 0.06;                                  // a bit larger than the real corner radius, so we stay on the card
    const e0 = Math.max(3, W * 0.004), e1 = W * 0.011;    // edge band
    const r0 = W * 0.014, r1 = W * 0.026;                 // reference band (border colour)
    const cb = W * 0.12;                                  // size of a corner zone
    const dEdge = (x, y) => {
      const inX = x < rr || x > W - 1 - rr, inY = y < rr || y > H - 1 - rr;
      if (inX && inY) { const cx = x < rr ? rr : W - 1 - rr, cy = y < rr ? rr : H - 1 - rr; return rr - Math.hypot(x - cx, y - cy); }
      return Math.min(x, y, W - 1 - x, H - 1 - y);
    };
    const zoneOf = (x, y) => {
      const l = x < cb, r = x > W - 1 - cb, t = y < cb, b = y > H - 1 - cb;
      if (t && l) return 'tl'; if (t && r) return 'tr'; if (b && l) return 'bl'; if (b && r) return 'br';
      const m = Math.min(x, y, W - 1 - x, H - 1 - y);
      return m === y ? 'top' : m === H - 1 - y ? 'bottom' : m === x ? 'left' : 'right';
    };
    const Z = {};
    for (const z of ['tl', 'tr', 'bl', 'br', 'top', 'bottom', 'left', 'right']) Z[z] = { ref: [], refS: [], edge: [] };
    const band = Math.ceil(r1) + 2;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      if (x > band && y > band && x < W - 1 - band && y < H - 1 - band) { x = W - 2 - band; continue; }
      const dd = dEdge(x, y); if (dd < 0) continue;
      const p = y * W + x, z = Z[zoneOf(x, y)];
      if (dd >= e0 && dd <= e1) z.edge.push(p);
      else if (dd >= r0 && dd <= r1) { z.ref.push(p); }
    }
    const mask = new Uint8Array(W * H);
    const out = {};
    for (const [name, z] of Object.entries(Z)) {
      const refL = median(z.ref.map(p => lum[p])), refS = median(z.ref.map(p => sat[p]));
      let sd = 0; for (const p of z.ref) sd += (lum[p] - refL) ** 2; sd = Math.sqrt(sd / Math.max(1, z.ref.length));
      const isWhite = p => (lum[p] > refL + 40 && sat[p] < Math.max(28, refS * 0.6)) || (lum[p] > Math.max(215, refL + 30) && sat[p] < 45);
      const light = refL > 170 || (refL > 150 && refS < 40);   // white, silver and bright foil borders hide whitening
      const hits = [];
      let we = 0; for (const p of z.edge) if (isWhite(p)) { we++; hits.push(p); }
      let wr = 0; for (const p of z.ref) if (isWhite(p)) wr++;
      const fe = we / Math.max(1, z.edge.length), fr = wr / Math.max(1, z.ref.length);
      const excess = Math.max(0, fe - fr * 1.3);
      const foil = sd > 28;
      // only mark spots we actually measure; on foil, only when it's enough to cost points
      if (!light && (foil ? excess >= 0.015 : excess >= 0.004)) for (const p of hits) mask[p] = 1;
      out[name] = { excess, light, foil, refL, refS };
    }
    return { zones: out, mask };
  }

  const scoreFor = (e, corner, foil) => {
    const m = foil ? 3 : 1;   // foil sparkles near the edge anyway, so only count clearly extra whitening
    const t = (corner ? [0.004, 0.015, 0.04, 0.08, 0.14, 0.22, 0.35] : [0.005, 0.018, 0.045, 0.09, 0.15, 0.24, 0.37]).map(v => v * m);
    const s = [10, 9.5, 9, 8.5, 8, 7, 6];
    for (let i = 0; i < t.length; i++) if (e < t[i]) return s[i];
    return 5;
  };

  /* ---------- photo quality ---------- */
  function quality(px, srcInfo) {
    const { W, H, lum } = px;
    let blown = 0, n = 0, lap = 0;
    for (let y = 2; y < H - 2; y += 2) for (let x = 2; x < W - 2; x += 2) {
      const p = y * W + x; n++;
      if (lum[p] > 250) blown++;
      const l = 4 * lum[p] - lum[p - 1] - lum[p + 1] - lum[p - W] - lum[p + W]; lap += l * l;
    }
    const issues = [];
    if (blown / n > 0.03) issues.push('Glare is washing out part of the card. Tilt the light so it doesn\'t reflect straight into the camera.');
    if (lap / n < 60) issues.push('The photo looks a little soft. Hold the phone steady and tap to focus on the card.');
    if (srcInfo && srcInfo.cardPx < 500) issues.push('The card is small in the photo. Move closer so it fills most of the frame.');
    return issues;
  }

  function run(canvas, srcInfo) {
    const px = pixels(canvas);
    const cen = centering(px);
    const w = wear(px);
    const z = w.zones;
    const corners = {}, edges = {};
    for (const k of ['tl', 'tr', 'bl', 'br']) corners[k] = { score: z[k].light ? null : scoreFor(z[k].excess, true, z[k].foil), ...z[k] };
    for (const k of ['top', 'right', 'bottom', 'left']) edges[k] = { score: z[k].light ? null : scoreFor(z[k].excess, false, z[k].foil), ...z[k] };
    return { centering: cen, corners, edges, mask: w.mask, quality: quality(px, srcInfo), size: [px.W, px.H] };
  }

  return { run };
})();
