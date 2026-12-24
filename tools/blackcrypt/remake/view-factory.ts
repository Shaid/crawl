/**
 * Black Crypt's in-shell 3D view: the walker's `BlackCryptView` (loaded by `tools/walker/bc-loader.ts`, the same stack as the walker page's `?play=1`) with the engine's live
 * scene attached (`createBcLive`: monsters, doors, floor items, hit effects), driven from `BcEngine.view()` every frame, plus the game's own input model (`ui.ts`): the shell's
 * raw pointer and key events go through the region lists, the per-frame hotspots of what was drawn and the dispatcher, and come out as engine commands. Imported lazily by
 * the entry's `viewFactory`, so the shell's registry does not pull the walker in until a game starts. Around the viewport the adventure-screen panel (`panel.ts`, painted
 * by `panel-canvas.ts` from the generated `adventure-ui` assets) is drawn from the same View and the input state words, after the walker has drawn.
 */
import { BcEngine, TICK_MS, endingSaveState, isFresh, type BcState, type BcView } from './engine';
import { createBcLive, drawnHotspots, type BcLive, type MonsterViewData, type MonsterGhost, type SpecialPanels, type WallPieceArt } from './live-play';
import { BcUi, type UiOut } from './ui';
import { AMIGA_RAW } from '../rules-input';
import { FrontScreen, loadIntroFiles, effectiveConfig, configFile } from './front-view';
import { parseConfig } from './config-menu';
import { loadBlackCryptView } from '../../walker/bc-loader';
import { createWalkerSurface } from '../../remake/walker-surface';
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { BlackCryptView } from '../../walker/games';
import { fetchRegionLists } from './shell-entry';
import { fetchDoorAnim } from './door-anim';
import { PanelPainter } from './panel-canvas';
import { panelOps, iconFrame, type DrawOp } from './panel';
import { banner, plaqueOps, plateOps, inDialogBox, type MessageText } from './messages';
import { scrollMenuOps } from './scroll-menu';
import { pickerOps, mapOps, type PickerText } from './picker-screen';
import { loadBcBank, voicesFor, voiceFor, slideMarker, type BcBank } from './sound';
import { SoundRules, type SoundTables } from '../rules-sound';
import type { Voice } from '../../remake/audio';
import { EndingScreen } from './ending-view';
import { FxPlayer, gemFrames, flightFrames, flightOps, flightItem, runeOps, type EffectsJson } from './feedback-view';
import { renderBusy } from '../rules-rune';
import { fieldsInView, fieldFrame, type FieldTables } from '../rules-field';
import { viewCleared, type FloorItemTables } from '../rules-flooritem';
import { wipeMode, revealSteps, stepsShown, wipeBlanks, composeWipe, type WipeTables, type WipeMode } from '../rules-wipe';
import { shrinkPlan, shrinkShown, shrinkBlanks, shrinkSchedule, type ShrinkPlan, type ShrinkSchedule, type MonsterFxTables } from '../rules-monsterfx';
import { drawShrinkStep } from './monsterfx-view';
import { GameMenuScreen, loadMenuFiles, type MenuFiles, type GameMenuHooks } from './game-menu-view';
import { BcGameSource } from './game-view';
import type { AdvUiWithInv } from './panel-screens';
import { createBcEnhancedView, type BcOriginalSurface } from './enhanced-view';
import { wantsAssist } from '../../remake-ui/kit/assist';
import { WalkedMap } from '../../remake-ui/assist-map';
import { setLoadIntro, takeLoadIntro, type GameMenuTables, type LoadIntro } from './game-menu';

/** the intro plays once per page load (a later New game starts at the main menu) */
let introShown = false;

/** Black Crypt in the shell: the original screen, with the optional shared inventory and map over it (`enhanced-view.ts`; off by default) */
export const createBcView = (ctx: ViewContext): Promise<ViewSurface> => createBcEnhancedView(ctx, createBcOriginalSurface);

/** the original-mode surface on `ctx.canvas`, with what the optional shared screens need of it */
export async function createBcOriginalSurface(ctx: ViewContext): Promise<BcOriginalSurface> {
  const [groups, lists, doorAnim] = await Promise.all([
    (async () => ((await (await fetch(`${ctx.assetBase}/data/monster-names.json`)).json()) as { groups: Parameters<typeof createBcLive>[0]['groups'] }).groups)(),
    fetchRegionLists(ctx.assetBase),
    fetchDoorAnim(ctx.assetBase),
  ]);
  const poseOf = (v: BcView) => ({ level: v.map, x: v.pose.x, y: v.pose.y, facing: v.pose.facing as 0 | 1 | 2 | 3 });
  let live: BcLive | null = null, gv: BlackCryptView | null = null;
  // the retail bytes the dev server's /data/ middleware serves (BlackCrypt, Configuration.Dat, bcdfq / bcdfr, bcdfu / bcdfv)
  const fetchData = async (n: string) => { const r = await fetch(`/data/blackcrypt/amiga/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; };
  // the configuration the game runs with (game-rules 31.4): the configuration menu's saved bytes (the shell's per-title store), else the user's Configuration.Dat
  const cfgFile = await fetchData('configuration.dat').then(c => c ?? fetchData('Configuration.Dat')).catch(() => null);
  const config = effectiveConfig(ctx.store, cfgFile);
  const ui = new BcUi({ lists, tickMs: TICK_MS, keys: [...config.subarray(0, 6)] });
  const applyConfig = (b: Uint8Array) => { config.set(b.subarray(0, 8)); ui.st.keys = [...config.subarray(0, 6)]; };
  if (!lists) ctx.setStatus('input: region tables not generated (npm run build-assets); only the view hotspots are clickable');
  const painter = await PanelPainter.load(ctx.assetBase, lists);
  if (lists && !painter) ctx.setStatus('panel: adventure-screen art not generated (python3 scripts/extract_adventure_ui.py); viewport only');
  const g2d = ctx.canvas.getContext('2d')!;
  // the user's own message / plaque text (asset pipeline `messages.json`); without it the dialogs and the message line are silent
  const texts: MessageText | null = await fetch(`${ctx.assetBase}/data/messages.json`).then(r => (r.ok ? (r.json() as Promise<MessageText>) : null)).catch(() => null);
  let pt: { x: number; y: number } | null = null;
  const ptHist: { t: number; x: number; y: number }[] = [];   // pointer positions by time: the trailing cursor item (byte 7 clear)
  let readerSeen: unknown = null, readerSince = 0;
  // the picker's prompt offsets (rules-tables.json `picker`, the user's S_1 / S_2)
  // BCSPEED.EFF's groups (asset pipeline, the user's bcdfa): the glyph's rune (game-rules 27)
  const effects: EffectsJson | null = await fetch(`${ctx.assetBase}/data/bcspeed-effects.json`).then(r => (r.ok ? (r.json() as Promise<EffectsJson>) : null)).catch(() => null);
  const rulesTables: { picker?: PickerText; gameMenu?: GameMenuTables | null; field?: FieldTables | null; floorItem?: FloorItemTables | null; wipe?: WipeTables | null; monsterView?: MonsterViewData | null; monsterFx?: MonsterFxTables | null; wallPiece?: WallPieceArt['tables'] | null } | null = await fetch(`${ctx.assetBase}/data/rules-tables.json`).then(r => (r.ok ? r.json() : null)).catch(() => null);
  const pickerText: PickerText | null = rulesTables?.picker ?? null;
  // the magic field / teleporter drawer (game-rules 29): piece table, copper band and colour cycle from the user's S_1
  const fieldT: FieldTables | null = rulesTables?.field ?? null;
  let blanks = 0;   // vertical blanks so far: the field's colour cycle steps once per blank (+0x1ECC2)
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
  let qualBits = 0;   // the shift keys held (bcdfp's qualifier bits 0 / 1)
  const blankMs = () => (audio?.region === 'NTSC' ? 1000 / 60 : 20) * fxSlow;
  // the view wipe (game-rules 33.6, rules-wipe.ts): MoveParty's darkness transition (+0x237E0, d0 = 0) and the teleporter dissolve (+0x237CE): the picture shown before the step
  // dissolves into the new one over 2 blanks per step; the game is inside MoveParty meanwhile, so input is dropped (the remake's ticks run on: presentation only, hyp)
  const wipeT: WipeTables | null = rulesTables?.wipe ?? null;
  const revealOf = new Map<WipeMode, Int16Array>();
  // the other callers (game-rules 34.6) queue: the death routine's two fast wipes (the first to the dying monster's grey copy, `ghost`), the action executor's op 0x1E (a wipe
  // to black, then one to the new square), TELEPORT, a monster opening a door in sight, the door click without a slide
  // DISMISS's shrink (game-rules 35.1, rules-monsterfx.ts / monsterfx-view.ts) goes through the same queue: one step per blank over the view without the monster
  // `hide`: VM op 0x0A's first wipe (game-rules 35.6, code): the game redraws with the monster unlinked from both squares and dissolves to that picture, then links it and
  // wipes again; the remake leaves the monster out of the picture while the first wipe plays, so the two wipes show old -> empty -> new as the game's do
  type WipeReq = { mode: WipeMode; black: boolean; ghost: MonsterGhost | null; hide?: number | null; shrink?: { plan: ShrinkPlan; map: number; sched: ShrinkSchedule } };
  let wipe: { mode: WipeMode; steps: Int16Array; blanks: number; old: ImageData; black: boolean; ghost: boolean; shrink?: { plan: ShrinkPlan; map: number; sched: ShrinkSchedule } } | null = null, lastView: ImageData | null = null;
  const fxT: MonsterFxTables | null = rulesTables?.monsterFx ?? null;
  const panels: SpecialPanels | null = await fetch(`${ctx.assetBase}/data/special-panels.json`).then(r => (r.ok ? (r.json() as Promise<SpecialPanels>) : null)).catch(() => null);
  const wipeQueue: WipeReq[] = [];
  const blackView = () => { const im = new ImageData(208, 140); for (let i = 3; i < im.data.length; i += 4) im.data[i] = 255; return im; };   // colour 0 (+0x230A0(0)) is black
  const startWipe = (r: WipeReq, old: ImageData) => {
    if (!revealOf.has(r.mode)) revealOf.set(r.mode, revealSteps(r.mode));
    wipe = { mode: r.mode, steps: revealOf.get(r.mode)!, blanks: 0, old, black: r.black, ghost: !!r.ghost || r.hide != null, shrink: r.shrink };
    if (r.ghost && live) { live.ghosts = [r.ghost]; gv?.refreshLive(); }
    if (r.hide != null && live) { live.hidden = [r.hide]; gv?.refreshLive(); }
  };
  const fxBusy = () => !!(gem && !gem.done) || !!(fly && !fly.done) || !!wipe || wipeQueue.length > 0;
  // the ending (game-rules 24 / 26): once FORCEHAMMER has set A4+0x1E88 = 3 the picture is BlackCrypt's menu screen (the warning page, the save-slot menu: a slot choice goes to
  // the shell's save slots as "game <letter>", the world before the ending), then the epilogue overlay from the user's bcdfu / bcdfv (ending-view.ts)
  let ending: EndingScreen | null = null;
  const startEnding = (v: BcView) => new EndingScreen({
    fetchBytes: async n => { const r = await fetch(`/data/blackcrypt/amiga/${n}`); return r.ok ? new Uint8Array(await r.arrayBuffer()) : null; },
    texts, region: audio?.region === 'NTSC' ? 'NTSC' : 'PAL', status: ctx.setStatus, audio,
    save: ctx.saveSlot ? letter => { ctx.saveSlot!(`game ${letter}`, endingSaveState(ctx.state() as BcState)); return `saved as game ${letter} (the shell's save slots): load it to play on`; } : undefined,
    line: painter?.mono && texts ? (c, text, x, y) => painter.banner(c, { text, ink: texts.ink[1] ?? texts.ink[0], x, y }) : undefined,
    onOver: () => openFront(false, true),
  }, v.victoryText);
  // the game menu (game-rules 28): Esc / region 0x5B (A4+0x1E88 = 1) or the whole party dead (2) hand the picture to BlackCrypt's menu screen and the game function's menu
  // loop; a save goes to the shell slot "game <letter>", a load loads it (the session then runs it and this view is rebuilt: the page after the load is the new view's)
  const menuFiles: Promise<MenuFiles | null> = loadMenuFiles(fetchData);
  const gmTables: GameMenuTables | null = rulesTables?.gameMenu ?? null;
  let gm: GameMenuScreen | null = null, gmOver: string | null = null, deadMenu = false;
  const st0 = () => ctx.state() as BcState;
  // what BlackCrypt's menu screen asks of the shell: save / load a slot "game <letter>", the configuration file, the status line (the game menu and the start-up share them)
  const fileOps = configFile(ctx.store, cfgFile);
  const menuHooks = (files: MenuFiles): GameMenuHooks => {
    const def = parseConfig(files.exe);
    return {
      save: (letter, fresh, party) => {
        if (!ctx.saveSlot) { ctx.setStatus(`game ${letter}: no save slots in this front end`); return 1; }
        // a new party (bcdfp's save after its creation screen): a new game in the user's world with the party created (the default one without bcdfp / bcdfo)
        if (fresh) ctx.saveSlot(`game ${letter}`, BcEngine.newGame(st0().world, (Date.now() >>> 0), party ? { party } : {}), true);
        else ctx.saveSlot(`game ${letter}`);
        ctx.setStatus(`saved as game ${letter} (the shell's save slots)`); return 0;
      },
      load: async (letter, page, delay, work, fl) => {
        if (!ctx.loadSlot) return 1;
        const old = ctx.state();
        if (!(await ctx.loadSlot(`game ${letter}`))) return 1;
        const ns = ctx.state() as BcState; if (ns === old) return 1;
        // the game function goes on with the loaded world: A4+0x1EB0 is not saved (it stays as it was), the page and Delay come before the main loop (+0xD4C0..+0xD4F6)
        ns.sim.a.setW(0x1e88, 1); if (ns.sim.a.w(0x1eb0) !== fl.eb0) ns.sim.a.setW(0x1eb0, fl.eb0);
        setLoadIntro(ns, { page, delay, work, eb0: fl.eb0 });
        return 0;
      },
      status: ctx.setStatus,
      creation: 'character creation: bcdfp or bcdfo not found, the new party is the default one (the four class templates); choose where to save it',
      config: def ? {
        def, bytes: config,
        write: b => { const r = fileOps.write(b); if (r.open) applyConfig(b); else ctx.setStatus('configuration: no settings storage in this front end'); return r; },
        read: () => { const r = fileOps.read(); if (r.open && r.bytes) applyConfig(r.bytes); return r; },
      } : undefined,
    };
  };
  const openGameMenu = (mode: { kind: 'menu'; exit: 1 | 2 } | { kind: 'intro'; intro: LoadIntro }) => {
    void menuFiles.then(files => {
      if (!files || !gmTables) {
        ctx.setStatus('game menu: BlackCrypt or the rules tables not found (npm run build-assets): use the shell\'s save slots; the game plays on');
        if (mode.kind === 'menu' && mode.exit === 1) ctx.command({ kind: 'resume' });
        if (mode.kind === 'intro') ctx.command({ kind: 'resume' });
        return;
      }
      gm = new GameMenuScreen(files, gmTables, texts, mode.kind === 'menu' ? { ...mode, eb0: st0().sim.a.w(0x1eb0) } : mode, menuHooks(files), blankMs());
    });
  };
  const closeGameMenu = () => {
    const g = gm; if (!g?.end) return;
    gm = null;
    const a = st0().sim.a;
    switch (g.end.kind) {
      case 'play':   // A4+0x1E88 = 0, A4+0x1E72 = 1 (the options panel, its region list A4-0x76DE): no gem slide, the display set-up redraws it
        if (a.w(0x1eb0) !== g.flow.eb0) a.setW(0x1eb0, g.flow.eb0); ui.st.options = 1; optionsSeen = 1; ctx.command({ kind: 'resume' }); break;
      case 'loaded': break;   // the session runs the loaded game; this view is about to be rebuilt
      case 'quit': gmOver = 'BlackCrypt quits to AmigaDOS (message 0): in the remake, back to the launcher or load a slot'; ctx.setStatus(gmOver); break;
      case 'newParty': gmOver = 'BlackCrypt runs the character creation overlay (message 1, bcdfp): use the shell\'s New game'; ctx.setStatus(gmOver); break;
    }
  };
  // BlackCrypt's start-up (game-rules 31): a new game (the session's first, or the shell's New game) starts at the intro and the main menu, the world held meanwhile
  // (A4+0x1E88 = 1: the tick only takes `resume`) as BlackCrypt has not started the game task yet. `?intro=0` goes straight into play (the old behaviour, the walker hook's);
  // `?intro=menu` shows the main menu without the intro; the intro plays once per page load, a later New game shows the main menu.
  let front: FrontScreen | null = null;
  const introParam = new URLSearchParams(globalThis.location?.search ?? '').get('intro');
  const loadIntro = takeLoadIntro(ctx.state());
  if (loadIntro) openGameMenu({ kind: 'intro', intro: loadIntro });
  let frontPending = false;
  // the main menu after the ending (the epilogue returns to BlackCrypt, which shows LAB_001C, code): the won world stays stopped (A4+0x1E88 = 3), only a load or a new party leaves it
  let frontAfterEnding = false;
  const openFront = (wantIntro: boolean, afterEnding: boolean) => {
    frontPending = true; frontAfterEnding = afterEnding;
    void Promise.all([menuFiles, wantIntro ? loadIntroFiles(fetchData) : Promise.resolve(null)]).then(([files, intro]) => {
      frontPending = false;
      if (!files || !gmTables) {
        if (afterEnding) { gmOver = 'the end: BlackCrypt or the rules tables not found (npm run build-assets), no main menu: back to the launcher or load a slot'; ctx.setStatus(gmOver); return; }
        ctx.setStatus('start-up: BlackCrypt or the rules tables not found (npm run build-assets): straight into the game'); ctx.command({ kind: 'resume' }); return;
      }
      if (wantIntro && !intro) ctx.setStatus('intro: bcdfq / bcdfr not found or not recognised: the main menu');
      if (intro) introShown = true;
      front = new FrontScreen({ menu: files, tables: gmTables, texts, intro, region: audio?.region === 'NTSC' ? 'NTSC' : 'PAL', audio, hooks: menuHooks(files), canvas: ctx.canvas });
    });
  };
  if (!loadIntro && isFresh(ctx.state()) && introParam !== '0') {
    st0().sim.a.setW(0x1e88, 1);
    openFront(!introShown && introParam !== 'menu', false);
  }
  const closeFront = () => {
    const fr = front; if (!fr?.end) return;
    front = null; fr.dispose();
    if (fr.end.kind === 'quit') { gmOver = 'BlackCrypt quits to AmigaDOS: in the remake, back to the launcher or load a slot'; ctx.setStatus(gmOver); }
    else if (fr.end.kind !== 'loaded') { if (frontAfterEnding) { gmOver = 'the end'; ctx.setStatus(gmOver); } else ctx.command({ kind: 'resume' }); }
  };
  // `?debug=1`: the session state and the ending on window.__bcShell for headless checks (as browser.ts's __bc)
  if (new URLSearchParams(globalThis.location?.search ?? '').get('debug') === '1') (globalThis as unknown as { __bcShell: unknown }).__bcShell = {
    state: () => ctx.state(), ending: () => ending, gameMenu: () => gm, front: () => front, config: () => [...config], slowFx: (n: number) => { fxSlow = n; },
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
  const apply = (o: UiOut | null) => {
    if (!o) return; uiSound(o.sfx); for (const c of o.cmds) ctx.command(c); if (o.notes.length) ctx.setStatus(o.notes.join(' / '));
    if (o.gameMenu === 1 && !gm) openGameMenu({ kind: 'menu', exit: 1 });
  };
  /** the game is inside the door click / the gem slide / the flight / a wipe while they play (no input is read); dropped, not queued (hyp) */
  const inputDropped = () => !!live?.animating || fxBusy();
  // the common game view of this session (game-view.ts): a shared screen's presses go through the same dispatcher, gate and `apply` as the clicks below
  const itemNames = await fetch(`${ctx.assetBase}/data/item-names.json`).then(r => (r.ok ? (r.json() as Promise<{ catalog?: { gfxNumber: number; names: string[] }[] }>) : null)).catch(() => null);
  const game = new BcGameSource({
    state: () => ctx.state() as BcState, ui, drawn: () => drawn(), send: o => apply(o), busy: inputDropped, assist: wantsAssist(ctx), walked: new WalkedMap(ctx.store, ctx.gameId?.()),
    screen: () => (front || frontPending ? 'front' : ending || view().won ? 'ending' : gm || gmOver ? 'game-menu' : null),
    art: { ui: (painter?.layout.ui as AdvUiWithInv | undefined) ?? null, automap: !!painter?.hasSheet('automap'), texts, spellNames: painter?.spellNames, itemNames: Object.fromEntries((itemNames?.catalog ?? []).map(c => [c.gfxNumber, c.names])) },
  });
  const surf = await createWalkerSurface(ctx, poseOf(view()), {
    poseOf,
    load: (level, pose) => loadBlackCryptView(ctx.assetBase, level, pose, { play: true, onInteract: ctx.setStatus }),
    attach(g) {
      const v = g as BlackCryptView; gv = v;
      // no onCommand: clicks are routed by ui.ts (the package's own pick still runs on the canvas click and is ignored)
      // floor items where the game draws them (game-rules 33): per corner, scattered, from the user's S_1 tables; without them the package's one-anchor items stay
      live = createBcLive({ state: () => ctx.state() as BcState, banks: v.banks, groups, getPose: () => v.pose, doorAnim, floorItems: rulesTables?.floorItem ?? null, monsterView: rulesTables?.monsterView ?? null, slots: () => v.slots, mirror: () => v.mirrorToggleActive,
        bossFx: fxT ? { tables: fxT, effects } : null, wallPieces: rulesTables?.wallPiece ? { tables: rulesTables.wallPiece, effects, panels } : null });
      v.setLive(live);
      return (_view, f) => {
        // the door slide runs in real time (one script step per PAL vblank) whether or not an engine tick ran; ticks keep running meanwhile (presentation only)
        if (live!.advance(f.dtMs)) v.refreshLive();
        if (f.ticks) { live!.feed(f.events as Parameters<BcLive['feed']>[0]); for (let i = 0; i < f.ticks; i++) live!.tick(); v.refreshLive(); }
      };
    },
  });
  return {
    game: painter ? game : null,
    art: (atlas, frame) => painter?.picture(atlas, frame) ?? null,
    pointerAway() { pt = null; ptHist.length = 0; },
    ownsKey: code => ui.isGameKey(code),
    render(v, f) {
      // the main menu (start-up, and after the ending) owns the picture before the won world does
      if (front) { front.draw(g2d, f.dtMs); if (front.end) closeFront(); return; }
      if (frontPending) { g2d.fillStyle = '#000'; g2d.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); return; }
      if (gmOver && frontAfterEnding) { g2d.fillStyle = '#000'; g2d.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); return; }
      if ((v as BcView).won) { if (!ending) { audio?.stop(); ending = startEnding(v as BcView); } ending.draw(g2d, f.dtMs); return; }
      if (gm) { gm.draw(g2d, f.dtMs); if (gm.end) closeGameMenu(); return; }
      if (gmOver) { g2d.fillStyle = '#000'; g2d.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height); return; }
      if ((v as BcView).gameOver && st0().sim.a.w(0x1e88) === 2 && !deadMenu) { deadMenu = true; audio?.stop(); openGameMenu({ kind: 'menu', exit: 2 }); }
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
        // the magic field / teleporter (game-rules 29): its checkerboard pieces in the copper band's shimmering COLOR19, over the walker's picture (occlusion hyp)
        blanks += f.dtMs / blankMs() * fxSlow;
        const fieldOps: DrawOp[] = [];
        if (fieldT && (ps.mode === 1 || ps.mode === 10) && (v as BcView).picker?.kind !== 'map') {
          const a = (ctx.state() as BcState).sim.a;
          const fl = a.w(0x1e5e) ? fieldsInView(a) : [];
          for (const p of fieldFrame(fieldT, fl, Math.floor(blanks), i => { const c = painter.rgb(i, 0, false); return ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4); }))
            fieldOps.push({ k: 'fill', x: p.x, y: p.y, w: 1, h: 1, colour: [((p.rgb >> 8) & 15) * 17, ((p.rgb >> 4) & 15) * 17, (p.rgb & 15) * 17] });
        }
        // the dark square (game-rules 33.4): after the list is drawn, cell bit 29 under the party with the light counter A4+0x1754 at 0 clears the 208 x 140 view to colour 0
        // (+0x35AE -> +0x230A0(0)); LIGHT (+120) lifts it. The fields and the rune are list items, so they go too; the flight is drawn later, over it
        const dark: DrawOp[] = (ps.mode === 1 || ps.mode === 10) && (v as BcView).picker?.kind !== 'map' && viewCleared((ctx.state() as BcState).sim.a) ? [{ k: 'fill', x: 0, y: 0, w: 208, h: 140, colour: 0 }] : [];
        const flyOps = fx && flyFrame ? flightOps(fx, flyFrame) : [], panelDraw = panelOps(v as BcView, { ...ps, gemFrame, hideHits: !!flyFrame }, painter.layout, painter.spellNames);
        let ops = dark.length ? [...fieldOps, ...rune, ...dark, ...flyOps, ...panelDraw] : [...flyOps, ...fieldOps, ...rune, ...panelDraw];
        if (texts && (v as BcView).plaque) ops = [...ops.filter(o => !inDialogBox(o)), ...plaqueOps(v as BcView, texts)];
        if (texts && (v as BcView).plate) ops = [...ops.filter(o => !inDialogBox(o)), ...plateOps(v as BcView, texts)];
        const rd = (v as BcView).reader, rk = rd ? `${rd.char}:${rd.item}` : null;
        if (rk !== readerSeen) { readerSeen = rk; readerSince = performance.now(); }
        if (rd) ops = [...ops, ...scrollMenuOps(v as BcView, painter.layout, texts, performance.now() - readerSince)];
        const pk = (v as BcView).picker;
        if (pk?.kind === 'char' && lists) ops = [...ops, ...pickerOps(v as BcView, painter.layout, lists.mode4, texts, pickerText)];
        if (pk?.kind === 'map') ops = mapOps(v as BcView);
        // the cursor item (game-rules 31.5): the library's sprite routines (+0x1F6C2 / +0x1F718) draw it 12 px up-left of a position: with Configuration.Dat byte 7 set the
        // pointer sprite is hidden while an item is held and the item sits on the mouse; with it clear the pointer stays and the item trails it, read from a 4-entry ring
        // of positions 3 vertical blanks old. The remake hides the browser's pointer for the first and keeps a position history by time for the second.
        const cg = (v as BcView).cursorGfx;
        const now = performance.now(); if (pt) { ptHist.push({ t: now, x: pt.x, y: pt.y }); if (ptHist.length > 32) ptHist.shift(); }
        const hide = !!cg && config[7] !== 0, cur = hide ? 'none' : '';
        if (ctx.canvas.style.cursor !== cur) ctx.canvas.style.cursor = cur;
        let at = pt;
        if (cg && pt && !config[7]) { const due = now - 3 * blankMs() / fxSlow; for (const h of ptHist) if (h.t <= due) at = h; if (ptHist.length && ptHist[0].t > due) at = ptHist[0]; }
        const cursorOps: DrawOp[] = cg && at && painter.layout.ui ? [{ k: 'sprite', atlas: 'items', frame: iconFrame(painter.layout.ui, cg), x: at.x - 12, y: at.y - 12 }] : [];
        const gradient = (ui.st.mode === 1 || ui.st.mode === 10) && (v as BcView).picker?.kind !== 'map';
        painter.paint(g2d, ops, { clear: true, gradient });
        // the view wipe: the step's note starts it on the adventure screen with the picture shown last frame as the old one; the composed view (the bitplanes, not the
        // pointer / cursor item sprites) is kept as the next frame's old picture
        const inView = (ps.mode === 1 || ps.mode === 10) && pk?.kind !== 'map';
        // Estoroth at stage 4 in front (game-rules 35.2): the fill and the vortex group are draw items in his place in the list (live-play.ts bossBackdropItems, 35.6)
        const mvd = rulesTables?.monsterView, st = ctx.state() as BcState, lvl = mvd?.levels[st.map - 1];
        if (wipeT && inView) {
          if (f.ticks && lastView) for (const e of f.events as { what: string; d0?: number; flagged?: boolean; black?: boolean; ghost?: MonsterGhost | null; gfx?: number; depth?: number; corner?: number; facing?: number; cause?: string; at?: string; P?: number }[]) {
            if (e.what === 'wipe') wipeQueue.push({ mode: wipeMode(wipeT, e.d0 ?? 0, !!e.flagged), black: !!e.black, ghost: e.ghost ?? null, hide: e.cause === 'vm' && e.at === 'old' ? e.P ?? null : null });
            if (e.what === 'shrink' && mvd?.tables && lvl) {
              const plan = shrinkPlan(mvd.tables, lvl, e.gfx ?? 0, e.depth ?? 0, e.corner ?? 4, e.facing ?? 2, e.d0 ?? 0);
              if (plan.kind === 'wipe') wipeQueue.push({ mode: wipeMode(wipeT, plan.d0, false), black: false, ghost: null });
              // the steps' blanks (game-rules 35.1: the swaps wait for the blank, the drawing's length a bus model; without the S_1 constants one step a blank)
              else if (plan.kind === 'shrink') wipeQueue.push({ mode: wipeT.fast, black: false, ghost: null, shrink: { plan, map: st.map,
                sched: fxT ? shrinkSchedule(fxT, lvl, plan, audio?.region === 'NTSC' ? 'NTSC' : 'PAL') : { shown: plan.steps.map((_, k) => k + 1), clean: plan.steps.length + 2 } } });
            }
          }
          if (!wipe && wipeQueue.length && lastView) startWipe(wipeQueue.shift()!, lastView);
          if (wipe) {
            wipe.blanks += f.dtMs / blankMs();
            const cur = wipe.black ? blackView() : g2d.getImageData(0, 0, 208, 140);
            const sh = wipe.shrink, lv = sh ? mvd?.levels[sh.map - 1] : null;
            if (sh && lv && gv && wipe.blanks < shrinkBlanks(sh.plan, sh.sched)) {
              // the shrink: the old picture until the first swap, then step k over the view without the monster
              const k = shrinkShown(sh.plan, wipe.blanks, sh.sched);
              if (k < 0) g2d.putImageData(wipe.old, 0, 0); else { drawShrinkStep(cur, gv.banks, lv, sh.map, sh.plan, k); g2d.putImageData(cur, 0, 0); }
            } else if (sh || wipe.blanks >= wipeBlanks(wipe.mode)) {
              if (wipe.ghost && live) { live.ghosts = []; live.hidden = []; gv?.refreshLive(); }
              wipe = null;
              g2d.putImageData(cur, 0, 0);
              if (wipeQueue.length) startWipe(wipeQueue.shift()!, cur);
            } else { composeWipe(wipe.steps, stepsShown(wipe.mode, Math.floor(wipe.blanks)), wipe.old.data, cur.data, cur.data); g2d.putImageData(cur, 0, 0); }
          }
          lastView = g2d.getImageData(0, 0, 208, 140);
        } else { wipe = null; wipeQueue.length = 0; if (live?.ghosts.length) live.ghosts = []; if (live?.hidden.length) live.hidden = []; lastView = null; }
        if (cursorOps.length) painter.paint(g2d, cursorOps, { clear: false, gradient });
        const bn = texts ? banner(v as BcView, texts) : null;
        if (bn) painter.banner(g2d, bn);
      }
    },
    pointer(e) {
      if (front) { if (e.type !== 'move' && e.button !== 'middle') front.button(e.type === 'down', e.x, e.y, e.button === 'right' ? 'right' : 'left'); return; }
      if (frontPending) return;
      if (gm) { if (e.type !== 'move' && e.button !== 'middle') gm.button(e.type === 'down', e.x, e.y, e.button === 'right' ? 'right' : 'left'); return; }
      if (gmOver) return;
      if (ending) { if (e.type !== 'move' && e.button !== 'middle') ending.button(e.type === 'down', e.x, e.y, e.button === 'right' ? 'right' : 'left'); return; }
      pt = { x: e.x, y: e.y };
      if (e.type !== 'down' || e.button === 'middle') return;
      if (inputDropped()) return;
      apply(ui.pointer(e.x, e.y, e.button, view(), drawn()));
    },
    key(e) {
      // BlackCrypt's menu screen: keys queue on its window's port as RAWKEY messages (only the configuration menu's key screen reads them; the click wait drops them)
      const raw = AMIGA_RAW[e.code];
      // the qualifier byte 202(A5) of bcdfp's keyboard handler (+0x2A4C..+0x2A80, code): raw codes 0x60..0x67 set / clear bit (code - 0x60), so bit 0 = the left shift,
      // bit 1 = the right shift (game-rules 32.4); the creation screen tests bits 0 | 1, so either shift erases the whole name
      if (e.code === 'ShiftLeft' || e.code === 'ShiftRight') { const b = e.code === 'ShiftLeft' ? 1 : 2; qualBits = e.type === 'down' ? qualBits | b : qualBits & ~b; }
      if (front || gm) { if (raw !== undefined && !e.repeat) (front ?? gm)!.key(raw, e.type === 'down', qualBits || (e.shift ? 1 : 0)); return raw !== undefined; }
      if (frontPending) return raw !== undefined;
      if (ending || gmOver) return ui.isGameKey(e.code);   // the epilogue reads only the mouse buttons (+0xEEA)
      if (e.type === 'up') return ui.isGameKey(e.code);
      if (inputDropped()) return ui.isGameKey(e.code);
      const o = ui.key(e.code, view(), e.repeat, e.key); apply(o); return o !== null;
    },
    pick: (x, y) => ui.pick(x, y, drawn()),
    dispose() { surf.dispose(); audio?.stop(); ending?.dispose(); front?.dispose(); ctx.canvas.style.cursor = ''; },
  };
}
