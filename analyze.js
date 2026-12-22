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
     Each border is measured in ~24 separate strips along its length. In every strip the colour is
     averaged across a few rows, and the border's inner edge is the FIRST strong colour change coming
     in from the card's edge (name bars and text boxes further in can be stronger, so we don't take
     the maximum). A straight line is then fitted through the strips, throwing out strips that hit
     something odd, and the border width is read off that line. Sub-pixel accurate. */
  function centering(px) {
    const { W, H, d } = px;
    const NB = 24;
    function side(name) {
      const horiz = name === 'L' || name === 'R';
      const span = horiz ? W : H, across = horiz ? H : W;
      // start ~2.2% in: the card's own edge (bevel shine, slight crop) sits inside the first ~2%, real borders are wider
      const depth = Math.round(span * 0.17), lo = Math.max(6, Math.round(span * 0.022)), hi = depth - 4;
      const a0 = across * 0.12, a1 = across * 0.88, bw = (a1 - a0) / NB;
      const pts = [];
      for (let b = 0; b < NB; b++) {
        const s0 = Math.round(a0 + b * bw), s1 = Math.round(a0 + (b + 1) * bw);
        const prof = new Float32Array(depth * 3); let n = 0;
        for (let a = s0; a < s1; a++) {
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
        for (let k = 2; k < depth - 2; k++) {
          let s = 0; for (let c = 0; c < 3; c++) s += Math.abs(prof[(k + 1) * 3 + c] - prof[(k - 1) * 3 + c]);
          g[k] = s;
        }
        // light smoothing so a single noisy pixel can't win
        const gs = new Float32Array(depth);
        for (let k = 1; k < depth - 1; k++) gs[k] = (g[k - 1] + 2 * g[k] + g[k + 1]) / 4;
        let mx = 0; for (let k = lo; k < hi; k++) if (gs[k] > mx) mx = gs[k];
        if (mx < 12) continue;                                  // nothing clear in this strip
        // every clear edge in this strip is a candidate (sub-pixel via a parabola through the peak)
        const cands = [];
        for (let k = lo; k < hi; k++) {
          if (gs[k] < mx * 0.3 || gs[k] < gs[k - 1] || gs[k] < gs[k + 1]) continue;
          const y0 = gs[k - 1], y1 = gs[k], y2 = gs[k + 1], den = y0 - 2 * y1 + y2;
          cands.push(k + (den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (y0 - y2) / den)) : 0));
          if (cands.length >= 8) break;
        }
        if (cands.length) pts.push({ pos: (s0 + s1) / 2, cands });
      }
      if (pts.length < 5) return { cands: [{ at: lo, votes: 0, px: lo, conf: 0, tilt: 0, n: pts.length, res: 9 }], top: 0 };
      // vote: the border's inner edge is the depth most strips agree on. Name bars, text boxes and
      // art only show up in some strips. If two depths are both widely shared, the outer one is the border.
      const all = pts.flatMap(p => p.cands), tol = Math.max(2, span * 0.0025);
      const votes = all.map(v => pts.reduce((n, p) => n + (p.cands.some(c => Math.abs(c - v) <= tol) ? 1 : 0), 0));
      const top = Math.max(...votes);
      // strips' candidates nearest a depth, as points for a line fit
      const near = v => { const k = []; for (const p of pts) { let best = null; for (const c of p.cands) if (Math.abs(c - v) <= tol * 2 && (best === null || Math.abs(c - v) < Math.abs(best - v))) best = c; if (best !== null) k.push([p.pos, best]); } return k; };
      const fitRes = k => { let sx = 0, sy = 0, sxx = 0, sxy = 0; const m = k.length; for (const [x, y] of k) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
        const b = (m * sxy - sx * sy) / Math.max(1e-6, m * sxx - sx * sx), a = (sy - b * sx) / m; let r = 0; for (const [x, y] of k) r += (y - (a + b * x)) ** 2; return Math.sqrt(r / m); };
      // every depth that enough strips agree on and that lines up straight is a candidate border line
      const fitLine = v => {
        const keep = near(v); if (keep.length < 4) return null;
        let sx = 0, sy = 0, sxx = 0, sxy = 0; const m = keep.length;
        for (const [x, y] of keep) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
        const bSlope = (m * sxy - sx * sy) / Math.max(1e-6, m * sxx - sx * sx), aInt = (sy - bSlope * sx) / m;
        const width = aInt + bSlope * across / 2;
        let res = 0; for (const [x, y] of keep) res += (y - (aInt + bSlope * x)) ** 2; res = Math.sqrt(res / m);
        const conf = Math.max(0, Math.min(1, (keep.length / NB) * 1.2 - res / Math.max(4, width * 0.15)));
        return { px: width, conf, tilt: bSlope, n: keep.length, res };
      };
      const order = all.map((v, i) => [v, votes[i]]).sort((a, b) => a[0] - b[0]);
      const cands = [];
      for (const [v, n] of order) {
        if (n < Math.max(5, top * 0.25)) continue;
        if (cands.some(c => Math.abs(c.at - v) <= tol * 2)) continue;
        const f = fitLine(v); if (!f || f.n < 5 || f.res > 2) continue;
        cands.push({ at: v, votes: n, ...f });
        if (cands.length >= 5) break;
      }
      if (!cands.length) {
        let bi = 0; votes.forEach((n, i) => { if (n > votes[bi] || (n === votes[bi] && all[i] < all[bi])) bi = i; });
        const f = fitLine(all[bi]) || { px: all[bi], conf: 0.1, tilt: 0, n: 0, res: 9 };
        cands.push({ at: all[bi], votes: votes[bi], ...f });
      }
      return { cands, top };
    }
    // Pick one line per side together. Each line scores by how many strips agree on it (outer lines
    // preferred, as before), and the set as a whole must make sense for a card: miscentering moves the
    // print, it doesn't resize it, so left+right and top+bottom should come out about the same.
    const S = { L: side('L'), R: side('R'), T: side('T'), B: side('B') };
    const lineScore = (sd, c, i) => Math.log(Math.max(1, c.votes)) - 0.12 * i - (c.res > 1.6 ? 0.3 : 0);
    let best = null;
    for (let a = 0; a < S.L.cands.length; a++) for (let b = 0; b < S.R.cands.length; b++)
      for (let c = 0; c < S.T.cands.length; c++) for (let e = 0; e < S.B.cands.length; e++) {
        const l = S.L.cands[a], r = S.R.cands[b], t = S.T.cands[c], bt = S.B.cands[e];
        const sLR = l.px + r.px, sTB = t.px + bt.px, mean = (sLR + sTB) / 2;
        const shape = ((sLR - sTB) / (0.1 * mean)) ** 2;
        const skew = Math.max(0, Math.max(l.px, r.px) / sLR - 0.72) * 20 + Math.max(0, Math.max(t.px, bt.px) / sTB - 0.72) * 20;
        const score = lineScore(S.L, l, a) + lineScore(S.R, r, b) + lineScore(S.T, t, c) + lineScore(S.B, bt, e) - 1.2 * shape - skew;
        if (!best || score > best.score) best = { score, l, r, t, bt };
      }
    const L = best.l, R = best.r, T = best.t, B = best.bt;
    const pct = (a, b) => [Math.round(a / (a + b) * 1000) / 10, Math.round(b / (a + b) * 1000) / 10];
    // the printed frame tilted against the card's edge = diamond cut / tilted print
    const tiltDeg = Math.atan(((L.tilt - R.tilt) / 2 + (T.tilt - B.tilt) / 2) / 2) * 180 / Math.PI;
    return {
      L: L.px, R: R.px, T: T.px, B: B.px,
      lr: pct(L.px, R.px), tb: pct(T.px, B.px),
      conf: Math.min(L.conf, R.conf, T.conf, B.conf),
      sides: { L, R, T, B }, tiltDeg,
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


  /* ---------- surface: possible scratches, scuffs and spots ----------
     Only on smooth parts of the card (plain borders, flat colour). Busy foil and artwork are skipped,
     because their pattern looks just like damage to a simple check. Scratches catch the light as thin
     lines that stand out from their surroundings; spots and dents show as small blobs. */
  function surface(px) {
    const { W, H, lum, sat } = px;
    // local mean and texture in a 9x9 window (integral images)
    const I1 = new Float64Array((W + 1) * (H + 1)), I2 = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let a = 0, b = 0; for (let x = 0; x < W; x++) { const v = lum[y * W + x]; a += v; b += v * v; const q = (y + 1) * (W + 1) + x + 1; I1[q] = I1[q - W - 1] + a; I2[q] = I2[q - W - 1] + b; } }
    const I3 = new Float64Array((W + 1) * (H + 1));
    for (let y = 0; y < H; y++) { let a = 0; for (let x = 0; x < W; x++) { a += sat[y * W + x]; const q = (y + 1) * (W + 1) + x + 1; I3[q] = I3[q - W - 1] + a; } }
    const box = (I, x0, y0, x1, y1) => I[y1 * (W + 1) + x1] - I[y0 * (W + 1) + x1] - I[y1 * (W + 1) + x0] + I[y0 * (W + 1) + x0];
    // 1) which areas are smooth enough to check: 20px blocks with low texture
    const B = 12, bw = Math.ceil(W / B), bh = Math.ceil(H / B), smooth = new Uint8Array(bw * bh), bsd = new Float32Array(bw * bh);
    for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
      const x0 = bx * B, y0 = by * B, x1 = Math.min(W, x0 + B), y1 = Math.min(H, y0 + B), n = (x1 - x0) * (y1 - y0);
      const m = box(I1, x0, y0, x1, y1) / n, sd = Math.sqrt(Math.max(0, box(I2, x0, y0, x1, y1) / n - m * m));
      bsd[by * bw + bx] = sd; smooth[by * bw + bx] = sd < 13 ? 1 : 0;
    }
    // a block counts only if its neighbours are smooth too (keeps away from text and art edges)
    const ok = new Uint8Array(bw * bh);
    for (let by = 1; by < bh - 1; by++) for (let bx = 1; bx < bw - 1; bx++) {
      if (!smooth[by * bw + bx]) continue;
      let n = 0; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) n += smooth[(by + j) * bw + bx + k];
      ok[by * bw + bx] = n >= 6 ? 1 : 0;   // most neighbours smooth too, so text and art edges stay out
    }
    // 2) pixels that stand out from their neighbourhood inside checkable areas
    const margin = Math.round(W * 0.015), R = 4, A = new Uint8Array(W * H);
    for (let y = margin; y < H - margin; y++) for (let x = margin; x < W - margin; x++) {
      const bi = ((y / B) | 0) * bw + ((x / B) | 0);
      if (!ok[bi]) continue;
      const x0 = x - R, y0 = y - R, x1 = x + R + 1, y1 = y + R + 1;
      const m = box(I1, x0, y0, x1, y1) / ((2 * R + 1) ** 2), p = y * W + x;
      // dust, specks and light-catching scratches are clearly BRIGHTER than their surroundings,
      // well above that area's normal grain
      const ms = box(I3, x0, y0, x1, y1) / ((2 * R + 1) ** 2);
      const d = lum[p] - m;
      // on coloured surfaces, dust and scratches are also paler than around them;
      // on grey or white surfaces we can only go by brightness, so ask for a bigger jump
      if (ms > 60 ? (d > Math.max(24, bsd[bi] * 4) && sat[p] < ms * 0.85) : d > Math.max(55, bsd[bi] * 6)) A[p] = 1;
    }
    // 3) group into marks and describe them
    const seen = new Uint8Array(W * H), found = [], st = [];
    for (let p0 = 0; p0 < W * H; p0++) {
      if (!A[p0] || seen[p0]) continue;
      let n = 0, x0 = W, y0 = H, x1 = 0, y1 = 0, bright = 0, peak = 0; st.push(p0); seen[p0] = 1;
      while (st.length) {
        const p = st.pop(), x = p % W, y = (p / W) | 0; n++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (lum[p] > 128) bright++; if (lum[p] > peak) peak = lum[p];
        for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) { const q = p + j * W + k; if (q >= 0 && q < W * H && A[q] && !seen[q]) { seen[q] = 1; st.push(q); } }
      }
      if (n < 3 || n > 900) continue;                        // single-pixel noise, or glare / design
      const len = Math.hypot(x1 - x0 + 1, y1 - y0 + 1), thick = n / len;
      const kind = len > 18 && len / Math.max(1, thick) > 6 ? 'scratch' : 'spot';
      found.push({ kind, x: (x0 + x1) / 2, y: (y0 + y1) / 2, r: Math.max(10, len / 2 + 6), len, strength: n * (kind === 'scratch' ? 3 : 1) });
    }
    found.sort((a, b) => b.strength - a.strength);
    const checked = ok.reduce((a, v) => a + v, 0) / (bw * bh);
    return { marks: found.slice(0, 12), ok, B, bw, bh, checked };
  }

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
    return { centering: cen, corners, edges, mask: w.mask, surface: surface(px), quality: quality(px, srcInfo), size: [px.W, px.H] };
  }

  return { run };
})();
