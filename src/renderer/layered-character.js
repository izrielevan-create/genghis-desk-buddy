// "Genghis (2D layered)": a Live2D-style rig made of PNG layers cut from the owner's illustration.
// Each layer is a three.js plane mesh whose vertices are displaced every frame (mesh deform):
// breathing, sway, head tilt, hair/braid swing (spring), scarf/cloak wave, blinking, PNGtuber mouth sprites,
// brows, gaze, hover, and rare idle actions (yawn with hand over mouth, glance, small smile, deep breath).
import * as THREE from 'three';

const CX = 936, BOTTOM = 860, UNIT = 0.001;           // reference px -> world (1 px = 0.001)
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const damp = (cur, tgt, rate, dt) => cur + (tgt - cur) * (1 - Math.exp(-rate * dt));
const rnd = (a, b) => a + Math.random() * (b - a);

export async function createLayered(rig, images) {
  const root = new THREE.Group();
  const layers = {};
  const tex = [];
  for (const L of rig.layers) {
    const blob = new Blob([images[L.file]], { type: 'image/png' });
    const bmp = await createImageBitmap(blob, { imageOrientation: 'flipY', premultiplyAlpha: 'none' });
    const t = new THREE.Texture(bmp); t.flipY = false; t.colorSpace = THREE.SRGBColorSpace; t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; tex.push(t);
    const segX = L.name === 'base' ? 34 : L.kind === 'hair' ? 3 : L.kind === 'arm' ? 8 : L.kind === 'eye' || L.kind === 'iris' ? 18 : L.kind === 'cloak' ? 30 : L.kind === 'chain' ? 12 : 5;
    const segY = L.name === 'base' ? 28 : L.kind === 'hair' ? 16 : L.kind === 'arm' ? 16 : L.kind === 'eye' || L.kind === 'iris' ? 12 : L.kind === 'cloak' ? 26 : L.kind === 'chain' ? 6 : 3;
    const geo = new THREE.BufferGeometry();
    const nv = (segX + 1) * (segY + 1);
    const pos = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), rest = new Float32Array(nv * 2);
    let k = 0;
    for (let j = 0; j <= segY; j++) for (let i = 0; i <= segX; i++, k++) {
      const u = i / segX, v = j / segY;
      uv[k * 2] = u; uv[k * 2 + 1] = 1 - v;                   // bitmap is flipped (flipY:false): v=1 is the top row
      rest[k * 2] = L.x + u * L.w; rest[k * 2 + 1] = L.y + v * L.h;
    }
    const idx = [];
    for (let j = 0; j < segY; j++) for (let i = 0; i < segX; i++) { const a = j * (segX + 1) + i, b = a + 1, c = a + segX + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
    geo.setAttribute('aRest', new THREE.BufferAttribute(rest.slice(), 2));   // reference-px rest position (does not follow iris offsets) -> eye-opening clip mask
    const mat = new THREE.MeshBasicMaterial({ map: t, transparent: true, depthTest: false, depthWrite: false, toneMapped: false });
    if (L.kind === 'iris' && rig.eyeMasks && rig.eyeMasks[L.side] && images[rig.eyeMasks[L.side].file]) {
      const M = rig.eyeMasks[L.side];
      const mb = await createImageBitmap(new Blob([images[M.file]], { type: 'image/png' }), { imageOrientation: 'flipY', premultiplyAlpha: 'none' });
      const mt = new THREE.Texture(mb); mt.flipY = false; mt.generateMipmaps = false; mt.minFilter = THREE.LinearFilter; mt.magFilter = THREE.LinearFilter; mt.needsUpdate = true; tex.push(mt);
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uMask = { value: mt };
        sh.uniforms.uMaskRect = { value: new THREE.Vector4(M.x, M.y, M.w, M.h) };
        sh.uniforms.uIrisOff = { value: new THREE.Vector2(0, 0) };
        mat.userData.maskUniforms = sh.uniforms;
        sh.vertexShader = 'attribute vec2 aRest;\nvarying vec2 vRest;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = aRest;');
        sh.fragmentShader = 'uniform sampler2D uMask;\nuniform vec4 uMaskRect;\nuniform vec2 uIrisOff;\nvarying vec2 vRest;\n' + sh.fragmentShader.replace('#include <alphamap_fragment>',
          '#include <alphamap_fragment>\nvec2 mUv = (vRest + uIrisOff - uMaskRect.xy) / uMaskRect.zw;\nfloat mk = (mUv.x < 0.0 || mUv.x > 1.0 || mUv.y < 0.0 || mUv.y > 1.0) ? 0.0 : texture2D(uMask, vec2(mUv.x, 1.0 - mUv.y)).r;\ndiffuseColor.a *= mk;');
      };
    }
    const mesh = new THREE.Mesh(geo, mat); mesh.renderOrder = L.z * 10 + (L.name.endsWith('R') ? 1 : 0); mesh.frustumCulled = false;
    root.add(mesh);
    layers[L.name] = { L, mesh, mat, pos, rest, nv, a: 1, off: [0, 0], rot: 0, pivot: L.pivot || [L.x + L.w / 2, L.y + L.h / 2] };
  }
  const get = (n) => layers[n];
  const IRIS_X = 17, IRIS_Y = 8;   // max iris travel in reference px (clamped gaze -1..1); the eye-opening mask cuts anything past the lids
  const mouthNames = ['mouthSlight', 'mouthAa', 'mouthOh', 'mouthEe', 'mouthYawn'];
  const mouthA = { mouthSlight: 0, mouthAa: 0, mouthOh: 0, mouthEe: 0, mouthYawn: 0 };

  // ---- state ----
  const st = {
    t: 0, mode: 'idle', gaze: { yaw: 0, pitch: 0, headW: 0, bodyW: 0 }, gx: 0, gy: 0, hover: 0, hoverT: 0,
    blink: 0, blinkT: -1, blinkDur: 0.14, nextBlink: rnd(1.5, 4), doubleBlink: false,
    speechIn: null, tone: 0.5, env: 0, mouthState: 0, mouthShape: 'mouthSlight', shapeSince: 0, lastEnv: 0, emph: 0, openHold: 0,
    yawnP: 0, yawnT: -1, yawnTarget: 0, yawnRaw: 0, loopT: 0, outfit: 0, ix: 0, iy: 0, sacX: 0, sacY: 0, stillT: 0, nextSacc: 2, lastTgx: 0, lastTgy: 0, lidA: 0, outfitT: 0, glance: 0, glanceT: -1, glanceDir: 1, smile: 0, smileT: -1, breathBoost: 0, boostT: -1,
    nextIdle: rnd(18, 32), moodBrow: { dy: 0, rot: 0, dyL: 0, dyR: 0 }, headDx: 0, headDy: 0, headRot: 0, swayX: 0, tilt: 0,
    sleep: 0, eyeX: 0, eyeY: 0, hairSpring: {}, prevRoot: {}, forced: null,
  };
  for (const n of Object.keys(layers)) if (layers[n].L.kind === 'hair' || layers[n].L.kind === 'chain') st.hairSpring[n] = { x: 0, v: 0 };

  // ---- deformation field (reference px) ----
  const D = { swayX: 0, tilt: 0, breath: 0, headRot: 0, headDx: 0, headDy: 0, shr: 0, t: 0 };
  const NC = [905, 440];
  function field(x, y, out) {
    let dx = 0, dy = 0;
    const wT = clamp((900 - y) / 700, 0, 1);
    dx += D.swayX * wT; dy += (x - 920) * D.tilt * wT;
    const g = Math.exp(-(((y - 520) / 190) ** 2));
    dy += -D.breath * 2.6 * g - D.shr * 5 * Math.exp(-(((y - 400) / 170) ** 2));
    dx += (x - 920) * 0.0042 * D.breath * g;
    const wh = 1 - sstep(330, 470, y);
    if (wh > 0) {
      const c = Math.cos(D.headRot), s = Math.sin(D.headRot), rx = x - NC[0], ry = y - NC[1];
      dx += wh * ((c * rx - s * ry) - rx + D.headDx); dy += wh * ((s * rx + c * ry) - ry + D.headDy);
    }
    const cw = sstep(470, 900, y) * sstep(70, 260, Math.abs(x - 920));
    dx += (Math.sin(D.t * F(1.3) + y / 110 + x / 190) * 2.6 + Math.sin(D.t * F(0.7) + y / 70) * 1.1) * cw;
    dy += Math.sin(D.t * F(0.9) + x / 150) * 0.9 * cw;
    const sg = Math.exp(-((((x - 920) / 175) ** 2) + (((y - 430) / 62) ** 2)));
    dx += Math.sin(D.t * F(1.6) + x / 60) * 1.2 * sg; dy += Math.sin(D.t * F(1.1) + x / 80 + 1) * 0.9 * sg;
    out[0] = dx; out[1] = dy;
  }
  const tmp = [0, 0];
  function rotAround(x, y, px, py, a) { const c = Math.cos(a), s = Math.sin(a); const rx = x - px, ry = y - py; return [px + c * rx - s * ry, py + s * rx + c * ry]; }

  function setBlink(dur = 0.14) { if (st.blinkT < 0) { st.blinkT = 0; st.blinkDur = dur; } }

  const YAWN_UP = 1.15, YAWN_HOLD = 1.5, YAWN_DOWN = 1.25;
  const abortYawn = () => { if (st.yawnT >= 0 && st.yawnT < YAWN_UP + YAWN_HOLD) st.yawnT = YAWN_UP + YAWN_HOLD; };   // never a hard reset: just start lowering now
  const smoother = (x) => x * x * x * (x * (6 * x - 15) + 10);
  const TAU = Math.PI * 2;
  // loop mode (used only to render a seamlessly looping GIF): snap every angular frequency to a whole number of cycles per loop
  const F = (w) => st.loopT ? TAU * Math.max(1, Math.round(w * st.loopT / TAU)) / st.loopT : w;

  const api = {
    kind: 'vrm', layered: true, root,
    meta: { name: 'Genghis (2D layered)', title: 'Genghis (2D layered)', metaVersion: 'layers' },
    hitMeshes: [], frame: { top: 0.81, headY: 0.64, hipsY: 0.12, chestY: 0.36, height: 0.86 },
    play(mode) { st.mode = mode; if (mode !== 'idle') abortYawn(); },
    setOutfit(on) { st.outfitT = on ? 1 : 0; },
    setLoop(T) { st.loopT = T || 0; },
    setEyes() {}, lookAt() {}, burst() {},
    setGaze(g) { st.gaze = g; },
    setHover(h) { st.hoverT = h ? 1 : 0; },
    setSpeech(level, tone) { st.speechIn = level == null ? null : level; if (tone != null) st.tone = tone; },
    blink(dur) { setBlink(dur || 0.18); },
    yawn() { if (st.yawnT < 0 && st.yawnRaw < 0.001) st.yawnT = 0; },
    glanceAway() { st.glanceT = 0; st.glanceDir = Math.random() < 0.5 ? -1 : 1; },
    smileNow() { st.smileT = 0; },
    stretch() { st.boostT = 0; },
    forceIdle(name) { st.forced = name; },
    state: st,
    headWorld() { return new THREE.Vector3((905 - CX) * UNIT, (BOTTOM - 240) * UNIT, 0); },
    dispose() { for (const n of Object.keys(layers)) { layers[n].mesh.geometry.dispose(); layers[n].mat.dispose(); } tex.forEach(t => t.dispose()); },
    update(dt, pose) { step(Math.min(dt, 0.05)); },
  };

  function step(dt) {
    st.t += dt; const t = st.t; D.t = t;
    const talking = st.speechIn != null;
    // ----- gaze -----
    const strengthYaw = clamp(st.gaze.yaw / 32, -1, 1), strengthPitch = clamp(st.gaze.pitch / 24, -1, 1);
    let tgx = strengthYaw, tgy = strengthPitch;
    if (st.mode === 'thinking') { tgx = -0.55; tgy = 0.5; }        // eyes drift up-left while she thinks
    if (st.glanceT >= 0) { st.glanceT += dt; const k = Math.sin(Math.PI * clamp(st.glanceT / 2.0, 0, 1)); tgx = st.glanceDir * 0.9 * k + tgx * (1 - k); tgy = -0.2 * k + tgy * (1 - k); if (st.glanceT > 2.0) st.glanceT = -1; }
    st.gx = damp(st.gx, tgx, 7, dt); st.gy = damp(st.gy, tgy, 7, dt);
    // ----- iris: follows the gaze with eased motion; small random saccades (look-arounds) when the gaze target has been still for a while -----
    {
      const moved = Math.abs(tgx - st.lastTgx) + Math.abs(tgy - st.lastTgy) > 0.004;
      st.lastTgx = tgx; st.lastTgy = tgy;
      if (moved) st.stillT = 0; else st.stillT += dt;
      st.nextSacc -= dt;
      if (st.stillT > 1.4 && st.nextSacc <= 0 && st.lidA < 0.5) {
        const ang = Math.random() * Math.PI * 2, r = 0.25 + Math.random() * 0.5;
        st.sacX = Math.cos(ang) * r; st.sacY = Math.sin(ang) * r * 0.55;
        if (Math.random() < 0.3) { st.sacX = 0; st.sacY = 0; }
        st.nextSacc = rnd(1.2, 3.4);
      }
      if (st.stillT <= 1.4) { st.sacX = 0; st.sacY = 0; }
      const tx = clamp(st.gx + st.sacX, -1, 1), ty = clamp(st.gy + st.sacY, -1, 1);
      st.ix = damp(st.ix, tx, 9, dt); st.iy = damp(st.iy, ty, 9, dt);
    }
    // ----- idle scheduler -----
    const busy = talking || st.mode !== 'idle' || st.hoverT > 0.5;
    if (busy) abortYawn();
    if (!busy && st.yawnT < 0 && st.yawnRaw < 0.001 && st.glanceT < 0 && st.smileT < 0 && st.boostT < 0) {
      st.nextIdle -= dt;
      if (st.nextIdle <= 0 || st.forced) {
        const pick = st.forced || (() => { const r = Math.random(); return r < 0.3 ? 'yawn' : r < 0.62 ? 'glance' : r < 0.82 ? 'smile' : 'stretch'; })();
        st.forced = null; st.nextIdle = rnd(16, 38);
        if (pick === 'yawn') st.yawnT = 0; else if (pick === 'glance') { st.glanceT = 0; st.glanceDir = Math.random() < 0.5 ? -1 : 1; } else if (pick === 'smile') st.smileT = 0; else st.boostT = 0;
      }
    } else if (busy) { st.nextIdle = Math.max(st.nextIdle, 10); }
    // ----- idle action timelines -----
    if (st.yawnT >= 0) { st.yawnT += dt; st.yawnTarget = st.yawnT < YAWN_UP + YAWN_HOLD ? 1 : 0; if (st.yawnT > YAWN_UP + YAWN_HOLD + YAWN_DOWN + 0.3) st.yawnT = -1; }
    else st.yawnTarget = 0;
    { const rate = st.yawnTarget > st.yawnRaw ? 1 / YAWN_UP : 1 / YAWN_DOWN; st.yawnRaw += clamp(st.yawnTarget - st.yawnRaw, -dt * rate, dt * rate); }
    const yr = st.yawnRaw; st.yawnP = smoother(yr);                      // eased 0..1 motion; yr is the linear stage clock
    let smile = 0; if (st.smileT >= 0) { st.smileT += dt; smile = sstep(0, 0.5, st.smileT) * (1 - sstep(2.4, 3.2, st.smileT)); if (st.smileT > 3.2) st.smileT = -1; }
    st.smile = damp(st.smile, smile, 12, dt);
    let boost = 0; if (st.boostT >= 0) { st.boostT += dt; boost = Math.sin(Math.PI * clamp(st.boostT / 2.6, 0, 1)); if (st.boostT > 2.6) st.boostT = -1; }
    st.breathBoost = damp(st.breathBoost, boost, 8, dt);
    // ----- blink -----
    if (st.blinkT >= 0) { st.blinkT += dt; const p = st.blinkT / st.blinkDur; st.blink = p >= 1 ? 0 : Math.sin(Math.PI * p); if (p >= 1) { st.blinkT = -1; if (st.doubleBlink) { st.doubleBlink = false; st.nextBlink = 0.05; } } }
    else { st.blink = 0; st.nextBlink -= dt; if (st.nextBlink <= 0 && yr < 0.05) { setBlink(0.13 + Math.random() * 0.05); st.doubleBlink = Math.random() < 0.16; st.nextBlink = rnd(2.2, 5.8); } }
    const sleep = st.mode === 'sleep' ? 1 : 0; st.sleep = damp(st.sleep, sleep, 4, dt);
    // ----- speech -> mouth (PNGtuber with smoothing + hysteresis) -----
    const lvl = talking ? clamp(st.speechIn, 0, 1) : 0;
    st.env = damp(st.env, lvl, lvl > st.env ? 42 : 15, dt);
    const dEnv = (st.env - st.lastEnv) / Math.max(dt, 1e-3); st.lastEnv = st.env;
    if (talking) {
      if (st.mouthState === 0 && st.env > 0.07) st.mouthState = 1;
      else if (st.mouthState === 1 && st.env < 0.04) st.mouthState = 0;
      if (st.mouthState === 1 && st.env > 0.30) st.mouthState = 2;
      else if (st.mouthState === 2 && st.env < 0.2) st.mouthState = 1;
      if (dEnv > 2.6 && st.env > 0.5) st.emph = 1;                      // loud peak -> brow raise
    } else { st.mouthState = 0; }
    st.emph = Math.max(0, st.emph - dt * 3.2);
    let want = null;
    if (yr > 0.34 && !talking) want = yr > 0.72 ? 'mouthYawn' : yr > 0.52 ? 'mouthAa' : 'mouthSlight';
    else if (st.smile > 0.5 && !talking && yr < 0.05) want = 'mouthEe';
    else if (st.mouthState === 1) want = 'mouthSlight';
    else if (st.mouthState === 2) {
      st.shapeSince += dt;
      const tn = st.tone, cand = tn < 0.3 ? 'mouthOh' : tn > 0.72 ? 'mouthEe' : 'mouthAa';
      if (st.mouthShape === 'mouthSlight' || st.mouthShape === 'mouthEe' && cand !== 'mouthEe' || st.shapeSince > 0.09) { if (cand !== st.mouthShape) { st.mouthShape = cand; st.shapeSince = 0; } }
      want = st.mouthShape;
    } else st.shapeSince = 0;
    for (const n of mouthNames) {
      const tgt = want === n ? (n === 'mouthEe' && !talking ? 0.9 : 1) : 0;
      const rate = talking ? 38 : 16; mouthA[n] = damp(mouthA[n], tgt, tgt > mouthA[n] ? rate : rate * 1.4, dt);
      if (Math.abs(mouthA[n] - tgt) < 0.01) mouthA[n] = tgt;
    }
    // ----- hover -----
    st.hover = damp(st.hover, st.hoverT, st.hoverT ? 14 : 6, dt);
    // ----- mood brows -----
    let bDy = 0, bRot = 0, bL = 0, bR = 0;
    const m = st.mode;
    if (m === 'happy' || m === 'done' || m === 'dance') { bDy = -3; } else if (m === 'error' || m === 'sad') { bDy = -1; bRot = 0.16; bL = -1; bR = -1; }
    else if (m === 'thinking') { bL = -4; bR = 2; } else if (m === 'listening') { bDy = -3.5; }
    bDy += -4.5 * st.hover - 5 * st.emph - 2 * st.smile - 3.5 * sstep(0.3, 0.7, yr);
    const mb = st.moodBrow; mb.dy = damp(mb.dy, bDy, 14, dt); mb.rot = damp(mb.rot, bRot, 8, dt); mb.dyL = damp(mb.dyL, bL, 8, dt); mb.dyR = damp(mb.dyR, bR, 8, dt);
    // eyelids: s = 1 open .. 0 closed (blink, yawn squint, sleep); the open-eye patch is squashed toward the lid line, closed-lid sprite crossfades in between 0.45 and 0.15
    const sYawn = 1 - 0.62 * sstep(0.28, 0.55, yr) - 0.38 * sstep(0.55, 0.8, yr);
    st.sEye = Math.min(sYawn, 1 - clamp(st.blink, 0, 1), 1 - st.sleep);
    { const c = 1 - st.sEye; st.lidA = c * c * (3 - 2 * c); }          // closed-lid layer opacity (clean crossfade, no squashing)
    // ----- body / head -----
    const breathRate = 1.55, breath = Math.sin(t * F(breathRate)) * (1 + st.breathBoost * 1.8) + Math.sin(t * F(0.5)) * 0.15;
    D.breath = breath;
    D.shr = st.breathBoost * 1.0 * (0.5 + 0.5 * Math.sin(Math.PI * clamp(st.boostT / 2.6, 0, 1))) + st.yawnP * 0.5;
    const idleSway = Math.sin(t * F(0.42)) * 3.2 + Math.sin(t * F(0.19) + 1.3) * 2.2;   // weight shift
    const gB = st.gaze.bodyW || 0, gH = st.gaze.headW || 0;
    D.swayX = idleSway + st.gx * gB * 6 + (st.sleep ? 0 : 0);
    D.tilt = Math.sin(t * F(0.23) + 0.7) * 0.006 + st.gx * gB * 0.004;
    const talkBob = st.env * (1.6 + Math.sin(t * F(7.1)) * 0.8) + st.emph * 3;
    const idleHeadRot = Math.sin(t * F(0.37)) * 0.018 + Math.sin(t * F(0.91) + 2) * 0.006;
    st.headRotT = idleHeadRot + st.gx * gH * 0.03 - st.yawnP * 0.05 + (talking ? Math.sin(t * F(3.3)) * 0.012 * st.env : 0) + st.sleep * 0.07 + (st.glanceT >= 0 ? -st.glanceDir * 0.02 * Math.sin(Math.PI * clamp(st.glanceT / 2, 0, 1)) : 0);
    st.headDxT = st.gx * gH * 8 + Math.sin(t * F(0.37) + 1) * 1.2;
    st.headDyT = talkBob + st.gy * gH * -3 - st.yawnP * 4 + st.sleep * 9 + Math.sin(t * F(breathRate)) * 0.6 + st.hover * -2;
    st.headRot = damp(st.headRot, st.headRotT, 12, dt); st.headDx = damp(st.headDx, st.headDxT, 10, dt); st.headDy = damp(st.headDy, st.headDyT, 14, dt);
    D.headRot = st.headRot; D.headDx = st.headDx; D.headDy = st.headDy;
    st.outfit = damp(st.outfit, st.outfitT, 7, dt); if (Math.abs(st.outfit - st.outfitT) < 0.004) st.outfit = st.outfitT;
    // ----- hair springs (driven by the head/body motion at each root) -----
    const dts = Math.max(dt, 1e-3);
    for (const n of Object.keys(st.hairSpring)) {
      const L = layers[n].L, sp = st.hairSpring[n];
      field(L.root[0], L.root[1], tmp); const rx = tmp[0];
      const prev = st.prevRoot[n]; const vel = prev ? (rx - prev.x) / dts : 0; const acc = prev ? (vel - prev.v) / dts : 0; st.prevRoot[n] = { x: rx, v: vel };
      const w = 8.5, z = 0.22; const a = -w * w * sp.x - 2 * z * w * sp.v - clamp(acc, -4000, 4000) * 0.010 - vel * 0.02;
      sp.v += a * dts; sp.x += sp.v * dts; sp.x = clamp(sp.x, -L.amp * 3, L.amp * 3);
    }
    // ----- write meshes -----
    const tmp2 = [0, 0];
    for (const n of Object.keys(layers)) {
      const lay = layers[n], L = lay.L, pos = lay.pos, rest = lay.rest;
      let a = 1, ox = 0, oy = 0, rot = 0, piv = lay.pivot;
      if (L.kind === 'eye') { a = 1 - st.lidA; }
      else if (L.kind === 'iris') { a = 1 - st.lidA; ox = st.ix * IRIS_X; oy = -st.iy * IRIS_Y;
        const mu = lay.mat.userData.maskUniforms; if (mu && mu.uIrisOff) mu.uIrisOff.value.set(ox, oy); }   // clip mask stays on the eye opening while the iris slides   // iris follows the gaze; clipped to the eye opening by its mask
      else if (L.kind === 'blink') { a = st.lidA; }
      else if (L.kind === 'mouth') { a = mouthA[n]; }
      else if (L.kind === 'brow') {
        oy = mb.dy + (L.side === 'L' ? mb.dyL : mb.dyR);
        rot = (L.side === 'L' ? 1 : -1) * mb.rot * -1;
      } else if (L.kind === 'cloak' || L.kind === 'chain') { a = st.outfit;
      } else if (L.kind === 'arm') {
        // physical raise: the whole arm layer travels from below the cloak line up to the mouth along a curved path (no opacity change)
        const p = st.yawnP, e = 1 - p;
        a = p > 0.002 ? 1 : 0;
        ox = 2 * e * p * 150 + e * e * 175; oy = 2 * e * p * 250 + e * e * 660;
        rot = e * e * 0.35 + e * p * 0.45;
      }
      lay.a = a; lay.mat.opacity = a; lay.mesh.visible = a > 0.004;
      if (!lay.mesh.visible) continue;
      const isHair = L.kind === 'hair'; const sp = isHair ? st.hairSpring[n] : null;
      for (let i = 0; i < lay.nv; i++) {
        let x = rest[i * 2], y = rest[i * 2 + 1];
        field(x, y, tmp2); let dx = tmp2[0], dy = tmp2[1];
        if (isHair) {
          const s = clamp((y - L.root[1]) / L.len, 0, 1), sw = Math.pow(s, 1.5);
          dx += (sp.x + Math.sin(t * F(1.15) + L.phase + s * 1.8) * L.amp * 0.45) * sw; dy += -Math.abs(sp.x) * 0.05 * sw;
        }
        if (L.kind === 'chain') {                       // chain swags: ends pinned at the clasps, middle swings on a light spring and lifts a little
          const sp2 = st.hairSpring[n]; let w;
          if (L.anchor === 'both') w = Math.sin(Math.PI * clamp((x - L.x) / L.w, 0, 1)); else w = Math.pow(clamp(Math.hypot(x - L.root[0], y - L.root[1]) / L.len, 0, 1), 1.2);
          dx += (sp2.x + Math.sin(t * F(1.3) + L.phase + x / 90) * L.amp * 0.4) * w; dy += (Math.abs(sp2.x) * 0.35 + Math.sin(t * F(1.7) + L.phase) * 0.8) * w;
        }
        if (rot) { const r = rotAround(x, y, piv[0], piv[1], rot); dx += r[0] - x; dy += r[1] - y; }
        dx += ox; dy += oy;
        pos[i * 3] = (x + dx - CX) * UNIT; pos[i * 3 + 1] = (BOTTOM - (y + dy)) * UNIT; pos[i * 3 + 2] = 0;
      }
      lay.mesh.geometry.attributes.position.needsUpdate = true;
    }
  }
  // initial placement
  step(0.016);
  return api;
}
