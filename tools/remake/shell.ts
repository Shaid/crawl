/**
 * The host shell page: a thin DOM layer over the testable modules (registry, detect, session, slots, settings). Dev server only for now: the listing comes from
 * `/data-index.json` and the retail bytes from `/data/*` (vite.config.ts); a file picker for users without the dev server is a TODO (docs/remake-architecture.md).
 * `?launch=<engine id>` starts a detected game directly. Knows nothing about any game.
 */
import { registry } from './engines';
import { detectAll, type DataSource, type DetectionReport, type Found } from './detect';
import { GameSession } from './session';
import { ViewHost, toSurface, buttonName, holdsKeys } from './viewhost';
import { SlotStore, SlotError, localKV, memoryKV, slotListKey, type KV } from './slots';
import { loadSettings, saveSettings, titleStore, TEXT_SIZES, type Settings } from './settings';
import { ShellAudio, type AudioContextLike } from './audio';
import { debugViewsOn, keepAssistQuery, panelEmpty } from './debug-panel';
import { pictureScale, pictureSize } from './layout';
import { CrtPresenter } from './crt-view';
import { PROFILES, PROFILE_LABELS, KNOBS, effectiveChoice, withChoice, urlProfile, toSurfaceCurved, isProfile, type DisplayChoice } from './display';
import { resolveRetroDisplayOptions } from '@seer-project/retro-display';
import type { CoverageRow } from './engine';
import type { AssetAccess, EngineEntry } from './registry';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<Omit<HTMLElementTagNameMap[K], 'style'>> & { class?: string; style?: string } = {}, ...kids: (Node | string)[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag); const { class: c, style, ...rest } = props as { class?: string; style?: string };
  if (c) e.className = c; if (style) e.setAttribute('style', style); Object.assign(e, rest); e.append(...kids); return e;
};
const root = document.getElementById('root')!;
const kv: KV = (() => { try { localStorage.setItem('crawl.probe', '1'); localStorage.removeItem('crawl.probe'); return localKV(localStorage); } catch { return memoryKV(); } })();
const slots = new SlotStore(kv);
let settings: Settings = loadSettings(kv);
// the audio service: one per page, unlocked on the first user gesture (browsers keep audio suspended until then); exposed as window.__crawlAudio for debugging (its `log` lists every voice)
const audio = new ShellAudio(() => { const C = (window as unknown as { AudioContext?: new () => AudioContextLike; webkitAudioContext?: new () => AudioContextLike }); const K = C.AudioContext ?? C.webkitAudioContext; return K ? new K() : null; },
  { region: settings.region, volume: settings.volume, muted: settings.muted });
(window as unknown as { __crawlAudio: ShellAudio }).__crawlAudio = audio;
const unlock = () => audio.unlock();
window.addEventListener('pointerdown', unlock, true); window.addEventListener('keydown', unlock, true);

const source: DataSource = {
  async list() { const r = await fetch('/data-index.json'); if (!r.ok) throw new Error(`data listing: ${r.status} (is the dev server running?)`); return ((await r.json()) as { files: { path: string; size: number }[] }).files; },
  async read(p) { const r = await fetch(`/data/${p.split('/').map(encodeURIComponent).join('/')}`); if (!r.ok) throw new Error(`${p}: ${r.status}`); return new Uint8Array(await r.arrayBuffer()); },
};
const assetsFor = (e: EngineEntry): AssetAccess => ({ async json<T>(p: string) { if (!e.assetBase) return null; try { const r = await fetch(`${e.assetBase}/${p}`); return r.ok ? (await r.json()) as T : null; } catch { return null; } } });

// ---- settings bar ----
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
$<HTMLSelectElement>('region').value = settings.region; $<HTMLInputElement>('volume').value = String(settings.volume); $<HTMLInputElement>('mute').checked = settings.muted; $<HTMLSelectElement>('autosave').value = String(settings.autosaveSec);
// the text size: every font size in shell.css is a multiple of --ui-scale
const applyTextSize = () => document.documentElement.style.setProperty('--ui-scale', String(settings.textSize / 100));
$<HTMLSelectElement>('textsize').value = String(settings.textSize); applyTextSize();
let session: GameSession | null = null;
const persist = () => { saveSettings(kv, settings); session?.setRegion(settings.region); session?.setAutosave(settings.autosaveSec); audio.region = settings.region; audio.setVolume(settings.volume); audio.setMuted(settings.muted); };
$('textsize').onchange = e => { const n = Number((e.target as HTMLSelectElement).value); settings = { ...settings, textSize: TEXT_SIZES.find(t => t === n) ?? 100 }; persist(); applyTextSize(); window.dispatchEvent(new Event('resize')); };
$('region').onchange = e => { settings = { ...settings, region: (e.target as HTMLSelectElement).value as Settings['region'] }; persist(); };
$('volume').oninput = e => { settings = { ...settings, volume: Number((e.target as HTMLInputElement).value) }; persist(); };
$('mute').onchange = e => { settings = { ...settings, muted: (e.target as HTMLInputElement).checked }; persist(); };
$('autosave').onchange = e => { settings = { ...settings, autosaveSec: Number((e.target as HTMLSelectElement).value) }; persist(); };

// ---- coverage ----
const GRADES: CoverageRow['grade'][] = ['harness', 'code', 'hyp', 'open', 'stub'];
function coverageBar(rows: CoverageRow[]) {
  const bar = el('div', { class: 'bar', title: GRADES.map(g => `${g} ${rows.filter(r => r.grade === g).length}`).join(', ') });
  for (const g of GRADES) { const n = rows.filter(r => r.grade === g).length; if (n) { const s = el('span', { class: `g-${g}` }); s.style.width = `${(100 * n) / rows.length}%`; bar.append(s); } }
  return bar;
}
const coverageSummary = (rows: CoverageRow[]) => GRADES.map(g => [g, rows.filter(r => r.grade === g).length] as const).filter(([, n]) => n).map(([g, n]) => `${n} ${g}`).join(' / ');
function coverageTable(rows: CoverageRow[]) {
  const t = el('table', { class: 'cov' });
  for (const r of rows) t.append(el('tr', {}, el('td', { class: 'grade', textContent: r.grade, style: 'color:var(--dim)' }), el('td', { textContent: r.area }), el('td', { textContent: r.note ?? '', style: 'color:var(--dim)' })));
  return t;
}

// ---- launcher ----
function launcher(rep: DetectionReport | null, err?: string) {
  root.replaceChildren();
  if (err) root.append(el('p', { class: 'err', textContent: err }));
  if (!rep) return;
  const grid = el('div', { class: 'grid' });
  for (const f of rep.found) {
    const rows = f.entry.engine.coverage();
    const play = el('button', { class: 'primary', textContent: 'Play' }); play.onclick = () => void start(f);
    grid.append(el('div', { class: 'card' },
      el('h2', { textContent: f.detection.title }),
      el('div', { class: 'tag' }, el('span', { class: 'found', textContent: 'found ' }), `${f.detection.variant} - data/${f.dir} - ${f.detection.evidence.join(', ')}`),
      coverageBar(rows), el('div', { class: 'tag', textContent: `rules coverage: ${coverageSummary(rows)}` }),
      el('details', {}, el('summary', { textContent: 'coverage panel' }), coverageTable(rows)),
      el('div', { class: 'row' }, play)));
  }
  for (const m of rep.missing) {
    grid.append(el('div', { class: 'card missing' }, el('h2', { textContent: m.entry.title }),
      el('div', { class: 'tag', textContent: `no data found; looked in data/${m.entry.dataDirs.join(', data/')}${m.error ? ` (${m.error})` : ''}` }), coverageBar(m.entry.engine.coverage())));
  }
  root.append(grid);
}

// ---- play ----
async function start(f: Found, restore?: string) {
  root.replaceChildren(el('p', { textContent: `Loading ${f.detection.title}...` }));
  try {
    const s = await GameSession.open(f, source, assetsFor(f.entry), slots, { region: settings.region, autosaveSec: settings.autosaveSec });
    session = s; s.newGame();
    if (restore) await s.loadSlot(restore).catch(() => undefined);
    playView(s, f);
  } catch (e) { launcher(await detect(), `${f.detection.title}: ${(e as Error).message}`); }
}

function playView(s: GameSession, f: Found) {
  const hints = f.entry.hints;
  const hud = el('pre', { class: 'hud' }), log = el('pre', { class: 'log' }), msg = el('div', { class: 'err' });
  const slotBox = el('div', {}), name = el('input', { value: 'slot 1', size: 14 });
  const back = el('button', { textContent: 'Back to games' }); back.onclick = () => { session = null; void detect().then(r => launcher(r)); };
  const fail = (e: unknown) => { msg.textContent = e instanceof SlotError ? e.message : String((e as Error).message ?? e); };
  // called on every engine tick: rebuilt only when the list changed (a rebuild between a button's press and release would swallow the click)
  let shownSlots: string | null = null;
  const renderSlots = () => {
    const list = slots.list(f.detection.engine), k = slotListKey(list);
    if (k === shownSlots) return;
    shownSlots = k;
    slotBox.replaceChildren();
    for (const r of list) {
      const load = el('button', { textContent: 'Load' }); load.onclick = () => { msg.textContent = ''; s.loadSlot(r.name).catch(fail); };
      const exp = el('button', { textContent: 'Export' }); exp.onclick = () => { const b = el('a', { href: URL.createObjectURL(new Blob([exportBytes(r)], { type: 'application/json' })), download: `${f.detection.engine}-${r.name}.crawlsave` }); b.click(); };
      const del = el('button', { textContent: 'x' }); del.onclick = () => { slots.remove(r.engine, r.name); renderSlots(); };
      slotBox.append(el('div', { class: 'slot' }, el('span', { class: 'grow', textContent: `${r.name} - tick ${r.tick} - ${new Date(r.savedAt).toLocaleString()}` }), load, exp, del));
    }
    if (!slotBox.children.length) slotBox.append(el('div', { class: 'tag', textContent: 'no saves yet' }));
  };
  const exportBytes = (r: ReturnType<typeof slots.list>[number]) => new TextEncoder().encode(JSON.stringify(r));
  const save = el('button', { textContent: 'Save' }); save.onclick = () => { msg.textContent = ''; s.saveSlot(name.value.trim() || 'slot'); renderSlots(); };
  const fresh = el('button', { textContent: 'New game' }); fresh.onclick = () => s.newGame();
  const imp = el('input', { type: 'file', accept: '.crawlsave,application/json' });
  imp.onchange = async () => { const file = imp.files?.[0]; if (!file) return; msg.textContent = ''; await s.importFile(new Uint8Array(await file.arrayBuffer())).catch(fail); imp.value = ''; };
  const pause = el('button', { textContent: 'Pause' }); pause.onclick = () => { s.loop.paused = !s.loop.paused; pause.textContent = s.loop.paused ? 'Resume' : 'Pause'; };
  const rows = f.entry.engine.coverage();
  // the picture: the shell owns the canvas and the layout; the entry's viewFactory fills it (none = the text HUD alone)
  const vh = hints.viewHeight ?? 200, canvas = el('canvas', { class: 'viewport', width: 320, height: vh }), side = el('div', { class: 'viewside' }), viewNote = el('div', { class: 'tag status' });
  const store = titleStore(kv, f.detection.engine); keepAssistQuery(store);
  const host = new ViewHost(s, { canvas, side, setStatus: t => { viewNote.textContent = t; }, audio, store, textScale: () => settings.textSize / 100 });
  const link = hints.viewUrl && !host.wanted ? el('a', { href: hints.viewUrl, textContent: 'open the 3D view (walker page, separate session)', style: 'color:var(--accent)' }) : '';
  // the picture column: the canvas scaled to the space it has (layout.ts; the setting picks fit / integer), the status line under it, the walker's debug canvases (the mini map
  // and the strip some views draw into ctx.side, with assist or ?debug=1 only) folded away under a label; without them the label is not there either
  const scaleSel = el('select', { title: 'picture scaling' }, el('option', { value: 'fit', textContent: 'fit' }), el('option', { value: 'integer', textContent: 'whole pixels' }));
  scaleSel.value = settings.scale;
  const sideBox = el('details', { class: 'viewside-box' }, el('summary', { textContent: 'walker debug views (mini map, strip)' }), side); sideBox.hidden = true;
  // the display simulation (display.ts / crt-view.ts, view only): the title keeps drawing into `canvas`; while a CRT / LCD profile is on, the shader's canvas is shown in
  // its place inside `screen`, which takes the pointer events for both
  const engineId = f.detection.engine, crt = new CrtPresenter(canvas);
  let urlCrt = urlProfile(location.search);
  const screen = el('div', { class: 'screen' }, canvas);
  const crtSel = el('select', { title: 'display simulation (view only)' }, ...PROFILES.map(p => el('option', { value: p, textContent: PROFILE_LABELS[p] })));
  const crtTitle = el('input', { type: 'checkbox', title: 'keep this display choice for this game only' });
  const crtKnobs = el('div', { class: 'knobs' }), crtNote = el('span', { class: 'tag' });
  const crtPanel = el('details', { class: 'display-box' }, el('summary', { textContent: 'display settings' }), el('div', { class: 'row' }, el('label', {}, crtTitle, 'this game only'), crtNote), crtKnobs);
  const switchRow = el('div', { class: 'row title-switches' }); switchRow.hidden = true;
  const stage = host.wanted ? el('div', { class: 'stage' }, screen, switchRow, viewNote, crtPanel, sideBox) : null;
  const coverage = el('details', { class: 'coverage' }, el('summary', { textContent: `Coverage: ${coverageSummary(rows)}` }), coverageBar(rows), coverageTable(rows));
  const slotsPanel = el('div', {}, el('h3', { textContent: 'Save slots' }), el('div', { class: 'row' }, name, save), slotBox, el('div', { class: 'row' }, el('span', { class: 'tag', textContent: 'Import:' }), imp));
  const info = el('div', { class: 'info' }, hud, el('h3', { textContent: 'Event log' }), log, el('p', { class: 'tag', textContent: hints.help ?? '' }), msg);
  root.replaceChildren(el('div', { class: 'row' }, back, el('strong', { textContent: f.detection.title }), pause, fresh, link, ...(stage ? [el('span', { class: 'grow' }), el('label', {}, 'Picture', scaleSel), el('label', {}, 'Display', crtSel)] : [])),
    stage ? el('div', { class: 'play withview' }, stage, el('div', { class: 'sidebar' }, info, slotsPanel, coverage))
      : el('div', { class: 'play' }, info, el('div', {}, slotsPanel, coverage)));
  renderSlots();
  const fitPicture = () => {
    if (!stage) return;
    const r = stage.getBoundingClientRect(), narrow = window.innerWidth <= 800;
    // the height left in the window under the stage's top, less the status line and the folded debug views; on a narrow page the width alone decides
    const availH = narrow ? Infinity : window.innerHeight - Math.max(0, r.top) - 56;
    const sz = pictureSize(320, vh, pictureScale(stage.clientWidth, availH, 320, vh, settings.scale));
    canvas.style.width = `${sz.width}px`; canvas.style.height = `${sz.height}px`;
    cssSize = sz; crt.render(sz.width, sz.height, window.devicePixelRatio || 1);
  };
  let cssSize = { width: 320, height: vh };
  // the choice in force and the DOM that shows it: which canvas is on the page, the sliders' values (preset or moved), the per-title box
  const choice = (): DisplayChoice => effectiveChoice(settings.display, engineId, urlCrt);
  const applyDisplay = () => {
    const c = choice();
    crt.set(c);
    const shown = crt.shown;
    canvas.style.display = shown === canvas ? '' : 'none';
    if (shown !== canvas && shown.parentElement !== screen) screen.append(shown);
    for (const k of screen.querySelectorAll('canvas')) if (k !== canvas && k !== shown) k.remove();
    crtSel.value = c.profile; crtTitle.checked = !!settings.display.byTitle[engineId];
    crtNote.textContent = crt.error ? `unavailable here (plain picture): ${crt.error}` : urlCrt ? `?crt=${urlCrt} in the address (not saved)` : '';
    const resolved = c.profile === 'none' ? null : resolveRetroDisplayOptions({ profile: c.profile, ...c.knobs });
    crtKnobs.replaceChildren(...KNOBS.map(k => {
      const v = resolved ? resolved[k.key] : 0, out = el('span', { class: 'tag', textContent: resolved ? v.toFixed(2) : '-' });
      const r = el('input', { type: 'range', min: String(k.min), max: String(k.max), step: String(k.step), value: String(v), disabled: !resolved });
      r.oninput = () => { const n = Number(r.value); out.textContent = n.toFixed(2); storeChoice({ ...choice(), knobs: { ...choice().knobs, [k.key]: n } }, false); };
      return el('label', {}, el('span', { class: 'knob', textContent: k.label }), r, out);
    }), (() => { const b = el('button', { textContent: 'reset to preset', disabled: !resolved }); b.onclick = () => storeChoice({ ...choice(), knobs: {} }); return b; })());
    fitPicture();
  };
  // a change by the player: saved globally or for this title (the box), the address override dropped; `redraw` false keeps the slider being dragged
  const storeChoice = (c: DisplayChoice, redraw = true) => {
    urlCrt = null; settings = { ...settings, display: withChoice(settings.display, engineId, c, crtTitle.checked) }; persist();
    if (redraw) applyDisplay(); else { crt.set(c); fitPicture(); }
  };
  crtSel.onchange = () => { if (isProfile(crtSel.value)) storeChoice({ profile: crtSel.value, knobs: {} }); };
  crtTitle.onchange = () => {
    const c = choice();
    settings = { ...settings, display: crtTitle.checked ? withChoice(settings.display, engineId, c, true) : { ...settings.display, byTitle: Object.fromEntries(Object.entries(settings.display.byTitle).filter(([k]) => k !== engineId)) } };
    persist(); applyDisplay();
  };
  scaleSel.onchange = () => { settings = { ...settings, scale: scaleSel.value === 'integer' ? 'integer' : 'fit' }; persist(); fitPicture(); };
  const ro = typeof ResizeObserver !== 'undefined' && stage ? new ResizeObserver(fitPicture) : null;
  ro?.observe(stage!); window.addEventListener('resize', fitPicture); fitPicture(); if (stage) applyDisplay();

  // input: the surface (the title's own input mapping) sees every key and pointer event first; a key it does not consume falls to the entry's key map
  const mods = (ev: KeyboardEvent | MouseEvent) => ({ shift: ev.shiftKey, ctrl: ev.ctrlKey, alt: ev.altKey, meta: ev.metaKey });
  const typing = (ev: Event) => ev.target instanceof HTMLInputElement || ev.target instanceof HTMLSelectElement || ev.target instanceof HTMLTextAreaElement;
  const down = (ev: KeyboardEvent) => {
    if (typing(ev)) return;
    if (host.key({ type: 'down', code: ev.code, key: ev.key, repeat: ev.repeat, ...mods(ev) })) { ev.preventDefault(); return; }
    if (ev.ctrlKey || ev.metaKey || ev.altKey) return;   // the browser's own (Ctrl+R): the key maps hold plain keys only
    if (s.loop.has(ev.code)) { s.loop.keyDown(ev.code); ev.preventDefault(); }
  };
  // the release always reaches the loop: a surface that has begun to take the keys (a message box over the view) would otherwise leave the key held, and the party walking
  const up = (ev: KeyboardEvent) => { const taken = host.key({ type: 'up', code: ev.code, key: ev.key, repeat: false, ...mods(ev) }); if (s.loop.has(ev.code)) s.loop.keyUp(ev.code, taken); };
  const ptr = (type: 'down' | 'up' | 'move') => (ev: PointerEvent) => {
    // through the display's curvature when one is on (display.ts): a press on the black border outside the curved picture is no game click; a move or release there
    // goes to the nearest edge pixel so a drag still ends
    const c = crt.curvature, rect = crt.shown.getBoundingClientRect();
    const p = c > 0 ? toSurfaceCurved(rect, ev.clientX, ev.clientY, canvas.width, canvas.height, c, type !== 'down') : toSurface(rect, ev.clientX, ev.clientY, canvas.width, canvas.height);
    if (p) host.pointer({ type, x: p.x, y: p.y, button: buttonName(ev.button), ...(ev.pointerType === 'touch' || ev.pointerType === 'pen' ? { touch: true } : {}), ...mods(ev) });
    // preventDefault keeps the focus where it was: a volume slider, the slot name or a button would go on taking the game's keys, so drop it here
    if (type === 'down') { ev.preventDefault(); const a = document.activeElement; if (a instanceof HTMLElement && holdsKeys(a.tagName)) a.blur(); }
  };
  screen.addEventListener('pointerdown', ptr('down')); screen.addEventListener('pointerup', ptr('up')); screen.addEventListener('pointermove', ptr('move'));   // views that draw a pointer (Black Crypt's cursor item) follow it; the rest ignore 'move'
  // a touch the browser takes away (a second finger, a system gesture) ends the press off the picture: no region is clicked and a drag drops nowhere
  screen.addEventListener('pointercancel', ev => host.pointer({ type: 'up', x: -1, y: -1, button: 'left', ...mods(ev) }));
  screen.addEventListener('contextmenu', ev => ev.preventDefault());   // right button is a game button (Black Crypt: inventory / back)
  const blur = () => s.loop.releaseAll();
  window.addEventListener('keydown', down); window.addEventListener('keyup', up); window.addEventListener('blur', blur);
  // the title's own switches (registry.ts `ViewSurface.switches`): rebuilt only when what they say changes; a press gives the keys straight back to the game
  let switchesShown = '';
  const showSwitches = () => {
    const list = host.switches(), now = JSON.stringify(list);
    if (now === switchesShown) return;
    switchesShown = now; switchRow.hidden = !list.length;
    switchRow.replaceChildren(...list.map(w => {
      const b = el('button', { textContent: w.label, title: w.tip ?? '' });
      b.setAttribute('aria-pressed', String(w.on));
      b.onclick = () => { b.blur(); host.toggle(w.id); };
      return b;
    }));
    fitPicture();
  };
  let last = performance.now();
  const frame = (now: number) => {
    if (session !== s) { host.dispose(); crt.dispose(); audio.stop(); ro?.disconnect(); window.removeEventListener('resize', fitPicture); window.removeEventListener('keydown', down); window.removeEventListener('keyup', up); window.removeEventListener('blur', blur); return; }
    const dt = now - last; const n = s.update(dt); last = now;
    host.frame(dt, n);
    showSwitches();
    const none = !debugViewsOn(store) || panelEmpty(side); if (sideBox.hidden !== none) sideBox.hidden = none;
    crt.render(cssSize.width, cssSize.height, window.devicePixelRatio || 1);   // every frame the view may have drawn (no-op while the display is off)
    if (host.error) viewNote.textContent = `3D view unavailable (text HUD only): ${host.error}`;
    if (n) { hud.textContent = s.hudLines().join('\n'); log.textContent = s.logLines.slice(-60).join('\n'); log.scrollTop = log.scrollHeight; renderSlots(); }
    else if (!hud.textContent) hud.textContent = s.hudLines().join('\n');
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);
}

async function detect(): Promise<DetectionReport | null> {
  try { return await detectAll(source, registry.all()); } catch (e) { launcher(null, (e as Error).message); return null; }
}

void (async () => {
  root.append(el('p', { textContent: 'Looking for your game files...' }));
  const rep = await detect(); if (!rep) return;
  const want = new URLSearchParams(location.search).get('launch');
  const f = want ? rep.found.find(x => x.entry.id === want) : undefined;
  if (f) void start(f); else launcher(rep);
})();
