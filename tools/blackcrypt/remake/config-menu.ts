/**
 * BlackCrypt's configuration menu (game-rules 31.4): a port of the main executable's LAB_007C and its key definition screen LAB_0067, on BlackCrypt's menu screen
 * (`menu-screen.ts`), reached from the main menu's third item. The 8 configuration bytes are Configuration.Dat (A4-32586..-32579): 0..5 the six movement keys (Amiga raw
 * codes: back, forward, left, right, turn left, turn right; game-rules 17.6), 6 floppy / hard disk (not changed here), 7 the pointer setting (the cursor item drawn on the
 * pointer, game-rules 31.5).
 *
 *   LAB_007C   copy the 8 bytes aside; BltClear; draw the screen (LAB_0064: a centred title at row 5, items at rows 8 (define keys), 10 (the pointer setting: one of two
 *              texts by byte 7), 12 (save), 14 (load), 16 (exit)); border and fade in (LAB_004C); then the click wait LAB_0057(6) until done:
 *                1 the key screen LAB_0067
 *                2 byte 7 ^= 1, the row-10 item redrawn (no fade)
 *                3 fade out (LAB_004D), the disk check (LAB_0030: nothing on a hard disk, byte 6 = 1), Open(Configuration.dat, new); opened: Write 8 bytes, Close, done (2);
 *                  not: the page LAB_008A(text) (with the click prompt), fade out, the screen again, fade in
 *                4 the same with Open(old) and Read 8 bytes into the configuration; done (2)
 *                5 fade out, done (1)
 *                6 (row 18, no item drawn) nothing
 *              done 1 (exit) copies the 8 bytes back: **changes that were not saved or loaded are dropped** (code, harness).
 *   LAB_0067   fade out; title at row 5 (the define item's own text), a hint at row 18; the first binding's line (prefix + name) as an item at row 10; fade in. Then for each
 *              binding while Esc has not been pressed: a line of spaces at row 14 (erasing a refusal); the binding's line at row 10 (written over the last one, overwriting: a shorter line keeps the
 *              old tail); Wait / GetMsg: a RAWKEY key-down (class 0x400, code bit 7 clear) ends the wait: Esc (0x45) aborts; a key already given to an earlier binding of
 *              this round, or Esc / F1-F5 (0x50..0x54), is refused (the refusal line at row 14, wait again); otherwise it is the binding's key. Every message of the batch
 *              is handled (two keys in one batch bind two bindings). Finished (not aborted): the six keys go into bytes 0..5. Then fade out, the menu screen, fade in.
 * Harness: `oracle_menu.c` runs LAB_007C for real (`make_vectors_menu.py` family `config`; `config-menu.test.ts`): every WaitTOF's screen / palette hash, the batches,
 * the Open / Read / Write calls with the bytes written, the configuration at the return.
 * Every string is the executable's own, read where the code points (`parseConfig`, instruction-checked); nothing of the game is in this file.
 * Not modelled: the disk check on a floppy configuration (byte 6 = 0: LAB_0030's requester loop), more than six keys in one batch (the code would write past its
 * 6-byte buffer into its stack frame).
 */
import { exeString, MenuMachine, type MenuExe, type MenuMsg, type MenuYield } from './menu-screen';
import { fnv1a } from './ending';

export interface ConfigDef {
  title: number; define: number; ptrOn: number; ptrOff: number; save: number; load: number; exit: number;
  keysTitle: number; hint: number; blank: number; refused: number;
  /** per binding 0..5: the prefix and the name strings joined into its line */
  lines: [number, number][];
  saveFail: number; loadFail: number;
}

const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const s16 = (b: Uint8Array, o: number) => (u16(b, o) << 16) >> 16;
const _ = null;
function findAll(b: Uint8Array, pat: (number | null)[], from = 0, to = b.length): number[] {
  const out: number[] = [];
  for (let i = from; i + pat.length <= to; i += 2) { let ok = true; for (let k = 0; k < pat.length; k++) if (pat[k] !== null && b[i + k] !== pat[k]) { ok = false; break; } if (ok) out.push(i); }
  return out;
}
const one = (b: Uint8Array, pat: (number | null)[], from?: number, to?: number) => { const m = findAll(b, pat, from, to); if (m.length !== 1) throw new Error(`BlackCrypt: pattern found ${m.length} times`); return m[0]; };
const rel = (c: Uint8Array, at: number) => at + s16(c, at);
const hi = (v: number) => (v >> 8) & 0xff, lo = (v: number) => v & 0xff;

/** locate the configuration menu's strings in the user's BlackCrypt (null when the code is not the shape the port knows) */
export function parseConfig(exe: MenuExe): ConfigDef | null {
  const c = exe.code;
  try {
    const call = (at: number, fn: number) => u16(c, at) === 0x4eba && rel(c, at + 2) === fn;
    // LAB_0064: the screen. MOVE.W #5; PEA title; JSR centred; MOVE.W #8; PEA; JSR item; TST.B -32579(A4); LEA 12(A7),A7; BEQ.S; MOVE.W #10; PEA on; JSR item; ADDQ.W #6,A7;
    // BRA.S; MOVE.W #10; PEA off; JSR item; ADDQ.W #6,A7; MOVE.W #12 / #14 / #16; PEA; JSR item
    const L = (row: number) => [0x3f, 0x3c, 0x00, row, 0x48, 0x7a, _, _, 0x4e, 0xba, _, _];
    const s = one(c, [0x4e, 0x55, 0x00, 0x00, ...L(5), ...L(8), 0x4a, 0x2c, 0x80, 0xbd, 0x4f, 0xef, 0x00, 0x0c, 0x67, _, ...L(10), 0x5c, 0x4f, 0x60, _, ...L(10), 0x5c, 0x4f, ...L(12), ...L(14), ...L(16)]);
    const str = (at: number) => rel(c, at + 6);   // the PEA operand of an L() block at `at`
    const b0 = s + 4, b1 = b0 + 12, b2 = b1 + 12 + 10, b3 = b2 + 12 + 4, b4 = b3 + 12 + 2, b5 = b4 + 12, b6 = b5 + 12;
    if (!call(b0 + 8, exe.centredAt) || ![b1, b2, b3, b4, b5, b6].every(b => call(b + 8, exe.itemAt))) return null;
    // LAB_0067: LINK.W A5,#-40; MOVEM.L D2-D6,-(A7); JSR LAB_004D; MOVE.W #5; PEA title; JSR centred; MOVE.W #18; PEA hint; JSR centred; MOVEQ #0,D5; MOVE.W D5,D6
    const k = one(c, [0x4e, 0x55, 0xff, 0xd8, 0x48, 0xe7, 0x3e, 0x00, 0x4e, 0xba, _, _, ...L(5), ...L(18), 0x7a, 0x00, 0x3c, 0x05]);
    if (!call(k + 12 + 8, exe.centredAt) || !call(k + 24 + 8, exe.centredAt)) return null;
    // LAB_007C (right after LAB_0067): LINK.W A5,#-20; MOVEM.L D2-D4,-(A7); LEA -8(A5),A0; LEA -32586(A4),A1
    const m = one(c, [0x4e, 0x55, 0xff, 0xec, 0x48, 0xe7, 0x38, 0x00, 0x41, 0xed, 0xff, 0xf8, 0x43, 0xec, 0x80, 0xb6]);
    if (m < k) return null;
    const end = m;
    // the binding lines: PEA prefix; PEA -36(A5); JSR strcpy; PEA name; PEA -36(A5); JSR strcat; MOVE.W #10; PEA -36(A5); JSR item
    const lp = findAll(c, [0x48, 0x7a, _, _, 0x48, 0x6d, 0xff, 0xdc, 0x4e, 0xba, _, _, 0x48, 0x7a, _, _, 0x48, 0x6d, 0xff, 0xdc, 0x4e, 0xba, _, _, 0x3f, 0x3c, 0x00, 0x0a, 0x48, 0x6d, 0xff, 0xdc, 0x4e, 0xba, _, _], k, end);
    if (lp.length !== 6 || !lp.every(o => call(o + 32, exe.itemAt))) return null;
    // the dispatch on D5: CMPI.W #6,D0; BCC.S; ADD.W D0,D0; MOVE.W table(PC,D0.W),D0; JMP base(PC,D0.W): entries 1..5 go to the five redraw blocks
    const j = one(c, [0x0c, 0x40, 0x00, 0x06, 0x64, _, 0xd0, 0x40, 0x30, 0x3b, 0x00, _, 0x4e, 0xfb, 0x00, _], k, end);
    const table = j + 10 + ((c[j + 11] << 24) >> 24), base = j + 14 + ((c[j + 15] << 24) >> 24);
    const lines: [number, number][] = [[rel(c, lp[0] + 2), rel(c, lp[0] + 14)]];
    for (let d = 1; d < 6; d++) { const t = base + s16(c, table + 2 * d); const i = lp.indexOf(t); if (i < 1) return null; lines.push([rel(c, t + 2), rel(c, t + 14)]); }
    // the blank line (spaces: it erases a refusal) and the refusal: MOVE.W #14; PEA; JSR centred (in that order)
    const r14 = findAll(c, L(14), k, end).filter(o => call(o + 8, exe.centredAt));
    if (r14.length !== 2) return null;
    // LAB_007C's two failure pages: PEA text; JSR LAB_008A / BSR.S LAB_008A
    const fails = findAll(c, [0x48, 0x7a, _, _], m, exe.pageAt).filter(o => call(o + 4, exe.pageAt) || (c[o + 4] === 0x61 && c[o + 5] !== 0 && o + 6 + ((c[o + 5] << 24) >> 24) === exe.pageAt));
    if (fails.length !== 2) return null;
    return {
      title: str(b0), define: str(b1), ptrOn: str(b2), ptrOff: str(b3), save: str(b4), load: str(b5), exit: str(b6),
      keysTitle: rel(c, k + 12 + 6), hint: rel(c, k + 24 + 6), blank: rel(c, r14[0] + 6), refused: rel(c, r14[1] + 6), lines,
      saveFail: rel(c, fails[0] + 2), loadFail: rel(c, fails[1] + 2),
    };
  } catch { return null; }
}

/** a page's lines as LAB_008A takes them: NUL-ended strings from `off` until an empty one */
export function exeLines(exe: MenuExe, off: number): Uint8Array[] {
  const out: Uint8Array[] = [];
  for (let o = off, i = 0; i < 24; i++) { const s = exeString(exe, o); if (!s.length) break; out.push(s); o += s.length + 1; }
  return out;
}

/** the file requests the configuration menu makes: write the 8 bytes / read them; answered with { open, bytes } (bytes = what the Read delivered, null = nothing) */
export type ConfigYield = MenuYield | { cfgWrite: Uint8Array } | { cfgRead: true };
export interface CfgAnswer { open: boolean; bytes?: Uint8Array | null }
/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- the screen routines get batches, the file requests an answer */
export type ConfigGen<T> = Generator<ConfigYield, T, any>;

const cat = (a: Uint8Array, b: Uint8Array) => { const o = new Uint8Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

export class ConfigMenu {
  readonly m: MenuMachine; readonly def: ConfigDef; readonly exe: MenuExe;
  /** the 8 configuration bytes (A4-32586..-32579), changed in place */
  readonly cfg: Uint8Array;
  constructor(m: MenuMachine, def: ConfigDef, cfg: Uint8Array) { this.m = m; this.def = def; this.exe = m.exe; this.cfg = cfg; }
  private s(off: number) { return exeString(this.exe, off); }
  /** LAB_0064 */
  draw() {
    const d = this.def, m = this.m;
    m.centred(this.s(d.title), 5); m.item(this.s(d.define), 8); m.item(this.s(this.cfg[7] ? d.ptrOn : d.ptrOff), 10);
    m.item(this.s(d.save), 12); m.item(this.s(d.load), 14); m.item(this.s(d.exit), 16);
  }
  private *in(): ConfigGen<void> { this.m.border(); yield* this.m.fadeIn(); }                 // LAB_004C
  private *out(): ConfigGen<void> { yield* this.m.fadeOut(); this.m.clear(); }               // LAB_004D
  /** LAB_007C: 1 = left by exit (the bytes as they were), 2 = saved or loaded */
  *run(): ConfigGen<number> {
    const back = this.cfg.slice(); let d3 = 0;
    this.m.clear(); this.draw(); yield* this.in();
    while (!d3) {
      const d4 = yield* this.m.clickWait(6);
      if (d4 === 1) yield* this.keys();
      else if (d4 === 2) { this.cfg[7] ^= 1; this.m.item(this.s(this.cfg[7] ? this.def.ptrOn : this.def.ptrOff), 10); }
      else if (d4 === 3 || d4 === 4) {
        yield* this.out();
        const a = (yield d4 === 3 ? { cfgWrite: this.cfg.slice() } : { cfgRead: true }) as CfgAnswer;
        if (a.open) { if (d4 === 4 && a.bytes) this.cfg.set(a.bytes.subarray(0, 8)); d3 = 2; }
        else { yield* this.m.page(exeLines(this.exe, d4 === 3 ? this.def.saveFail : this.def.loadFail), 0, false); yield* this.out(); this.draw(); yield* this.in(); }
      }
      else if (d4 === 5) { yield* this.out(); d3 = 1; }
    }
    if (d3 === 1) this.cfg.set(back);
    return d3;
  }
  /** LAB_0067 */
  *keys(): ConfigGen<void> {
    const d = this.def, m = this.m, keys = new Uint8Array(8);
    yield* this.out();
    m.centred(this.s(d.keysTitle), 5); m.centred(this.s(d.hint), 18);
    let d5 = 0, d6 = 0;
    const line = (i: number) => cat(this.s(d.lines[i][0]), this.s(d.lines[i][1]));
    m.item(line(0), 10);
    yield* this.in();
    while (!d6 && d5 <= 5) {
      m.centred(this.s(d.blank), 14);
      if (d5 > 0) m.item(line(d5), 10);
      let d3 = 1;
      while (d3 && !d6) {
        const batch = ((yield 'wait') as MenuMsg[] | undefined) ?? [];
        for (const msg of batch) {
          if ((msg.cls ?? 8) !== 0x400 || d6 || (msg.code & 0x80)) continue;
          d3 = 0; const d2 = msg.code & 0xff;
          if (d2 === 0x45) { d6 = 1; continue; }
          for (let i = 0; i <= d5 - 1; i++) if (keys[i] === d2) d3 = 1;
          if (d2 === 0x45 || (d2 >= 0x50 && d2 <= 0x54)) d3 = 1;
          if (d3) m.centred(this.s(d.refused), 14);
          else if (d5 < 8) keys[d5++] = d2;
        }
      }
    }
    if (!d6) this.cfg.set(keys.subarray(0, 6));
    yield* this.out(); this.draw(); yield* this.in();
  }
}

/** a run in the oracle's trace format (`oracle_menu.c`, call `config`): the batches in order; `file` = the Read's bytes (null: none), `open` = whether Open succeeds */
export function configTrace(exe: MenuExe, def: ConfigDef, cfg0: Uint8Array, file: Uint8Array | null, open: boolean, batches: MenuMsg[][], patch?: (c: ConfigMenu) => void): string {
  const m = new MenuMachine(exe); for (let i = 0; i < 32; i++) m.shown[i] = 0;
  const cm = new ConfigMenu(m, def, cfg0.slice()); patch?.(cm);
  const out: string[] = []; let lastS = -1, lastP = -1, run = 0;
  const flush = () => { if (run) { out.push(`t${run}`); run = 0; } };
  const hx = (v: number) => v.toString(16).padStart(8, '0');
  const hex = (b: Uint8Array) => [...b].map(v => v.toString(16).padStart(2, '0')).join('');
  const palHash = () => { const b = new Uint8Array(64); for (let i = 0; i < 32; i++) { b[2 * i] = hi(m.shown[i]); b[2 * i + 1] = lo(m.shown[i]); } return fnv1a(b); };
  const gen = cm.run(); let bi = 0; let inp: unknown;
  for (;;) {
    const r = gen.next(inp); inp = undefined;
    if (r.done) break;
    const y = r.value;
    if (y === 'tof') { const s = fnv1a(m.bmp), p = palHash(); if (s !== lastS || p !== lastP) { flush(); out.push(`T${hx(s)}.${hx(p)}`); lastS = s; lastP = p; } else run++; }
    else if (y === 'wait') { if (bi >= batches.length) { flush(); out.push('E'); return out.join(' '); } flush(); out.push(`W${bi}`); inp = batches[bi++]; }
    else if ('cfgWrite' in y) { flush(); out.push(open ? 'o1' : 'o0'); if (open) out.push(`w${hex(y.cfgWrite)}`); inp = { open }; }
    else { flush(); out.push(open ? 'o1' : 'o0'); if (open) out.push('r'); inp = { open, bytes: file }; }
  }
  flush(); out.push(`x.${hex(cm.cfg)}.${hx(fnv1a(m.bmp))}`);
  return out.join(' ');
}
