/**
 * Wizardry 6 (Amiga): the message lines and member boxes a combat round prints (game-rules section 46). Ports of Bane's LAB_0DBA (a combatant's
 * name), LAB_0DBD (the word-wrapping printer), LAB_0DC6 / LAB_0DC8 (a centred line), LAB_0DC9 (three pieces on one line), LAB_0E27 (a row
 * cleared) and LAB_0DFE's box redraw, checked with the whole round against the game (oracle/roundplay.py). Text comes from the caller (the
 * user's files); nothing here changes the rules' memory or draws a random number.
 */
import { blankLine, type W6Bytes } from './combat-screen.ts';
import { memberBoxAt, statusTablesFrom, type W6PlayWindows, type W6Screen } from './screen.ts';

export interface W6RoundTextDeps {
  s: W6Screen; ws: W6PlayWindows; m: W6Bytes; a4: number;
  /** a message by id (MSG.DBS) */
  msg(id: number): string | undefined;
  /** an item's name by its id (the first string of its record) */
  itemName(id: number): Uint8Array;
}

export type W6Str = Uint8Array | string;
const bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);
const toBytes = (s: W6Str): Uint8Array => (typeof s === 'string' ? bytes(s) : s);

export class W6RoundText {
  private readonly d: W6RoundTextDeps;
  constructor(d: W6RoundTextDeps) { this.d = d; }

  /** the string at `a` in the rules' memory */
  cstr(a: number): Uint8Array {
    const out: number[] = [];
    for (let i = 0; i < 256; i++) { const v = this.d.m.u8(a + i); if (!v) break; out.push(v); }
    return Uint8Array.from(out);
  }
  msg(id: number): Uint8Array { return bytes(this.d.msg(id & 0xffff) ?? ''); }
  num(v: number): Uint8Array { return bytes(String((v << 16) >> 16)); }
  itemName(id: number): Uint8Array { return this.d.itemName(id); }
  /** LAB_0DBA(g, i) */
  name(g: number, i: number): Uint8Array {
    const { m, a4 } = this.d;
    if (g === 0) return this.cstr(a4 - 17922 + i * 0x1b0);
    const G = m.u32(a4 - 15266 + 4 * g), R = m.u32(a4 - 15294 + 4 * g);
    return this.cstr(R + 32 * m.u8(G + 412));
  }

  clear(redraw: number): void { this.d.s.clear(this.d.ws.msg, redraw); }
  /** CODE+0x3f4 on the message window: columns x0..x1 of rows y0..y1 */
  blank(x0: number, y0: number, x1: number, y1: number): void { blankLine(this.d.s, this.d.ws.msg, x0, y0, x1, y1); }
  gotoxy(x: number, y: number): void { this.d.s.gotoxy(this.d.ws.msg, x, y); }
  /** LAB_0E27(n) before its delay */
  e27(n: number): void { this.blank(0, n, 39, n); this.gotoxy(1, n); }
  private newline(): void { const w = this.d.ws.msg; this.d.s.gotoxy(w, 0, (w.cy + 1) % w.h); }

  /** LAB_0DBD: word by word, a space after each; a word that does not fit starts the next row */
  print(str: W6Str, colour: number): void {
    const { s, ws } = this.d, win = ws.msg;
    let t = toBytes(str);
    while (t.length) {
      const sp = t.indexOf(0x20);
      const len = sp >= 0 ? sp : t.length;
      if (win.cx + len + 1 > win.w) this.newline();
      if (win.cx === 0) win.cx++;
      s.putsText(win, t.subarray(0, len), colour);
      win.cx = (win.cx + 1) & 0xff;
      t = sp >= 0 ? t.subarray(sp + 1) : t.subarray(t.length);
    }
  }
  /** LAB_0DC6: centred on row y */
  line(str: W6Str, colour: number, y: number): void {
    const t = toBytes(str);
    this.gotoxy(Math.max(0, 20 - Math.trunc((t.length + 1) / 2)), y);
    this.print(t, colour);
  }
  /** LAB_0DC8: a message centred on row y */
  say(id: number, colour: number, y: number): void { this.line(this.msg(id), colour, y); }
  /** LAB_0DC9: up to three pieces centred on the current row */
  three(a: W6Str, b: W6Str, c: W6Str, ca: number, cb: number, cc: number): void {
    const parts = [toBytes(a), toBytes(b), toBytes(c)], colours = [ca, cb, cc];
    const total = parts.reduce((n, p) => n + p.length + (p.length ? 1 : 0), 0);
    this.gotoxy(Math.max(0, 20 - Math.trunc(total / 2)), this.d.ws.msg.cy);
    parts.forEach((p, i) => { if (p.length) this.print(p, colours[i]!); });
  }

  /** member i's record with what LAB_0D6A writes back from the combat struct: what the box shows */
  record(i: number): Uint8Array {
    const { m, a4 } = this.d, P = a4 - 17922 + i * 0x1b0, M = m.u32(a4 - 15266) + i * 44, rec = new Uint8Array(0x1b0);
    for (let k = 0; k < 0x1b0; k++) rec[k] = m.u8(P + k);
    rec[24] = m.u8(M + 2); rec[25] = m.u8(M + 3); rec[28] = m.u8(M + 6); rec[29] = m.u8(M + 7); rec[417] = m.u8(M + 34);
    for (let k = 0; k < 10; k++) rec[290 + k] = m.u8(M + 14 + k);
    rec[420] = m.u8(M + 35);
    return rec;
  }
  /** LAB_0DFE's redraw of member i's box: the record with what LAB_0D6A writes back from the combat struct; `struck` shows the name highlighted */
  box(i: number, struck = false): void {
    const { s, ws, m, a4 } = this.d;
    const P = a4 - 17922 + i * 0x1b0, rec = this.record(i);
    const tables = statusTablesFrom(Array.from({ length: 16 }, (_, k) => m.u16(a4 - 30602 + 2 * k)));
    const name = this.cstr(P);
    memberBoxAt(s, i % 2 === 0 ? ws.left : ws.right, 0, Math.trunc(i / 2) * 4, rec, m.u16(a4 - 15318 + 2 * i), tables, struck ? (win) => {
      s.putsText(win, name, -4);
      for (let n = name.length; n < 7; n++) s.putTile(win, 0x20, 3);
    } : undefined);
  }
}
