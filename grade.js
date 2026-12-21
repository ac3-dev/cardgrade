/* SlabReady - turns measurements into estimated grades for PSA, BGS, CGC, TAG and SGC.
   Rules follow each company's published standards (as of late 2026). Estimates only. */
const Grade = (() => {
  const floorHalf = v => Math.floor(v * 2) / 2;
  const worst = p => Math.max(p[0], p[1]);

  // surface score from the visitor's own check (null answers = not checked yet, treated as clean)
  const SURFACE = {
    scratch: { none: 10, faint: 9, visible: 7.5 },
    dent: { none: 10, tiny: 8, visible: 6 },
    print: { none: 10, tiny: 9.5, obvious: 8 },
    crease: { none: 10, light: 4.5, obvious: 2.5 },
  };
  function surfaceScore(ans) {
    let s = 10;
    for (const [k, map] of Object.entries(SURFACE)) if (ans[k] && map[ans[k]] != null) s = Math.min(s, map[ans[k]]);
    return s;
  }

  // the most a company allows at a given centering (front worst / back worst, larger share in %)
  function centeringCap(co, fw, bw, tcg) {
    const step = (w, list, floor) => { for (const [lim, g] of list) if (w <= lim) return g; return floor; };
    switch (co) {
      case 'PSA': return Math.min(step(fw, [[55.5, 10], [60.5, 9], [65.5, 8], [70.5, 7], [80.5, 6], [85.5, 5]], 4), step(bw, [[75.5, 10], [90.5, 9]], 8));
      case 'BGS': return Math.min(step(fw, [[50.5, 10], [55.5, 9.5], [60.5, 9], [65.5, 8.5], [70.5, 8], [75.5, 7.5], [80.5, 7]], 6), step(bw, [[55.5, 10], [60.5, 9.5], [80.5, 9], [90.5, 8.5]], 8));
      case 'CGC': return Math.min(step(fw, [[50.5, 10.5], [55.5, 10], [60.5, 9], [65.5, 8], [70.5, 7], [75.5, 6]], 5), step(bw, [[75.5, 10.5], [90.5, 9]], 8));
      case 'TAG': return Math.min(step(fw, [[55.5, 10], [60.5, 9], [65.5, 8], [70.5, 7]], 6), step(bw, [[tcg ? 65.5 : 70.5, 10], [90.5, 9]], 8));
      case 'SGC': return Math.min(step(fw, [[55.5, 10.5], [60.5, 10], [65.5, 9], [70.5, 8], [80.5, 7]], 6), step(bw, [[75.5, 10.5], [90.5, 9]], 8));
    }
  }

  const LABELS = {
    PSA: { 10: 'Gem Mint', 9: 'Mint', 8: 'NM-MT', 7: 'Near Mint', 6: 'EX-MT', 5: 'Excellent', 4: 'VG-EX', 3: 'Very Good', 2: 'Good', 1: 'Poor' },
    BGS: { 10: 'Pristine', 9.5: 'Gem Mint', 9: 'Mint', 8.5: 'NM-MT+', 8: 'NM-MT', 7.5: 'Near Mint+', 7: 'Near Mint', 6.5: 'EX-MT+', 6: 'EX-MT', 5: 'Excellent', 4: 'VG-EX', 3: 'Very Good', 2: 'Good', 1: 'Poor' },
    CGC: { 10.5: 'Pristine', 10: 'Gem Mint', 9.5: 'Mint+', 9: 'Mint', 8.5: 'NM/Mint+', 8: 'NM/Mint', 7.5: 'Near Mint+', 7: 'Near Mint', 6.5: 'Fine/NM+', 6: 'Fine/NM', 5: 'Very Fine', 4: 'VG/Fine', 3: 'Very Good', 2: 'Good', 1: 'Poor' },
    TAG: { 10.5: 'Pristine', 10: 'Gem Mint', 9: 'Mint', 8.5: 'NM-Mint+', 8: 'NM-Mint', 7.5: 'Near Mint+', 7: 'Near Mint', 6.5: 'EX-NM+', 6: 'EX-NM', 5: 'Excellent', 4: 'VG-EX', 3: 'Very Good', 2: 'Good', 1: 'Poor' },
    SGC: { 10.5: 'Pristine', 10: 'Gem Mint', 9.5: 'Mint+', 9: 'Mint', 8.5: 'NM-MT+', 8: 'NM-MT', 7.5: 'NM+', 7: 'Near Mint', 6.5: 'EX-NM+', 6: 'EX-NM', 5: 'Excellent', 4: 'VG-EX', 3: 'Very Good', 2: 'Good', 1: 'Poor' },
  };
  const label = (co, g) => LABELS[co][g] ?? LABELS[co][Math.floor(g)] ?? '';
  const show = g => (g >= 10.5 ? 10 : g);   // 10.5 means "the top 10 tier" (Pristine)

  // m = { front: analysis, back: analysis }, surface = answers, tcg = trading card game (not sports)
  function run(m, answers, tcg) {
    const sc = o => Object.values(o).map(v => v.score).filter(v => v != null);
    const cornerAll = [...sc(m.front.corners), ...sc(m.back.corners)];
    const edgeAll = [...sc(m.front.edges), ...sc(m.back.edges)];
    const corners = cornerAll.length ? Math.min(...cornerAll) : 10;
    const edges = edgeAll.length ? Math.min(...edgeAll) : 10;
    const surface = surfaceScore(answers);
    const cond = Math.min(corners, edges, surface);
    const fw = Math.max(worst(m.front.centering.lr), worst(m.front.centering.tb));
    const bw = Math.max(worst(m.back.centering.lr), worst(m.back.centering.tb));
    const allTen = cornerAll.every(v => v >= 10) && edgeAll.every(v => v >= 10) && surface >= 10;
    const out = {};

    // PSA: whole numbers only; a 9.5-level card can still be "virtually perfect"
    {
      let g = cond >= 9.5 ? 10 : Math.floor(cond);
      g = Math.max(1, Math.min(g, centeringCap('PSA', fw, bw, tcg)));
      out.PSA = { grade: g, label: label('PSA', g) };
    }
    // BGS: four subgrades; overall sits near the lowest one
    {
      const cen = centeringCap('BGS', fw, bw, tcg);
      const subs = { centering: cen, corners, edges, surface };
      const vals = Object.values(subs), low = Math.min(...vals), avg = vals.reduce((a, b) => a + b, 0) / 4;
      let g = Math.min(floorHalf(avg), low + 0.5);
      const tens = vals.filter(v => v >= 10).length;
      if (g >= 10 && !(tens >= 3 && low >= 9.5)) g = 9.5;
      const black = vals.every(v => v >= 10);
      out.BGS = { grade: g, label: black ? 'Pristine · Black Label' : label('BGS', g), subs };
    }
    // CGC: Pristine 10 needs 50/50 and flawless; Gem Mint 10 allows 55/45
    {
      const cap = centeringCap('CGC', fw, bw, tcg);
      let g = allTen && cap >= 10.5 ? 10.5 : cond >= 9.5 ? 10 : floorHalf(cond);
      g = Math.min(g, cap);
      out.CGC = { grade: show(g), label: label('CGC', g), top: g >= 10.5 };
    }
    // TAG: 1000-point score; no 9.5 between 9 and 10
    {
      let score = 1000;
      score -= Math.max(0, fw - 50) * 7 + Math.max(0, bw - 50) * 2.5;
      score -= (10 - corners) * 60 + (10 - edges) * 50 + (10 - surface) * 70;
      const cap = centeringCap('TAG', fw, bw, tcg);
      if (cap < 10) score = Math.min(score, 949);
      score = Math.max(100, Math.round(score));
      const g = score >= 990 ? 10.5 : score >= 950 ? 10 : score >= 900 ? 9 : Math.floor(score / 50) / 2;
      out.TAG = { grade: show(g), label: label('TAG', g), score, top: g >= 10.5 };
    }
    // SGC: Pristine 10 (gold label) allows ~55/45; Gem Mint 10 ~60/40
    {
      const cap = centeringCap('SGC', fw, bw, tcg);
      let g = allTen ? 10.5 : cond >= 9.5 ? 10 : floorHalf(cond);
      g = Math.min(g, cap);
      out.SGC = { grade: show(g), label: label('SGC', g), top: g >= 10.5 };
    }

    // what is holding it back, and where to send it
    const holds = [];
    if (fw > 55.5) holds.push(`front centering (${fw.toFixed(0)}/${(100 - fw).toFixed(0)}) is past the 55/45 most companies need for a 10`);
    else if (fw > 50.5) holds.push(`front centering (${fw.toFixed(0)}/${(100 - fw).toFixed(0)}) isn't a perfect 50/50, which the Pristine and Black Label tiers want`);
    if (corners < 10) holds.push('corner whitening');
    if (edges < 10) holds.push('edge wear');
    if (surface < 10) holds.push('the surface issues you marked');

    let best = 'PSA', why;
    if (cond < 8.5) { why = 'This card will likely grade 8 or lower. Grading usually isn\'t worth the fee at that level unless the card is valuable or vintage.'; }
    else if (fw > 55.5 && fw <= 60.5 && cond >= 9.5) { best = 'SGC'; why = 'The front centering rules out a 10 at PSA and TAG, but SGC\'s Gem Mint 10 allows about 60/40, so SGC gives it the best shot at a 10.'; }
    else if (out.PSA.grade === 10) { why = 'A strong 10 candidate. PSA has one 10 tier, so a not-quite-perfect centering won\'t hold it back, and PSA slabs resell for the most. TAG is a good pick if you want its detailed report, especially for cards you\'re keeping.'; }
    else { why = `Most likely a ${out.PSA.grade} at PSA. Worth grading if the card is valuable at that grade; check recent sales first.`; }
    return { companies: out, sub: { corners, edges, surface, fw, bw }, holds, best, why };
  }

  return { run, SURFACE };
})();
