// Builds a portable Windows x64 folder + zip into ../genghis-pet-release
const path = require('path');
const fs = require('fs');
const { execSync } = require('child_process');
const { packager } = require('@electron/packager');

(async () => {
  const root = path.resolve(__dirname, '..');
  const outDir = path.resolve(root, '..', 'genghis-pet-release');
  const version = require(path.join(root, 'package.json')).version;
  fs.mkdirSync(outDir, { recursive: true });
  const paths = await packager({
    dir: root, out: outDir, overwrite: true, platform: 'win32', arch: 'x64',
    name: 'GenghisPet', executableName: 'GenghisPet', appVersion: version,
    asar: { unpack: '**/*.node' }, prune: true, icon: path.join(root, 'src', 'assets', 'icon.ico'),
    ignore: [/^\/node_modules/, /^\/previews/, /^\/scripts/, /^\/test/, /^\/voice/, /^\/\.git/, /\.md$/i, /ROUTINE-PROMPT\.txt$/],
    extraResource: [path.join(root, 'voice')], // whisper.cpp + Piper + models, outside the asar so the .exe files can run
    win32metadata: { CompanyName: 'Izriel Bingaman', ProductName: 'Genghis Pet', FileDescription: 'Genghis Pet', OriginalFilename: 'GenghisPet.exe', InternalName: 'GenghisPet' },
    appCopyright: 'Izriel Bingaman',
  });
  const appDir = paths[0];
  for (const f of ['SETUP.md', 'ROUTINE-PROMPT.txt', 'README.md']) {
    const src = path.join(root, f); if (fs.existsSync(src)) fs.copyFileSync(src, path.join(appDir, f));
  }
  const zipName = `GenghisPet-v${version}-win32-x64.zip`;
  const zipPath = path.join(outDir, zipName);
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  execSync(`python3 -c "import shutil; shutil.make_archive('${zipPath.replace(/\.zip$/, '')}', 'zip', '${outDir}', '${path.basename(appDir)}')"`);
  console.log('Built', zipPath);
})().catch((e) => { console.error(e); process.exit(1); });
