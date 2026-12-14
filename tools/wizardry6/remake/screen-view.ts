/**
 * The W6 remake's play screen from the engine state: the party records, formation positions and status tables are read from the engine's game memory at the game's
 * addresses (party count A4-15306, positions A4-15318, records A4-17922 + 432 i, tables A4-30602 from the user's Bane), the fonts and portraits from the user's files
 * (`W6World.screenFiles`), the command window's text from the decoded messages. Drawn by the ported routines (screen.ts); the 3D view is put into the drawing BitMap's
 * view window by the caller. Pure (no DOM), so the shell view and tests share it.
 */
import { W6Fonts, renderPlayScreen, statusTablesFrom, commandIcons, type W6Screen, type W6PlayWindows } from '../screen';
import { celsFromMazedata, topStrip, type W6Cels } from '../msgwin';
import { A4 } from './image';
import type { W6State } from './engine';

const G = (d: number) => A4 + d;

/** the top strip's inputs (LAB_054D): the six effect words A4-18138 + 4k, the facing A4-18328, the frame step A4-18308 */
export function topInputs(st: W6State): { eff: number[]; facing: number; k18308: number } {
  const m = st.m;
  return { eff: Array.from({ length: 6 }, (_, k) => m.s16(G(-18138) + 4 * k)), facing: st.pose.facing, k18308: m.s16(G(-18308)) };
}

/** the bytes the screen depends on (to redraw only on a change) */
export function screenKey(st: W6State, sidestep: boolean): string {
  const m = st.m, n = Math.max(0, Math.min(6, m.s16(G(-15306))));
  const t = topInputs(st);
  let h = `${st.mode}|${n}|${sidestep ? 1 : 0}|${t.eff.join(',')}|${t.facing}|${t.k18308}|`;
  for (let i = 0; i < n; i++) {
    h += m.s16(G(-15318) + 2 * i) + ':';
    const b = G(-17922) + i * 0x1b0;
    let x = 0;
    for (let k = 0; k < 0x1b0; k++) x = (Math.imul(x, 31) + m.u8(b + k)) | 0;
    h += x + ',';
  }
  return h;
}

export interface W6ScreenPicture { screen: W6Screen; windows: W6PlayWindows; indices: Uint8Array }

const celCache = new WeakMap<Uint8Array, W6Cels>();
/** the user's mazedata.ega as the compose list and graphics (parsed once per file) */
export function celsOf(st: W6State): W6Cels | undefined {
  const d = st.world.screenFiles?.mazedata;
  if (!d) return undefined;
  let c = celCache.get(d);
  if (!c) { c = celsFromMazedata(d); celCache.set(d, c); }
  return c;
}

/** LAB_054D on a built screen: the six effect pieces into the drawing BitMap, the top window presented. `toggle` = A4-11736 (the animation frame, 0 / 1) */
export function drawTop(st: W6State, pic: { screen: W6Screen; windows: W6PlayWindows }, toggle: number): boolean {
  const cels = celsOf(st);
  if (!cels) return false;
  const t = topInputs(st);
  topStrip(pic.screen, pic.windows.top, cels, t.eff, toggle, t.facing, t.k18308);
  return true;
}

/** null when the user's files lack the fonts / portraits */
export function playScreenOf(st: W6State, sidestep = false, draw?: Uint8Array, toggle = 0): W6ScreenPicture | null {
  const f = st.world.screenFiles;
  if (!f) return null;
  const m = st.m, n = Math.max(0, Math.min(6, m.s16(G(-15306))));
  const party = Array.from({ length: n }, (_, i) => {
    const rec = new Uint8Array(0x1b0), b = G(-17922) + i * 0x1b0;
    for (let k = 0; k < 0x1b0; k++) rec[k] = m.u8(b + k);
    return { rec, pos: m.s16(G(-15318) + 2 * i) };
  });
  // the engine's template party (no formation written) stands in positions 0..n-1 (engine choice; the game's LAB_037C gives the first free position)
  if (new Set(party.map(p => p.pos)).size !== party.length || party.some(p => p.pos < 0 || p.pos > 5)) party.forEach((p, i) => { p.pos = i; });
  const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(G(-30602) + 2 * k)));
  const explore = st.mode === 'explore';
  const { screen, windows } = renderPlayScreen({ fonts: new W6Fonts({ wfont: f.wfont }), wport: f.wport, party, tables, msg: id => st.world.msg?.(id), explore, draw });
  if (explore && sidestep && windows.cmd) commandIcons(screen, windows.cmd, true);
  if (st.mode !== 'create') drawTop(st, { screen, windows }, toggle);
  return { screen, windows, indices: screen.indices() };
}
