// VRM avatar for Genghis Pet (VRM 0.x and 1.0 via @pixiv/three-vrm).
// Alive layer: auto-blink + deliberate blink, breathing/sway, relaxed arms (no T-pose),
// distance-weighted look-at (eyes -> head -> upper body), amplitude lip-sync, hover "oh" reaction.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const damp = (cur, target, rate, dt) => cur + (target - cur) * (1 - Math.exp(-rate * dt)); // frame-rate independent lerp
const DEG = Math.PI / 180;

export async function createVrm(bytes) {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  const ab = bytes instanceof ArrayBuffer ? bytes : bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  const gltf = await new Promise((res, rej) => loader.parse(ab, '', res, rej));
  const vrm = gltf.userData.vrm;
  if (!vrm) throw new Error('not a VRM file (no VRM extension)');
  VRMUtils.removeUnnecessaryVertices(gltf.scene);
  if (VRMUtils.combineSkeletons) VRMUtils.combineSkeletons(gltf.scene);
  VRMUtils.rotateVRM0(vrm); // VRM 0.x faces -Z; make every model face the camera (+Z)
  vrm.scene.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });

  const root = new THREE.Group(); const body = new THREE.Group();
  root.add(body); body.add(vrm.scene);
  const H = vrm.humanoid;
  const bone = (n) => H.getNormalizedBoneNode(n);
  const B = {};
  for (const n of ['hips', 'spine', 'chest', 'upperChest', 'neck', 'head', 'leftUpperArm', 'rightUpperArm', 'leftLowerArm', 'rightLowerArm', 'leftHand', 'rightHand', 'leftShoulder', 'rightShoulder']) B[n] = bone(n);

  // framing info (world space, model at origin, before any scale)
  vrm.update(0); vrm.scene.updateMatrixWorld(true);
  const wp = (o) => (o ? o.getWorldPosition(new THREE.Vector3()) : null);
  const box = new THREE.Box3().setFromObject(vrm.scene);
  const headP = wp(B.head) || new THREE.Vector3(0, box.max.y * 0.9, 0);
  const hipsP = wp(B.hips) || new THREE.Vector3(0, box.max.y * 0.5, 0);
  const frame = { top: Math.max(box.max.y, headP.y + 0.12), headY: headP.y, hipsY: hipsP.y, chestY: (wp(B.upperChest || B.chest) || hipsP).y, height: box.max.y - box.min.y };

  const EM = vrm.expressionManager;
  const has = (n) => !!(EM && EM.getExpression && EM.getExpression(n));
  const setX = (n, v) => { if (EM && has(n)) EM.setValue(n, clamp(v, 0, 1)); };

  const hitMeshes = []; vrm.scene.traverse((o) => { if (o.isMesh) hitMeshes.push(o); });

  // state
  let t = 0, mode = 'idle';
  let blinkT = -1, blinkDur = 0.16, nextAuto = 1.5 + Math.random() * 3, doubleBlink = false;
  const g = { eyeYaw: 0, eyePitch: 0, headYaw: 0, headPitch: 0, bodyYaw: 0, bodyPitch: 0 };
  const ex = { aa: 0, ih: 0, ou: 0, oh: 0, ee: 0, happy: 0, sad: 0, surprised: 0, relaxed: 0, blinkHold: 0 };
  let mouthPhase = 0;
  let gazeIn = { yaw: 0, pitch: 0, headW: 0, bodyW: 0 }; // set from pet.js every frame
  let hover = false, speech = null, eyesMode = 'open';

  function blink(dur = 0.16) { if (blinkT < 0) { blinkT = 0; blinkDur = dur; } }

  return {
    kind: 'vrm', vrm, root, hitMeshes, frame,
    meta: vrm.meta || {},
    play(m) { mode = m; },
    setEyes(m) { eyesMode = m; },
    lookAt() {},               // gaze comes through setGaze()
    blink,
    burst() {},
    setGaze(gz) { gazeIn = gz; },
    setHover(on) { hover = !!on; },
    setSpeech(level) { speech = level; }, // 0..1 from the Piper audio analyser, or null when silent
    headWorld() { return B.head ? B.head.getWorldPosition(new THREE.Vector3()) : new THREE.Vector3(0, frame.headY, 0); },
    update(dt, pose) {
      t += dt;
      // ---- blink: auto + deliberate ----
      if (t > nextAuto && eyesMode !== 'line') { blink(0.15); doubleBlink = Math.random() < 0.18; nextAuto = t + 2.2 + Math.random() * 4; }
      let blinkV = 0;
      if (blinkT >= 0) {
        blinkT += dt; const p = blinkT / blinkDur;
        blinkV = p < 0.45 ? p / 0.45 : Math.max(0, 1 - (p - 0.45) / 0.55);
        if (p >= 1) { blinkT = -1; if (doubleBlink) { doubleBlink = false; setTimeout(() => blink(0.14), 90); } }
      }
      const sleeping = mode === 'sleep' || eyesMode === 'line';
      ex.blinkHold = damp(ex.blinkHold, sleeping ? 1 : 0, 4, dt);

      // ---- mood expressions ----
      const happyT = (mode === 'happy' || mode === 'done' || mode === 'dance' || eyesMode === 'happy') ? 0.75 : 0;
      ex.happy = damp(ex.happy, happyT, 6, dt);
      ex.sad = damp(ex.sad, mode === 'error' ? 0.7 : 0, 4, dt);
      ex.relaxed = damp(ex.relaxed, mode === 'idle' || mode === 'thinking' ? 0.12 : 0, 2, dt);
      ex.surprised = damp(ex.surprised, hover ? 0.35 : 0, hover ? 9 : 4, dt);

      // ---- lip-sync from TTS amplitude (aa dominant, oh/ih/ou wander so it doesn't look like a flap) ----
      let aa = 0, oh = 0, ih = 0, ou = 0;
      if (speech != null) {
        const l = clamp(speech * 1.6, 0, 1);
        mouthPhase += dt * (6 + l * 6);
        const s1 = 0.5 + 0.5 * Math.sin(mouthPhase), s2 = 0.5 + 0.5 * Math.sin(mouthPhase * 0.61 + 1.7);
        aa = l * (0.55 + 0.45 * s1); oh = l * 0.45 * s2; ih = l * 0.3 * (1 - s1); ou = l * 0.25 * (1 - s2);
      }
      if (hover) oh = Math.max(oh, 0.45); // small surprised "oh" while the cursor is on her
      const mrate = speech != null ? 22 : (hover ? 10 : 6);
      ex.aa = damp(ex.aa, aa, mrate, dt); ex.oh = damp(ex.oh, oh, mrate, dt); ex.ih = damp(ex.ih, ih, mrate, dt); ex.ou = damp(ex.ou, ou, mrate, dt);

      // happy closes eyes on many models; keep blink readable by easing happy while blinking
      setX('happy', ex.happy * (1 - blinkV * 0.5)); setX('sad', ex.sad); setX('relaxed', ex.relaxed); setX('surprised', ex.surprised);
      setX('aa', ex.aa); setX('oh', ex.oh); setX('ih', ex.ih); setX('ou', ex.ou);
      setX('blink', Math.max(blinkV, ex.blinkHold));

      // ---- gaze: eyes always, head when closer, upper body when very close; all smoothed ----
      let tgt = { ...gazeIn };
      if (mode === 'thinking') tgt = { yaw: Math.sin(t * 0.9) * 18, pitch: 14, headW: 0.5, bodyW: 0 };
      else if (mode === 'listening') tgt = { yaw: 0, pitch: 2, headW: 0.4, bodyW: 0 };
      else if (sleeping) tgt = { yaw: 0, pitch: -10, headW: 0.2, bodyW: 0 };
      g.eyeYaw = damp(g.eyeYaw, clamp(tgt.yaw, -28, 28), 10, dt);
      g.eyePitch = damp(g.eyePitch, clamp(tgt.pitch, -18, 20), 10, dt);
      g.headYaw = damp(g.headYaw, clamp(tgt.yaw, -40, 40) * tgt.headW * 0.9, 5, dt);
      g.headPitch = damp(g.headPitch, clamp(tgt.pitch, -25, 25) * tgt.headW * 0.8, 5, dt);
      g.bodyYaw = damp(g.bodyYaw, clamp(tgt.yaw, -40, 40) * tgt.bodyW * 0.45, 3, dt);
      g.bodyPitch = damp(g.bodyPitch, clamp(tgt.pitch, -25, 25) * tgt.bodyW * 0.3, 3, dt);
      if (vrm.lookAt) { vrm.lookAt.target = null; vrm.lookAt.yaw = g.eyeYaw; vrm.lookAt.pitch = g.eyePitch; }

      // ---- body: breathing, sway, relaxed arms ----
      const br = Math.sin(t * 1.9);              // ~18 breaths/min
      const sway = Math.sin(t * 0.55);
      const talkNod = speech != null ? Math.sin(t * 3.1) * 0.02 * clamp(speech * 2, 0, 1) : 0;
      const sleepDroop = ex.blinkHold * 0.18;
      const dance = mode === 'dance' ? Math.sin(t * 7.5) : 0;
      if (B.hips) B.hips.rotation.set(0, 0, sway * 0.012 + dance * 0.06);
      if (B.spine) B.spine.rotation.set(br * 0.012 - g.bodyPitch * DEG * 0.5 + sleepDroop * 0.3, g.bodyYaw * DEG * 0.5, -sway * 0.018 - dance * 0.05);
      const chestB = B.upperChest || B.chest;
      if (B.chest) B.chest.rotation.set(br * 0.018 - g.bodyPitch * DEG * 0.5, g.bodyYaw * DEG * 0.5, 0);
      if (B.upperChest && B.upperChest !== B.chest) B.upperChest.rotation.set(br * 0.01, 0, 0);
      if (B.neck) B.neck.rotation.set(-g.headPitch * DEG * 0.35 + talkNod + sleepDroop * 0.5, g.headYaw * DEG * 0.35, sway * 0.01);
      if (B.head) B.head.rotation.set(-g.headPitch * DEG * 0.65 + talkNod + sleepDroop * 0.5, g.headYaw * DEG * 0.65, sway * 0.02 + (mode === 'thinking' ? 0.08 : 0));
      // arms down and slightly forward; small breathing lift. VRM normalized rest = T-pose, arms along ±X.
      const armDown = 1.36 + br * 0.015, armFwd = 0.18;
      if (B.leftUpperArm) B.leftUpperArm.rotation.set(0, -armFwd, -armDown);
      if (B.rightUpperArm) B.rightUpperArm.rotation.set(0, armFwd, armDown);
      if (B.leftLowerArm) B.leftLowerArm.rotation.set(0, -0.32, 0);
      if (B.rightLowerArm) B.rightLowerArm.rotation.set(0, 0.32, 0);
      if (B.leftHand) B.leftHand.rotation.set(0, 0, -0.1);
      if (B.rightHand) B.rightHand.rotation.set(0, 0, 0.1);
      if (B.leftShoulder) B.leftShoulder.rotation.set(0, 0, -br * 0.01);
      if (B.rightShoulder) B.rightShoulder.rotation.set(0, 0, br * 0.01);

      // pet-level pose (hop on happy, tiny squash only)
      root.position.y = (pose && pose.hop ? pose.hop * 0.25 : 0);
      vrm.update(dt);
    },
    dispose() { VRMUtils.deepDispose ? VRMUtils.deepDispose(vrm.scene) : null; },
  };
}
