// Packaging check for the Windows zip: required files, koffi .node unpacked, voice engine complete, no secrets, no Linux binaries.
// Usage: node scripts/check-package.js [path/to/zip]
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const asar = require('@electron/asar');

const root = path.resolve(__dirname, '..');
const version = require(path.join(root, 'package.json')).version;
const zip = process.argv[2] || path.resolve(root, '..', 'genghis-pet-release', `GenghisPet-v${version}-win32-x64.zip`);
const results = []; let failed = 0;
const check = (name, ok, detail = '') => { results.push(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  (' + detail + ')' : ''}`); if (!ok) failed++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'genghis-pkg-'));
execFileSync('unzip', ['-q', zip, '-d', tmp]);
const top = fs.readdirSync(tmp); const app = path.join(tmp, top[0]);
const rel = (p) => path.join(app, p);
const exists = (p) => fs.existsSync(rel(p));

check('zip has one top folder', top.length === 1, top.join(','));
check('GenghisPet.exe present', exists('GenghisPet.exe'));
const exeHead = fs.readFileSync(rel('GenghisPet.exe')).subarray(0, 2).toString();
check('GenghisPet.exe is a Windows PE file', exeHead === 'MZ');
check('SETUP.md shipped', exists('SETUP.md'));
check('ROUTINE-PROMPT.txt shipped', exists('ROUTINE-PROMPT.txt'));
for (const f of ['ffmpeg.dll', 'd3dcompiler_47.dll', 'vk_swiftshader.dll', 'resources.pak', 'icudtl.dat', 'v8_context_snapshot.bin', 'snapshot_blob.bin', 'locales/en-US.pak']) check(`Electron runtime file ${f}`, exists(f));
// every file of the official Electron zip (from the packager cache) must be present (electron.exe is renamed GenghisPet.exe)
try {
  const ev = require(path.join(root, 'node_modules', 'electron', 'package.json')).version;
  const cache = path.join(os.homedir(), '.cache', 'electron');
  const z = fs.readdirSync(cache, { recursive: true }).map(f => path.join(cache, f)).find(f => f.endsWith(`electron-v${ev}-win32-x64.zip`));
  if (z) {
    const names = execFileSync('unzip', ['-Z1', z]).toString().split('\n').filter(n => n && !n.endsWith('/') && n !== 'electron.exe' && !n.startsWith('resources/default_app'));
    const miss = names.filter(n => !exists(n));
    check(`all ${names.length} official Electron ${ev} runtime files present`, !miss.length, miss.slice(0, 5).join(', '));
  }
} catch (e) { check('compare against official Electron zip', false, String(e.message)); }

// asar + koffi
const asarPath = rel('resources/app.asar');
check('resources/app.asar present', fs.existsSync(asarPath));
const files = asar.listPackage(asarPath).map(f => f.replace(/\\/g, '/'));
const has = (p) => files.includes(p);
check('koffi .node is UNPACKED next to the asar', exists('resources/app.asar.unpacked/src/vendor/koffi/win32_x64/koffi.node'));
check('asar index lists koffi.node (so require() redirects to unpacked)', has('/src/vendor/koffi/win32_x64/koffi.node'));
const nodeHead = fs.readFileSync(rel('resources/app.asar.unpacked/src/vendor/koffi/win32_x64/koffi.node')).subarray(0, 2).toString();
check('koffi.node is a Windows PE DLL', nodeHead === 'MZ');
check('koffi JS + package.json inside asar', has('/src/vendor/koffi/index.js') && has('/src/vendor/koffi/package.json'));
const kpkg = JSON.parse(asar.extractFile(asarPath, 'src/vendor/koffi/package.json').toString());
const knode = fs.readFileSync(rel('resources/app.asar.unpacked/src/vendor/koffi/win32_x64/koffi.node')).toString('latin1');
check('koffi JS version matches native binary', knode.includes(kpkg.version), kpkg.version);

// app code + every renderer import resolves
for (const f of ['/package.json', '/src/main.js', '/src/preload.js', '/src/chat-client.js', '/src/voice.js', '/src/routine-prompt.txt', '/src/renderer/pet.html', '/src/renderer/pet.js', '/src/renderer/voice-io.js', '/src/renderer/settings.html', '/src/assets/icon.ico', '/src/assets/tray.png', '/src/renderer/vrm-character.js', '/src/renderer/dock.js', '/src/renderer/settings.css', '/src/vendor/three-vrm/three-vrm.module.min.js', '/src/vendor/three-vrm/LICENSE', '/src/assets/vrm/models.json', '/src/assets/vrm/vrm1-sample-pixiv.vrm', '/src/assets/vrm/seed-san.vrm', '/src/renderer/layered-character.js', '/src/grok-tts.js', '/src/assets/layered/rig-layers.json', '/src/assets/layered/base.png', '/src/assets/layered/yawnArm.png', '/src/assets/layered/mouthAa.png', '/src/assets/layered/cloak.png', '/src/assets/layered/chainL.png', '/src/assets/layered/chainR.png']) check(`asar has ${f}`, has(f));
const petHtml = asar.extractFile(asarPath, 'src/renderer/pet.html').toString();
const im = JSON.parse(petHtml.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
const resolveFrom = (base, spec) => path.posix.normalize(path.posix.join(path.posix.dirname(base), spec));
check('importmap three.js target is in the asar', has(resolveFrom('/src/renderer/pet.html', im.three)), im.three);
let missing = [];
for (const f of files.filter(f => /^\/src\/renderer\/.*\.js$/.test(f))) {
  const src = asar.extractFile(asarPath, f.slice(1)).toString();
  for (const m of src.matchAll(/(?:import\s[^'"]*?from\s*|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
    let spec = m[1]; let target;
    if (spec.startsWith('.')) target = resolveFrom(f, spec);
    else if (spec === 'three') target = resolveFrom('/src/renderer/pet.html', im.three);
    else if (spec.startsWith('three/addons/')) target = resolveFrom('/src/renderer/pet.html', im['three/addons/'] + spec.slice('three/addons/'.length));
    else continue;
    if (!has(target)) missing.push(`${f} -> ${spec}`);
  }
}
check('every renderer import resolves inside the asar', !missing.length, missing.join('; '));
const pkg = JSON.parse(asar.extractFile(asarPath, 'package.json').toString());
check('app version', pkg.version === version, pkg.version);
check('no node_modules in asar', !files.some(f => f.startsWith('/node_modules')));

// voice engine
const V = 'resources/voice';
for (const f of ['win/whisper/whisper-cli.exe', 'win/whisper/whisper.dll', 'win/whisper/ggml.dll', 'win/whisper/ggml-base.dll', 'win/whisper/ggml-cpu-x64.dll', 'win/whisper/ggml-cpu-haswell.dll',
  'win/piper/piper.exe', 'win/piper/onnxruntime.dll', 'win/piper/espeak-ng.dll', 'win/piper/piper_phonemize.dll', 'win/piper/espeak-ng-data/phontab',
  'models/ggml-base.en-q5_1.bin', 'models/en_US-ryan-medium.onnx', 'models/en_US-ryan-medium.onnx.json']) check(`voice: ${f}`, exists(`${V}/${f}`));
for (const d of ['whisper', 'piper']) for (const f of ['msvcp140.dll', 'vcruntime140.dll', 'vcruntime140_1.dll', 'vcomp140.dll']) check(`voice/${d}: app-local VC++ runtime ${f}`, exists(`${V}/win/${d}/${f}`));
const voiceJson = JSON.parse(fs.readFileSync(rel(`${V}/models/en_US-ryan-medium.onnx.json`), 'utf8'));
check('Piper voice config is old-piper compatible (single-codepoint phonemes)', Object.keys(voiceJson.phoneme_id_map).every(k => [...k].length === 1));

// no Linux/mac binaries, no secrets, no user config
const all = []; (function walk(d) { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else all.push(p); } })(app);
const elf = all.filter(p => { try { const fd = fs.openSync(p, 'r'); const b = Buffer.alloc(4); fs.readSync(fd, b, 0, 4, 0); fs.closeSync(fd); return b.toString('latin1') === '\x7fELF'; } catch { return false; } });
check('no Linux (ELF) binaries shipped', !elf.length, elf.map(p => path.relative(app, p)).join(', '));
check('no config.json/state.json shipped', !all.some(p => /(^|[\\/])(config|state)\.json$/.test(p)));
const secretRes = [/smoke-key|test-key-123/, /"webhookKey"\s*:\s*"[^"]+"/, /Bearer\s+[A-Za-z0-9_\-]{16,}/, /genghis-[0-9a-f]{32}/, /hooks?\.[a-z0-9.-]+\/[A-Za-z0-9_\-]{20,}/];
const textFiles = files.filter(f => /\.(js|json|html|txt|md|css)$/.test(f) && !f.includes('/vendor/'));
const hits = [];
for (const f of textFiles) { const t = asar.extractFile(asarPath, f.slice(1)).toString(); for (const re of secretRes) if (re.test(t)) hits.push(`${f} ~ ${re}`); }
for (const p of all.filter(p => /\.(md|txt)$/.test(p))) { const t = fs.readFileSync(p, 'utf8'); for (const re of secretRes) if (re.test(t)) hits.push(`${path.relative(app, p)} ~ ${re}`); }
check('no secrets/keys/topics/webhook URLs in shipped text', !hits.length, hits.join('; '));

const size = fs.statSync(zip).size;
console.log(results.join('\n'));
console.log(`\nzip: ${zip}\nsize: ${(size / 1048576).toFixed(1)} MB\n${failed ? `PACKAGE CHECK FAILED (${failed})` : 'PACKAGE CHECK PASSED'} (${results.length} checks)`);
fs.rmSync(tmp, { recursive: true, force: true });
process.exit(failed ? 1 : 0);
