// Makes assets/icon.ico from the mark in ui/index.html, with Edge for the drawing: node tools/icon.mjs
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = new URL('..', import.meta.url);
const mark = /<symbol id="mark"[^>]*>(.*?)<\/symbol>/s.exec(readFileSync(new URL('ui/index.html', root), 'utf8'))[1];
const dir = mkdtempSync(join(tmpdir(), 'darner-icon-'));
const edge = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const pictures = [256, 128, 64, 48, 32, 24, 16].map(size => {
  const page = join(dir, `${size}.html`), png = join(dir, `${size}.png`);
  // Small ones have no room to spare around the mark.
  const edgeOf = size < 40 ? 1 : 4.2;
  writeFileSync(page, `<body style="margin:0;background:transparent"><svg width="${size}" height="${size}" viewBox="0 0 40 40" style="display:block">
<defs><linearGradient id="g" gradientUnits="userSpaceOnUse" x1="2" y1="6" x2="30" y2="24"><stop offset="0" stop-color="#6fe0c4"/><stop offset=".42" stop-color="#ecf1e8"/><stop offset=".62" stop-color="#d9b8f0"/><stop offset="1" stop-color="#ff9d7a"/></linearGradient></defs>
<rect width="40" height="40" rx="9" fill="#0d2226"/><svg x="${edgeOf}" y="${edgeOf}" width="${40 - 2 * edgeOf}" height="${40 - 2 * edgeOf}" viewBox="0 0 32 32" fill="url(#g)"><g transform="translate(0 -1)">${mark}</g></svg></svg>`);
  execFileSync(edge, ['--headless=new', '--disable-gpu', `--user-data-dir=${join(dir, 'edge')}`, '--default-background-color=00000000', '--hide-scrollbars', '--force-device-scale-factor=1', `--window-size=${Math.max(size, 256)},${Math.max(size, 256)}`, `--screenshot=${png}`, `file:///${page}`], { stdio: 'ignore' });
  return [size, readFileSync(png)];
});

// Edge's pictures are 256 wide at the least; the smaller ones are cut out of their corner by .NET, which Windows has.
const cut = ([size, png]) => {
  if (png.readUInt32BE(16) === size) return [size, png];
  const from = join(dir, `${size}.png`), to = join(dir, `${size}-cut.png`);
  execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Drawing; $b = [Drawing.Bitmap]::new('${from}'); $c = $b.Clone([Drawing.Rectangle]::new(0, 0, ${size}, ${size}), $b.PixelFormat); $c.Save('${to}')`]);
  return [size, readFileSync(to)];
};
const all = pictures.map(cut), head = Buffer.alloc(6 + 16 * all.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(all.length, 4);
let at = head.length;
for (const [i, [size, png]] of all.entries()) {
  const e = 6 + 16 * i;
  head[e] = head[e + 1] = size % 256;
  head.writeUInt16LE(1, e + 4);
  head.writeUInt16LE(32, e + 6);
  head.writeUInt32LE(png.length, e + 8);
  head.writeUInt32LE(at, e + 12);
  at += png.length;
}
writeFileSync(new URL('assets/icon.ico', root), Buffer.concat([head, ...all.map(a => a[1])]));
console.log(join(dir, '256.png'), join(dir, '32-cut.png'));
