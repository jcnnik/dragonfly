// Makes ui/catalog.json from a checkout of Darner: node tools/catalog.mjs <folder> <tag>
import { readFileSync, writeFileSync } from 'node:fs';
import '../ui/catalog.js';
const [folder, tag] = process.argv.slice(2);
const files = Object.fromEntries(Object.entries(Catalog.FILES).map(([k, p]) => [k, readFileSync(`${folder}/${p}`, 'utf8').replace(/\r\n/g, '\n')]));
const c = Catalog.build(files, tag);
writeFileSync(new URL('../ui/catalog.json', import.meta.url), JSON.stringify(c));
for (const p of c.pages) console.log(p.id.padEnd(10), p.name, '|', p.sections.map(s => `${s.name} ${s.rows.length}`).join(', '));
console.log(c.pages.flatMap(p => p.sections.flatMap(s => s.rows)).length, 'options;', c.achievements.length, 'achievements; quick:', c.quick.join(' '));
console.log(JSON.stringify(c.presets[5]), JSON.stringify(c.achievements[0]));
