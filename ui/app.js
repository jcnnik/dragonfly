'use strict';
const $ = (q, of = document) => of.querySelector(q), $$ = (q, of = document) => [...of.querySelectorAll(q)];
/** An element: el('button.link', { onclick }, 'text', child…). Words are always put in as text. */
const el = (what, props, ...kids) => {
  const [tag, ...names] = what.split('.'), e = document.createElement(tag || 'div');
  if (names.length) e.className = names.join(' ');
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === false) continue;
    if (k in e && typeof v !== 'string') e[k] = v; else if (k === 'value') e.value = v; else e.setAttribute(k, v);
  }
  e.append(...kids.flat().filter(k => k !== undefined && k !== null && k !== false));
  return e;
};
const icon = name => { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), u = document.createElementNS(s.namespaceURI, 'use'); u.setAttribute('href', '#' + name); s.append(u); return s; };

// ---- The program behind the page ----
let S = {}, C, builtIn, releases, busy = '', part = 0;
const waiting = new Map();
let asked = 0;
const ask = (cmd, ...args) => new Promise((ok, no) => { waiting.set(++asked, [ok, no]); window.ipc.postMessage(JSON.stringify({ id: asked, cmd, args })); });
const win = what => window.ipc.postMessage(JSON.stringify({ cmd: 'window', args: [what] }));
window.host = {
  answer({ id, ok, error }) { const [yes, no] = waiting.get(id) ?? []; waiting.delete(id); error === undefined ? yes?.(ok) : no?.(new Error(error)); },
  running(is) {
    S.running = is;
    if (is === 'game') busy = '';
    if (is === 'off' && busy === 'start' && Date.now() - started > 6000) busy = '';
    resting(); if (page === 'start') startState();
    if (page === 'settings' && !typing()) settingsHead();
  },
  failed(why) { busy = ''; S.failed = why || 'It gave no reason.'; resting(); if (page === 'start') startState(); else toast('The game ended with an error. Home says why.'); },
  download(bytes) { part = bytes; showPart(); },
  fetching(line) { fetched = typeof line === 'number' ? `${mb(line)} of 174 MB` : line; const s = $('#fetching'); if (s) s.textContent = fetched; },
  maximized(is) { document.body.classList.toggle('max', is); },
};
/** Does it and says why not. */
const attempt = async (work, ...more) => { try { return await work(...more); } catch (e) { toast(e.message); } };
const typing = () => document.activeElement?.matches('input:not([type=range])');

let hide;
function toast(text, action, run) {
  const t = $('#toast');
  t.replaceChildren(el('span', null, text), action ? el('button', { onclick() { t.classList.remove('on'); run(); } }, action) : '');
  t.classList.add('on');
  clearTimeout(hide);
  hide = setTimeout(() => t.classList.remove('on'), action ? 9000 : 4500);
}

// ---- Options and their values ----
const options = new Map();
const lower = s => String(s).toLowerCase();
/** Darner has one switch for all add-ons, but takes their Store IDs as well: a page with a switch for each. */
const ADDONS = [['9PN4LLBR8RCH', 'Ultimate Edition Upgrade'], ['9PLVSSH8849X', 'Vintage Vice City Pack']];
const EVERY = /^(1|on|true|yes|all)$/i;
function addons() {
  for (const [i, p] of C.pages.entries()) for (const s of p.sections) {
    const o = s.rows.find(o => o.key === 'dlc_owned');
    if (!o) continue;
    s.rows = s.rows.filter(x => x !== o);
    p.sections = p.sections.filter(s => s.rows.length);
    const rows = ADDONS.map(([id, name]) => ({ ...o, key: 'dlc_' + id, line: o.key, id, label: name, std: '0', choices: [['0', 'Off'], ['1', 'On']],
      about: `Tells the game that you own the ${name}. Nothing is downloaded: its content has to be in your game files already. Meant for players who own it on their console.` }));
    C.pages.splice(i, 0, { id: 'dlc', name: 'DLC', sections: [{ name: 'Unlock DLC', rows }] });
    C.pages = C.pages.filter(p => p.sections.length);
    return;
  }
}
function gather() {
  addons();
  options.clear();
  for (const p of C.pages) for (const s of p.sections) for (const o of s.rows) options.set(o.key, Object.assign(o, { page: p, group: s.name, untested: s.untested }));
  defaults();
}
/** What the game has by itself, as its version 1.0.2.1 said it on Series X. What it says on this PC (S.own) counts first. */
const GAME = { resolution: '3840x2160', frame_rate: '30', motion_blur: 'on', motion_blur_limit: '16', motion_blur_scale: '1', gamma: '15', directional_shadow_quality: 'high', global_illumination_quality: 'medium', lighting_quality: 'medium', local_shadow_quality: 'high', mirror_quality: 'high', particle_quality: 'medium', reflection_quality: 'low', subsurface_scatter_quality: 'medium', tessellation: 'high', texture_quality: 'high', volumetrics_quality: '4', water_quality: '4', async_compute_enabled: 'on', bvh_quality: 'high', damage_models_enabled: 'on', decal_quality: 'high', decoration_texture_shift: '0', deepsurface_quality: 'high', directional_screen_space_shadow_quality: '0', fur_display_quality: 'medium', hair_gpu_memory_budget: 'high', hair_simulation_quality: 'high', texture_streaming_quality: 'medium', people_texture_limit: 'ultra', people_props_texture_limit: 'ultra', pom_quality: 'medium', rt_directional_shadows: 'low', rt_lod_light_shadows: 'off', rt_dynamic_shadows: 'on', shadow_alpha_shadow_quality: 'medium', shadow_alpha_tinted_shadows: 'on', shadow_grass_shadows: 'medium', shadow_long_shadows: 'off', shadow_particle_shadows: 'on', shadow_soft_shadows: 'high', tree_tessellation_enabled: 'off', vehicle_texture_limit: 'ultra', vehicle_hd_count: '2', volumetrics_lighting_quality: 'medium', volumetrics_raymarch_resolution_unclamped: 'off', water_lighting_quality: 'high', water_simulation_quality: 'high', water_surface_wave_sim_quality: 'high', weapon_texture_limit: 'medium', map_msaa: 'off', vrs_enabled: 'off', timecycle_quality: 'medium' };
/** Finds out what each option is while nothing is chosen: one of its choices (def), or words for it (is). */
function defaults() {
  const small = options.has('console') && kept(options.get('console')) === 'series-s';
  for (const o of options.values()) {
    const text = o.std ?? o.usual ?? (o.game ? S.own?.[o.key] ?? (small ? undefined : GAME[o.key]) : undefined);
    const c = text === undefined ? undefined : o.choices.find(c => lower(c[0]) === lower(text)) ?? o.choices.find(c => /^[+-]?[\d.]+( EV|%|°)?$/.test(text) && parseFloat(c[0]) === parseFloat(text));
    o.def = c?.[0];
    o.is = c ? undefined : o.game && text === '4' ? 'a mix of the game\'s own' : text;
  }
}
const defKnown = o => o.std !== undefined || o.def !== undefined || o.is !== undefined;
/** The default in words. */
const defaultOf = o => o.std !== undefined ? nameOf(o, o.std) : o.def !== undefined ? nameOf(o, o.def) : o.is ?? 'chosen by the game';
const kept = o => S.files?.[o.file]?.values.find(([k]) => lower(k) === lower(o.line ?? o.key))?.[1];
/** Its choices, with "Automatic" where the default is none of them. */
const choicesOf = o => o.std === undefined && o.def === undefined ? [['default', 'Automatic'], ...o.choices] : o.choices;
/** What it is while nothing is chosen. */
const usual = o => o.std ?? o.def ?? 'default';
/** What puts it back there, and what stands in the file now. */
const none = o => o.std ?? 'default';
const held = o => { const raw = kept(o); return raw === undefined || lower(raw) === 'default' ? none(o) : value(o); };
/** The value that counts: one of the choices, or whatever else stands in the file. */
function value(o) {
  const raw = (o.env && S.env[o.env]) || kept(o), std = usual(o);
  if (o.id) return raw && (EVERY.test(raw) || raw.toUpperCase().split(/[\s,]+/).includes(o.id)) ? '1' : '0';
  if (raw === undefined || lower(raw) === 'default') return std;
  const c = o.choices.find(c => lower(c[0]) === lower(raw)) ?? o.choices.find(c => c[0] !== '' && !isNaN(c[0]) && Number(c[0]) === Number(raw))
    ?? { 0: o.choices.find(c => c[0] === 'off'), 1: o.choices.find(c => c[0] === 'on') }[raw];
  return c ? c[0] : raw;
}
const isSet = o => value(o) !== usual(o);
const nameOf = (o, v = value(o)) => choicesOf(o).find(c => c[0] === v)?.[1] ?? v;
const fixed = o => o.env && S.env[o.env];
/** A row that does nothing with what is chosen elsewhere: why. */
function idle(o) {
  if (fixed(o)) return `The environment variable ${o.env} sets this.`;
  const rt = options.get('ray_tracing');
  if (o.rays && rt && value(rt) !== 'off') return 'Only works with ray tracing off.';
}
const trueKeys = () => { const o = options.get('pc_controls'); return o && value(o) === 'truekeys'; };

/** Writes values: [[option, value], …]; the default takes the line away or says so. */
async function change(list) {
  const files = {}, ids = list.filter(([o]) => o.id), other = list.some(([o, v]) => o.key === 'console' && v !== held(o));
  if (ids.length) {
    // The add-ons share one line. IDs of others that stand there stay.
    const o = ids[0][0], raw = kept(o) ?? '', own = ADDONS.map(a => a[0]), wanted = new Map(ids.map(([o, v]) => [o.id, v]));
    const on = own.filter(id => (wanted.get(id) ?? value(options.get('dlc_' + id))) === '1'), others = EVERY.test(raw) ? [] : raw.split(/[\s,]+/).filter(id => id && !/^(0|off|false|no)$/i.test(id) && !own.includes(id.toUpperCase()));
    const all = [...on, ...others];
    files[o.file] = [[null, o.line, all.length ? all.join(',') : null]];
  }
  for (const [o, v] of list) {
    if (o.id) continue;
    const std = v === none(o);
    (files[o.file] ??= []).push([o.file === 'settings' ? o.section : null, o.key, o.file === 'settings' ? v : std ? null : v]);
  }
  for (const [name, changes] of Object.entries(files)) {
    await ask('set', name, changes);
    const f = S.files[name];
    for (const [, key, v] of changes) {
      f.values = f.values.filter(([k]) => lower(k) !== lower(key));
      if (v !== null) f.values.push([key, v]);
    }
  }
  if (other) {
    // What the logs say so far is the other console's.
    S.own = {};
    await ask('configure', 'consoleAt', S.config.consoleAt = Math.floor(Date.now() / 1000));
    defaults();
  }
}
const choose = (o, v) => attempt(async () => { if (v !== value(o)) { await change([[o, v]]); refresh(o); } });
/** Several at once, with a way back. */
async function chooseAll(list, said) {
  // (What the environment sets is not the file's to change.)
  list = list.filter(([o]) => !fixed(o));
  const before = list.map(([o]) => [o, held(o)]);
  await attempt(async () => {
    await change(list);
    show();
    toast(said, 'Undo', () => attempt(async () => { await change(before); show(); }));
  });
}

/** Options the file explains itself and the list does not know: those of a Darner newer than the list. */
function selfExplained() {
  const found = [];
  let words = [], section = 'picture';
  for (const line of (S.files?.settings?.text ?? '').split(/\r?\n/)) {
    const t = line.trim();
    if (t[0] === ';') { words.push(t.slice(1).trim()); continue; }
    const head = /^\[(\w+)\]$/.exec(t), m = /^(\w+)\s*=/.exec(t);
    if (head) section = head[1];
    if (m && !options.has(m[1])) {
      const all = words.join(' '), v = /Values: (.*?)\.\s+Takes effect/.exec(all)?.[1], label = /^(.*?)\.\s/.exec(all)?.[1];
      const range = /^default, (\d+) to (\d+)$/.exec(v ?? '');
      const list = range ? Array.from({ length: range[2] - range[1] + 1 }, (_, i) => String(+range[1] + i)) : v?.split(', ').slice(1);
      if (list?.length && !/path/.test(v)) {
        const about = all.slice(label.length + 1).split('Values:')[0].trim();
        found.push({ key: m[1], file: 'settings', section, expert: true, usual: /^default \((\w+)\)/.exec(v)?.[1], label: label.length < 48 ? label : m[1][0].toUpperCase() + m[1].slice(1).replace(/_/g, ' '), about: label.length < 48 ? about : all.split('Values:')[0].trim(), choices: list.map(x => [x, { on: 'On', off: 'Off' }[x] ?? x]), env: /(DARNER_\w+) wins/.exec(all)?.[1] });
      }
    }
    words = [];
  }
  C.pages = C.pages.filter(p => p.id !== 'more');
  if (found.length) C.pages.push({ id: 'more', name: 'More', sections: [{ name: 'From the settings file', rows: found }] });
}

// ---- Which Darner this is, and the list of options that belongs to it ----
const release = tag => releases?.find(r => r.tag === tag);
const installed = () => releases?.find(r => r.sha && r.sha === S.sha)?.tag ?? S.config.tags?.[S.sha] ?? S.tag;
const newer = () => { const now = installed(), r = releases?.find(r => !r.test); return S.installed && r && r.tag !== now && (!now || r.tag > now) ? r : undefined; };

function adopt(c) { C = c; gather(); selfExplained(); gather(); }

async function load() {
  S = { ...await ask('state'), failed: S.failed, listFailed: S.listFailed };
  S.env ??= {}; S.config ??= {};
  document.body.classList.toggle('calm', S.config.motion === false);
  gather(); selfExplained(); gather();
}

/** The options of the release that is installed: made from Darner's own source once, then kept. If that fails, it is tried again after a while. */
let tried = 0;
async function follow() {
  const tag = installed();
  if (tag === C.tag) S.listFailed = undefined;
  if (!tag || tag === C.tag || (S.listFailed === tag && Date.now() - tried < 600000)) return;
  tried = Date.now();
  try {
    let c = tag === builtIn.tag ? builtIn : await ask('catalog', tag);
    if (c !== builtIn && c?.by !== S.launcher) {
      const files = await ask('sources', tag, Object.values(Catalog.FILES));
      c = Catalog.build(Object.fromEntries(Object.entries(Catalog.FILES).map(([k, p]) => [k, files[p]])), tag);
      c.by = S.launcher;
      await ask('keepCatalog', tag, c);
    }
    const before = new Set(options.keys());
    S.listFailed = undefined;
    adopt(c);
    const fresh = [...options.keys()].filter(k => !before.has(k)).length;
    if (!typing()) show();
    if (fresh) toast(fresh === 1 ? `1 setting was added (${tag})` : `${fresh} settings were added (${tag})`);
  } catch (e) {
    console.error(e);
    S.listFailed = tag;
    if (page === 'settings' && !typing()) settingsHead();
  }
}

/** A newer launcher, if there is one. */
let own;
const order = v => v.split('.').map(n => n.padStart(5, '0')).join('.');
const newerSelf = () => own?.sha && /^\d+(\.\d+)*$/.test(own.version) && order(own.version) > order(S.launcher) ? own : undefined;
async function lookSelf(loud) {
  try { own = await ask('selfRelease'); } catch (e) { if (loud) toast(e.message); return; }
  if (loud && !newerSelf()) toast('Dragonfly is up to date');
  nav();
  if (page === 'start') startState(); else if (newerSelf() && (loud || page === 'updates') && !busy) show();
}
async function updateSelf() {
  const to = newerSelf();
  if (busy || !to) return;
  busy = 'install'; part = 0; goal = to.size;
  if (page === 'start') startState(); else show();
  // (If it works, the new one starts and this one closes.)
  try { await ask('updateSelf', to); } catch (e) { busy = ''; show(); toast(e.message); }
}
const selfNote = () => newerSelf() ? el('div.item', null, el('div.t', null, el('b.call', null, `Dragonfly ${own.version} is out`), el('span', null, `You have ${S.launcher}. It restarts after the update.`)), el('button.btn', { onclick: () => attempt(ask, 'open', own.page) }, 'What is new'), el('button.btn.main', { id: 'self', disabled: !!busy, onclick: updateSelf }, busy ? 'Loading' : 'Update')) : '';

async function look(loud) {
  try {
    releases = await ask('releases');
    const tag = installed();
    if (tag && S.sha && S.config.tags?.[S.sha] !== tag) ask('configure', 'tags', S.config.tags = { [S.sha]: tag });
  } catch (e) { if (loud) toast(e.message); }
  nav();
  if (page === 'start' && $('#more')) startState();
  else if (!busy && (page === 'updates' || page === 'start')) show();
  follow();
}

// ---- The window's frame and the pages ----
const PAGES = { start: 'Home', settings: 'Settings', keys: 'Keys', mods: 'Mods', runtimes: 'Runtimes', trophies: 'Achievements', updates: 'Updates', system: 'System' };
let page = 'start', stage;
const draw = {};
function nav() {
  $('#nav').replaceChildren(...Object.entries(PAGES).map(([id, name]) =>
    el('button', { 'aria-current': id === page && 'page', class: id === 'updates' && (newer() || newerSelf()) ? 'new' : undefined, onclick: () => go(id) }, name)));
}
function go(id) {
  if (id === page && $('#main').firstChild) return;
  page = id;
  for (const [i, b] of $$('#nav button').entries()) Object.keys(PAGES)[i] === id ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current');
  show();
}
function show() {
  closePop();
  document.body.classList.toggle('at-start', page === 'start');
  resting();
  const main = $('#main'), at = $('.rows', main)?.scrollTop;
  main.replaceChildren();
  draw[page](main);
  if (at && $('.rows', main)) $('.rows', main).scrollTop = at;
}
/** The stage draws only where it is seen, and never beside the game. */
function resting() {
  stage?.on(page === 'start' && !document.hidden && S.running !== 'game', !document.hasFocus() || S.config?.motion === false || matchMedia('(prefers-reduced-motion: reduce)').matches);
  stage?.beat(page === 'start' && busy === 'start');
}
const enter = kids => kids.map((k, i) => { k.classList.add('enter'); k.style.setProperty('--i', Math.min(i, 24)); return k; });

// ---- Start ----
let started = 0;
draw.start = main => {
  if (!S.dir || !S.installed || !S.gameThere) return first(main);
  main.append(el('div.start', null, enter([
    el('h1', null, 'Darner'),
    el('p.status', { id: 'status' }),
    el('div.go', null, el('button.play', { id: 'play', onclick: play }, icon('go'), el('span'), el('i')), el('div.more', { id: 'more' })),
    el('div.quick', null, C.quick.map(k => options.get(k)).filter(Boolean).slice(0, 7).map(o => {
      const b = el('button', { 'aria-haspopup': 'listbox', onclick: () => pop(b, o) }, el('span', null, o.label), el('b', null, nameOf(o)));
      b.dataset.key = o.key;
      return b;
    })),
  ])));
  startState();
};
function startState() {
  const play = $('#play');
  // (Not while Darner or the game is still being looked for: that page has the same button.)
  if (!$('#more')) return;
  const tag = installed(), up = newer();
  const [word, text] = busy === 'install' ? ['Loading', 'Downloading and checking the update.']
    : busy === 'start' ? ['Starting', 'The game is being prepared. This takes longer after an update.']
    : S.running === 'game' ? ['Running', 'The game is running. Changes apply from the next start.']
    : S.running === 'busy' ? ['Play', 'Something is still being tidied up in the background. You can start anyway.']
    : ['Play', S.failed ? `The game ended with an error: ${S.failed}` : 'Ready.'];
  $('span', play).textContent = word;
  play.disabled = !!busy || S.running === 'game';
  play.classList.toggle('wait', busy === 'start');
  $('#status').replaceChildren(text);
  $('#more').replaceChildren(...up && busy !== 'install'
    ? [el('b.call', null, `${up.tag} is out`), el('span', null, el('button.link', { onclick: () => update(up) }, 'Update now'), ' or ', el('button.link', { onclick: () => { seen = up.tag; go('updates'); } }, 'see what is new'))]
    : newerSelf() && busy !== 'install' ? [el('b.call', null, `Dragonfly ${own.version} is out`), el('span', null, el('button.link', { onclick: updateSelf }, 'Update now'))]
    : [el('b', null, tag ?? 'Unknown version'), el('span', { class: 'dim' }, busy === 'install' ? '' : releases ? 'Up to date' : 'Looking for updates')]);
  showPart();
}
function showPart() {
  const b = $('#play') ?? $('#install');
  b?.style.setProperty('--part', busy === 'install' && goal ? part / goal : 0);
  if (busy === 'install' && $('#status') && goal) $('#status').textContent = `${mb(part)} of ${mb(goal)} downloaded`;
}
const mb = n => (n / 1048576).toLocaleString('en', { maximumFractionDigits: n < 10485760 ? 1 : 0 }) + ' MB';
async function play() {
  busy = 'start'; started = Date.now(); S.failed = undefined;
  resting(); startState();
  try { if (!await ask('play')) toast('DLSS and FSR are not installed yet', 'Open Runtimes', () => go('runtimes')); } catch (e) { busy = ''; toast(e.message); }
  // (Its window may never come.)
  const mine = started;
  setTimeout(() => { if (busy === 'start' && mine === started && S.running === 'off') { busy = ''; resting(); startState(); } }, 9000);
  resting(); startState();
}

let goal = 0;
async function update(r) {
  if (busy) return;
  busy = 'install'; part = 0; goal = r.size;
  if (page === 'start') startState(); else show();
  try {
    await ask('install', r, installed() ?? '');
    await load();
    busy = '';
    nav(); show();
    toast(`${r.tag} is installed`);
    follow();
  } catch (e) { busy = ''; show(); toast(e.message); }
}

/** Until Darner and the game are there. */
function first(main) {
  const newest = releases?.find(r => !r.test && r.sha);
  const step = !S.dir ? ['Where is the build?', 'Choose the folder with darner.exe. If you do not have it yet, choose an empty folder.', ['Choose folder', () => pick('darner')]]
    : !S.installed ? ['Get the build', `${S.dir} is still empty. The launcher downloads ${newest?.tag ?? 'the newest version'} into it.`, ['Download', () => newest ? update(newest) : look(true)]]
    : ['Where is the game?', 'Choose the folder with game_scarlett_master.exe.', ['Choose game folder', () => pick('game')]];
  main.append(el('div.start', null, enter([
    el('h1', null, step[0]), el('p.status', { id: 'status' }, step[1]),
    el('div.go', null, el('button.play', { id: 'play', disabled: !!busy, onclick: step[2][1] }, el('span', null, busy ? 'Loading' : step[2][0]), el('i')), S.dir && !S.installed ? el('button.link', { onclick: () => pick('darner') }, 'Another folder') : ''),
  ])));
  $('#play').style.fontSize = '20px';
}
const pick = what => attempt(async () => { if (await ask('pick', what)) { await load(); nav(); show(); look(); } });

// ---- Settings ----
let tab, query = '', onlySet = false, at;
draw.settings = main => {
  if (!S.files) return first(main);
  tab ??= C.pages[0].id;
  const input = el('input', { type: 'text', placeholder: 'Search', value: query, 'aria-label': 'Search settings', spellcheck: 'false', oninput() { query = input.value; settingsRows(); } });
  main.append(el('div.settings', null,
    el('div.side', null, el('label.search', null, icon('find'), input),
      el('div.mode', null, el('span', { id: 'expert-name' }, 'Expert mode'), el('button.switch', { id: 'expert', role: 'switch', 'aria-labelledby': 'expert-name', 'aria-checked': String(S.config.expert === true), onclick: () => expert(S.config.expert !== true) })),
      el('div.pages', { id: 'pages' })),
    el('div.rows', { id: 'rows' }), el('div.about', { id: 'about' })));
  settingsRows();
};
const visible = o => !(o.own && trueKeys());
/** Expert settings are held back until the switch is on. Search and "Changed" always have them. */
const shown = o => visible(o) && (S.config.expert === true || !o.expert);
const rowsOf = p => p.sections.flatMap(s => s.rows).filter(shown);
const shownPages = () => C.pages.filter(p => rowsOf(p).length);
const expert = is => attempt(async () => { await ask('configure', 'expert', is); S.config.expert = is; const s = $('#expert'); s.setAttribute('aria-checked', String(is)); settingsRows(); });
function settingsRows() {
  const all = [...options.values()], q = lower(query.trim()), rows = $('#rows');
  const pages = $('#pages');
  const link = (name, count, here, onclick) => el('button', { 'aria-current': here && 'true', onclick }, name, count ? el('small', null, count) : '');
  const open = (id, only) => () => { tab = id; onlySet = only; query = $('.search input').value = ''; settingsRows(); };
  const changed = all.filter(isSet).length;
  pages.replaceChildren(link('Changed', changed, onlySet && !q, open(tab, true)), el('hr'),
    ...shownPages().map(p => link(p.name, rowsOf(p).filter(isSet).length, !onlySet && !q && p === (shownPages().find(p => p.id === tab) ?? shownPages()[0]), open(p.id, false))));
  const hit = o => q.split(/\s+/).every(w => lower(`${o.label} ${o.key} ${o.group} ${o.page.name} ${o.about}`).includes(w));
  let groups, p = shownPages().find(p => p.id === tab) ?? shownPages()[0];
  if (q) {
    const found = all.filter(hit).sort((a, b) => lower(b.label).includes(q) - lower(a.label).includes(q));
    groups = [{ name: '', rows: found }];
  } else if (onlySet) groups = C.pages.map(p => ({ name: p.name, rows: p.sections.flatMap(s => s.rows).filter(isSet) }));
  else groups = p.sections.map(s => ({ ...s, rows: s.rows.filter(shown) }));
  groups = groups.filter(g => g.rows.length);
  const left = !q && !onlySet ? p.sections.flatMap(s => s.rows).filter(o => !visible(o)).length : 0;
  const held = !q && !onlySet && S.config.expert !== true ? p.sections.flatMap(s => s.rows).filter(o => visible(o) && o.expert) : [], heldSet = held.filter(isSet).length;
  rows.replaceChildren(
    el('div.top', null, el('h1', null, q ? 'Search' : onlySet ? 'Changed' : p.name), resets(q || onlySet ? undefined : p)),
    el('div', { id: 'head' }),
    ...!q && !onlySet && p.id === 'picture' && C.presets.length ? [presets()] : [],
    ...left ? [el('p.note', null, `TrueKeys has the keyboard and mouse, so ${left} rows for the built-in controls are hidden.`)] : [],
    ...enter(groups.flatMap(g => [...g.name ? [el('h2', null, g.name + (g.untested ? ' (effect untested)' : ''))] : [], ...g.rows.map(row)])),
    ...held.length ? [el('p.held', null, `${held.length} more in expert mode${heldSet ? `, ${heldSet} of them changed` : ''}. `, el('button.link', { onclick: () => expert(true) }, 'Show them'))] : [],
    ...groups.length ? [] : [el('p.empty', null, q ? 'No setting matches.' : 'Everything is at its default.')]);
  rows.scrollTop = 0;
  settingsHead();
  about(groups[0]?.rows.find(o => o === at) ?? groups[0]?.rows[0]);
}
function settingsHead() {
  const notes = [];
  if (S.running === 'game') notes.push('The game is running. What you change here applies from the next start.');
  if (S.listFailed) notes.push(`This list is from ${C.tag}. The one for ${S.listFailed} could not be loaded, so new settings may be missing.`);
  else if (C.missing) notes.push(`${C.tag} does not have all the files this list is made from (${C.missing.join(', ')}), so some settings may be missing.`);
  for (const f of Object.values(S.files)) if (f.error) notes.push(f.error);
  $('#head')?.replaceChildren(...notes.map(n => el('p.note', null, n)));
}
/** Back to the defaults: this page's options, or all of them on a second click. */
function resets(p) {
  const set = list => list.filter(o => held(o) !== none(o) && !fixed(o)), here = p ? set(rowsOf(p)) : [], all = set([...options.values()]);
  const back = (list, said) => chooseAll(list.map(o => [o, none(o)]), said);
  const every = el('button.btn', { disabled: !all.length, onblur: () => sure(false), onclick: () => every.dataset.sure ? back(all, 'All settings are back to default') : sure(true) }, 'Reset all');
  const sure = is => { if (is) every.dataset.sure = '1'; else delete every.dataset.sure; every.textContent = is ? 'Reset all settings?' : 'Reset all'; };
  const box = el('div.resets', null, p ? el('button.btn', { disabled: !here.length, onclick: () => back(here, `${p.name} is back to default`) }, 'Reset this page') : '', every);
  box.dataset.page = p?.id ?? '';
  return box;
}
function presets() {
  const list = p => Object.entries(p.set).map(([k, v]) => [options.get(k), v]).filter(([o]) => o);
  // (An option that is not set at all has no name to compare, but for its default.)
  const holds = p => list(p).every(([o, v]) => value(o) === v || (v === 'default' && !isSet(o)));
  const button = (p, said) => el('button', { 'aria-pressed': String(holds(p)), onclick: () => chooseAll(list(p), said) }, p.name);
  // A console's look: its values, and the game's own for the rest of the quality settings.
  const quality = [...options.values()].filter(o => o.section === 'untested' && !Catalog.NO_LOOK.includes(o.key));
  const looks = Catalog.LOOKS.map(l => ({ name: l.name, set: { console: l.console, ...Object.fromEntries(quality.map(o => [o.key, o.choices.some(c => c[0] === l.set[o.key]) ? l.set[o.key] : 'default'])) } }));
  return el('div', null, el('h2', null, 'Presets'), el('div.presets', null, C.presets.map(p => button(p, `Preset "${p.name}" applied`))),
    el('h2', null, 'Console look'), el('div.presets', null, looks.map(p => button(p, `${p.name} look applied`))),
    el('p.hint', null, 'Sets the graphics quality like on that console. Resolution, frame rate, DLSS and frame generation stay as they are.'));
}
function row(o) {
  const r = el('div.row', { onpointerenter: () => about(o), onfocusin: () => about(o) });
  r.dataset.key = o.key;
  fill(r, o);
  return r;
}
function fill(r, o) {
  r.classList.toggle('set', isSet(o));
  r.classList.toggle('idle', !!idle(o));
  const where = el('small', null, query.trim() ? `${o.page.name}, ${o.group}. ` : '', `Default: ${defaultOf(o)}`);
  r.replaceChildren(el('div.name', null, o.label, where),
    el('button.undo', { 'aria-label': `${o.label}: back to default`, title: `Back to default: ${defaultOf(o)}`, disabled: !isSet(o), onclick: () => choose(o, none(o)) }, icon('back')),
    el('div.ctl', null, control(o)));
}
/** After a change: the rows that show it, each where it is. */
function refresh(o) {
  for (const r of $$('.row')) { const x = options.get(r.dataset.key) ?? extras.find(e => e.key === r.dataset.key); if (x && (x === o || (o.key === 'ray_tracing' && x.rays))) refill(r, x); }
  for (const b of $$('.quick button')) $('b', b).textContent = nameOf(options.get(b.dataset.key));
  if (page === 'settings') {
    if (o.key === 'pc_controls' || o.key === 'console') return settingsRows();
    for (const [i, p] of shownPages().entries()) {
      const b = $$('#pages button')[i + 1], n = rowsOf(p).filter(isSet).length;
      b.replaceChildren(p.name, n ? el('small', null, n) : '');
    }
    $$('#pages button')[0].replaceChildren('Changed', el('small', null, [...options.values()].filter(isSet).length));
    const old = $('.presets')?.parentElement;
    old?.replaceWith(presets());
    const buttons = $('.resets');
    buttons?.replaceWith(resets(C.pages.find(p => p.id === buttons.dataset.page)));
    if (at === o) about(o);
  }
}
/** Fills a row again but lets its marker slide from where it was, and keeps the keyboard's place. */
function refill(r, o) {
  const i = $('.seg i', r)?.style.cssText, had = r.contains(document.activeElement) ? document.activeElement.className || document.activeElement.role : null;
  if (document.activeElement?.type === 'range' && had !== null) { r.classList.toggle('set', isSet(o)); return; }
  fill(r, o);
  const now = $('.seg i', r);
  if (now && i) { const to = now.style.cssText; now.style.cssText = i; now.offsetWidth; now.style.cssText = to; }
  if (had !== null) $('.ctl [aria-checked=true], .ctl button, .ctl input', r)?.focus({ preventScroll: true });
}
const number = t => { const m = /^[+-]?\d+(?:[.,]\d+)?/.exec(t); return m ? parseFloat(m[0].replace(',', '.')) : NaN; };
function control(o) {
  const v = value(o), list = choicesOf(o), off = !!fixed(o);
  const names = o.choices.map(c => c[1]);
  if (usual(o) !== 'default' && names.length === 2 && names.includes('On') && names.includes('Off')) {
    const yes = o.choices.find(c => c[1] === 'On')[0], no = o.choices.find(c => c[1] === 'Off')[0];
    return el('button.switch', { role: 'switch', 'aria-checked': String(v === yes), 'aria-label': o.label, disabled: off, onclick: () => choose(o, value(o) === yes ? no : yes) });
  }
  const steps = o.choices.filter(c => !isNaN(number(c[1]))).sort((a, b) => number(a[1]) - number(b[1]));
  if (steps.length > 6 && steps.length === o.choices.length && !/\d×\d/.test(names[0])) return slider(o, steps, v, off);
  if (list.length <= 4 && list.map(c => c[1]).join('').length <= 32) return segments(o, list, v, off);
  const b = el('button.pick', { 'aria-haspopup': 'listbox', 'aria-label': `${o.label}: ${nameOf(o)}`, disabled: off, onclick: () => pop(b, o) }, el('span', null, nameOf(o)), icon('down'));
  return b;
}
function segments(o, list, v, off) {
  const mark = el('i'), s = el('div.seg', { role: 'radiogroup', 'aria-label': o.label }, mark, list.map(([x, name]) => {
    const b = el('button', { role: 'radio', 'aria-checked': String(x === v), tabIndex: x === v ? 0 : -1, disabled: off, onclick: () => choose(o, x) }, name);
    return b;
  }));
  s.classList.toggle('std', v === 'default');
  s.onkeydown = e => {
    const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key], i = list.findIndex(c => c[0] === value(o)) + d;
    if (d && list[i]) { e.preventDefault(); choose(o, list[i][0]); }
  };
  const place = () => { const b = $('[aria-checked=true]', s); if (b) { mark.style.width = b.offsetWidth + 'px'; mark.style.transform = `translateX(${b.offsetLeft}px)`; } };
  // Placed once it has a size, without the slide.
  requestAnimationFrame(() => { if (!mark.style.width) { mark.style.transition = 'none'; place(); mark.offsetWidth; mark.style.transition = ''; } });
  if (document.fonts.status === 'loaded') queueMicrotask(place);
  return s;
}
function slider(o, steps, v, off) {
  const i = steps.findIndex(c => c[0] === v), middle = Math.round((steps.length - 1) / 2);
  const out = el('output', null, i < 0 ? nameOf(o) : steps[i][1]);
  const input = el('input', { type: 'range', min: '0', max: String(steps.length - 1), value: String(i < 0 ? middle : i), 'aria-label': o.label, disabled: off });
  const paint = () => input.style.setProperty('--p', input.value / (steps.length - 1) * 100 + '%');
  input.setAttribute('aria-valuetext', out.textContent);
  input.oninput = () => { out.textContent = steps[input.value][1]; input.setAttribute('aria-valuetext', out.textContent); input.closest('.row').classList.add('set'); paint(); };
  input.onchange = () => choose(o, steps[input.value][0]).then(() => { const u = $('.undo', input.closest('.row')); if (u) u.disabled = !isSet(o); });
  paint();
  return el('div.slide', null, input, out);
}
function about(o) {
  const box = $('#about');
  if (!box) return;
  at = o;
  for (const r of $$('.row')) r.classList.toggle('at', !!o && r.dataset.key === o.key);
  if (!o) return box.replaceChildren();
  const why = idle(o), fact = (k, v) => v ? el('div', null, el('dt', null, k), el('dd', null, v)) : '';
  box.replaceChildren(el('h3', null, o.label), why ? el('p.warn', null, why) : '', el('p', null, o.about || 'There is no description for this.'),
    o.untested ? el('p', null, 'The game reads this value, but its effect is untested.') : '',
    o.game && !defKnown(o) ? el('p', null, 'Dragonfly learns this default from the log: change the option, start the game once, and the value shows up here.') : '',
    el('dl', null, fact('Now', nameOf(o)), fact('Default', defaultOf(o) + (o.game && o.def !== undefined ? ', the game\'s own value' : '')), fact('Kept in', `${S.files[o.file].path.split('\\').pop()}: ${o.line ?? o.key}`), fact('Environment variable', o.env?.startsWith('DARNER') && o.env)));
}

// The list that opens under a button.
let popFor;
function closePop() { const p = $('#pop'); if (popFor) popFor.setAttribute('aria-expanded', 'false'); popFor = null; p.hidden = true; }
function pop(from, o) {
  if (popFor === from) return closePop();
  closePop();
  if (fixed(o)) return toast(idle(o));
  popFor = from;
  from.setAttribute('aria-expanded', 'true');
  const p = $('#pop'), v = value(o);
  p.replaceChildren(...choicesOf(o).map(([x, name]) => el('button', { role: 'option', 'aria-selected': String(x === v), onclick() { closePop(); from.isConnected && from.focus(); choose(o, x); } }, name)));
  p.hidden = false;
  p.style.minWidth = from.offsetWidth + 'px';
  const r = from.getBoundingClientRect(), up = r.bottom + p.offsetHeight + 8 > innerHeight;
  p.style.setProperty('--from', up ? '6px' : '-6px');
  p.style.top = (up ? Math.max(8, r.top - p.offsetHeight - 6) : r.bottom + 6) + 'px';
  p.style.left = Math.max(8, Math.min(innerWidth - p.offsetWidth - 8, page === 'start' ? r.left : r.right - p.offsetWidth)) + 'px';
  const now = $('[aria-selected=true]', p) ?? p.firstChild;
  now.scrollIntoView({ block: 'center' });
  now.focus({ preventScroll: true });
}
$('#pop').onkeydown = e => {
  const all = $$('#pop button'), i = all.indexOf(document.activeElement), to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
  if (to !== undefined) { e.preventDefault(); all[to]?.focus(); }
};
addEventListener('pointerdown', e => { if (popFor && !e.target.closest('#pop') && !popFor.contains(e.target)) closePop(); }, true);

// ---- Keys: bindings.ini ----
const KEYS = [
  ['Movement', [['MoveUp', 'Forward'], ['MoveDown', 'Backward'], ['MoveLeft', 'Left'], ['MoveRight', 'Right'], ['Walk', 'Walk (hold)'], ['Sprint', 'Separate sprint key'], ['A', 'Sprint, confirm', 'A'], ['X', 'Jump', 'X'], ['LS', 'Crouch, horn', 'LS'], ['Dive', 'Dive']]],
  ['Combat', [['RT', 'Shoot, gas', 'RT'], ['LT', 'Aim, brake', 'LT'], ['B', 'Reload, back', 'B'], ['RB', 'Cover', 'RB'], ['LB', 'Weapon wheel', 'LB'], ['QuickThrow', 'Quick throw'], ['SwitchShoulder', 'Switch shoulder'], ['Focus', 'Focus']]],
  ['Vehicle', [['Y', 'Enter and exit', 'Y'], ['Handbrake', 'Handbrake'], ['Horn', 'Horn'], ['Headlights', 'Headlights'], ['VehicleAim', 'Aim from the vehicle']]],
  ['Aircraft', [['AircraftPitchForward', 'Nose down'], ['AircraftPitchBack', 'Nose up'], ['AircraftYawLeft', 'Yaw left'], ['AircraftYawRight', 'Yaw right'], ['AircraftGear', 'Landing gear']]],
  ['Camera', [['RS', 'Look behind', 'RS'], ['LookUp', 'Look up'], ['LookDown', 'Look down'], ['LookLeft', 'Look left'], ['LookRight', 'Look right'], ['RightStickMouse', 'Mouse as right stick']]],
  ['Menu and phone', [['Menu', 'Pause'], ['View', 'Map'], ['DpadUp', 'D-pad up, phone'], ['DpadDown', 'D-pad down'], ['DpadLeft', 'D-pad left'], ['DpadRight', 'D-pad right, interact']]],
];
const onOff = [['1', 'On'], ['0', 'Off']];
const extras = [
  { key: 'AimSensitivity', label: 'Mouse sensitivity', std: '0.0015', choices: Array.from({ length: 40 }, (_, i) => [String((i + 1) / 4000).slice(0, 7), ((i + 1) / 6).toFixed(2)]) },
  { key: 'InvertY', label: 'Invert Y axis', std: '0', choices: onOff },
  { key: 'KeyboardDriving', label: 'Keyboard driving', std: '1', choices: onOff },
  { key: 'WheelWeaponSwitch', label: 'Switch weapons with the mouse wheel', std: '1', choices: onOff },
  { key: 'VehicleAutoCenter', label: 'Center the camera in vehicles', std: 'auto', choices: [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']] },
].map(o => ({ ...o, file: 'bindings', about: '', page: { name: 'Keys' }, group: '' }));
const CODES = { Space: 'Space', ShiftLeft: 'Shift', ShiftRight: 'RShift', ControlLeft: 'Ctrl', ControlRight: 'RCtrl', AltLeft: 'Alt', AltRight: 'RAlt', Tab: 'Tab', Enter: 'Enter', NumpadEnter: 'Enter', Backspace: 'Backspace', CapsLock: 'CapsLock', Escape: 'Esc', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', PageUp: 'PageUp', PageDown: 'PageDown', End: 'End', Home: 'Home', Insert: 'Insert', Delete: 'Delete' };
const SHOWN = { RShift: 'Right Shift', RCtrl: 'Right Ctrl', RAlt: 'Right Alt', CapsLock: 'Caps Lock', Up: '↑', Down: '↓', Left: '←', Right: '→', Mouse1: 'Left mouse', Mouse2: 'Right mouse', Mouse3: 'Mouse wheel', Mouse4: 'Mouse 4', Mouse5: 'Mouse 5', WheelUp: 'Wheel up', WheelDown: 'Wheel down', PageUp: 'Page up', PageDown: 'Page down' };
/** The key's name for Darner. It goes by the character Windows has on the key, so letters are taken as the keyboard says them. */
function keyName(e) {
  if (CODES[e.code]) return CODES[e.code];
  if (/^[a-z0-9]$/i.test(e.key) && !e.code.startsWith('Numpad')) return e.key.toUpperCase();
  if (/^Digit\d$/.test(e.code)) return e.code[5];
  if (/^Numpad\d$/.test(e.code)) return 'Num' + e.code[6];
  if (/^F([1-9]|1[0-2])$/.test(e.code)) return e.code;
  return { ',': 'Comma', '.': 'Period', '-': 'Minus', '+': 'Equals' }[e.key];
}
const bound = key => (S.files.bindings.values.find(([k]) => lower(k) === lower(key))?.[1] ?? '').split(',').map(t => t.trim()).filter(t => t && !/^(none|unbound)$/i.test(t));
let listening;
draw.keys = main => {
  const box = el('div.page');
  main.append(box);
  if (!S.files) return first(main.replaceChildren() ?? main);
  box.append(el('h1', null, 'Keys'));
  if (trueKeys()) {
    box.append(el('p.empty', null, 'TrueKeys has the keyboard and mouse. Its bindings are in truekeys.ini. To change keys here, set "' + options.get('pc_controls').label + '" to Darner.'),
      el('div.bar', null, S.truekeys && el('button.btn', { onclick: () => attempt(ask, 'open', 'truekeys') }, 'Open truekeys.ini'), el('button.btn', { onclick: async () => { await choose(options.get('pc_controls'), 'darner'); show(); } }, 'Switch to Darner')));
    return;
  }
  if (!S.files.bindings.there) { box.append(el('p.empty', null, 'The key bindings are created at the first start. After that you can change them here.')); return; }
  const known = new Set(KEYS.flatMap(g => g[1].map(k => lower(k[0]))));
  const isKeys = v => v && v.split(',').every(t => /^(none|[A-Z0-9]|F\d+|Num\d|Mouse\d|Wheel(Up|Down)|[LR]?(Shift|Ctrl|Alt)|Space|Tab|Enter|Esc|CapsLock|Backspace|Up|Down|Left|Right|Page\w+|Home|End|Insert|Delete)$/.test(t.trim())) && !/^\d+$/.test(v);
  const more = S.files.bindings.values.filter(([k, v]) => !known.has(lower(k)) && isKeys(v)).map(([k]) => [k, k.replace(/([a-z])([A-Z])/g, '$1 $2')]);
  const there = k => S.files.bindings.values.some(([x]) => lower(x) === lower(k));
  box.append(el('p.say', null, 'Click a key and press the new one. Delete clears it, Esc cancels.'),
    el('div', null, enter(extras.filter(o => there(o.key)).map(row))),
    el('div.keys', null, enter([...KEYS, ...more.length ? [['More', more]] : []].map(([name, list]) =>
      el('section', null, el('h2', null, name), list.filter(([k]) => there(k)).map(([key, label, pad]) => {
        const line = el('div.key', null, el('div.n', null, label, pad && el('small', null, `Controller ${pad}`)), caps(key));
        return line;
      }))))));
};
function caps(key) {
  const box = el('div.caps'), all = bound(key);
  const cap = (t, i) => el('kbd', { tabindex: '0', role: 'button', onclick: e => listen(e.currentTarget, key, i), onkeydown(e) { if (!listening && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); listen(e.currentTarget, key, i); } } }, t);
  box.append(...all.map((t, i) => cap(SHOWN[t] ?? t, i)), Object.assign(cap(all.length ? '+' : 'Set', all.length), { className: 'add', ariaLabel: 'Add a key' }));
  return box;
}
function listen(cap, key, i) {
  if (listening) return;
  const text = cap.textContent;
  cap.classList.add('wait');
  cap.textContent = 'Press a key';
  const stop = () => { removeEventListener('keydown', down, true); removeEventListener('mousedown', mouse, true); removeEventListener('wheel', wheel, true); setTimeout(() => listening = false, 60); };
  const take = name => {
    stop();
    const all = bound(key);
    if (name === undefined) all.splice(i, 1); else if (name) all[i] = name;
    if (name === '') { cap.classList.remove('wait'); cap.textContent = text; return; }
    const v = [...new Set(all)].join(', ') || 'none';
    attempt(async () => {
      await change([[{ key, file: 'bindings' }, v]]);
      cap.parentElement.replaceWith(caps(key));
      const names = Object.fromEntries(KEYS.flatMap(g => g[1].map(k => [k[0], k[1]])));
      const also = name && S.files.bindings.values.filter(([k]) => k !== key && names[k] && bound(k).includes(name)).map(([k]) => names[k]);
      if (also?.length) toast(`${SHOWN[name] ?? name} is also used for: ${also.join('; ')}`);
    }).then(() => { if (cap.isConnected) { cap.classList.remove('wait'); cap.textContent = text; } });
  };
  const down = e => { e.preventDefault(); e.stopPropagation(); if (e.code === 'Escape' && key !== 'Menu') return take(''); if (e.code === 'Delete') return take(undefined); const n = keyName(e); n ? take(n) : toast('This key cannot be used'); };
  const mouse = e => { e.preventDefault(); e.stopPropagation(); take(['Mouse1', 'Mouse3', 'Mouse2', 'Mouse4', 'Mouse5'][e.button]); };
  const wheel = e => { e.preventDefault(); take(e.deltaY < 0 ? 'WheelUp' : 'WheelDown'); };
  listening = true;
  // (Not the click that began it.)
  setTimeout(() => { addEventListener('keydown', down, true); addEventListener('mousedown', mouse, true); addEventListener('wheel', wheel, { capture: true, passive: false }); }, 30);
}

// ---- Mods ----
draw.mods = async main => {
  const box = el('div.page', null, el('h1', null, 'Mods'), el('p.say', null, 'Every .dll and .asi in the mods folder is loaded at the start. Mods run with your rights, so only use ones you trust.'),
    el('div.bar', null, el('button.btn', { onclick: () => attempt(ask, 'open', 'mods') }, 'Open mods folder')));
  main.append(box);
  const all = await attempt(ask, 'mods');
  if (!all || !box.isConnected) return;
  box.append(all.length ? el('div.list', null, enter(all.map(m => {
    const s = el('button.switch', { role: 'switch', 'aria-checked': String(m.on), 'aria-label': m.name, onclick: () => attempt(async () => { await ask('turnMod', m.dir, m.name, !m.on); m.on = !m.on; s.setAttribute('aria-checked', m.on); }) });
    return el('div.item', null, el('div.t', null, el('b', null, m.name), el('span', null, `${mb(m.size)} in ${m.dir}`)), s);
  }))) : el('p.empty', null, 'No mods yet. Put them in the mods folder and they show up here.'));
};

// ---- Runtimes ----
const RUNTIMES = {
  nvidia: ['NVIDIA DLSS', 'DLSS, Ray Reconstruction, frame generation and Reflex. For RTX cards.', 'about 120 MB', ['nvngx_dlss.dll', 'DLSS'], ['sl.interposer.dll', 'Streamline']],
  amd: ['AMD FSR', 'FSR upscaling and frame generation. Runs on any card, needed without RTX.', 'about 85 MB', ['amd_fidelityfx_upscaler_dx12.dll', 'FSR']],
  intel: ['Intel XeSS', 'XeSS upscaling and frame generation. Runs on any card.', '', ['libxess_fg.dll', 'XeSS']],
  neural: ['DLSS 5', 'Neural rendering for RTX 50 cards. NVIDIA\'s signed file, from the dlss-unlocked project on GitHub.', '174 MB', ['nvngx_dlssnr.dll', 'Version']],
};
let fetching, fetched = '';
draw.runtimes = async main => {
  if (!S.installed) return first(main);
  const box = el('div.page', null, el('h1', null, 'Runtimes'), el('p.say', null, 'Libraries from the graphics card makers. Every file is checked before it is used. The makers\' licences apply.'));
  main.append(box);
  const all = await attempt(ask, 'runtimes');
  if (!all || !box.isConnected) return;
  // Darner before v2026.12.30.01 has no XeSS upscaler and does not fetch its file.
  if (!options.get('upscaler')?.choices.some(c => c[0] === 'xess')) for (const r of all) r.missing = r.missing.filter(f => f !== 'libxess.dll');
  box.append(el('div.list', null, enter(all.map(r => {
    const [name, about, size, ...shown] = RUNTIMES[r.id], here = !r.missing.length, now = fetching === r.id;
    const is = here ? 'Installed: ' + shown.map(([f, n]) => `${n} ${r.files.find(x => x[0] === f)?.[1] ?? ''}`.trim()).join(', ')
      : r.files.length ? `Incomplete, missing: ${r.missing.join(', ')}` : 'Not installed' + (size && `, ${size}`);
    const file = () => attempt(async () => { if (await ask('takeNeural')) { toast('DLSS 5 is installed'); show(); } });
    return el('div.item', null, el('div.t', null, el('b', null, name), el('span', null, about), el('span.is', now ? { id: 'fetching' } : null, now ? fetched || 'Loading' : is), now ? el('i.run') : ''),
      !here && !now && r.id === 'neural' && el('button.link', { onclick: file }, 'Use my own file'),
      here ? el('span.ok', null, 'Ready') : el('button.btn.main', { disabled: !!fetching || !!busy, onclick: () => fetchRuntime(r.id, name) }, now ? 'Loading' : r.files.length ? 'Complete' : 'Install'));
  }))));
};
async function fetchRuntime(id, name) {
  if (fetching || busy) return;
  fetching = id; fetched = '';
  show();
  try { await ask('fetchRuntime', id); toast(`${name} is installed`); } catch (e) { toast(e.message); }
  fetching = undefined;
  if (page === 'runtimes') show();
}

// ---- Achievements ----
draw.trophies = async main => {
  const box = el('div.page', null, el('h1', null, 'Achievements'));
  main.append(box);
  const mine = new Map((await attempt(ask, 'achievements') ?? []).map(([id, percent, time]) => [id, { percent, time }]));
  if (!box.isConnected) return;
  const all = C.achievements.map(a => ({ ...a, ...mine.get(a.id) }));
  // The one for all the others is not in Darner's file, it follows from them.
  const last = all.find(a => a.all), others = all.filter(a => a !== last), got = others.filter(a => a.time);
  if (last) Object.assign(last, { percent: Math.floor(got.length * 100 / others.length), time: got.length === others.length ? Math.max(...got.map(a => a.time)) : 0 });
  const has = all.filter(a => a.time);
  const sum = l => l.reduce((n, a) => n + a.score, 0);
  all.sort((a, b) => (b.time ?? 0) - (a.time ?? 0) || (b.percent ?? 0) - (a.percent ?? 0) || (b.share ?? 0) - (a.share ?? 0));
  box.append(el('div.score', null, el('div', null, el('b', null, has.length), el('span', null, `of ${all.length} achievements`)), el('div', null, el('b', null, sum(has)), el('span', null, `of ${sum(all).toLocaleString('en')} gamerscore`))),
    el('div.trophies', null, enter(all.map(a => {
      const t = el('div.trophy', null, el('b', null, a.name), el('em', null, a.score), el('span', null, a.secret && !a.time ? 'Secret until you have it.' : a.about), el('small', null, a.time ? new Date(a.time * 1000).toLocaleDateString('en-GB') : a.share === undefined ? '' : `${a.share.toLocaleString('en', { maximumFractionDigits: 1 })}% have it`), a.percent && !a.time ? el('div.part') : '');
      t.classList.toggle('has', !!a.time);
      t.style.setProperty('--p', (a.percent ?? 0) + '%');
      return t;
    }))));
};

// ---- Updates ----
let seen;
draw.updates = main => {
  if (!releases) {
    main.append(el('div.page', null, el('h1', null, 'Updates'), el('p.empty', null, 'The list of versions is not here yet.'), el('button.btn', { onclick: () => look(true) }, 'Try again')));
    return;
  }
  const now = installed(), r = release(seen) ?? releases[0], when = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const mine = r.tag === now, back = now && r.tag < now, saved = S.backups?.includes(r.tag);
  const b = el('button.btn.main', { id: 'install', disabled: !!busy || mine || !S.dir, onclick: () => update(r) }, busy === 'install' ? 'Loading' : mine ? 'Installed' : back ? 'Go back to this version' : 'Install');
  main.append(el('div.updates', null,
    el('div.side', null, releases.map(x => el('button', { 'aria-current': x === r && 'true', onclick() { seen = x.tag; show(); } }, el('b', null, x.tag), el('span', null, when(x.date) + (x.tag === now ? ', installed' : ''))))),
    el('div.notes.page', null, selfNote(), el('h1', null, r.tag), el('p.say', null, `${when(r.date)}, ${mb(r.size)}${saved && !mine ? ', still on this PC' : ''}`), el('div.bar', null, b, el('button.btn', { onclick: () => attempt(ask, 'open', `https://git.gtahub.st/TrustNo1/Darner/releases/tag/${encodeURIComponent(r.tag)}`) }, 'Open in browser')),
      r.sha ? '' : el('p.note', null, 'This version names no checksum, so the launcher does not install it.'), el('div.text', null, notes(r.notes)))));
  $('.side [aria-current]')?.scrollIntoView({ block: 'nearest' });
};
/** The little Markdown release notes use, as elements. */
function notes(text) {
  const out = [];
  const inline = t => t.split(/(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:[^)\s]+\)|https:\/\/[^\s)]+)/).map(p => {
    let m;
    if ((m = /^\*\*(.+)\*\*$/.exec(p))) return el('strong', null, m[1]);
    if ((m = /^`(.+)`$/.exec(p))) return el('code', null, m[1]);
    if ((m = /^\[(.+)\]\((https:.+)\)$/.exec(p)) || (m = /^((https:\/\/.+))$/.exec(p))) return el('a', { role: 'link', tabindex: '0', onclick: () => attempt(ask, 'open', m[2]) }, m[1]);
    return p;
  });
  for (const line of text.split(/\r?\n/)) {
    let m;
    if (!line.trim()) continue;
    if ((m = /^#+\s+(.*)/.exec(line))) out.push(el('h3', null, inline(m[1].replace(/\*\*/g, ''))));
    else if ((m = /^\s*[-*]\s+(.*)/.exec(line))) { if (out.at(-1)?.tagName !== 'UL') out.push(el('ul')); out.at(-1).append(el('li', null, inline(m[1]))); }
    else out.push(el('p', null, inline(line)));
  }
  return out;
}

// ---- System ----
draw.system = async main => {
  const c = S.config, own = (key, label, text, list, std) => {
    const o = { key, label, choices: list, std, file: 'own' }, v = () => c[key] ?? std;
    const make = () => { const s = segments(o, list, v(), false); $$('button', s).forEach((b, i) => b.onclick = () => attempt(async () => { await ask('configure', key, list[i][0]); c[key] = list[i][0]; s.replaceWith(make()); document.body.classList.toggle('calm', c.motion === false); })); s.onkeydown = null; $$('button', s).forEach(b => b.tabIndex = 0); return s; };
    return el('div.item', null, el('div.t', null, el('b', null, label), el('span', null, text)), make());
  };
  const place = (what, label, path) => path && el('div.item', null, el('div.t', null, el('b', null, label), el('span', null, path)), what === 'darner' || what === 'game' ? el('button.btn', { onclick: () => pick(what) }, 'Change') : '', el('button.btn', { onclick: () => attempt(ask, 'open', what) }, 'Open'));
  const log = el('div'), zip = el('button.btn', { onclick: () => attempt(async () => { zip.disabled = true; try { const said = await ask('zipLogs'); $('pre', log).textContent = said; } finally { zip.disabled = false; } }) }, 'Pack logs as ZIP');
  const box = el('div.page', null, el('h1', null, 'System'),
    el('h2', null, 'Launcher'), selfNote() || el('div.item', null, el('div.t', null, el('b', null, `Dragonfly ${S.launcher}`), el('span', null, 'Looks for a new version at every start')), el('button.btn', { onclick: () => lookSelf(true) }, 'Check for updates')),
    own('afterStart', 'When the game starts', 'What the launcher does then', [['minimize', 'Minimize'], ['keep', 'Stay open'], ['close', 'Close']], 'minimize'),
    own('motion', 'Motion', 'The wing and transitions', [[true, 'On'], [false, 'Off']], true),
    el('h2', null, 'Folders'), place('darner', 'Build', S.dir), place('game', 'Game', S.game ?? 'not chosen yet'), place('data', 'Settings and saves', S.files?.settings.path.replace(/\\[^\\]+$/, '')),
    el('h2', null, 'Logs'), log);
  main.append(box);
  const logs = await attempt(ask, 'logs') ?? [];
  if (!box.isConnected) return;
  const pre = el('pre', { tabindex: '0' }, logs.length ? '' : 'No logs yet.');
  const open = async name => {
    const text = await attempt(ask, 'log', name) ?? '';
    pre.replaceChildren(...text.split('\n').map(l => /\b(ERROR|WARN)\b/.test(l) ? el(/ERROR/.test(l) ? 'span.bad' : 'span', null, l + '\n') : l + '\n'));
    pre.scrollTop = pre.scrollHeight;
  };
  const list = { key: 'log', file: 'own', label: 'Log', std: logs[0]?.[0], choices: logs.map(([n, , t]) => [n, `${new Date(t * 1000).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' })}  ${n.replace(/^darner-|\.log$/g, '')}`]) };
  if (logs.length) {
    const sel = el('button.pick', { 'aria-haspopup': 'listbox', style: 'max-width: 420px' }, el('span', null, list.choices[0][1]), icon('down'));
    sel.onclick = () => { pop(sel, list); $$('#pop button').forEach((b, i) => b.onclick = () => { closePop(); $('span', sel).textContent = list.choices[i][1]; list.std = logs[i][0]; open(logs[i][0]); }); };
    log.append(el('div.bar', null, sel, el('button.btn', { onclick: () => attempt(ask, 'open', 'logs') }, 'Open folder'), zip));
    open(logs[0][0]);
  }
  log.append(pre, el('p.say', { style: 'margin-top: 18px' }, `Dragonfly ${S.launcher}. Free software under GPL-3.0-or-later.`));
};

// ---- Begin ----
document.addEventListener('click', e => { const b = e.target.closest('[data-win]'); if (b) win(b.dataset.win); });
document.addEventListener('pointerdown', e => {
  if (e.button) return;
  if (e.target.dataset.side) win(e.target.dataset.side);
  else if (e.target.closest('[data-drag]') && !e.target.closest('button')) win(e.detail === 2 ? 'max' : 'drag');
});
document.addEventListener('dblclick', e => { if (e.target.closest('[data-drag]') && !e.target.closest('button')) win('max'); });
document.addEventListener('contextmenu', e => { if (!e.target.closest('input, pre, .text, .about')) e.preventDefault(); });
document.addEventListener('keydown', e => {
  if (listening) return;
  if (e.key === 'Escape' && popFor) { const f = popFor; closePop(); f.focus(); }
  else if (e.key === 'Escape' && query && page === 'settings') { query = $('.search input').value = ''; settingsRows(); }
  else if (e.ctrlKey && e.key === 'f') { e.preventDefault(); go('settings'); $('.search input')?.select(); }
  else if (e.ctrlKey && /^[1-8]$/.test(e.key)) go(Object.keys(PAGES)[e.key - 1]);
  else if (['F5', 'F3', 'F7'].includes(e.key) || (e.ctrlKey && /^[rpgj]$/i.test(e.key))) e.preventDefault();
});
document.addEventListener('visibilitychange', resting);
addEventListener('blur', () => { resting(); closePop(); });
addEventListener('focus', async () => {
  resting();
  // The game's own menu may have changed the files meanwhile.
  if (!C || busy || listening || typing() || popFor) return;
  const before = JSON.stringify([S.files, S.sha, S.backups]), sha = S.sha;
  try { await load(); } catch { return; }
  // (Something else may have put another release there: VI Tools, or the player.)
  if (S.sha !== sha) look(); else follow();
  if (JSON.stringify([S.files, S.sha, S.backups]) !== before && !['updates', 'system'].includes(page)) show();
});

(async () => {
  C = builtIn = await (await fetch('catalog.json')).json();
  stage = Wing($('#stage'));
  try { await load(); } catch (e) { S = { env: {}, config: {} }; toast(e.message); }
  nav();
  show();
  await document.fonts.load('600 16px Mona').catch(() => {});
  requestAnimationFrame(() => requestAnimationFrame(() => { win('show'); resting(); }));
  look();
  lookSelf();
})();
