/**
 * Opcodes whose work reaches outside the interpreter: text, line drawing, pictures, mouse, palette, sound, music,
 * files and the clock. The VM state they keep is updated here as the original does; the device work goes to the
 * host.
 */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { compactCode } from './loader.ts';
import { s16, s8 } from './mem.ts';
import { inlineString } from './ops-load.ts';
import { composite, hooks, put, resource } from './sprites.ts';
import { ev, ev2, op } from './util.ts';

const w8 = (vm: Vm, a: number, v: number) => vm.ram.w8(a, v);
const w16 = (vm: Vm, a: number, v: number) => vm.ram.w16(a, v);

// ---------------------------------------------------------------- resources drawn outside the sprite list
/** draw resource `index` once, straight into the picture at the text cursor */
export function picture(vm: Vm, index: number): void {
  const r = vm.ram;
  r.w32(G.picX, 0);
  r.w32(G.rect, r.r32(G.screenRect));
  r.w32(G.rect + 4, r.r32(G.screenRect + 4));
  r.w32(G.clip, r.r32(G.screenRect));
  r.w32(G.clip + 4, r.r32(G.screenRect + 4));
  r.w16(G.rectWords, ((r.r16(G.rect + 4) - r.r16(G.rect) + 1) & 0xffff) >>> 2);
  draw(vm, index);
}
function draw(vm: Vm, index: number): void {
  const r = vm.ram;
  const { res, entry } = resource(vm, index);
  const at = r.r32(G.sprites) + r.r16s(G.sprMouse);
  const type = r.r8s(res);
  if (type < 0) {
    if (r.r8(res) === 0xfe) { setPalette(vm, res, 0); return; }
    composite(vm, res, [G.picX, G.picY, G.picZ], i => draw(vm, i));
    return;
  }
  r.w32(at + 8, entry);
  r.w16(at + 0x0c, r.r16(G.cursorX) + r.r16(G.picX));
  r.w16(at + 0x0e, r.r16(G.cursorX + 2) + r.r16(G.picY));
  r.w16(at + 0x10, 0);
  let e = entry, p = res;
  if (r.r8(res) === 3) {
    r.w16(at + 0x0c, r.r16(at + 0x0c) + r.r16(res + 4));
    r.w16(at + 0x0e, r.r16(at + 0x0e) + r.r16(res + 6));
    e = (entry + s16(r.r16(res + 2) << 2)) >>> 0;
    r.w32(at + 8, e);
    p = e + r.r32s(e);
  }
  r.w8(at + 8, r.r8(G.putInvert));
  r.w16(at + 0x0c, r.r16(at + 0x0c) - (r.r16(p + 2) >>> 1));
  r.w16(at + 0x0e, r.r16(at + 0x0e) - (r.r16(p + 4) >>> 1));
  if (r.r8(G.switching) !== 0) vm.host.blit(at);
  vm.host.blit(at);
}
op(0x81, vm => {
  w8(vm, G.putMain, 0);
  const index = ev(vm);
  w8(vm, G.putInvert, vm.ram.r8(vm.a6 - 3));
  // cpicture clears the first two offset words only
  picture(vm, index);
});

// ---------------------------------------------------------------- text
/** print one character the way the current text mode does it */
export function printChar(vm: Vm, c: number): void {
  const r = vm.ram;
  const mode = r.r8(G.textMode);
  if (mode === 0) { vm.host.call('consoleChar', c); return; }
  if (mode > 2) return;
  if (c === 10) {
    const fh = r.r8(G.fontH);
    if (mode === 1) w16(vm, G.cursorX + 2, r.r16(G.cursorX + 2) + fh);
    else w16(vm, G.putZ, r.r16(G.putZ) - fh);
    return;
  }
  if (c === 13) {
    if (mode === 1) w16(vm, G.cursorX, r.r16(G.fontW) >>> 1);
    else w16(vm, G.putX, 0);
    return;
  }
  const advance = () => {
    const x = mode === 1 ? G.cursorX : G.putX;
    w16(vm, x, r.r16(x) + r.r8(G.fontW));
  };
  if (c === 32) return advance();
  const base = r.r16s(G.fontBase);
  if (base < 0) return;
  const g = s16((c & 0xff) - r.r16(G.fontFirst));
  if (g < 0 || g >= r.r16s(G.fontCount)) return advance();
  w8(vm, G.putMain, 1);
  w8(vm, G.putInvert, 0);
  if (mode === 1) picture(vm, s16(g + base));
  else {
    w8(vm, G.putLoop, 1);
    put(vm, s16(g + base));
  }
  advance();
}
function printString(vm: Vm, at: number): void {
  for (let c = vm.ram.r8(at); c !== 0; c = vm.ram.r8(++at)) printChar(vm, c);
}
function printNumber(vm: Vm, v: number): void {
  const s = String(v);
  let p = vm.strA;
  for (let i = 0; i < s.length; i++) vm.ram.w8(p++, s.charCodeAt(i));
  vm.ram.w8(p, 0);
  printString(vm, vm.strA);
}
const textNumber = (mode: number) => (vm: Vm) => { w8(vm, G.textMode, mode); vm.operandSave(); printNumber(vm, vm.d7); };
const textString = (mode: number) => (vm: Vm) => { w8(vm, G.textMode, mode); vm.strOperand(); printString(vm, vm.strA); };
op(0x24, textNumber(0));
op(0x26, vm => { w8(vm, G.textMode, 0); vm.operandSave(); printString(vm, vm.strA); });
op(0x25, vm => {
  for (;;) {
    w8(vm, G.textMode, 0);
    const c = vm.u8();
    if (c === 0) return;
    printChar(vm, c);
  }
});
op(0xb6, textNumber(1));
op(0xb7, textString(1));
op(0xb8, textNumber(2));
op(0xb9, textString(2));
op(0x27, vm => {
  const [a, b] = ev2(vm);
  w8(vm, 0xb4f6, a);
  w8(vm, 0xb4f7, b);
  vm.host.call('consoleLocate', a & 0xffff, b & 0xffff);
});
op(0x28, vm => {
  vm.operandSave();
  w8(vm, 0xb4f6, vm.d7);
  vm.host.call('consoleLocate', vm.d7 & 0xffff, vm.ram.r8(0xb4f7));
});

/** blocking key read; a host that cannot block throws and replays the frame */
const waitKey = (vm: Vm) => {
  for (;;) {
    const k = vm.host.query('waitKey');
    if (s8(k) >= 0) return k & 0xff;
  }
};
/** typed line into string A (with backspace); `digits` accepts only a number */
function typeLine(vm: Vm, digits: boolean): void {
  let p = vm.strA;
  for (;;) {
    const c = waitKey(vm);
    if (c === 13) break;
    if (c === 8) {
      if (p === vm.strA) continue;
      vm.ram.w8(--p, 0);
      printChar(vm, c);
      printChar(vm, 32);
      printChar(vm, 8);
      continue;
    }
    if (digits && c !== 0x2d && (s8(c - 0x30) < 0 || c > 0x39)) continue;
    vm.ram.w8(p++, c);
    printChar(vm, c);
  }
  vm.ram.w8(p, 0);
}
op(0xb0, vm => {
  w8(vm, G.textMode, 0);
  typeLine(vm, true);
  vm.d7 = s16(parseInt(vm.cstring(vm.strA), 10) || 0);
  vm.store();
});
op(0xb1, vm => { w8(vm, G.textMode, 0); typeLine(vm, false); vm.store(); });
op(0xba, vm => {
  w16(vm, G.fontFirst, ev(vm));
  w16(vm, G.fontBase, ev(vm));
  w8(vm, G.fontW, ev(vm));
  w8(vm, G.fontH, ev(vm));
  w16(vm, G.fontCount, ev(vm));
});
op(0xbf, vm => {
  for (const a of [G.putX, G.putY, G.putZ]) w16(vm, a, ev(vm));
  w8(vm, G.numElem, ev(vm));
});

// ---------------------------------------------------------------- random seed
op(0x2a, vm => {
  let v = ev(vm) & 0xffff;
  if (v === 0) v = vm.ram.r8(G.noOsInput) ? 0x64 : vm.host.query('randomSeed') & 0xffff;
  w16(vm, G.rndSeed, v);
});

// ---------------------------------------------------------------- lines and boxes
const cursor = (vm: Vm): [number, number] => [vm.ram.r16(G.cursorX), vm.ram.r16(G.cursorX + 2)];
const moveCursor = (vm: Vm, x: number, y: number) => { w16(vm, G.cursorX, x); w16(vm, G.cursorX + 2, y); };
const line = (vm: Vm, x1: number, y1: number, x2: number, y2: number) =>
  vm.host.call('line', x1 & 0xffff, y1 & 0xffff, x2 & 0xffff, y2 & 0xffff);
op(0x79, vm => {
  const [x, y] = ev2(vm);
  moveCursor(vm, x, y);
  vm.host.call('plot', x & 0xffff, y & 0xffff);
});
op(0x7a, vm => {
  const [dx, dy] = ev2(vm);
  const [x, y] = cursor(vm);
  moveCursor(vm, x + dx, y + dy);
  line(vm, x, y, x + dx, y + dy);
});
op(0x7b, vm => {
  const [dx, dy] = ev2(vm);
  const [x, y] = cursor(vm);
  const x2 = x + dx, y2 = y + dy;
  line(vm, x, y, x2, y);
  line(vm, x2, y, x2, y2);
  line(vm, x2, y2, x, y2);
  line(vm, x, y, x, y2);
  moveCursor(vm, x2, y2);
});
op(0x7c, vm => {
  const [dx, dy] = ev2(vm);
  const [x, y] = cursor(vm);
  moveCursor(vm, x + dx, y + dy);
  vm.host.call('boxFill', x, y, (x + dx) & 0xffff, (y + dy) & 0xffff);
});
op(0x7d, vm => { const v = ev(vm); w8(vm, G.ink, v); vm.host.call('ink', v & 0xffff); });
op(0xbb, vm => { const v = ev(vm); w8(vm, G.paper, v); vm.host.call('paper', v & 0xffff); });
op(0x80, vm => { const v = ev(vm); w8(vm, G.plotMode, v); vm.host.call('plotMode', v & 0xffff); });
op(0x7e, vm => { w16(vm, G.cursorX, ev(vm)); w16(vm, G.cursorX + 2, ev(vm)); });
op(0x7f, vm => {
  const x = ev(vm); w16(vm, G.cursorX, vm.ram.r16(G.cursorX) + x);
  const y = ev(vm); w16(vm, G.cursorX + 2, vm.ram.r16(G.cursorX + 2) + y);
});

// ---------------------------------------------------------------- mouse
op(0x84, vm => {
  if (vm.ram.r32(0xb53e) === 0 || vm.ram.r8s(G.mouseState) >= 1) return;
  w8(vm, G.mouseState, 2);
  w8(vm, 0xb535, 0);
});
op(0x85, vm => {
  const s = vm.ram.r8s(G.mouseState);
  if (vm.ram.r32(0xb53e) === 0 || s < 0) return;
  w8(vm, G.mouseState, s === 2 ? 0xff : 0);
});
// read the mouse into three targets: x, y, buttons (a click latched by the interrupt when none is held)
op(0x86, vm => {
  const x = vm.host.query('mouseX'), y = vm.host.query('mouseY'), buttons = vm.host.query('mouseButtons');
  vm.d7 = s16(x);
  vm.store();
  vm.d7 = s16(y);
  vm.store();
  vm.d7 = s16(buttons);
  if (vm.d7 === 0) vm.d7 = s16(vm.ram.r8(0xb536));
  vm.store();
  w8(vm, 0xb536, 0);
  w8(vm, 0xb537, 0);
});
op(0x87, vm => {
  w8(vm, G.putMain, 0);
  const { res } = resource(vm, ev(vm));
  const t = vm.ram.r8(res);
  if (t !== 0 && t !== 0x10 && t !== 0x14) return;
  vm.ram.w32(0xb53e, res);
  vm.host.call('cursorShape', res);
});
op(0x88, vm => { const [x, y] = ev2(vm); vm.host.call('setMouse', x & 0xffff, y & 0xffff); });

// ---------------------------------------------------------------- palette
/** machines whose palette the script cannot reach */
const fixedPalette = (vm: Vm) => [1, 3, 5, 7].includes(vm.ram.r8(G.machine));
const bank = (vm: Vm) => vm.ram.r32(0xb656);
const touched = (vm: Vm) => { w8(vm, 0xb5f0, 0xff); w8(vm, G.palBank, 0); w8(vm, G.palBank + 1, 0); };

/** one step of a running palette fade: move every channel of the current palette toward the target */
export function fadeStep(vm: Vm): void {
  const r = vm.ram;
  let changed = false;
  for (let i = 0; i < 256; i++) {
    const cur = G.palCur + i * 4, target = G.palTarget + i * 4;
    if (r.r32(cur) === r.r32(target)) continue;
    const step = r.r8(0xb5f4);
    // every channel of a differing entry steps, also one that already matches
    for (const o of [3, 1, 0]) {
      const want = r.r8(target + o), have = r.r8(cur + o);
      let v: number;
      if (s8(have) < s8(want)) { v = (have + step) & 0xff; if (!(v <= want)) v = want; }
      else { v = (have - step) & 0xff; if (!(s8(v) > s8(want))) v = want; }
      r.w8(cur + o, v);
    }
    changed = true;
  }
  if (changed) vm.host.call('setPalette', G.palCur);
}
/** start the change from the current to the target palette; speed 0 switches at once */
function applyTarget(vm: Vm, speed: number): void {
  const r = vm.ram;
  w8(vm, G.palBank, 0);
  w8(vm, G.palBank + 1, 0);
  if ((speed & 0xffff) === 0) {
    for (let i = 0; i < 256; i++) r.w32(G.palCur + i * 4, r.r32(G.palTarget + i * 4));
    vm.host.call('setPalette', G.palCur);
    return;
  }
  const full = 0x7e;
  if (speed >= full) {
    w8(vm, 0xb5f4, 1);
    fadeStep(vm);
    const q = Math.trunc(speed / full);
    vm.d6 = s16(q);
    w8(vm, 0xb5f3, q);
    w8(vm, 0xb5f2, q);
    w8(vm, 0xb5f1, full);
  } else {
    // an unsigned division: a negative speed gives the smallest step
    w8(vm, 0xb5f4, Math.trunc(full / (speed & 0xffff)) + 1);
    fadeStep(vm);
    w8(vm, 0xb5f3, 1);
    w8(vm, 0xb5f2, 1);
    w8(vm, 0xb5f1, speed);
  }
}
/** a palette resource: 16 packed 12-bit colours, or a run of 24-bit ones */
export function setPalette(vm: Vm, res: number, speed: number): void {
  const r = vm.ram;
  const count = r.r8(res + 1);
  let p = res + 2;
  let out = r.r32(0xb65a);
  if (count === 0) {
    if (r.r8(G.palBank) !== 0) { w8(vm, G.palBank, 0); w8(vm, G.palBank + 1, 0); return; }
    w8(vm, 0xb5f1, 0);
    for (let i = 0; i < 16; i++) {
      const a = r.r8(p++), b = r.r8(p++);
      r.w8(out++, a << 3);
      r.w8(out++, (b & 0xf0) >>> 1);
      r.w8(out++, 0);
      r.w8(out++, (b & 0x0f) << 3);
    }
  } else {
    w8(vm, 0xb5f1, 0);
    out += r.r8(p) * 4;
    p += 2;
    for (let i = 0; i <= count; i++) {
      const c = [r.r8(p++), r.r8(p++), r.r8(p++)].map(v => (v >>> 1) & 0xfe);
      r.w8(out++, c[0]!);
      r.w8(out++, c[1]!);
      r.w8(out++, 0);
      r.w8(out++, c[2]!);
    }
  }
  applyTarget(vm, speed);
}
hooks.palette = (vm, res) => setPalette(vm, res, 0);
op(0x68, vm => {
  w8(vm, G.putMain, 0);
  const index = ev(vm);
  const machine = vm.ram.r8(G.machine);
  if (machine === 3 || machine === 7) return;
  if (index < 0) { if ([1, 2, 5].includes(machine)) vm.host.call('setPalette', G.palCur); return; }
  if (machine === 1 || machine === 5) return;
  const { res } = resource(vm, index);
  if (vm.ram.r8(res) === 0xfe) { vm.d6 = 0; setPalette(vm, res, 0); }
});
op(0x69, vm => {
  const [i, colour] = ev2(vm);
  if (fixedPalette(vm)) return;
  vm.d7 = s16(i * 2);
  w16(vm, bank(vm) + vm.d7, colour);
  touched(vm);
});
op(0xbc, vm => {
  // only the second-operand helper runs: the speed is its result
  vm.pair();
  if (fixedPalette(vm)) return;
  w8(vm, 0xb5f1, 0);
  const out = vm.ram.r32(0xb65a);
  for (let i = 0; i < 256; i++) vm.ram.w32(out + i * 4, 0);
  applyTarget(vm, vm.d6);
});
op(0xbd, vm => {
  const [i, delta] = ev2(vm);
  if (fixedPalette(vm)) return;
  vm.d7 = s16(i * 2);
  const at = bank(vm) + vm.d7;
  const old = vm.ram.r16(at);
  const sub = delta < 0;
  if (sub) vm.d6 = s16(-delta);
  const amount = (sub ? -delta : delta) & 0xffff;
  let out = 0;
  for (const shift of [0, 4, 8]) {
    const a = (old >>> shift) & 0x0f, b = (amount >>> shift) & 0x0f;
    out |= (sub ? Math.max(a - b, 0) : Math.min(a + b, 15)) << shift;
  }
  w16(vm, at, out);
  touched(vm);
});
op(0xbe, vm => {
  w8(vm, G.putMain, 0);
  const [index, speed] = ev2(vm);
  if (fixedPalette(vm)) return;
  const { res } = resource(vm, index);
  if (vm.ram.r8(res) === 0xfe) setPalette(vm, res, speed);
});
op(0xd7, vm => { vm.d7 = ev(vm) & 3; w8(vm, G.palBank, vm.d7); w8(vm, G.palBank + 1, 1); });
op(0xd8, vm => {
  // palette changes at screen lines: (line, value) pairs sorted by line, closed by a line of 0xc8 or more
  const r = vm.ram;
  let [line_, value] = ev2(vm);
  if (line_ < 0) {
    w8(vm, G.dirtyPal, 0);
    r.w32(0x3c76, 0);
    w16(vm, 0x3c7a, 0xff);
    w16(vm, 0x3c7c, 0);
    vm.host.call('linePalette');
    return;
  }
  if (line_ >= 0xc7) { line_ = 0xc7; vm.d7 = line_; }
  let p = 0x3c76;
  for (;;) {
    const v = r.r16(p);
    if (v === (line_ & 0xffff)) {
      if (r.r16(p + 2) === (value & 0xffff)) return;
      w16(vm, p + 2, value);
      break;
    }
    p += 4;
    if (0xc8 > v) continue;
    if (p >= 0x3c86) return;
    let d: number;
    do {
      p -= 2;
      w16(vm, p + 4, r.r16(p));
      p -= 2;
      d = r.r16(p);
      w16(vm, p + 4, d);
    } while (s16(line_ - d) < 0);
    w16(vm, p + 4, line_);
    w16(vm, p + 6, value);
    break;
  }
  w8(vm, G.dirtyPal, 1);
  vm.host.call('linePalette');
});

// ---------------------------------------------------------------- sound
/** place a sound request on one of the four channels, by id, owner and priority */
export function startSound(vm: Vm): void {
  const r = vm.ram;
  const owner = r.r16(G.snd.owner), id = r.r8(G.snd.id);
  const channels = [0, 1, 2, 3].map(i => G.channels + i * 16);
  let at: number | undefined;
  if (r.r8s(G.snd.id) >= 0) {
    // the first channel compares a single byte of the owner
    at = channels.find((c, i) => (i === 0 ? r.r8(c + 0x0e) === (owner & 0xff) : r.r16(c + 0x0e) === owner) && r.r8(c + 1) === id);
  } else at = channels.find(c => r.r8(c + 1) === id);
  if (at === undefined) {
    at = channels[0]!;
    let prio = r.r8s(at + 1);
    for (const c of channels.slice(1)) {
      if (!(prio <= r.r8s(c + 1))) { at = c; prio = r.r8s(c + 1); }
    }
    if (s8(id) >= 0 && prio < 0 && prio !== -128) return;
    if (prio > s8(id)) return;
  }
  // a higher priority request silences a running sample
  if (r.r8(G.b4dd) === 0 && r.r8(0xb640) !== 0 && s8(id) >= r.r8s(0xb641)) vm.host.call('stopSound');
  if (r.r8s(G.snd.kind) < 0) { vm.host.call('sample', at); return; }
  r.w8(at, 0x80);
  r.w8(at + 1, id);
  r.w8(at + 2, r.r8(G.snd.kind));
  r.w16(at + 0x0a, r.r16(G.snd.freq));
  r.w16(at + 0x0c, r.r16(G.snd.delta));
  r.w8(at + 6, r.r8(G.snd.vol));
  r.w8(at + 7, 0);
  r.w16(at + 8, r.r16(G.snd.volDelta));
  r.w16(at + 4, r.r16(G.snd.len));
  r.w16(at + 0x0e, owner);
  r.w8(at, 2);
  vm.host.call('sound', at);
}
/** the four synthesised effects; `kind` 1 ding, 2 noise, 3 explosion, 1 zap (with its own pitch slide) */
const effect = (kind: number, zap: boolean) => (vm: Vm) => {
  const r = vm.ram;
  w16(vm, G.snd.owner, r.r16(vm.a6 - 0x0e));
  w8(vm, G.snd.id, ev(vm));
  w8(vm, G.snd.vol, ev(vm));
  w16(vm, G.snd.freq, ev(vm));
  const length = ev(vm) & 0xffff;
  w16(vm, G.snd.len, length);
  if (length === 0) return;
  if (zap) {
    w16(vm, G.snd.delta, ev(vm));
    w16(vm, G.snd.volDelta, 0);
  } else {
    w16(vm, G.snd.delta, 0);
    const q = Math.trunc((r.r8(G.snd.vol) << 8) / length) & 0xffff;
    w16(vm, G.snd.volDelta, -(q || 1));
  }
  w8(vm, G.snd.kind, kind);
  startSound(vm);
};
op(0x6b, effect(1, true));
op(0x6c, effect(3, false));
op(0x6d, effect(1, false));
op(0x6e, effect(2, false));

/** address of sound resource `index` of the entity's script (or of the main script) */
function soundResource(vm: Vm, index: number): number {
  const r = vm.ram;
  const owner = r.r8(G.putMain) ? vm.mainVram : vm.a6;
  const script = r.r32(owner - 0x14);
  const dir = script + r.r32s(script + 0x0e);
  if (index >= r.r16s(dir + 0x10)) throw new VmError(`sound ${index} out of range`, 0x11);
  const entry = dir + r.r32s(dir + 0x0c) + s16(index * 4);
  return entry + r.r32s(entry);
}
const sample = (main: boolean) => (vm: Vm) => {
  const r = vm.ram;
  w8(vm, G.putMain, main ? 1 : 0);
  const index = ev(vm);
  w8(vm, G.snd.id, ev(vm));
  w8(vm, G.snd.vol, ev(vm));
  w16(vm, G.sndSize, ev(vm));
  w8(vm, G.sndRate, ev(vm));
  const res = soundResource(vm, index);
  vm.d7 = s16(index * 4);
  const type = r.r8(res);
  if (type !== 1 && type !== 2) return;
  if (r.r8(G.sndRate) === 0) w8(vm, G.sndRate, r.r8(res + 1));
  r.w32(G.sndBytes, r.r32(res + 2) - 0x10);
  r.w32(G.sndPtr, res + 0x10);
  w8(vm, G.snd.kind, 0x80);
  startSound(vm);
};
op(0x9d, sample(false));
op(0x9e, sample(true));
op(0xa1, vm => vm.host.call('stopSound'));

const music = (main: boolean) => (vm: Vm) => {
  const r = vm.ram;
  w8(vm, G.putMain, main ? 1 : 0);
  const res = soundResource(vm, ev(vm));
  if (r.r8(res) !== 4) { for (let i = 0; i < 5; i++) ev(vm); return; }
  r.w32(G.music.ptr, res + 6);
  const volume = ev(vm);
  w8(vm, G.music.target, 0);
  w8(vm, G.music.vol, 0);
  w8(vm, G.music.target, volume);
  w8(vm, G.music.tempo, ev(vm));
  w16(vm, G.music.attack, ev(vm) + 1);
  w16(vm, G.music.hold, ev(vm));
  w16(vm, G.music.release, ev(vm) + 1);
  const level = r.r16s(G.music.target);
  const per = (n: number) => (Math.trunc(level / n) & 0xffff);
  if (r.r16(G.music.attack)) w16(vm, G.music.up, per(r.r16(G.music.attack)));
  if (r.r16(G.music.release)) w16(vm, G.music.down, per(r.r16(G.music.release)));
  w8(vm, G.music.vol, r.r8(G.music.target));
  vm.host.call('music', res);
  w8(vm, G.music.on, 1);
};
op(0x95, music(false));
op(0xac, music(true));
op(0x96, vm => { w16(vm, G.music.release, ev(vm)); vm.host.call('musicFade'); });
op(0x97, vm => { const v = ev(vm) || 1; vm.d7 = v; w8(vm, G.music.tempo, v); vm.host.call('musicTempo'); });
op(0x98, vm => { const v = ev(vm); w8(vm, G.music.vol, v); w8(vm, G.music.target, v); vm.host.call('musicVolume'); });
op(0xd5, vm => w16(vm, G.quality, ev(vm)));
const instrument = (main: boolean) => (vm: Vm) => {
  const r = vm.ram;
  w8(vm, G.putMain, main ? 1 : 0);
  const channel = ev(vm), index = ev(vm), pitch = ev(vm);
  vm.d6 = channel;
  vm.d7 = index;
  let ptr = 0, word = 0;
  if (index >= 0) {
    const res = soundResource(vm, index);
    vm.d7 = s16(index * 4);
    const type = r.r8(res);
    if (type !== 1 && type !== 2 && type !== 5) return;
    ptr = res + 0x10;
    word = pitch;
  }
  vm.d6 = s16((channel & 0x1f) << 3);
  const at = G.mouseParams + (channel & 0x1f) * 8;
  r.w32(at, ptr);
  r.w16(at + 4, word);
};
op(0xcd, instrument(false));
op(0xce, instrument(true));

// ---------------------------------------------------------------- files
const handle = (vm: Vm) => vm.ram.r32s(0xb4f2);
/** routines 0xAC76 / 0xAC9E / 0x22A6: a failed open is an interpreter error */
function osOpen(vm: Vm, nameAt: number, create: boolean, error: number): void {
  const h = vm.host.fileOpen(vm.cstring(nameAt), create);
  vm.ram.w32(0xb4f2, h);
  if (h < 0) throw new VmError(`cannot open ${vm.cstring(nameAt)}`, error);
}
/**
 * The open of routine 0xABAC: with mode bit 8 or 9 a missing file is created; anything else must exist.
 */
function openFile(vm: Vm, nameAt: number, mode: number): void {
  vm.ram.w32(0xb4ee, nameAt);
  w16(vm, G.fileMode, mode);
  const missing = () => vm.host.query('fileExists', nameAt) !== 0;
  if (mode & 0x100 && missing()) osOpen(vm, nameAt, true, 8);
  else if (mode & 0x200) osOpen(vm, nameAt, missing(), 8);
  else osOpen(vm, nameAt, false, 1);
}
op(0x70, vm => {
  if (vm.ram.r8(vm.a3) !== 0xff) {
    const at = inlineString(vm);
    openFile(vm, at, vm.u16());
    return;
  }
  vm.a3++;
  vm.strOperand();
  const mode = ev(vm);
  openFile(vm, vm.strA, mode);
});
op(0x71, vm => vm.host.fileClose(handle(vm)));
op(0x72, vm => {
  const at = inlineString(vm);
  vm.u16();
  osOpen(vm, at, true, 8);
  vm.host.fileClose(handle(vm));
});
op(0x73, vm => vm.host.call('fileDelete', inlineString(vm)));
const readInto = (vm: Vm, to: number, n: number) => {
  const data = vm.host.fileRead(handle(vm), n);
  for (let i = 0; i < data.length; i++) vm.ram.w8(to + i, data[i]!);
};
const writeFrom = (vm: Vm, from: number, n: number) => {
  const data = new Uint8Array(n);
  for (let i = 0; i < n; i++) data[i] = vm.ram.r8(from + i);
  vm.host.fileWrite(handle(vm), data);
};
op(0x74, vm => { readInto(vm, G.io, 2); vm.d7 = vm.ram.r16s(G.io); vm.store(); });
op(0x75, vm => { w16(vm, G.io, ev(vm)); writeFrom(vm, G.io, 2); });
op(0x76, vm => {
  const at = inlineString(vm);
  writeFrom(vm, at, vm.a3 - at);
});
/** variable block named by `cfreadb` / `cfwriteb`: an offset in my variables, or (after 0) in the main ones */
function block(vm: Vm): [number, number] {
  let base = vm.a6, off = vm.i16();
  if (off === 0) { base = vm.mainVram; off = vm.i16(); }
  return [base + off, vm.u16()];
}
op(0x77, vm => { const [a, n] = block(vm); readInto(vm, a, n); });
op(0x78, vm => { const [a, n] = block(vm); writeFrom(vm, a, n); });

// ---------------------------------------------------------------- clock
op(0xae, vm => {
  const h = ev(vm), m = ev(vm), s = ev(vm);
  vm.host.call('setTime', m & 0xffff, h & 0xffff, s & 0xffff);
});
op(0xaf, vm => {
  for (const part of ['hours', 'minutes', 'seconds']) {
    vm.d7 = s16(vm.host.query(part));
    vm.store();
  }
});

// ---------------------------------------------------------------- picture effects and back layers
op(0xd1, vm => {
  const v: number[] = [];
  for (let i = 0; i < 6; i++) v.push(ev(vm));
  const d0 = vm.ram.r16s(vm.a6 - 0x16);
  if (d0 < 0) return;
  const s = vm.mainVram + d0 + 1;
  vm.d6 = s16(v[4]!);
  w8(vm, s, vm.ram.r8(s) & ~0x18);
  if (v[0] === 0) return;
  w8(vm, s, vm.ram.r8(s) | 0x18);
  vm.host.call('starsInit', ...v.map(x => x & 0xffff));
});
op(0xd2, vm => { for (let i = 0; i < 8; i++) w16(vm, G.stars + i * 2, ev(vm)); });

// ---------------------------------------------------------------- shrink a bitmap resource to nothing
op(0xe2, vm => {
  const r = vm.ram;
  const [index] = ev2(vm);
  w8(vm, G.putMain, 0);
  const { res } = resource(vm, index);
  const type = r.r8(res);
  if (type !== 0 && type !== 2) return;
  if (r.r16(res + 4) === 0) return;
  const size = (((r.r16(res + 2) + 1) & 0xffff) >>> 1) * ((r.r16(res + 4) + 1) & 0xffff);
  const script = r.r32(vm.a6 - 0x14);
  const dir = script + r.r32s(script + 0x0e);
  let p = dir + r.r32s(dir);
  for (let n = r.r16(dir + 4); n > 0; n--) {
    const target = p + r.r32s(p);
    p += 4;
    if (res < target) r.w32(p - 4, r.r32(p - 4) - size);
  }
  r.w32(dir + 6, r.r32(dir + 6) - size);
  r.w32(dir + 0x0c, r.r32(dir + 0x0c) - size);
  w16(vm, res + 2, 0x0f);
  w16(vm, res + 4, 0);
  vm.d7 = 0;
  vm.d6 = -1;
  compactCode(vm, res + 6, size, null);
});
