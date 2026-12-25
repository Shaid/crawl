/**
 * The display list, as the original keeps it: each screen has a depth-ordered list of 36-byte sprite elements,
 * each entity a list (by screen and element number) of the elements it owns.
 *
 * Element: +0 state (0 drawn, 1 to erase, 2 moved, ff new), +1 element number, +2 screen, +4 entity list link,
 * +6 screen list link, +8 long bitmap pointer (top byte = mirrored), +c x, +e y, +10 depth, +12 pending resource
 * entry (top byte = mirrored), +16 x, y, z, +1c.. attributes.
 */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16 } from './mem.ts';

export const ELEM = 36;
/** putting a palette resource sets the palette; the palette code registers itself here */
export const hooks: { palette(vm: Vm, res: number): void } = { palette: () => { throw new VmError('no palette handler'); } };
export const sprites = (vm: Vm) => vm.ram.r32(G.sprites);

/** resource `index` of the current script (of the main script for the `cm*` forms): address of the resource */
export function resource(vm: Vm, index: number): { res: number; entry: number } {
  const r = vm.ram;
  const owner = r.r8(G.putMain) ? vm.mainVram : vm.a6;
  const script = r.r32(owner - 0x14);
  const dir = script + r.r32s(script + 0x0e);
  if (index >= r.r16s(dir + 4)) throw new VmError(`resource ${index} out of range`, 0x0f);
  const entry = dir + r.r32s(dir) + s16(index * 4);
  return { entry, res: entry + r.r32s(entry) };
}

/** is element `e` on my current screen with the current element number */
export const matches = (vm: Vm, a1: number, e: number) =>
  vm.ram.r16(a1 + e + 2) === vm.ram.r16(vm.a6 - 0x16) && vm.ram.r8(a1 + e + 1) === vm.ram.r8(G.numElem);

interface Cursor { prev: number; cur: number; found: boolean }

/** my first element with the current screen and element number (the list is sorted by both, descending) */
export function findElement(vm: Vm): Cursor {
  const r = vm.ram, a1 = sprites(vm);
  let prev = 0, cur = r.r16s(vm.a6 - 0x18);
  if (cur === 0) return { prev, cur, found: false };
  const screen = r.r16s(vm.a6 - 0x16);
  const num = r.r8s(G.numElem);
  for (;;) {
    const s = r.r16s(a1 + cur + 2);
    let advance = screen < s;
    if (!advance) {
      if (screen !== s) return { prev, cur, found: false };
      const n = r.r8s(a1 + cur + 1);
      advance = num < n;
      if (!advance) return { prev, cur, found: num === n };
    }
    prev = cur;
    cur = r.r16s(a1 + cur + 4);
    if (cur === 0) return { prev, cur, found: false };
  }
}
/** my first element on the current screen */
function findOnScreen(vm: Vm): Cursor {
  const r = vm.ram, a1 = sprites(vm);
  let prev = 0, cur = r.r16s(vm.a6 - 0x18);
  if (cur === 0) return { prev, cur, found: false };
  const screen = r.r16s(vm.a6 - 0x16);
  for (;;) {
    const s = r.r16s(a1 + cur + 2);
    if (screen < s) {
      prev = cur;
      cur = r.r16s(a1 + cur + 4);
      if (cur === 0) return { prev, cur, found: false };
      continue;
    }
    return { prev, cur, found: screen === s };
  }
}
export function nextMatch(vm: Vm, c: Cursor): void {
  const a1 = sprites(vm);
  c.prev = c.cur;
  c.cur = vm.ram.r16s(a1 + c.cur + 4);
  c.found = c.cur !== 0 && matches(vm, a1, c.cur);
}

/** take a free element, link it before `c.cur` in my list and behind the screen's head element */
export function newElement(vm: Vm, c: Cursor): void {
  const r = vm.ram, a1 = sprites(vm);
  const e = r.r16s(G.sprFree);
  if (e === 0) throw new VmError('out of sprite elements', 0x0a);
  r.w16(G.sprFree, r.r16(a1 + e + 4));
  if (c.prev === 0) r.w16(vm.a6 - 0x18, e);
  else r.w16(a1 + c.prev + 4, e);
  r.w16(a1 + e + 4, c.cur);
  c.cur = e;
  const screen = r.r16s(vm.a6 - 0x16);
  r.w16(a1 + e + 2, screen);
  r.w8(a1 + e + 1, r.r8(G.numElem));
  r.w8(a1 + e, 0xff);
  const head = r.r16s(vm.mainVram + screen + 2);
  r.w16(a1 + e + 6, r.r16(a1 + head + 6));
  r.w16(a1 + head + 6, e);
}

/** remove element from its screen's list */
function unlinkFromScreen(vm: Vm, e: number): void {
  const r = vm.ram, a1 = sprites(vm);
  const screen = vm.mainVram + r.r16s(a1 + e + 2);
  if (r.r16s(screen + 2) === e) { r.w16(screen + 2, r.r16(a1 + e + 6)); return; }
  let p = r.r16s(screen + 2);
  while (r.r16s(a1 + p + 6) !== e) p = r.r16s(a1 + p + 6);
  r.w16(a1 + p + 6, r.r16(a1 + e + 6));
}

/**
 * Delete `c.cur` from my list (mark it for erasing when it is on screen and may be redrawn), leaving `c.cur` on
 * the element that followed it.
 */
export function deleteElement(vm: Vm, c: Cursor): void {
  const r = vm.ram, a1 = sprites(vm), e = c.cur;
  const keep = r.r8(G.clearSaved) === 0 && r.r8s(a1 + e) >= 0;
  if (keep) r.w8(a1 + e, 1);
  const next = r.r16(a1 + e + 4);
  if (c.prev === 0) r.w16(vm.a6 - 0x18, next);
  else r.w16(a1 + c.prev + 4, next);
  if (!keep) {
    r.w16(a1 + e + 4, r.r16(G.sprFree));
    r.w16(G.sprFree, e);
    unlinkFromScreen(vm, e);
  }
  c.cur = c.prev === 0 ? r.r16s(vm.a6 - 0x18) : r.r16s(a1 + c.prev + 4);
}

/** remove every element the entity owns */
export function eraseAll(vm: Vm): void {
  const c: Cursor = { prev: 0, cur: vm.ram.r16s(vm.a6 - 0x18), found: true };
  while (c.cur !== 0) deleteElement(vm, c);
  vm.ram.w8(G.clearSaved, 0);
}
/** remove my elements on the current screen */
export function eraseScreen(vm: Vm): void {
  const c = findOnScreen(vm);
  if (c.found) {
    const a1 = sprites(vm);
    for (;;) {
      deleteElement(vm, c);
      if (c.cur === 0 || vm.ram.r16(vm.a6 - 0x16) !== vm.ram.r16(a1 + c.cur + 2)) break;
    }
  }
  vm.ram.w8(G.clearSaved, 0);
}
/** remove my elements with the current element number */
export function eraseNumber(vm: Vm): void {
  for (;;) {
    const c = findElement(vm);
    if (!c.found) break;
    deleteElement(vm, c);
  }
  vm.ram.w8(G.clearSaved, 0);
}

/** `cput` and friends: put resource `index` at the entity position plus the put offsets */
export function put(vm: Vm, index: number): void {
  vm.ram.w8(G.putComposite, 0);
  putResource(vm, index);
}

/** walk a composite resource, calling `child` for each part with the offsets applied */
export function composite(vm: Vm, res: number, pos: [number, number, number], child: (index: number) => void): void {
  const r = vm.ram;
  const count = r.r8(res + 1);
  let p = res + 2;
  for (let i = 0; i < count; i++) {
    const saved = [r.r16(G.putInvert), r.r16(pos[0]), r.r16(pos[1]), r.r16(pos[2])];
    r.w8(G.putComposite, 1);
    let index = r.r16s(p);
    let dx = r.r16s(p + 2);
    if (r.r8(G.putInvert)) dx = s16(-dx);
    r.w16(pos[0], r.r16(pos[0]) + dx);
    r.w16(pos[1], r.r16(pos[1]) + r.r16(p + 4));
    r.w16(pos[2], r.r16(pos[2]) + r.r16(p + 6));
    p += 8;
    if (index < 0) { index &= 0x7fff; r.w8(G.putInvert, r.r8(G.putInvert) ^ 1); }
    child(index);
    r.w16(pos[2], saved[3]!);
    r.w16(pos[1], saved[2]!);
    r.w16(pos[0], saved[1]!);
    r.w16(G.putInvert, saved[0]!);
  }
}

function putResource(vm: Vm, index: number): void {
  const r = vm.ram;
  const { res } = resource(vm, index);
  const a1 = sprites(vm);
  const type = r.r8s(res);
  let c: Cursor;
  if (type < 0) {
    if (r.r8(res) === 0xfe) { vm.d6 = 0; hooks.palette(vm, res); return; }
    composite(vm, res, [G.putX, G.putY, G.putZ], i => putResource(vm, i));
  } else {
    if (r.r8(G.putLoop) || r.r8(G.putComposite)) {
      // several parts share one element number: take the first untouched one, else add another
      c = findElement(vm);
      let fresh = !c.found;
      while (!fresh && r.r8(a1 + c.cur) !== 0) {
        nextMatch(vm, c);
        if (!c.found) fresh = true;
      }
      if (fresh) newElement(vm, c);
      else r.w8(a1 + c.cur, 2);
    } else {
      c = findElement(vm);
      if (!c.found) newElement(vm, c);
      if (r.r8s(a1 + c.cur) >= 0) r.w8(a1 + c.cur, 2);
    }
    setElement(vm, a1 + c.cur, index);
  }
  if (r.r8(G.putComposite)) { r.w8(G.putLoop, 0); return; }
  dropUntouched(vm);
}

/** a plain put leaves exactly the elements it wrote: drop the untouched ones of this number */
export function dropUntouched(vm: Vm): void {
  const r = vm.ram, a1 = sprites(vm);
  const c = findElement(vm);
  if (!c.found) return;
  for (;;) {
    if (r.r8(a1 + c.cur) === 0) {
      deleteElement(vm, c);
      if (c.cur === 0 || !matches(vm, a1, c.cur)) break;
    } else {
      nextMatch(vm, c);
      if (!c.found) break;
    }
  }
  r.w8(G.putLoop, 0);
}

export function setElement(vm: Vm, at: number, index: number): void {
  linkElement(vm, at, resource(vm, index).entry);
}

/** an element's picture pointer, drawing flags and position, from the entity's context (routine 0x5E1E) */
export function linkElement(vm: Vm, at: number, entry: number): void {
  const r = vm.ram, a6 = vm.a6;
  r.w32(at + 0x12, entry);
  r.w8(at + 0x12, r.r8(G.putInvert));
  r.w16(at + 0x1e, r.r16(a6 - 0x2a));
  r.w8(at + 0x22, r.r8(a6 - 0x2c));
  r.w8(at + 0x23, r.r8(a6 - 0x2d));
  r.w8(at + 0x20, r.r8(a6 - 0x2b));
  r.w8(at + 0x21, r.r8(a6 - 0x2f));
  r.w8(at + 0x1c, r.r8(a6 - 0x25));
  if (r.r8s(a6 - 0x25) >= 0) {
    r.w8(at + 0x1d, r.r8(a6 - 0x27));
    r.w8(at + 0x1c, r.r8(a6 - 0x26));
    if (r.r8s(a6 - 0x26) < 0) {
      const screen = vm.mainVram + r.r16s(a6 - 0x16);
      r.w8(at + 0x1d, 0);
      r.w8(at + 0x1c, r.r8(screen + 0x1f));
    }
  }
  r.w16(at + 0x16, r.r16(G.oldX) + r.r16(G.putX));
  r.w16(at + 0x18, r.r16(G.oldY) + r.r16(G.putY));
  r.w16(at + 0x1a, r.r16(G.oldZ) + r.r16(G.putZ));
}

// ---------------------------------------------------------------- the entity moved
export function savePosition(vm: Vm): void {
  vm.ram.w32(G.oldX, vm.ram.r32(vm.a6));
  vm.ram.w32(G.oldZ, vm.ram.r32(vm.a6 + 4));
}
/** sprites follow their entity: shift them by what it moved during this activation */
export function followEntity(vm: Vm): void {
  const r = vm.ram;
  const dx = (r.r16(vm.a6) - r.r16(G.oldX)) & 0xffff;
  const dy = (r.r16(vm.a6 + 2) - r.r16(G.oldY)) & 0xffff;
  const dz = (r.r16(vm.a6 + 4) - r.r16(G.oldZ)) & 0xffff;
  if (!dx && !dy && !dz) return;
  const a1 = sprites(vm);
  let e = r.r16s(vm.a6 - 0x18);
  while (e !== 0) {
    if (r.r8(a1 + e) === 0) r.w8(a1 + e, 2);
    r.w16(a1 + e + 0x16, r.r16(a1 + e + 0x16) + dx);
    r.w16(a1 + e + 0x18, r.r16(a1 + e + 0x18) + dy);
    r.w16(a1 + e + 0x1a, r.r16(a1 + e + 0x1a) + dz);
    e = r.r16s(a1 + e + 4);
  }
}

// ---------------------------------------------------------------- screens
/** append a screen (offset in main variables) to the screen chain */
export function appendScreen(vm: Vm, screen: number): void {
  const r = vm.ram, a0 = vm.mainVram;
  r.w16(a0 + screen + 4, 0);
  let s = r.r16s(G.firstScreen);
  if (s === 0) { r.w16(G.firstScreen, screen); return; }
  for (;;) {
    const next = r.r16s(a0 + s + 4);
    if (next === 0) break;
    s = next;
  }
  r.w16(a0 + s + 4, screen);
}
export function removeScreen(vm: Vm, screen: number): void {
  const r = vm.ram, a0 = vm.mainVram;
  let p = r.r16s(G.firstScreen);
  if (p === 0) return;
  if (screen === p) { r.w16(G.firstScreen, r.r16(a0 + screen + 4)); return; }
  for (;;) {
    const next = r.r16s(a0 + p + 4);
    if (next === screen) break;
    if (next === 0) return;
    p = next;
  }
  r.w16(a0 + p + 4, r.r16(a0 + screen + 4));
}
/** the screen's projection matrix from its two direction vectors */
export function matrix(vm: Vm, s: number): void {
  const r = vm.ram;
  const b = (o: number) => r.r8s(s + o);
  r.w8(s + 0x26, Math.imul(b(0x21), b(0x25)) - Math.imul(b(0x24), b(0x22)));
  r.w8(s + 0x27, Math.imul(b(0x22), b(0x23)) - Math.imul(b(0x25), b(0x20)));
  r.w8(s + 0x28, Math.imul(b(0x20), b(0x24)) - Math.imul(b(0x23), b(0x21)));
}

