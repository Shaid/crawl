/**
 * The square-event runner OV4+0x9B86. It reads the loaded map's event index (10 bytes a record at A4+0x5C22: x, y,
 * side, line, data offset), runs the lines of the party's square in order and returns the program's result word.
 * Screen, sound, the field routines and the services are the host's, named as in `rules_oracle/rules8.py`; only the
 * arguments that carry meaning are passed. Text is never read here: the host is told to copy from a data address.
 */
import { g, type Mem } from './rules-mem';

export interface EventHost {
  call(name: string, args: number[]): number;
  /** set by the runner: the running line's offset, which the program holds in D4 while it calls the field test */
  at?: number;
}
export interface EventOpts { noFacing?: boolean; unsignedParams?: boolean; noCallStack?: boolean }
export interface EventResult { ret: number; ending: boolean }

const u8 = (v: number) => v & 0xff;
const u16 = (v: number) => v & 0xffff;
const u32 = (v: number) => v >>> 0;
const s16 = (v: number) => (v << 16) >> 16;

/** the overlay's own format strings, by offset (only compared, never read) */
export const FMT = { again: 0xb594, sign: 0xb598, sign2: 0xb5ad, sign3: 0xb5be, arrive: 0xb5cf, kindA: 0xb5dc, kindB: 0xb5e5, special: 0xb5ed, prompt: 0xb5f7 } as const;
/** stands for a buffer in the routine's stack frame */
export const LOCAL = 1;
/** fixed buffers, A4-relative */
export const BUF = { line: -0x1280, out: -0x1a86, title: -0x1154, sign: 0x3274, seed: -0x32c2 } as const;
/** object kinds that use the square up once their event has succeeded */
const SPENT = [4, 5, 12, 18, 20, 23, 33, 38, 40];

export function runSquareEvents(m: Mem, h: EventHost, o: EventOpts = {}): EventResult {
  const abs = (d: number) => u32(g(d));
  const call = (name: string, ...args: number[]) => h.call(name, args);
  const ebase = () => m.r32(g(0xcb6));
  let d4 = 0;                                     // offset of the running line in the event bytes
  const E = (i: number) => m.r8(ebase() + s16(d4) + i);
  const S = (i: number) => (o.unsignedParams ? E(i) : (E(i) << 24) >> 24);
  const strAt = (i: number) => u32(m.r32(g(0xcba)) + m.r16(g(0x5b96) + 2 * i));

  // the routine's frame, as words by offset: the call stack's arrays overlap its neighbours as in the program
  const frame = new Map<number, number>();
  const L = (off: number) => s16(frame.get(off) ?? 0);
  const set = (off: number, v: number) => { frame.set(off, u16(v)); };
  const LINE = -0x02, Y4 = -0x04, RESULT = -0x06, WHO = -0x08, ANSWER = -0x0a, FIRSTTYPE = -0x12, TOUCHED = -0x14, X = -0x16, Y = -0x18,
    DEPTH = -0x38, ARMED = -0x3a;
  let x5 = 0, modeWas = 0;

  const count = () => m.r8(g(-0x1672));
  const facing = () => m.r8(g(-0x1668));
  const lines = () => m.r16(g(0x7158));
  const obj = () => m.r8(g(-0x1044));
  const kind = () => m.r16(g(-0x1042) + obj() * 12 - 4);
  const rec = (i: number, k: number) => m.r16(g(0x5c22) + i * 10 + 2 * k);
  const closeText = () => { call('close', lines()); m.w16(g(0x7158), 0); };
  const closeIfText = () => { if (lines() !== 0) closeText(); };
  const redraw = () => { if (m.r8(g(0x7160)) === 0) call('redraw'); };
  const window = (str: number) => { h.call('open', [0, 0x8f, 0x140, 0x38, 1, 0x96, 4, 0x18, str]); m.w16(g(0x7158), lines() + 1); };
  const member = () => u16(L(WHO) - 1);
  const everyone = (f: (i: number) => boolean | void) => { for (let i = 0; i < count(); i++) if (f(i)) break; };

  // ── start ──
  call('cross');
  set(TOUCHED, 0);
  call('f8aee');
  modeWas = m.r8(g(-0x104a));
  const reward = () => (m.r8(g(0x709b)) | m.r32(g(0x70a0)) | m.r32(g(0x709c))) !== 0;
  const ITEMS = 60;
  if (reward()) {
    const b = m.r8(g(0x709b));
    m.w32(g(0x320e), m.r32(g(0x70a0))); m.w32(g(0x320a), m.r32(g(0x709c))); m.w8(g(0x3208), b);
    for (let i = 0; i < 10; i++) for (const k of [50, 40, 30, 20, 10, 0]) m.w8(g(0x3212) + k + i, m.r8(g(0x70a4) + k + i));
    m.w8(g(0x709b), 0); m.w32(g(0x709c), 0); m.w32(g(0x70a0), 0);
  } else {
    m.w8(g(0x3208), 0); m.w32(g(0x320a), 0); m.w32(g(0x320e), 0);
  }

  const restart = () => {
    m.w8(g(0x7160), 0); m.w16(g(0x7158), 0);
    set(LINE, 0); set(RESULT, 0);
    m.w8(g(0x70e2), 0); m.w8(g(0x7163), 0);
    set(ARMED, 0);
    set(X, m.r8(g(-0x1667))); set(Y, m.r8(g(-0x1666)));
    set(WHO, 1); m.w8(g(0x70e0), 1); m.w8(g(0x715f), 0); set(DEPTH, -1);
    call('fc934', 0);
  };
  /** removal of the square's event (and its object): opcode 0x0E and a spent object */
  const useUp = () => {
    for (let i = 0; i < m.r16(g(0x334a)); i++) {
      if (rec(i, 0) === m.r8(g(-0x1667)) && rec(i, 1) === m.r8(g(-0x1666))) m.w8(ebase() + rec(i, 4) + 5, 0);
    }
    if ((obj() !== 0 || L(ARMED) !== 0) && obj() !== 0) {
      m.w16(g(-0x1042) + obj() * 12 - 0xa, 0x80);
      m.w16(g(-0x1042) + obj() * 12 - 0xc, 0x80);
      const k = kind();
      if (k === 0x2d || k === 0x2e) {
        const x = m.r8(g(-0x1667)), y = m.r8(g(-0x1666));
        const side = u16(call('wall', x, y, 0x800)) !== 0 ? 8 : 0;
        call('setwall', m.r8(g(-0x1667)), m.r8(g(-0x1666)), 2, side);
        closeText();
        call('fc934', 1);
        call('redraw');
      }
    }
    m.w8(g(0x70e2), 0);
  };
  /** a typed value: 4 bytes for types 0x10 / 0x22, 2 for 0x19 / 0x23, else one; `at` is relative to the line */
  const value = (type: number, at: number): { v: number; n: number } => {
    if (type === 0x10 || type === 0x22) return { v: u32(((E(at + 3) << 24) | (E(at + 2) << 16) | (E(at + 1) << 8) | E(at)) >>> 0), n: 4 };
    if (type === 0x19 || type === 0x23) return { v: (E(at + 1) << 8) + E(at), n: 2 };
    return { v: E(at), n: 1 };
  };
  /** the (type, value) list of opcodes 0x0C, 0x14, 0x1C, 0x1D, 0x21: three pairs */
  const pairs = () => {
    const tA = S(6), a = value(tA, 7);
    let at = 7 + a.n;
    const tB = S(at);
    at += 1;
    const b = value(tB, at);
    at += b.n;
    const tC = S(at);
    at += 1;
    const c = value(tC, at);
    return { tA, a: a.v, tB, b: b.v, tC, c: c.v };
  };

  restart();
  let i = 0;
  let next: 'scan' | 'exit' = 'scan';
  let ending = false;

  /** one line; answers where to go: 'next' (next line), 'exit', or 'restart' */
  const run = (op: number): 'next' | 'exit' | 'ending' | 'restart' => {
    switch (op) {
      case 0x01: {
        redraw();
        if (m.r8(g(0x7163)) !== 0) { closeText(); m.w8(g(0x7163), 0); }
        if (lines() !== 0) { call('format', abs(BUF.out), FMT.again, abs(BUF.line)); call('print', abs(BUF.out)); }
        else window(abs(BUF.line));
        return 'next';
      }
      case 0x20: {
        redraw();
        call('format', abs(BUF.out), abs(BUF.line), u32(abs(-0xc78) + L(WHO) * 0x130 - 0x130));
        if (lines() !== 0) call('print', abs(BUF.out)); else window(abs(BUF.out));
        return 'next';
      }
      case 0x02: m.w32(g(BUF.seed + 2), m.r32(g(0xc76))); call('format', abs(BUF.sign), FMT.sign, abs(BUF.seed)); return 'next';
      case 0x03: call('format', abs(BUF.sign), FMT.sign2, abs(BUF.line)); return 'next';
      case 0x04: call('format', abs(BUF.sign), FMT.sign3, abs(BUF.line)); return 'next';
      case 0x05: {
        redraw();
        if (lines() !== 0 && m.r8(g(0x7163)) === 0) closeText();
        call('copy', abs(BUF.title), strAt(S(7)), 250);
        if (u16(call('talk', u16(S(8)), u16(S(9)), lines())) !== 0) set(LINE, S(0xa) - 1);
        if (lines() === 0) { m.w16(g(0x7158), 1); m.w8(g(0x7163), m.r8(g(0x7159))); }
        return 'next';
      }
      case 0x06: call('sound', u16(S(6))); return 'next';
      case 0x07: case 0x1f: {
        redraw();
        let map: number;
        if (S(6) !== 0) { map = S(6); x5 = S(7); set(Y4, S(8)); }
        else {
          const k = L(ANSWER) - 1;
          x5 = m.r8(g(-0x3dbb) + k); set(Y4, m.r8(g(-0x3dae) + k)); map = m.r8(g(-0x3dc8) + k);
          if (x5 === 0 && L(Y4) === 0) x5 = -1;
          call('sound', 0x33);
        }
        set(ANSWER, map);
        d4 = u16(S(5));
        const opcode = s16(d4);
        if (u16(m.r8(g(0xdb8))) !== u16(map)) {
          const here = m.r8(g(0xdb8));
          const name = map === 0x6a ? FMT.special : m.r32(g(-0x4946) + (map < 0x29 ? map - 1 : here - 1) * 4);
          const what = map < 0x29 || map === 0x6a ? FMT.kindA : FMT.kindB;
          call('format', abs(BUF.title), FMT.arrive, what, name);
          window(abs(BUF.title));
          const k = kind();
          if (k === 0x2f) call('sound', 0x2d); else if (k === 0x30) call('sound', 0x2c);
          call('loadmap', u16(map));
        } else call('sound', 0x33);
        if (s16(x5) === -1) call('startsq');
        else { m.w8(g(-0x1667), u8(x5)); m.w8(g(-0x1666), u8(L(Y4))); }
        call('cross');
        if (opcode === 0x1f) m.w8(g(0x21fa), 0);
        closeText();
        call('fc934', 1);
        call('f794c');
        return opcode === 0x1f ? 'restart' : 'exit';
      }
      case 0x08: case 0x09: case 0x0a: {
        const type = S(6);
        const v = value(type, 7), target = S(7 + v.n);
        if (L(WHO) === 0 && E(6) !== 0x2c) {
          let any = 0;
          everyone(k => { any |= call('cond', u16(type), v.v, u16(S(5) - 8), k); });
          if (u16(any) !== 0) set(LINE, target - 1);
        } else if (u16(call('cond', u16(type), v.v, u16(S(5) - 8), member())) !== 0) set(LINE, target - 1);
        return 'next';
      }
      case 0x0b: {
        const at = g(-0x1042) + S(6) * 12;
        const x = u16(S(8)), y = u16(S(7));
        if (m.r16(at) === x && m.r16(at + 2) === y) m.w8(at + 0xb, m.r8(at + 0xb) ^ 1);
        else { m.w16(at, x); m.w16(at + 2, y); }
        return 'next';
      }
      case 0x0c: case 0x1c: case 0x1d: case 0x21: {
        set(TOUCHED, 1);
        redraw();
        const p = pairs();
        if (lines() !== 0 && u16(p.tB) === 0x43) closeText();
        const me = E(5);
        if (me === 0x1d) {
          const one = (k: number) => {
            if (u16(call('cond', u16(p.tA), p.a, 1, k)) === 0 || u16(call('cond', u16(p.tB), p.b, 1, k)) === 0) return false;
            call('take', 0, 0, u16(p.tC), p.c, k);
            return true;
          };
          if (L(WHO) === 0) everyone(k => one(k) && u16(p.tC) === 0x52);
          else one(member());
          return 'next';
        }
        if (me === 0x1c || me === 0x21) {
          const one = (k: number) => {
            if (u16(call('cond', u16(p.tA), p.a, me === 0x21 ? 2 : 1, k)) === 0) return false;
            call('take', 0, 0, u16(p.tB), p.b, k);
            return true;
          };
          if (L(WHO) === 0) everyone(k => one(k) && u16(p.tB) === 0x52);
          else one(member());
          return 'next';
        }
        if (L(WHO) !== 0) {
          if (u16(call('take', u16(p.tA), p.a, u16(p.tB), p.b, member())) !== 0) return 'exit';
          if (u16(p.tB) === 0x4f) { closeText(); call('fc934', 1); }
          return 'next';
        }
        set(FIRSTTYPE, S(6));
        const stops = [0x15, 0x22, 0x23, 0x41, 0x42];
        let quit = false;
        everyone(k => {
          const r = u16(call('take', u16(L(FIRSTTYPE)), p.a, u16(p.tB), p.b, k));
          const first = u16(L(FIRSTTYPE));
          if (first === 8) set(FIRSTTYPE, 0);
          if (first === 8 || first === 0x15 || first === 0x42) { if (r === 0) return true; }
          else if (first === 0x22 || first === 0x23 || first === 0x41) { if (r !== 0) quit = true; return true; }
          const second = u16(p.tB);
          if (second === 0x52) set(FIRSTTYPE, 0);
          if (second === 0x52 || stops.includes(second)) return r === 0;
          return false;
        });
        return quit ? 'exit' : 'next';
      }
      case 0x0e: useUp(); return 'next';
      case 0x0f: {
        if ((E(6) << 24) >> 24 > 8) {
          if (lines() !== 0 && m.r8(g(0x7163)) === 0) closeText();
          set(WHO, call('pick') + 1);
          if (L(WHO) === 0) return 'exit';
          m.w8(g(0x70e0), 1);
        } else if (E(6) !== 0) m.w8(g(0x70e0), E(6));
        else { set(WHO, S(6)); m.w8(g(0x70e0), u8(S(6))); }
        return 'next';
      }
      case 0x10: {
        const n = S(6);
        m.w16(g(0xdee) + n * 2, u16(S(8)));
        m.w16(g(0xf42) + n * 2, u16(S(7)));
        const type = m.r16(g(0x173a) + n * 2);
        const hp = call('rand', 0, m.r8(g(-0x4210) + type));
        m.w16(g(0x1096) + n * 2, hp);
        m.w16(g(0x188e) + n * 2, 0);
        m.w16(g(0x133e) + n * 2, 0);
        m.w16(g(0x1492) + S(6) * 2, m.r16(g(-0x6120) + m.r16(g(0x173a) + n * 2) * 2));
        return 'next';
      }
      case 0x11: {
        const n = S(6);
        if (n === 8) { call('svc8'); return 'exit'; }
        if (n === 3) { if (u16(call('svc3')) !== 0) { set(RESULT, 2); return 'exit'; } }
        else if (n >= 0 && n <= 7) call(`svc${n}`);
        call('f12fae');
        m.w8(g(-0x32e1), 1);
        set(RESULT, 1);
        return 'exit';
      }
      case 0x12: return 'exit';
      case 0x13: {
        if (S(8) === 4) for (let f = 0; f < 4; f++) call('setwall', u16(S(6)), u16(S(7)), f, u16(S(9)));
        else call('setwall', u16(S(6)), u16(S(7)), u16(S(8)), u16(S(9)));
        return 'next';
      }
      case 0x14: {
        set(TOUCHED, 1);
        const p = pairs();
        redraw();
        closeIfText();
        const r = u16(call('lock', u16(S(6)), p.a, u16(p.tB), p.b, u16(p.tC), p.c, L(WHO) !== 0 ? member() : 0));
        const has43 = () => E(6) === 0x43 || u16(p.tB) === 0x43 || u16(p.tC) === 0x43;
        if (r !== 0) {
          if (m.r8(g(0x70e2)) === 0xff) { m.w8(g(0x70e2), 0); return 'exit'; }
          if (!has43()) return 'exit';
          set(ARMED, 1);
        } else if (has43()) return 'exit';
        m.w8(g(0x70e2), 1);
        return 'next';
      }
      case 0x15: {
        redraw();
        if (E(8) !== 0) call('copy', abs(BUF.title), strAt(S(8)), 250);
        else call('strcpy', abs(BUF.title), abs(BUF.line));
        if (E(9) !== 0) call('copy', LOCAL, strAt(S(9)), 100);
        else call('strcpy', LOCAL, FMT.prompt);
        const r = s16(call('answer', u16(S(6))));
        set(ANSWER, r);
        if (r === 7) return 'ending';
        if (r !== 0) set(LINE, S(7) - 1);
        return 'next';
      }
      case 0x16:
        redraw();
        closeIfText();
        call('trap', u16((E(7) << 8) + E(6)), u16(S(8)), member());
        return 'next';
      case 0x17:
        if (s16(call('rand', 1, u16(S(6)))) === S(7)) set(LINE, S(8) - 1);
        return 'next';
      case 0x18:
        for (let k = 0; k < m.r16(g(0x334a)); k++) {
          if (rec(k, 0) !== m.r8(g(-0x1667)) || rec(k, 1) !== m.r8(g(-0x1666))) continue;
          if (rec(k, 2) !== facing() && rec(k, 2) !== 4) continue;
          if (s16(rec(k, 3)) !== S(6) || rec(k, 3) > 0x7fff) continue;
          m.w8(ebase() + rec(k, 4) + 5, E(7));
        }
        return 'next';
      case 0x19: {
        if (o.noCallStack) return 'next';
        set(DEPTH, L(DEPTH) + 1);
        const d = L(DEPTH) * 2;
        set(-0x22 + d, L(X)); set(-0x2c + d, L(Y)); set(-0x36 + d, L(LINE));
        set(X, S(6)); set(Y, S(7)); set(LINE, S(8) - 1);
        return 'next';
      }
      case 0x1a: {
        if (o.noCallStack) return 'next';
        set(X, L(-0x22 + L(DEPTH) * 2));
        set(Y, L(-0x2c + L(DEPTH) * 2));
        const d = L(DEPTH) * 2;
        set(DEPTH, L(DEPTH) - 1);
        set(LINE, L(-0x36 + d));
        return 'next';
      }
      case 0x1b: {
        set(TOUCHED, 1);
        const type = S(6), v = value(type, 7).v;
        if (L(WHO) === 0) everyone(k => { call('set', u16(type), v, k); });
        else call('set', u16(type), v, member());
        return 'next';
      }
      case 0x1e:
        if (u16(call('ebcc')) === 0) { call('fbef6'); return 'exit'; }
        return 'ending';
      default: return 'next';                       // 0x00, 0x0D and numbers above the table
    }
  };

  let guard = 0;
  for (;;) {
    // ── 9ca6: scan from the top for the wanted line ──
    if (next === 'scan') {
      let hit = -1;
      if (m.r8(g(0x1f73)) !== 0) m.w8(g(0x70e3), 1);
      else {
        m.w8(g(0x70e3), 0);
        for (i = 0; i < m.r16(g(0x334a)); i++) {
          if (rec(i, 0) !== L(X) || rec(i, 1) !== L(Y)) continue;
          if (((L(X) | L(Y) | facing()) >>> 0) === 0) continue;
          if (!o.noFacing && rec(i, 2) !== facing() && rec(i, 2) !== 4) continue;
          if (rec(i, 3) !== L(LINE)) continue;
          if (obj() !== 0 && m.r8(g(0x6fdc)) !== facing() && rec(i, 2) === facing()) m.w8(g(0x6fdc), facing());
          if (obj() !== 0 && m.r8(g(0x6fdc)) !== facing() && m.r8(g(-0x104a)) !== 9) continue;
          hit = i;
          break;
        }
      }
      if (hit >= 0) {
        m.w8(g(-0x104a), 9);
        d4 = rec(hit, 4);
        h.at = d4;
        call('copy', abs(BUF.line), strAt(S(6)), 300);
        const op = S(5);
        const to = op >= 0 && op < 0x22 ? run(op) : 'next';
        if (++guard > 2000) throw new Error('event script does not end');
        if (to === 'ending') { ending = true; break; }
        if (to === 'restart') { restart(); continue; }
        if (to === 'next') {
          if (m.r8(g(-0x3307)) === 0) { set(LINE, L(LINE) + 1); continue; }
        }
      }
      next = 'exit';
    }
    // ── b44c: leave ──
    if (L(TOUCHED) !== 0) { closeText(); call('fc934', 1); call('fd1ae'); }
    call('fc7f8');
    if (obj() !== 0 && m.r8(g(0x70e2)) !== 0 && SPENT.includes(kind())) {
      useUp();
      if (m.r8(g(-0x3307)) === 0) { set(LINE, L(LINE) + 1); next = 'scan'; }
      continue;
    }
    m.w8(g(-0x33a8), 0);
    if (reward()) call('reward');
    m.w8(g(-0x104a), modeWas);
    call('f81a8');
    call('close', lines());
    if (L(RESULT) === 1) { restart(); next = 'scan'; continue; }
    break;
  }
  if (ending) return { ret: 0, ending: true };
  if ((m.r8(g(0x3208)) | m.r32(g(0x320e)) | m.r32(g(0x320a))) !== 0) {
    m.w32(g(0x70a0), m.r32(g(0x320e))); m.w32(g(0x709c), m.r32(g(0x320a))); m.w8(g(0x709b), m.r8(g(0x3208)));
    for (let k = 0; k < ITEMS / 6; k++) for (const at of [50, 40, 30, 20, 10, 0]) m.w8(g(0x70a4) + at + k, m.r8(g(0x3212) + at + k));
  }
  return { ret: L(RESULT) === 3 ? 1 : L(RESULT), ending: false };
}


/** where the program keeps the loaded map's event bytes and text (inside its data segment) */
export const SQUARE_DATA = { events: 0x334e, eventsSize: 0x1020, text: 0x436e, textSize: 0x1828 } as const;

/**
 * The map loader's two files put where the program puts them, then OV4+0x8158: the record index at A4+0x5C22 (one entry
 * per `[size, x, y, side, line, ...]` record) and the offsets of the NUL-separated strings at A4+0x5B96.
 */
export function indexSquareData(m: Mem): void {
  const eb = m.r32(g(0xcb6)), tb = m.r32(g(0xcba));
  m.w16(g(0x3346), 0); m.w16(g(0x334a), 0);
  for (let i = 0; i < 0x13ba; i++) m.w8(g(0x5c22) + i, 0x80);
  let off = 0, n = 0;
  do {
    for (let k = 0; k < 4; k++) m.w16(g(0x5c22) + n * 10 + 2 * k, m.r8(eb + ((off << 16) >> 16) + 1 + k));
    m.w16(g(0x5c22) + n * 10 + 8, off);
    n++;
    m.w16(g(0x334a), n);
    off = (off + ((m.r8(eb + ((off << 16) >> 16)) << 24) >> 24) + 1) & 0xffff;
  } while (((off << 16) >> 16) < m.r16(g(0x334c)));
  for (let i = 0; i < 0x8c; i++) m.w8(g(0x5b96) + i, 0);
  if (tb === 0) return void mostRecords(m);
  let k = 1;
  for (let i = 0; ((i << 16) >> 16) < m.r16(g(0x3348)); i++) {
    if (m.r8(tb + i) !== 0) continue;
    m.w16(g(0x5b96) + 2 * k, i + 1);
    k++;
  }
  m.w8(g(0x715d), k - 1);
  mostRecords(m);
}

/** OV4+0x808E: the largest record count seen (above 505 the program also warns) */
function mostRecords(m: Mem): void {
  if (m.r16(g(0x334a)) > m.r16(g(-0x3f26))) m.w16(g(-0x3f26), m.r16(g(0x334a)));
}

export function loadSquareData(m: Mem, events: Uint8Array, text: Uint8Array): void {
  const put = (at: number, size: number, data: Uint8Array) => {
    for (let i = 0; i < size; i++) m.w8(g(at) + i, data[i] ?? 0);
  };
  put(SQUARE_DATA.events, SQUARE_DATA.eventsSize, events.subarray(0, SQUARE_DATA.eventsSize));
  put(SQUARE_DATA.text, SQUARE_DATA.textSize, text.subarray(0, SQUARE_DATA.textSize));
  m.w32(g(0xcb6), g(SQUARE_DATA.events));
  m.w32(g(0xcba), g(SQUARE_DATA.text));
  m.w16(g(0x334c), Math.min(events.length, SQUARE_DATA.eventsSize));
  m.w16(g(0x3348), Math.min(text.length, SQUARE_DATA.textSize));
  if (events.length) indexSquareData(m); else m.w16(g(0x334a), 0);
}
