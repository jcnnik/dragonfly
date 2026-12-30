// The names, descriptions and values of the options (also those in catalog.json) are from Darner, https://git.gtahub.st/TrustNo1/Darner,
// GPL-3.0-or-later. The values of the PS5 Pro look are from larp-more-better, GPL-3.0-or-later.
//
// Reads Darner's own source files of one release and makes the list of its options from them, so that a new
// release brings its new options with it. The same code runs at build time (tools/catalog.mjs) and in the launcher.
(function (root) {
  const PC = 'native/crates/darner-pc/src/', F1 = PC + 'panels/f1/', INPUT = 'native/crates/darner-input/src/';
  const FILES = {
    settings: 'native/crates/darner-game/src/settings.rs', extra: F1 + 'extra.rs', look: F1 + 'look.rs', lighting: F1 + 'lighting.rs',
    picture: F1 + 'picture.rs', neural: F1 + 'neural.rs', ready: F1 + 'base/ready.rs', begin: F1 + 'base/begin.rs', ours: F1 + 'base/ours.rs',
    rows: PC + 'rows.rs', ways: INPUT + 'ways.rs', dualsense: INPUT + 'dualsense.rs', vibration: INPUT + 'vibration.rs',
    achievements: 'crates/darner-hle/src/achievements.rs', rarity: 'crates/darner-hle/src/achievements/rarity.rs',
    en: 'locales/en.json',
  };

  // ---- A reader for the constant tables in the Rust files ----
  const TOKEN = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"((?:\\[\s\S]|[^"\\])*)"|(-?\d[\d_]*(?:\.\d+)?(?:[a-z]\w*)?|-?0x[\da-fA-F_]+)|(\w+(?:::\w+)*)|([\s\S])/y;
  const unescape = s => s.replace(/\\\r?\n\s*/g, '').replace(/\\(u\{([\da-f]+)\}|.)/gi, (_, c, u) => u ? String.fromCodePoint(parseInt(u, 16)) : c === 'n' ? '\n' : c === 't' ? '\t' : c);

  function expression(text, at) {
    let tok;
    const next = () => {
      for (;;) {
        TOKEN.lastIndex = at;
        const m = TOKEN.exec(text);
        if (!m) return tok = { t: 'end' };
        at = TOKEN.lastIndex;
        if (m[1] !== undefined) return tok = { t: 'str', v: unescape(m[1]) };
        if (m[2] !== undefined) return tok = { t: 'num', v: Number(m[2].replace(/_/g, '').replace(/(?<!0x[\da-f]*)[a-z]\w*$/i, '')) };
        if (m[3] !== undefined) return tok = { t: 'id', v: m[3] };
        if (m[4] !== undefined) return tok = { t: m[4] };
      }
    };
    const list = end => {
      const out = [];
      next();
      while (tok.t !== end) {
        if (tok.t === 'end') throw new Error('unfinished table');
        if (tok.t === ',' || tok.t === ';') { next(); continue; }
        out.push(value());
      }
      next();
      return out;
    };
    // Sums, ranges and closures are nothing a caller needs.
    const value = () => {
      const v = one();
      if (!'+-*/.='.includes(tok.t)) return v;
      next();
      value();
      return { t: 'num', v: NaN };
    };
    const one = () => {
      while ('&.=-'.includes(tok.t)) next();
      if (tok.t === '|') { while (next().t !== '|') if (tok.t === 'end') throw new Error('unfinished closure'); next(); return value(); }
      if (tok.t === '[') return { t: 'list', v: list(']') };
      if (tok.t === '(') return { t: 'list', v: list(')') };
      if (tok.t === 'str' || tok.t === 'num') { const v = tok; next(); return v; }
      if (tok.t !== 'id') throw new Error('unexpected ' + tok.t);
      const name = tok.v;
      next();
      if (tok.t === '!') { next(); return { t: 'call', n: name, v: list(tok.t === '[' ? ']' : ')') }; }
      if (tok.t === '(') return { t: 'call', n: name, v: list(')') };
      if (tok.t === '{') {
        const f = {};
        next();
        while (tok.t !== '}') {
          if (tok.t === ',') { next(); continue; }
          if (tok.t !== 'id') throw new Error('unexpected ' + tok.t);
          const key = tok.v;
          next();
          if (tok.t === ':') { next(); f[key] = value(); } else f[key] = { t: 'id', v: key };
        }
        next();
        return { t: 'struct', n: name, f };
      }
      return { t: 'id', v: name };
    };
    next();
    return value();
  }

  /** The value of `const NAME: … = …;`, or undefined. */
  function constant(text, name) {
    const m = new RegExp(`\\b(?:const|static)\\s+${name}\\s*:[^=]*=`).exec(text);
    return m ? expression(text, m.index + m[0].length) : undefined;
  }
  const words = node => (node?.v ?? []).map(x => x.v);
  /** The string literals inside a function's body. */
  function strings(text, fn) {
    const at = text.search(new RegExp(`fn\\s+${fn}\\s*\\(`));
    if (at < 0) return [];
    const end = text.indexOf('\n}', at);
    return [...text.slice(at, end).matchAll(/"([\w.]+)"/g)].map(m => m[1]);
  }

  /** What Darner's own options are by themselves: { 'Target::Reflex': 'on', 'Ours::Pace': 'off', … }, from the matches in settings.rs. */
  function usuals(text) {
    const out = {}, arms = /((?:\|?\s*(?:Target|Ours|Light|Fov)::\w+(?:\((?:\w+::)?\w+\))?\s*)+)=>\s*(?:Some\()?"([^"]*)"/g;
    for (const m of text.slice(0, text.indexOf('pub const SETTINGS')).matchAll(arms)) for (const t of m[1].split('|')) if (t.trim()) out[t.trim()] ??= m[2];
    return out;
  }
  // Better words for defaults that are no choice of the option: [what Darner's source says, the words]. If the source says something else, that counts.
  const WORDS = {
    upscaler: ['DLSS where the card has it, else FSR', 'DLSS, or FSR if the card has no DLSS'], dlss_preset: ['m, k at native', 'M, or K at native'], adapter: ['Windows\' choice', 'the card Windows picks'],
    monitor: ['Windows\' main one', 'the main screen in Windows'], scaling_mode: [undefined, '2/3'], sync_interval: [undefined, 'Off, no waiting for the screen'], rr_preset: ['auto', 'picked by NVIDIA\'s library'],
    first_person_fov: ['game', 'the game\'s own angle'], third_person_fov: ['game', 'the game\'s own angle'], third_person_vehicle_fov: ['game', 'the game\'s own angle'], first_person_vehicle_fov: ['as on foot', 'the same as on foot'],
    preload_workers: ['auto', 'all but two processor threads'],
  };
  const inWords = (key, says) => WORDS[key] && WORDS[key][0] === says ? WORDS[key][1] : says;

  /** Makes the list. A file a release does not have (undefined) leaves its part out; without settings, extra, look and en there is no list. */
  function build(given, tag) {
    const files = Object.fromEntries(Object.keys(FILES).map(k => [k, given[k] ?? ''])), missing = Object.keys(FILES).filter(k => !files[k]);
    const listed = (file, name) => constant(files[file], name)?.v ?? [];
    const all = Object.values(files).filter(t => t[0] !== '{');
    const en = JSON.parse(files.en).messages;
    // Some texts are shouted. How their words are written is taken from all the others.
    const loud = s => { const l = s.match(/\p{L}/gu) ?? []; return l.length > 3 && l.filter(c => /\p{Lu}/u.test(c)).length > l.length * .6; };
    const seen = {};
    for (const s of Object.values(en)) if (!loud(s)) for (const m of s.matchAll(/(^|[.:!?(„]\s*)?([\p{L}\d]+)/gu)) {
      // (Not at the start of a sentence, where every word is large.)
      if (m[1] === undefined) { const w = seen[m[2].toLowerCase()] ??= {}; w[m[2]] = (w[m[2]] ?? 0) + 1; }
    }
    const known = { nvapi: 'NVAPI', typ: 'Typ', vsync: 'VSync' };
    const word = w => { if (/\d/.test(w)) return w; if (known[w.toLowerCase()]) return known[w.toLowerCase()]; const all = Object.entries(seen[w.toLowerCase()] ?? {}).filter(([f]) => f.length < 6 || !loud(f)); return all.length ? all.sort((a, b) => b[1] - a[1])[0][0] : w.length < 4 ? w : w.toLowerCase(); };
    const calm = s => !s || !loud(s) ? s : s.replace(/[\p{L}\d]+/gu, word).replace(/(^|[.:!?]\s+)(\p{Ll})/gu, (_, x, c) => x + c.toUpperCase());
    const say = key => calm(en[key]);
    const texts = (...keys) => { for (const k of keys) if (say(k)) return say(k); };
    const cache = {};
    const lookup = name => {
      const short = name.split('::').pop();
      if (!(short in cache)) { cache[short] = undefined; for (const t of all) if ((cache[short] = constant(t, short))) break; }
      return cache[short];
    };
    /** A table of values: [[value, text key], …]. */
    const table = node => {
      if (node.t === 'id') return table(lookup(node.v) ?? { t: 'list', v: [] });
      if (node.t === 'call' && node.n === 'swipes') {
        const s = table({ t: 'id', v: 'SWIPES' }), own = s.find(x => x[0] === node.v[0].v);
        return [own, ...s.filter(x => x !== own)];
      }
      if (node.t === 'call' && node.n === 'degrees') return node.v.map(x => [String(x.v), String(x.v)]);
      if (node.t !== 'list') throw new Error('no table: ' + node.t);
      return node.v.map(x => [String(x.v[0].v), x.t === 'call' ? String(x.v[0].v) : String(x.v[1].v)]);
    };
    const choiceName = text => {
      if (/^look\.|^menu\.|^\w+\.\w+\./.test(text)) return texts(text) ?? text.split('.').pop().replace(/_/g, ' ');
      const own = { dlss: 'DLSS', fsr: 'FSR', nis: 'NIS', cas: 'CAS', rcas: 'RCAS', xess: 'XeSS', varied: 'Varied', run: 'Run', 'left out': 'Left out' };
      return own[text] ?? en['menu.choice.' + text.replace(/ /g, '_')] ?? text;
    };
    /** As it is shown: Off, 2560×1440. */
    const shown = name => name.replace(/^\p{Ll}(?=\p{L})/u, c => c.toUpperCase()).replace(/(\d) ?x ?(\d)/g, '$1×$2').replace(/ NITS$/, ' nits');
    const plain = s => s?.replace(/\{\d\}/g, '').trim();

    /** By its target: Target::Reflex, Target::Light(Light::Rays) or Ours::Pace. */
    const usualOf = t => {
      if (!t) return;
      const name = t.n ?? t.v, inner = t.v?.[0]?.v;
      return usual[name] ?? usual[`${name}(${inner})`] ?? (t.t === 'call' ? usual[inner] ?? usual[name + '(_)'] : undefined);
    };

    // Options of settings.ini.
    const settings = new Map();
    const usual = usuals(files.settings);
    const setting = (key, page, label, about, choices, env, target) => settings.set(key, {
      usual: inWords(key, usualOf(target)), game: /field$|OutputSize$/i.test(target?.n ?? '') || undefined,
      key, file: 'settings', section: page, label: texts(`setting.${key}.label`) ?? label,
      about: plain(texts(`setting.${key}.about.native`, `setting.${key}.about`)) ?? about,
      // (In the file a # begins a comment, so card "#1" is written as 1, which Darner reads as well.)
      choices: table(choices).map(([v, n]) => [v.replace(/^#/, ''), choiceName(n)]),
      env: env?.t === 'call' ? env.v[0].v : undefined,
    });
    for (const s of constant(files.settings, 'SETTINGS').v) {
      if (s.t === 'struct') setting(s.f.key.v, s.f.page.v.endsWith('Untested') ? 'untested' : 'picture', s.f.label.v, s.f.about.v, s.f.choices, s.f.env, s.f.target);
      else if (s.n === 'untested') setting(s.v[0].v, 'untested', s.v[1].v, s.v[2].v, s.v[5], undefined, { n: 'field' });
      else if (s.n === 'ours') setting(s.v[0].v, 'picture', s.v[1].v, s.v[2].v, s.v[4], s.v[6], s.v[3]);
    }

    // Rows of the menu's own file and of controls.ini, those that do something in this release.
    const names = Object.fromEntries(listed('ours', 'NAMES').map(x => words(x)));
    const works = new Set([
      ...words(constant(files.ready, 'WORKS')), 'controls', 'generic_pads', 'hid_pads', 'hdr_paper_white', 'panel_corner', 'panel_opacity', 'panel_color', 'panel_small_detail',
      ...listed('begin', 'ROWS').map(x => x.v[0].v),
      ...listed('rows', 'ROWS').filter(x => x.n === 'now' || x.f?.does?.n?.endsWith('Now')).map(x => (x.f?.key ?? x.v[0]).v),
      ...listed('ways', 'SWITCHES').map(x => x.v[0].v), ...strings(files.ways, 'is'),
      ...listed('dualsense', 'ROWS').map(x => x.v[0].v),
    ]);
    const locked = new Set([...words(constant(files.lighting, 'BASE_WAY')), ...words(constant(files.lighting, 'NOT_HERE'))]);
    const raysOff = new Set(words(constant(files.lighting, 'RAYS_OFF_ONLY')));
    const own = new Set(strings(files.ready, 'of_darners_controls'));
    // Lines the game reads from its bindings.ini instead: changing them in controls.ini would do nothing.
    const inBindings = new Set(['sensitivity', 'invert_y', 'vehicle_auto_center', 'gas_rise', 'native_mouse', 'menu_mouse']);
    const about = key => {
      let of = key;
      if (/^ds_(aim|shoot|brake|gas)_trigger$/.test(key)) of = 'ds_own_trigger';
      else if (/^ds_lightbar_(first|second)$/.test(key)) of = 'ds_lightbar_own';
      else if (/^ds_swipe_\w+_hold$/.test(key)) of = 'ds_swipe_hold';
      else if (/^ds_swipe_/.test(key)) of = 'ds_swipe';
      return plain(texts(`look.start.${of}.about.native`, `look.start.${of}.about`)) ?? '';
    };
    // A row's default is its first value, but for those Darner names: if o.key == "panel_scale" { … *v == "100" … }.
    const notFirst = Object.fromEntries([...files.extra.matchAll(/key == "(\w+)" \{[^{}]*\*v == "([^"]*)"/g)].map(m => [m[1], m[2]]));
    // The strengths of the vibration have theirs in a table: (AIM_STRENGTH_KEY, 0.0). Releases before v2026.12.30.01 do not have it.
    const meant = x => x.t === 'id' ? constant(files.vibration, x.v)?.v : x.v;
    for (const { v: [key, percent] } of listed('vibration', 'STRENGTH_DEFAULTS')) notFirst[meant(key)] = String(meant(percent));
    const rows = new Map(), byEnv = {};
    for (const s of constant(files.extra, 'STARTS').v) {
      const key = s.f.key.v, set = settings.get(names[key] ?? key);
      const label = texts(`look.start.${key}.label.native`, `look.start.${key}.label`) ?? key;
      const extra = { rays: raysOff.has(key) || undefined, own: own.has(key) || undefined };
      if (locked.has(key) || key === 'picture_preset' || inBindings.has(key)) continue;
      if (s.f.first?.v?.[0]) byEnv[s.f.first.v[0].v] = key;
      if (set) {
        // The row's names of the values are words, those of the setting are the file's.
        for (const [v, n] of table(s.f.values)) {
          const c = set.choices.find(c => c[0] === pick(set, v, s.f.key.v));
          if (c && texts(n)) c[1] = choiceName(n);
        }
        rows.set(key, Object.assign(set, { label, about: about(key) || set.about }, extra));
      }
      else if (works.has(key) || key.startsWith('vibration_')) {
        rows.set(key, {
          key, file: s.f.store.v.endsWith('Controls') ? 'controls' : 'menu', label, about: about(key),
          choices: table(s.f.values).map(([v, n]) => [v, choiceName(n)]), env: s.f.first?.v?.[0]?.v, std: notFirst[key] ?? String(table(s.f.values)[0][0]), ...extra,
        });
      }
    }
    const special = {
      '*console': { key: 'console', file: 'menu', usual: 'Series X, or Series S on cards with up to 8 GB', label: say('look.console.label'), about: say('look.console.about'), choices: [['series-x', 'Xbox Series X'], ['series-s', 'Xbox Series S']], env: 'DARNER_CONSOLE' },
      language: { key: 'language', file: 'menu', usual: 'the language of Windows', label: say('setting.language.label'), about: say('setting.language.about'), choices: [['de', 'Deutsch'], ['en', 'English'], ['fr', 'Français'], ['es', 'Español'], ['it', 'Italiano'], ['pl', 'Polski'], ['pt-BR', 'Português (BR)'], ['cs', 'Čeština'], ['tr', 'Türkçe'], ['ru', 'Русский'], ['zh-CN', '简体中文'], ['zh-TW', '繁體中文']] },
    };

    // The menu's pages.
    const title = key => plain(say(key)) || key.split('.').pop();
    const placed = new Set();
    const tabs = constant(files.look, 'LAYOUT').v.map(t => ({
      id: t.v[0].v.split('.').pop(), name: { 'look.tab.advanced': 'Advanced' }[t.v[0].v] ?? title(t.v[0].v), quick: t.v[0].t === 'id',
      sections: t.v[1].v.map(s => ({
        name: title(s.v[0].v),
        rows: words(s.v[1]).map(k => special[k] ?? (k[0] === '+' ? rows.get(k.slice(1)) : settings.get(k))).filter(o => o && o.key).map(o => (placed.add(o.key), o)),
      })),
    }));
    const quick = tabs.find(t => t.quick)?.sections.flatMap(s => s.rows.map(o => o.key)) ?? [];
    const pages = tabs.filter(t => !t.quick);
    const into = id => pages.find(t => t.id === id) ?? pages[0];

    const neuralRows = listed('neural', 'ROWS').map(r => words(r));
    const percent = [...Array(21)].map((_, i) => [i * 5 + '%', i * 5 + '%']);
    const range = (a, b) => [...Array(b - a + 1)].map((_, i) => [String(a + i), String(a + i)]);
    const onOff = [['Off', 'Off'], ['On', 'On']];
    const nr = neuralRows.map(([k, label, text]) => {
      const set = settings.get({ enabled: 'neural_rendering', resolution: 'neural_rendering_scale' }[k]);
      if (set) { placed.add(set.key); return Object.assign(set, { label: label.replace(/^NR /, ''), about: text }); }
      // Its text ends with the default, which also shows what kind of row it is: "Default: Off."
      const std = /Default: ([^.]+)\.\s*$/.exec(text)?.[1];
      const choices = k === 'passes' ? range(1, 10) : /^\d+$/.test(std) ? range(0, 3) : /^(On|Off)$/.test(std) ? onOff : std === 'Auto' ? [['Auto', 'auto'], ...percent] : percent;
      return { key: k, file: 'dlss5', label: label.replace(/^NR /, ''), about: text, choices, std: choices.some(c => c[0] === std) ? std : choices[0][0] };
    });
    pages.splice(1, 0, { id: 'dlss5', name: 'DLSS 5', sections: [{ name: 'Neural Rendering', rows: nr }] });

    const rest = [...settings.values()].filter(o => !placed.has(o.key));
    const other = rest.filter(o => o.section !== 'untested');
    if (other.length) into('picture').sections.push({ name: title('look.section.other'), rows: other });
    const group = k => /shadow|^rt_/.test(k) ? 'shadows' : /^(water|volumetrics)/.test(k) ? 'water' : /^tex_|lod|texture|mip|cull|decoration|^object_detail_distance$/.test(k) ? 'textures' : 'quality';
    for (const [id, page] of [['quality', 'picture'], ['shadows', 'shadows'], ['textures', 'memory'], ['water', 'lighting']]) {
      const list = rest.filter(o => o.section === 'untested' && group(o.key) === id);
      if (list.length) into(page).sections.push({ name: title('look.tab.' + id), untested: true, rows: list });
    }
    for (const p of pages) p.sections = p.sections.filter(s => s.rows.length);
    for (const p of [...pages]) if (!p.sections.length) pages.splice(pages.indexOf(p), 1);

    // What Darner's menu shows only in its expert mode. (Without its lists, in a release that has them elsewhere, nothing is held back.)
    const simple = new Set(strings(files.look, 'simple')), starts = /Item::Start\(n\)\s*=>\s*matches!\(super::extra::STARTS\[n\]\.key,([\s\S]*?)\)/.exec(files.look.slice(files.look.indexOf('keep specialized controls in Expert')).replace(/\/\/[^\n]*/g, ''))?.[1];
    const fine = new Set(words(constant(files.extra, 'FINE')));
    if (simple.size && starts) {
      for (const m of starts.matchAll(/"(\w+)"/g)) simple.add(m[1]);
      // And some that need no expert to be understood.
      for (const k of ['console', 'vignette', 'lens_flare', 'depth_of_field', 'heat_haze', 'weather', 'draw_distance', 'crowd_density', 'traffic_density', 'dlc_owned']) simple.add(k);
      const rowOf = new Map([...rows].map(([k, o]) => [o.key, k]));
      const open = new Set(['dlss5', 'display', 'stats']), special = new Set(['sync_interval', 'pace', 'record_side', 'cores']);
      for (const p of pages) for (const o of p.sections.flatMap(s => s.rows)) {
        const names = [o.key, rowOf.get(o.key)];
        if (p.id === 'controls' ? names.some(k => fine.has(k)) : open.has(p.id) ? special.has(o.key) : !names.some(k => simple.has(k))) o.expert = true;
      }
    }

    // Darner's own picture presets, as its menu applies them.
    const presets = listed('picture', 'PRESETS').map(({ v: [id, { f }] }) => {
      const s = f.series_s.v === 'true', x = k => f[k].v;
      const dlss = s ? ({ 540: 'performance', 626: 'balanced', 360: 'ultra performance' }[x('s_res')] ?? 'quality') : x('dlss');
      const set = {
        console: s ? 'series-s' : 'series-x', resolution: s ? '1920x1080' : x('x_res') === '4k' ? '3840x2160' : '2560x1440',
        upscaler_mode: { dlaa: 'native', ultraperformance: 'ultra performance' }[dlss] ?? dlss,
        texture_detail: { low: '2 levels down', half: '1 level down', medium: '1 level down' }[x('textures')] ?? 'default',
      };
      for (const [env, k] of [['DARNER_MENU_RT', 'rt'], ['DARNER_AMBIENT', 'ambient'], ['DARNER_AMBIENT_SPECULAR', 'specular'], ['DARNER_AMBIENT_AIR', 'air']]) {
        const o = rows.get(byEnv[env]);
        const v = o && pick(o, x(k));
        if (v !== undefined) set[o.key] = v;
      }
      return { id: id.v, name: title('look.start.picture_preset.' + id.v), set };
    });

    const score = listed('achievements', 'LIST'), share = words(constant(files.rarity, 'SHARE'));
    const achievements = score.map((a, i) => {
      const n = String(i + 1).padStart(2, '0');
      const [name, text] = [say(`achievements.${n}.name`), say(`achievements.${n}.desc`)];
      return { id: i + 1, name, about: text, score: a.v[0].v, secret: a.v[1].v === 'true' || undefined, share: share[i] === undefined ? undefined : share[i] / 100 };
    });
    // The one for all the others is not in Darner's table: it has a name only, and no score.
    const last = score.length + 1, name = say(`achievements.${last}.name`);
    if (score.length && name) achievements.push({ id: last, name, about: say(`achievements.${last}.desc`), score: 0, all: true });

    for (const o of pages.flatMap(p => p.sections.flatMap(s => s.rows))) { for (const c of o.choices) c[1] = shown(c[1]);
      if (new Set(o.choices.map(c => c[1])).size === 1 && o.choices.length > 1) for (const c of o.choices) c[1] += ' ' + c[0]; }
    const out = { tag, quick, presets, achievements, pages, missing: missing.length ? missing : undefined };
    const n = pages.flatMap(p => p.sections.flatMap(s => s.rows));
    if (n.length < 100 || n.some(o => !o.label || !o.choices.length)) throw new Error(`the catalog is not complete (${n.length} options)`);
    return JSON.parse(JSON.stringify(out));
  }

  /** The choice of settings.ini a value of the menu's row stands for (Darner's base/ours.rs). */
  function pick(o, value) {
    const has = v => o.choices.find(c => c[0].toLowerCase() === String(v).replace(/^#/, '').toLowerCase())?.[0];
    if (o.file !== 'settings') return has(value);
    return has(value) ?? has(value + '%') ?? (value === '' ? 'default' : undefined) ?? { 0: has('off'), 1: has('on') }[value]
      ?? o.choices.find(c => parseFloat(c[0]) === parseFloat(value))?.[0];
  }

  // The graphics of a PS5 Pro, where they are not the game's own on Series X. The values are those of larp-more-better's preset (GPL-3.0-or-later).
  const PRO = {
    directional_shadow_quality: 'high', global_illumination_quality: 'high', lighting_quality: 'high', local_shadow_quality: 'high', mirror_quality: 'high', particle_quality: 'high',
    reflection_quality: 'high', subsurface_scatter_quality: 'high', tessellation: 'high', texture_quality: 'high', volumetrics_quality: 'medium', water_quality: 'high', bvh_quality: 'ultra',
    damage_models_enabled: 'on', decal_quality: 'high', decoration_texture_shift: '0', deepsurface_quality: 'high', directional_screen_space_shadow_quality: '2', fur_display_quality: 'high',
    hair_gpu_memory_budget: 'high', hair_simulation_quality: 'high', texture_streaming_quality: 'medium', people_texture_limit: 'high', people_props_texture_limit: 'high', pom_quality: 'high',
    rt_directional_shadows: 'low', rt_lod_light_shadows: 'on', rt_dynamic_shadows: 'on', shadow_alpha_shadow_quality: 'high', shadow_alpha_tinted_shadows: 'on', shadow_grass_shadows: 'high',
    shadow_long_shadows: 'on', shadow_particle_shadows: 'on', shadow_soft_shadows: 'high', tree_tessellation_enabled: 'off', vehicle_texture_limit: 'ultra', vehicle_hd_count: '2',
    volumetrics_lighting_quality: 'medium', volumetrics_raymarch_resolution_unclamped: 'on', water_lighting_quality: 'high', water_simulation_quality: 'high', water_surface_wave_sim_quality: 'high',
    weapon_texture_limit: 'medium', map_msaa: 'on', vrs_enabled: 'off', timecycle_quality: 'medium',
  };
  // On Series S and X the game's own values are the look.
  const LOOKS = [{ name: 'Series S', console: 'series-s', set: {} }, { name: 'Series X', console: 'series-x', set: {} }, { name: 'PS5 Pro', console: 'series-x', set: PRO }];
  // How the game spreads its work is no matter of looks.
  const NO_LOOK = ['async_compute_enabled', 'transfer_queues_enabled', 'desired_fps'];

  root.Catalog = { FILES, LOOKS, NO_LOOK, build };
})(globalThis);
