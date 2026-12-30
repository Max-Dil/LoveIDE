'use strict';
// После упаковки для macOS: у node-pty помощник spawn-helper должен запускаться, а у программы обязана быть хотя бы «своя» подпись,
// иначе Mac на Apple Silicon откажется её открывать.
const fs = require('fs'), path = require('path'), cp = require('child_process');

exports.default = async ctx => {
  if (ctx.electronPlatformName !== 'darwin') return;
  const app = path.join(ctx.appOutDir, `${ctx.packager.appInfo.productFilename}.app`);
  const pty = path.join(app, 'Contents/Resources/app.asar.unpacked/node_modules/node-pty/prebuilds');
  if (fs.existsSync(pty)) for (const d of fs.readdirSync(pty)) { const h = path.join(pty, d, 'spawn-helper'); if (fs.existsSync(h)) fs.chmodSync(h, 0o755); }
  if (process.platform === 'darwin') cp.execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'inherit' });
};
