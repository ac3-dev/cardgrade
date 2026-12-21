/* SlabReady - turns any photo format (JPG, PNG, HEIC, TIFF, WebP, AVIF...) into a JPG the browser can work with */
/* ---------- any photo format -> JPG ---------- */
// Every upload is re-encoded to a JPG straight away, so PNG, HEIC, TIFF etc. all follow the exact same path as a JPG.
const ext = f => (f.name || '').split('.').pop().toLowerCase();
async function sniff(f) {
  const b = new Uint8Array(await f.slice(0, 16).arrayBuffer());
  const str = (i, n) => String.fromCharCode(...b.slice(i, i + n));
  if (str(4, 4) === 'ftyp') { const brand = str(8, 4); if (/heic|heix|hevc|hevx|heim|heis|mif1|msf1|avif|avis/.test(brand)) return /avi/.test(brand) ? 'avif' : 'heic'; }
  if ((b[0] === 0x49 && b[1] === 0x49 && b[2] === 0x2a) || (b[0] === 0x4d && b[1] === 0x4d && b[3] === 0x2a)) return 'tiff';
  if (b[0] === 0xff && b[1] === 0xd8) return 'jpeg';
  if (b[0] === 0x89 && str(1, 3) === 'PNG') return 'png';
  if (str(0, 4) === 'RIFF' && str(8, 4) === 'WEBP') return 'webp';
  if (str(0, 3) === 'GIF') return 'gif';
  if (str(0, 2) === 'BM') return 'bmp';
  return ext(f) || f.type || 'unknown';
}
const toJpg = c => new Promise((res, rej) => c.toBlob(b => b ? res(b) : rej(new Error('encode')), 'image/jpeg', 0.92));
function drawable(src, w, h) {
  const s = Math.min(1, 4000 / Math.max(w, h));            // keep huge photos manageable
  const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * s)); c.height = Math.max(1, Math.round(h * s));
  const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(src, 0, 0, c.width, c.height);
  return c;
}
async function viaBitmap(blob) { const bm = await createImageBitmap(blob, { imageOrientation: 'from-image' }); const c = drawable(bm, bm.width, bm.height); bm.close?.(); return c; }
function viaImg(blob) {
  return new Promise((res, rej) => { const i = new Image(), u = URL.createObjectURL(blob);
    i.onload = () => { URL.revokeObjectURL(u); res(drawable(i, i.naturalWidth, i.naturalHeight)); };
    i.onerror = () => { URL.revokeObjectURL(u); rej(new Error('img')); }; i.src = u; });
}
let heicLib = null, utifLib = null;
async function heicCanvas(f) {
  heicLib ??= import('./heic-to.js');
  const { heicTo } = await heicLib;
  const out = await heicTo({ blob: f, type: 'image/jpeg', quality: 0.92 });
  return viaImg(out);
}
function tiffCanvas(f) {
  utifLib ??= new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = './UTIF.js'; sc.onload = () => window.UTIF ? res(window.UTIF) : rej(); sc.onerror = rej; document.head.append(sc); });
  return utifLib.then(async U => {
    const buf = await f.arrayBuffer(), ifds = U.decode(buf); U.decodeImage(buf, ifds[0]);
    const rgba = U.toRGBA8(ifds[0]), w = ifds[0].width, h = ifds[0].height;
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h), 0, 0);
    return drawable(c, w, h);
  });
}
async function normalize(f) {
  const kind = await sniff(f);
  const tries = kind === 'heic' ? [viaBitmap, viaImg, heicCanvas] : kind === 'tiff' ? [tiffCanvas, viaBitmap, viaImg] : [viaBitmap, viaImg, heicCanvas, tiffCanvas];
  for (const t of tries) { try { return await toJpg(await t(f)); } catch {} }
  const e = new Error('unsupported'); e.kind = kind; throw e;
}

