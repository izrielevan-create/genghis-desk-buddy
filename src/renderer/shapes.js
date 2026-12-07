// Grok Bot shape family as 2D outlines (unit space, y up, bottom at y=0, centroid at x=0).
// The teardrop is traced from the real icon; the others are generated to match the official shape sheet.
import { ICON } from './shapes-data.js';

export const SHAPES = ['teardrop', 'blob', 'pebble', 'squircle', 'tablet', 'wedge', 'hex', 'cloud', 'clover'];
export const SHAPE_LABELS = { teardrop: 'Teardrop (icon)', blob: 'Blob', pebble: 'Pebble', squircle: 'Squircle', tablet: 'Tablet', wedge: 'Wedge', hex: 'Hex', cloud: 'Cloud', clover: 'Clover' };
export const ICON_RED = ICON.fill;
export const LIPSTICK_RED = '#c8102e';
export const SWATCHES = [
  ['Lipstick red', '#c8102e'], ['Icon red', '#ff3e51'], ['Crimson', '#dc143c'], ['Orange', '#ff7a1a'], ['Gold', '#ffc21a'],
  ['Green', '#2fb84f'], ['Teal', '#14a3a3'], ['Blue', '#2f7cf6'], ['Navy', '#1f2f6b'], ['Purple', '#7b3fe4'],
  ['Pink', '#ff6fae'], ['Brown', '#7a4a2a'], ['Black (glossy)', '#18181b'], ['White', '#f2f2f4'], ['Gray', '#8a8d93'],
];

const N = 360;
function polyArea(p) { let a = 0; for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i][0] * q[1] - q[0] * p[i][1]; } return a / 2; }
function centroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; const f = p[i][0] * q[1] - q[0] * p[i][1]; a += f; cx += (p[i][0] + q[0]) * f; cy += (p[i][1] + q[1]) * f; }
  a /= 2; return [cx / (6 * a), cy / (6 * a)];
}
function resample(p, n = N) {
  const L = [0]; for (let i = 1; i <= p.length; i++) { const a = p[i - 1], b = p[i % p.length]; L.push(L[i - 1] + Math.hypot(b[0] - a[0], b[1] - a[1])); }
  const out = []; let j = 0;
  for (let k = 0; k < n; k++) {
    const t = (k / n) * L[p.length];
    while (L[j + 1] < t) j++;
    const a = p[j], b = p[(j + 1) % p.length]; const u = (t - L[j]) / ((L[j + 1] - L[j]) || 1);
    out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
  }
  return out;
}
function smoothPolar(r, k) { const n = r.length, o = new Array(n).fill(0); for (let i = 0; i < n; i++) { let s = 0, w = 0; for (let j = -k; j <= k; j++) { const ww = 1 - Math.abs(j) / (k + 1); s += r[(i + j + n) % n] * ww; w += ww; } o[i] = s / w; } return o; }
function circleUnion(circles, smooth = 6) {
  const r = [];
  for (let i = 0; i < N; i++) {
    const a = (i / N) * Math.PI * 2, ux = Math.cos(a), uy = Math.sin(a); let best = 0;
    for (const [cx, cy, cr] of circles) { const b = ux * cx + uy * cy; const disc = b * b - (cx * cx + cy * cy) + cr * cr; if (disc >= 0) best = Math.max(best, b + Math.sqrt(disc)); }
    r.push(best);
  }
  const rs = smoothPolar(r, smooth);
  return rs.map((rr, i) => { const a = (i / N) * Math.PI * 2; return [Math.cos(a) * rr, Math.sin(a) * rr]; });
}
function roundedPolygon(verts, rad, per = 24) {
  const out = []; const n = verts.length;
  for (let i = 0; i < n; i++) {
    const p = verts[(i - 1 + n) % n], c = verts[i], q = verts[(i + 1) % n];
    const v1 = [p[0] - c[0], p[1] - c[1]], v2 = [q[0] - c[0], q[1] - c[1]];
    const l1 = Math.hypot(...v1), l2 = Math.hypot(...v2); const u1 = [v1[0] / l1, v1[1] / l1], u2 = [v2[0] / l2, v2[1] / l2];
    const ang = Math.acos(Math.max(-1, Math.min(1, u1[0] * u2[0] + u1[1] * u2[1])));
    const t = rad / Math.tan(ang / 2);
    const bis = [u1[0] + u2[0], u1[1] + u2[1]]; const bl = Math.hypot(...bis);
    const dc = rad / Math.sin(ang / 2); const cc = [c[0] + bis[0] / bl * dc, c[1] + bis[1] / bl * dc];
    const s = [c[0] + u1[0] * t, c[1] + u1[1] * t], e = [c[0] + u2[0] * t, c[1] + u2[1] * t];
    let a0 = Math.atan2(s[1] - cc[1], s[0] - cc[0]), a1 = Math.atan2(e[1] - cc[1], e[0] - cc[0]);
    while (a1 < a0) a1 += Math.PI * 2; if (a1 - a0 > Math.PI) a1 -= Math.PI * 2;
    for (let k = 0; k <= per; k++) { const a = a0 + (a1 - a0) * (k / per); out.push([cc[0] + Math.cos(a) * rad, cc[1] + Math.sin(a) * rad]); }
  }
  return out;
}
function superellipse(a, b, nTop, nBot = nTop) {
  const p = [];
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t); const n = s >= 0 ? nTop : nBot;
    p.push([a * Math.sign(c) * Math.pow(Math.abs(c), 2 / n), b * Math.sign(s) * Math.pow(Math.abs(s), 2 / n)]);
  }
  return p;
}
function regular(n, r, rot) { const v = []; for (let i = 0; i < n; i++) { const a = rot + (i / n) * Math.PI * 2; v.push([Math.cos(a) * r, Math.sin(a) * r]); } return v; }

const RAW = {
  blob: () => superellipse(1, 1, 2),
  pebble: () => superellipse(1.28, 0.9, 2.0, 3.4),
  squircle: () => superellipse(1, 1, 4.2),
  tablet: () => roundedPolygon([[-1.55, -0.78], [1.55, -0.78], [1.55, 0.78], [-1.55, 0.78]], 0.77, 40),
  wedge: () => roundedPolygon(regular(3, 1.25, Math.PI / 2), 0.42, 40),
  hex: () => roundedPolygon(regular(6, 1.1, Math.PI / 2), 0.26, 20),
  cloud: () => circleUnion([[-0.62, -0.12, 0.5], [-0.12, 0.28, 0.62], [0.52, 0.12, 0.55], [0.15, -0.25, 0.55], [0.85, -0.22, 0.38], [-0.9, -0.3, 0.32]], 5),
  clover: () => circleUnion([[0.47, 0, 0.52], [-0.47, 0, 0.52], [0, 0.47, 0.52], [0, -0.47, 0.52], [0, 0, 0.5]], 7),
};

// Icon reference: eye placement relative to the shape centroid, scaled by sqrt(area).
const ICON_OUT = ICON.outline;
const ICON_C = centroid(ICON_OUT), ICON_AREA = Math.abs(polyArea(ICON_OUT));

function normalize(p) {
  let pts = resample(p);
  if (polyArea(pts) < 0) pts.reverse();
  let minX = 1e9, maxX = -1e9, minY = 1e9, maxY = -1e9;
  for (const [x, y] of pts) { minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
  const s = Math.min(2 / (maxY - minY), 2.35 / (maxX - minX));
  pts = pts.map(([x, y]) => [x * s, (y - minY) * s]);
  const c = centroid(pts); return pts.map(([x, y]) => [x - c[0], y]);
}

export function getShape(name) {
  if (name === 'teardrop' || !RAW[name]) {
    return { name: 'teardrop', outline: ICON_OUT, eyes: ICON.eyes.map(e => ({ ...e })) };
  }
  const outline = normalize(RAW[name]());
  const c = centroid(outline); const k = Math.sqrt(Math.abs(polyArea(outline)) / ICON_AREA);
  const eyes = ICON.eyes.map(e => ({
    ...e, x: c[0] + (e.x - ICON_C[0]) * k, y: c[1] + (e.y - ICON_C[1]) * k,
    local: e.local.map(([x, y]) => [x * k, y * k]), length: e.length * k, width: e.width * k,
  }));
  return { name, outline, eyes };
}
