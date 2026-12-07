// Genghis character: procedural glossy coral-red teardrop blob with white pill eyes.
// Optional: swap in any rigged .glb (config.model = 'robot' or an absolute path).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

import { getShape, LIPSTICK_RED } from './shapes.js';

export const CORAL = LIPSTICK_RED;

function makeSparkTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const g = c.getContext('2d');
  g.translate(32, 32);
  const grd = g.createRadialGradient(0, 0, 0, 0, 0, 30);
  grd.addColorStop(0, 'rgba(255,255,255,1)'); grd.addColorStop(0.3, 'rgba(255,240,190,0.9)'); grd.addColorStop(1, 'rgba(255,210,90,0)');
  g.fillStyle = grd;
  g.beginPath();
  for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; const r = i % 2 ? 7 : 30; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); }
  g.closePath(); g.fill();
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// ---- inflated "vinyl toy" body: front silhouette == outline exactly, rounded rim, gently domed face ----
const T = 0.34;   // half thickness at the face
const R = 0.40;   // rim rounding radius (distance from the silhouette edge)
function makeDistance(outline) {
  const n = outline.length, ax = new Float64Array(n), ay = new Float64Array(n), bx = new Float64Array(n), by = new Float64Array(n);
  for (let i = 0; i < n; i++) { const a = outline[i], b = outline[(i + 1) % n]; ax[i] = a[0]; ay[i] = a[1]; bx[i] = b[0] - a[0]; by[i] = b[1] - a[1]; }
  return (x, y) => {
    let best = 1e9;
    for (let i = 0; i < n; i++) {
      const px = x - ax[i], py = y - ay[i]; const l2 = bx[i] * bx[i] + by[i] * by[i];
      let t = l2 ? (px * bx[i] + py * by[i]) / l2 : 0; t = t < 0 ? 0 : (t > 1 ? 1 : t);
      const dx = px - bx[i] * t, dy = py - by[i] * t; const d = dx * dx + dy * dy; if (d < best) best = d;
    }
    return Math.sqrt(best);
  };
}
function polyCentroid(p) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; const f = p[i][0] * q[1] - q[0] * p[i][1]; a += f; cx += (p[i][0] + q[0]) * f; cy += (p[i][1] + q[1]) * f; }
  a /= 2; return [cx / (6 * a), cy / (6 * a)];
}
function buildBody(outline) {
  const dist = makeDistance(outline);
  const c = polyCentroid(outline);
  const n = outline.length, M = 28;
  // inradius-ish for the dome term
  let dmax = 0; for (let k = 1; k <= 8; k++) { const s = k / 8; for (let i = 0; i < n; i += 12) { const d = dist(c[0] + (outline[i][0] - c[0]) * (1 - s), c[1] + (outline[i][1] - c[1]) * (1 - s)); if (d > dmax) dmax = d; } }
  const height = (d) => {
    const e = Math.min(d / R, 1); const edge = Math.sqrt(Math.max(0, 1 - (1 - e) * (1 - e)));
    const dd = Math.min(d / dmax, 1); const dome = dd * dd * (3 - 2 * dd);
    return T * (0.9 * edge + 0.1 * dome);
  };
  const pos = []; const idx = [];
  // front: center + rings; back mirrors; ring M shared (z=0)
  const ringS = (k) => 1 - Math.pow(1 - k / M, 2.2);
  const front = [], back = [];
  const zc = height(dist(c[0], c[1]));
  pos.push(c[0], c[1], zc); const fc = 0; pos.push(c[0], c[1], -zc); const bc = 1;
  const vid = (arr, k, i) => arr[k][i];
  for (let k = 1; k <= M; k++) {
    front[k] = []; back[k] = [];
    const s = ringS(k);
    for (let i = 0; i < n; i++) {
      const x = c[0] + (outline[i][0] - c[0]) * s, y = c[1] + (outline[i][1] - c[1]) * s;
      const z = k === M ? 0 : height(dist(x, y));
      front[k][i] = pos.length / 3; pos.push(x, y, z);
      if (k === M) back[k][i] = front[k][i]; else { back[k][i] = pos.length / 3; pos.push(x, y, -z); }
    }
  }
  // soften the medial-axis crease (tip ridge) with a z-only Laplacian pass, leaving the rounded rim untouched
  {
    const Z = []; for (let k = 1; k < M; k++) { Z[k] = new Float64Array(n); for (let i = 0; i < n; i++) Z[k][i] = pos[front[k][i] * 3 + 2]; }
    const W = []; for (let k = 1; k < M; k++) { W[k] = new Float64Array(n); for (let i = 0; i < n; i++) { const vi = front[k][i] * 3; const d = dist(pos[vi], pos[vi + 1]); const e = Math.min(1, Math.max(0, (d - R * 0.22) / (R * 0.5))); W[k][i] = e * e * (3 - 2 * e); } }
    for (let it = 0; it < 60; it++) {
      for (let k = 1; k < M - 1; k++) {
        const nz = new Float64Array(n);
        for (let i = 0; i < n; i++) {
          const up = k + 1 < M ? Z[k + 1][i] : 0, dn = k > 1 ? Z[k - 1][i] : zc;
          const avg = (up + dn + Z[k][(i + 1) % n] + Z[k][(i - 1 + n) % n]) / 4;
          nz[i] = Z[k][i] + (avg - Z[k][i]) * 0.5 * W[k][i];
        }
        Z[k] = nz;
      }
    }
    for (let k = 1; k < M; k++) for (let i = 0; i < n; i++) { pos[front[k][i] * 3 + 2] = Z[k][i]; pos[back[k][i] * 3 + 2] = -Z[k][i]; }
  }
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; idx.push(fc, front[1][i], front[1][j]); idx.push(bc, back[1][j], back[1][i]); }
  for (let k = 1; k < M; k++) for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    idx.push(front[k][i], front[k + 1][i], front[k + 1][j], front[k][i], front[k + 1][j], front[k][j]);
    idx.push(back[k][i], back[k + 1][j], back[k + 1][i], back[k][i], back[k][j], back[k + 1][j]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
  return { geo: g, surfaceZ: (x, y) => height(dist(x, y)), dist };
}

// conforming flat eye: local outline (long axis = +y) triangulated as a fan with rings so it hugs the curved face
function makeEyeGeo(local, rings = 5) {
  const n = local.length; const loc = [[0, 0]];
  for (let k = 1; k <= rings; k++) { const s = k / rings; for (let i = 0; i < n; i++) loc.push([local[i][0] * s, local[i][1] * s]); }
  const idx = [];
  for (let i = 0; i < n; i++) idx.push(0, 1 + i, 1 + (i + 1) % n);
  for (let k = 1; k < rings; k++) for (let i = 0; i < n; i++) { const a = 1 + (k - 1) * n + i, b = 1 + (k - 1) * n + (i + 1) % n, c2 = 1 + k * n + i, d = 1 + k * n + (i + 1) % n; idx.push(a, c2, d, a, d, b); }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(loc.length * 3), 3)); g.setIndex(idx);
  return { geo: g, loc };
}
function arcLocal(len, wid) {
  // happy "∩" arc band in local space (outer arc, round cap, inner arc, round cap)
  const r = len * 0.3, th = 0.075, yo = -r * 0.35, seg = 28, cap = 8; const pts = [];
  for (let i = 0; i <= seg; i++) { const a = Math.PI * (i / seg); pts.push([Math.cos(a) * (r + th / 2), Math.sin(a) * (r + th / 2) + yo]); }
  for (let i = 1; i < cap; i++) { const a = Math.PI + Math.PI * (i / cap); pts.push([-r + Math.cos(a) * th / 2, yo + Math.sin(a) * th / 2]); }
  for (let i = seg; i >= 0; i--) { const a = Math.PI * (i / seg); pts.push([Math.cos(a) * (r - th / 2), Math.sin(a) * (r - th / 2) + yo]); }
  for (let i = 1; i < cap; i++) { const a = Math.PI + Math.PI * (i / cap); pts.push([r + Math.cos(a) * th / 2, yo + Math.sin(a) * th / 2]); }
  return pts;
}
function makeArcGeo(local) {
  const v2 = local.map(([x, y]) => new THREE.Vector2(x, y));
  const tris = THREE.ShapeUtils.triangulateShape(v2, []);
  const idx = []; for (const t of tris) idx.push(t[0], t[1], t[2]);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(local.length * 3), 3)); g.setIndex(idx);
  return { geo: g, loc: local };
}

export function createBlob(opts = {}) {
  const shape = getShape(opts.shape || 'teardrop');
  const colorHex = opts.color || CORAL;
  const root = new THREE.Group();        // on the ground (y=0); moved for hops
  const body = new THREE.Group();        // squash/stretch pivot at the ground
  root.add(body);
  const spin = new THREE.Group();        // facing / tilt
  body.add(spin);

  const { geo, surfaceZ } = buildBody(shape.outline);
  const mat = new THREE.MeshStandardMaterial({ color: new THREE.Color(colorHex), roughness: 0.32, metalness: 0 });
  const flatMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(colorHex) });
  const blob = new THREE.Mesh(geo, mat); blob.name = 'genghis-body';
  spin.add(blob);
  let baseColor = new THREE.Color(colorHex);

  // eyes
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xffffff, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const eyes = shape.eyes.map((e, idx) => {
    const pill = makeEyeGeo(e.local, 5);
    const arc = makeArcGeo(arcLocal(e.length, e.width));
    const mPill = new THREE.Mesh(pill.geo, eyeMat), mArc = new THREE.Mesh(arc.geo, eyeMat);
    mArc.visible = false; spin.add(mPill); spin.add(mArc);
    return { e, idx, pill, arc, mPill, mArc };
  });
  function placeEye(eg, mesh, cx, cy, ang, sx, sy, lift = 0.008) {
    const ca = Math.cos(ang), sa = Math.sin(ang); const a = mesh.geometry.attributes.position;
    for (let i = 0; i < eg.loc.length; i++) {
      const lx = eg.loc[i][0] * sx, ly = eg.loc[i][1] * sy;
      const x = cx + lx * ca - ly * sa, y = cy + lx * sa + ly * ca;
      a.setXYZ(i, x, y, surfaceZ(x, y) + lift);
    }
    a.needsUpdate = true; mesh.geometry.computeBoundingSphere();
  }

  // thinking ring (thin, white, no halo)
  const ringMat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 });
  const ring = new THREE.Mesh(new THREE.TorusGeometry(1.35, 0.016, 8, 128), ringMat);
  ring.rotation.x = Math.PI / 2.25;
  const ringSpin = new THREE.Group(); ringSpin.position.set(0, 1.0, 0); ringSpin.add(ring); spin.add(ringSpin);
  const orb = new THREE.Mesh(new THREE.SphereGeometry(0.055, 16, 12), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0 }));
  orb.position.set(1.35, 0, 0); ring.add(orb);

  // sparkles
  const sparkTex = makeSparkTexture();
  const sparks = [];
  function burst(n = 14) {
    for (let i = 0; i < n; i++) {
      const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: sparkTex, transparent: true, depthWrite: false }));
      const a = Math.random() * Math.PI * 2; const sp = 1.6 + Math.random() * 1.8;
      s.position.set(0, 1.2, 0.5);
      s.userData = { vx: Math.cos(a) * sp, vy: 2.2 + Math.random() * 2.2, vz: Math.sin(a) * 0.6, life: 0.9 + Math.random() * 0.5, age: 0, size: 0.18 + Math.random() * 0.2 };
      s.scale.setScalar(s.userData.size);
      root.add(s); sparks.push(s);
    }
  }

  let eyeMode = 'open';
  const look = { x: 0, y: 0, tx: 0, ty: 0 };
  let blinkT = 0;
  let flat = false;
  function setEyes(mode) { eyeMode = mode; }
  function lookAt(x, y) { look.tx = THREE.MathUtils.clamp(x, -1, 1); look.ty = THREE.MathUtils.clamp(y, -1, 1); }
  function blink() { if (blinkT <= 0) blinkT = 0.16; }
  function setFlat(on) { flat = !!on; blob.material = flat ? flatMat : mat; }
  function tuneFinish() { const hsl = {}; baseColor.getHSL(hsl); mat.roughness = hsl.l < 0.12 ? 0.18 : 0.32; eyeMat.color.set(hsl.l > 0.8 ? 0x1d1d22 : 0xffffff); }
  tuneFinish();
  function setColor(hex) { baseColor = new THREE.Color(hex); mat.color.copy(baseColor); flatMat.color.copy(baseColor); tuneFinish(); }

  function update(dt, pose) {
    look.x += (look.tx - look.x) * Math.min(1, dt * 10);
    look.y += (look.ty - look.y) * Math.min(1, dt * 10);
    body.scale.set(pose.sx, pose.sy, 1 + (pose.sx - 1) * 0.6);
    root.position.y = pose.hop;
    spin.rotation.z = pose.tilt;
    spin.rotation.y = pose.face;

    let blinkScale = 1;
    if (blinkT > 0) { blinkT -= dt; const p = 1 - Math.max(0, blinkT) / 0.16; blinkScale = Math.abs(Math.cos(p * Math.PI)) * 0.88 + 0.12; }
    const ox = look.x * 0.075, oy = look.y * 0.06;
    for (const eye of eyes) {
      const { e } = eye; const happy = eyeMode === 'happy';
      eye.mPill.visible = !happy; eye.mArc.visible = happy;
      let cx = e.x + ox, cy = e.y + oy, ang = e.angle, sx = 1, sy = 1;
      if (eyeMode === 'line') { sx = 0.38; sy = 0.62; ang = e.angle - Math.PI / 2 + 0.12; cy -= 0.04; }
      else if (eyeMode === 'sad') { sy = 0.66 * blinkScale; ang = eye.idx === 0 ? -0.35 : 0.85; cy -= 0.06; }
      else if (!happy) { sy = blinkScale; }
      if (happy) placeEye(eye.arc, eye.mArc, cx, cy + 0.02, e.angle * 0.45, 1, 1, 0.01);
      else placeEye(eye.pill, eye.mPill, cx, cy, ang, sx, sy);
    }
    ringMat.opacity += ((pose.ring || 0) * 0.85 - ringMat.opacity) * Math.min(1, dt * 4);
    orb.material.opacity = ringMat.opacity;
    ringSpin.rotation.y += dt * (pose.ringSpeed || 1.6);
    // thinking pulse: brighten the body slightly (stays red), error: slightly darker/desaturated
    const pulse = pose.glow || 0;
    mat.color.copy(baseColor);
    if (pose.sad) mat.color.offsetHSL(0, -0.18, -0.06);
    mat.emissive.copy(baseColor).multiplyScalar(0.12 * pulse);

    for (let i = sparks.length - 1; i >= 0; i--) {
      const s = sparks[i], u = s.userData; u.age += dt;
      u.vy -= 6 * dt; s.position.x += u.vx * dt; s.position.y += u.vy * dt; s.position.z += u.vz * dt;
      s.material.opacity = Math.max(0, 1 - u.age / u.life); s.material.rotation += dt * 4;
      if (u.age >= u.life) { root.remove(s); s.material.dispose(); sparks.splice(i, 1); }
    }
  }
  update(0, { sx: 1, sy: 1, hop: 0, tilt: 0, face: 0 });

  return { kind: 'blob', shape: shape.name, root, hitMeshes: [blob], setEyes, lookAt, blink, burst, update, setFlat, setColor, play() {}, clearSparks() { for (const s of sparks) root.remove(s); sparks.length = 0; } };
}

// Optional rigged GLB (e.g. bundled RobotExpressive, CC0). Uses clips by name when present.
export async function createGlb(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model); const size = new THREE.Vector3(); box.getSize(size);
  const s = 2.0 / (size.y || 1); model.scale.setScalar(s);
  const box2 = new THREE.Box3().setFromObject(model); model.position.y -= box2.min.y;
  const root = new THREE.Group(); const body = new THREE.Group(); const spin = new THREE.Group();
  root.add(body); body.add(spin); spin.add(model);
  const mixer = new THREE.AnimationMixer(model);
  const clips = {}; for (const c of gltf.animations) clips[c.name.toLowerCase()] = c;
  const MAP = { idle: ['idle'], walk: ['walking', 'walk', 'running'], happy: ['wave', 'jump', 'yes'], dance: ['dance'], thinking: ['idle'], done: ['thumbsup', 'yes', 'jump'], error: ['no'], sleep: ['sitting', 'idle'], talking: ['yes', 'idle'] };
  let current = null;
  function play(name) {
    const opts = MAP[name] || [name];
    const clip = opts.map(n => clips[n]).find(Boolean); if (!clip) return;
    const act = mixer.clipAction(clip);
    if (current === act) return;
    act.reset().fadeIn(0.25).play(); if (current) current.fadeOut(0.25); current = act;
  }
  play('idle');
  const hitMeshes = []; model.traverse(o => { if (o.isMesh) hitMeshes.push(o); });
  return {
    kind: 'glb', root, hitMeshes, play,
    setEyes() {}, lookAt() {}, blink() {}, burst() {},
    update(dt, pose) { mixer.update(dt); body.scale.set(pose.sx, pose.sy, pose.sx); root.position.y = pose.hop; spin.rotation.z = pose.tilt * 0.5; spin.rotation.y = pose.face * 2.5; },
  };
}
