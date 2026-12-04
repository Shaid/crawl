/**
 * MM2 original mode, the front end's picture (game-rules 19): the screen a front-end routine shows is composed by replaying the routine itself (`rules9.ts`,
 * harness-verified picture at every key wait) from the snapshot the engine took when the screen opened, with the keys given so far, onto a `TextScreen` and the
 * executable's own strings; the routines draw on two pages and page 0 is the one shown. The title (intro.32 clip 3 with the clip animation) and the menu strip
 * are drawn by the view; the menu labels are the overlay's own strings (OVL+0x2DDA's LEA sites), read from the user's executable.
 */
import type { Mm2State } from '../../mm2/remake/engine';
import { playFront } from '../../mm2/remake/front';
import type { FeText, FeTty, MenuItem } from '../../mm2/rules9';
import { TextScreen } from './textscreen';
import type { Mm2Exe } from './exe';

export const exeText = (exe: Mm2Exe): FeText => ({ pea: s => exe.peaString(s), ovl: s => exe.ovlPea(s), code: a => (a >= 0x100000 && a < 0x100000 + exe.code.length ? exe.cstr(a - 0x100000) : null) });

/** the front-end screen as the game shows it now (page 0; empty on the title) and the picture blits of the creation screen's animation since its band was last
 * cleared (OVL+0x175A: throw.32 clips at pixel-window coordinates, the band (8, 8)-(0x137, 0x4F) copied to page 0 after each) */
export function frontScreen(st: Mm2State, exe: Mm2Exe): { scr: TextScreen; blits: [number, number, number][] } {
  const scr = new TextScreen(), blits: [number, number, number][] = [];
  const w = st.fe;
  if (!w || w.screen === 'title') return { scr, blits };
  playFront(w, w.snap.clone(), scr as unknown as FeTty, exeText(exe), (name, args) => { if (name === 'blit') { if (args[0] === 0) blits.length = 0; blits.push([args[0], args[1], args[2]]); } });
  return { scr, blits };
}

/**
 * The menu strip OVL+0x2DDA builds (Intuition: the bar shows while the right button is held; the remake keeps it on the title): three menus at x = 0, 0x38, 0x70,
 * two items each, item widths 0x60 / 0x70 / 0x80 pixels by 0x0B. Labels: the LEA d16(PC) sites of the routine (titles OVL+0x32AE / 0x32E2 / 0x3312, items
 * OVL+0x2F60 / 0x2F68, 0x327A / 0x3282, 0x30EE / 0x30F6), the strings being the user's.
 */
export interface FeMenu { title: string; x: number; width: number; items: { label: string; item: MenuItem }[] }
export function menuStrip(exe: Mm2Exe): FeMenu[] {
  const s = (site: number) => { try { return String.fromCharCode(...exe.ovlLea(site)).trim(); } catch { return '?'; } };
  return [
    { title: s(0x32ae), x: 0x00, width: 0x60, items: [{ label: s(0x2f60), item: 'about' }, { label: s(0x2f68), item: 'town' }] },
    { title: s(0x32e2), x: 0x38, width: 0x70, items: [{ label: s(0x327a), item: 'backups' }, { label: s(0x3282), item: 'ram' }] },
    { title: s(0x3312), x: 0x70, width: 0x80, items: [{ label: s(0x30ee), item: 'roster' }, { label: s(0x30f6), item: 'create' }] },
  ];
}
