/**
 * The shell picture: the game's 320 x 200 play screen (or, without the extracted pages, the bare view). Every press
 * goes to the engine as screen coordinates; the engine matches it against the game's button rectangles.
 */
import type { ViewContext, ViewSurface } from '../../remake/registry';
import type { EotbState, EotbView } from './engine';
import { drawScreen, drawView, parseWallSet, type Image, type Text, type WallSet, type WallSetJson } from './draw';
import { parseGfx, type Gfx, type GfxJson } from './levels';

/** the name of the front end's slot the camp saves to and loads from */
export const SAVE_SLOT = 'eob save';

export async function createEotbView(ctx: ViewContext): Promise<ViewSurface> {
  const c = ctx.canvas.getContext('2d')!;
  const sets = new Map<string, WallSet | null>();
  const small = document.createElement('canvas');
  const gfx: Gfx | null = await fetch(`${ctx.assetBase}/gfx.json`).then(r => (r.ok ? r.json() as Promise<GfxJson> : null)).then(j => j && parseGfx(j)).catch(() => null);
  const load = (name: string) => {
    sets.set(name, null);
    fetch(`${ctx.assetBase}/wallsets/${name.toLowerCase()}.json`)
      .then(r => (r.ok ? r.json() as Promise<WallSetJson> : Promise.reject(new Error(`${r.status}`))))
      .then(j => { sets.set(name, parseWallSet(j)); last = ''; })
      .catch(e => ctx.setStatus(`wall set ${name}: ${e}`));
  };
  let last = '';
  const put = (p: Image, x: number, y: number, w: number, h: number, texts: Text[]) => {
    small.width = p.width; small.height = p.height;
    const s = small.getContext('2d')!;
    const img = s.createImageData(p.width, p.height);
    img.data.set(p.data);
    s.putImageData(img, 0, 0);
    s.font = '7px monospace';
    s.textBaseline = 'top';
    for (const t of texts) { s.fillStyle = t.light ? '#ddd' : '#000'; s.fillText(t.s, t.x, t.y); }
    c.fillStyle = '#000';
    c.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    c.imageSmoothingEnabled = false;
    c.drawImage(small, x, y, w, h);
  };
  // the game's button records, read by the screen layout through the view
  let buttons: EotbView['buttons'] = [], naming = false, picking = false;
  const full = () => ctx.canvas.width / 320;
  // the camp's Save and Load Game: the game keeps one save, here one slot of the front end
  let slotBusy = false;
  const useSlot = async (job: 'save' | 'load') => {
    let ok = false;
    try {
      // the saved game opens outside the camp, as a loaded one does in the original
      if (job === 'save' && ctx.saveSlot) { ctx.saveSlot(SAVE_SLOT, { ...(ctx.state() as EotbState), camp: null, slot: null }); ok = true; }
      else if (job === 'load' && ctx.loadSlot) ok = await ctx.loadSlot(SAVE_SLOT);
    } catch { ok = false; }
    slotBusy = false;
    if (job === 'save' || !ok) ctx.command({ kind: 'slot-done', ok });
  };
  return {
    render(view) {
      const v = view as EotbView;
      if (v.slot && !slotBusy) { slotBusy = true; queueMicrotask(() => { void useSlot(v.slot!); }); }
      const set = sets.get(v.wallSet);
      if (set === undefined) load(v.wallSet);
      if (!set) return;
      buttons = v.buttons;
      naming = v.create?.at === 'name';
      picking = v.create?.at === 'pick' && v.create.lines.at(-1)?.text === 'PLAY';
      if (v.create?.stars) Object.assign(v.create, { frame: Math.floor(performance.now() / 110) % 10 });
      const key = JSON.stringify([v.level, v.x, v.y, v.facing, v.ops, v.members, v.page, v.held, v.book, v.pick, v.camp, v.create, v.meeting, v.swap, v.info, v.log, v.walls.join(''), v.vmp.join('')]);
      if (key === last) return;
      last = key;
      if (!gfx) { put(drawView(v, set, null), 28, 10, 264, 180, []); return; }
      const { image, texts } = drawScreen(v, set, gfx, i => buttons[i]!);
      put(image, 0, 0, 320 * full(), 200 * full(), texts);
    },
    key(e) {
      // the game's own shortcut on the finished party's screen
      if (picking && e.code === 'KeyP') { if (e.type === 'down') ctx.command({ kind: 'camp-line', line: 4 }); return true; }
      // a new member's name is typed: letters and Backspace go to it instead of the walking keys
      if (!naming || e.code === 'Enter' || e.code.startsWith('Arrow') || e.code === 'Escape' || !e.key) return false;
      if (e.key !== 'Backspace' && e.key.length !== 1) return false;
      if (e.type === 'down') ctx.command({ kind: 'name-key', key: e.key });
      return true;
    },
    pointer(e) {
      if (e.type !== 'down') return;
      if (gfx) ctx.command({ kind: 'press', x: Math.floor(e.x / full()), y: Math.floor(e.y / full()), ...(e.button === 'right' ? { right: true } : {}) });
      else if (e.x >= 28 && e.x < 292 && e.y >= 10 && e.y < 190) ctx.command({ kind: 'click' });
    },
    dispose() { /* nothing added to the page */ },
  };
}
