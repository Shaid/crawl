/**
 * The pictures of a combat round, for the shell to play (game-rules section 46). The engine resolves a round at once and hands over a copy of the
 * state it started from (`RoundSnapshot`); this module runs the engine's own `doRound` on that copy again, this time with the combat screen under
 * it, and keeps the display at every scene step where it changed. It takes the same course by construction (same memory, same generator, same
 * code) and nothing it does reaches the engine's state. Pure (no DOM).
 */
import { allyRestore, allyShrink, combatOpen, haveAllies, roundClose, roundOpen } from '../combat-screen';
import { W6Fonts, renderPlayScreen, statusTablesFrom, PLANE } from '../screen';
import { W6RoundText } from '../round-text';
import { A4 } from './image';
import { MenuBytes } from './menu';
import { doRound, itemRecord, restoreRound, type RoundSnapshot, type W6State } from './engine';
import { bankFor } from './combat-view';
import { drawViewPixels } from './screen-view';
import { DELAY_STEP_MS } from '../sound-calls';
import { layerOf, type ArtLayer, type MonsterArt } from './monster-art';

export interface RoundFrame {
  /** scene steps run before the picture stands */
  step: number;
  /** the display, four planes */
  disp: Uint8Array;
  /** the members' records as their boxes on this display show them (for a screen that draws the party itself) */
  party: readonly Uint8Array[];
  /** the monsters in another picture set over this display (monster-art.ts), when one is on */
  layer?: ArtLayer | null;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

/**
 * null when the user's files lack the screen's graphics. `view` is the 3D view's colour indices (176 x 112) the fight stands in front of.
 * `onStep` (tests) sees the display and generator as each step starts. `end` is the state the copy reached.
 */
export function recordRound(st: W6State, snap: RoundSnapshot, view: Uint8Array | null, onStep?: (disp: Uint8Array, rng: readonly number[]) => void, art?: MonsterArt | null, layers = !!art):
  { frames: RoundFrame[]; steps: number; end: W6State } | null {
  const f = st.world.screenFiles;
  if (!f) return null;
  const twin = restoreRound(st, snap), m = twin.m;
  const n = Math.max(0, Math.min(6, m.s16(A4 - 15306)));
  const party = Array.from({ length: n }, (_, i) => {
    const rec = new Uint8Array(0x1b0), b = A4 - 17922 + i * 0x1b0;
    for (let k = 0; k < 0x1b0; k++) rec[k] = m.u8(b + k);
    return { rec, pos: m.s16(A4 - 15318 + 2 * i) };
  });
  if (new Set(party.map((p) => p.pos)).size !== party.length || party.some((p) => p.pos < 0 || p.pos > 5)) party.forEach((p, i) => { p.pos = i; });
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(A4 - 30602 + 2 * k)));
  const msg = (id: number): string | undefined => twin.world.msg?.(id);
  const { screen, windows } = renderPlayScreen({ fonts: new W6Fonts({ wfont: f.wfont }), wport: f.wport, party, tables, msg, explore: true });
  // the screen as LAB_0C9F leaves it: the combat windows, the order menu's windows, the allies' line under the shrunken view
  const om = new MenuBytes(m);
  const cw = combatOpen(screen, windows);
  if (snap.resume) roundClose(screen, windows, cw);   // after an equip order's sheet the driver goes on without an order menu
  else roundOpen(screen, windows, cw, om, A4, msg);
  const allies = !snap.resume && haveAllies(om, A4);
  if (allies) allyShrink(screen, windows, cw, om, A4, msg);
  screen.flush();
  if (view) { drawViewPixels(screen, view); screen.present(windows.view); }
  // the allies' window goes and the view is whole again before the frame that runs next; the display keeps the old line until something draws there
  if (allies) allyRestore(screen, windows, cw);

  let boxes: readonly Uint8Array[] = party.map((p) => p.rec);
  const layerNow = (): ArtLayer | null => (layers ? layerOf(art ?? null, screen, windows.view) : null);
  const frames: RoundFrame[] = [{ step: 0, disp: screen.disp.slice(), party: boxes, ...(layers ? { layer: layerNow() } : {}) }];
  let steps = 0, shown = art?.shown ?? null;
  const from = art?.now ?? 0;
  const keep = (): void => {
    if (same(frames[frames.length - 1]!.disp, screen.disp) && (!art || art.shown === shown)) return;
    shown = art?.shown ?? null;
    frames.push({ step: steps, disp: screen.disp.slice(), party: boxes, ...(layers ? { layer: layerNow() } : {}) });
  };
  const text = new (class extends W6RoundText {
    override box(i: number, struck = false): void { super.box(i, struck); boxes = boxes.map((r, k) => (k === i ? this.record(i) : r)); }
  })({
    s: screen, ws: windows, m, a4: A4, msg,
    itemName: (id) => { const r = itemRecord(twin.world, id); const end = r.indexOf(0); return r.slice(0, end < 0 ? r.length : end); },
  });
  doRound(twin, () => undefined, snap.ordered, (scene) => ({
    scene: (() => {
      const c = scene({ step: () => { keep(); onStep?.(screen.disp, twin.rng.s); steps++; if (art) art.now = from + steps * DELAY_STEP_MS; } });
      c.bank = bankFor(twin, m).bank;
      c.draw = screen.draw;
      c.plane = PLANE;
      if (art) c.skin = art;
      c.io.redraw = ((inner) => () => { if (view) drawViewPixels(screen, view); inner(); })(c.io.redraw);
      c.io.present = () => screen.present(windows.view);
      c.io.picFile = (p) => twin.world.screenFiles?.pics?.[p];
      return c;
    })(),
    text,
    ui: { s: screen, ws: windows, cw, msg },
    begin: () => { if (!snap.resume) roundClose(screen, windows, cw); screen.flush(); },
  }), snap.resume);
  screen.flush();
  keep();
  return { frames, steps, end: twin };
}
