/* SlabReady - centering against a reference image of the same card.
   The print is lined up with the official image (position, scale, slight skew),
   then the reference's frame lines are carried onto the photo. */
const RefMatch = (() => {
  const ctx = c => c.getContext('2d', { willReadFrequently: true });

  // crop a reference picture to the card (drops transparent or flat background around it)
  function cropCard(src) {
    const W = src.naturalWidth || src.width, H = src.naturalHeight || src.height;
    const c = document.createElement('canvas'); c.width = W; c.height = H;
    const g = ctx(c); g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, W, H).data;
    const at = (x, y) => (y * W + x) * 4;
    // background colour = average of the four corner pixels (transparent ends up black)
    const bg = [0, 0, 0]; for (const [x, y] of [[0, 0], [W - 1, 0], [0, H - 1], [W - 1, H - 1]]) for (let k = 0; k < 3; k++) bg[k] += d[at(x, y) + k] / 4;
    const isBg = i => Math.abs(d[i] - bg[0]) + Math.abs(d[i + 1] - bg[1]) + Math.abs(d[i + 2] - bg[2]) < 40;
    const rowFill = y => { let n = 0; for (let x = 0; x < W; x += 2) if (!isBg(at(x, y))) n++; return n / (W / 2); };
    const colFill = x => { let n = 0; for (let y = 0; y < H; y += 2) if (!isBg(at(x, y))) n++; return n / (H / 2); };
    let t = 0, b = H - 1, l = 0, r = W - 1;
    while (t < H / 3 && rowFill(t) < 0.5) t++;
    while (b > H * 2 / 3 && rowFill(b) < 0.5) b--;
    while (l < W / 3 && colFill(l) < 0.5) l++;
    while (r > W * 2 / 3 && colFill(r) < 0.5) r--;
    const out = document.createElement('canvas'); out.width = r - l + 1; out.height = b - t + 1;
    ctx(out).drawImage(c, l, t, out.width, out.height, 0, 0, out.width, out.height);
    return out;
  }

  // frame lines on a clean reference: where the flat border colour stops, per side (median of many strips)
  function findFrame(c) {
    const W = c.width, H = c.height, d = ctx(c).getImageData(0, 0, W, H).data;
    const px = (x, y) => { const i = ((y | 0) * W + (x | 0)) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
    const med = a => { const s = a.slice().sort((p, q) => p - q); return s[s.length >> 1]; };
    const out = {}, sides = {
      L: { len: W, n: H, at: (s, t) => px(s, t) }, R: { len: W, n: H, at: (s, t) => px(W - 1 - s, t) },
      T: { len: H, n: W, at: (s, t) => px(t, s) }, B: { len: H, n: W, at: (s, t) => px(t, H - 1 - s) }
    };
    for (const [k, S] of Object.entries(sides)) {
      const hits = [];
      for (let j = 0; j < 60; j++) {
        const t = Math.round(S.n * (0.14 + 0.72 * j / 59));
        const a = Math.max(2, Math.round(W * 0.006)), b = Math.round(W * 0.014);
        const samples = []; for (let s = a; s <= b; s++) samples.push(S.at(s, t));
        const base = [0, 1, 2].map(ch => med(samples.map(p => p[ch])));
        const spread = med(samples.map(p => dist(p, base)));
        const thr = Math.max(28, spread * 4);
        const lim = Math.round(W * 0.12);
        for (let s = b; s < lim; s++) {
          if (dist(S.at(s, t), base) > thr && dist(S.at(s + 1, t), base) > thr && dist(S.at(s + 2, t), base) > thr) {
            // sub-pixel: halfway point of the step
            const d0 = dist(S.at(s - 1, t), base), d1 = dist(S.at(s, t), base);
            hits.push(s - 1 + Math.max(0, Math.min(1, (thr * 0.5 - d0) / Math.max(1e-6, d1 - d0))) + 0.5);
            break;
          }
        }
      }
      if (hits.length < 15) { out[k] = null; continue; }
      const m = med(hits), good = hits.filter(h => Math.abs(h - m) < W * 0.004);
      out[k] = good.length >= 10 ? good.reduce((p, q) => p + q, 0) / good.length : m;
    }
    return out;
  }

  // ---- image helpers for the alignment ----
  function feature(c, s) {
    // scaled luminance -> light blur -> gradient magnitude (edges survive glare and holo colour shifts)
    const w = Math.max(8, Math.round(c.width * s)), h = Math.max(8, Math.round(c.height * s));
    const t = document.createElement('canvas'); t.width = w; t.height = h;
    const g = ctx(t); g.imageSmoothingQuality = 'high'; g.drawImage(c, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data, L = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) L[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    const B = blur(L, w, h), F = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x, gx = B[i + 1] - B[i - 1], gy = B[i + w] - B[i - w];
      F[i] = Math.sqrt(Math.hypot(gx, gy));
    }
    return { F: blur(F, w, h), w, h };
  }
  function blur(A, w, h) {
    const k = [1, 4, 6, 4, 1], T = new Float32Array(w * h), O = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = -2; j <= 2; j++) { const xx = x + j; if (xx < 0 || xx >= w) continue; s += A[y * w + xx] * k[j + 2]; n += k[j + 2]; } T[y * w + x] = s / n; }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let s = 0, n = 0; for (let j = -2; j <= 2; j++) { const yy = y + j; if (yy < 0 || yy >= h) continue; s += T[yy * w + x] * k[j + 2]; n += k[j + 2]; } O[y * w + x] = s / n; }
    return O;
  }
  function grads(I) {
    const { F, w, h } = I, gx = new Float32Array(w * h), gy = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; gx[i] = (F[i + 1] - F[i - 1]) / 2; gy[i] = (F[i + w] - F[i - w]) / 2; }
    return { gx, gy };
  }
  const bil = (A, w, h, x, y) => {
    if (x < 0 || y < 0 || x > w - 1.001 || y > h - 1.001) return NaN;
    const ix = x | 0, iy = y | 0, fx = x - ix, fy = y - iy, i = iy * w + ix;
    return (A[i] * (1 - fx) + A[i + 1] * fx) * (1 - fy) + (A[i + w] * (1 - fx) + A[i + w + 1] * fx) * fy;
  };
  function solve(M, v) { // Gaussian elimination, n x n
    const n = v.length, A = M.map((r, i) => [...r, v[i]]);
    for (let c = 0; c < n; c++) {
      let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < n; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k <= n; k++) A[r][k] -= f * A[c][k]; }
    }
    return A.map((r, i) => r[n] / r[i]);
  }

  // Align reference (template) to the user's card: find affine A with user = A(ref), in full-res pixels.
  function align(refC, userC) {
    const WR = refC.width, HR = refC.height;
    // affine params: xu = a*xr + b*yr + c ; yu = d*xr + e*yr + f  (full-res)
    let A = [userC.width / WR, 0, 0, 0, userC.height / HR, 0];
    let score = 0;
    for (const lw of [110, 220, 420]) {
      const s = lw / WR, T = feature(refC, s), I = feature(userC, s), G = grads(I);
      // template points: inside the reference, away from its outer edge
      const pts = [], m = 0.035;
      const step = lw > 300 ? 2 : 1;
      for (let y = Math.round(T.h * m); y < T.h * (1 - m); y += step) for (let x = Math.round(T.w * m); x < T.w * (1 - m); x += step) pts.push(x, y, T.F[y * T.w + x]);
      let gain = 1, bias = 0, prevErr = Infinity;
      // normalise starting gain/bias from means
      for (let it = 0; it < (lw > 300 ? 25 : 45); it++) {
        const H = Array.from({ length: 8 }, () => new Float64Array(8)), bvec = new Float64Array(8);
        const res = [], rows = [];
        const [a, b, c, d, e, f] = A, cs = c * s, fs = f * s;
        for (let k = 0; k < pts.length; k += 3) {
          const x = pts[k], y = pts[k + 1], t = pts[k + 2];
          const ux = a * x + b * y + cs, uy = d * x + e * y + fs;
          const iv = bil(I.F, I.w, I.h, ux, uy); if (!isFinite(iv)) continue;
          const gx = bil(G.gx, I.w, I.h, ux, uy) * gain, gy = bil(G.gy, I.w, I.h, ux, uy) * gain;
          const r = t - (gain * iv + bias);
          res.push(Math.abs(r)); rows.push([x * gx, y * gx, gx, x * gy, y * gy, gy, iv, 1, r]);
        }
        if (rows.length < 50) break;
        const sr = res.slice().sort((p, q) => p - q), sig = Math.max(1e-3, 1.4826 * sr[sr.length >> 1]), hub = 1.5 * sig;
        let err = 0;
        for (const R of rows) {
          const r = R[8], w = Math.abs(r) <= hub ? 1 : hub / Math.abs(r); err += w * r * r;
          for (let i = 0; i < 8; i++) { bvec[i] += w * R[i] * r; for (let j = i; j < 8; j++) H[i][j] += w * R[i] * R[j]; }
        }
        for (let i = 0; i < 8; i++) for (let j = 0; j < i; j++) H[i][j] = H[j][i];
        for (let i = 0; i < 8; i++) H[i][i] *= 1.0001;
        const dp = solve(H.map(r => Array.from(r)), Array.from(bvec)); if (!dp) break;
        A = [A[0] + dp[0], A[1] + dp[1], A[2] + dp[2] / s, A[3] + dp[3], A[4] + dp[4], A[5] + dp[5] / s];
        gain += dp[6]; bias += dp[7];
        const moved = Math.hypot(dp[2], dp[5]) + Math.hypot(dp[0], dp[1], dp[3], dp[4]) * T.w;
        if (moved < 0.01 || Math.abs(prevErr - err) < 1e-6 * err) break;
        prevErr = err;
      }
      // match quality at this level: correlation of template vs warped photo
      let n = 0, st = 0, si = 0, stt = 0, sii = 0, sti = 0;
      const [a, b, c, d, e, f] = A;
      for (let k = 0; k < pts.length; k += 3) {
        const x = pts[k], y = pts[k + 1], t = pts[k + 2], iv = bil(I.F, I.w, I.h, a * x + b * y + c * s, d * x + e * y + f * s);
        if (!isFinite(iv)) continue; n++; st += t; si += iv; stt += t * t; sii += iv * iv; sti += t * iv;
      }
      score = n ? (sti - st * si / n) / Math.sqrt(Math.max(1e-9, (stt - st * st / n) * (sii - si * si / n))) : 0;
    }
    return { A, score };
  }

  // main entry: measure centering of userC (flattened card, cut = canvas bounds) against a prepared reference
  // Fine-tune one side: using only the strip of print next to that edge, find how far the frame line there
  // sits from where the overall fit put it (cards can bow slightly and lenses bend lines a little).
  function sideShift(F, A, fr, k) {
    const { T, I, G, s, WR, HR } = F;
    const vert = k === 'L' || k === 'R';
    // strip: from a little outside the frame line to ~9% of the card inward, middle 70% along the side
    const band = (vert ? WR : HR) * 0.09, out = (vert ? WR : HR) * 0.012;
    const pos = k === 'L' ? fr.L : k === 'R' ? WR - fr.R : k === 'T' ? fr.T : HR - fr.B;
    const dir = (k === 'L' || k === 'T') ? 1 : -1;
    const pts = [];
    for (let a = pos - dir * out; dir > 0 ? a < pos + band : a > pos - band; a += dir / s) for (let b = (vert ? HR : WR) * 0.15; b < (vert ? HR : WR) * 0.85; b += 1 / s) {
      const x = vert ? a : b, y = vert ? b : a, tx = x * s, ty = y * s;
      if (tx < 1 || ty < 1 || tx > T.w - 2 || ty > T.h - 2) continue;
      pts.push(x, y, bil(T.F, T.w, T.h, tx, ty), vert ? (y / HR - 0.5) : (x / WR - 0.5));
    }
    // params: shift along the side's normal, a slope of that shift along the side, gain, bias
    let sh = 0, sl = 0, gain = 1, bias = 0;
    const [a0, b0, c0, d0, e0, f0] = A;
    for (let it = 0; it < 30; it++) {
      const H = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]], bv = [0, 0, 0, 0], rows = [], res = [];
      for (let i = 0; i < pts.length; i += 4) {
        const x = pts[i], y = pts[i + 1], t = pts[i + 2], w = pts[i + 3], off = sh + sl * w;
        const ux = (a0 * x + b0 * y + c0 + (vert ? off : 0)) * s, uy = (d0 * x + e0 * y + f0 + (vert ? 0 : off)) * s;
        const iv = bil(I.F, I.w, I.h, ux, uy); if (!isFinite(iv)) continue;
        const g = (vert ? bil(G.gx, I.w, I.h, ux, uy) : bil(G.gy, I.w, I.h, ux, uy)) * gain * s;
        const r = t - (gain * iv + bias); res.push(Math.abs(r)); rows.push([g, g * w, iv, 1, r]);
      }
      if (rows.length < 100) return null;
      const sr = res.sort((p, q) => p - q), hub = 1.5 * Math.max(1e-3, 1.4826 * sr[sr.length >> 1]);
      for (const R of rows) { const r = R[4], wt = Math.abs(r) <= hub ? 1 : hub / Math.abs(r); for (let i = 0; i < 4; i++) { bv[i] += wt * R[i] * r; for (let j = 0; j < 4; j++) H[i][j] += wt * R[i] * R[j]; } }
      for (let i = 0; i < 4; i++) H[i][i] *= 1.0001;
      const dp = solve(H, bv); if (!dp) return null;
      sh += dp[0]; sl += dp[1]; gain += dp[2]; bias += dp[3];
      if (Math.abs(sh) > 25) return null;
      if (Math.abs(dp[0]) < 0.005 && Math.abs(dp[1]) < 0.01) break;
    }
    return { sh, sl };
  }

  // edges (optional): exact cut lines from the outline check, as functions of position along each side (0..1)
  function measure(userC, ref, edges) {
    const { A, score } = align(ref.canvas, userC);
    const local = {};
    {
      const WR = ref.canvas.width, HR = ref.canvas.height, s = Math.min(1, 700 / WR), T = feature(ref.canvas, s), I = feature(userC, s);
      const F = { T, I, G: grads(I), s, WR, HR };
      for (const k of ['L', 'R', 'T', 'B']) local[k] = score > 0.4 ? sideShift(F, A, ref.frame, k) : null;
    }
    const fr = ref.frame, WR = ref.canvas.width, HR = ref.canvas.height, WU = userC.width, HU = userC.height;
    const map = (x, y) => [A[0] * x + A[1] * y + A[2], A[3] * x + A[4] * y + A[5]];
    // frame lines in the reference, carried onto the photo; measured at the middle and near both ends
    const lines = {
      L: [[fr.L, HR * 0.15], [fr.L, HR / 2], [fr.L, HR * 0.85]],
      R: [[WR - fr.R, HR * 0.15], [WR - fr.R, HR / 2], [WR - fr.R, HR * 0.85]],
      T: [[WR * 0.15, fr.T], [WR / 2, fr.T], [WR * 0.85, fr.T]],
      B: [[WR * 0.15, HR - fr.B], [WR / 2, HR - fr.B], [WR * 0.85, HR - fr.B]]
    };
    const bw = {}, ends = {};
    for (const [k, P] of Object.entries(lines)) {
      const lc = local[k], q = P.map(([x, y], j) => {
        const p = map(x, y), w = [-0.35, 0, 0.35][j], off = lc ? lc.sh + lc.sl * w : 0;
        return (k === 'L' || k === 'R') ? [p[0] + off, p[1]] : [p[0], p[1] + off];
      });
      const e = edges && edges[k];
      const v = q.map(([x, y]) => {
        const along = (k === 'L' || k === 'R') ? y / HU : x / WU, cut = e ? e(Math.max(0, Math.min(1, along))) : 0;
        return (k === 'L' ? x : k === 'R' ? WU - x : k === 'T' ? y : HU - y) - cut;
      });
      bw[k] = v[1]; ends[k] = [v[0], v[2]];
    }
    const pct = (a, b) => [Math.round(a / (a + b) * 1000) / 10, Math.round(b / (a + b) * 1000) / 10];
    // print rotation against the cut (diamond cut), degrees
    const tiltDeg = Math.atan2(A[3], A[0]) * 180 / Math.PI;
    return { L: bw.L, R: bw.R, T: bw.T, B: bw.B, lr: pct(bw.L, bw.R), tb: pct(bw.T, bw.B), score, A, ends, tiltDeg, local };
  }

  function prepare(imgOrCanvas) {
    const canvas = cropCard(imgOrCanvas), frame = findFrame(canvas);
    return { canvas, frame, ok: ['L', 'R', 'T', 'B'].every(k => frame[k] != null) };
  }

  return { prepare, measure, findFrame, cropCard, align };
})();
