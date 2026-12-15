'use strict';
// Feeding Frenzy - HTML5 engine that runs on the original game data (config XML + sprites + sounds).
let VW = 640; const VH = 480;           // screen
let WW = 800; const WH = 600;           // world
const WS = 0.8;                     // world->screen scale
const BASE = 'data/';
const canvas = document.getElementById('c');
const ctx = canvas.getContext('2d');
let RK = 1;                         // render scale

// ---------- utils ----------
const rand = Math.random;
const clamp = (v, a, b) => v < a ? a : v > b ? b : v;
const lerp = (a, b, t) => a + (b - a) * t;
const norm = p => String(p).replace(/\\/g, '/').toLowerCase().replace(/^\.\//, '');
const num = (v, d = 0) => { const n = parseFloat(v); return isNaN(n) ? d : n; };
function rng(v, d) {
  if (v === undefined || v === null || v === '') return [d, d];
  const m = String(v).replace(/[()]/g, '').split(',').map(parseFloat);
  if (m.length >= 2 && !isNaN(m[1])) return [m[0], m[1]];
  return [m[0], m[0]];
}
const rv = r => r[0] + (r[1] - r[0]) * rand();
const pick = a => a[(rand() * a.length) | 0];
const rect4 = s => String(s).split(',').map(parseFloat);
const ov = (a, b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1];
const sgn = v => v < 0 ? -1 : 1;

// ---------- assets ----------
let manifest = [], mset = new Set(), xmlText = {}, fontsData = {};
const dirMap = new Map();
const imgCache = new Map();
let PACK = null, PIDX = {};
const urlCache = new Map();
const MIME = { png: 'image/png', jpg: 'image/jpeg', ogg: 'audio/ogg' };
function packBytes(p) { const e = PIDX[p]; return e ? PACK.slice(e[0], e[0] + e[1]) : null; }
function packUrl(p) {
  let u = urlCache.get(p); if (u) return u;
  const e = PIDX[p]; if (!e) return BASE + p;
  u = URL.createObjectURL(new Blob([new Uint8Array(PACK, e[0], e[1])], { type: MIME[p.split('.').pop()] || 'application/octet-stream' }));
  urlCache.set(p, u); return u;
}
const xmlCache = new Map();

function resolveImg(p) {
  p = norm(p);
  if (p.endsWith('.jpg')) { const q = p.slice(0, -4) + '.png'; if (mset.has(q)) return q; }
  return p;
}
function loadImg(p) {
  p = resolveImg(p);
  let e = imgCache.get(p);
  if (e) return e.promise;
  const im = new Image();
  const promise = new Promise(res => { im.onload = () => res(im); im.onerror = () => { console.warn('missing image', p); res(null); }; });
  im.src = packUrl(p);
  imgCache.set(p, { im, promise });
  return promise;
}
function IMG(p) {
  const e = imgCache.get(resolveImg(p));
  return e && e.im && e.im.complete && e.im.naturalWidth ? e.im : null;
}
const loadAll = list => Promise.all(list.map(loadImg));

function X(path) {
  path = norm(path);
  if (xmlCache.has(path)) return xmlCache.get(path);
  let t = xmlText[path];
  if (t === undefined) { console.warn('missing xml', path); xmlCache.set(path, null); return null; }
  t = t.replace(/^﻿/, '').replace(/&(?!amp;|lt;|gt;|quot;|apos;|#)/g, '&amp;');
  const doc = new DOMParser().parseFromString(t, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) { console.warn('xml parse error', path); xmlCache.set(path, null); return null; }
  xmlCache.set(path, doc);
  return doc;
}
function at(el) {
  if (el._a) return el._a;
  const o = {};
  for (const a of el.attributes) o[a.name.toLowerCase()] = a.value;
  return (el._a = o);
}
const kids = (el, tag) => Array.from(el.children).filter(c => !tag || c.localName.toLowerCase() === tag.toLowerCase());

function dirFiles(dir) { return dirMap.get(norm(dir).replace(/\/$/, '')) || []; }
// numbered frame sequence in a folder: name.N.png
function seq(dir, prefix) {
  dir = norm(dir).replace(/\/$/, '');
  const out = [];
  for (const f of dirFiles(dir)) {
    const m = /^(.*)\.(\d+)\.png$/.exec(f);
    if (!m) continue;
    if (prefix && m[1] !== prefix) continue;
    out.push({ n: +m[2], p: dir + '/' + f, pre: m[1] });
  }
  if (!prefix && out.length) {
    const first = out.map(o => o.pre).sort()[0];
    return out.filter(o => o.pre === first).sort((a, b) => a.n - b.n).map(o => o.p);
  }
  return out.sort((a, b) => a.n - b.n).map(o => o.p);
}

// ---------- hue shift ----------
const tintCache = new Map();
function hsvShift(im, hs) {
  const key = im.src + '|' + hs.join(',');
  if (tintCache.has(key)) return tintCache.get(key);
  const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
  const g = c.getContext('2d'); g.drawImage(im, 0, 0);
  const d = g.getImageData(0, 0, c.width, c.height), p = d.data;
  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] === 0) continue;
    let r = p[i] / 255, gg = p[i + 1] / 255, b = p[i + 2] / 255;
    const mx = Math.max(r, gg, b), mn = Math.min(r, gg, b), df = mx - mn;
    let h = 0;
    if (df > 0) {
      if (mx === r) h = ((gg - b) / df) % 6; else if (mx === gg) h = (b - r) / df + 2; else h = (r - gg) / df + 4;
      h *= 60; if (h < 0) h += 360;
    }
    let s = mx === 0 ? 0 : df / mx, v = mx;
    h = (h + hs[0] + 720) % 360; s = clamp(s + hs[1], 0, 1); v = clamp(v + hs[2], 0, 1);
    const cc = v * s, xx = cc * (1 - Math.abs((h / 60) % 2 - 1)), m = v - cc;
    let rr = 0, g2 = 0, bb = 0;
    if (h < 60) { rr = cc; g2 = xx; } else if (h < 120) { rr = xx; g2 = cc; } else if (h < 180) { g2 = cc; bb = xx; }
    else if (h < 240) { g2 = xx; bb = cc; } else if (h < 300) { rr = xx; bb = cc; } else { rr = cc; bb = xx; }
    p[i] = (rr + m) * 255; p[i + 1] = (g2 + m) * 255; p[i + 2] = (bb + m) * 255;
  }
  g.putImageData(d, 0, 0);
  tintCache.set(key, c);
  return c;
}

// ---------- audio ----------
let AC = null, master = null, musicBus = null, sfxOn = true, musicOn = true;
const SET = { music: 0.6, sfx: 1, offset: 45 };
try { Object.assign(SET, JSON.parse(localStorage.getItem('ff_set') || '{}')); } catch (e) { }
function saveSet() { try { localStorage.setItem('ff_set', JSON.stringify(SET)); } catch (e) { } if (master) master.gain.value = SET.sfx; if (musicBus) musicBus.gain.value = SET.music; }
const sbuf = new Map();
let musicSrc = null, musicGain = null, musicName = '', ambSrc = null;
function initAudio() {
  if (AC) { if (AC.state === 'suspended') AC.resume(); return; }
  try {
    AC = new (window.AudioContext || window.webkitAudioContext)();
    master = AC.createGain(); master.gain.value = SET.sfx; master.connect(AC.destination);
    musicBus = AC.createGain(); musicBus.gain.value = SET.music; musicBus.connect(AC.destination);
    for (const f of manifest) if (f.endsWith('.ogg') && f.includes('/sounds/')) getBuf(f);
  } catch (e) { console.warn('audio init failed', e); }
}
function getBuf(path) {
  let e = sbuf.get(path);
  if (e) return e;
  e = Promise.resolve().then(() => { const b = packBytes(path); if (!b) throw new Error('not in pack'); return AC.decodeAudioData(b); }).catch(err => { console.warn('audio decode', path, err); return null; });
  sbuf.set(path, e);
  return e;
}
const SND_ALIAS = { frenzyvox: 'feedingfrenzy', doublefrenzyvox: 'doublefrenzy', frenzychime: 'feedingfrenzychime', extralife: 'freelife', playerpoisoned: 'playerpoison', dangersound: 'barracudawarn', eatgulp: 'eatgulp', playerspeedup: 'speedstart', playerspeeddown: 'speedend' };
const snd = n => { n = n.toLowerCase(); return 'resources/sounds/' + (SND_ALIAS[n] || n) + '.ogg'; };
function sfx(name, vol = 1, pitch = 1) {
  if (!AC || !sfxOn) return;
  getBuf(snd(name)).then(buf => {
    if (!buf) return;
    const s = AC.createBufferSource(); s.buffer = buf; s.playbackRate.value = pitch;
    const g = AC.createGain(); g.gain.value = vol; s.connect(g); g.connect(master); s.start();
  });
}
function stopMusic() {
  if (musicSrc) { try { musicSrc.stop(); } catch (e) { } musicSrc = null; }
  if (ambSrc) { try { ambSrc.stop(); } catch (e) { } ambSrc = null; }
  musicName = '';
}
function playMusic(path, vol = 0.6, ambient = true) {
  if (!AC) return;
  path = norm(path).replace(/\.wav$/, '.ogg');
  if (musicName === path && musicSrc) return;
  stopMusic();
  musicName = path;
  if (!musicOn) return;
  getBuf(path).then(buf => {
    if (!buf || musicName !== path) return;
    const s = AC.createBufferSource(); s.buffer = buf; s.loop = true;
    const g = AC.createGain(); g.gain.value = vol; s.connect(g); g.connect(musicBus); s.start();
    musicSrc = s; musicGain = g;
  });
  if (ambient) getBuf(snd('waterloop1')).then(buf => {
    if (!buf || musicName !== path) return;
    const s = AC.createBufferSource(); s.buffer = buf; s.loop = true;
    const g = AC.createGain(); g.gain.value = 0.25; s.connect(g); g.connect(musicBus); s.start();
    ambSrc = s;
  });
}

// ---------- bitmap fonts ----------
function fontOf(key) {
  const f = fontsData[norm(key)];
  return f || null;
}
function textWidth(fk, str) {
  const f = fontOf(fk); if (!f) return 0;
  let w = 0;
  for (const ch of str) { const g = f.glyphs[ch.charCodeAt(0)]; w += g ? g.w : f.height / 3; }
  return w;
}
function drawText(fk, str, x, y, align = 'left', alpha = 1) {
  const f = fontOf(fk); if (!f) return;
  const im = IMG(f.img); if (!im) return;
  const lines = String(str).split('\n');
  const prevA = ctx.globalAlpha; ctx.globalAlpha = prevA * alpha;
  let yy = y;
  for (const line of lines) {
    let w = textWidth(fk, line);
    let xx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    for (const ch of line) {
      const g = f.glyphs[ch.charCodeAt(0)];
      if (!g) { xx += f.height / 3; continue; }
      if (g.b > 0) ctx.drawImage(im, g.x, g.y, g.b, f.height, Math.round(xx + g.a), Math.round(yy), g.b, f.height);
      xx += g.w;
    }
    yy += f.height + f.gap;
  }
  ctx.globalAlpha = prevA;
}
const F_TEXT = 'resources/hud/textfont.xml', F_INFO = 'resources/menus/infotext14.xml', F_SCORE = 'resources/hud/scorefont.xml',
  F_BTN = 'resources/hud/buttonfont.xml', F_FRENZY = 'resources/hud/frenzyfontwhite.xml', F_MENU = 'resources/menus/menufont.xml';
const cleanStr = s => String(s || '').replace(/\\n\s*/g, '\n').replace(/ {2,}/g, ' ').replace(/\n +/g, '\n').trim();

// ---------- game templates ----------
const tplCache = new Map();
function parseFish(path) {
  path = norm(path);
  if (tplCache.has(path)) return tplCache.get(path);
  const doc = X(path); if (!doc) return null;
  const root = doc.documentElement, a = at(root);
  const T = {
    path, tag: root.localName.toLowerCase(), cls: a['class'] || '', name: a.name || '',
    food: num(a.foodvalue, 0), size: num(a.size, 1), scale: num(a.scale, 1),
    mx: rng(a.maxspeedx, 100), my: rng(a.maxspeedy, 40), nx: rng(a.minspeedx, 0), ny: rng(a.minspeedy, 0),
    accel: num(a.accelrate, 300), drag: num(a.dragrate, 40), sight: num(a.sightdist, 0), sightAng: num(a.sightangle, 45),
    sightFreq: num(a.sightcheckfreq, 0.3), spawn: (a.spawntype || 'offStageLR').toLowerCase(), animPath: a.animpath || '',
    coll: a.collision ? rect4(a.collision) : null, hsv: a.hsvoffset ? a.hsvoffset.split(',').map(parseFloat) : null,
    wMove: rng(a.wandermovechangefreq, 3), wState: rng(a.wanderstatechangefreq || a.wanderstagechangefreq, 5),
    cState: rng(a.chasestatechangefreq, 3), rState: rng(a.runstatechangefreq, 3), cMove: rng(a.chasemovechangefreq, 1),
    school: num(a.schoolsize, 0), schoolDist: num(a.schooldist, 60), schoolNb: num(a.schoolneighbordist, 90), schoolRun: num(a.schoolrunmult, 2.5), tail: a.tailspot || null, layer: a.layer || '',
    maxX: num(a.maxspeedx, 0), unit: a,
    reacts: [], hud: '', eatPitch: 1, eatFinish: num(a.eatfinishframe, 0),
  };
  for (const r of kids(root, 'react')) { const ra = at(r); T.reacts.push({ cls: (ra['class'] || '').toLowerCase(), act: (ra.reaction || '').toLowerCase(), freq: num(ra.reactfreq !== undefined ? ra.reactfreq : ra.reactionfreq, 0.5) }); }
  for (const m of kids(root, 'menuImage')) T.hud = at(m).onimage || '';
  for (const s of kids(root, 'sound')) if (at(s)['class'] === 'eaten') T.eatPitch = num(at(s).pitch, 1);
  tplCache.set(path, T);
  return T;
}
function kindOf(T) {
  switch (T.cls.toLowerCase()) {
    case 'mine': return 'mine';
    case 'basicjellyfish': return 'jelly';
    case 'oyster': return 'oyster';
    case 'pufferfish': return 'puffer';
    case 'barracuda': return 'barracuda';
    case 'poisonminnow': return 'poison';
    case 'mermaid': return 'mermaid';
    case 'flybyfish': return 'flyby';
    case 'suicidefish': return 'suicide';
    default: return T.cls.toLowerCase().startsWith('bonusbubble') ? 'bonus' : 'fish';
  }
}

const animCache = new Map();
async function loadAnim(animPath, hsv) {
  const key = norm(animPath) + '|' + (hsv ? hsv.join(',') : '');
  if (animCache.has(key)) return animCache.get(key);
  const dir = norm(animPath).replace(/\/$/, '');
  const A = {};
  for (const sub of ['swim', 'idle', 'eat', 'turn', 'puff']) { const l = seq(dir + '/' + sub); if (l.length) A[sub] = l; }
  if (!A.swim) {
    const l = seq(dir);
    if (l.length) A.swim = l;
    else {
      // animPath is a filename prefix (bonus bubbles)
      const d = dir.substring(0, dir.lastIndexOf('/')), pre = dir.substring(dir.lastIndexOf('/') + 1);
      const fl = dirFiles(d).filter(f => f.startsWith(pre) && f.endsWith('.png')).map(f => d + '/' + f);
      A.swim = fl.length ? fl : [];
    }
  }
  const all = [].concat(...Object.values(A));
  await loadAll(all);
  const out = {};
  for (const k in A) out[k] = A[k].map(p => { const im = IMG(p); return im && hsv ? hsvShift(im, hsv) : im; }).filter(Boolean);
  animCache.set(key, out);
  return out;
}

// ---------- input ----------
const ptr = { x: WW / 2, y: WH / 2, sx: VW / 2, sy: VH / 2, touch: false };
let buttons = [];
const pointers = new Map();
let suckHeld = false;
let lastTapT = 0;
let screen = null;
const uiOff = () => (screen === playScreen ? 0 : (VW - 640) / 2);
function toCanvas(e) {
  const r = canvas.getBoundingClientRect();
  return { x: (e.clientX - r.left) / r.width * VW, y: (e.clientY - r.top) / r.height * VH };
}
const BTN_DASH = () => ({ x: VW - 52, y: 420, r: 34 });
const BTN_SUCK = () => ({ x: VW - 52, y: 345, r: 34 });
const hitC = (p, c) => Math.hypot(p.x - c.x, p.y - c.y) < c.r + 8;
function setWorldPtr(p) { ptr.x = p.x / WS; ptr.y = p.y / WS - (ptr.touch ? SET.offset : 0); }
canvas.addEventListener('pointerdown', e => {
  e.preventDefault(); initAudio();
  try { canvas.setPointerCapture(e.pointerId); } catch (err) { }
  const p = toCanvas(e); ptr.touch = e.pointerType === 'touch';
  ptr.sx = p.x - uiOff(); ptr.sy = p.y;
  if (screen === playScreen && !paused && P) {
    if (hitC(p, BTN_DASH())) { pointers.set(e.pointerId, { role: 'dash' }); playerDash(); return; }
    if (canSuck() && hitC(p, BTN_SUCK())) { pointers.set(e.pointerId, { role: 'suck' }); suckHeld = true; return; }
    if (e.pointerType === 'mouse' && e.button === 2) { pointers.set(e.pointerId, { role: 'suck' }); suckHeld = true; return; }
    pointers.set(e.pointerId, { role: 'move' }); setWorldPtr(p);
    const now = performance.now();
    if (now - lastTapT < 260 || e.pointerType === 'mouse') playerDash();
    lastTapT = now;
    return;
  }
  const q = { x: p.x - uiOff(), y: p.y };
  for (const b of buttons) if (q.x >= b.x && q.x <= b.x + b.w && q.y >= b.y && q.y <= b.y + b.h) { sfx('mouseDown', .6); b.cb(); return; }
  if (screen && screen.onTap) screen.onTap(q);
});
canvas.addEventListener('pointermove', e => {
  e.preventDefault(); const p = toCanvas(e); ptr.sx = p.x - uiOff(); ptr.sy = p.y;
  if (screen !== playScreen) return;
  const info = pointers.get(e.pointerId);
  if (e.pointerType === 'mouse' ? !(info && info.role === 'suck') || true : (info && info.role === 'move')) { ptr.touch = e.pointerType === 'touch'; setWorldPtr(p); }
});
const upH = e => { const i = pointers.get(e.pointerId); if (i && i.role === 'suck') suckHeld = false; pointers.delete(e.pointerId); };
canvas.addEventListener('pointerup', upH); canvas.addEventListener('pointercancel', upH);
canvas.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('keydown', e => { if (e.code === 'Space') { playerDash(); e.preventDefault(); } if (e.code === 'KeyS' || e.code === 'ShiftLeft') suckHeld = true; if (e.code === 'Escape') window.onBack(); });
window.addEventListener('keyup', e => { if (e.code === 'KeyS' || e.code === 'ShiftLeft') suckHeld = false; });

// ---------- state ----------
const G = { stageIdx: 0, score: 0, lives: 3, best: 0, nextLifeAt: 2500, mode: 'normal', clock: 0 };
let manifestStages = [];
let S = null, P = null;
let fishes = [], parts = [], floats = [];
let gtime = 0, paused = false, fishId = 0, schoolId = 0;

function loadBest() { try { G.best = +localStorage.getItem('ff_best') || 0; } catch (e) { } }
function saveBest() { try { if (G.score > G.best) { G.best = G.score; localStorage.setItem('ff_best', String(G.best)); } } catch (e) { } }
function parseManifest() {
  const doc = X('config/stages/stagemanifest.xml');
  manifestStages = [];
  for (const el of kids(doc.documentElement, 'stage')) manifestStages.push({ name: at(el).name, path: at(el).path.toLowerCase() });
}

async function loadStage(path) {
  const doc = X('config/stages/' + path + '/stage.xml');
  const root = doc.documentElement, a = at(root);
  const tm = /(\d+):(\d+)/.exec(a.time || '1:00');
  const St = {
    path, name: a.friendlyname || a.name, type: (a.type || '').toLowerCase(), time: tm ? +tm[1] * 60 + +tm[2] : 60,
    nextLevelAt: num(a.nextlevelat, 0), groups: [], sizes: [], layers: { bg: [], mg: [], fg: [] }, music: '', score: 0,
  };
  const env = kids(root, 'environment')[0];
  const need = [];
  if (env) {
    const ea = at(env);
    for (const [k, f] of [['bg', ea.bglayout], ['mg', ea.mglayout], ['fg', ea.fglayout]]) {
      if (!f) continue;
      const ld = X(f); if (!ld) continue;
      for (const im of ld.getElementsByTagName('image')) {
        const ia = at(im);
        if (!ia.file) continue;
        St.layers[k].push({ file: ia.file, x: num(ia.x, 0), y: num(ia.y, 0), sx: num(ia.scalex, 1), sy: num(ia.scaley, 1) });
        need.push(ia.file);
      }
    }
  }
  const pf = kids(root, 'playerFish')[0];
  St.playerCfg = at(pf).config;
  for (const s of kids(pf, 'size')) { const sa = at(s); St.sizes.push({ size: num(sa.size), score: num(sa.targetscore), scale: num(sa.scale, 1) }); }
  const last = St.sizes[St.sizes.length - 1];
  St.target = St.type === 'timedbonus' ? 1e9 : (St.nextLevelAt || (last && last.score < 900000 ? last.score : 1000));
  const pT = parseFish(St.playerCfg);
  St.pT = pT;
  St.pAnim = await loadAnim(pT.animPath, pT.hsv);
  for (const eg of kids(root, 'enemyFish')) {
    const ga = at(eg);
    const T = parseFish(ga.template); if (!T) continue;
    const g = {
      name: ga.name || '', T, kind: kindOf(T), pool: num(ga.poolsize, 5), mode: (ga.mode || '').toLowerCase(),
      show: (ga.displaymenuimage || 'true').toLowerCase() !== 'false', infos: [], statics: [], timer: rand() * 1.5, spawned: 0,
    };
    for (const si of kids(eg, 'spawnInfo')) { const sa = at(si); g.infos.push({ ps: num(sa.playersize), max: num(sa.maxcount), freq: rng(sa.respawnfreq, 2) }); }
    g.infos.sort((x, y) => x.ps - y.ps);
    for (const ss of kids(eg, 'staticSpawn')) { const sa = at(ss); const pp = String(sa.pos).split(',').map(parseFloat); g.statics.push({ x: pp[0], y: pp[1], re: sa.dorespawn !== 'false', t: 0 }); }
    g.anim = await loadAnim(T.animPath, T.hsv);
    if (g.kind === 'oyster') { await loadAll(seq('resources/oyster', 'open')); await loadAll(['resources/oyster/pearl.jpg', 'resources/oyster/blackpearl.jpg']); g.anim.swim = seq('resources/oyster', 'open').map(IMG).filter(Boolean); }
    if (g.kind === 'mine') { await loadAll(['resources/mine/mine0.jpg']); g.anim.swim = [IMG('resources/mine/mine0.jpg')]; }
    if (T.hud && g.kind !== 'jelly' && g.kind !== 'mine' && g.kind !== 'oyster') need.push(T.hud);
    St.groups.push(g);
  }
  const mu = kids(root, 'music')[0];
  St.music = mu ? at(mu).gamemusic : 'resources/music/track1.wav';
  need.push('resources/hud/hudbg.jpg', 'resources/hud/hudbubble.png', 'resources/hud/timerbg.png', 'resources/hud/counterbg.png',
    'resources/hud/hudlifecounterplug.jpg', 'resources/hud/dangersign.png', 'resources/fx/bubbleparticle0.png',
    'resources/fx/starburst.png', 'resources/fx/stun/stunbubbleburst.png', 'resources/oyster/blackpearl.jpg');
  for (let i = 1; i <= 3; i++) for (const s of ['mini', 'small', 'large']) need.push(`resources/fx/eatfx/chompsplat${s}${i}.png`);
  for (let i = 1; i <= 5; i++) need.push(`resources/mine/explode.${i}.jpg`);
  for (let i = 1; i <= 10; i++) need.push(`resources/fx/stun/stars.${i}.png`);
  need.push('resources/mine/explodepuff0.jpg', 'resources/mine/smokepuff0.jpg');
  await loadAll(need);
  return St;
}

// ---------- fish factory ----------
function mkFish(g, x, y, dirx, opts = {}) {
  const T = g.T;
  const f = {
    g, T, kind: g.kind, x, y, vx: 0, vy: 0, facing: dirx || -1, size: T.size, scale: T.scale, anim: g.anim,
    t: rand() * 10, state: 'wander', stT: rv(T.wState), moveT: 0, dirx: dirx || -1, mx: Math.abs(rv(T.mx)), my: Math.abs(rv(T.my)),
    nx: Math.abs(rv(T.nx)), sightT: rand() * T.sightFreq, entered: false, turning: null, dead: false, target: null,
    eatT: 0, life: 0, id: ++fishId, dvx: 0, dvy: 0, stunT: 0, sucked: 0, tailCd: 0, school: null,
  };
  f.vx = f.dirx * Math.min(Math.max(f.mx, 30), 80); f.vy = (rand() - .5) * 20;
  if (g.kind === 'jelly') { f.dirx = 1; f.vx = 0; f.vy = -Math.abs(rv(T.my)); f.sway = rand() * 6; f.size = 998; }
  if (g.kind === 'mine') { f.vy = Math.abs(rv(T.my)); f.vx = rv([-10, 10]); f.size = 999; }
  if (g.kind === 'bonus') { f.vy = -Math.abs(rv(T.my)); f.sway = rand() * 6; f.size = 0.01; }
  if (g.kind === 'oyster') { f.ost = 'closed'; f.oT = rv([1, 3]); f.of = 0; f.settled = false; f.size = 500; f.vy = rv([60, 80]); f.hasPearl = true; f.black = rand() < .12; f.pearlT = 0; }
  if (g.kind === 'barracuda') { f.bst = 'warn'; f.bT = 1.6; f.vx = 0; f.vy = 0; }
  if (g.kind === 'puffer') { f.puffT = 0; f.puffed = false; }
  Object.assign(f, opts);
  return f;
}
function spawnPos(f) {
  const T = f.T, im = (f.anim.swim && f.anim.swim[0]) || null;
  const w = (im ? im.width : 80) * f.scale, h = (im ? im.height : 60) * f.scale;
  const sp = T.spawn;
  if (sp.includes('top')) { f.x = 40 + rand() * (WW - 80); f.y = -h / 2 - 10; f.dirx = rand() < .5 ? -1 : 1; }
  else if (sp.includes('bottom')) { f.x = 40 + rand() * (WW - 80); f.y = WH + h / 2 + 10; }
  else { const left = rand() < .5; f.x = left ? -w / 2 - 10 : WW + w / 2 + 10; f.y = 70 + rand() * (WH - 150); f.dirx = left ? 1 : -1; }
  f.facing = f.dirx;
  f.vx = f.dirx * Math.max(f.nx, 40);
}
function spawnGroup(g, atStatic) {
  const T = g.T;
  if (g.statics.length) {
    const s = atStatic || g.statics[0];
    const f = mkFish(g, s.x, s.y, -1); f.entered = true; f.settled = true; f.vy = 0; f.static = s; s.t = 0; fishes.push(f); g.spawned++; return f;
  }
  const n = T.school > 1 ? T.school : 1;
  const lead = mkFish(g, 0, 0, -1); spawnPos(lead); fishes.push(lead); g.spawned++;
  if (n > 1) {
    const sc = { id: ++schoolId, total: n, eaten: 0, broken: false };
    lead.school = sc;
    for (let i = 1; i < n; i++) {
      const m = mkFish(g, 0, 0, lead.dirx);
      m.x = lead.x - lead.dirx * (1 + (i % 3)) * (T.schoolDist + 14) + rand() * 10; m.y = lead.y + (i - n / 2) * (T.schoolDist + 10) + rand() * 10;
      m.dirx = lead.dirx; m.facing = lead.dirx; m.school = sc; m.mx = lead.mx; m.my = lead.my; m.nx = lead.nx; m.vx = lead.vx;
      fishes.push(m); g.spawned++;
    }
  }
  return lead;
}
function curInfo(g) {
  let r = g.infos[0];
  for (const i of g.infos) if (i.ps <= P.size) r = i;
  return r;
}

// ---------- geometry ----------
function frameOf(f) {
  const A = f.anim; let arr;
  const swimmer = f.kind === 'player' || f.kind === 'fish' || f.kind === 'flyby' || f.kind === 'suicide' || f.kind === 'poison' || f.kind === 'puffer' || f.kind === 'barracuda' || f.kind === 'mermaid';
  if (swimmer) {
    if (f.turning && A.turn && A.turn.length) { const n = A.turn.length; const k = Math.min(n - 1, (f.turning.t * 30) | 0); return A.turn[f.turning.to > 0 ? k : n - 1 - k]; }
    if (f.kind === 'puffer' && f.puffed && A.puff && A.puff.length) return A.puff[((f.t * 18) | 0) % A.puff.length];
    if (f.eatT > 0 && A.eat && A.eat.length) { const n = A.eat.length; const k = Math.min(n - 1, (((0.35 - f.eatT) / 0.35) * n) | 0); return A.eat[clamp(k, 0, n - 1)]; }
    arr = (f.kind === 'player' && Math.hypot(f.vx, f.vy) < 25 && A.idle && A.idle.length) ? A.idle : A.swim;
    return arr && arr.length ? arr[((f.t * 20) | 0) % arr.length] : null;
  }
  if (f.kind === 'oyster') return A.swim && A.swim.length ? A.swim[clamp(f.of | 0, 0, A.swim.length - 1)] : null;
  arr = A.swim; return arr && arr.length ? arr[((f.t * 15) | 0) % arr.length] : null;
}
function collRect(f, im) {
  im = im || frameOf(f); if (!im) return [f.x - 10, f.y - 10, f.x + 10, f.y + 10];
  const w = im.width, h = im.height, s = f.scale, T = f.T;
  let c = T.coll;
  if (!c) c = [w * .08, h * .15, w * .92, h * .85];
  if (c.some(v => v < 0)) return [f.x + c[0] * s, f.y + c[1] * s, f.x + c[2] * s, f.y + c[3] * s];
  const l = f.x - w * s / 2, t = f.y - h * s / 2;
  if (f.facing < 0) return [l + c[0] * s, t + c[1] * s, l + c[2] * s, t + c[3] * s];
  return [l + (w - c[2]) * s, t + c[1] * s, l + (w - c[0]) * s, t + c[3] * s];
}
function mouthRect(f) {
  const c = collRect(f), w = c[2] - c[0], h = c[3] - c[1], fw = Math.max(18, w * .42);
  return f.facing < 0 ? [c[0], c[1] + h * .1, c[0] + fw, c[3] - h * .1] : [c[2] - fw, c[1] + h * .1, c[2], c[3] - h * .1];
}
function tailRect(f) {
  const c = collRect(f), tw = Math.max(16, (c[2] - c[0]) * .3);
  return f.facing < 0 ? [c[2] - tw, c[1], c[2], c[3]] : [c[0], c[1], c[0] + tw, c[3]];
}

// ---------- player ----------
const canSuck = () => !!(P && P.T.cls === 'JohnDoryPlayer');
const DASH_CD = 1.6;
function newPlayer() {
  const T = S.pT;
  P = {
    kind: 'player', T, x: WW / 2, y: WH / 2, vx: 0, vy: 0, facing: -1, anim: S.pAnim, t: 0, scale: S.sizes[0].scale, size: S.sizes[0].size,
    lvl: 0, dead: false, deadT: 0, invuln: 2, stun: 0, speed: 0, shield: 0, poison: 0, dash: 0, dashCd: 0, eatT: 0, chain: 0, lastEat: -9,
    frenzy: 0, fury: 0, x2: 0, suck: 1, suckLock: false, sucking: false, suckSndT: 0, turning: null, cls: 'PlayerFish',
  };
  ptr.x = P.x; ptr.y = P.y; suckHeld = false;
}
function growth() {
  const sz = S.sizes, sc = S.score;
  let i = 0; while (i + 1 < sz.length && sc >= sz[i + 1].score) i++;
  if (i > P.lvl) { P.lvl = i; sfx('playerGrow'); addFloat(P.x, P.y - 60, 'GROW!', F_FRENZY, 1.4); P.pop = .4; }
  P.size = sz[i].size;
  if (i + 1 < sz.length) { const a = sz[i], b = sz[i + 1]; P.scale = lerp(a.scale, b.scale, clamp((sc - a.score) / Math.max(1, b.score - a.score), 0, 1)); }
  else P.scale = sz[i].scale;
}
function playerDash() {
  if (screen !== playScreen || !P || P.dead || P.stun > 0 || P.dashCd > 0 || paused) return;
  P.dash = .45; P.dashCd = DASH_CD; sfx('playerDash');
  for (let i = 0; i < 6; i++) addPart('resources/fx/bubbleparticle0.png', P.x, P.y, rv([-60, 60]), rv([-60, 60]), .8, .5);
}
function killPlayer(by) {
  if (P.dead || P.invuln > 0 || P.shield > 0 || P.fury > 0 || S.over || S.clear) return;
  P.dead = true; P.deadT = 0; P.chain = 0; P.frenzy = 0; P.sucking = false; S.deaths++;
  if (!G.infinite) G.lives--;
  sfx('playerDie');
  for (let i = 0; i < 14; i++) addPart('resources/fx/bubbleparticle0.png', P.x, P.y, rv([-120, 120]), rv([-120, 60]), 1.2, rv([.4, .9]));
  if (G.lives < 0) gameOver('GAME OVER');
}
function gameOver(txt) {
  if (S.over) return;
  S.over = true; S.overT = 0; S.overTxt = txt; sfx('gameOver'); stopMusic(); saveBest();
}
function stunPlayer() {
  if (P.dead || P.stun > 0 || P.invuln > 0 || P.shield > 0 || P.fury > 0) return;
  P.stun = 2.2; sfx('playerStunned'); sfx('stunBubble', .7);
}

// ---------- effects ----------
function addPart(img, x, y, vx, vy, life, scale = 1, extra) { parts.push(Object.assign({ img, x, y, vx, vy, life, max: life, scale }, extra)); }
function addFloat(x, y, text, font, life = 1) { floats.push({ x, y, text, font, life, max: life }); }
function banner(text) { addFloat(clamp(P.x, 120, WW - 120), clamp(P.y - 70, 90, WH - 90), text, F_FRENZY, 1.6); }
function addScore(n, x, y, quiet) {
  const mult = (P.frenzy > 0 ? 2 : 1) * (P.x2 > 0 ? 2 : 1);
  const v = Math.round(n * mult);
  S.score = Math.max(0, S.score + v); G.score = Math.max(0, G.score + v);
  if (G.score >= G.nextLifeAt) { G.lives++; G.nextLifeAt += 3000; sfx('extraLife'); banner('EXTRA LIFE!'); }
  if (v !== 0 && !quiet) addFloat(x, y, (v > 0 ? '+' : '') + v, F_TEXT, 0.9);
  growth();
  if (S.type !== 'timedbonus' && S.score >= S.target && !S.clear && !S.over && !S.timeUp) stageClear();
}
function eatFish(f, byFury) {
  f.dead = true; P.eatT = .35;
  const T = f.T;
  sfx('bite' + (1 + ((rand() * 4) | 0)), .8, 1);
  sfx('eatGulp', .5, T.eatPitch);
  const sz = f.size > 3 ? 'large' : f.size > 1.2 ? 'small' : 'mini';
  addPart(`resources/fx/eatfx/chompsplat${sz}${1 + ((rand() * 3) | 0)}.png`, f.x, f.y, 0, 0, .5, 1);
  for (let i = 0; i < 4; i++) addPart('resources/fx/bubbleparticle0.png', f.x, f.y, rv([-80, 80]), rv([-80, 20]), .9, rv([.3, .7]));
  if (f.kind === 'poison') { P.poison = 4; sfx('playerPoisoned'); banner('POISONED!'); addScore(T.food, f.x, f.y); return; }
  if (T.cls.toLowerCase().includes('golden') || /golden/i.test(f.g.name)) banner('GOLDEN MINNOW');
  addScore(T.food, f.x, f.y);
  if (f.school) { f.school.eaten++; if (f.school.eaten === f.school.total && !f.school.broken) { sfx('schoolBonus'); banner('SCHOOL BONUS!'); addScore(500, f.x, f.y - 20, true); } }
  if (gtime - P.lastEat < 1.6) P.chain++; else P.chain = 1;
  P.lastEat = gtime;
  if (P.chain >= 5 && P.frenzy <= 0) { P.frenzy = 4; sfx('frenzyVox', .9); sfx('frenzyChime', .6); }
  else if (P.frenzy > 0) P.frenzy = Math.max(P.frenzy, 2.5);
  if (/sharkboss/i.test(f.g.name) && f.size < 100 && S.path === 'sharkking') stageClear();
}
function tailBite(f) {
  f.tailCd = 3; P.eatT = .35; sfx('bite1', .8); banner('TAIL BITE!'); addScore(f.T.food >= 500 ? 500 : 100, f.x, f.y);
  f.state = 'run'; f.target = P; f.stT = 3; f.moveT = 0; f.stunT = .5;
  addPart('resources/fx/eatfx/chompsplatsmall1.png', f.x, f.y, 0, 0, .5, 1);
}
function explodeMine(m) {
  if (m.dead) return;
  m.dead = true; sfx('mineExplode');
  parts.push({ seq: ['resources/mine/explode.1.jpg', 'resources/mine/explode.2.jpg', 'resources/mine/explode.3.jpg', 'resources/mine/explode.4.jpg', 'resources/mine/explode.5.jpg'], x: m.x, y: m.y, vx: 0, vy: 0, life: .5, max: .5, scale: 1.6 });
  for (let i = 0; i < 8; i++) addPart('resources/mine/smokepuff0.jpg', m.x, m.y, rv([-90, 90]), rv([-90, 90]), 1, rv([.6, 1.2]));
  const R = 115;
  if (!P.dead && Math.hypot(P.x - m.x, P.y - m.y) < R) killPlayer(m);
  for (const o of fishes) if (!o.dead && o !== m && (o.kind === 'fish' || o.kind === 'flyby' || o.kind === 'suicide' || o.kind === 'poison' || o.kind === 'puffer') && Math.hypot(o.x - m.x, o.y - m.y) < R) { o.dead = true; if (o.school) o.school.broken = true; }
  for (const o of fishes) if (!o.dead && o.kind === 'mine' && o !== m && Math.hypot(o.x - m.x, o.y - m.y) < R * .7) o.chain = .25;
}

// ---------- fish AI ----------
const classOf = f => f.kind === 'puffer' && f.T.cls === 'PufferFish' ? 'pufferfish' : f.T.cls.toLowerCase();
function spotted(f, o, dist) {
  const dx = o.x - f.x, dy = o.y - f.y, d = Math.hypot(dx, dy);
  if (d > dist) return -1;
  if (d < dist * .3) return d;
  const ang = Math.atan2(Math.abs(dy), dx * f.facing * -1 * -1) * 180 / Math.PI;
  return ang <= f.T.sightAng * 1.0 ? d : -1;
}
function evalReacts(f) {
  const T = f.T;
  if (!T.reacts.length || !T.sight || f.kind === 'flyby') return;
  let best = null, bd = 1e9, bact = '';
  for (const r of T.reacts) {
    if (rand() > r.freq) continue;
    let cands;
    if (r.cls === 'playerfish') cands = P && !P.dead && P.invuln <= 0.01 ? [P] : (P && !P.dead && r.act !== 'chase' ? [P] : []);
    else cands = fishes.filter(o => !o.dead && o !== f && classOf(o) === r.cls);
    for (const o of cands) {
      const d = spotted(f, o, T.sight);
      if (d < 0 || d >= bd) continue;
      if (r.act === 'chase' && !(o.size < f.size)) continue;
      if ((r.act === 'run' || r.act === 'avoid') && o.kind !== 'mine' && o.kind !== 'jelly' && !(o.size > f.size)) continue;
      if (o === P && P.fury > 0 && r.act === 'chase') continue;
      best = o; bd = d; bact = r.act;
    }
  }
  if (best) {
    f.state = bact; f.target = best; f.moveT = 0;
    f.stT = rv(bact === 'chase' ? T.cState : T.rState);
    if (f.school) for (const o of fishes) if (o.school === f.school && o !== f && !o.dead && Math.hypot(o.x - f.x, o.y - f.y) < T.schoolNb * 1.5 && (bact === 'run' || bact === 'avoid')) { o.state = 'run'; o.target = best; o.stT = f.stT; o.moveT = 0; }
  }
}
function approach(f, dvx, dvy, dt, accelMul = 1) {
  const a = f.T.accel * accelMul * dt;
  f.vx += clamp(dvx - f.vx, -a, a); f.vy += clamp(dvy - f.vy, -a, a);
}
function updateTurn(f, dt) {
  if (f.turning) { f.turning.t += dt; const n = (f.anim.turn || []).length || 1; if (f.turning.t * 30 >= n) { f.facing = f.turning.to; f.turning = null; } return; }
  if (Math.abs(f.vx) > 12 && sgn(f.vx) !== f.facing) {
    if (f.anim.turn && f.anim.turn.length) f.turning = { to: sgn(f.vx), t: 0 }; else f.facing = sgn(f.vx);
  }
}
function desired(f) {
  const T = f.T, spd = Math.max(f.mx, 20);
  if (f.state === 'wander') {
    f.wvx = f.dirx * lerp(Math.min(f.nx, spd), spd, rand() * .85 + .15);
    f.wvy = (rand() - .5) * 2 * f.my;
    return [f.wvx, f.wvy];
  }
  if (!f.target || f.target.dead) return [f.vx, f.vy];
  const dx = f.target.x - f.x, dy = f.target.y - f.y, d = Math.hypot(dx, dy) || 1;
  const my = Math.max(f.my, 20);
  if (f.state === 'chase') return [dx / d * spd, clamp(dy / d * spd, -my * 1.6, my * 1.6)];
  const run = f.state === 'run' ? (f.school ? T.schoolRun : 1.15) : .8;
  let vx = -dx / d * spd * run, vy = -dy / d * spd * run * .8;
  vy = clamp(vy, -my * 2.2, my * 2.2);
  if (Math.abs(vx) < 10) vx = f.facing * spd * .4;
  return [vx, vy];
}
function updateFish(f, dt) {
  const T = f.T;
  f.t += dt; f.life += dt; if (f.eatT > 0) f.eatT -= dt; if (f.tailCd > 0) f.tailCd -= dt;
  const im = frameOf(f); const w = im ? im.width * f.scale : 60, h = im ? im.height * f.scale : 40;
  const inside = f.x > 20 && f.x < WW - 20 && f.y > 20 && f.y < WH - 20;
  if (inside) f.entered = true;
  if (f.chain > 0) { f.chain -= dt; if (f.chain <= 0) explodeMine(f); return; }
  if (f.stunT > 0) { f.stunT -= dt; f.vx *= Math.exp(-3 * dt); f.vy *= Math.exp(-3 * dt); f.x += f.vx * dt; f.y += f.vy * dt; return; }
  if (f.sucked > 0) { f.sucked -= dt; f.x += f.vx * dt; f.y += f.vy * dt; f.vx *= Math.exp(-1.2 * dt); f.vy *= Math.exp(-1.2 * dt); updateTurn(f, dt); return; }
  switch (f.kind) {
    case 'mine': { f.vx += (rand() - .5) * 20 * dt; f.vx *= Math.exp(-.3 * dt); f.x += f.vx * dt; f.y += f.vy * dt; if (f.y > WH + 80) f.dead = true; return; }
    case 'jelly': { f.sway += dt * 1.4; f.x += Math.sin(f.sway) * 26 * dt; f.y += f.vy * dt * .9; if (f.y < -h - 80) f.dead = true; return; }
    case 'bonus': { f.sway += dt * 2; f.x += Math.sin(f.sway) * 30 * dt; f.y += f.vy * dt; if (f.y < -80 || f.y > WH + 120) f.dead = true; return; }
    case 'oyster': {
      if (!f.settled) { f.y += f.vy * dt; if (f.y > WH - 60) { f.y = WH - 55; f.settled = true; } }
      f.oT -= dt;
      if (f.pearlT > 0) { f.pearlT -= dt; if (f.pearlT <= 0) { f.hasPearl = true; f.black = rand() < .12; } }
      if (f.ost === 'closed') { f.of = 0; if (f.oT <= 0) { f.ost = 'opening'; f.oT = 0; } }
      else if (f.ost === 'opening') { f.oT += dt; f.of = Math.min(4, f.oT * (T.unit.openspeed ? num(T.unit.openspeed) : 10)); if (f.of >= 4) { f.ost = 'open'; f.oT = rv([2.5, 4.5]); } }
      else if (f.ost === 'open') { f.of = 4; if (f.oT <= 0) { f.ost = 'closing'; f.oT = 0; } }
      else {
        f.oT += dt; f.of = Math.max(0, 4 - f.oT * 11);
        if (f.of <= 0) {
          f.ost = 'closed'; f.oT = rv([1.5, 3.5]); sfx('oysterBite', .6);
          if (!P.dead && ov(collRect(P), collRect(f))) { f.eatT = .3; killPlayer(f); }
        }
      }
      f.open = f.ost === 'open' || (f.ost === 'opening' && f.of > 2.5);
      if (f.settled && !f.static && f.life > 25) f.dead = true;
      return;
    }
    case 'barracuda': {
      if (f.bst === 'warn') {
        f.bT -= dt; f.warnY = clamp(P && !P.dead ? P.y : WH / 2, 60, WH - 60);
        if (!f.warned) { f.warned = true; sfx('barracudaWarn'); }
        if (f.bT <= 0) { f.bst = 'dash'; f.y = f.warnY; f.x = f.dirx > 0 ? -w : WW + w; f.vx = f.dirx * f.mx; f.vy = 0; f.facing = f.dirx; }
        return;
      }
      f.y += (clamp(P && !P.dead ? P.y : f.y, 40, WH - 40) - f.y) * Math.min(1, dt * 1.1);
      f.x += f.vx * dt; f.facing = sgn(f.vx);
      if ((f.dirx > 0 && f.x > WW + w + 40) || (f.dirx < 0 && f.x < -w - 40)) f.dead = true;
      return;
    }
  }
  // ----- generic swimmers -----
  f.stT -= dt; f.moveT -= dt; f.sightT -= dt;
  if (f.state !== 'wander' && (f.stT <= 0 || !f.target || f.target.dead)) { f.state = 'wander'; f.target = null; f.moveT = 0; f.stT = rv(T.wState); if (rand() < .3 && f.kind !== 'flyby') f.dirx *= -1; }
  else if (f.state === 'wander' && f.stT <= 0) { f.stT = rv(T.wState); if (rand() < .35 && f.kind !== 'flyby') f.dirx *= -1; f.moveT = 0; }
  if (f.sightT <= 0) { f.sightT = Math.max(.08, T.sightFreq); if (f.state === 'wander' || f.state === 'avoid') evalReacts(f); }
  if (f.kind === 'puffer') puffUpdate(f, dt);
  if (f.moveT <= 0) {
    f.moveT = rv(f.state === 'chase' ? T.cMove : f.state === 'wander' ? T.wMove : [.25, .5]);
    const d = desired(f); f.dvx = d[0]; f.dvy = d[1];
  }
  let dvx = f.dvx, dvy = f.dvy, am = f.state === 'wander' ? 1 : 1.5;
  if (f.kind === 'flyby') { dvx = f.dirx * Math.max(f.mx, 80); dvy *= .3; }
  if (f.kind === 'suicide' && P && !P.dead) { const dx = P.x - f.x, dy = P.y - f.y, d = Math.hypot(dx, dy) || 1; if (d < T.sight * 2.5) { dvx = dx / d * 260; dvy = dy / d * 200; am = 2; } }
  if (f.entered && f.kind !== 'flyby') {
    if (f.x < 25 && dvx < 0) { dvx = Math.abs(dvx) + 10; f.dirx = 1; }
    if (f.x > WW - 25 && dvx > 0) { dvx = -Math.abs(dvx) - 10; f.dirx = -1; }
    if (f.y < 50 && dvy < 0) dvy = Math.abs(dvy) + 10;
    if (f.y > WH - 40 && dvy > 0) dvy = -Math.abs(dvy) - 10;
  }
  // schooling (boids)
  if (f.school) {
    let n = 0, ax = 0, ay = 0, cx = 0, cy = 0, sx = 0, sy = 0;
    for (const o of fishes) {
      if (o === f || o.dead || o.school !== f.school) continue;
      const dx = o.x - f.x, dy = o.y - f.y, d = Math.hypot(dx, dy);
      if (d > T.schoolNb) continue;
      n++; ax += o.vx; ay += o.vy; cx += dx; cy += dy;
      if (d < T.schoolDist * 1.4 && d > 0) { sx -= dx / d * (T.schoolDist * 1.4 - d); sy -= dy / d * (T.schoolDist * 1.4 - d); }
    }
    if (n) {
      const wOwn = f.state === 'wander' ? .35 : .6;
      dvx = dvx * wOwn + (ax / n) * (1 - wOwn) * .8 + (cx / n) * .8 + sx * 3;
      dvy = dvy * wOwn + (ay / n) * (1 - wOwn) * .8 + (cy / n) * .8 + sy * 3;
    }
  }
  approach(f, dvx, dvy, dt, am);
  const cap = Math.max(f.mx * (f.state === 'run' && f.school ? T.schoolRun : 1.2), 40);
  const sp = Math.hypot(f.vx, f.vy); if (sp > cap * 1.5) { f.vx *= cap * 1.5 / sp; f.vy *= cap * 1.5 / sp; }
  f.x += f.vx * dt; f.y += f.vy * dt;
  updateTurn(f, dt);
  // predators eat prey they hunt
  if (T.reacts.some(r => r.act === 'chase')) {
    const fm = mouthRect(f);
    for (const o of fishes) {
      if (o.dead || o === f || o.size >= f.size || o.kind === 'mine' || o.kind === 'jelly' || o.kind === 'bonus' || o.kind === 'oyster') continue;
      if (!T.reacts.some(r => r.act === 'chase' && r.cls === classOf(o))) continue;
      if (ov(fm, collRect(o))) { o.dead = true; if (o.school) o.school.broken = true; f.eatT = .35; addPart('resources/fx/bubbleparticle0.png', o.x, o.y, 0, -30, .8, .6); if (f.target === o) { f.state = 'wander'; f.target = null; } }
    }
  }
  if (f.entered && (f.x < -w - 150 || f.x > WW + w + 150 || f.y > WH + h + 150 || f.y < -h - 150)) { f.dead = true; if (f.school) f.school.broken = true; }
  if (!f.entered && f.life > 14) f.dead = true;
}
function puffUpdate(f, dt) {
  const T = f.T;
  if (f.puffed) { f.puffT -= dt; f.size = 999; f.vx *= .985; if (f.puffT <= 0) { f.puffed = false; f.size = T.size; } return; }
  if ((f.state === 'special') || (f.state === 'run') || (P && !P.dead && Math.hypot(P.x - f.x, P.y - f.y) < 130 && P.size > T.size && rand() < dt * 1.2)) {
    f.puffed = true; f.puffT = 2.8; f.state = 'wander'; f.size = 999; sfx('pufferBounce', .6);
  }
}
// special: puffer reacts "special" to predators -> puff
const _evalReacts = evalReacts;
evalReacts = function (f) {
  if (f.kind === 'puffer') {
    for (const r of f.T.reacts) {
      if (r.act !== 'special' || rand() > r.freq) continue;
      for (const o of fishes) if (!o.dead && classOf(o) === r.cls && spotted(f, o, f.T.sight) >= 0) { f.state = 'special'; return; }
    }
  }
  _evalReacts(f);
};

// ---------- suck ability ----------
function doSuck(dt) {
  const mr = mouthRect(P), mx = (mr[0] + mr[2]) / 2, my = (mr[1] + mr[3]) / 2;
  const R = 240 + 140 * P.scale;
  for (const f of fishes) {
    if (f.dead) continue;
    const ok = (f.kind === 'fish' || f.kind === 'flyby' || f.kind === 'suicide' || f.kind === 'poison' || (f.kind === 'puffer' && !f.puffed)) ? (f.size < P.size || P.fury > 0) : (f.kind === 'mine' || f.kind === 'bonus');
    if (!ok) continue;
    const dx = mx - f.x, dy = my - f.y, d = Math.hypot(dx, dy);
    if (d > R || d < 1) continue;
    if ((f.x - mx) * P.facing < 0 && d > 70) continue;   // only fish in front of the mouth
    if (Math.abs(dy) > d * 1.15 && d > 70) continue;
    const pull = (1 - d / R) * 1300 + 260;
    f.vx += dx / d * pull * dt; f.vy += dy / d * pull * dt;
    const sp = Math.hypot(f.vx, f.vy); if (sp > 420) { f.vx *= 420 / sp; f.vy *= 420 / sp; }
    f.sucked = .3; f.state = 'wander'; f.target = null;
  }
  if (rand() < .7) { const a = rv([-.6, .6]), r = rv([R * .5, R]); addPart('resources/fx/bubbleparticle0.png', mx + (P.facing < 0 ? -r : r) * Math.cos(a), my + r * Math.sin(a), 0, 0, .35, .5, { toX: mx, toY: my }); }
}

// ---------- stage control ----------
function startStagePlay() {
  fishes = []; parts = []; floats = []; gtime = 0;
  S.score = 0; S.over = false; S.clear = false; S.cleared = false; S.clearT = 0; S.ambT = 0; S.timeUp = false; S.deaths = S.deaths || 0;
  S.stageStartTotal = G.score; S.warnSec = -1;
  S.timeLeft = G.mode === 'time' ? G.clock : S.time;
  newPlayer();
  for (const g of S.groups) { g.spawned = 0; g.timer = rv([.2, 1]); for (const s of g.statics) s.t = 0; }
  for (const g of S.groups) {
    if (g.statics.length) { for (const s of g.statics) spawnGroup(g, s); continue; }
    const inf = curInfo(g); if (!inf) continue;
    const n = Math.min(inf.max, 6);
    for (let i = 0; i < n; i++) {
      const lead = spawnGroup(g);
      const grp = fishes.filter(f => f.school && lead.school && f.school === lead.school);
      const set = grp.length ? grp : [lead];
      if (g.kind === 'fish' || g.kind === 'flyby' || g.kind === 'poison' || g.kind === 'suicide' || g.kind === 'puffer') {
        const bx = 40 + rand() * (WW - 80), by = 80 + rand() * (WH - 160);
        for (const f of set) { const ox = f.x - lead.x, oy = f.y - lead.y; f.x = clamp(bx + ox, 20, WW - 20); f.y = clamp(by + oy, 60, WH - 30); f.entered = true; }
      }
    }
  }
  playMusic(S.music || 'resources/music/track1.wav', .5);
  sfx('playerSpawn');
}
function updateSpawns(dt) {
  if (S.clear || S.over || S.timeUp) return;
  for (const g of S.groups) {
    if (g.statics.length) {
      for (const s of g.statics) {
        if (!s.re) continue;
        if (fishes.some(f => f.static === s && !f.dead)) { s.t = 0; continue; }
        s.t += dt; if (s.t > rv(curInfo(g) ? curInfo(g).freq : [3, 6]) + 2) { spawnGroup(g, s); }
      }
      continue;
    }
    g.timer -= dt;
    if (g.timer > 0) continue;
    const inf = curInfo(g); if (!inf) continue;
    g.timer = rv(inf.freq);
    const alive = fishes.filter(f => f.g === g && !f.dead).length;
    if (alive >= inf.max) continue;
    if (g.mode === 'onlyuneaten' && g.spawned >= g.pool) continue;
    if (g.T.school > 1 && alive > inf.max - 2 && alive > 0) continue;
    spawnGroup(g);
  }
}
function bonusDone() {
  const must = S.groups.filter(g => g.mode === 'onlyuneaten');
  if (!must.length) return false;
  return must.every(g => g.spawned >= (g.statics.length ? g.statics.length : g.pool) && !fishes.some(f => f.g === g && !f.dead));
}

// ---------- play screen ----------
const playScreen = {
  update(dt) {
    if (paused) return;
    dt = Math.min(dt, .05); gtime += dt;
    if (!S.over && !S.clear && !S.timeUp) {
      S.timeLeft -= dt;
      const sec = Math.ceil(S.timeLeft);
      if (S.timeLeft <= 10 && sec !== S.warnSec && S.timeLeft > 0) { S.warnSec = sec; sfx('mouseOver', .5); }
      if (S.type === 'timedbonus' && bonusDone()) stageClear();
      else if (S.timeLeft <= 0) {
        S.timeLeft = 0;
        if (S.type === 'timedbonus') stageClear();
        else if (G.mode === 'time') gameOver('TIME UP!');
        else { S.timeUp = true; S.timeUpT = 0; if (!G.infinite) G.lives--; S.deaths++; sfx('playerDie'); if (G.lives < 0) gameOver('TIME UP!'); }
      }
    }
    if (S.timeUp && !S.over) {
      S.timeUpT += dt;
      if (S.timeUpT > 2.4) { G.score = S.stageStartTotal; startStagePlay(); return; }
    }
    updatePlayer(dt);
    updateSpawns(dt);
    for (const f of fishes) updateFish(f, dt);
    collisions();
    fishes = fishes.filter(f => !f.dead);
    for (const p of parts) {
      p.life -= dt;
      if (p.toX !== undefined) { const dx = p.toX - p.x, dy = p.toY - p.y, d = Math.hypot(dx, dy) || 1; p.vx = dx / d * 420; p.vy = dy / d * 420; if (d < 20) p.life = 0; }
      p.x += p.vx * dt; p.y += p.vy * dt;
    }
    parts = parts.filter(p => p.life > 0);
    for (const fl of floats) { fl.life -= dt; fl.y -= 28 * dt; }
    floats = floats.filter(f => f.life > 0);
    S.ambT -= dt; if (S.ambT <= 0) { S.ambT = rv([.25, .7]); addPart('resources/fx/bubbleparticle0.png', rand() * WW, WH + 10, rv([-8, 8]), -rv([40, 90]), 9, rv([.25, .8]), { amb: true }); }
    if (S.over) { S.overT += dt; if (S.overT > 3.6) { toMenu(); return; } }
    if (S.clear) { S.clearT += dt; if (S.clearT > 2.4 && !S.cleared) { S.cleared = true; showClear(); } }
  },
  draw() { drawWorld(); drawHUD(); },
};
function updatePlayer(dt) {
  const T = P.T; P.t += dt; if (P.eatT > 0) P.eatT -= dt; if (P.pop > 0) P.pop -= dt;
  if (P.frenzy > 0) { P.frenzy -= dt; if (P.frenzy <= 0) P.chain = 0; }
  const wasSpeed = P.speed > 0, wasFury = P.fury > 0;
  for (const k of ['invuln', 'stun', 'speed', 'shield', 'poison', 'dash', 'dashCd', 'x2', 'fury']) if (P[k] > 0) P[k] -= dt;
  if (wasSpeed && P.speed <= 0) sfx('playerSpeedDown');
  if (wasFury && P.fury <= 0) { sfx('furyEnd'); P.invuln = 1; }
  if (P.dead) {
    P.deadT += dt;
    if (!S.over && !S.timeUp && P.deadT > 1.5) { P.dead = false; P.x = WW / 2; P.y = WH / 2; P.vx = P.vy = 0; P.invuln = 2.6; ptr.x = P.x; ptr.y = P.y; sfx('playerSpawn'); }
    return;
  }
  // suck ability
  if (canSuck()) {
    const want = suckHeld && P.stun <= 0 && !S.clear && !S.timeUp;
    if (want && P.suck > 0 && !P.suckLock) {
      P.sucking = true; P.suck = Math.max(0, P.suck - dt / 1.9); if (P.suck <= 0) P.suckLock = true;
      P.suckSndT -= dt; if (P.suckSndT <= 0) { sfx('jdSuckSound', .6); P.suckSndT = 1.1; }
      doSuck(dt);
    } else { P.sucking = false; P.suck = Math.min(1, P.suck + dt / 4.5); if (P.suckLock && P.suck > .35) P.suckLock = false; }
  }
  if (S.clear || S.timeUp) { P.vx *= .98; P.vy *= .98; }
  let maxS = T.mx[0] * ((P.speed > 0 ? 1.45 : 1) * (P.fury > 0 ? 1.6 : 1)) * (P.dash > 0 ? 1.9 : 1) * (P.poison > 0 ? .6 : 1) * (P.sucking ? .6 : 1);
  if (P.stun > 0) { P.vx *= Math.exp(-2.5 * dt); P.vy *= Math.exp(-2.5 * dt); P.vy -= 20 * dt; }
  else if (!S.clear && !S.timeUp) {
    const dx = ptr.x - P.x, dy = ptr.y - P.y, d = Math.hypot(dx, dy);
    let dvx = 0, dvy = 0;
    if (d > 6) { const sp = Math.min(maxS, d * 5); dvx = dx / d * sp; dvy = dy / d * sp; }
    const a = T.accel * 3.2 * (P.dash > 0 ? 3 : 1) * dt;
    P.vx += clamp(dvx - P.vx, -a, a); P.vy += clamp(dvy - P.vy, -a, a);
  }
  const sp = Math.hypot(P.vx, P.vy); if (sp > maxS) { P.vx *= maxS / sp; P.vy *= maxS / sp; }
  P.x = clamp(P.x + P.vx * dt, 10, WW - 10); P.y = clamp(P.y + P.vy * dt, 20, WH - 10);
  updateTurn(P, dt);
  if ((P.dash > 0 || P.fury > 0) && rand() < .6) addPart('resources/fx/bubbleparticle0.png', P.x + P.facing * 20, P.y, rv([-20, 20]), rv([-30, 10]), .6, .5);
  if (P.stun > 0 && rand() < .1) addPart('resources/fx/bubbleparticle0.png', P.x, P.y - 30, rv([-10, 10]), -40, .8, .4);
}
function collisions() {
  if (P.dead || S.over) return;
  const pc = collRect(P), pm = mouthRect(P);
  for (const f of fishes) {
    if (f.dead) continue;
    const fc = collRect(f);
    switch (f.kind) {
      case 'mine':
        if (ov(pc, fc) && P.fury <= 0) explodeMine(f);
        else if (!f.chain) for (const o of fishes) if (o !== f && !o.dead && o.kind !== 'mine' && o.kind !== 'jelly' && o.kind !== 'bonus' && o.kind !== 'oyster' && ov(collRect(o), fc)) { explodeMine(f); break; }
        break;
      case 'jelly': if (ov(pc, fc)) stunPlayer(); break;
      case 'oyster':
        if (f.open && f.hasPearl && ov(pc, fc)) {
          f.hasPearl = false; f.pearlT = 14; P.eatT = .35;
          if (f.black) { sfx('oysterPearl'); banner('BLACK PEARL'); addScore(500, f.x, f.y - 30); } else { sfx('oysterPearl'); addScore(100, f.x, f.y - 30); }
          for (let i = 0; i < 8; i++) addPart('resources/fx/starburst.png', f.x, f.y - 20, rv([-100, 100]), rv([-100, 20]), .7, rv([.3, .7]));
          f.ost = 'closing'; f.oT = 0; f.open = false;
          if (f.g.mode === 'onlyuneaten') f.dead = true;
        }
        break;
      case 'bonus': if (ov(pc, fc)) pickupBonus(f); break;
      case 'mermaid': if (ov(pc, fc)) { f.dead = true; G.lives++; sfx('mermaid'); sfx('extraLife'); banner('EXTRA LIFE!'); } break;
      default:
        if (P.fury > 0) { if (ov(pc, fc) || ov(pm, fc)) { if (f.kind === 'puffer') f.puffed = false; eatFish(f, true); } break; }
        if (f.size < P.size) { if (ov(pm, fc)) eatFish(f); }
        else if (f.T.tail && f.tailCd <= 0 && f.kind !== 'puffer' && ov(pm, tailRect(f))) tailBite(f);
        else if (f.kind === 'puffer' && f.puffed) { if (ov(pc, fc)) killPlayer(f); }
        else if (ov(mouthRect(f), pc)) { f.eatT = .35; killPlayer(f); }
    }
  }
}
function pickupBonus(f) {
  f.dead = true; const c = f.T.cls.toLowerCase();
  sfx('starPickup'); for (let i = 0; i < 8; i++) addPart('resources/fx/starburst.png', f.x, f.y, rv([-110, 110]), rv([-110, 110]), .7, rv([.3, .7]));
  if (c.endsWith('star')) addScore(250, f.x, f.y);
  else if (c.endsWith('speed')) { P.speed = 8; sfx('playerSpeedUp'); banner('SPEED BONUS'); }
  else if (c.endsWith('shield')) { P.shield = 8; }
  else if (c.endsWith('freelife')) { G.lives++; sfx('extraLife'); banner('EXTRA LIFE!'); }
  else if (c.endsWith('stun')) { for (const o of fishes) if (!o.dead && (o.kind === 'fish' || o.kind === 'flyby' || o.kind === 'suicide' || o.kind === 'poison' || o.kind === 'puffer' || o.kind === 'barracuda')) { o.stunT = 4; } sfx('stunBubble'); parts.push({ img: 'resources/fx/stun/stunbubbleburst.png', x: f.x, y: f.y, vx: 0, vy: 0, life: .6, max: .6, scale: 3 }); }
  else if (c.endsWith('2x')) { P.x2 = 15; banner('2X BONUS!'); }
  else if (c.endsWith('feedingfury')) { P.fury = 8; sfx('furyStart'); }
}
function stageClear() {
  if (S.clear) return;
  S.clear = true; S.clearT = 0; sfx('stageClear'); banner('STAGE CLEAR!');
  for (let i = 0; i < 30; i++) addPart('resources/fx/bubbleparticle0.png', rand() * WW, WH, rv([-20, 20]), -rv([100, 260]), 2.5, rv([.4, 1]));
}

// ---------- drawing ----------
function drawImg(im, x, y, sx = 1, sy = 1, alpha = 1) {
  if (!im) return;
  ctx.save(); if (alpha !== 1) ctx.globalAlpha *= alpha;
  ctx.translate(x, y); ctx.scale(sx, sy); ctx.drawImage(im, 0, 0); ctx.restore();
}
function drawLayer(arr, stretch) {
  const xs = WW / 800;
  for (const l of arr) {
    const im = IMG(l.file); if (!im) continue;
    let sx = l.sx, x = l.x * xs;
    if (stretch) sx *= xs;
    if (sx < 0) x += im.width * -sx;
    drawImg(im, x, l.y, sx, l.sy);
  }
}
const FLOAT_TXT = f => f.kind !== 'mine' && f.kind !== 'jelly' && f.kind !== 'oyster' && f.kind !== 'bonus';
function drawFish(f) {
  const im = frameOf(f); if (!im) return;
  ctx.save();
  ctx.translate(f.x, f.y);
  const fl = FLOAT_TXT(f);
  if (fl) { const ang = Math.atan2(f.vy, Math.max(30, Math.abs(f.vx))) * .45; ctx.rotate(f.facing > 0 ? ang : -ang); }
  let s = f.scale * (f.pop > 0 ? 1 + f.pop * .5 : 1);
  if (f.kind === 'mine') ctx.rotate(Math.sin(f.t * 2) * .1);
  if (f.kind === 'player' && f.invuln > 0 && ((f.invuln * 10) | 0) % 2) ctx.globalAlpha = .35;
  if (f.kind === 'bonus') s *= 1 + Math.sin(f.t * 4) * .05;
  if (f.stunT > 0) ctx.globalAlpha *= .8 + Math.sin(f.t * 30) * .2;
  ctx.scale(f.facing > 0 && fl ? -s : s, s);
  if (f.kind === 'player' && f.poison > 0) ctx.filter = 'hue-rotate(80deg) saturate(1.5)';
  else if (f.kind === 'player' && f.fury > 0) ctx.filter = 'brightness(1.3) saturate(1.6)';
  ctx.drawImage(im, -im.width / 2, -im.height / 2);
  ctx.filter = 'none';
  if (f.kind === 'oyster' && f.open && f.hasPearl) { const pe = IMG(f.black ? 'resources/oyster/blackpearl.jpg' : 'resources/oyster/pearl.jpg'); if (pe) ctx.drawImage(pe, -pe.width / 2, -pe.height / 2 + 12); }
  if (f.kind === 'player' && (f.shield > 0 || f.fury > 0)) { ctx.globalAlpha = .4 + Math.sin(f.t * 8) * .15; ctx.fillStyle = f.fury > 0 ? '#ffb347' : '#7fe0ff'; ctx.beginPath(); ctx.arc(0, 0, Math.max(im.width, im.height) * .55, 0, 7); ctx.fill(); }
  ctx.restore();
  if ((f.kind === 'player' && f.stun > 0) || f.stunT > 0) {
    const st = IMG('resources/fx/stun/stars.' + (1 + (((f.t * 12) | 0) % 10)) + '.png'); if (st) drawImg(st, f.x - st.width / 2 * f.scale, f.y - im.height * f.scale / 2 - 20, f.scale + .3, f.scale + .3);
  }
}
function drawWorld() {
  ctx.save(); ctx.scale(WS, WS);
  drawLayer(S.layers.bg, true);
  drawLayer(S.layers.mg, false);
  for (const p of parts) if (p.amb) drawPart(p);
  for (const f of fishes) if (f.T.layer === 'mg' || f.kind === 'oyster') drawFish(f);
  for (const f of fishes) if (!(f.T.layer === 'mg' || f.kind === 'oyster')) drawFish(f);
  for (const f of fishes) if (f.kind === 'barracuda' && f.bst === 'warn') {
    const ds = IMG('resources/hud/dangersign.png');
    if (ds && ((f.bT * 6) | 0) % 2 === 0) drawImg(ds, f.dirx > 0 ? 8 : WW - ds.width - 8, f.warnY - ds.height / 2);
  }
  if (P && !P.dead) drawFish(P);
  drawLayer(S.layers.fg, false);
  for (const p of parts) if (!p.amb) drawPart(p);
  for (const fl of floats) { const a = clamp(fl.life / (fl.max * .5), 0, 1); drawText(fl.font, fl.text, fl.x, fl.y, 'center', a); }
  ctx.restore();
}
function drawPart(p) {
  const a = clamp(p.life / p.max, 0, 1);
  let im;
  if (p.seq) im = IMG(p.seq[clamp(((1 - a) * p.seq.length) | 0, 0, p.seq.length - 1)]); else im = IMG(p.img);
  if (!im) return;
  ctx.save(); ctx.globalAlpha = p.amb ? .45 : (p.seq ? 1 : a);
  ctx.translate(p.x, p.y); ctx.scale(p.scale, p.scale); ctx.drawImage(im, -im.width / 2, -im.height / 2); ctx.restore();
}
const pad = (n, l) => String(n).padStart(l, '0');
const fmtT = t => { t = Math.max(0, Math.ceil(t)); return ((t / 60) | 0) + ':' + pad(t % 60, 2); };
function drawHUD() {
  const dx = VW - 640;
  const bg = IMG('resources/hud/hudbg.jpg');
  if (bg) {
    ctx.drawImage(bg, 0, 0, 320, 84, 0, 0, 320, 84);
    if (dx > 0) ctx.drawImage(bg, 318, 0, 4, 84, 320, 0, dx, 84);
    ctx.drawImage(bg, 320, 0, 320, 84, 320 + dx, 0, 320, 84);
  }
  let i = 0; const xs = [97, 172, 247, 332];
  for (const g of S.groups) {
    if (!g.show || !g.T.hud || i >= 4) continue;
    if (g.kind === 'mine' || g.kind === 'jelly' || g.kind === 'bonus') continue;
    const im = IMG(g.T.hud), bub = IMG('resources/hud/hudbubble.png');
    const edible = g.T.size < P.size;
    if (bub) ctx.drawImage(bub, xs[i] - bub.width / 2, 28 - bub.height / 2);
    if (im) { ctx.globalAlpha = edible ? 1 : .35; ctx.drawImage(im, xs[i] - im.width / 2, 28 - im.height / 2); ctx.globalAlpha = 1; }
    i++;
  }
  const sc = String(G.score).padStart(6, '0'); drawText(F_SCORE, sc.slice(0, 3) + ',' + sc.slice(3), 550 + dx, 14, 'right');
  const plug = IMG('resources/hud/hudlifecounterplug.jpg'); if (plug) ctx.drawImage(plug, 543 + dx, 49);
  drawText(F_TEXT, G.infinite ? '--' : pad(Math.max(0, G.lives), 2), 598 + dx, 54, 'left');
  if (P.frenzy > 0) drawText(F_FRENZY, 'FRENZY!', 260 + dx / 2, 86, 'left', .6 + Math.sin(gtime * 10) * .35);
  if (P.x2 > 0 || P.frenzy > 0) drawText(F_FRENZY, '2X', 598 + dx, 4, 'center');
  // growth meter + ability meter
  const pr = clamp(S.type === 'timedbonus' ? 0 : S.score / S.target, 0, 1);
  ctx.fillStyle = '#ffd24a'; ctx.fillRect(79, 58, 240 * pr, 9);
  const ab = canSuck() ? P.suck : (P.dashCd > 0 ? 1 - P.dashCd / DASH_CD : 1);
  ctx.fillStyle = ab >= 1 ? '#6fe08a' : (canSuck() && P.suckLock ? '#d86a4a' : '#4fa0d0'); ctx.fillRect(434 + dx, 62, 105 * ab, 9);
  // timer
  const tb = IMG('resources/hud/timerbg.png');
  if (tb) { ctx.globalAlpha = .85; ctx.drawImage(tb, 260 + dx / 2, 434); ctx.globalAlpha = 1; }
  const low = S.timeLeft <= 10 && ((S.timeLeft * 3) | 0) % 2 === 0;
  drawText(F_SCORE, fmtT(S.timeLeft), 260 + dx / 2 + 81, 434 + 10, 'center', low ? .4 : 1);
  // on-screen buttons
  const bd = BTN_DASH(), bs = BTN_SUCK();
  const circ = (b, ready, label) => {
    ctx.save(); ctx.globalAlpha = ready ? .7 : .3; ctx.fillStyle = '#0b3c6e'; ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, 7); ctx.fill();
    ctx.strokeStyle = '#9fe0ff'; ctx.lineWidth = 3; ctx.stroke(); ctx.restore();
    drawText(F_INFO, label, b.x, b.y - 8, 'center', ready ? 1 : .5);
  };
  circ(bd, P.dashCd <= 0, 'DASH');
  if (canSuck()) circ(bs, !P.suckLock && P.suck > .05, 'SUCK');
  if (S.timeUp && !S.over) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 150, VW, 110); drawText(F_FRENZY, 'TIME UP!', VW / 2, 185, 'center'); }
  if (S.over) { ctx.fillStyle = 'rgba(0,0,0,.45)'; ctx.fillRect(0, 150, VW, 120); drawText(F_FRENZY, S.overTxt || 'GAME OVER', VW / 2, 180, 'center'); }
  if (paused) { ctx.fillStyle = 'rgba(0,0,0,.55)'; ctx.fillRect(0, 0, VW, VH); drawText(F_FRENZY, 'PAUSED', VW / 2, 100, 'center'); drawText(F_TEXT, 'Tap to resume\nBack again = menu', VW / 2, 190, 'center'); }
  ctx.globalAlpha = 1;
}

// ---------- screens ----------
function btn(x, y, w, h, cb) { buttons.push({ x, y, w, h, cb }); }
function setScreen(s) { screen = s; buttons = []; paused = false; if (s.enter) s.enter(); }
function drawBgFull(im) { if (im) ctx.drawImage(im, -(VW - 640) / 2, 0, VW, VH); }
function imgBtn(upP, hiP, cx, cy) {
  const up = IMG(upP), hi = IMG(hiP); if (!up) return;
  const x = cx - up.width / 2, y = cy - up.height / 2;
  const over = ptr.sx >= x && ptr.sx <= x + up.width && ptr.sy >= y && ptr.sy <= y + up.height && !ptr.touch;
  ctx.drawImage(over && hi ? hi : up, x, y);
}
const splashScreen = {
  draw() {
    ctx.fillStyle = '#000'; ctx.fillRect(-(VW - 640) / 2, 0, VW, VH);
    const im = IMG('splash.jpg'); if (im) ctx.drawImage(im, (640 - im.width) / 2, (VH - im.height) / 2);
    if (this.ready) drawText(F_TEXT, 'Tap to start', 320, 440, 'center', .6 + Math.sin(performance.now() / 300) * .4);
    else drawText(F_TEXT, 'Loading...', 320, 440, 'center');
  },
  onTap() { if (this.ready) toMenu(); },
};
function toMenu() { S = null; setScreen(menuScreen); playMusic('resources/music/menumusic.ogg', .55, false); }
const menuScreen = {
  enter() {
    const bs = [['new', 'mainnew', 252, 164, () => startNewGame('normal')], ['time', 'maintime', 392, 217, () => startNewGame('time')],
      ['options', 'mainoptions', 257, 324, () => setScreen(settingsScreen)],
      ['hs', 'mainhighscore', 370, 358, () => { this.showBest = !this.showBest; }],
      ['quit', 'mainquit', 283, 424, () => { if (window.Android && Android.quit) Android.quit(); }]];
    this.bs = bs.map(([k, n, x, y, cb]) => ({ k, n, x, y, cb }));
    for (const b of this.bs) {
      const im = IMG(`resources/menus/${b.n}normal.png`) || IMG('resources/menus/mainquitnormal.png'); const w = im ? im.width : 130, h = im ? im.height : 130;
      btn(b.x - w / 2, b.y - h / 2, w, h, b.cb);
    }
  },
  draw() {
    drawBgFull(IMG('resources/menus/mainbg.jpg'));
    const logo = IMG('resources/menus/logo.png'); if (logo) ctx.drawImage(logo, 320 - logo.width / 2, 50 - logo.height / 2);
    for (const b of this.bs) imgBtn(`resources/menus/${b.n}normal.png`, `resources/menus/${b.n}high.png`, b.x, b.y);
    drawText(F_INFO, 'Explore the ocean\nand eat your way\nto the top of the\nfood chain!', 70, 103);
    if (this.showBest) { ctx.fillStyle = 'rgba(0,0,0,.6)'; ctx.fillRect(170, 190, 300, 90); drawText(F_TEXT, 'Best score', 320, 205, 'center'); drawText(F_SCORE, String(G.best), 320, 235, 'center'); }
  },
};

const settingsScreen = {
  enter() {
    const rows = [['Music volume', 'music', 0, 1, .2, 150], ['Effects volume', 'sfx', 0, 1, .2, 215], ['Finger offset', 'offset', 0, 90, 15, 280]];
    for (const [lab, key, mn, mx, st, y] of rows) {
      btn(400, y - 4, 40, 40, () => { SET[key] = clamp(Math.round((SET[key] - st) / st) * st, mn, mx); saveSet(); sfx('bite1', .5); });
      btn(500, y - 4, 40, 40, () => { SET[key] = clamp(Math.round((SET[key] + st) / st) * st, mn, mx); saveSet(); sfx('bite1', .5); });
    }
    btn(218, 372, 140, 59, () => toMenu());
  },
  draw() {
    drawBgFull(IMG('resources/menus/mainbg.jpg'));
    const fr = IMG('resources/menus/infoframe.jpg'); if (fr) { ctx.globalAlpha = .92; ctx.drawImage(fr, 320 - fr.width / 2, 240 - fr.height / 2); ctx.globalAlpha = 1; }
    drawText(F_FRENZY, 'SETTINGS', 320, 85, 'center');
    const rows = [['Music volume', 'music', Math.round(SET.music * 100) + '%', 150], ['Effects volume', 'sfx', Math.round(SET.sfx * 100) + '%', 215], ['Finger offset', 'offset', SET.offset === 0 ? 'OFF' : SET.offset + '', 280]];
    for (const [lab, key, val, y] of rows) {
      drawText(F_TEXT, lab, 110, y + 4);
      drawText(F_TEXT, '<', 412, y + 4); drawText(F_TEXT, val, 470, y + 4, 'center'); drawText(F_TEXT, '>', 512, y + 4);
    }
    drawText(F_INFO, 'Finger offset = how far above your finger\nthe fish swims (touch only).', 320, 322, 'center', .8);
    const up = IMG('resources/menus/genericbuttonnormal.png'); if (up) ctx.drawImage(up, 218, 372);
    drawText(F_BTN, 'Back', 288, 388, 'center');
  },
};
async function startNewGame(mode) {
  G.mode = mode || 'normal'; G.infinite = G.mode === 'time';
  G.stageIdx = 0; G.score = 0; G.lives = 3; G.nextLifeAt = 2500; G.clock = 0;
  await beginStage();
}
async function beginStage() {
  setScreen(loadingScreen);
  S = await loadStage(manifestStages[G.stageIdx].path);
  S.deaths = 0; S.addTime = S.time;
  if (G.mode === 'time') { G.clock += S.time; }
  setScreen(introScreen);
}
const loadingScreen = { draw() { drawBgFull(IMG('resources/menus/mainbg.jpg')); drawText(F_MENU, 'LOADING', 320, 210, 'center'); } };
const introScreen = {
  enter() {
    stopMusic();
    const ss = X('config/stages/' + S.path + '/startscreen.xml');
    this.t = { title: S.name, tagline: '', para1: '', para2: '', obj: '', tobj: '' }; this.extra = null;
    if (ss) {
      for (const el of ss.getElementsByTagName('textSub')) { const a = at(el); const k = a.name === 'objectiveText' ? 'obj' : a.name === 'timeObjectiveText' ? 'tobj' : a.name; this.t[k] = cleanStr(a.string); }
      for (const el of ss.getElementsByTagName('image')) { const a = at(el); if (a.file) { this.extra = { file: a.file, x: num(a.x), y: num(a.y) }; loadImg(a.file); } }
    }
    this.idx = G.stageIdx + 1;
    sfx('stageIntro');
    btn(218, 380, 140, 59, () => { startStagePlay(); setScreen(playScreen); });
  },
  draw() {
    drawBgFull(IMG('resources/menus/mainbg.jpg'));
    const fr = IMG('resources/menus/infoframe.jpg'); if (fr) { ctx.globalAlpha = .92; ctx.drawImage(fr, 320 - fr.width / 2, 240 - fr.height / 2); ctx.globalAlpha = 1; }
    const T = this.t;
    drawText(F_TEXT, 'Stage ' + this.idx + ': ' + S.name.replace(/^Stage \d+:\s*/, ''), 320, 96, 'center');
    drawText(F_INFO, T.tagline || '', 320, 122, 'center');
    drawText(F_INFO, T.para1 || '', 120, 164);
    drawText(F_INFO, T.para2 || '', 120, 242);
    if (this.extra) { const im = IMG(this.extra.file); if (im) ctx.drawImage(im, this.extra.x, this.extra.y); }
    if (S.type === 'timedbonus' || G.mode === 'time') {
      drawText(F_INFO, G.mode === 'time' ? 'New time added: ' + fmtT(S.time) + '\nTime attack clock: ' + fmtT(G.clock) : 'Time limit: ' + fmtT(S.time), 320, 328, 'center');
    } else drawText(F_INFO, (T.obj || '') + '\nTime limit: ' + fmtT(S.time), 320, 328, 'center');
    const up = IMG('resources/menus/genericbuttonnormal.png'); if (up) ctx.drawImage(up, 218, 380);
    drawText(F_BTN, 'Continue', 288, 396, 'center');
  },
};
function showClear() {
  stopMusic();
  if (G.mode === 'time') G.clock = Math.max(0, S.timeLeft);
  S.timeBonus = G.mode === 'time' ? 0 : Math.floor(Math.max(0, S.timeLeft)) * 10;
  G.score += S.timeBonus;
  setScreen(clearScreen);
}
const clearScreen = {
  enter() {
    const last = G.stageIdx >= manifestStages.length - 1;
    saveBest();
    btn(218, 372, 140, 59, async () => { if (last) { toMenu(); } else { G.stageIdx++; await beginStage(); } });
    this.last = last;
  },
  draw() {
    drawBgFull(IMG('resources/menus/mainbg.jpg'));
    const fr = IMG('resources/menus/infoframe.jpg'); if (fr) { ctx.globalAlpha = .92; ctx.drawImage(fr, 320 - fr.width / 2, 240 - fr.height / 2); ctx.globalAlpha = 1; }
    drawText(F_FRENZY, this.last ? 'YOU WIN!' : 'STAGE CLEAR!', 320, 100, 'center');
    drawText(F_TEXT, S.name, 320, 160, 'center');
    if (S.deaths === 0) drawText(F_FRENZY, 'PERFECT', 320, 195, 'center');
    drawText(F_INFO, G.mode === 'time' ? 'Time left: ' + fmtT(S.timeLeft) : 'Time bonus: ' + S.timeBonus, 320, 245, 'center');
    drawText(F_TEXT, 'Score', 320, 275, 'center');
    drawText(F_SCORE, String(G.score), 320, 305, 'center');
    const up = IMG('resources/menus/genericbuttonnormal.png'); if (up) ctx.drawImage(up, 218, 372);
    drawText(F_BTN, this.last ? 'Menu' : 'Continue', 288, 388, 'center');
  },
};

// ---------- pause / back ----------
function doPause() {
  paused = true; if (AC) AC.suspend(); buttons = []; suckHeld = false;
  btn(-200, 0, VW + 400, VH, () => { paused = false; buttons = []; if (AC) AC.resume(); });
}
window.onBack = function () {
  if (screen === playScreen) { if (paused) { toMenu(); if (AC) AC.resume(); return 'handled'; } doPause(); return 'handled'; }
  if (screen === menuScreen || screen === splashScreen) return 'exit';
  if (screen === introScreen || screen === clearScreen || screen === settingsScreen) { toMenu(); return 'handled'; }
  return 'handled';
};
document.addEventListener('visibilitychange', () => {
  if (document.hidden && screen === playScreen && !paused) doPause();
  if (!document.hidden && AC && !paused) AC.resume();
});

// ---------- main loop ----------
function resize() {
  const sw = Math.max(1, innerWidth), sh = Math.max(1, innerHeight);
  const asp = sw / sh;
  VW = clamp(Math.round(VH * asp / 2) * 2, 640, 1120);
  WW = VW / WS;
  const k = sh / VH;
  canvas.style.width = sw + 'px'; canvas.style.height = sh + 'px';
  RK = Math.min(1.5, Math.max(1, k * (window.devicePixelRatio || 1)));
  canvas.width = Math.round(VW * RK); canvas.height = Math.round(VH * RK);
}
addEventListener('resize', resize);
let last = performance.now();
function frame(now) {
  const dt = (now - last) / 1000; last = now;
  ctx.setTransform(RK, 0, 0, RK, 0, 0);
  ctx.fillStyle = '#000'; ctx.fillRect(0, 0, VW, VH);
  if (screen) {
    try {
      if (screen.update) screen.update(dt);
      ctx.save();
      if (screen !== playScreen) ctx.translate((VW - 640) / 2, 0);
      screen.draw();
      ctx.restore();
    } catch (e) { console.error('frame error', e); window.__err = String(e && e.stack || e); try { ctx.restore(); } catch (x) { } }
  }
  requestAnimationFrame(frame);
}

async function boot() {
  const [mf, xm, fo, pi, pk] = await Promise.all([fetch(BASE + 'manifest.json').then(r => r.json()), fetch(BASE + 'xml.json').then(r => r.json()), fetch(BASE + 'fonts.json').then(r => r.json()), fetch(BASE + 'packindex.json').then(r => r.json()), fetch(BASE + 'data.pack').then(r => r.arrayBuffer())]);
  PIDX = pi; PACK = pk;
  manifest = mf; xmlText = xm; fontsData = fo;
  for (const p of manifest) { mset.add(p); const i = p.lastIndexOf('/'); const d = i < 0 ? '' : p.slice(0, i); if (!dirMap.has(d)) dirMap.set(d, []); dirMap.get(d).push(p.slice(i + 1)); }
  loadBest();
  resize();
  setScreen(splashScreen);
  requestAnimationFrame(frame);
  await loadAll(['splash.jpg']);
  const fl = Object.values(fontsData).map(f => f.img);
  const ui = ['mainbg.jpg', 'logo.png', 'infoframe.jpg', 'genericbuttonnormal.png', 'genericbuttonhigh.png'].map(n => 'resources/menus/' + n);
  for (const n of ['new', 'time', 'options', 'highscore', 'quit']) ui.push(`resources/menus/main${n}normal.png`, `resources/menus/main${n}high.png`);
  await loadAll([...fl, ...ui]);
  parseManifest();
  splashScreen.ready = true;
  window.__ready = true;
}
boot().catch(e => { console.error(e); window.__err = String(e && e.stack || e); });

// debug hooks (used by automated tests)
window.__ff = { get G() { return G; }, get S() { return S; }, get P() { return P; }, get fishes() { return fishes; }, startNewGame, beginStage, toMenu, get screen() { return screen; }, playScreen, introScreen, introContinue: () => { startStagePlay(); setScreen(playScreen); }, manifestStages: () => manifestStages, ptr, stageClear, killPlayer, playerDash, get VW() { return VW; }, get WW() { return WW; }, setSuck: v => { suckHeld = v; }, doPause, explodeMine, pickupBonus, eatFish, tailBite, get SET() { return SET; } };
