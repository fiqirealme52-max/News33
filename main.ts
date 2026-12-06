// Sunday 6 December 2026 — The World in One Day.
// A one-page newspaper: 26 dated stories, 13 drawn scenes, 13 in brief.
// Renders to /output/entry.png (and out/entry.png, best effort). Deterministic.
import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const DIR = path.dirname(fileURLToPath(import.meta.url));
const S = 2;                 // supersample factor: render 2x, box-average to 1x
const W = 1024, H = 1456;    // final page size
const RW = W * S, RH = H * S;

// ---------- CRC32 + PNG ----------
const CRC_T = (() => { const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
    t[n] = c >>> 0; } return t; })();
function crc32(b) { let c = 0xFFFFFFFF;
  for (let i = 0; i < b.length; i++) c = CRC_T[(c ^ b[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xFFFFFFFF) >>> 0; }
function chunk(type, data) {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0); out.write(type, 4, 'ascii');
  data.copy(out, 8);
  out.writeUInt32BE(crc32(Buffer.concat([Buffer.from(type, 'ascii'), data])), 8 + data.length);
  return out; }
function pngEncode(rgb, w, h) {
  const raw = Buffer.alloc(h * (1 + w * 3));
  for (let y = 0; y < h; y++) { raw[y * (1 + w * 3)] = 0;
    rgb.copy(raw, y * (1 + w * 3) + 1, y * w * 3, (y + 1) * w * 3); }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))]); }

// ---------- Canvas (render space = 2x) ----------
const buf = Buffer.alloc(RW * RH * 3);
function px(x, y, c) { if (x < 0 || y < 0 || x >= RW || y >= RH) return;
  const o = (y * RW + x) * 3; buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; }
function rect(x0, y0, x1, y1, c) { // 1x coords
  const X0 = Math.max(0, Math.round(x0 * S)), X1 = Math.min(RW, Math.round(x1 * S));
  const Y0 = Math.max(0, Math.round(y0 * S)), Y1 = Math.min(RH, Math.round(y1 * S));
  for (let y = Y0; y < Y1; y++) { const o = (y * RW + X0) * 3;
    for (let x = X0; x < X1; x++) { const p = o + (x - X0) * 3;
      buf[p] = c[0]; buf[p + 1] = c[1]; buf[p + 2] = c[2]; } } }
function disc(cx, cy, r, c) { // 1x coords, filled circle
  const R = r * S, CX = cx * S, CY = cy * S;
  const x0 = Math.max(0, Math.floor(CX - R)), x1 = Math.min(RW - 1, Math.ceil(CX + R));
  const y0 = Math.max(0, Math.floor(CY - R)), y1 = Math.min(RH - 1, Math.ceil(CY + R));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const dx = x + 0.5 - CX, dy = y + 0.5 - CY;
    if (dx * dx + dy * dy <= R * R) px(x, y, c); } }
function seg(x0, y0, x1, y1, w, c) { // thick line, 1x coords
  const dx = x1 - x0, dy = y1 - y0, len = Math.hypot(dx, dy) || 1;
  const n = Math.max(2, Math.ceil(len * S / 2));
  for (let i = 0; i <= n; i++) disc(x0 + dx * i / n, y0 + dy * i / n, w / 2, c); }
// Non-zero winding fill of a set of closed contours (points in render coords).
function fillPolys(polys, c) {
  let minY = 1e9, maxY = -1e9;
  for (const p of polys) for (const [x, y] of p) { if (y < minY) minY = y; if (y > maxY) maxY = y; }
  const y0 = Math.max(0, Math.floor(minY)), y1 = Math.min(RH - 1, Math.ceil(maxY));
  for (let y = y0; y <= y1; y++) {
    const yc = y + 0.5, xs = [];
    for (const p of polys) for (let i = 0; i < p.length; i++) {
      const [ax, ay] = p[i], [bx, by] = p[(i + 1) % p.length];
      if ((ay <= yc && by > yc) || (by <= yc && ay > yc)) {
        const t = (yc - ay) / (by - ay);
        xs.push([ax + t * (bx - ax), by > ay ? 1 : -1]); } }
    if (!xs.length) continue;
    xs.sort((a, b) => a[0] - b[0]);
    let wind = 0;
    for (let i = 0; i < xs.length - 1; i++) {
      wind += xs[i][1];
      if (wind !== 0) {
        const xa = Math.max(0, Math.ceil(xs[i][0])), xb = Math.min(RW, Math.floor(xs[i + 1][0]));
        for (let x = xa; x < xb; x++) px(x, y, c); } } } }
function poly(points, c) { // filled polygon, 1x coords
  fillPolys([points.map(([x, y]) => [x * S, y * S])], c); }
function hline(x0, x1, y, w, c) { rect(x0, y - w / 2, x1, y + w / 2, c); }
function vline(x, y0, y1, w, c) { rect(x - w / 2, y0, x + w / 2, y1, c); }

// ---------- TTF font parsing ----------
function u16(b, o) { return b.readUInt16BE(o); }
function i16(b, o) { const v = b.readUInt16BE(o); return v >= 0x8000 ? v - 0x10000 : v; }
function u32(b, o) { return b.readUInt32BE(o); }

function loadFont(file) {
  const b = fs.readFileSync(file);
  const nT = u16(b, 4), tabs = {};
  for (let i = 0; i < nT; i++) {
    const o = 12 + i * 16;
    tabs[b.toString('ascii', o, o + 4)] = { off: u32(b, o + 8), len: u32(b, o + 12) }; }
  const head = tabs.head.off, units = u16(b, head + 18);
  const locFmt = i16(b, head + 50);
  const nG = u16(b, tabs.maxp.off + 4);
  const nHM = u16(b, tabs.hhea.off + 34);
  const hmtx = tabs.hmtx.off;
  const adv = (g) => u16(b, hmtx + Math.min(g, nHM - 1) * 4);
  // cmap format 4
  const cmap = new Map();
  const cm = tabs.cmap.off, nSub = u16(b, cm + 2);
  let f4 = -1;
  for (let i = 0; i < nSub; i++) {
    const p = u16(b, cm + 4 + i * 8), e = u16(b, cm + 6 + i * 8), o = u32(b, cm + 8 + i * 8);
    if (u16(b, cm + o) === 4) { if (p === 3 && e === 1) { f4 = cm + o; break; } if (f4 < 0) f4 = cm + o; } }
  if (f4 >= 0) {
    const seg = u16(b, f4 + 6) / 2;
    const endC = f4 + 14, startC = endC + 2 * seg + 2, dlt = startC + 2 * seg, ro = dlt + 2 * seg;
    const garr = ro + 2 * seg;
    for (let i = 0; i < seg; i++) {
      const s = u16(b, startC + 2 * i), e2 = u16(b, endC + 2 * i);
      const dl = i16(b, dlt + 2 * i), r = u16(b, ro + 2 * i);
      if (e2 === 0xFFFF && s === 0xFFFF) continue;
      for (let c = s; c <= e2; c++) {
        let g = 0;
        if (r === 0) g = (c + dl) & 0xFFFF;
        else { const gi = (i - seg) + r / 2 + (c - s); g = u16(b, garr + 2 * gi); if (g) g = (g + dl) & 0xFFFF; }
        if (g) cmap.set(c, g); } } }
  // loca + glyf
  const loca = tabs.loca.off, glyf = tabs.glyf.off;
  const goff = (g) => locFmt === 0 ? u16(b, loca + g * 2) * 2 : u32(b, loca + g * 4);
  const cache = new Map();
  function contours(gid) {
    if (cache.has(gid)) return cache.get(gid);
    cache.set(gid, []);
    const o0 = glyf + goff(gid), o1 = glyf + goff(gid + 1);
    if (o1 <= o0) return cache.get(gid);
    const nC = i16(b, o0);
    const out = [];
    if (nC >= 0) {
      const ends = []; for (let i = 0; i < nC; i++) ends.push(u16(b, o0 + 10 + 2 * i));
      const nP = ends.length ? ends[ends.length - 1] + 1 : 0;
      let p = o0 + 10 + 2 * nC;
      const iLen = u16(b, p); p += 2 + iLen;
      const flags = [];
      while (flags.length < nP) { const f = b[p++]; flags.push(f);
        if (f & 0x08) { const r = b[p++]; for (let k = 0; k < r; k++) flags.push(f); } }
      const xs = [], ys = []; let x = 0, y = 0;
      for (let i = 0; i < nP; i++) { const f = flags[i];
        if (f & 0x02) { const v = b[p++]; x += (f & 0x10) ? v : -v; }
        else if (!(f & 0x10)) x += i16(b, p), p += 2;
        xs.push(x); }
      for (let i = 0; i < nP; i++) { const f = flags[i];
        if (f & 0x04) { const v = b[p++]; y += (f & 0x20) ? v : -v; }
        else if (!(f & 0x20)) y += i16(b, p), p += 2;
        ys.push(y); }
      let s = 0;
      for (const e of ends) {
        const pts = [];
        for (let i = s; i <= e; i++) pts.push({ x: xs[i], y: ys[i], on: !!(flags[i] & 1) });
        out.push(expand(pts)); s = e + 1; }
    } else {
      let p = o0 + 10;
      for (;;) {
        const fl = u16(b, p), g2 = u16(b, p + 2); p += 4;
        let dx = 0, dy = 0;
        if (fl & 0x0002) { // XY values
          if (fl & 0x0001) { dx = i16(b, p); dy = i16(b, p + 2); p += 4; }
          else { dx = b[p] >= 128 ? b[p] - 256 : b[p]; dy = b[p + 1] >= 128 ? b[p + 1] - 256 : b[p + 1]; p += 2; } }
        else { // point matching: ignore, place at 0,0
          p += (fl & 0x0001) ? 4 : 2; }
        let a = 1, b2 = 0, c2 = 0, d = 1;
        if (fl & 0x0008) { const v = i16(b, p) / 16384; a = d = v; p += 2; }
        else if (fl & 0x0040) { a = i16(b, p) / 16384; d = i16(b, p + 2) / 16384; p += 4; }
        else if (fl & 0x0080) { a = i16(b, p) / 16384; b2 = i16(b, p + 2) / 16384;
          c2 = i16(b, p + 4) / 16384; d = i16(b, p + 6) / 16384; p += 8; }
        for (const cn of contours(g2)) {
          out.push(cn.map(([px2, py2]) => [px2 * a + py2 * b2 + dx, px2 * c2 + py2 * d + dy])); }
        if (!(fl & 0x0020)) break; }
    }
    cache.set(gid, out); return out;
  }
  // expand a contour's points into a polygon (quadratic subdivision, exactly one trace)
  function expand(pts) {
    const poly2 = [];
    const n = pts.length; if (!n) return poly2;
    const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, on: true });
    // Linear (non-cyclic) point list starting AND ending at the same on-curve
    // start point, so the walk below terminates cleanly after exactly one trace.
    // (The old cyclic walk with guard n+2 re-traced contours 1.5-3x and stopped
    // mid-contour, leaving a closing chord that garbled small text.)
    let ord;
    if (pts[0].on) ord = [...pts, pts[0]];
    else if (pts[n - 1].on) ord = [pts[n - 1], ...pts.slice(0, n - 1), pts[n - 1]];
    else { const M = mid(pts[n - 1], pts[0]); ord = [M, ...pts, M]; }
    poly2.push([ord[0].x, ord[0].y]);
    let cur = ord[0], i = 1;
    const K = 8;
    while (i < ord.length - 1) {
      const p1 = ord[i];
      if (p1.on) { poly2.push([p1.x, p1.y]); cur = p1; i++; }
      else {
        const p2 = ord[i + 1];
        const end = p2.on ? p2 : mid(p1, p2);
        for (let k = 1; k <= K; k++) { const t = k / K, mt = 1 - t;
          poly2.push([mt * mt * cur.x + 2 * mt * t * p1.x + t * t * end.x,
                      mt * mt * cur.y + 2 * mt * t * p1.y + t * t * end.y]); }
        cur = end;
        i += p2.on ? 2 : 1; }
    }
    return poly2;
  }
  return { units, cmap, adv, contours };
}

const F_SANS = loadFont(path.join(DIR, 'fonts', 'LiberationSans-Regular.ttf'));
const F_SANSB = loadFont(path.join(DIR, 'fonts', 'LiberationSans-Bold.ttf'));
const F_SERIF = loadFont(path.join(DIR, 'fonts', 'PlayfairDisplay-Bold.ttf'));
const F_SERIFI = loadFont(path.join(DIR, 'fonts', 'PlayfairDisplay-BoldItalic.ttf'));

function textW(s, size, f) { let w = 0;
  for (const ch of s) { const g = f.cmap.get(ch.codePointAt(0)); if (g) w += f.adv(g); }
  return w * size / f.units; }
function drawStr(s, x, y, size, f, color, dbl = false) { // y = baseline, 1x coords
  let pen = x;
  const k = size / f.units;
  for (const ch of s) {
    const g = f.cmap.get(ch.codePointAt(0));
    if (g) {
      const cs = f.contours(g);
      if (cs.length) {
        const passes = dbl ? [0, 1] : [0];
        for (const off of passes) {
          const polys = cs.map(cn => cn.map(([px2, py2]) =>
            [(pen + off + px2 * k) * S, (y - py2 * k) * S]));
          fillPolys(polys, color); } }
      pen += f.adv(g) * k; } }
  return pen; }
function wrap(s, maxW, size, f) {
  const words = s.split(' '), lines = []; let cur = '';
  for (const w of words) {
    const t = cur ? cur + ' ' + w : w;
    if (textW(t, size, f) <= maxW || !cur) cur = t;
    else { lines.push(cur); cur = w; } }
  if (cur) lines.push(cur); return lines; }

// ---------- Style ----------
const INK = [26, 26, 26], RED = [176, 38, 38], NAVY = [15, 42, 74];
const GREEN = [18, 110, 66], GRAY = [88, 88, 88], LINE = [205, 205, 200];
const OCEAN = [186, 214, 230], LAND = [233, 221, 192], LAND2 = [214, 202, 170];
const GOLD = [196, 148, 44];
rect(0, 0, W, H, [255, 255, 255]);

function badge(x, y, text, bg) { // pill, white bold text, 1x coords
  const fs = 9, w = textW(text, fs, F_SANSB) + 12, h = 15;
  poly([[x + 4, y], [x + w - 4, y], [x + w, y + 4], [x + w, y + h - 4], [x + w - 4, y + h],
        [x + 4, y + h], [x, y + h - 4], [x, y + 4]], bg);
  drawStr(text, x + 6, y + 11.5, fs, F_SANSB, [255, 255, 255]);
  return w; }
function chip(x, y, text, bg) { // scene label, top-right
  const fs = 10, w = textW(text, fs, F_SANSB) + 10, h = 17;
  rect(x - w, y, x, y + h, bg);
  drawStr(text, x - w + 5, y + 12.5, fs, F_SANSB, [255, 255, 255]); }
function numDisc(x, y, n) {
  disc(x, y, 10, NAVY); disc(x, y, 8.5, [255, 255, 255]);
  const t = String(n), w = textW(t, 11, F_SANSB);
  drawStr(t, x - w / 2, y + 4, 11, F_SANSB, NAVY); }
function kicker(x, y, text) { drawStr(text, x, y, 10.5, F_SANSB, RED); }
function headline(x, y, w, text, size) {
  const lines = wrap(text, w, size, F_SERIF).slice(0, 2);
  lines.forEach((ln, i) => drawStr(ln, x, y + i * (size * 1.08), size, F_SERIF, INK));
  return lines.length; }
function body(x, y, w, text, size, dbl) {
  const lines = wrap(text, w, size, F_SANSB).slice(0, 2);
  lines.forEach((ln, i) => drawStr(ln, x, y + i * (size * 1.3), size, F_SANSB, INK, dbl));
  return lines.length; }
function whyLine(x, y, w, text) {
  drawStr('WHY IT MATTERS', x, y, 9.5, F_SANSB, RED);
  drawStr(text, x, y + 13, 11, F_SANSB, INK); }
function srcRow(x, y, w, src, btxt, bcol) {
  drawStr(src, x, y, 10, F_SANSB, GRAY);
  const bw = textW(btxt, 9, F_SANSB) + 12;
  badge(x + w - bw, y - 11.5, btxt, bcol); }

// ---------- Content (all verified 6 Dec 2026) ----------
const LEADS = [
  { n: 1, kick: 'GAMBIA · ELECTION', chip: '49.04% BARROW', chipBg: RED,
    head: 'Barrow leads Gambia count', body: 'Barrow at 49.04% with 19% counted; Basse and Janjanbureh declare for him.',
    why: 'A third term would mean 15 years of Barrow.', src: 'IEC · Star TV', badge: 'COUNTING', bcol: NAVY },
  { n: 2, kick: 'LEBANON · PROTESTS', chip: '100 HURT', chipBg: RED,
    head: 'Lebanon protests enter day six', body: 'Hezbollah backers block Beirut roads; 100 security staff hurt since Tuesday.',
    why: 'Qassem vows protests \u201cwithout time limit\u201d.', src: 'Reuters · Al Jazeera', badge: 'DAY 6', bcol: RED },
  { n: 3, kick: 'LADAKH · ELECTION', chip: '50 SEATS', chipBg: GREEN,
    head: 'Congress sweeps Ladakh polls', body: 'Congress takes 50 seats to the BJP\u2019s 20; ex-MP Namgyal loses his seat.',
    why: 'First vote for all 8 hill councils; turnout 71.85%.', src: 'Hindu BusinessLine', badge: '50 SEATS', bcol: GREEN },
];
const CARDS = [
  { n: 4, kick: 'PAKISTAN · SECURITY', chip: '8 DEAD', chipBg: RED,
    head: 'Reko Diq siege ends; 8 dead', body: '7 gunmen killed, 1,000+ evacuated; Barrick halts ops.',
    src: 'BBC · Al Jazeera', badge: 'CONFIRMED', bcol: GREEN },
  { n: 5, kick: 'ABU DHABI · F1', chip: 'VER WINS', chipBg: RED,
    head: 'Verstappen wins Abu Dhabi finale', body: 'Penultimate-lap pass on Piastri; Antonelli 3rd, Hadjar pole to 8th.',
    src: 'Formula 1', badge: '58 LAPS', bcol: RED },
  { n: 6, kick: 'UKRAINE · WAR', chip: 'BLACKOUTS', chipBg: NAVY,
    head: 'Ukraine faces day-long blackouts', body: 'Hourly cuts for most regions after 5 Dec strikes.',
    src: 'Ukrenergo', badge: 'OFFICIAL', bcol: NAVY },
  { n: 7, kick: 'USA · MARKETS', chip: '23 HOURS', chipBg: NAVY,
    head: 'US stocks go 23 hours a day', body: 'Overnight trading starts 9 p.m. ET; first session in US history.',
    src: 'Nasdaq · Reuters', badge: 'TONIGHT', bcol: RED },
  { n: 8, kick: 'AUSTRALIA · WEATHER', chip: '47\u00B0C', chipBg: RED,
    head: 'Heat peaks at 47\u00B0C in Maree', body: 'Total Fire Ban in Mallee, Wimmera; El Ni\u00F1o blamed.',
    src: 'BoM · CFA', badge: '47\u00B0C', bcol: RED },
  { n: 9, kick: 'AUSTRALIA · GOLF', chip: 'PLAYOFF', chipBg: GREEN,
    head: 'Niemann wins Aus Open playoff', body: 'Hisatsune\u2019s record 63 forces a playoff; birdie wins.',
    src: 'Reuters', badge: '14-UNDER', bcol: GREEN },
  { n: 10, kick: 'ENGLAND · FOOTBALL', chip: '1-0', chipBg: RED,
    head: 'Sunderland shock Newcastle 1-0', body: 'Hume penalty settles derby; Dedic sent off, 10-man Magpies.',
    src: 'Reuters', badge: 'DERBY', bcol: RED },
  { n: 11, kick: 'ENGLAND · FOOTBALL', chip: '2-2', chipBg: NAVY,
    head: 'Everton and Fulham share 2-2', body: 'Fulham twice from behind; Tete\u2019s 82nd-minute leveller.',
    src: 'Premier League', badge: '2-2', bcol: NAVY },
  { n: 12, kick: 'QATAR · DIPLOMACY', chip: 'DAY TWO', chipBg: NAVY,
    head: 'Doha Forum enters day two', body: 'Yemen, Libya sessions; ministers meet to ease tensions.',
    src: 'Doha Forum', badge: 'DAY 2', bcol: NAVY },
  { n: 13, kick: 'SAUDI ARABIA · YEMEN', chip: '2 DOWN', chipBg: GREEN,
    head: 'Saudi downs 2 Houthi drones', body: 'Drones aimed at Riyadh intercepted; Sanaa launcher hit.',
    src: 'Arab News · AFP', badge: 'INTERCEPTED', bcol: GREEN },
];
const BRIEFS = [
  { n: 14, t: 'POPE', b: 'Angelus condemns Ukraine attacks, urges Gaza aid', s: 'Vatican' },
  { n: 15, t: 'DELHI', b: 'AQI 273, very unhealthy', s: 'weather.com' },
  { n: 16, t: 'SERIE A', b: 'Genoa 2-2 Torino; Lazio 2-2 Atalanta', s: 'Serie A' },
  { n: 17, t: 'HANUKKAH', b: '3rd candle lit today', s: '\u2014' },
  { n: 18, t: 'GAZA', b: 'New floods hit displaced; Pope urges urgent aid', s: 'Reuters' },
  { n: 19, t: 'LEH', b: 'Congress sweeps Leh council, 20 of 21 wards', s: 'Jagran' },
  { n: 20, t: 'NBA CUP', b: 'Celtics 117-103 Pistons; Grizzlies 102-88 Blazers', s: 'NBA' },
  { n: 21, t: 'ASHES', b: 'Starc stars; England 134-6, trail by 43', s: 'BBC' },
  { n: 22, t: 'SOMALIA', b: 'Heavy fighting erupts in Baidoa', s: 'Reuters' },
  { n: 23, t: 'IRAN', b: 'Women to get motorcycle licences', s: 'Reuters' },
  { n: 24, t: 'RED SEA', b: 'Coastal states meet reportedly called off', s: 'Gulf Times' },
  { n: 25, t: 'N. LONDON DERBY', b: 'Spurs host Arsenal in 200th derby', s: 'Premier League' },
  { n: 26, t: 'F1', b: 'Hadjar ends 11-year pole-win streak', s: 'Formula 1' },
];
const EXCLUDED = 'OneWeb 21 slips to 7 Dec \u00B7 Fort Hood execution \u00B7 Fujian tunnel fire \u00B7 F-16 off Hormuz \u00B7 WBBL final \u00B7 Women\u2019s WC qualifiers \u00B7 NROL-132 \u00B7 Trump 300% threat \u00B7 Kharkiv bus station \u00B7 Bitcoin <$42k \u00B7 Reagan Forum speeches \u00B7 U-17 QFs (7 Dec)';
const NUMBERS = [
  ['49.04%', 'Barrow share, Gambia'], ['100', 'security hurt, Lebanon'],
  ['50', 'Congress seats, Ladakh'], ['47\u00B0C', 'Maree peak, Australia'],
  ['23', 'hours a day, US stocks'], ['1.672s', 'Verstappen margin, Abu Dhabi'],
];

// ---------- Scene helpers ----------
function sky2(x, y, w, h, top, bot) { rect(x, y, x + w, y + h, top); }
function fig(x, y, s, shirt, pants = [40, 40, 40]) { // feet at (x,y)
  disc(x, y - s * 0.88, s * 0.11, [232, 190, 150]);
  rect(x - s * 0.14, y - s * 0.76, x + s * 0.14, y - s * 0.34, shirt);
  seg(x - s * 0.07, y - s * 0.34, x - s * 0.1, y, 2.5, pants);
  seg(x + s * 0.07, y - s * 0.34, x + s * 0.1, y, 2.5, pants);
  seg(x - s * 0.14, y - s * 0.7, x - s * 0.22, y - s * 0.45, 2, shirt);
  seg(x + s * 0.14, y - s * 0.7, x + s * 0.22, y - s * 0.45, 2, shirt); }
function tree(x, y, s, c = [46, 110, 58]) {
  rect(x - 1.5, y - s * 0.4, x + 1.5, y, [110, 80, 50]);
  disc(x, y - s * 0.55, s * 0.28, c); disc(x - s * 0.2, y - s * 0.4, s * 0.2, c);
  disc(x + s * 0.2, y - s * 0.4, s * 0.2, c); }
function win(x, y, w, h, cols, rows, c) {
  for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++)
    rect(x + 3 + i * (w - 6) / cols, y + 3 + j * (h - 6) / rows,
         x + 3 + (i + 0.55) * (w - 6) / cols, y + 3 + (j + 0.55) * (h - 6) / rows, c); }
function barchart(x, y, w, h, rows) { // real data chart: rows = [label, pct, color]
  rect(x, y, x + w, y + h, [255, 255, 255]);
  const bh = h / rows.length;
  rows.forEach(([lb, pc, c], i) => {
    const by = y + i * bh + 2;
    drawStr(lb, x + 3, by + bh / 2 + 3, 8, F_SANSB, INK);
    const bx = x + 34, bw = (w - 34 - 34) * pc / 55;
    rect(bx, by + 1, bx + Math.max(4, bw), by + bh - 3, c);
    drawStr(pc.toFixed(0) + '%', bx + Math.max(4, bw) + 3, by + bh / 2 + 3, 8, F_SANSB, INK); }); }
function seatChart(x, y, w, h, rows) { // real data chart: rows = [label, seats, color]; 50 seats = full bar
  rect(x, y, x + w, y + h, [255, 255, 255]);
  drawStr('SEATS WON \u00B7 97 OF 100 DECLARED', x + 4, y + 9, 8, F_SANSB, INK);
  const bh = (h - 12) / rows.length;
  rows.forEach(([lb, n, c], i) => {
    const by = y + 12 + i * bh;
    drawStr(lb, x + 4, by + bh / 2 + 3, 8, F_SANSB, INK);
    const bx = x + 38, bw = (w - 38 - 26) * n / 50;
    rect(bx, by + 1, bx + Math.max(4, bw), by + bh - 2, c);
    drawStr(String(n), bx + Math.max(4, bw) + 3, by + bh / 2 + 3, 8, F_SANSB, INK); }); }

const SCENES = [
  // 1 Gambia: marble vote + bar chart of the count
  (x, y, w, h) => {
    sky2(x, y, w, h, [168, 208, 232], 0); rect(x, y + h * 0.62, x + w, y + h, [226, 205, 160]);
    const booths = [[196, 120, 66], [232, 84, 44], [70, 152, 96]];
    booths.forEach(([c], i) => {
      const bx = x + 14 + i * 52;
      rect(bx, y + 18, bx + 42, y + 62, [255, 255, 255]);
      poly([[bx - 3, y + 18], [bx + 21, y + 6], [bx + 45, y + 18]], c);
      rect(bx + 16, y + 40, bx + 26, y + 62, [60, 60, 60]); });
    disc(x + 200, y + 16, 7, [240, 210, 90]); // sun
    const gy = y + h * 0.62; // ground line — figures/drums stand on it, never float
    fig(x + 96, gy, 26, [196, 60, 60]); fig(x + 130, gy, 24, [40, 90, 160]);
    fig(x + 168, gy, 26, [30, 120, 70]);
    // marble drums
    for (let i = 0; i < 3; i++) { const dx = x + 218 + i * 26;
      rect(dx, gy - 22, dx + 18, gy, [150, 150, 150]);
      disc(dx + 9, gy - 22, 9, [90, 90, 90]); disc(dx + 9, gy - 22, 5, [240, 240, 240]); }
    barchart(x + 4, y + h - 32, w - 8, 30, [['BAR', 49.04, RED], ['DAR', 29.81, NAVY], ['BEN', 15.06, GREEN]]);
  },
  // 2 Lebanon: Beirut street protest at dusk
  (x, y, w, h) => {
    sky2(x, y, w, h, [52, 52, 88], 0); rect(x, y + h * 0.66, x + w, y + h, [60, 58, 64]);
    rect(x + 8, y + 8, x + 52, y + 52, [38, 38, 58]); win(x + 8, y + 8, 44, 44, 3, 4, [240, 200, 90]);
    rect(x + 120, y + 2, x + 168, y + 52, [44, 44, 66]); win(x + 120, y + 2, 48, 50, 3, 5, [240, 200, 90]);
    rect(x + 60, y + 22, x + 112, y + 52, [34, 34, 50]); win(x + 60, y + 22, 52, 30, 4, 3, [220, 180, 80]);
    disc(x + 178, y + 12, 6, [240, 220, 180]);
    // mid-ground silhouettes fill the taller sky
    rect(x + 176, y + 40, x + 208, y + h * 0.66, [30, 30, 42]); win(x + 176, y + 40, 32, 30, 2, 3, [200, 170, 80]);
    rect(x + 84, y + 56, x + 116, y + h * 0.66, [26, 26, 38]); win(x + 84, y + 56, 32, 30, 2, 3, [180, 150, 70]);
    for (let i = 0; i < 6; i++) fig(x + 22 + i * 26, y + h - 4, 24, [[200, 60, 60], [40, 90, 160], [230, 200, 60]][i % 3]);
    rect(x + 60, y + h - 34, x + 64, y + h - 12, [150, 150, 150]); // placard pole
    rect(x + 52, y + h - 40, x + 76, y + h - 32, [255, 255, 255]);
    disc(x + 150, y + h - 18, 7, [240, 120, 30]); disc(x + 150, y + h - 22, 4, [250, 200, 60]); // fire
    disc(x + 138, y + h - 30, 9, [140, 140, 140]); disc(x + 162, y + h - 32, 8, [160, 160, 160]);
    seg(x, y + h - 2, x + w, y + h - 2, 2, [220, 220, 120]);
  },
  // 3 Ladakh: Himalaya + seat chart (CONG 50, IND 23, BJP 20, NC 4 — 97 of 100 declared)
  (x, y, w, h) => {
    sky2(x, y, w, h, [150, 200, 235], 0);
    poly([[x, y + h - 54], [x + 70, y + 14], [x + 140, y + h - 54]], [120, 140, 170]);
    poly([[x + 110, y + h - 54], [x + 220, y + 6], [x + w, y + h - 54]], [140, 155, 185]);
    poly([[x + 70, y + 14], [x + 58, y + 28], [x + 82, y + 28]], [255, 255, 255]);
    poly([[x + 220, y + 6], [x + 206, y + 22], [x + 234, y + 22]], [255, 255, 255]);
    disc(x + 150, y + 20, 7, [240, 210, 90]); // sun, in the sky between the peaks (clear of the chip)
    const fl = [[200, 60, 60], [240, 200, 60], [40, 110, 60], [40, 90, 160], [240, 140, 40]];
    for (let i = 0; i < 5; i++) poly([[x + 14 + i * 16, y + 6], [x + 26 + i * 16, y + 6], [x + 20 + i * 16, y + 16]], fl[i]);
    seg(x + 10, y + 4, x + 96, y + 4, 1, [80, 80, 80]);
    fig(x + 120, y + h - 54, 20, [40, 90, 160]); fig(x + 262, y + h - 54, 20, [200, 60, 60]);
    seatChart(x + 4, y + h - 52, w - 8, 50, [['CONG', 50, [40, 90, 160]], ['IND', 23, [130, 130, 130]], ['BJP', 20, [230, 140, 40]], ['NC', 4, [30, 120, 70]]]);
  },
  // 4 Reko Diq: desert mine, helicopter, armoured vehicle
  (x, y, w, h) => {
    sky2(x, y, w, h, [232, 196, 140], 0); rect(x, y + h * 0.6, x + w, y + h, [210, 170, 120]);
    poly([[x + 10, y + h * 0.6], [x + 46, y + 6], [x + 82, y + h * 0.6]], [120, 100, 80]);
    rect(x + 96, y + 14, x + 150, y + h * 0.6, [90, 80, 70]); win(x + 96, y + 14, 54, 30, 4, 2, [240, 210, 120]);
    seg(x + 40, y + 8, x + 52, y + h * 0.6, 3, [70, 60, 50]); seg(x + 52, y + 8, x + 40, y + h * 0.6, 3, [70, 60, 50]);
    // helicopter
    disc(x + 158, y + 18, 7, [40, 90, 60]); rect(x + 150, y + 14, x + 172, y + 24, [40, 90, 60]);
    seg(x + 138, y + 12, x + 182, y + 12, 2, [40, 40, 40]); seg(x + 172, y + 18, x + 188, y + 14, 2, [40, 40, 40]);
    disc(x + 158, y + 26, 3, [255, 255, 200]); // searchlight
    poly([[x + 152, y + 28], [x + 164, y + 28], [x + 176, y + 52], [x + 140, y + 52]], [255, 250, 190]);
    // armoured vehicle
    rect(x + 20, y + h - 22, x + 62, y + h - 8, [60, 90, 50]);
    disc(x + 30, y + h - 8, 4, [30, 30, 30]); disc(x + 52, y + h - 8, 4, [30, 30, 30]);
    fig(x + 92, y + h - 4, 22, [40, 60, 40]); fig(x + 116, y + h - 4, 22, [40, 60, 40]);
    fig(x + 140, y + h - 4, 22, [120, 60, 40]);
    disc(x + 180, y + h - 14, 8, [200, 180, 140]); disc(x + 196, y + h - 18, 6, [200, 180, 140]);
  },
  // 5 F1: Yas Marina night race
  (x, y, w, h) => {
    sky2(x, y, w, h, [30, 30, 70], 0);
    rect(x, y + h * 0.55, x + w, y + h, [50, 50, 60]);
    for (let i = 0; i < 8; i++) rect(x + i * 26, y + h - 14, x + i * 26 + 13, y + h - 10, i % 2 ? [255, 255, 255] : [200, 40, 40]);
    rect(x + 6, y + 6, x + 80, y + 34, [70, 70, 90]); win(x + 6, y + 6, 74, 28, 8, 2, [240, 220, 120]);
    disc(x + 180, y + 10, 5, [255, 255, 220]); seg(x + 180, y + 16, x + 180, y + 40, 2, [200, 200, 200]);
    const car = (cx, cy, c) => { rect(cx - 16, cy - 4, cx + 16, cy + 2, c);
      rect(cx + 8, cy - 8, cx + 16, cy - 4, c); disc(cx - 10, cy + 3, 4, [20, 20, 20]); disc(cx + 10, cy + 3, 4, [20, 20, 20]); };
    car(x + 60, y + h - 26, [220, 40, 40]); car(x + 110, y + h - 30, [240, 200, 40]); car(x + 160, y + h - 24, [40, 120, 220]);
    poly([[x + 190, y + h - 44], [x + 198, y + h - 44], [x + 198, y + h - 24], [x + 190, y + h - 24]], [255, 255, 255]);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) rect(x + 190 + i * 2, y + h - 44 + j * 10, x + 192 + i * 2, y + h - 34 + j * 10, (i + j) % 2 ? [0, 0, 0] : [255, 255, 255]);
  },
  // 6 Ukraine: city split dark / lit
  (x, y, w, h) => {
    sky2(x, y, w, h, [18, 22, 48], 0);
    disc(x + 180, y + 12, 7, [240, 240, 210]);
    for (let i = 0; i < 12; i++) disc(x + (i * 37) % 200 + 6, y + 6 + (i * 13) % 22, 1, [255, 255, 255]);
    // dark half
    rect(x + 6, y + 18, x + 96, y + h, [28, 30, 44]);
    rect(x + 20, y + 30, x + 44, y + h, [24, 26, 40]); rect(x + 52, y + 12, x + 76, y + h, [24, 26, 40]);
    win(x + 20, y + 30, 24, 30, 2, 3, [60, 60, 80]); win(x + 52, y + 12, 24, 40, 2, 4, [60, 60, 80]);
    // lit half
    rect(x + 104, y + 26, x + 196, y + h, [40, 42, 60]);
    rect(x + 112, y + 38, x + 140, y + h, [44, 46, 66]); rect(x + 150, y + 16, x + 178, y + h, [44, 46, 66]);
    win(x + 112, y + 38, 28, 30, 2, 3, [250, 210, 90]); win(x + 150, y + 16, 28, 40, 2, 4, [250, 210, 90]);
    // cooling towers
    poly([[x + 96, y + h - 26], [x + 102, y + h - 26], [x + 106, y + h - 4], [x + 92, y + h - 4]], [120, 120, 120]);
    disc(x + 106, y + h - 30, 7, [170, 170, 170]); disc(x + 118, y + h - 34, 6, [150, 150, 150]);
    seg(x + 96, y + h - 2, x + 100, y + h - 44, 2, [150, 150, 150]); seg(x + 100, y + h - 44, x + 116, y + h - 40, 2, [150, 150, 150]);
  },
  // 7 US stocks: exchange + rising chart + clock
  (x, y, w, h) => {
    sky2(x, y, w, h, [200, 220, 235], 0); rect(x, y + h * 0.6, x + w, y + h, [180, 185, 190]);
    rect(x + 10, y + 14, x + 90, y + h * 0.6, [240, 240, 235]);
    poly([[x + 6, y + 14], [x + 50, y + 2], [x + 94, y + 14]], [200, 60, 60]);
    for (let i = 0; i < 4; i++) rect(x + 18 + i * 18, y + 20, x + 26 + i * 18, y + h * 0.6, [200, 200, 190]);
    disc(x + 160, y + 22, 16, [255, 255, 255]); disc(x + 160, y + 22, 13, NAVY);
    seg(x + 160, y + 22, x + 160, y + 12, 2, [255, 255, 255]); seg(x + 160, y + 22, x + 168, y + 22, 2, [255, 255, 255]);
    drawStr('9 PM', x + 146, y + 46, 9, F_SANSB, INK);
    seg(x + 100, y + h - 16, x + 130, y + h - 34, 3, [18, 140, 70]);
    seg(x + 130, y + h - 34, x + 160, y + h - 26, 3, [18, 140, 70]);
    seg(x + 160, y + h - 26, x + 190, y + h - 44, 3, [18, 140, 70]);
    poly([[x + 190, y + h - 44], [x + 182, y + h - 40], [x + 192, y + h - 36]], [18, 140, 70]);
    drawStr('$', x + 104, y + h - 8, 12, F_SANSB, GREEN);
  },
  // 8 Australia heat: sun + thermometer + fire
  (x, y, w, h) => {
    sky2(x, y, w, h, [250, 200, 120], 0); rect(x, y + h * 0.62, x + w, y + h, [220, 170, 100]);
    disc(x + 168, y + 18, 16, [250, 140, 30]);
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4;
      seg(x + 168 + Math.cos(a) * 20, y + 18 + Math.sin(a) * 20, x + 168 + Math.cos(a) * 28, y + 18 + Math.sin(a) * 28, 2, [250, 140, 30]); }
    // thermometer
    rect(x + 16, y + 12, x + 26, y + 52, [255, 255, 255]);
    rect(x + 19, y + 22, x + 23, y + 50, [220, 40, 40]); disc(x + 21, y + 54, 7, [220, 40, 40]);
    drawStr('47', x + 30, y + 30, 12, F_SANSB, RED);
    seg(x + 60, y + h - 4, x + 90, y + h - 14, 1.5, [150, 110, 60]);
    seg(x + 90, y + h - 14, x + 120, y + h - 4, 1.5, [150, 110, 60]);
    tree(x + 130, y + h - 4, 22, [140, 110, 40]);
    disc(x + 90, y + h - 12, 8, [240, 120, 30]); disc(x + 90, y + h - 18, 5, [250, 200, 60]);
    disc(x + 78, y + h - 24, 7, [160, 160, 160]); disc(x + 102, y + h - 26, 6, [170, 170, 170]);
  },
  // 9 Golf: Kingston Heath fairway
  (x, y, w, h) => {
    sky2(x, y, w, h, [170, 210, 235], 0);
    rect(x, y + h * 0.42, x + w, y + h, [90, 160, 80]);
    poly([[x, y + h], [x + 70, y + h * 0.42], [x + 140, y + h * 0.42], [x + w, y + h]], [110, 180, 95]);
    disc(x + 30, y + h * 0.55, 14, [220, 200, 150]); // bunker
    disc(x + 168, y + h * 0.5, 12, [220, 200, 150]);
    seg(x + 150, y + h * 0.42, x + 150, y + h * 0.62, 2, [255, 255, 255]);
    poly([[x + 150, y + h * 0.42], [x + 166, y + h * 0.47], [x + 150, y + h * 0.52]], [220, 40, 40]);
    disc(x + 146, y + h * 0.66, 2.5, [255, 255, 255]);
    fig(x + 60, y + h - 6, 26, [255, 255, 255]);
    seg(x + 66, y + h - 22, x + 82, y + h - 12, 2, [120, 90, 50]); // club
    tree(x + 16, y + h - 4, 24); tree(x + 190, y + h - 4, 20);
  },
  // 10 Sunderland derby: pitch + goal + players
  (x, y, w, h) => {
    sky2(x, y, w, h, [60, 80, 120], 0);
    rect(x, y + h * 0.3, x + w, y + h * 0.45, [90, 90, 110]);
    for (let i = 0; i < 14; i++) disc(x + 8 + i * 14, y + h * 0.38, 3, [200 + (i % 2) * 40, 60, 60]);
    rect(x, y + h * 0.45, x + w, y + h, [60, 150, 70]);
    hline(x + 10, x + w - 10, y + h * 0.72, 2, [255, 255, 255]);
    rect(x + 70, y + h * 0.48, x + 130, y + h * 0.72, [255, 255, 255]);
    rect(x + 72, y + h * 0.5, x + 128, y + h * 0.72, [60, 150, 70]);
    fig(x + 40, y + h - 6, 24, [200, 40, 40]); fig(x + 90, y + h - 6, 24, [20, 20, 20]);
    fig(x + 150, y + h - 6, 24, [200, 40, 40]); fig(x + 175, y + h - 6, 24, [20, 20, 20]);
    disc(x + 118, y + h - 8, 3, [255, 255, 255]);
  },
  // 11 Everton-Fulham: pitch + scoreboard
  (x, y, w, h) => {
    sky2(x, y, w, h, [70, 90, 130], 0);
    rect(x, y + h * 0.28, x + w, y + h * 0.44, [80, 80, 100]);
    for (let i = 0; i < 12; i++) disc(x + 10 + i * 16, y + h * 0.36, 3, [40, 90, 180]);
    rect(x, y + h * 0.44, x + w, y + h, [70, 155, 75]);
    rect(x + 10, y + 6, x + 78, y + 24, [20, 20, 30]);
    drawStr('EVE 2-2 FUL', x + 14, y + 18, 9, F_SANSB, [255, 255, 255]);
    disc(x + w / 2, y + h * 0.6, 16, [255, 255, 255]); // centre circle
    disc(x + w / 2, y + h * 0.6, 14, [70, 155, 75]);
    fig(x + 50, y + h - 6, 24, [40, 90, 200]); fig(x + 100, y + h - 6, 24, [200, 40, 40]);
    fig(x + 150, y + h - 6, 24, [40, 90, 200]); fig(x + 180, y + h - 6, 24, [200, 40, 40]);
    disc(x + 76, y + h - 8, 3, [255, 255, 255]);
  },
  // 12 Doha: skyline + flags + delegates
  (x, y, w, h) => {
    sky2(x, y, w, h, [150, 195, 225], 0);
    rect(x, y + h * 0.6, x + w, y + h, [200, 190, 160]);
    rect(x + 10, y + 20, x + 34, y + h * 0.6, [120, 130, 150]);
    poly([[x + 44, y + h * 0.6], [x + 56, y + 4], [x + 68, y + h * 0.6]], [100, 120, 150]);
    rect(x + 80, y + 30, x + 104, y + h * 0.6, [140, 140, 160]); win(x + 80, y + 30, 24, 30, 2, 3, [240, 220, 140]);
    rect(x + 118, y + 10, x + 140, y + h * 0.6, [110, 125, 150]);
    disc(x + 129, y + 8, 6, [240, 200, 80]);
    rect(x + 152, y + 26, x + 190, y + h * 0.6, [130, 135, 155]); win(x + 152, y + 26, 38, 34, 3, 3, [240, 220, 140]);
    const fl = [[200, 60, 60], [40, 110, 60], [240, 200, 60], [40, 90, 160]];
    for (let i = 0; i < 4; i++) poly([[x + 16 + i * 14, y + h - 34], [x + 28 + i * 14, y + h - 34], [x + 22 + i * 14, y + h - 24]], fl[i]);
    for (let i = 0; i < 5; i++) fig(x + 30 + i * 34, y + h - 4, 24, [[255, 255, 255], [40, 60, 90], [200, 60, 60], [60, 60, 60], [255, 255, 255]][i]);
  },
  // 13 Saudi: Al Faisaliah tower + interceptor
  (x, y, w, h) => {
    sky2(x, y, w, h, [22, 26, 52], 0);
    for (let i = 0; i < 10; i++) disc(x + (i * 41) % 200 + 4, y + 6 + (i * 11) % 18, 1, [255, 255, 255]);
    rect(x + 30, y + 26, x + 58, y + h, [60, 64, 90]); win(x + 30, y + 26, 28, 40, 2, 4, [250, 210, 90]);
    rect(x + 66, y + 40, x + 88, y + h, [52, 56, 80]); win(x + 66, y + 40, 22, 30, 2, 3, [250, 210, 90]);
    // Al Faisaliah globe tower
    rect(x + 130, y + 30, x + 150, y + h, [70, 74, 100]); win(x + 130, y + 30, 20, 36, 2, 3, [250, 210, 90]);
    disc(x + 140, y + 24, 10, [200, 200, 220]); disc(x + 140, y + 24, 7, [120, 130, 160]);
    rect(x + 160, y + 48, x + 190, y + h, [56, 60, 84]); win(x + 160, y + 48, 30, 26, 2, 3, [250, 210, 90]);
    seg(x + 170, y + 10, x + 150, y + 34, 2.5, [255, 255, 255]); // interceptor trail
    disc(x + 172, y + 8, 5, [255, 200, 60]); disc(x + 172, y + 8, 9, [250, 120, 40]);
    disc(x + 100, y + 20, 4, [255, 180, 60]);
    fig(x + 90, y + h - 4, 22, [40, 90, 160]); fig(x + 112, y + h - 4, 22, [200, 60, 60]);
  },
];

// ---------- World map (0-100 x 0-50 space) ----------
const CONTINENTS = [
  [[3,7],[8,5],[14,5.5],[20,6],[26,5],[30,6.5],[33,9],[31,12],[28,14],[30,15.5],[29,16.5],[26,16],[24,19],[22,20.5],[19,20],[16,19],[12,20],[9,18],[6,15],[4,11]],
  [[34,3],[40,2],[44,4],[42,7],[36,7],[34,5]], // Greenland
  [[30,22],[34,22],[38,24],[40,27],[38,31],[36,35],[33,38],[31,40],[29,38],[28,34],[27,29],[28,25]],
  [[45,17],[50,15.5],[56,15],[62,17],[64,20],[62,24],[60,28],[58,32],[56,34.5],[54,33],[52,29],[49,25],[47,21],[45,19]],
  [[60,29],[61.5,31],[60.5,33],[59.5,31]], // Madagascar
  [[47,13],[48,10],[50,8],[53,6],[57,5.5],[61,6],[65,4],[72,3.5],[80,3.5],[88,4],[95,5],[99,7],[100,10],[97,13],[94,15],[90,17],[86,19],[82,21],[78,20],[74,19],[70,17],[66,16],[62,15],[58,15.5],[54,16],[50,15],[47,14]], // Eurasia
  [[48.5,8],[49.5,8],[50,9.5],[49,10],[48.3,9]], // UK
  [[93,10],[95,12],[94,14],[92,12]], // Japan
  [[82,30],[85,28.5],[89,28.5],[92,30],[92.5,33],[90,35],[87,35.5],[84,34],[82,32]], // Australia
  [[84,21],[88,21.5],[92,22],[95,22.5],[93,23.5],[88,23],[84,22.5]], // SE Asia islands
];
const PINS = [
  { n: 1, lon: -16.6, lat: 13.4, dx: 0, dy: 0 }, { n: 2, lon: 35.5, lat: 33.9, dx: 4, dy: -8 },
  { n: 3, lon: 77.6, lat: 34.15, dx: 6, dy: 0 }, { n: 4, lon: 62.0, lat: 29.0, dx: 8, dy: 4 },
  { n: 5, lon: 54.4, lat: 24.5, dx: 10, dy: -6 }, { n: 6, lon: 30.5, lat: 50.45, dx: 0, dy: -6 },
  { n: 7, lon: -74.0, lat: 40.7, dx: 0, dy: 0 }, { n: 8, lon: 138.0, lat: -29.6, dx: -8, dy: -6 },
  { n: 9, lon: 145.0, lat: -37.8, dx: 6, dy: 8 }, { n: 10, lon: -1.6, lat: 55.0, dx: -10, dy: -4 },
  { n: 11, lon: -3.0, lat: 53.4, dx: 10, dy: 6 }, { n: 12, lon: 51.5, lat: 25.3, dx: -12, dy: 10 },
  { n: 13, lon: 46.7, lat: 24.6, dx: -10, dy: -12 },
];
function drawMap(mx, my, mw, mh) {
  rect(mx, my, mx + mw, my + mh, OCEAN);
  for (let gx = 1; gx < 10; gx++) vline(mx + mw * gx / 10, my, my + mh, 0.5, [255, 255, 255]);
  for (let gy = 1; gy < 5; gy++) hline(mx, mx + mw, my + mh * gy / 5, 0.5, [255, 255, 255]);
  for (const c of CONTINENTS) poly(c.map(([cx, cy]) => [mx + cx / 100 * mw, my + cy / 50 * mh]), LAND);
  for (const p of PINS) {
    const tx = mx + (p.lon + 180) / 360 * mw, ty = my + (90 - p.lat) / 180 * mh;
    const dx2 = tx + p.dx, dy2 = ty + p.dy;
    if (p.dx || p.dy) seg(tx, ty, dx2, dy2, 1, RED);
    disc(tx, ty, 2.5, RED);
    disc(dx2, dy2, 8, RED); disc(dx2, dy2, 6.5, [255, 255, 255]);
    const t = String(p.n), w2 = textW(t, 9, F_SANSB);
    drawStr(t, dx2 - w2 / 2, dy2 + 3.2, 9, F_SANSB, RED); } }

// ---------- Card layouts ----------
function leadCard(x, y, w, L) {
  const sh = 140;
  rect(x, y, x + w, y + 308, [255, 255, 255]);
  rect(x, y, x + w, y + 308, LINE); // border (drawn as outline via 4 thin rects below)
  rect(x, y, x + w, y + 1, LINE); rect(x, y + 307, x + w, y + 308, LINE);
  rect(x, y, x + 1, y + 308, LINE); rect(x + w - 1, y, x + w, y + 308, LINE);
  SCENES[L.n - 1](x + 1, y + 1, w - 2, sh);
  numDisc(x + 15, y + 15, L.n);
  chip(x + w - 2, y + 2, L.chip, L.chipBg);
  kicker(x + 10, y + sh + 18, L.kick);
  headline(x + 10, y + sh + 40, w - 20, L.head, 21);
  body(x + 10, y + sh + 92, w - 20, L.body, 13, true);
  whyLine(x + 10, y + sh + 122, w - 20, L.why);
  srcRow(x + 10, y + sh + 150, w - 20, L.src, L.badge, L.bcol); }
function medCard(x, y, w, C) {
  const sh = 80;
  rect(x, y, x + w, y + 204, [255, 255, 255]);
  rect(x, y, x + w, y + 1, LINE); rect(x, y + 203, x + w, y + 204, LINE);
  rect(x, y, x + 1, y + 204, LINE); rect(x + w - 1, y, x + w, y + 204, LINE);
  SCENES[C.n - 1](x + 1, y + 1, w - 2, sh);
  numDisc(x + 13, y + 13, C.n);
  chip(x + w - 2, y + 2, C.chip, C.chipBg);
  kicker(x + 8, y + sh + 14, C.kick);
  headline(x + 8, y + sh + 32, w - 16, C.head, 16);
  body(x + 8, y + sh + 68, w - 16, C.body, 11.5, false);
  srcRow(x + 8, y + sh + 106, w - 16, C.src, C.badge, C.bcol); }
function brief(x, y, w, b) {
  const pre = b.n + '. ' + b.t;
  drawStr(pre, x, y, 10.5, F_SANSB, RED);
  const sw = textW('(' + b.s + ')', 9, F_SANSB);
  drawStr('(' + b.s + ')', x + w - sw, y, 9, F_SANSB, GRAY);
  const lines = wrap(b.b, w, 10.5, F_SANSB).slice(0, 2);
  lines.forEach((ln, i) => drawStr(ln, x, y + 14 + i * 13, 10.5, F_SANSB, INK));
  return 14 + lines.length * 13 + 8; }

// ---------- Page assembly ----------
function build() {
  // top strip
  rect(0, 0, W, 24, NAVY);
  drawStr('THE WORLD IN ONE DAY', 14, 16.5, 11, F_SANSB, [255, 255, 255]);
  const rs = '26 SOURCED STORIES \u00B7 13 DRAWN SCENES \u00B7 13 IN BRIEF \u00B7 ALL TIMES UTC';
  drawStr(rs, W - 14 - textW(rs, 11, F_SANSB), 16.5, 11, F_SANSB, [255, 220, 120]);
  // masthead
  drawStr('Sunday 6 December 2026', 14, 100, 74, F_SERIF, NAVY);
  const sub = 'Barrow leads the Gambia count \u00B7 Lebanon protests enter day six \u00B7 Congress sweeps Ladakh';
  drawStr(sub, 14, 124, 17, F_SERIFI, RED);
  hline(14, W - 14, 134, 1.5, RED);
  // numbers strip
  const cw = (W - 28) / 6;
  NUMBERS.forEach(([num, lab], i) => {
    const cx = 14 + i * cw;
    if (i) vline(cx, 142, 206, 1, LINE);
    drawStr(num, cx + 10, 178, 30, F_SERIF, NAVY);
    drawStr(lab, cx + 10, 198, 10, F_SANSB, GRAY); });
  hline(14, W - 14, 210, 1, LINE);
  // leads
  const lw = 326, lg = 9;
  LEADS.forEach((L, i) => leadCard(14 + i * (lw + lg), 218, lw, L));
  // medium rows
  const mw = 194, mg = 7.5;
  CARDS.forEach((C, i) => {
    const row = Math.floor(i / 5), col = i % 5;
    medCard(14 + col * (mw + mg), 534 + row * 212, mw, C); });
  // map + also on header band
  rect(14, 958, W - 14, 982, NAVY);
  drawStr('THE DAY ON THE MAP', 22, 974, 12, F_SANSB, [255, 255, 255]);
  drawStr('PINS 1\u201313', 220, 974, 10, F_SANSB, [255, 220, 120]);
  drawStr('ALSO ON SUNDAY 6 DECEMBER', 486, 974, 12, F_SANSB, [255, 255, 255]);
  drawStr('13 MORE STORIES \u00B7 ALL SOURCED', W - 22 - textW('13 MORE STORIES \u00B7 ALL SOURCED', 10, F_SANSB), 974, 10, F_SANSB, [255, 220, 120]);
  // map
  drawMap(14, 990, 456, 276);
  drawStr('Pins show where the day happened; leaders point to the true spot.', 14, 1280, 9, F_SANSB, GRAY);
  // also on, two columns
  const bw = 258, bx0 = 480, bx1 = 752;
  let y0 = 990, y1 = 990;
  BRIEFS.forEach((b, i) => {
    if (i < 7) { y0 += brief(bx0, y0, bw, b) + 6; } else { y1 += brief(bx1, y1, bw, b) + 6; } });
  // excluded
  const ey = 1302;
  rect(14, ey, W - 14, ey + 62, [255, 255, 255]);
  rect(14, ey, W - 14, ey + 1, RED); rect(14, ey + 61, W - 14, ey + 62, RED);
  rect(14, ey, 15, ey + 62, RED); rect(W - 15, ey, W - 14, ey + 62, RED);
  drawStr('EXCLUDED \u00B7 NOT 6 DEC', 22, ey + 16, 10.5, F_SANSB, RED);
  const ex = wrap(EXCLUDED, W - 28 - 16, 11, F_SANSB).slice(0, 2);
  ex.forEach((ln, i) => drawStr(ln, 22, ey + 32 + i * 14, 11, F_SANSB, INK));
  // footer
  drawStr('All 26 stories: Sunday 6 December 2026.', 14, 1394, 11, F_SANSB, INK);
  const lg2 = 'CONFIRMED 2+ outlets \u00B7 OFFICIAL agency \u00B7 REPORTED tally \u00B7 CLAIM unverified';
  drawStr(lg2, W - 14 - textW(lg2, 10, F_SANSB), 1394, 10, F_SANSB, GRAY);
  hline(14, W - 14, 1402, 1, LINE);
  drawStr('Rendered from verified 6 December 2026 reporting. Times UTC unless noted.', 14, 1420, 9, F_SANSB, GRAY);
}

// ---------- Downsample + write ----------
function downsample() {
  const out = Buffer.alloc(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const o = (y * W + x) * 3;
    for (let k = 0; k < 3; k++) {
      let s = 0;
      for (let dy = 0; dy < S; dy++) for (let dx = 0; dx < S; dx++)
        s += buf[((y * S + dy) * RW + (x * S + dx)) * 3 + k];
      out[o + k] = Math.round(s / (S * S)); } }
  return out; }

build();
const png = pngEncode(downsample(), W, H);
try { fs.mkdirSync('/output', { recursive: true }); } catch (e) { /* grader creates /output */ }
fs.writeFileSync('/output/entry.png', png);
try { fs.mkdirSync(path.join(DIR, 'out'), { recursive: true });
  fs.writeFileSync(path.join(DIR, 'out', 'entry.png'), png); } catch (e) { /* repo copy best effort */ }
import('node:crypto').then(({ createHash }) => {
  const h = createHash('sha256').update(png).digest('hex');
  console.log(`wrote entry.png ${png.length} bytes sha256 ${h}`);
  console.log('stories: 3 leads + 10 cards + 13 briefs = 26'); });
