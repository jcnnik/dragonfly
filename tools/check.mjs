// Checks ui/catalog.json, and that a source it cannot read is refused: node tools/check.mjs
// With a checkout of Darner also that a release without some of the files still gives a list: node tools/check.mjs <folder>
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import '../ui/catalog.js';

const c = JSON.parse(readFileSync(new URL('../ui/catalog.json', import.meta.url), 'utf8'));
const all = c.pages.flatMap(p => p.sections.flatMap(s => s.rows)), by = Object.fromEntries(all.map(o => [o.key, o]));

assert.equal(new Set(all.map(o => o.key)).size, all.length, 'no option is there twice');
for (const o of all) {
  assert.ok(['settings', 'menu', 'controls', 'dlss5'].includes(o.file), o.key);
  assert.ok(o.label && o.about, `${o.key} has words`);
  assert.equal(new Set(o.choices.map(x => x[0])).size, o.choices.length, `${o.key}: each value once`);
  // In the files ; and # begin a comment.
  assert.ok(o.choices.every(x => !/[;#\n]/.test(x[0])), `${o.key}: values the files can hold`);
  // Without a known default the option is one of settings.ini, which has the word "default", or one whose line can go.
  if (o.std !== undefined) assert.ok(o.choices.some(x => x[0] === o.std), `${o.key}: its default is a choice`);
  if (o.file === 'settings') assert.ok(['picture', 'untested'].includes(o.section) && o.std === undefined, o.key);
}
// Each one says what it is by itself: a choice, words, or that it is the game's.
assert.deepEqual(all.filter(o => o.std === undefined && o.usual === undefined && !o.game).map(o => o.key), []);
assert.deepEqual([by.reflex.usual, by.pace.usual, by.ray_tracing.usual, by.draw_distance.usual, by.vignette.usual], ['on', 'off', 'hardware', '100%', 'on']);
for (const k of c.quick) assert.ok(by[k], `${k} is there`);
for (const p of c.presets) for (const [k, v] of Object.entries(p.set)) assert.ok(v === 'default' || by[k]?.choices.some(x => x[0] === v), `${p.id}: ${k} = ${v}`);
assert.deepEqual([by.hdr.file, by.console.file, by.vibration_strength.file, by.intensity.file], ['settings', 'menu', 'controls', 'dlss5']);
assert.deepEqual(['strength', 'gunfire_strength', 'gunfire_duration', 'vehicle_strength', 'aim_strength', 'driving_strength'].map(k => by['vibration_' + k].std), ['100', '50', '50', '50', '0', '0']);
assert.equal(c.achievements.reduce((n, a) => n + a.score, 0), 1000);
assert.ok(c.achievements.every(a => a.name && a.about));
assert.deepEqual(c.achievements.filter(a => a.all).map(a => [a.id, a.score]), [[c.achievements.length, 0]]);
assert.equal(c.missing, undefined, 'every file was there');

for (const l of Catalog.LOOKS) for (const [k, v] of Object.entries(l.set)) assert.ok(by[k]?.section === 'untested' && !Catalog.NO_LOOK.includes(k) && by[k].choices.some(x => x[0] === v), `${l.name}: ${k} = ${v}`);

// Expert mode holds back the special ones, and not what everybody needs.
assert.ok(by.dlss_preset.expert && by.global_illumination_quality.expert && by.ds_stiffness.expert);
assert.ok(!['resolution', 'console', 'frame_rate', 'upscaler', 'upscaler_mode', 'frame_generation', 'ray_tracing', 'hdr', 'motion_blur', 'pc_controls', 'dlc_owned'].some(k => by[k].expert));
assert.ok(c.quick.every(k => !by[k].expert));

const nothing = Object.fromEntries(Object.keys(Catalog.FILES).map(k => [k, k === 'en' ? '{"messages":{}}' : 'pub fn none() {}']));
assert.throws(() => Catalog.build(nothing, 'v0'), 'a source of another shape is refused');
const folder = process.argv[2];
if (folder) {
  const files = Object.fromEntries(Object.entries(Catalog.FILES).filter(([, p]) => existsSync(`${folder}/${p}`)).map(([k, p]) => [k, readFileSync(`${folder}/${p}`, 'utf8').replace(/\r\n/g, '\n')]));
  for (const k of Object.keys(files)) {
    const without = () => Catalog.build({ ...files, [k]: undefined }, 'v0');
    if (['settings', 'extra', 'look', 'en'].includes(k)) assert.throws(without, `no list without ${k}`);
    else assert.ok(without().missing.includes(k), `a list without ${k}`);
  }
  // A default Darner changes is the one shown, also where there are better words for the old one.
  const other = Catalog.build({ ...files, settings: files.settings.replace('"m, k at native"', '"l"') }, 'v0');
  assert.equal(other.pages.flatMap(p => p.sections.flatMap(s => s.rows)).find(o => o.key === 'dlss_preset').usual, 'l');
}
console.log(`${all.length} options, all sound`);
