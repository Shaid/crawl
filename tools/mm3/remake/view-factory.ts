//** The shell picture: the program's play screen (backdrop, view, control panel, party strip) with our own windows inside the view's opening, in the game's font. */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import { frameSheet, paintList, paintView, sheetName, type ScreenJson } from './draw';
import { drawText, loadFont, textWidth, wrapText, type Font } from './font';
import { faceFile, rectAt, viewAreaAt, type Rect } from '../frame';
import { HIT_KEY } from '../roster';
import { ATTRIBUTES, type InnView } from './inn';
import { TOLD, type Mm3View } from './engine.ts';
import { MM3_KEYMAP, panelKey } from './keys';
import { Mm3Sound } from '../sound/director';
import type { Mm3Event, Mm3State } from './engine';
import { NAME_LABEL } from './inn.ts';
import { dataHunkOf } from './data-hunk.ts';
import { FilmPlayer } from './film.ts';
import { TitleScreen } from './title.ts';
import { paintBoxes, paintList as paintItems, paintPage, paintScreenText, type BoxArt } from './boxes.ts';
import { diceStart, diceStep, type Die } from '../roster-windows.ts';
import { AUTOSAVE } from '../../remake/slots.ts';
import { VgaLayer } from './vga-layer.ts';
import { controlShown } from './control-boxes.ts';
import { SavePicker, type OfferedGame } from './save-picker.ts';
import { SPLAT_SHEETS, splatAt } from '../splats.ts';

/** the commands the nine buttons stand for outside a fight, as their keys (`OV4+0x7C52`) */
const OUTSIDE = [...'SCRBDVMIQ'].map(c => c.charCodeAt(0));

/** the title's list of the games it has named (kept in the title's own store), newest first; the program allows ten */
const NAMES = 'games';

/** how long our report of a fight's last event stays; ours, the program has no such line */
const REPORT_MS = 2000;
/** how long one step of a missile's flight is shown (the program's redraw time is not known) */
const FLIGHT_MS = 180;
/** how long a picture on a portrait stands, and each of the four of a healing (the program redraws once for each; ours) */
const HURT_MS = 400, HEAL_MS = 120;
/** a window's pages that appear one by one: how many of its texts stand after `ms` */
const standing = (texts: number, each: number, ms: number) => Math.min(texts, 1 + Math.floor(ms / each));

export async function createMm3View(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const r = await fetch(`${ctx.assetBase}/sheets.json`);
  if (!r.ok) throw new Error(`sheets.json: ${r.status}; run \`npm run mm3:extract\``);
  const sheets = await r.json() as ScreenJson;
  const screen = new Uint8Array(320 * 200), image = c.createImageData(320, 200);
  /** the beat a door's moving picture was last shown at */
  let doorBeat = 0;
  let last = '', typed = '', asked: Mm3View['ask'] = null, prompted: 'ask' | 'any' | null = null, fighting = false, screenOpen: string | null = null;
  let marked = -1, markedAt = 0;
  let flashed = '', flashAt = 0, flown = -1, flownAt = 0;
  const stops: { n: number; at: number }[] = [];
  // the pages of a window that appear one by one; a key or a click brings them all
  let revealed = '', revealAt = 0, revealing = false;
  const back = Uint8Array.from(atob(sheets.back), ch => ch.charCodeAt(0));
  const small = loadFont(sheets.fonts['8']), large = loadFont(sheets.fonts['9']);
  /** the palette's colour nearest to one of ours */
  const ink = (r: number, g: number, b: number) => sheets.palette.map(([x, y, z], i) => [(x - r) ** 2 + (y - g) ** 2 + (z - b) ** 2, i]).sort((p, q) => p[0]! - q[0]!)[0]![1]!;
  const white = ink(235, 235, 235), black = ink(0, 0, 0), grey = ink(90, 90, 110), yellow = ink(240, 220, 60), red = ink(230, 70, 70);
  let spoken = { said: '', line: '', until: 0 }, pressed = { button: -1, until: 0 };
  let shown: Mm3View | null = null, hot: { rect: Rect; code: string; n?: number }[] = [];
  // the game's music and effects from the user's files; without them (or without audio) there is silence
  let sound: Mm3Sound | null = null, stream: { stop(): void } | null = null;
  const set = (ctx.state() as Mm3State | undefined)?.world.sound;
  if (set && set.files.size && ctx.audio?.stream) {
    try {
      sound = new Mm3Sound(set, { music: ctx.store?.get('music') !== 'off', effects: ctx.store?.get('effects') !== 'off' });
      stream = ctx.audio.stream(sound, { tag: 'mm3', leadMs: 80, chunk: 1024 });
    } catch (e) { sound = null; ctx.setStatus(`No sound: ${(e as Error).message}`); }
  }
  // the program's two switches, kept in the title's store (they stand with or without sound)
  const musicOn = () => (sound ? sound.musicOn : ctx.store?.get('music') !== 'off');
  const effectsOn = () => (sound ? sound.effectsOn : ctx.store?.get('effects') !== 'off');
  const setSwitches = (music: boolean, effects: boolean) => {
    sound?.setSwitches(music, effects);
    ctx.store?.set('music', music ? 'on' : 'off');
    ctx.store?.set('effects', effects ? 'on' : 'off');
    ctx.setStatus(`Music ${music ? 'on' : 'off'}, effects ${effects ? 'on' : 'off'}.`);
  };
  /** the switches as keys of ours: comma for the music, full stop for the effects */
  const switchKey = (code: string) => {
    if (code !== 'Comma' && code !== 'Period') return false;
    setSwitches(code === 'Comma' ? !musicOn() : musicOn(), code === 'Period' ? !effectsOn() : effectsOn());
    return true;
  };
  // the DOS version's pictures: off by default, kept in the title's store; F9 or the switch the shell shows under the picture.
  const wanted = new URLSearchParams(globalThis.location?.search ?? '').get('mm3art') ?? ctx.store?.get('art');
  let artVga = wanted === 'vga', vga: VgaLayer | null = null, artMissing = false;
  const NO_ART = 'The DOS pictures are not there: run npm run mm3:extract:vga.';
  const toggleArt = () => {
    if (artMissing) { ctx.setStatus(NO_ART); return; }
    artVga = !artVga;
    ctx.store?.set('art', artVga ? 'vga' : 'amiga');
    ctx.setStatus(artVga ? 'DOS pictures.' : 'Amiga pictures.');
    last = '';
  };
  void VgaLayer.load(ctx.assetBase, sheets).then(layer => { vga = layer; }, () => {
    artMissing = true;
    if (artVga) ctx.setStatus(NO_ART);
  });
  /** the layer the picture being composed goes to; null = the Amiga's pictures */
  let dos: VgaLayer | null = null;
  const screenOf = (v: Mm3View) => v.screen?.kind ?? (v.inn?.screen === 'roster' ? v.inn.stage : null);
  const portrait = (place: number, x: number, y: number) => {
    const list = [{ sheet: place, x, y, flags: 0, frame: 0 }];
    if (dos) dos.paint(screen, list, d => faceFile(d.sheet, sheets.faces));
    else paintList(screen, sheets, list, d => faceFile(d.sheet, sheets.faces));
  };
  type Box = (x: number, y: number, w: number, h: number, ink: number) => void;
  type Text = (t: string, x: number, y: number, ink?: number, f?: Font) => number;
  /** the roster screen, creation and a member's page, over the view's opening: our layout, the game's faces and font */
  const innPage = (p: InnView, box: Box, text: Text) => {
    box(8, 8, 216, 132, black);
    /** a line that is also a key for the mouse */
    const press = (label: string, x: number, y: number, code: number, colour = white) => {
      const w = textWidth(large, label) + 4;
      text(label, x + 2, y, colour, large);
      hot.push({ rect: [x, y, w, large.ysize], code: '', n: code });
      return x + w + 4;
    };
    const button = (label: string, x: number, y: number, code: number) => {
      const w = textWidth(large, label) + 6;
      box(x, y - 1, w, 11, grey);
      text(label, x + 3, y, white, large);
      hot.push({ rect: [x, y - 1, w, 11], code: '', n: code });
      return x + w + 2;
    };
    const notes = (list: string[]) => list.slice(-2).forEach((n, i) => text(n.slice(0, 48), 12, 118 + i * 10, yellow, large));
    if (p.screen === 'member') {
      portrait(p.place, 188, 12);
      p.lines.forEach((line, i) => text(line, 12, 12 + i * 9, white, large));
    } else if (p.screen === 'roster') {
      text(p.stage === 'list' ? `The roster   gold ${p.gold}` : p.stage === 'pickDelete' ? 'Strike off whom?  (1-4, Esc)' : 'Who stays behind?  (F1-F8, Esc)', 12, 11, yellow, large);
      p.rows.forEach((r, j) => {
        const x = 11 + (j & 1) * 106, y = 24 + (j >> 1) * 36;
        portrait(r.place, x, y);
        text(`${j + 1} ${r.name.slice(0, 9)}`, x + 35, y + 2, r.here ? yellow : white, large);
        text(`${r.cls.slice(0, 9)} ${r.level}`, x + 35, y + 13, grey, large);
        if (r.here) text('in party', x + 35, y + 23, yellow);
        hot.push({ rect: [x, y, 104, 33], code: '', n: 7 + j });
      });
      let x = 12;
      for (const [label, code] of [['New', 67], ['Delete', 68], ['Remove', 82], ['<', 242], ['>', 243], ['Leave', 69]] as const) x = button(label, x, 101, code);
      if (p.stage !== 'list') button('Esc', 188, 11, 27);
      notes(p.notes);
    } else {
      portrait(p.place, 12, 11);
      text(p.race, 48, 13, white, large);
      text(p.sex, 48, 24, white, large);
      p.stats.forEach((s, i) => press(`${p.stage === 'swap' && p.first === i ? '*' : ''}${ATTRIBUTES[i]!.slice(0, 5)} ${s}`, 11, 46 + i * 10, HIT_KEY + 1 + i, p.stage === 'swap' ? yellow : white));
      p.classes.forEach((k, i) => press(`${p.column === 0 && p.cursor === i ? '>' : ' '}${k.name}`, 82, 11 + i * 9, HIT_KEY + 8 + i, p.cls === i ? yellow : k.offered ? white : grey));
      p.aligns.forEach((a, i) => press(`${p.column === 1 && p.cursor === i ? '>' : ' '}${a}`, 160, 11 + i * 10, HIT_KEY + 18 + i, p.align === i ? yellow : white));
      let x = 12;
      // the name is typed where the buttons were, below the list of attributes (none of the buttons works then)
      if (p.stage === 'name') {
        text('Name (10 letters), then Enter:', 12, 119, yellow, large);
        text(`> ${typed}_`, 12, 129, white, large);
        return;
      }
      for (const [label, code] of [['Roll', 32], ['Create', 67], ['<', 242], ['>', 243], ['Back', 27]] as const) x = button(label, x, 119 - (p.notes.length ? 10 : 0), code);
      if (p.stage === 'swap') text('Exchange with which? (Esc)', 12, 129, yellow, large);
      else p.notes.slice(-1).forEach(n => text(n, 12, 129, yellow, large));
    }
  };
  // creation's full screens, decoded once: five planes of 8000 bytes
  const fulls = new Map<string, Uint8Array | null>();
  const fullScreen = (name: string, data: Uint8Array | null) => {
    let out = fulls.get(name);
    if (out === undefined) {
      out = data && data.length >= 40000 ? new Uint8Array(64000) : null;
      if (out) for (let i = 0; i < 64000; i++) for (let p = 0; p < 5; p++) if (data![p * 8000 + (i >> 3)]! & (0x80 >> (i & 7))) out[i]! |= 1 << p;
      fulls.set(name, out);
    }
    return out;
  };
  // creation's dice tumble while it waits; the program moves them at every pass of its key loop, whose rate is not known (ours)
  const DICE_MS = 150;
  let dice: Die[] | null = null, diceAt = 0;
  // the ending film takes the whole picture and every key; Escape leaves it (ours, the program has no way out)
  let film: FilmPlayer | null = null, filming = false, filmClock = 0, filmError = '';
  const filmButtons = () => (film?.console ? film.consoleKeys.map((k, i): [string, Rect] => [k, [112 + i * 16, 188, 14, 11]]) : []);
  const bytesOf64 = (s: string) => Uint8Array.from(atob(s), ch => ch.charCodeAt(0));
  let loading: Promise<Map<string, Uint8Array>> | null = null;
  /** the full-screen scenes' files: the film's, the title's and the lost party's */
  const sceneFiles = () => loading ??= (async () => {
    const got = await fetch(`${ctx.assetBase}/film.json`);
    if (!got.ok) throw new Error(`film.json: ${got.status}; run \`npm run mm3:extract\``);
    const files = (await got.json() as { files: Record<string, string> }).files;
    return new Map(Object.entries(files).map(([k, v]) => [k, bytesOf64(v)]));
  })();
  const exe = () => (ctx.state() as Mm3State).world.sound!.exe;
  const tables = bytesOf64(sheets.tables);
  // the program's windows: its frame tiles, faces and buttons out of the sheets, its tables out of the executable
  const bytes = new Map<string, Uint8Array | null>();
  const file = (name: string) => {
    let b = bytes.get(name);
    if (b === undefined) bytes.set(name, b = sheets.files[name] ? bytesOf64(sheets.files[name]!) : null);
    return b;
  };
  let art: BoxArt | null = null;
  const boxArt = () => {
    if (art) return art;
    const border = file('scroll.dat'), world = (ctx.state() as Mm3State | undefined)?.world;
    if (!border || !world?.sound) return null;
    return (art = { fonts: { 1: large, 2: small }, border, files: file, tables, exe: world.sound.exe, data: dataHunkOf(world.sound.exe) });
  };

  // the title (a new game, after the film, after a lost party) and the lost party's scene take the whole picture too
  const skipTitle = new URLSearchParams(globalThis.location?.search ?? '').get('mm3start') === 'town';
  let title: TitleScreen | null = null, titleDue = !skipTitle && (ctx.state() as Mm3State | undefined)?.title === true;
  let titleStarting = false, titleClock = 0;
  /** the scene has been shown for this loss; a name to save under once the new game stands */
  let mourned = false, saveAs: string | null = null, innOpen = false;
  const names = (): string[] => { try { return JSON.parse(ctx.store?.get(NAMES) ?? '[]') as string[]; } catch { return []; } };
  /** the program saves the game it was told to; the shell's own two slots stand beside the named ones */
  const savedGames = (): OfferedGame[] => [...names(), ...[AUTOSAVE, 'slot'].filter(n => !names().includes(n))]
    .map(name => ({ name, level: Number(ctx.store?.get(`level:${name}`)) || null }));
  /** save as the program does, and note the party's highest level for the picker */
  const saveAsGame = (name: string, party: Mm3View['party']) => {
    ctx.saveSlot?.(name);
    ctx.store?.set(`level:${name}`, String(Math.max(0, ...party.map(p => p.level))));
  };
  const gameName = () => `name:${ctx.gameId?.() ?? ''}`;
  const openTitle = async () => {
    if (titleStarting) return;
    titleStarting = true;
    try {
      const files = await sceneFiles();
      title = new TitleScreen({
        exe: exe(), files, tables, large, small,
        saves: () => (ctx.loadSlot ? savedGames() : []),
        create: name => {
          saveAs = name;
          ctx.command({ kind: 'start' });
        },
        load: name => {
          void ctx.loadSlot?.(name).then(ok => {
            // the game loaded is the one the program writes at the next sign-in
            if (ok) { ctx.store?.set(gameName(), name); return; }
            ctx.setStatus(`There is no saved game named ${name}.`);
            titleDue = true;
          });
        },
        song: () => sound?.title(),
      });
      titleClock = performance.now();
    } catch (e) { ctx.setStatus(`The title cannot be shown: ${(e as Error).message}`); titleDue = false; }
    titleStarting = false;
  };
  const playTitle = () => {
    if (!title) { void openTitle(); return; }
    const now = performance.now(), frames = Math.floor((now - titleClock) / 20);
    if (frames > 0) { titleClock += frames * 20; title.advance(frames); }
    if (title.takeDirty()) {
      title.paint(screen);
      const colours = title.colours;
      for (let i = 0; i < screen.length; i++) image.data.set([...(colours[screen[i]!] ?? [0, 0, 0]), 255], i * 4);
      c.putImageData(image, 0, 0);
    }
    if (title.end) { title = null; titleDue = false; last = ''; }
  };

  // the control panel's buttons that are the shell's: the save slots (the program's files) and leaving
  const gameTitle = () => ctx.store?.get(gameName()) || 'slot';
  /** the program's picker of saved games, while it is up */
  let picking: SavePicker | null = null;
  const panelLoad = (name: string) => {
    picking = null;
    last = '';
    void ctx.loadSlot?.(name).then(ok => {
      if (ok) { ctx.store?.set(gameName(), name); return; }
      ctx.setStatus(`There is no saved game named ${name}.`);
      // the program opens its panel again when no game was taken
      ctx.command({ kind: 'fight', code: 9 });
    });
  };
  /** what the picker says: a game, none (the program goes back to its panel), or nothing yet */
  const picked = (name: string | null | undefined) => {
    last = '';
    if (typeof name === 'string') panelLoad(name);
    else if (name === null) { picking = null; ctx.command({ kind: 'fight', code: 9 }); }
  };
  const panelEvent = (what: 'effects' | 'music' | 'save' | 'load' | 'quit') => {
    last = '';
    if (what === 'music') setSwitches(!musicOn(), effectsOn());
    else if (what === 'effects') setSwitches(musicOn(), !effectsOn());
    else if (what === 'quit') { picking = null; title = null; titleDue = true; }
    else if (!ctx.saveSlot || !ctx.loadSlot) ctx.setStatus('There are no save slots here.');
    else if (what === 'save') {
      const name = gameTitle() || 'slot';
      saveAsGame(name, shown?.party ?? []);
      ctx.setStatus(`Saved as ${name}.`);
    } else picking = new SavePicker(exe(), savedGames());
  };

  const endFilm = () => {
    const was = film?.death;
    film = null; filming = false; last = '';
    if (was) mourned = true; else ctx.command({ kind: 'filmDone' });
    titleDue = !skipTitle;
  };
  /** the ending film (with its score) or, without one, the lost party's scene */
  const startFilm = async (score: number | null) => {
    try {
      const files = await sceneFiles();
      film = new FilmPlayer({
        exe: exe(), data: dataHunkOf(exe()), files, tables,
        large, small, score: score ?? 0, death: score === null, screen: screen.slice(),
        palette: sheets.palette.map(([r, g, b]) => ((r! >> 4) << 8) | ((g! >> 4) << 4) | (b! >> 4)),
        sound: sound && { song: n => sound!.filmSong(n), effect: n => sound!.effect(n), note: (...a) => sound!.filmNote(...a), speech: (d, p, v) => sound!.speech(d, p, v), hush: () => sound!.filmHush(), bank: n => sound!.filmBank(n) },
      });
      filmClock = performance.now();
    } catch (e) {
      filmError = (e as Error).message;
      ctx.setStatus(`The ${score === null ? 'scene' : 'ending film'} cannot be shown: ${filmError}`);
      if (score === null) { mourned = true; filming = false; titleDue = !skipTitle; } else endFilm();
    }
  };
  const playFilm = () => {
    if (!film) return;
    const now = performance.now(), frames = Math.floor((now - filmClock) / 20);
    if (frames > 0) { filmClock += frames * 20; film.advance(frames); }
    const colours = film.colours.map(c => [((c >> 8) & 15) * 17, ((c >> 4) & 15) * 17, (c & 15) * 17]);
    const picture = film.shown;
    for (let i = 0; i < picture.length; i++) image.data.set([...colours[picture[i]!]!, 255], i * 4);
    c.putImageData(image, 0, 0);
    // the program's console is typed; the buttons are ours, for the mouse
    c.font = '8px monospace';
    for (const [k, [x, y, w, h]] of filmButtons()) { c.fillStyle = '#555'; c.fillRect(x, y, w, h); c.fillStyle = '#fff'; c.fillText(k, x + 5, y + 8); }
    if (film.done) endFilm();
  };
  return {
    // the mouse does what the program's areas do (`R+0x6F46`): the view walks and turns, a portrait opens its member, the nine
    // buttons give their commands; our own questions have a row of key buttons
    pointer(e) {
      const v = shown;
      if (e.type !== 'down' || e.button !== 'left') return;
      if (title || titleDue) { title?.click(e.x, e.y); return; }
      if (!v) return;
      if (picking) {
        picked(picking.click(e.x, e.y));
        return;
      }
      if (revealing) { revealAt = -Infinity; return; }
      if (filming) {
        const hit = filmButtons().find(([, r]) => rectAt([r], e.x, e.y) === 0);
        if (hit) film?.key(hit[0].charCodeAt(0));
        else if (!film?.console && !film?.death) film?.key(13);
        return;
      }
      const state = { ask: v.ask?.kind ?? null, screen: screenOf(v), fight: v.fight !== null };
      const send = (code: string) => { const cmd = panelKey(state, code) ?? MM3_KEYMAP[code]?.cmd; if (cmd) ctx.command(cmd); };
      const key = hot.find(h => rectAt([h.rect], e.x, e.y) === 0);
      if (key) { if (key.n !== undefined) ctx.command({ kind: 'fight', code: key.n }); else send(key.code); return; }
      const who = v.shown.inn?.raw ? -1 : rectAt(v.frame.portraits, e.x, e.y);
      if (who >= 0) {
        if (v.ask?.kind === 'pick') ctx.command({ kind: 'pick', who });
        else if (v.ask || v.screen) send(`F${who + 1}`);
        else ctx.command({ kind: 'fight', code: 201 + who });
        return;
      }
      if (v.shown.inn?.raw) return;
      if (v.ask || v.screen) return;
      const button = rectAt(v.frame.buttons, e.x, e.y);
      if (button >= 0) {
        if (button < 9) pressed = { button, until: performance.now() + 200 };
        // in a fight the button's number is the command; outside one it stands for a letter (`OV4+0x7C52`), but
        // the tenth area, on the view, is the control panel in both
        const code = v.fight || button === 9 ? button : OUTSIDE[button];
        if (code !== undefined) ctx.command({ kind: 'fight', code });
        return;
      }
      const move = v.fight ? 0 : viewAreaAt(e.x, e.y);
      if (move) ctx.command({ kind: 'move', code: move });
    },
    switches: () => [{ id: 'art', label: artVga ? 'Pictures: DOS (F9)' : 'Pictures: Amiga (F9)', tip: 'switch between the Amiga and the DOS pictures', on: artVga }],
    toggle(id) { if (id === 'art') toggleArt(); },
    // a typed answer is collected here and sent whole
    key(e) {
      if (e.code === 'F9' && !e.ctrl && !e.alt && !e.meta) {
        if (e.type === 'down') toggleArt();
        return true;
      }
      if (title || titleDue) {
        // the shell keeps every chord, the program's Ctrl+Q (leave) among them
        if (e.ctrl || e.alt || e.meta) return false;
        if (e.type === 'down') title?.press(e.code, e.key);
        return true;
      }
      if (e.ctrl || e.alt || e.meta) return false;
      if (picking) {
        if (e.type === 'down') picked(picking.press(e.code));
        return true;
      }
      if (filming) {
        if (e.type !== 'down') return true;
        if (e.code === 'Escape') endFilm();
        else if (e.code === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Space') film?.key(e.code === 'Space' ? 32 : 13);
        else if (e.key?.length === 1) film?.key(e.key.toUpperCase().charCodeAt(0));
        return true;
      }
      if (revealing) {
        if (e.type === 'down') revealAt = -Infinity;
        return true;
      }
      if (prompted === 'any') {
        // the program waits for any key
        if (e.type === 'down') ctx.command({ kind: 'yes', yes: true });
        return true;
      }
      if (e.type === 'down' && asked?.kind !== 'text' && switchKey(e.code)) return true;
      const now = panelKey({ ask: asked?.kind ?? null, screen: screenOpen, fight: fighting }, e.code);
      if (now !== undefined) {
        if (e.type === 'down' && now !== null) ctx.command(now);
        return true;
      }
      if (asked?.kind !== 'text') return false;
      if (e.type !== 'down') return true;
      if (e.code === 'Enter' || e.code === 'NumpadEnter') { ctx.command({ kind: 'type', text: typed }); typed = ''; }
      else if (e.code === 'Escape') { ctx.command({ kind: 'type', text: '' }); typed = ''; }
      else if (e.code === 'Backspace') typed = typed.slice(0, -1);
      else if (e.key?.length === 1 && typed.length < (asked.label === NAME_LABEL ? 10 : 30)) typed += e.key;
      return true;
    },
    render(view, frame) {
      const v = view as Mm3View;
      if (saveAs !== null && !v.title && !v.lost && v.film === null) {
        // the new game stands: it is saved under its name, as the program writes its file at once
        const name = saveAs;
        saveAs = null;
        ctx.store?.set(NAMES, JSON.stringify([name, ...names().filter(n => n !== name)].slice(0, 10)));
        ctx.store?.set(gameName(), name);
        saveAsGame(name, v.party);
        titleDue = false;
      }
      for (const e of (frame?.events ?? []) as Mm3Event[]) if (e.type === 'panel') panelEvent(e.what);
      if (!v.lost) mourned = false;
      if (v.film === null && !v.lost) { filming = false; film = null; }
      else if (titleDue || title) { /* over */ }
      else if (v.film !== null || !mourned) {
        // the picture of the last command is drawn first: the film's fade starts from it
        if (!filming && shown) { filming = true; void startFilm(v.film); }
        if (filming) { playFilm(); return; }
      }
      // a game loaded in a party already lost, with no picture to start from, goes to the title
      if (v.lost && !shown && !skipTitle) titleDue = true;
      if (titleDue) { playTitle(); return; }
      // the program saves the game it was named at every sign-in
      const signing = v.inn?.screen === 'roster';
      if (signing && !innOpen) { const name = ctx.store?.get(gameName()); if (name) saveAsGame(name, v.party); }
      innOpen = signing || (innOpen && v.inn !== null);
      const landing: { n: number; step: number }[] = [];
      if (sound) {
        // a sound asked for while the browser still holds audio back would be heard late: dropped
        sound.setScene({ map: v.map, service: v.service, dead: v.lost });
        if (ctx.audio?.unlocked) for (const e of (frame?.events ?? []) as Mm3Event[]) if (e.type === 'sound') { if (e.step !== undefined) landing.push({ n: e.n, step: e.step }); else sound.effect(e.n); }
      }
      asked = v.ask;
      prompted = v.ask ? v.shown.prompt ?? null : null;
      fighting = v.fight !== null;
      screenOpen = screenOf(v);
      // the composer's redraws, played back; how fast the machine ran them is not known
      // a hit or miss shows once, ahead of the loop
      // missiles fly first, one redraw a step; the state is already the one after they landed
      if (v.turn !== flown) { flown = v.turn; flownAt = performance.now(); }
      // a missile stopped by a wall is heard when the picture has come that far
      stops.push(...landing.map(s => ({ n: s.n, at: s.step ? flownAt + s.step * FLIGHT_MS : performance.now() })));
      while (stops.length && stops[0]!.at <= performance.now()) sound?.effect(stops.shift()!.n);
      const at = Math.floor((performance.now() - flownAt) / FLIGHT_MS), flying = at < v.flight.length ? v.flight[at]! : null;
      const hit = JSON.stringify(v.flash);
      if (hit !== flashed || flying) { flashed = hit; flashAt = performance.now(); }
      const early = Math.floor((performance.now() - flashAt) / 200);
      const showing = flying ?? (early < v.flash.length ? v.flash[early]! : null);
      const step = v.frames.length > 1 ? Math.floor(performance.now() / 200) % v.frames.length : 0;
      // the figures on the frame move with the same beat
      const turning = v.frame.border.length > 1 ? Math.floor(performance.now() / 200) % v.frame.border.length : 0;
      // a door's picture moves with that beat too
      const moving = [...(v.shown.boxes ?? []), v.shown.screen].flatMap(b => Object.values(b?.lists ?? {}).flat()).find(i => i.cycle)?.cycle;
      const beatNow = moving ? Math.floor(performance.now() / 200) : 0;
      if (moving?.sound && beatNow !== doorBeat && moving.sound.at.includes(beatNow % moving.frames.length)) sound?.effect(moving.sound.n);
      doorBeat = beatNow;
      const last2 = v.log.filter(l => !l.startsWith(TOLD)).at(-1) ?? '', said = `${v.log.length}:${last2}:${v.minutes}:${v.fight?.actor}`;
      if (said !== spoken.said) spoken = { said, line: last2, until: performance.now() + REPORT_MS };
      const pages = v.shown.boxes?.find(b => b.reveal);
      const id = pages ? JSON.stringify(pages.texts) : '';
      if (id !== revealed) { revealed = id; revealAt = performance.now(); }
      const stands = pages ? standing(pages.texts.length, pages.reveal!, performance.now() - revealAt) : 0;
      if (marked < 0) marked = v.splats.turn; else if (v.splats.turn !== marked) { marked = v.splats.turn; markedAt = performance.now(); }
      // missiles land first
      if (flying && markedAt && performance.now() - markedAt < HURT_MS) markedAt = performance.now();
      const since = performance.now() - markedAt, beat = Math.floor(since / HEAL_MS);
      const onFaces = markedAt === 0 || flying ? [] : v.splats.list.filter(s => (s.kind === 'heal' ? s.frame === beat : since < HURT_MS));
      revealing = pages !== undefined && stands < pages.texts.length;
      dos = artVga ? vga : null;
      // the roster screen and creation as the program's own pages
      const inn = v.shown.inn ?? null;
      if (inn?.dice && !dice) { dice = diceStart(); diceAt = performance.now(); }
      if (!inn?.raw) dice = null;
      if (dice && inn?.dice) while (performance.now() - diceAt >= DICE_MS) { diceStep(dice, inn.dice.wide, inn.dice.tall); diceAt += DICE_MS; if (performance.now() - diceAt > 2000) diceAt = performance.now(); }
      const key = `${turning}|${beatNow}|${onFaces.length ? `b${beat}` : ''}${picking ? `P${picking.marked}` : ''}${v.control ? `${musicOn()}${effectsOn()}` : ''}${dice ? diceAt : 0}:${stands}:${dos ? 'D' : 'A'}${flying ? `m${at}` : showing ? `f${early}` : step}:${performance.now() < spoken.until}:${performance.now() < pressed.until}:${JSON.stringify(v)}${typed}`;
      if (key === last) return;
      last = key;
      const list = { ...v, draws: showing ?? v.frames[step] ?? v.draws };
      const full_ = inn?.raw ?? null;
      if (full_) {
        // a full screen of the program's in place of the play screen
        if (!(dos && dos.start(screen, full_))) {
          dos = null;
          screen.set(fullScreen(full_, file(full_)) ?? back);
        }
      } else if (dos) {
        dos.start(screen);
        dos.paint(screen, list.draws, d => sheetName(d.sheet, list));
      } else {
        screen.set(back);
        paintView(screen, sheets, list);
      }
      // a pressed button shows the second frame of its pair for a moment
      const down = performance.now() < pressed.until ? v.frame.buttons[pressed.button] : undefined;
      const panelList = v.frame.panel.map(d => (down && d.x === down[0] && d.y === down[1] && d.sheet !== v.frame.panel[0]?.sheet ? { ...d, frame: d.frame + 1 } : d));
      const border = v.frame.border[turning] ?? [];
      const frameName = (d: { sheet: number }) => frameSheet(d.sheet, v.frame.roster, sheets.faces);
      if (full_) { /* no panel and no party on a full screen */ }
      else if (dos) dos.paint(screen, [...border, ...panelList, ...v.frame.strip], frameName);
      else paintList(screen, sheets, [...border, ...panelList, ...v.frame.strip], frameName);
      // the control panel is composed here: its switches are the shell's
      const panelState = v.control && (ctx.state() as Mm3State);
      if (v.control && panelState && panelState.world.sound) {
        v.shown = controlShown(panelState.m, panelState.world.sound.exe, { ...v.control, effects: effectsOn(), music: musicOn(), game: gameTitle() });
      }
      const windows = boxArt(), own = windows && v.shown.boxed;
      const boxes = windows ? (v.shown.boxes ?? []).map(b => (b.reveal ? { ...b, texts: b.texts.slice(0, stands) } : b)) : [];
      // the faces, frames and pictures of the program's windows go to the same layer
      const layer = dos;
      if (windows) windows.beat = beatNow;
      if (windows) windows.picture = layer ? (into, item) => layer.paint(into, [item], i => i.sheet) : undefined;
      if (windows && v.shown.screen) paintScreenText(screen, windows, v.shown.screen.text, v.shown.screen.lists);
      if (windows && v.sign && !v.fight && !inn) paintScreenText(screen, windows, v.sign.text, v.sign.lists);
      if (windows && inn) paintPage(screen, windows, inn.draws);
      if (windows && inn?.dice && dice) {
        const [still, ...rest] = inn.dice.items;
        paintItems(screen, windows, [still!, ...rest.map((d, i) => ({ ...d, x: dice![i]!.x, y: dice![i]!.y, frame: dice![i]!.frame }))]);
      }
      if (windows && !full_) paintItems(screen, windows, onFaces.map(s => ({ sheet: SPLAT_SHEETS[s.kind], x: splatAt(s.who)[0], y: splatAt(s.who)[1], flags: 0, frame: s.frame })));
      // the little map of the Wizard Eye stands over the control panel's place
      if (windows && v.eye && !inn) paintBoxes(screen, windows, [v.eye]);
      shown = v;
      hot = [];
      const text = (t: string, x: number, y: number, ink = white, f: Font = small) => drawText(screen, f, x, y, t, ink);
      const box = (x: number, y: number, w: number, h: number, ink: number) => { for (let row = y; row < y + h; row++) screen.fill(ink, row * 320 + x, row * 320 + x + w); };
      if (v.dark) text('It is dark.', 88, 66, white, large);
      // the engaged monsters on the three bars beside the view, lettered; the colour of a name is its health
      // the program's panel and its mark on the strip; the hand-out's redraw shows the monsters gone, so it goes too
      const panelOf = v.screen?.kind === 'key' ? null : v.fight?.panel;
      if (windows && panelOf) paintBoxes(screen, windows, [panelOf]);
      // without the user's executable to compose it: the names on the panel's three places, and lines at the portrait
      (v.screen?.kind === 'key' || (windows && panelOf) ? undefined : v.fight)?.foes.forEach((f, i) => {
        const at = v.frame.buttons[10 + i];
        if (f && at) { box(at[0], at[1], at[2] + 3, at[3], black); text(`${v.fight!.target === i ? '>' : ' '}${i + 1} ${f.name.slice(0, 12)}`, at[0] + 2, at[1] + 1, { full: white, hurt: yellow, low: red }[f.health]); }
      });
      const actor = v.fight && !(windows && panelOf) ? v.frame.portraits[v.fight.actor] : undefined;
      if (actor) { const [x, y, w, h] = actor; box(x, y - 2, w, 1, yellow); box(x, y + h + 8, w, 1, yellow); }
      // our own windows stay inside the view's opening, so the panel and the party are never covered
      const panel = (lines: string[], bottom: number) => {
        const room = Math.floor((bottom - 12) / large.ysize), some = lines.flatMap(t => wrapText(large, t, 206)).slice(-room);
        if (!some.length) return bottom;
        const h = some.length * large.ysize + 4, top = bottom - h;
        box(10, top, 212, h, black);
        some.forEach((line, i) => text(line, 13, top + 2 + i * large.ysize, white, large));
        return top;
      };
      if (v.inn && !inn) innPage(v.inn, box, text);
      let bottom = 138;
      const promptedByGame = !!(v.ask && windows && v.shown.prompt);
      // where the program's windows hold everything, nothing of ours stands beside them
      const full = !!(windows && v.shown.full);
      if (!full && !promptedByGame && ((v.ask && v.ask.kind !== 'inn' && v.ask.kind !== 'create') || v.screen)) {
        // a town service in the program's windows offers its own buttons, and a notice over it is clicked away anywhere
        const offered = own && (v.shown.screen || v.shown.areas?.length) ? [] : keyRow(v);
        if (offered.length) {
          let x = 12;
          const rows: [string, string][][] = [[]];
          for (const k of offered) {
            const w = textWidth(large, k[0]) + 8;
            if (x + w > 222) { rows.push([]); x = 12; }
            rows[rows.length - 1]!.push(k);
            x += w;
          }
          bottom -= rows.length * 12;
          rows.forEach((row, r) => {
            let at = 12;
            for (const [label, code] of row) {
              const w = textWidth(large, label) + 6, y = bottom + r * 12;
              box(at, y, w, 11, grey);
              text(label, at + 3, y + 1, white, large);
              hot.push({ rect: [at, y, w, 11], code });
              at += w + 2;
            }
          });
        }
      }
      const asked2 = v.ask && !promptedByGame && v.ask.kind !== 'svc' && v.ask.kind !== 'shop' && v.ask.kind !== 'inn' && v.ask.kind !== 'create' ? [v.ask.label, ...(v.ask.kind === 'text' ? [`> ${typed}_`] : [])] : [];
      // The program prints no line for a blow in a fight: what happens shows on the monsters and the health bars. Our report
      // of a command's last event is one line at the foot of the view, gone after a moment, so the monsters stay in sight.
      const report = !v.screen && !v.ask && !v.lost && v.fight !== null;
      // in a fight only a list of ours that was asked for (quick reference, information) stays up
      const naming = v.inn?.screen === 'create' && v.inn.stage === 'name';
      const window = own ? [] : v.window;
      const lines = naming || full ? [] : v.screen?.lines ?? [...(report ? window.filter(l => !v.log.includes(l)) : window), ...asked2];
      bottom = panel(v.lost ? [...lines, 'The party has fallen.'] : lines, bottom);
      if (report && !full && !lines.length && performance.now() < spoken.until) panel(wrapText(large, spoken.line, 206).slice(-2), 138);
      // our last two lines of the log stay off the view where the game's own windows or a sign stand
      else if (!lines.length && !v.fight && !v.inn && !v.sign && !own) panel(v.log.filter(l => !l.startsWith('A sign: ') && !l.startsWith(TOLD)).slice(-2), 138);
      if (boxes.length || promptedByGame) {
        // a typed answer goes on where the prompt ended, with a mark of ours for a cursor
        const top = boxes.length - 1;
        paintBoxes(screen, windows!, v.ask?.kind === 'text' && promptedByGame ? boxes.map((b, i) => (i === top ? { ...b, texts: [...b.texts, `${typed}_`] } : b)) : boxes);
      }
      for (const a of v.shown.areas ?? []) hot.push({ rect: a.rect, code: '', n: a.code });
      if (v.ask?.kind === 'svc' && v.shown.screen && !v.shown.areas?.length) {
        // at the door: yes and no stand in the panel's first two places
        for (const [i, n] of [0x59, 0x4e].entries()) { const at = v.frame.buttons[i]; if (at) hot.push({ rect: at, code: '', n }); }
      }
      if (promptedByGame && (v.ask!.kind === 'yesno' || v.ask!.kind === 'key')) {
        // the program's two buttons stand where the panel's first two are; with none, a click anywhere answers
        if (v.shown.prompt === 'any') hot.push({ rect: [0, 0, 320, 200], code: 'KeyY' });
        else for (const [i, code] of (['KeyY', 'KeyN'] as const).entries()) { const at = v.shown.inn?.answers?.[i] ?? v.frame.buttons[i]; if (at) hot.push({ rect: at, code }); }
      }
      if (picking && windows) paintBoxes(screen, windows, [picking.box()]);
      if (dos) dos.merge(screen, sheets.palette, image.data);
      else for (let i = 0; i < screen.length; i++) image.data.set([...(sheets.palette[screen[i]!] ?? [0, 0, 0]), 255], i * 4);
      c.putImageData(image, 0, 0);
    },
    dispose() { stream?.stop(); },
  };
}

/** the keys a waiting question takes, as buttons for the mouse: what the key map itself answers to */
function keyRow(v: Mm3View): [string, string][] {
  const state = { ask: v.ask?.kind ?? null, screen: v.screen?.kind ?? null, fight: v.fight !== null };
  const codes: [string, string][] = [['Esc', 'Escape'], ...'YN123456789ABCDEFGHIJKLMOPQRSTUVWXZ'.split('').map((c): [string, string] => [c, c >= '0' && c <= '9' ? `Digit${c}` : `Key${c}`])];
  const ask = v.ask?.kind;
  return codes.filter(([label, code]) => {
    const own = panelKey(state, code);
    if (own !== undefined) return own !== null;
    // left to the shell's key map: a yes / no question and a choice of member
    return ask === 'yesno' ? label === 'Y' || label === 'N' : ask === 'pick' && (label === 'Esc' || (label >= '1' && label <= String(v.party.length)));
  });
}
