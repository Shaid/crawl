/**
 * Black Crypt's in-shell 3D view: the walker's `BlackCryptView` (loaded by `tools/walker/bc-loader.ts`, the same stack as the walker page's `?play=1`) with the engine's live
 * scene attached (`createBcLive`: monsters, doors, floor items, hit effects), driven from `BcEngine.view()` every frame, plus the game's own input model (`ui.ts`): the shell's
 * raw pointer and key events go through the region lists, the per-frame hotspots of what was drawn and the dispatcher, and come out as engine commands. Imported lazily by
 * the entry's `viewFactory`, so the shell's registry does not pull the walker in until a game starts. Around the viewport the adventure-screen panel (`panel.ts`, painted
 * by `panel-canvas.ts` from the generated `adventure-ui` assets) is drawn from the same View and the input state words, after the walker has drawn.
 */
import { BcEngine, TICK_MS, endingSaveState, type BcState, type BcView } from './engine';
import { createBcLive, drawnHotspots, type BcLive } from './live-play';
import { BcUi, GAME_KEYS, type UiOut } from './ui';
import { loadBlackCryptView } from '../../walker/bc-loader';
import { createWalkerSurface } from '../../remake/walker-surface';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { BlackCryptView } from '../../walker/games';
import { fetchRegionLists } from './shell-entry';
import { fetchDoorAnim } from './door-anim';
import { PanelPainter } from './panel-canvas';
import { panelOps, iconFrame, type DrawOp } from './panel';
import { banner, plaqueOps, inDialogBox, type MessageText } from './messages';
import { scrollMenuOps } from './scroll-menu';
import { pickerOps, mapOps, type PickerText } from './picker-screen';
import { loadBcBank, voicesFor, voiceFor, slideMarker, type BcBank } from './sound';
import { SoundRules, type SoundTables } from '../rules-sound';
import type { Voice } from '../../remake/audio';
import { EndingScreen } from './ending-view';
import { FxPlayer, gemFrames, flightFrames, flightOps, flightItem, runeOps, type EffectsJson } from './feedback-view';
import { renderBusy } from '../rules-rune';

export async function createBcView(ctx: ViewContext): Promise<ViewSurface> {
  const [groups, lists, doorAnim] = await Promise.all([
    (async () => ((await (await fetch(`${ctx.assetBase}/data/monster-names.json`)).json()) as { groups: Parameters<typeof createBcLive>[0]['groups'] }).groups)(),
    fetchRegionLists(ctx.assetBase),
    fetchDoorAnim(ctx.assetBase),
  ]);
  const poseOf = (v: BcView) => ({ level: v.map, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 });
  let live: BcLive | null = null, gv: BlackCryptView | null = null;
  const ui = new BcUi({ lists, tickMs: TICK_MS });
  if (!lists) ctx.setStatus('input: region tables not generated (npm run build-assets); only the view hotspots are clickable');
  const painter = await PanelPainter.load(ctx.assetBase, lists);
  if (lists && !painter) ctx.setStatus('panel: adventure-screen art not generated (python3 scripts/extract_adventure_ui.py); viewport only');
  const g2d = ctx.canvas.getContext('2d')!;
  // the user's own message / plaque text (asset pipeline `messages.json`); without it the dialogs and the message line are silent
  const texts: MessageText | null = await fetch(`${ctx.assetBase}/data/messages.json`).then(r => (r.ok ? (r.json() as Promise<MessageText>) : null)).catch(() => null);
  let pt: { x: number; y: number } | null = null;
  let readerSeen: unknown = null, readerSince = 0;
  // the picker's prompt offsets (rules-tables.json `picker`, the user's S_1 / S_2)
  // BCSPEED.EFF's groups (asset pipeline, the user's bcdfa): the glyph's rune (game-rules 27)
  const effects: EffectsJson | null = await fetch(`${ctx.assetBase}/data/bcspeed-effects.json`).then(r => (r.ok ? (r.json() as Promise<EffectsJson>) : null)).catch(() => null);
  const pickerText: PickerText | null = await fetch(`${ctx.assetBase}/data/rules-tables.json`).then(r => (r.ok ? r.json() : null)).then(j => (j?.picker ?? null) as PickerText | null).catch(() => null);   // the scroll menu's open time (the unroll runs in real time, scroll-menu.ts)   // the pointer in surface pixels (moves and clicks)
  // sound (sound.ts): the user's own banks, the level bank reloaded on a map change; without the shell audio service or the assets the view is silent
  const audio = ctx.audio ?? null;
  const tables = audio ? await fetch(`${ctx.assetBase}/data/rules-tables.json`).then(r => (r.ok ? r.json() : null)).then(j => (j?.sound ?? null) as SoundTables | null).catch(() => null) : null;
  const soundRules = tables ? new SoundRules(tables) : null;
  let bank: BcBank | null = null, fxBytes: Uint8Array | null = null, bankFor = 0;
  const wantBank = (level: number) => { if (!audio || bankFor === level) return; bankFor = level; void loadBcBank(ctx.assetBase, level, fxBytes).then(r => { if (r && bankFor === level) { bank = r.bank; fxBytes = r.fx; } }); };
  let pendingAfterSlide: Voice[] = [], slideSeen: unknown = null, slideStep = -1;
  const region = () => audio?.region ?? 'PAL';
  const sound = (f: { events: readonly unknown[] }) => {
    if (!audio || !bank) return;
    const { now, afterSlide } = voicesFor(f.events, bank, region());
    for (const v of now) audio.play(v);
    if (afterSlide.length) { if (live?.animating) pendingAfterSlide.push(...afterSlide); else for (const v of afterSlide) audio.play(v); }
  };
  // the slide's marker sound at its script step (door-anim.ts soundAt) and the click's second sound once the slide is over
  const slideSound = () => {
    if (!audio || !bank) return;
    const s = live?.slide ?? null;
    if (s !== slideSeen) { slideSeen = s; slideStep = -1; }
    if (s && !s.done && soundRules) {
      const i = s.index;
      if (i !== slideStep) { for (let k = slideStep + 1; k <= i; k++) if (s.soundAt.includes(k)) for (const r of slideMarker(soundRules)) audio.play(voiceFor(bank, r, region(), 0, 'slide marker sample 2')); slideStep = i; }
    }
    if (!live?.animating && pendingAfterSlide.length) { for (const v of pendingAfterSlide) audio.play(v); pendingAfterSlide = []; }
  };
  const view = () => BcEngine.view(ctx.state() as BcState);
  // the game's blocking feedback animations (feedback-view.ts, game-rules 25): the gem slide on the options toggle, the flight of a shot / thrown item; input is dropped meanwhile
  let gem: FxPlayer | null = null, fly: FxPlayer | null = null, optionsSeen: number | null = null;
  let fxSlow = 1;   // `?debug=1`: __bcShell.slowFx(n) stretches the feedback frames n times (screenshots)
  const blankMs = () => (audio?.region === 'NTSC' ? 1000 / 60 : 20) * fxSlow;
  const fxBusy = () => !!(gem && !gem.done) || !!(fly && !fly.done);
  // the ending (game-rules 24 / 26): once FORCEHAMMER has set A4+0x1E88 = 3 the picture is BlackCrypt's menu screen (the warning page, the save-slot menu: a slot choice goes to
  // the shell's save slots as "game <letter>", the world before the ending), then the epilogue overlay from the user's bcdfu / bcdfv (ending-view.ts)
  let ending: EndingScreen | null = null;
  const startEnding = (v: BcView) => new EndingScreen({
    fetchBytes: async n => { const r = await fetch(`/data/blackcrypt/amiga/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; },
    texts, region: audio?.region === 'NTSC' ? 'NTSC' : 'PAL', status: ctx.setStatus,
    save: ctx.saveSlot ? letter => { ctx.saveSlot!(`game ${letter}`, endingSaveState(ctx.state() as BcState)); return `saved as game ${letter} (the shell's save slots): load it to play on`; } : undefined,
    line: painter?.mono && texts ? (c, text, x, y) => painter.banner(c, { text, ink: texts.ink[1] ?? texts.ink[0], x, y }) : undefined,
  }, v.victoryText);
  // `?debug=1`: the session state and the ending on window.__bcShell for headless checks (as browser.ts's __bc)
  if (new URLSearchParams(globalThis.location?.search ?? '').get('debug') === '1') (globalThis as unknown as { __bcShell: unknown }).__bcShell = {
    state: () => ctx.state(), ending: () => ending, slowFx: (n: number) => { fxSlow = n; },
    // play a flight as the `flight` UI note would (feedback-view.ts): item = { kind } or { gfx }
    flight: (item: { kind: 0 | 1 } | { gfx: number }, depth: number, side: number) => { const fx = painter?.layout.fx; if (fx) fly = new FxPlayer(flightFrames(fx, item, depth, side), blankMs()); },
  };
  const drawn = () => (gv ? drawnHotspots(gv.items, gv.banks, gv.currentTick) : []);
  // the dispatcher's own requests (the key gate's busy beep, sfx 0): PlaySfx not positional, at once (not on an engine tick)
  const uiSound = (ids: readonly number[]) => {
    if (!audio || !bank || !soundRules || !ids.length) return;
    const st = { px: 0, py: 0, facing: 0, rest: view().rest, cell: () => 0 };
    for (const id of ids) for (const r of soundRules.playSfx(st, id, 0, 0, 0)) audio.play(voiceFor(bank, r, region(), 0, `sfx ${id} key gate`));
  };
  const apply = (o: UiOut | null) => { if (!o) return; uiSound(o.sfx); for (const c of o.cmds) ctx.command(c); if (o.notes.length) ctx.setStatus(o.notes.join(' / ')); };
  const surf = await createWalkerSurface(ctx, poseOf(view()), {
    poseOf,
    load: (level, pose) => loadBlackCryptView(ctx.assetBase, level, pose, { play: true, onInteract: ctx.setStatus }),
    attach(g) {
      const v = g as BlackCryptView; gv = v;
      // no onCommand: clicks are routed by ui.ts (the package's own pick still runs on the canvas click and is ignored)
      live = createBcLive({ state: () => ctx.state() as BcState, banks: v.banks, groups, getPose: () => v.pose, doorAnim });
      v.setLive(live);
      return (_view, f) => {
        // the door slide runs in real time (one script step per PAL vblank) whether or not an engine tick ran; ticks keep running meanwhile (presentation only)
        if (live!.advance(f.dtMs)) v.refreshLive();
        if (f.ticks) { live!.feed(f.events as Parameters<BcLive['feed']>[0]); for (let i = 0; i < f.ticks; i++) live!.tick(); v.refreshLive(); }
      };
    },
  });
  return {
    render(v, f) {
      if ((v as BcView).won) { if (!ending) { audio?.stop(); ending = startEnding(v as BcView); } ending.draw(g2d, f.dtMs); return; }
      apply(ui.advance(f.dtMs, v as BcView)); surf.render(v, f);
      wantBank((v as BcView).map); if (f.ticks) sound(f); slideSound();
      const fx = painter?.layout.fx ?? null;
      if (fx && f.ticks) for (const e of f.events as { what: string; kind?: unknown; gfx?: unknown; depth?: unknown; side?: unknown }[]) {
        if (e.what === 'flight') fly = new FxPlayer(flightFrames(fx, flightItem(e), Number(e.depth), Number(e.side)), blankMs());
      }
      const flyFrame = fly ? fly.advance(f.dtMs) : null; if (fly?.done) fly = null;
      if (painter) {
        ui.sync(v as BcView);
        const ps = ui.panelState();
        // the options toggle runs the gem slide +0x23D4E(new flag) before the panel shows the other pad; skull state as the panel draws it
        if (fx && optionsSeen !== null && ps.options !== optionsSeen && ps.mode === 1) gem = new FxPlayer(gemFrames(fx, ps.options ? 1 : 0, (v as BcView).compass ? (v as BcView).pose.facing & 3 : 4), blankMs());
        optionsSeen = ps.options;
        const gemFrame = gem ? gem.advance(f.dtMs) : null; if (gem?.done) gem = null;
        // the view redraw +0x2D46 (game-rules 27): it clears the busy word A4+0x1A1A, and the structure drawer sets it to a hidden glyph one square ahead and draws the
        // glyph's rune; the remake redraws the view every frame of the adventure screen, so the word is rewritten here (into the game state: the key gate reads it)
        let rune: DrawOp[] = [];
        if (ps.mode === 1 || ps.mode === 10) {
          const a = (ctx.state() as BcState).sim.a;
          const r = a.w(0x1e5e) ? renderBusy(a) : { busy: 0, runes: [] };
          if (a.w(0x1a1a) !== r.busy) a.setW(0x1a1a, r.busy);
          rune = runeOps(effects, r.runes);
        }
        let ops = [...rune, ...panelOps(v as BcView, { ...ps, gemFrame, hideHits: !!flyFrame }, painter.layout, painter.spellNames)];
        if (fx && flyFrame) ops = [...flightOps(fx, flyFrame), ...ops];
        if (texts && (v as BcView).plaque) ops = [...ops.filter(o => !inDialogBox(o)), ...plaqueOps(v as BcView, texts)];
        const rd = (v as BcView).reader, rk = rd ? `${rd.char}:${rd.item}` : null;
        if (rk !== readerSeen) { readerSeen = rk; readerSince = performance.now(); }
        if (rd) ops = [...ops, ...scrollMenuOps(v as BcView, painter.layout, texts, performance.now() - readerSince)];
        const pk = (v as BcView).picker;
        if (pk?.kind === 'char' && lists) ops = [...ops, ...pickerOps(v as BcView, painter.layout, lists.mode4, texts, pickerText)];
        if (pk?.kind === 'map') ops = mapOps(v as BcView);
        // the cursor item: the game uses the item's 24x24 icon as the mouse pointer (hyp: drawn centred on the pointer; the original's hotspot is not traced)
        const cg = (v as BcView).cursorGfx;
        if (cg && pt && painter.layout.ui) ops.push({ k: 'sprite', atlas: 'items', frame: iconFrame(painter.layout.ui, cg), x: pt.x - 12, y: pt.y - 12 });
        painter.paint(g2d, ops, { clear: true, gradient: (ui.st.mode === 1 || ui.st.mode === 10) && (v as BcView).picker?.kind !== 'map' });
        const bn = texts ? banner(v as BcView, texts) : null;
        if (bn) painter.banner(g2d, bn);
      }
    },
    pointer(e) {
      if (ending) { if (e.type !== 'move' && e.button !== 'middle') ending.button(e.type === 'down', e.x, e.y, e.button === 'right' ? 'right' : 'left'); return; }
      pt = { x: e.x, y: e.y };
      if (e.type !== 'down' || e.button === 'middle') return;
      if (live?.animating || fxBusy()) return;   // the game is inside the door click / the gem slide / the flight while they play (no input is read); dropped, not queued (hyp)
      apply(ui.pointer(e.x, e.y, e.button, view(), drawn()));
    },
    key(e) {
      if (ending) return GAME_KEYS.has(e.code);   // the epilogue reads only the mouse buttons (+0xEEA)
      if (e.type === 'up') return GAME_KEYS.has(e.code);
      if (live?.animating || fxBusy()) return GAME_KEYS.has(e.code);
      const o = ui.key(e.code, view(), e.repeat); apply(o); return o !== null;
    },
    pick: (x, y) => ui.pick(x, y, drawn()),
    dispose() { surf.dispose(); audio?.stop(); },
  };
}
