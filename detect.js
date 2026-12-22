/* SlabReady - card detection and perspective straightening (runs in the browser) */
const CardFind = (() => {
  // Fit line through points with total least squares; returns {px,py,dx,dy} (point + unit direction)
  function fitLine(pts) {
    let mx = 0, my = 0; for (const [x, y] of pts) { mx += x; my += y; } mx /= pts.length; my /= pts.length;
    let sxx = 0, syy = 0, sxy = 0; for (const [x, y] of pts) { const a = x - mx, b = y - my; sxx += a * a; syy += b * b; sxy += a * b; }
    const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    return { px: mx, py: my, dx: Math.cos(th), dy: Math.sin(th) };
  }
  const dist = (L, x, y) => Math.abs((x - L.px) * L.dy - (y - L.py) * L.dx);
  function robustFit(pts) {
    if (pts.length < 6) return null;
    let L = fitLine(pts);
    for (let k = 0; k < 2; k++) {
      const ds = pts.map(([x, y]) => dist(L, x, y)).sort((a, b) => a - b);
      const lim = Math.max(1.5, ds[Math.floor(ds.length * 0.5)] * 3);
      const keep = pts.filter(([x, y]) => dist(L, x, y) <= lim);
      if (keep.length < 6) break; L = fitLine(keep); pts = keep;
    }
    return L;
  }
  function meet(A, B) {
    const det = A.dx * B.dy - A.dy * B.dx; if (Math.abs(det) < 1e-6) return null;
    const t = ((B.px - A.px) * B.dy - (B.py - A.py) * B.dx) / det;
    return [A.px + t * A.dx, A.py + t * A.dy];
  }

  // 1) coarse mask on a small copy
  function coarse(src) {
    const s = Math.min(1, 720 / Math.max(src.width, src.height));
    const w = Math.max(2, Math.round(src.width * s)), h = Math.max(2, Math.round(src.height * s));
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(src, 0, 0, w, h);
    const d = g.getImageData(0, 0, w, h).data;
    // background model: a smooth (planar) fit of the colour in a frame 4% wide around the photo,
    // so lighting gradients across the table don't get mistaken for the card
    const fw = Math.max(2, Math.round(Math.min(w, h) * 0.04)), smp = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2)
      if (x < fw || y < fw || x >= w - fw || y >= h - fw) { const i = (y * w + x) * 4; smp.push([x / w, y / h, d[i], d[i + 1], d[i + 2]]); }
    function planeFit(pts, ch) {
      let A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      for (const p of pts) { const v = [1, p[0], p[1]]; for (let i = 0; i < 3; i++) { b[i] += v[i] * p[ch]; for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j]; } }
      // solve 3x3
      const M = A.map((r, i) => [...r, b[i]]);
      for (let i = 0; i < 3; i++) { let piv = i; for (let k = i + 1; k < 3; k++) if (Math.abs(M[k][i]) > Math.abs(M[piv][i])) piv = k; [M[i], M[piv]] = [M[piv], M[i]];
        for (let k = 0; k < 3; k++) if (k !== i) { const f = M[k][i] / (M[i][i] || 1e-9); for (let j = i; j < 4; j++) M[k][j] -= f * M[i][j]; } }
      return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
    }
    let pts = smp, P;
    for (let it = 0; it < 3; it++) {
      P = [2, 3, 4].map(ch => planeFit(pts, ch));
      const res = smp.map(p => [2, 3, 4].reduce((a, ch, k) => a + Math.abs(p[ch] - (P[k][0] + P[k][1] * p[0] + P[k][2] * p[1])), 0));
      const sorted = [...res].sort((a, b) => a - b), lim = Math.max(18, sorted[sorted.length >> 1] * 3);
      const keep = smp.filter((_, i) => res[i] <= lim); if (keep.length < 20) break; pts = keep;
    }
    // local texture (std-dev of brightness in a 5x5 window): foil and print are textured, mats and tables are smooth
    const Lm = new Float32Array(w * h); for (let p = 0, i = 0; p < w * h; p++, i += 4) Lm[p] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    const I1 = new Float64Array((w + 1) * (h + 1)), I2 = new Float64Array((w + 1) * (h + 1));
    for (let y = 0; y < h; y++) { let a = 0, b = 0; for (let x = 0; x < w; x++) { const v = Lm[y * w + x]; a += v; b += v * v; const q = (y + 1) * (w + 1) + x + 1; I1[q] = I1[q - w - 1] + a; I2[q] = I2[q - w - 1] + b; } }
    const TX = new Float32Array(w * h), R5 = 2;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - R5), x1 = Math.min(w, x + R5 + 1), y0 = Math.max(0, y - R5), y1 = Math.min(h, y + R5 + 1), n = (x1 - x0) * (y1 - y0);
      const A = (I, ) => I[y1 * (w + 1) + x1] - I[y0 * (w + 1) + x1] - I[y1 * (w + 1) + x0] + I[y0 * (w + 1) + x0];
      const m = A(I1) / n; TX[y * w + x] = Math.sqrt(Math.max(0, A(I2) / n - m * m));
    }
    const D = new Float32Array(w * h); let mxD = 1;
    for (let y = 0, p = 0; y < h; y++) for (let x = 0; x < w; x++, p++) {
      const i = p * 4, u = x / w, v = y / h;
      const B0 = P[0][0] + P[0][1] * u + P[0][2] * v, B1 = P[1][0] + P[1][1] * u + P[1][2] * v, B2 = P[2][0] + P[2][1] * u + P[2][2] * v, Bs = B0 + B1 + B2 + 1;
      const r = d[i], gg = d[i + 1], b = d[i + 2], S = r + gg + b + 1;
      const chroma = Math.abs(r / S - B0 / Bs) + Math.abs(gg / S - B1 / Bs) + Math.abs(b / S - B2 / Bs);
      const val = chroma * 900 + Math.abs(S - Bs) / 3 * 0.6 + TX[p] * 2.2;
      D[p] = val; if (val > mxD) mxD = val;
    }
    // threshold from how much the background itself varies (frame pixels), not from the card
    const fr = [];
    for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2)
      if (x < fw || y < fw || x >= w - fw || y >= h - fw) fr.push(D[y * w + x]);
    fr.sort((a, b) => a - b);
    const T = Math.max(10, fr[Math.floor(fr.length * 0.9)] * 1.8);
    const M = new Uint8Array(w * h); for (let p = 0; p < w * h; p++) M[p] = D[p] > T ? 1 : 0;
    // clean-up: 3x3 majority, then fill small gaps (dark artwork inside the card) with a 7x7 closing
    let M2 = new Uint8Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { let n = 0; for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) n += M[(y + j) * w + x + k]; M2[y * w + x] = n >= 5 ? 1 : 0; }
    const morph = (A, r, dil) => { const B = new Uint8Array(w * h), T = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) { let run = 0; for (let x = 0; x < w; x++) { } }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r && (dil ? !v : v); k++) { const xx = x + k; const a = xx < 0 || xx >= w ? (dil ? 0 : 1) : A[y * w + xx]; v = dil ? a : a; if (dil && a) v = 1; if (!dil && !a) v = 0; } T[y * w + x] = v; }
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = dil ? 0 : 1; for (let k = -r; k <= r; k++) { const yy = y + k; const a = yy < 0 || yy >= h ? (dil ? 0 : 1) : T[yy * w + x]; if (dil && a) { v = 1; break; } if (!dil && !a) { v = 0; break; } } B[y * w + x] = v; }
      return B; };
    M2 = morph(morph(M2, 3, true), 3, false);
    // largest connected component, preferring the one under the centre
    const lab = new Int32Array(w * h), sizes = [0]; let id = 0; const st = [];
    for (let p = 0; p < w * h; p++) if (M2[p] && !lab[p]) {
      id++; let n = 0; st.push(p); lab[p] = id;
      while (st.length) { const q = st.pop(); n++; const x = q % w, y = (q / w) | 0;
        for (const r of [q - 1, q + 1, q - w, q + w]) if (r >= 0 && r < w * h && M2[r] && !lab[r] && Math.abs((r % w) - x) <= 1) { lab[r] = id; st.push(r); } }
      sizes.push(n);
    }
    if (!id) return null;
    let k = 1; for (let i = 2; i <= id; i++) if (sizes[i] > sizes[k]) k = i;
    const cId = lab[(h >> 1) * w + (w >> 1)]; if (cId && sizes[cId] > sizes[k] * 0.5) k = cId;
    if (sizes[k] < w * h * 0.08) return null;
    let x0 = w, x1 = 0, y0 = h, y1 = 0;
    for (let p = 0; p < w * h; p++) if (lab[p] === k) { const x = p % w, y = (p / w) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    // edge points from row/column extents, skipping rounded corners
    const L = [], R = [], Tp = [], Bt = [], mY = (y1 - y0) * 0.18, mX = (x1 - x0) * 0.18;
    for (let y = Math.ceil(y0 + mY); y <= y1 - mY; y++) { let a = -1, b = -1; for (let x = x0; x <= x1; x++) if (lab[y * w + x] === k) { if (a < 0) a = x; b = x; } if (a >= 0) { L.push([a, y]); R.push([b + 1, y]); } }
    for (let x = Math.ceil(x0 + mX); x <= x1 - mX; x++) { let a = -1, b = -1; for (let y = y0; y <= y1; y++) if (lab[y * w + x] === k) { if (a < 0) a = y; b = y; } if (a >= 0) { Tp.push([x, a]); Bt.push([x, b + 1]); } }
    const lines = [Tp, R, Bt, L].map(robustFit); if (lines.some(l => !l)) return null;
    return { lines: lines.map(l => ({ px: l.px / s, py: l.py / s, dx: l.dx, dy: l.dy })), P, T };
  }

  // 2) snap each side onto the strongest colour edge in the full-size photo
  function refine(src, lines, frac, model) {
    const w = src.width, h = src.height;
    const d = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    const px = (x, y) => { x = Math.max(0, Math.min(w - 1, Math.round(x))); y = Math.max(0, Math.min(h - 1, Math.round(y))); const i = (y * w + x) * 4; return [d[i], d[i + 1], d[i + 2]]; };
    const { P, T } = model;
    // how unlike the background a pixel is (same measure the coarse mask used)
    const D = (x, y) => {
      const [r, g, b] = px(x, y), u = x / w, v = y / h;
      const B0 = P[0][0] + P[0][1] * u + P[0][2] * v, B1 = P[1][0] + P[1][1] * u + P[1][2] * v, B2 = P[2][0] + P[2][1] * u + P[2][2] * v, Bs = B0 + B1 + B2 + 1, S = r + g + b + 1;
      return (Math.abs(r / S - B0 / Bs) + Math.abs(g / S - B1 / Bs) + Math.abs(b / S - B2 / Bs)) * 900 + Math.abs(S - Bs) / 3 * 0.6;
    };
    const corners = [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
    if (corners.some(c => !c)) return lines;
    const cx = corners.reduce((a, c) => a + c[0], 0) / 4, cy = corners.reduce((a, c) => a + c[1], 0) / 4;
    const R = Math.max(5, Math.round(Math.max(w, h) * frac)), off = Math.max(3, Math.round(Math.max(w, h) * 0.003));
    return lines.map((Ln, i) => {
      const a = corners[i], b = corners[(i + 1) % 4];
      let nx = -(b[1] - a[1]), ny = b[0] - a[0]; const nl = Math.hypot(nx, ny); nx /= nl; ny /= nl;
      const mxp = (a[0] + b[0]) / 2, myp = (a[1] + b[1]) / 2; if ((cx - mxp) * nx + (cy - myp) * ny > 0) { nx = -nx; ny = -ny; } // normal points outward
      const pts = [];
      for (let k = 0; k <= 80; k++) {
        const t = 0.12 + 0.76 * k / 80, x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
        const cand = [];
        for (let s = -R; s <= R; s++) {
          const ex = x + nx * s, ey = y + ny * s;
          const p1 = px(ex - nx * 1.5, ey - ny * 1.5), p2 = px(ex + nx * 1.5, ey + ny * 1.5);
          const G = Math.abs(p1[0] - p2[0]) + Math.abs(p1[1] - p2[1]) + Math.abs(p1[2] - p2[2]);
          if (G < 18) continue;
          // a real card edge has background just outside it and card just inside it
          const out = (D(ex + nx * off, ey + ny * off) + D(ex + nx * off * 2, ey + ny * off * 2)) / 2;
          const inn = (D(ex - nx * off, ey - ny * off) + D(ex - nx * off * 2, ey - ny * off * 2)) / 2;
          if (out < T * 0.9 && inn > out * 1.5 + 6) cand.push([s, G]);
        }
        let bs = null;
        if (cand.length) {
          const gmax = Math.max(...cand.map(c => c[1]));
          // outermost qualifying edge, then settle on its local gradient peak
          const strong = cand.filter(c => c[1] >= gmax * 0.4);
          let [s0] = strong[strong.length - 1];
          const near = cand.filter(c => Math.abs(c[0] - s0) <= 3).sort((a, b) => b[1] - a[1]);
          bs = near[0][0];
        }
        if (bs !== null) pts.push([x + nx * bs, y + ny * bs]);
      }
      return pts.length >= 12 ? (robustFit(pts) || Ln) : Ln;
    });
  }

  function detect(src) {
    try {
      const c0 = coarse(src); if (!c0) return null;
      let lines = refine(src, c0.lines, 0.03, c0);
      lines = refine(src, lines, 0.008, c0);
      const q = [meet(lines[3], lines[0]), meet(lines[0], lines[1]), meet(lines[1], lines[2]), meet(lines[2], lines[3])];
      if (q.some(c => !c || !isFinite(c[0]) || !isFinite(c[1]))) return null;
      const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
      const wq = (len(q[0], q[1]) + len(q[3], q[2])) / 2, hq = (len(q[0], q[3]) + len(q[1], q[2])) / 2;
      const ratio = Math.min(wq, hq) / Math.max(wq, hq);
      const area = wq * hq;
      if (ratio < 0.6 || ratio > 0.82 || area < src.width * src.height * 0.08) return null;
      if (q.some(([x, y]) => x < -src.width * 0.05 || y < -src.height * 0.05 || x > src.width * 1.05 || y > src.height * 1.05)) return null;
      return { quad: q, landscape: wq > hq };
    } catch { return null; }
  }

  // homography mapping unit square -> quad (tl,tr,br,bl)
  function homography(q) {
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
    const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3, dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (dx3 * dy2 - dx2 * dy3) / den, hh = (dx1 * dy3 - dx3 * dy1) / den;
    return [x1 - x0 + g * x1, x3 - x0 + hh * x3, x0, y1 - y0 + g * y1, y3 - y0 + hh * y3, y0, g, hh];
  }
  // warp quad to a flat W x H image; margin m (fraction) keeps a sliver of background around the card
  function warp(src, found, m = 0, outW = 750) {
    const outH = Math.round(outW * 88 / 63);
    const W = found.landscape ? outH : outW, Hh = found.landscape ? outW : outH;
    const sw = src.width, sh = src.height;
    const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
    const out = document.createElement('canvas'); out.width = W; out.height = Hh;
    const og = out.getContext('2d'), od = og.createImageData(W, Hh), o = od.data;
    const [a, b, c, d, e, f, g, h] = homography(found.quad);
    for (let y = 0; y < Hh; y++) {
      const v = (y + 0.5) / Hh * (1 + 2 * m) - m;
      for (let x = 0; x < W; x++) {
        const u = (x + 0.5) / W * (1 + 2 * m) - m, z = g * u + h * v + 1;
        let sx = (a * u + b * v + c) / z - 0.5, sy = (d * u + e * v + f) / z - 0.5;
        sx = Math.max(0, Math.min(sw - 1.001, sx)); sy = Math.max(0, Math.min(sh - 1.001, sy));
        const ix = sx | 0, iy = sy | 0, fx = sx - ix, fy = sy - iy, i = (iy * sw + ix) * 4, j = i + sw * 4, k = (y * W + x) * 4;
        for (let ch = 0; ch < 3; ch++) o[k + ch] = (sd[i + ch] * (1 - fx) + sd[i + 4 + ch] * fx) * (1 - fy) + (sd[j + ch] * (1 - fx) + sd[j + 4 + ch] * fx) * fy;
        o[k + 3] = 255;
      }
    }
    og.putImageData(od, 0, 0);
    return out;
  }
  // card share (u, v in 0..1) -> photo pixel, for a quad
  function project(quad, u, v) {
    const [a, b, c, d, e, f, g, h] = homography(quad), z = g * u + h * v + 1;
    return [(a * u + b * v + c) / z, (d * u + e * v + f) / z];
  }
  return { detect, warp, project };
})();
