/* SlabReady - page logic: uploads, analysis, results */
{
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const files = { front: null, back: null };
const cur = { front: null, back: null, m: null, src: {} };
const OUT_W = 1000;
let busy = false;

/* ---------- uploads ---------- */
function bindDrop(side, dropId, inputId) {
  const d = $(dropId), inp = $(inputId);
  const take = async f => {
    if (!f) return;
    showErr('');
    files[side] = null; ready();
    d.querySelector('img')?.remove(); d.querySelector('.tag')?.remove(); d.classList.remove('has');
    const t = document.createElement('span'); t.className = 'tag busy'; t.textContent = 'Loading…'; d.append(t);
    try {
      const blob = await normalize(f);
      files[side] = blob;
      const img = new Image(); img.alt = side + ' preview'; img.src = URL.createObjectURL(blob);
      t.className = 'tag'; t.textContent = '✓ ' + side; d.insertBefore(img, t); d.classList.add('has');
    } catch (e) {
      t.remove();
      const k = String(e?.kind || '').toUpperCase();
      showErr(`That ${k && k !== 'UNKNOWN' ? k + ' ' : ''}file couldn't be opened as a photo. Try exporting it as a JPG or PNG.`);
    }
    ready();
    if (files.front && files.back && !busy) grade();   // both in: start straight away
  };
  inp.addEventListener('change', () => take(inp.files[0]));
  d.addEventListener('dragover', e => { e.preventDefault(); d.classList.add('over'); });
  d.addEventListener('dragleave', () => d.classList.remove('over'));
  d.addEventListener('drop', e => { e.preventDefault(); d.classList.remove('over'); take(e.dataTransfer.files[0]); });
}
// card-type buttons (they drive the hidden <select id="type"> the rest of the code reads)
document.querySelectorAll('#chips button').forEach(b => b.addEventListener('click', () => {
  document.querySelectorAll('#chips button').forEach(x => x.setAttribute('aria-checked', x === b));
  $('type').value = b.dataset.v; $('type').dispatchEvent(new Event('change'));
}));
bindDrop('front', 'dFront', 'fFront');
bindDrop('back', 'dBack', 'fBack');

function ready() {
  const ok = files.front && files.back;
  $('go').disabled = !ok;
  $('go').textContent = busy ? 'Grading…' : ok ? 'Grade my card' : (files.front || files.back ? (files.front ? 'Now add the back' : 'Now add the front') : 'Add both photos');
}
function showErr(m) { const e = $('err'); e.textContent = m; e.style.display = m ? 'block' : 'none'; }

/* ---------- image helpers ---------- */
function loadImg(b) { return new Promise((res, rej) => { const i = new Image(); i.onload = () => res(i); i.onerror = rej; i.src = URL.createObjectURL(b); }); }
function scaled(img, max) {
  const s = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement('canvas'); c.width = Math.round(img.naturalWidth * s); c.height = Math.round(img.naturalHeight * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); return c;
}
function rotate(c, deg) {
  deg = ((deg % 360) + 360) % 360; if (!deg) return c;
  const o = document.createElement('canvas'), sw = deg % 180 !== 0;
  o.width = sw ? c.height : c.width; o.height = sw ? c.width : c.height;
  const g = o.getContext('2d'); g.translate(o.width / 2, o.height / 2); g.rotate(deg * Math.PI / 180); g.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}
// Pokémon card backs: the red half of the Poké Ball always goes on top
function pokeBackRot(c) {
  const d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height).data;
  let n = 0, sx = 0, sy = 0;
  for (let y = 0; y < c.height; y += 3) for (let x = 0; x < c.width; x += 3) {
    const i = (y * c.width + x) * 4, r = d[i], g = d[i + 1], b = d[i + 2];
    if (r > 140 && r > g * 1.8 && r > b * 1.8) { n++; sx += x; sy += y; }
  }
  if (n < 200) return null;
  const mx = sx / n - c.width / 2, my = sy / n - c.height / 2;
  if (c.width > c.height) return mx < 0 ? 90 : 270;
  return my > 0 ? 180 : 0;
}
const tick = () => new Promise(r => setTimeout(r, 20));
// trim a sliver off every side (0.6%) so the 3D card never shows table or mat along its edges
function tight(c, f = 0.006) {
  const dx = Math.round(c.width * f), dy = Math.round(c.height * f);
  const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
  o.getContext('2d').drawImage(c, dx, dy, c.width - 2 * dx, c.height - 2 * dy, 0, 0, o.width, o.height);
  return o;
}

/* ---------- grade ---------- */
async function prepare(side, blob, type) {
  const img = await loadImg(blob);
  const c = scaled(img, 2000);
  const found = CardFind.detect(c);
  if (!found) return null;
  let flat = CardFind.warp(c, found, -0.002, OUT_W);
  let rot = 0;
  if (side === 'back' && type === 'pokemon') { const r = pokeBackRot(flat); if (r !== null) rot = r; }
  if (!rot && flat.width > flat.height) rot = 90;
  const q = found.quad, cardPx = Math.min(Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]), Math.hypot(q[3][0] - q[0][0], q[3][1] - q[0][1])) / c.width * img.naturalWidth;
  const rq = refineQuad(c, q);
  const out = { src: c, quad: rq.map(p => p.slice()), detectedQuad: rq.map(p => p.slice()), rawQuad: q.map(p => p.slice()), rot, cardPx };
  straighten(out);
  return out;
}
// Tighten the card outline to the exact cut: trace each edge in a straightened copy with background
// around it, fit a straight line to it, and move the corners to where those lines meet.
function refineQuad(src, quad) {
  const len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let q = quad.map(p => p.slice());
  for (let pass = 0; pass < 2; pass++) {
    const landscape = (len(q[0], q[1]) + len(q[3], q[2])) > (len(q[0], q[3]) + len(q[1], q[2]));
    const mc = CardFind.warp(src, { quad: q, landscape }, MARGIN, 700);
    let r; try { r = Outline.run(mc, MARGIN); } catch (e) { return q; }
    const { cw, ch } = r.geom, W = mc.width, H = mc.height, k = 1 / (1 + 2 * MARGIN), cx0 = W * MARGIN * k, cy0 = H * MARGIN * k;
    // each side as a line through two points (margin-image px); sides that couldn't be traced stay where they were
    const line = (name) => {
      const sd = r.sides[name], fc = sd && sd.face, ok = fc && fc.spread < 0.12 && fc.used > 0.35;
      const off = t => ok ? fc.a + fc.b * t : 0;
      if (name === 'left') return [[cx0 + off(0), cy0], [cx0 + off(ch), cy0 + ch]];
      if (name === 'right') return [[cx0 + cw - off(0), cy0], [cx0 + cw - off(ch), cy0 + ch]];
      if (name === 'top') return [[cx0, cy0 + off(0)], [cx0 + cw, cy0 + off(cw)]];
      return [[cx0, cy0 + ch - off(0)], [cx0 + cw, cy0 + ch - off(cw)]];
    };
    const meet = (A, B) => {
      const [[x1, y1], [x2, y2]] = A, [[x3, y3], [x4, y4]] = B, den = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);
      const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / den;
      return [x1 + t * (x2 - x1), y1 + t * (y2 - y1)];
    };
    const L = line('left'), R = line('right'), T = line('top'), B = line('bottom');
    const corners = [meet(T, L), meet(T, R), meet(B, R), meet(B, L)];
    // margin-image px -> card share -> photo px (through the current outline)
    const nq = corners.map(([X, Y]) => CardFind.project(q, (X + 0.5) / W * (1 + 2 * MARGIN) - MARGIN, (Y + 0.5) / H * (1 + 2 * MARGIN) - MARGIN));
    const moved = Math.max(...nq.map((p, i) => len(p, q[i])));
    if (!nq.every(p => isFinite(p[0]) && isFinite(p[1])) || moved > len(q[0], q[1]) * 0.03) return q;   // refuse wild jumps
    q = nq;
    if (moved < 0.3) break;
  }
  return q;
}

// (re)build the straightened card and the version with a margin of background, from the photo + outline
const MARGIN = 0.05;
function straighten(o) {
  const q = o.quad, len = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const landscape = (len(q[0], q[1]) + len(q[3], q[2])) > (len(q[0], q[3]) + len(q[1], q[2]));
  const f = { quad: q, landscape };
  o.canvas = rotate(CardFind.warp(o.src, f, -0.002, OUT_W), o.rot);
  o.margin = rotate(CardFind.warp(o.src, f, MARGIN, OUT_W), o.rot);
  o.refM = null;
}

async function grade() {
  if (busy) return;
  busy = true;
  showErr('');
  $('go').disabled = true; ready();
  const st = $('status'), stT = $('stText'); st.classList.add('on');
  try {
    const type = $('type').value;
    stT.textContent = 'Finding the card edges…'; await tick();
    const [f, b] = [await prepare('front', files.front, type), await prepare('back', files.back, type)];
    if (!f || !b) {
      const which = !f && !b ? 'either photo' : !f ? 'the front photo' : 'the back photo';
      showErr(`Couldn't find the card's edges in ${which}. Take the card out of its sleeve, lay it on a plain background that contrasts with the border, and make sure all four corners are in the shot.`);
      return;
    }
    cur.src = { front: f, back: b }; cur.manual = {};
    cur.front = f.canvas; cur.back = b.canvas;
    stT.textContent = refChoice.front ? 'Lining your card up with the official picture…' : 'Measuring centering, corners and edges…'; await tick();
    await loadRefs(type); await tick();
    analyzeAll();
    stT.textContent = 'Running the light scan…'; await tick();
    renderScans();
    renderAll();
    $('form').style.display = 'none';
    $('results').classList.add('on');
    window.__movePicker('results');
    showTab('t-over');
    scrollTo({ top: 0 });
    countUp();
    view.reset();
  } catch (e) {
    console.error(e);
    showErr('Something went wrong while measuring. Try again with a clearer photo.');
  } finally {
    busy = false;
    st.classList.remove('on'); ready();
  }
}
$('go').addEventListener('click', grade);


/* ---------- card picker ---------- */
(() => {
  const q = $('refQ'), res = $('refRes'), msg = $('refMsg'), sel = $('refSel');
  const setMsg = t => { msg.textContent = t || ''; };
  function parse(text) {
    let t = text.trim().replace(/#/g, ' '), num = '';
    const m = t.match(/(?:^|\s)([A-Za-z]{0,5}\d+[a-z]?)(?:\s*\/\s*\w+)?\s*$/);
    if (m && /\d/.test(m[1])) { num = m[1]; t = t.slice(0, m.index).trim(); }
    return { name: t, num };
  }
  async function searchPTCG(name, num) {
    const parts = [];
    if (name) parts.push(`name:"${name.replace(/["\\]/g, '')}*"`);
    if (num) parts.push(`number:${num.replace(/^0+(?=\d)/, '')}`);
    const u = `https://api.pokemontcg.io/v2/cards?q=${encodeURIComponent(parts.join(' '))}&select=id,name,number,set,images&pageSize=30&orderBy=-set.releaseDate`;
    const r = await fetch(u); if (!r.ok) throw new Error(r.status);
    const j = await r.json();
    return (j.data || []).map(c => ({ label: `${c.name} · ${c.set?.name || ''} ${c.number}${c.set?.printedTotal ? '/' + c.set.printedTotal : ''}`, thumb: c.images?.small, url: c.images?.large }));
  }
  async function searchTCGdex(name, num) {
    const r = await fetch(`https://api.tcgdex.net/v2/en/cards?name=${encodeURIComponent(name)}`); if (!r.ok) throw new Error(r.status);
    let j = await r.json(); if (!Array.isArray(j)) j = [];
    if (num) j = j.filter(c => String(c.localId).replace(/^0+(?=\d)/, '').toLowerCase() === num.replace(/^0+(?=\d)/, '').toLowerCase());
    return j.filter(c => c.image).slice(0, 30).map(c => ({ label: `${c.name} · ${c.id}`, thumb: c.image + '/low.webp', url: c.image + '/high.png' }));
  }
  async function search() {
    const { name, num } = parse(q.value);
    if (!name && !num) { setMsg('Type the card name, and the number from the bottom corner if you can.'); return; }
    setMsg('Searching…'); res.innerHTML = '';
    let list = [];
    try { list = await searchPTCG(name, num); } catch (e) { }
    if (!list.length && name) { try { list = await searchTCGdex(name, num); } catch (e) { } }
    if (!list.length) { setMsg('No match found. Check the spelling, try just the name, or use your own picture below.'); return; }
    setMsg(list.length === 1 ? 'One match. Tap it to use it.' : `${list.length} matches. Tap yours (check the set and number).`);
    for (const it of list) {
      if (!it.url) continue;
      const b = document.createElement('button'); b.type = 'button';
      b.innerHTML = `<img alt="" loading="lazy" src="${esc(it.thumb || it.url)}"><span>${esc(it.label)}</span>`;
      b.addEventListener('click', () => choose({ url: it.url, label: it.label, thumb: it.thumb || it.url }));
      res.append(b);
    }
  }
  function show() {
    const c = refChoice.front;
    sel.hidden = !c;
    if (c) sel.innerHTML = `<img alt="" src="${esc(c.thumb)}"><div><b>Measuring against</b>${esc(c.label)}</div><button type="button" id="refClear">Remove</button>`;
    if (c) $('refClear').addEventListener('click', () => { refChoice.front = null; show(); rerun(); });
  }
  async function rerun() {
    if (!cur.m || !$('results').classList.contains('on')) return;
    setMsg(refChoice.front ? 'Lining your card up with the picture…' : '');
    await tick();
    try {
      await loadRefs($('type').value); await tick();
      analyzeAll(); renderAll();
      setMsg(refChoice.front ? (cur.m.front.centering.method === 'reference' ? 'Done. Centering now uses the official picture.' : "That picture didn't line up with your photo. Is it the same card and version?") : '');
    } catch (e) { console.error(e); setMsg('Something went wrong lining it up.'); }
  }
  function choose(c) { refChoice.front = c; res.innerHTML = ''; setMsg(''); show(); rerun(); }
  $('refGo').addEventListener('click', search);
  q.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); search(); } });
  $('refFile').addEventListener('change', e => {
    const f = e.target.files[0]; if (!f) return;
    const u = URL.createObjectURL(f);
    choose({ file: f, key: 'file:' + f.name + ':' + f.size + ':' + f.lastModified, label: f.name, thumb: u });
    e.target.value = '';
  });
  // the database only has Pokémon; for other card types, only your own picture
  const syncType = () => { $('rpSearch').style.display = $('type').value === 'pokemon' ? '' : 'none'; };
  $('type').addEventListener('change', syncType); document.querySelectorAll('#chips button').forEach(b => b.addEventListener('click', () => setTimeout(syncType)));
  syncType();
  // after grading, the picker moves into the Centering tab; back on the form for a new card
  window.__movePicker = where => { $(where === 'results' ? 'refHere' : 'refSlot').append($('refPick')); };
})();

/* ---------- tabs ---------- */
function showTab(id) {
  document.querySelectorAll('#tabs button').forEach(b => b.setAttribute('aria-selected', b.dataset.t === id));
  document.querySelectorAll('.pane').forEach(p => p.classList.toggle('on', p.id === id));
}
document.querySelectorAll('#tabs button').forEach(b => b.addEventListener('click', () => {
  showTab(b.dataset.t);
  const top = $('tabs').getBoundingClientRect().top + scrollY;
  if (scrollY > top) scrollTo({ top, behavior: 'smooth' });
}));

// the big grade counts up when results appear
function countUp() {
  const el = $('rBest'), target = parseFloat(el.textContent);
  if (!isFinite(target) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const half = target % 1 !== 0, t0 = performance.now(), dur = 700;
  const step = t => { const k = Math.max(0, Math.min(1, (t - t0) / dur)), v = target * (1 - Math.pow(1 - k, 3));
    el.textContent = k < 1 ? (half ? (Math.round(v * 2) / 2).toFixed(1) : Math.round(v)) : String(target); if (k < 1) requestAnimationFrame(step); };
  requestAnimationFrame(step);
}

function analyzeAll() {
  cur.m = {};
  for (const side of ['front', 'back']) {
    const a = Analyze.run(cur[side], { cardPx: cur.src[side].cardPx });
    let o = null;
    try { if (cur.src[side].margin) o = Outline.run(cur.src[side].margin, MARGIN); } catch (e) { console.warn(e); }
    a.outline = o;
    // corners and edges: the worse of the whitening check and the outline check
    const merge = (zone, os, scoreFn, flagFn) => {
      const osc = os ? scoreFn(os) : null;
      zone.outlineScore = osc; zone.outlineFlag = os ? flagFn(os) : false; zone.outlineMm = os && os.ok ? os.worst : null;
      zone.whiteScore = zone.score;
      zone.score = zone.score == null ? osc : osc == null ? zone.score : Math.min(zone.score, osc);
    };
    if (o) {
      for (const k of ['tl', 'tr', 'bl', 'br']) merge(a.corners[k], o.corners[k], Outline.cornerScore, Outline.flagCorner);
      for (const k of ['top', 'right', 'bottom', 'left']) merge(a.edges[k], o.sides[k], Outline.sideScore, Outline.flagSide);
    }
    // ---- centering ----
    // exact cut lines (the card's face edge) relative to the image edges; borders are measured from these
    const C = cur[side], edges = o ? Outline.edgesIn(o, C.width, C.height) : null;
    const cuts = {}; for (const k of ['L', 'R', 'T', 'B']) cuts[k] = edges && edges[k] ? edges[k](0.5) : 0;
    a.cuts = cuts;
    const c = a.centering;
    c.draw = { L: c.L, R: c.R, T: c.T, B: c.B };                     // where the lines sit in the image
    setBorders(c, { L: c.L - cuts.L, R: c.R - cuts.R, T: c.T - cuts.T, B: c.B - cuts.B });
    c.method = 'photo';
    // best: line the print up with an official image of the same card
    const ref = cur.ref?.[side];
    if (ref) {
      const S = cur.src[side];
      if (!S.refM || S.refM.ref !== ref) { try { S.refM = { ref, m: RefMatch.measure(C, ref, edges) }; } catch (e) { console.warn(e); S.refM = { ref, m: null }; } }
      const m = S.refM.m;
      if (m && m.score >= 0.45) {
        Object.assign(c, { conf: m.score >= 0.6 ? 1 : 0.6, tiltDeg: m.tiltDeg, method: 'reference', score: m.score });
        c.draw = { L: m.L + cuts.L, R: m.R + cuts.R, T: m.T + cuts.T, B: m.B + cuts.B };
        setBorders(c, { L: m.L, R: m.R, T: m.T, B: m.B });
      } else c.refFailed = true;
    }
    a.autoCentering = { ...c, draw: { ...c.draw } };
    // border lines the person set by hand win over the automatic ones (given as distances from the image edges)
    const mc = cur.manual?.[side];
    if (mc) {
      c.draw = { ...mc }; setBorders(c, { L: mc.L - cuts.L, R: mc.R - cuts.R, T: mc.T - cuts.T, B: mc.B - cuts.B });
      Object.assign(c, { conf: 1, manual: true });
    }
    cur.m[side] = a;
  }
}
function setBorders(c, v) {
  const pct = (a, b) => [Math.round(a / (a + b) * 1000) / 10, Math.round(b / (a + b) * 1000) / 10];
  Object.assign(c, { L: v.L, R: v.R, T: v.T, B: v.B, lr: pct(v.L, v.R), tb: pct(v.T, v.B) });
}

/* ---------- reference images (official card pictures) ---------- */
const refChoice = { front: null };        // { url, label } picked by the person, or { file }
const refCache = new Map();
function loadImage(src, cors) {
  return new Promise((res, rej) => { const i = new Image(); if (cors) i.crossOrigin = 'anonymous'; i.onload = () => res(i); i.onerror = () => rej(new Error('load')); i.src = src; });
}
async function prepRef(choice) {
  const key = choice.url || choice.key;
  if (refCache.has(key)) return refCache.get(key);
  let img;
  if (choice.file) { const u = URL.createObjectURL(choice.file); try { img = await loadImage(u, false); } finally { setTimeout(() => URL.revokeObjectURL(u), 1000); } }
  else img = await loadImage(choice.url, true);
  const r = RefMatch.prepare(img);
  if (!r.ok) throw new Error('frame');
  refCache.set(key, r); return r;
}
// standard Pokémon back: bundled picture, frame lines measured once by hand-checked detection
async function backRef() {
  if (refCache.has('back')) return refCache.get('back');
  const img = await loadImage('refback.jpg', false);
  const c = document.createElement('canvas'); c.width = img.naturalWidth; c.height = img.naturalHeight; c.getContext('2d').drawImage(img, 0, 0);
  const k = c.width / 1000;
  const r = { canvas: c, frame: { L: 43.37 * k, R: 46.84 * k, T: 51.90 * k, B: 48.03 * k }, ok: true };
  refCache.set('back', r); return r;
}
async function loadRefs(type) {
  cur.ref = { front: null, back: null }; cur.refErr = null;
  if (refChoice.front) { try { cur.ref.front = await prepRef(refChoice.front); } catch (e) { cur.refErr = 'The card picture couldn\'t be loaded, so centering was measured from your photo alone.'; } }
  if (type === 'pokemon') { try { cur.ref.back = await backRef(); } catch (e) { } }
}
const answers = () => ({});   // surface isn't measured from photos; the light scan is there for the visitor to look over

/* ---------- render ---------- */
const CO = ['PSA', 'BGS', 'CGC', 'TAG', 'SGC'];
const tone = s => s == null ? 'p-na' : s >= 9.5 ? 'p-ok' : s >= 8.5 ? 'p-warn' : 'p-bad';
const fmt = s => s == null ? 'Hard to judge' : String(s);
const TYPE_NAMES = { sports: 'Sports card', pokemon: 'Pokémon card', tcg: 'Trading card game card', nonsport: 'Non-sport card' };

function renderGrades() {
  const type = $('type').value, tcg = type === 'pokemon' || type === 'tcg';
  const r = Grade.run(cur.m, answers(), tcg);
  const C = r.companies;
  $('rMeta').textContent = TYPE_NAMES[type] + ' · measured from your photos';
  $('rBestCo').textContent = r.best + ' · best bet';
  $('rBest').textContent = C[r.best].grade;
  $('rBestLbl').textContent = C[r.best].label;
  $('rRec').innerHTML = '<b>Recommendation</b>' + esc(r.why);
  const iss = [...new Set([...cur.m.front.quality, ...cur.m.back.quality])];
  const lowConf = Math.min(cur.m.front.centering.conf, cur.m.back.centering.conf) < 0.2;
  if (lowConf) iss.push('The border on one side was hard to find, so centering is less certain. Check the yellow lines in the centering section.');
  $('rPq').textContent = iss.length ? 'Photo notes: ' + iss.join(' ') : '';

  $('cos').innerHTML = CO.map(k => {
    const g = C[k];
    let extra = '';
    if (k === 'BGS') extra = `<div class="subs">${[['centering', 'Cent.'], ['corners', 'Corn.'], ['edges', 'Edges'], ['surface', 'Surf.']].map(([s, n]) => `<span><b>${s === 'surface' ? '?' : g.subs[s]}</b>${n}</span>`).join('')}</div>`;
    if (k === 'TAG') extra = `<div class="rng">Estimated score ${g.score} / 1000${g.score >= 950 ? '' : ` · ${950 - g.score} short of a 10`}</div>`;
    const note = {
      PSA: 'One 10 tier. Allows about 55/45 front centering.',
      BGS: 'Pristine needs 50/50; Black Label needs four 10 subgrades.',
      CGC: 'Pristine needs 50/50 and a flawless card; Gem Mint allows 55/45.',
      TAG: 'Scored from imaging. No 9.5: a card below 950 is a 9.',
      SGC: 'Pristine allows about 55/45; Gem Mint about 60/40.',
    }[k];
    return `<article class="co${k === r.best ? ' top' : ''}"><header><h3>${k}</h3>${k === r.best ? '<span class="best-tag">Best bet</span>' : ''}</header>
      <div class="body"><div class="gl2"><span class="g">${g.grade}</span><span class="lbl">${esc(g.label)}</span></div>${extra}<div class="rng">${note}</div></div></article>`;
  }).join('');
  $('holds').textContent = (r.holds.length ? 'Holding it back: ' + r.holds.join('; ') + '. ' : 'Nothing measurable is holding it back. ') + 'These grades assume a clean surface: look over the light scan and your card under a lamp, since a scratch or dent would lower them.';
}

function renderAll() {
  renderGrades();
  cur.view = { front: tight(cur.front), back: tight(cur.back) };
  $('vFront').src = cur.view.front.toDataURL('image/jpeg', 0.9);
  $('vBack').src = cur.view.back.toDataURL('image/jpeg', 0.9);

  // centering: card thumbnail with the measured border lines
  const type = $('type').value, tcg = type === 'pokemon' || type === 'tcg';
  $('cent').innerHTML = '';
  for (const side of ['front', 'back']) {
    const c = cur.m[side].centering, src = cur[side];
    const box = document.createElement('div'); box.className = 'panel cbox';
    const w = Math.max(c.lr[0], c.lr[1], c.tb[0], c.tb[1]);
    box.innerHTML = `<h3>${side}<span class="muted" style="font-size:16px">worst ${Math.round(w)}/${100 - Math.round(w)}</span></h3>`;
    const cv = document.createElement('canvas'); cv.width = 500; cv.height = Math.round(500 * src.height / src.width); cv.className = 'cimg';
    const g = cv.getContext('2d'); g.drawImage(src, 0, 0, cv.width, cv.height);
    const k = cv.width / src.width;
    const D = c.draw || c;
    const lines = [[D.L * k, 0, D.L * k, cv.height], [cv.width - D.R * k, 0, cv.width - D.R * k, cv.height], [0, D.T * k, cv.width, D.T * k], [0, cv.height - D.B * k, cv.width, cv.height - D.B * k]];
    // dark outline under a bright line, so it shows on silver, white and dark borders alike
    for (const [col, lw, dash] of [['rgba(0,0,0,.85)', 4, []], ['#ffcb05', 2, [7, 4]]]) {
      g.strokeStyle = col; g.lineWidth = lw; g.setLineDash(dash);
      lines.forEach(([a, b, x, y]) => { g.beginPath(); g.moveTo(a, b); g.lineTo(x, y); g.stroke(); });
    }
    box.append(cv);
    const rat = (name, p) => { const d = document.createElement('div'); d.className = 'rat'; d.innerHTML = `<h4>${name}<b>${Math.round(p[0])}/${Math.round(p[1])}</b></h4><div class="rbar"><i style="width:${Math.min(100, p[0])}%"></i><s></s></div>`; return d; };
    box.append(rat('Left / right', c.lr), rat('Top / bottom', c.tb));
    $('cent').append(box);
  }
  const fw = Math.max(...cur.m.front.centering.lr, ...cur.m.front.centering.tb), bw = Math.max(...cur.m.back.centering.lr, ...cur.m.back.centering.tb);
  const capLbl = (co, v) => v >= 10.5 ? 'Pristine 10' : co === 'BGS' && v >= 10 ? 'Pristine 10' : String(v);
  $('capTable').innerHTML = `<thead><tr><th>Company</th><th>Front limit for a 10</th><th>Best grade this centering allows</th></tr></thead><tbody>` +
    [['PSA', '55/45'], ['BGS', '50/50 (Pristine), 55/45 (9.5)'], ['CGC', '50/50 (Pristine), 55/45 (Gem Mint)'], ['TAG', '~55/45'], ['SGC', '~55/45 (Pristine), ~60/40 (Gem Mint)']]
      .map(([k, lim]) => { const v = capFor(k, fw, bw, tcg); return `<tr><td><b>${k}</b></td><td>${lim}</td><td><span class="pill ${v >= 10 ? 'p-ok' : v >= 9 ? 'p-warn' : 'p-bad'}">${capLbl(k, v)}</span></td></tr>`; }).join('') + '</tbody>';

  {
    const notes = [], cap = w => w[0].toUpperCase() + w.slice(1);
    for (const sd of ['front', 'back']) {
      const c = cur.m[sd].centering;
      if (c.manual) notes.push(`${cap(sd)}: using the border lines you set.`);
      else if (c.method === 'reference') notes.push(`${cap(sd)}: measured against ${sd === 'back' ? 'the standard card back' : 'the official picture of this card'} (${Math.round(c.score * 100)}% match).`);
      else if (c.refFailed) notes.push(`${cap(sd)}: the card picture didn't line up with your photo (is it the same card and version?), so the border was found from the photo alone.`);
      else if (c.conf < 0.35) notes.push(`${cap(sd)}: one border was hard to find. Check the dashed lines and use Adjust border lines if they're off.`);
      if (!c.manual && Math.abs(c.tiltDeg || 0) > 0.35) notes.push(`${cap(sd)}: the print looks tilted about ${Math.abs(c.tiltDeg).toFixed(1)}° against the card's edges (a slight diamond cut). Graders can mark centering down for this.`);
    }
    if (cur.refErr) notes.push(cur.refErr);
    $('centNote').textContent = notes.join(' ');
  }
  drawCorners();
  drawProblemMap();

  // edges table
  $('edges').innerHTML = `<thead><tr><th>Side</th><th>Edge</th><th>Score</th><th>Notes</th></tr></thead><tbody>` +
    ['front', 'back'].flatMap(s => ['top', 'right', 'bottom', 'left'].map(e => {
      const d = cur.m[s].edges[e];
      const parts = [];
      if (d.whiteScore == null) parts.push(d.light ? 'Light or silver border hides whitening' : 'Whitening not checked');
      else parts.push(d.whiteScore >= 10 ? (d.foil ? 'No flecks (foil border, lower confidence)' : 'No white flecks') : d.whiteScore >= 9.5 ? 'A few white flecks' : 'Whitening along the edge');
      if (d.outlineMm != null) parts.push(d.outlineScore < 10 ? `Chip or notch (about ${d.outlineMm.toFixed(1)} mm)` : d.outlineFlag ? `Possible small ding (about ${d.outlineMm.toFixed(1)} mm)` : 'Straight, clean cut');
      const note = parts.join(' · ');
      return `<tr><td>${s[0].toUpperCase() + s.slice(1)}</td><td>${e[0].toUpperCase() + e.slice(1)}</td><td><span class="pill ${tone(d.score)}">${fmt(d.score)}</span></td><td>${note}</td></tr>`;
    })).join('') + '</tbody>';
}
function capFor(co, fw, bw, tcg) {
  // mirror of Grade's centering caps, for the table
  const step = (w, list, floor) => { for (const [lim, g] of list) if (w <= lim) return g; return floor; };
  switch (co) {
    case 'PSA': return Math.min(step(fw, [[55.5, 10], [60.5, 9], [65.5, 8], [70.5, 7], [80.5, 6]], 5), step(bw, [[75.5, 10], [90.5, 9]], 8));
    case 'BGS': return Math.min(step(fw, [[50.5, 10], [55.5, 9.5], [60.5, 9], [65.5, 8.5], [70.5, 8]], 7), step(bw, [[55.5, 10], [60.5, 9.5], [80.5, 9]], 8.5));
    case 'CGC': return Math.min(step(fw, [[50.5, 10.5], [55.5, 10], [60.5, 9], [65.5, 8], [70.5, 7]], 6), step(bw, [[75.5, 10.5], [90.5, 9]], 8));
    case 'TAG': return Math.min(step(fw, [[55.5, 10], [60.5, 9], [65.5, 8]], 7), step(bw, [[tcg ? 65.5 : 70.5, 10], [90.5, 9]], 8));
    case 'SGC': return Math.min(step(fw, [[55.5, 10.5], [60.5, 10], [65.5, 9], [70.5, 8]], 7), step(bw, [[75.5, 10.5], [90.5, 9]], 8));
  }
}

function drawCorners() {
  const names = { tl: 'Top left', tr: 'Top right', bl: 'Bottom left', br: 'Bottom right' };
  for (const side of ['front', 'back']) {
    const el = $(side === 'front' ? 'cFront' : 'cBack'), src = cur[side], m = cur.m[side];
    el.innerHTML = '';
    const W = src.width, H = src.height, S = Math.round(W * 0.2);
    const sd = src.getContext('2d').getImageData(0, 0, W, H);
    for (const k of Object.keys(names)) {
      const d = m.corners[k];
      const box = document.createElement('div'); box.className = 'cn';
      const cv = document.createElement('canvas'); cv.width = cv.height = S;
      const x0 = k[1] === 'l' ? 0 : W - S, y0 = k[0] === 't' ? 0 : H - S;
      const id = new ImageData(S, S);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const p = (y0 + y) * W + x0 + x, i = p * 4, o = (y * S + x) * 4;
        if (m.mask[p]) { id.data[o] = 255; id.data[o + 1] = 30; id.data[o + 2] = 30; }
        else { id.data[o] = sd.data[i]; id.data[o + 1] = sd.data[i + 1]; id.data[o + 2] = sd.data[i + 2]; }
        id.data[o + 3] = 255;
      }
      cv.getContext('2d').putImageData(id, 0, 0);
      const info = document.createElement('div');
      const parts = [];
      if (d.whiteScore == null) parts.push(d.light ? 'Light border hides whitening' : 'Whitening not checked');
      else parts.push(d.whiteScore >= 10 ? (d.foil ? 'No whitening (foil, lower confidence)' : 'No whitening') : d.whiteScore >= 9.5 ? 'Tiny touch of white' : d.whiteScore >= 8.5 ? 'Some whitening' : 'Clear whitening');
      if (d.outlineMm != null) parts.push(d.outlineScore < 10 ? `Shape: chipped or worn (about ${d.outlineMm.toFixed(1)} mm)` : d.outlineFlag ? `Shape: possible ding (about ${d.outlineMm.toFixed(1)} mm), check with the magnifier` : 'Shape: crisp');
      else parts.push('Shape: hard to judge from this photo');
      const note = parts.join(' · ');
      info.innerHTML = `<b>${names[k]}<span class="pill ${tone(d.score)}">${d.score == null ? '?' : d.score}</span></b><span>${note}</span>`;
      box.append(cv, info); el.append(box);
    }
  }
}


/* ---------- problem map: everything found, marked on the card ---------- */
function where(x, y, W, H) {
  const v = y < H / 3 ? 'top' : y > H * 2 / 3 ? 'bottom' : 'middle', h = x < W / 3 ? 'left' : x > W * 2 / 3 ? 'right' : 'center';
  return v === 'middle' && h === 'center' ? 'center' : v === 'middle' ? h + ' side' : v + (h === 'center' ? '' : '-' + h);
}
function drawProblemMap() {
  const el = $('pmap'), list = $('finds'); el.innerHTML = ''; list.innerHTML = '';
  const items = [];
  for (const side of ['front', 'back']) {
    const src = cur[side], m = cur.m[side], S = m.surface, W = src.width, H = src.height;
    const cv = document.createElement('canvas'); cv.width = W; cv.height = H;
    const g = cv.getContext('2d'); g.drawImage(src, 0, 0);
    // grey hatching over areas too busy to check
    const pat = document.createElement('canvas'); pat.width = pat.height = 12;
    const pg = pat.getContext('2d'); pg.strokeStyle = 'rgba(30,32,38,.28)'; pg.lineWidth = 2; pg.beginPath(); pg.moveTo(0, 12); pg.lineTo(12, 0); pg.stroke();
    g.fillStyle = g.createPattern(pat, 'repeat');
    const margin = Math.round(W * 0.015);
    for (let by = 0; by < S.bh; by++) for (let bx = 0; bx < S.bw; bx++) {
      if (S.ok[by * S.bw + bx]) continue;
      const x = bx * S.B, y = by * S.B; if (x < margin || y < margin || x > W - margin || y > H - margin) continue;
      g.fillRect(x, y, S.B, S.B);
    }
    g.fillStyle = 'rgba(255,255,255,.12)'; // soften so the card still reads
    // red: whitening (thickened so it shows at this size)
    g.fillStyle = '#ff2020';
    for (let p = 0; p < m.mask.length; p++) if (m.mask[p]) g.fillRect(p % W - 1, ((p / W) | 0) - 1, 3, 3);
    // orange circles: possible scratches and spots
    g.lineWidth = 5;
    for (const k of S.marks) {
      g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(k.x, k.y, k.r + 2, 0, 7); g.stroke();
      g.strokeStyle = '#ff8a00'; g.lineWidth = 4; g.beginPath(); g.arc(k.x, k.y, k.r, 0, 7); g.stroke(); g.lineWidth = 5;
    }
    // outline problems: circle the corner, or the spot along the edge (red = clear chip, orange = possible ding)
    const cpos = { tl: [0, 0], tr: [W, 0], bl: [0, H], br: [W, H] };
    for (const [k, v] of Object.entries(m.corners)) if ((v.outlineScore != null && v.outlineScore < 10) || v.outlineFlag) {
      const [x, y] = cpos[k], r = W * 0.075, cx = x ? x - r * 0.55 : r * 0.55, cy = y ? y - r * 0.55 : r * 0.55;
      g.lineWidth = 9; g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
      g.lineWidth = 6; g.strokeStyle = v.outlineScore < 10 ? '#ff2020' : '#ff8a00'; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
    }
    for (const [k, v] of Object.entries(m.outline?.sides || {})) if (v && v.ok && v.dents) for (const dn of v.dents) {
      if (dn.depth < 0.5) continue;
      const r = W * 0.05, [x, y] = k === 'top' ? [dn.at * W, r * 0.6] : k === 'bottom' ? [dn.at * W, H - r * 0.6] : k === 'left' ? [r * 0.6, dn.at * H] : [W - r * 0.6, dn.at * H];
      g.lineWidth = 9; g.strokeStyle = 'rgba(0,0,0,.6)'; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
      g.lineWidth = 6; g.strokeStyle = dn.depth >= 0.9 ? '#ff2020' : '#ff8a00'; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke();
    }
    const box = document.createElement('div'); box.className = 'pm';
    const nMarks = S.marks.length, nWhite = Object.values(m.corners).concat(Object.values(m.edges)).filter(v => (v.whiteScore != null && v.whiteScore < 10) || (v.outlineScore != null && v.outlineScore < 10) || v.outlineFlag).length;
    box.innerHTML = `<h3>${side}<span class="pill ${nMarks + nWhite ? 'p-warn' : 'p-ok'}">${nMarks + nWhite ? (nMarks + nWhite) + ' found' : 'Nothing found'}</span></h3>`;
    const b = document.createElement('button'); b.setAttribute('aria-label', 'Open the ' + side + ' problem map full screen');
    const url = cv.toDataURL('image/jpeg', 0.9);
    b.addEventListener('click', () => lightbox.open(url, side[0].toUpperCase() + side.slice(1) + ' · problem map'));
    b.append(cv); box.append(b);
    const pct = Math.round(S.checked * 100);
    const note = document.createElement('p'); note.className = 'muted'; note.style.cssText = 'font-size:13px;margin:0;text-align:center';
    note.textContent = `${pct}% of this side was smooth enough to check for scratches.`;
    box.append(note); el.append(box);

    const names = { tl: 'top-left corner', tr: 'top-right corner', bl: 'bottom-left corner', br: 'bottom-right corner', top: 'top edge', bottom: 'bottom edge', left: 'left edge', right: 'right edge' };
    for (const [k, v] of [...Object.entries(m.corners), ...Object.entries(m.edges)]) {
      if (v.whiteScore != null && v.whiteScore < 10) items.push([side, `Whitening on the ${names[k]} (scores ${v.whiteScore}).`]);
      if (v.outlineScore != null && v.outlineScore < 10) items.push([side, `Chip or wear on the ${names[k]}: the outline is missing about ${v.outlineMm.toFixed(1)} mm (scores ${v.outlineScore}).`]);
      else if (v.outlineFlag) items.push([side, `Possible small ding on the ${names[k]} (about ${v.outlineMm.toFixed(1)} mm). Could be a shadow; check it with the magnifier.`]);
    }
    for (const k of S.marks) items.push([side, k.kind === 'scratch' ? `Possible scratch or scuff line near the ${where(k.x, k.y, W, H)}. Tilt the card under a lamp to confirm.` : `Possible spot, dent or speck near the ${where(k.x, k.y, W, H)}. Could be dust or a highlight in the printed art: compare with the card, wipe it and check again.`]);
  }
  list.innerHTML = items.length ? items.map(([s, t]) => `<li><b>${s}</b><span>${esc(t)}</span></li>`).join('') : '<li><b>All clear</b><span>No whitening, scratches or spots found in the areas that could be checked.</span></li>';
}

function renderScans() {
  const el = $('scans'); el.innerHTML = '';
  if (!lightScan) { el.innerHTML = '<p class="muted">Your browser can\'t run the light scan (WebGL is off). Check the surface under a real lamp instead.</p>'; return; }
  const lbl = { scratch: 'Scratch finder', rakeLeft: 'Low light from the left', rakeTop: 'Low light from the top' };
  for (const [side, kind] of [['front', 'scratch'], ['front', 'rakeLeft'], ['front', 'rakeTop'], ['back', 'scratch'], ['back', 'rakeLeft']]) {
    try {
      const c = lightScan(cur[side], kind), url = c.toDataURL('image/jpeg', 0.9);
      const f = document.createElement('figure'), b = document.createElement('button'), im = new Image(), cap = document.createElement('figcaption');
      im.src = url; im.alt = side + ' · ' + lbl[kind];
      const title = side[0].toUpperCase() + side.slice(1) + ' · ' + lbl[kind];
      b.append(im); b.setAttribute('aria-label', 'Open ' + title + ' full screen');
      b.addEventListener('click', () => lightbox.open(url, title));
      cap.textContent = side + ' · ' + lbl[kind]; f.append(b, cap); el.append(f);
    } catch {}
  }
}

/* ---------- full-screen image viewer with zoom and pan ---------- */
const lightbox = (() => {
  const box = $('lbx'), stage = $('lbxStage'), img = $('lbxImg');
  let z = 1, x = 0, y = 0, fitZ = 1, last = null;
  const pts = new Map(); let pinch = null;
  const apply = () => { img.style.transform = `translate(${x}px,${y}px) scale(${z})`; };
  function fit() {
    const W = stage.clientWidth, H = stage.clientHeight, iw = img.naturalWidth, ih = img.naturalHeight;
    fitZ = Math.min(W / iw, H / ih); z = fitZ; x = (W - iw * z) / 2; y = (H - ih * z) / 2; apply();
  }
  function zoomAt(f, cx, cy) {
    const nz = Math.min(fitZ * 8, Math.max(fitZ, z * f));
    x = cx - (cx - x) * nz / z; y = cy - (cy - y) * nz / z; z = nz; apply();
  }
  const center = () => [stage.clientWidth / 2, stage.clientHeight / 2];
  function open(src, title) {
    $('lbxCap').textContent = title; box.hidden = false; document.body.style.overflow = 'hidden';
    img.onload = fit; img.src = src; if (img.complete) fit();
    $('lbxClose').focus();
  }
  function close() { box.hidden = true; document.body.style.overflow = ''; }
  $('lbxClose').addEventListener('click', close);
  $('lbxFit').addEventListener('click', fit);
  $('lbxIn').addEventListener('click', () => zoomAt(1.5, ...center()));
  $('lbxOut').addEventListener('click', () => zoomAt(1 / 1.5, ...center()));
  addEventListener('keydown', e => { if (!box.hidden && e.key === 'Escape') close(); });
  addEventListener('resize', () => { if (!box.hidden) fit(); });
  stage.addEventListener('wheel', e => { e.preventDefault(); const r = stage.getBoundingClientRect(); zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  stage.addEventListener('dblclick', e => { const r = stage.getBoundingClientRect(); zoomAt(z > fitZ * 1.5 ? 0.01 : 2.5, e.clientX - r.left, e.clientY - r.top); });
  stage.addEventListener('pointerdown', e => { stage.setPointerCapture(e.pointerId); pts.set(e.pointerId, [e.clientX, e.clientY]); last = [e.clientX, e.clientY]; });
  stage.addEventListener('pointermove', e => {
    if (!pts.has(e.pointerId)) return;
    pts.set(e.pointerId, [e.clientX, e.clientY]);
    if (pts.size === 2) {
      const [a, b] = [...pts.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]), r = stage.getBoundingClientRect();
      if (pinch) zoomAt(d / pinch, (a[0] + b[0]) / 2 - r.left, (a[1] + b[1]) / 2 - r.top);
      pinch = d; return;
    }
    x += e.clientX - last[0]; y += e.clientY - last[1]; last = [e.clientX, e.clientY]; apply();
  });
  const up = e => { pts.delete(e.pointerId); pinch = null; const p = [...pts.values()][0]; if (p) last = p; };
  stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
  return { open };
})();

$('type').addEventListener('change', () => { if (cur.m) renderAll(); });

$('again').addEventListener('click', () => {
  $('results').classList.remove('on'); $('form').style.display = '';
  files.front = files.back = null; cur.m = null;
  window.__movePicker('form'); refChoice.front = null; $('refSel').hidden = true; $('refRes').innerHTML = ''; $('refQ').value = ''; $('refMsg').textContent = '';
  for (const id of ['dFront', 'dBack']) { $(id).querySelector('img')?.remove(); $(id).querySelector('.tag')?.remove(); $(id).classList.remove('has'); }
  $('fFront').value = $('fBack').value = '';
  showErr(''); ready(); scrollTo({ top: 0, behavior: 'smooth' });
});


/* ---------- fix-it tools: drag the card outline or the border lines ---------- */
const editor = (() => {
  const box = $('ed'), stage = $('edStage'), cv = $('edCv'), g = cv.getContext('2d'), lp = $('edLoupe'), lg = lp.getContext('2d');
  let mode = null, side = 'front', work = {}, drag = null, view = { k: 1, ox: 0, oy: 0 };
  const HANDLE = 22;

  function fit(w, h) {
    const W = stage.clientWidth - 16, H = stage.clientHeight - 16, k = Math.min(W / w, H / h, 2);
    cv.width = Math.round(w * k); cv.height = Math.round(h * k); view.k = k;
  }
  function draw() {
    if (mode === 'outline') {
      const src = cur.src[side].src, q = work[side];
      fit(src.width, src.height);
      g.drawImage(src, 0, 0, cv.width, cv.height);
      g.lineWidth = 2; g.strokeStyle = '#ffcb05'; g.beginPath();
      q.forEach(([x, y], i) => i ? g.lineTo(x * view.k, y * view.k) : g.moveTo(x * view.k, y * view.k)); g.closePath(); g.stroke();
      q.forEach(([x, y], i) => { g.fillStyle = drag === i ? '#ffcb05' : 'rgba(255,203,5,.25)'; g.strokeStyle = '#ffcb05'; g.lineWidth = 3; g.beginPath(); g.arc(x * view.k, y * view.k, HANDLE * 0.6, 0, 7); g.fill(); g.stroke(); });
    } else {
      const src = cur[side], L = work[side];
      fit(src.width, src.height);
      g.drawImage(src, 0, 0, cv.width, cv.height);
      const k = view.k, W = cv.width, H = cv.height;
      const lines = { L: [L.L * k, 0, L.L * k, H], R: [W - L.R * k, 0, W - L.R * k, H], T: [0, L.T * k, W, L.T * k], B: [0, H - L.B * k, W, H - L.B * k] };
      for (const [name, [a, b, c, d]] of Object.entries(lines)) {
        g.strokeStyle = 'rgba(0,0,0,.8)'; g.lineWidth = 5; g.setLineDash([]); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke();
        g.strokeStyle = drag === name ? '#fff' : '#ffcb05'; g.lineWidth = 2; g.setLineDash([8, 5]); g.beginPath(); g.moveTo(a, b); g.lineTo(c, d); g.stroke();
      }
      g.setLineDash([]);
      const pct = (a, b) => `${Math.round(a / (a + b) * 100)}/${100 - Math.round(a / (a + b) * 100)}`, cu = cur.m[side].cuts || { L: 0, R: 0, T: 0, B: 0 };
      $('edTitle').textContent = `Border lines · ${side} · L/R ${pct(L.L - cu.L, L.R - cu.R)} · T/B ${pct(L.T - cu.T, L.B - cu.B)}`;
    }
  }
  // magnified view of what's under your finger, shown away from it
  function loupe(cx, cy) {
    const src = mode === 'outline' ? cur.src[side].src : cur[side];
    const z = 4, S = lp.width, x = cx / view.k, y = cy / view.k, half = S / 2 / z;
    lg.fillStyle = '#000'; lg.fillRect(0, 0, S, S);
    lg.drawImage(src, x - half, y - half, half * 2, half * 2, 0, 0, S, S);
    lg.strokeStyle = '#ffcb05'; lg.lineWidth = 1; lg.beginPath(); lg.moveTo(S / 2 - 10, S / 2); lg.lineTo(S / 2 + 10, S / 2); lg.moveTo(S / 2, S / 2 - 10); lg.lineTo(S / 2, S / 2 + 10); lg.stroke();
    const r = stage.getBoundingClientRect(), cr = cv.getBoundingClientRect();
    lp.style.left = ((cr.left - r.left + cx) < r.width / 2 ? r.width - 184 : 12) + 'px';
    lp.hidden = false;
  }
  const pos = e => { const r = cv.getBoundingClientRect(); return [(e.clientX - r.left) * cv.width / r.width, (e.clientY - r.top) * cv.height / r.height]; };
  cv.addEventListener('pointerdown', e => {
    const [x, y] = pos(e);
    if (mode === 'outline') {
      let best = -1, bd = 1e9; work[side].forEach(([qx, qy], i) => { const d2 = Math.hypot(qx * view.k - x, qy * view.k - y); if (d2 < bd) { bd = d2; best = i; } });
      if (bd < HANDLE * 2.2) drag = best;
    } else {
      const L = work[side], k = view.k, W = cv.width, H = cv.height;
      const d = { L: Math.abs(x - L.L * k), R: Math.abs(x - (W - L.R * k)), T: Math.abs(y - L.T * k), B: Math.abs(y - (H - L.B * k)) };
      const best = Object.entries(d).sort((a, b) => a[1] - b[1])[0];
      if (best[1] < 30) drag = best[0];
    }
    if (drag !== null) { cv.setPointerCapture(e.pointerId); loupe(x, y); draw(); }
  });
  cv.addEventListener('pointermove', e => {
    if (drag === null) return;
    const [x, y] = pos(e);
    if (mode === 'outline') { const src = cur.src[side].src; work[side][drag] = [Math.max(0, Math.min(src.width, x / view.k)), Math.max(0, Math.min(src.height, y / view.k))]; }
    else {
      const L = work[side], k = view.k, W = cv.width, H = cv.height, lim = v => Math.max(2, Math.min(cur[side].width * 0.3, v));
      if (drag === 'L') L.L = lim(x / k); if (drag === 'R') L.R = lim((W - x) / k); if (drag === 'T') L.T = lim(y / k); if (drag === 'B') L.B = lim((H - y) / k);
    }
    loupe(x, y); draw();
  });
  const end = () => { drag = null; lp.hidden = true; draw(); };
  cv.addEventListener('pointerup', end); cv.addEventListener('pointercancel', end);

  function setSide(s2) { side = s2; $('edF').setAttribute('aria-pressed', s2 === 'front'); $('edB').setAttribute('aria-pressed', s2 === 'back'); draw(); }
  function open(m) {
    mode = m; work = {};
    for (const s2 of ['front', 'back']) {
      if (m === 'outline') work[s2] = cur.src[s2].quad.map(p => p.slice());
      else { const D = cur.m[s2].centering.draw; work[s2] = { L: D.L, R: D.R, T: D.T, B: D.B }; }
    }
    $('edTitle').textContent = m === 'outline' ? 'Fix card outline' : 'Adjust border lines';
    $('edHelp').textContent = m === 'outline'
      ? 'Drag the four yellow dots onto the card\'s corners. For rounded corners, line the dot up with where the two straight edges would meet. The magnifier shows exactly where you are.'
      : 'Drag each dashed line onto the spot where the border ends and the printed frame or artwork begins. The ratios update as you go.';
    box.hidden = false; document.body.style.overflow = 'hidden';
    requestAnimationFrame(() => setSide(side));
  }
  function close() { box.hidden = true; document.body.style.overflow = ''; lp.hidden = true; }
  $('edF').addEventListener('click', () => setSide('front'));
  $('edB').addEventListener('click', () => setSide('back'));
  $('edCancel').addEventListener('click', close);
  addEventListener('keydown', e => { if (!box.hidden && e.key === 'Escape') close(); });
  addEventListener('resize', () => { if (!box.hidden) draw(); });
  $('edReset').addEventListener('click', () => {
    if (mode === 'outline') work[side] = cur.src[side].detectedQuad.map(p => p.slice());
    else { const D = cur.m[side].autoCentering.draw; work[side] = { L: D.L, R: D.R, T: D.T, B: D.B }; }
    draw();
  });
  $('edApply').addEventListener('click', () => {
    if (mode === 'outline') {
      for (const s2 of ['front', 'back']) {
        const o = cur.src[s2], changed = work[s2].some((p, i) => Math.hypot(p[0] - o.quad[i][0], p[1] - o.quad[i][1]) > 0.3);
        if (changed) { o.quad = work[s2]; straighten(o); cur[s2] = o.canvas; if (cur.manual) delete cur.manual[s2]; }
      }
      analyzeAll(); renderScans(); renderAll();
    } else {
      cur.manual = cur.manual || {};
      for (const s2 of ['front', 'back']) {
        const D = cur.m[s2].centering.draw, A0 = cur.m[s2].autoCentering.draw, w = work[s2];
        if (['L', 'R', 'T', 'B'].some(k => Math.abs(w[k] - D[k]) > 0.2)) cur.manual[s2] = { ...w };
        if (['L', 'R', 'T', 'B'].every(k => Math.abs(w[k] - A0[k]) <= 0.2)) delete cur.manual[s2];
      }
      analyzeAll(); renderAll();
    }
    close();
  });
  $('openLines').addEventListener('click', () => open('lines'));
  $('openOutline').addEventListener('click', () => open('outline'));
  return { open };
})();

/* ---------- 3D viewer with magnifier ---------- */
const view = (() => {
  const v3 = $('v3'), st = $('vstage'), gl = v3.querySelectorAll('.gl'), lp = $('loupe'), lg = lp.getContext('2d');
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let ry = -25, rx = 6, vy = 0, drag = null, spin = !reduce, target = null, idle = 0, mag = false;
  const setSpin = on => { spin = on; $('vbS').setAttribute('aria-pressed', on); };
  const sideNow = () => { const a = ((ry % 360) + 360) % 360; return a > 90 && a < 270 ? 'back' : 'front'; };
  function draw() {
    v3.style.transform = `rotateX(${rx}deg) rotateY(${ry}deg)`;
    const a = ((ry % 360) + 360) % 360, back = sideNow() === 'back';
    $('vbF').setAttribute('aria-pressed', !back); $('vbB').setAttribute('aria-pressed', back);
    gl.forEach(g => { g.style.setProperty('--gx', (50 + Math.sin(a * Math.PI / 180) * 55) + '%'); g.style.setProperty('--gi', mag ? 0 : (0.03 + Math.abs(Math.sin(a * Math.PI / 90)) * 0.14).toFixed(2)); });
  }
  function loop(t) {
    if (!drag) {
      if (target !== null) { const d = target - ry; ry += d * 0.13; rx += ((mag ? 0 : 6) - rx) * 0.13; if (Math.abs(d) < 0.15) { ry = target; if (mag) rx = 0; target = null; } }
      else if (!mag && Math.abs(vy) > 0.04) { ry += vy; vy *= 0.94; }
      else if (!mag && spin && t - idle > 1400) ry += 0.4;
    }
    draw(); requestAnimationFrame(loop);
  }
  const go = deg => { target = Math.round((ry - deg) / 360) * 360 + deg; vy = 0; setSpin(false); };

  // magnifier: the card turns face-on and a 3x loupe follows your finger or mouse
  const ZOOM = 3.2;
  function showLoupe(cx, cy) {
    const side = sideNow(), src = cur.view?.[side]; if (!src || target !== null) { lp.hidden = true; return; }
    const r = v3.getBoundingClientRect(), sr = st.getBoundingClientRect();
    let u = (cx - r.left) / r.width, v = (cy - r.top) / r.height;
    if (u < -0.05 || v < -0.05 || u > 1.05 || v > 1.05) { lp.hidden = true; return; }
    const D = 180;                                   // on-screen size of the loupe (matches the CSS)
    const size = lp.width, k = src.width / r.width / ZOOM * (size / D);
    lg.fillStyle = '#17181b'; lg.fillRect(0, 0, size, size);
    lg.drawImage(src, u * src.width - size / 2 * k, v * src.height - size / 2 * k, size * k, size * k, 0, 0, size, size);
    // crosshair so you know exactly what point you're looking at
    lg.strokeStyle = 'rgba(255,203,5,.7)'; lg.lineWidth = 1;
    lg.beginPath(); lg.moveTo(size / 2 - 8, size / 2); lg.lineTo(size / 2 + 8, size / 2); lg.moveTo(size / 2, size / 2 - 8); lg.lineTo(size / 2, size / 2 + 8); lg.stroke();
    lp.hidden = false;
    // sit above the pointer (so a finger doesn't cover it); flip below near the top, keep inside the viewer
    let lx = cx - sr.left - D / 2, ly = cy - sr.top - D - 28;
    if (ly < 4) ly = cy - sr.top + 28;
    lx = Math.max(4, Math.min(sr.width - D - 4, lx)); ly = Math.max(4, Math.min(sr.height - D - 4, ly));
    lp.style.transform = `translate(${lx}px, ${ly}px)`;
  }
  function setMag(on) {
    mag = on; $('vbM').setAttribute('aria-pressed', on); st.classList.toggle('mag', on);
    if (on) { setSpin(false); go(sideNow() === 'back' ? 180 : 0); } else { lp.hidden = true; rx = 6; }
  }

  st.addEventListener('pointerdown', e => {
    if (mag) { st.setPointerCapture(e.pointerId); showLoupe(e.clientX, e.clientY); return; }
    drag = { x: e.clientX, y: e.clientY }; target = null; vy = 0; st.classList.add('grab'); st.setPointerCapture(e.pointerId);
  });
  st.addEventListener('pointermove', e => {
    if (mag) { if (e.pointerType === 'mouse' || e.buttons) showLoupe(e.clientX, e.clientY); return; }
    if (!drag) return; const dx = e.clientX - drag.x, dy = e.clientY - drag.y; drag = { x: e.clientX, y: e.clientY }; vy = dx * 0.5; ry += vy; rx = Math.max(-30, Math.min(30, rx - dy * 0.3));
  });
  const end = e => { if (mag) { if (e.pointerType !== 'mouse') lp.hidden = true; return; } drag = null; st.classList.remove('grab'); idle = performance.now(); };
  st.addEventListener('pointerup', end); st.addEventListener('pointercancel', end);
  st.addEventListener('pointerleave', () => { if (mag) lp.hidden = true; });
  st.addEventListener('keydown', e => { const k = { ArrowLeft: -15, ArrowRight: 15 }[e.key]; if (k && !mag) { e.preventDefault(); target = null; ry += k; idle = performance.now(); } });
  $('vbF').addEventListener('click', () => { go(0); if (mag) rx = 0; });
  $('vbB').addEventListener('click', () => { go(180); if (mag) rx = 0; });
  $('vbS').addEventListener('click', () => { if (mag) setMag(false); setSpin(!spin); idle = 0; });
  $('vbM').addEventListener('click', () => setMag(!mag));
  $('vbR').addEventListener('click', () => {
    const s = sideNow(); if (!cur[s]) return;
    cur.src[s].rot = (cur.src[s].rot + 180) % 360; straighten(cur.src[s]); cur[s] = cur.src[s].canvas;
    if (cur.manual) delete cur.manual[s];
    analyzeAll(); renderScans(); renderAll();
  });
  setSpin(spin); requestAnimationFrame(loop);
  return { reset() { setMag(false); ry = -25; rx = 6; target = null; setSpin(!reduce); } };
})();

// expose for testing
window.SlabReady = { files, cur, grade, prepare, analyzeAll, renderAll, renderScans };
}
