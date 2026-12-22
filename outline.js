/* SlabReady - outline check.
   Traces the card's exact outline against the background (in a straightened photo that keeps a
   margin of background around the card) and compares it with a perfect card shape:
   straight sides and evenly rounded corners. Chips, dings, notches, rough cuts and worn or bent
   corners all show up as places where the outline dips inside the perfect shape.
   Unlike the whitening check, this works on any border colour, including silver, white and foil,
   as long as the background contrasts with the card's edge. */
const Outline = (() => {

  // canvas: card straightened with a margin m on every side (CardFind.warp with m > 0)
  function run(canvas, m) {
    const W = canvas.width, H = canvas.height;
    const d = canvas.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, W, H).data;
    const k = 1 / (1 + 2 * m);                      // card size as a share of the image
    const cx0 = W * m * k, cy0 = H * m * k, cw = W * k, ch = H * k;   // where the card should be
    const px = (x, y) => { x = Math.max(0, Math.min(W - 1, x | 0)); y = Math.max(0, Math.min(H - 1, y | 0)); const i = (y * W + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    // sub-pixel sample (bilinear)
    const samp = (x, y) => {
      x = Math.max(0, Math.min(W - 1.001, x)); y = Math.max(0, Math.min(H - 1.001, y));
      const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, o = [0, 0, 0];
      for (let c = 0; c < 3; c++) {
        const i = (iy * W + ix) * 4 + c, j = i + W * 4;
        o[c] = (d[i] * (1 - fx) + d[i + 4] * fx) * (1 - fy) + (d[j] * (1 - fx) + d[j + 4] * fx) * fy;
      }
      return o;
    };

    const lum = c => 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2];
    const cd = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
    // Sharpest colour step along a line: compares the average colour of a few samples before and
    // after each point. No fixed background colour needed, so uneven lighting and textured
    // backgrounds are fine. Returns every clear step so callers can pick the right one.
    const steps = (x, y, ux, uy, s0, s1) => {
      const h = 0.5, n = Math.round((s1 - s0) / h) + 1, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { const c = samp(x + ux * (s0 + i * h), y + uy * (s0 + i * h)); col[i * 3] = c[0]; col[i * 3 + 1] = c[1]; col[i * 3 + 2] = c[2]; }
      const w = 4, g = new Float32Array(n);   // 4 samples = 2px each side
      for (let i = w; i < n - w; i++) {
        let sum = 0;
        for (let c = 0; c < 3; c++) { let a = 0, b = 0; for (let j = 1; j <= w; j++) { a += col[(i - j) * 3 + c]; b += col[(i + j) * 3 + c]; } sum += Math.abs(a - b) / w; }
        g[i] = sum;
      }
      const out = [];
      for (let i = w + 1; i < n - w - 1; i++) if (g[i] >= g[i - 1] && g[i] > g[i + 1] && g[i] > 8) {
        const den = g[i - 1] - 2 * g[i] + g[i + 1], off = den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (g[i - 1] - g[i + 1]) / den)) : 0;
        out.push({ s: s0 + (i + off) * h, mag: g[i] });
      }
      return out;
    };

    // ---------- sides ----------
    const sides = {};
    const bandMax = cw / 63 * 0.6;                                         // side edge / shadow strip: up to ~0.6 mm
    const reach = cw * 0.014;                                              // detection is accurate to a few px; look ±~0.9 mm
    const defs = {
      top: { len: cw, at: t => [cx0 + t, cy0], n: [0, 1] },
      bottom: { len: cw, at: t => [cx0 + t, cy0 + ch], n: [0, -1] },
      left: { len: ch, at: t => [cx0, cy0 + t], n: [1, 0] },
      right: { len: ch, at: t => [cx0 + cw, cy0 + t], n: [-1, 0] },
    };
    const contrastAll = [];
    for (const [name, S] of Object.entries(defs)) {
      const N = Math.round(S.len), prof = new Float32Array(N).fill(NaN), faceProf = new Float32Array(N).fill(NaN), mags = [];
      const skip = Math.round(Math.min(cw, ch) * 0.075);                   // keep out of the rounded corners
      const bgAt = new Array(N), cardAt = new Array(N);
      for (let t = 0; t < N; t++) {
        const [x, y] = S.at(t);
        bgAt[t] = samp(x - S.n[0] * (reach + 4), y - S.n[1] * (reach + 4));       // just outside: local background
        cardAt[t] = samp(x + S.n[0] * (reach + 4), y + S.n[1] * (reach + 4));     // just inside: the border
      }
      for (let t = skip; t < N - skip; t++) {
        const [x, y] = S.at(t), st = steps(x, y, S.n[0], S.n[1], -reach, reach);
        if (!st.length) continue;
        // the card's edge: background on the outside, card on the inside (shadows and paint specks don't qualify)
        const bg = bgAt[t], tol = Math.max(18, cd(cardAt[t], bg) * 0.45);
        let best = null;
        for (const q of st) {
          const o = samp(x + S.n[0] * (q.s - 2.5), y + S.n[1] * (q.s - 2.5)), i = samp(x + S.n[0] * (q.s + 2.5), y + S.n[1] * (q.s + 2.5));
          if (cd(o, bg) < tol && cd(i, bg) >= tol && (!best || q.mag > best.mag)) best = q;
        }
        if (!best) { best = st[0]; for (const q of st) if (q.mag > best.mag) best = q; }
        prof[t] = best.s; mags.push(best.mag);                             // + = edge sits inside the straight line
        // the printed face can start a little further in: a thin strip darker than both sides is the card's
        // side edge (seen at a slight angle) or its shadow, not part of the face that graders measure
        let face = best.s;
        for (const q of st) {
          if (q.s <= face + 0.8 || q.s > best.s + bandMax) continue;
          const o = lum(samp(x + S.n[0] * (best.s - 2.5), y + S.n[1] * (best.s - 2.5)));
          const mid = lum(samp(x + S.n[0] * (best.s + q.s) / 2, y + S.n[1] * (best.s + q.s) / 2));
          const i = lum(samp(x + S.n[0] * (q.s + 2.5), y + S.n[1] * (q.s + 2.5)));
          if (mid < Math.min(o, i) - 10) { face = q.s; break; }
        }
        faceProf[t] = face;
      }
      mags.sort((a, b) => a - b);
      const contrast = mags.length ? mags[mags.length >> 1] : 0;
      contrastAll.push(contrast);
      // smooth single-sample noise (median of 5) so one bad reading can't look like a chip
      const sm = new Float32Array(N).fill(NaN);
      for (let t = 2; t < N - 2; t++) { const v = [prof[t - 2], prof[t - 1], prof[t], prof[t + 1], prof[t + 2]].filter(isFinite).sort((a, b) => a - b); if (v.length >= 3) sm[t] = v[v.length >> 1]; }
      const smF = new Float32Array(N).fill(NaN);
      for (let t = 2; t < N - 2; t++) { const v = [faceProf[t - 2], faceProf[t - 1], faceProf[t], faceProf[t + 1], faceProf[t + 2]].filter(isFinite).sort((a, b) => a - b); if (v.length >= 3) smF[t] = v[v.length >> 1]; }
      sides[name] = { prof: sm, faceProf: smF, contrast, ok: contrast >= 25, len: N, skip, bgAt, cardAt };
    }

    // straight-line fit per side; damage = where the outline dips inside that line
    const pxmm = cw / 63;                                                  // pixels per mm (standard card width)
    const report = { sides: {}, corners: {}, pxmm, lowContrast: contrastAll.some(c => c < 25), geom: { cw, ch, m } };
    for (const [name, S] of Object.entries(sides)) {
      if (!S.ok) { report.sides[name] = { ok: false }; continue; }
      const pts = []; for (let t = 0; t < S.len; t++) if (isFinite(S.prof[t])) pts.push([t, S.prof[t]]);
      if (pts.length < S.len * 0.3) { report.sides[name] = { ok: false }; continue; }
      // robust fit (trim the worst points twice)
      let keep = pts;
      let a = 0, b = 0;
      for (let it = 0; it < 3; it++) {
        let sx = 0, sy = 0, sxx = 0, sxy = 0; const n = keep.length;
        for (const [x, y] of keep) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
        b = (n * sxy - sx * sy) / Math.max(1e-6, n * sxx - sx * sx); a = (sy - b * sx) / n;
        const r = keep.map(([x, y]) => Math.abs(y - (a + b * x))).sort((p, q) => p - q);
        const lim = Math.max(0.8, r[Math.floor(r.length * 0.8)] * 2.5);
        keep = keep.filter(([x, y]) => Math.abs(y - (a + b * x)) <= lim);
      }
      const resid = new Float32Array(S.len).fill(NaN);
      for (const [x, y] of pts) resid[x] = y - (a + b * x);
      // roughness: typical wobble of the cut
      const absr = pts.map(([x]) => Math.abs(resid[x])).sort((p, q) => p - q);
      const rough = absr[Math.floor(absr.length * 0.5)];
      // dents: runs where the outline is clearly inside the line
      const thr = Math.max(1.6, rough * 3 + 0.8), dents = [];
      let run = null;
      for (let t = 0; t <= S.len; t++) {
        const v = t < S.len ? resid[t] : NaN;
        if (isFinite(v) && v > thr) { if (!run) run = { a: t, b: t, depth: v }; else { run.b = t; run.depth = Math.max(run.depth, v); } }
        else if (run) { if (run.b - run.a + 1 >= Math.max(3, pxmm * 0.25)) dents.push(run); run = null; }
      }
      const worst = dents.reduce((mx, r) => Math.max(mx, r.depth), 0);
      const okSide = rough / pxmm < 0.1;      // more than ~0.1 mm typical wobble is the photo (foil sparkle, glare), not the cut
      // straight line through the face edge (robust: keep the middle 60% of residuals, refit)
      let face = null;
      {
        let fp = []; for (let t = 0; t < S.len; t++) if (isFinite(S.faceProf[t])) fp.push([t, S.faceProf[t]]);
        if (fp.length >= S.len * 0.3) {
          let fa = 0, fb = 0;
          for (let it = 0; it < 4; it++) {
            let sx = 0, sy = 0, sxx = 0, sxy = 0; const n = fp.length;
            for (const [x, y] of fp) { sx += x; sy += y; sxx += x * x; sxy += x * y; }
            fb = (n * sxy - sx * sy) / Math.max(1e-6, n * sxx - sx * sx); fa = (sy - fb * sx) / n;
            const r = fp.map(([x, y]) => Math.abs(y - (fa + fb * x))).sort((p, q) => p - q), lim = Math.max(0.7, r[Math.floor(r.length * 0.6)] * 2);
            fp = fp.filter(([x, y]) => Math.abs(y - (fa + fb * x)) <= lim);
          }
          const rr = fp.map(([x, y]) => Math.abs(y - (fa + fb * x))).sort((p, q) => p - q);
          face = { a: fa, b: fb, len: S.len, spread: rr[rr.length >> 1] / pxmm, used: fp.length / S.len };
        }
      }
      report.sides[name] = { ok: okSide, fit: { a, b, len: S.len }, face, rough: rough / pxmm, worst: worst / pxmm, dents: dents.map(r => ({ at: (r.a + r.b) / 2 / S.len, len: (r.b - r.a + 1) / pxmm, depth: r.depth / pxmm })) };
      S.line = [a, b];
    }

    // ---------- corners ----------
    // Rays fanned across each corner from a point inside it. A crisp corner reaches out to the same
    // rounded shape at all four corners; a worn, dinged or bent corner falls short.
    const cornerDef = {
      tl: { sx: 'left', sy: 'top', ox: cx0, oy: cy0, dx: 1, dy: 1 },
      tr: { sx: 'right', sy: 'top', ox: cx0 + cw, oy: cy0, dx: -1, dy: 1 },
      bl: { sx: 'left', sy: 'bottom', ox: cx0, oy: cy0 + ch, dx: 1, dy: -1 },
      br: { sx: 'right', sy: 'bottom', ox: cx0 + cw, oy: cy0 + ch, dx: -1, dy: -1 },
    };
    const raw = {};
    for (const [name, C] of Object.entries(cornerDef)) {
      if (!sides[C.sx].ok || !sides[C.sy].ok || !sides[C.sx].line || !sides[C.sy].line) { raw[name] = null; continue; }
      // where the two fitted edges meet (the corner a square-cut card would have)
      const ex = sides[C.sx].line[0] + sides[C.sx].line[1] * (C.dy > 0 ? 0 : sides[C.sx].len);   // offset of the left/right edge near this corner
      const ey = sides[C.sy].line[0] + sides[C.sy].line[1] * (C.dx > 0 ? 0 : sides[C.sy].len);
      const qx = C.ox + C.dx * ex, qy = C.oy + C.dy * ey;
      // a centre point well inside the corner; rays go out from it towards the corner
      const R = cw * 0.09, ccx = qx + C.dx * R, ccy = qy + C.dy * R;
      // local background and border colour near this corner, from the two sides' samples closest to it
      const avg = arr => [0, 1, 2].map(c => arr.reduce((a, p) => a + p[c], 0) / arr.length);
      const near = (side, atStart) => { const S2 = sides[side], n = Math.round(S2.len * 0.12); return atStart ? S2.bgAt.slice(S2.skip, S2.skip + n) : S2.bgAt.slice(S2.len - S2.skip - n, S2.len - S2.skip); };
      const nearC = (side, atStart) => { const S2 = sides[side], n = Math.round(S2.len * 0.12); return atStart ? S2.cardAt.slice(S2.skip, S2.skip + n) : S2.cardAt.slice(S2.len - S2.skip - n, S2.len - S2.skip); };
      const bgC = avg([...near(C.sx, C.dy > 0), ...near(C.sy, C.dx > 0)]), cardC = avg([...nearC(C.sx, C.dy > 0), ...nearC(C.sy, C.dx > 0)]);
      const tol = Math.max(18, cd(cardC, bgC) * 0.45);
      const rays = [];
      for (let i = 0; i <= 30; i++) {
        const th = (i / 30) * Math.PI / 2, ux = -C.dx * Math.cos(th), uy = -C.dy * Math.sin(th);
        // walking outward from inside the corner, the card ends at the first step into background
        const st = steps(ccx, ccy, ux, uy, R * 0.55, R * 1.9);
        let pick = null;
        for (const q of st) {
          const o = samp(ccx + ux * (q.s + 2.5), ccy + uy * (q.s + 2.5)), inn = samp(ccx + ux * (q.s - 2.5), ccy + uy * (q.s - 2.5));
          if (cd(o, bgC) < tol && cd(inn, bgC) >= tol) { pick = q; break; }
        }
        rays.push(pick ? pick.s : NaN);
      }
      raw[name] = { rays, R };
    }
    // smoothness of each corner's trace: glitter and glare make it jump from ray to ray
    const jit = r => { const j = []; for (let i = 1; i < r.length; i++) if (isFinite(r[i]) && isFinite(r[i - 1])) j.push(Math.abs(r[i] - r[i - 1])); j.sort((a, b) => a - b); return j.length ? j[Math.floor(j.length * 0.75)] : 99; };
    for (const c of Object.values(raw)) if (c) { c.jitter = jit(c.rays); c.good = c.rays.filter(isFinite).length >= 24 && c.jitter < 2.5; }
    // the factory corner shape: median of the reliable corners, ray by ray (wear is rarely identical on all four)
    const ok = Object.values(raw).filter(c => c && c.good);
    for (const [name, c] of Object.entries(raw)) {
      if (!c) { report.corners[name] = { ok: false }; continue; }
      const ref = c.rays.map((_, i) => { const v = ok.map(o => o.rays[i]).filter(isFinite).sort((a, b) => a - b); return v.length ? v[v.length >> 1] : NaN; });
      let worst = 0, area = 0, n = 0;
      c.rays.forEach((r, i) => { if (isFinite(r) && isFinite(ref[i])) { const short = ref[i] - r; worst = Math.max(worst, short); area += Math.max(0, short); n++; } });
      const reliable = c.good && ok.length >= 3;
      report.corners[name] = { ok: reliable && n > 15, worst: worst / report.pxmm, mean: n ? area / n / report.pxmm : 0, jitter: c.jitter };
    }
    return report;
  }

  // A photo traces the outline to within ~0.5 mm (shadows, focus), so only clearly bigger damage
  // costs points. Smaller readings are flagged for the person to check with the magnifier.
  function cornerScore(c) {
    if (!c || !c.ok) return null;
    const w = c.worst;
    return w < 0.9 ? 10 : w < 1.3 ? 8.5 : w < 2 ? 7.5 : 6;
  }
  function sideScore(s) {
    if (!s || !s.ok) return null;
    const w = s.worst;
    return w < 0.9 ? 10 : w < 1.3 ? 8.5 : w < 2 ? 7.5 : 6;
  }
  const flagCorner = c => !!(c && c.ok && c.worst >= 0.5);
  const flagSide = s => !!(s && s.ok && s.worst >= 0.5);
  // Where the real cut edges sit in the straightened card image (inset = the small inset used for that image).
  // Returns, per side, a function giving the edge position (px from that side of the image) at a point along it (0..1).
  function edgesIn(report, Wf, Hf, inset = 0.002) {
    if (!report || !report.geom) return null;
    const { cw, ch } = report.geom, out = {};
    const map = { left: ['L', cw, ch, Wf], right: ['R', cw, ch, Wf], top: ['T', ch, cw, Hf], bottom: ['B', ch, cw, Hf] };
    for (const [name, [k, across, along, full]] of Object.entries(map)) {
      const sd = report.sides[name];
      const fc = sd && sd.face;
      if (!fc || fc.spread > 0.12 || fc.used < 0.35) { out[k] = null; continue; }
      const { a, b, len } = fc;
      // offset inward from the detected outline (margin px) -> share of the card -> straightened image px
      out[k] = t => ((a + b * t * len) / across - inset) / (1 - 2 * inset) * full;
    }
    return out;
  }
  return { run, cornerScore, sideScore, flagCorner, flagSide, edgesIn };
})();
