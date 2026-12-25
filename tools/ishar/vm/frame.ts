/**
 * End of a frame: redraw each open screen. Only the rectangles around elements that appeared, moved or left are
 * cleared and repainted, so anything drawn straight into the picture elsewhere stays.
 */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { s16, s8 } from './mem.ts';

const sprites = (vm: Vm) => vm.ram.r32(G.sprites);
/** screen offsets are chained from `firstScreen`; closed ones (flag bit 6) are skipped */
function* openScreens(vm: Vm): Generator<number> {
  const r = vm.ram;
  for (let s = r.r16s(G.firstScreen); s !== 0; s = r.r16s(vm.mainVram + s + 4)) {
    if (!(r.r8(vm.mainVram + s) & 0x40)) yield vm.mainVram + s;
  }
}

/** the screen's camera applied to a position relative to it */
function project(vm: Vm, screen: number, x: number, y: number, z: number): [number, number, number] {
  const r = vm.ram;
  const b = (o: number) => r.r8s(screen + o);
  if (!(r.r8(screen + 1) & 0x80)) return [x, s16(Math.imul(b(0x24), y) - z), y];
  const row = (o: number) => s16(Math.imul(b(o), x) + Math.imul(b(o + 1), y) + Math.imul(b(o + 2), z));
  return [row(0x20), row(0x23), row(0x26)];
}

/** where element `e` now belongs on screen, and its bitmap; the result lands in the `newSpr*` variables */
function place(vm: Vm, e: number): void {
  const r = vm.ram, at = sprites(vm) + e;
  const screen = vm.mainVram + r.r16s(at + 2);
  r.w8(G.newSprInvert, r.r8(at + 0x12));
  let [x, y, z] = project(vm, screen,
    s16(r.r16(at + 0x16) - r.r16(screen + 0x16)),
    s16(r.r16(at + 0x18) - r.r16(screen + 0x18)),
    s16(r.r16(at + 0x1a) - r.r16(screen + 0x1a)));
  let level = 0;
  const persp = r.r8s(screen + 0x1d);
  if (persp >= 0 && r.r8s(at + 0x1c) >= 0) {
    const shift = persp & 63;
    let lx = shift < 32 ? x << shift : 0, ly = shift < 32 ? y << shift : 0;
    if (z === 0) z = 1;
    const divide = (v: number) => {
      const q = Math.trunc(v / z);
      return q > 0x7fff || q < -0x8000 ? s16(v) : q;
    };
    x = divide(lx);
    y = divide(ly);
    const count = ((persp & 0xff00) | r.r8(at + 0x1c)) & 63;
    level = s16(z >> Math.min(count, 31));
    level = s16(level + r.r8s(at + 0x1d));
    if (level < 0) level = 0;
    else {
      const max = r.r8s(screen + 0x1e);
      if ((level & 0xffff) > (max & 0xffff)) level = max;
      level = s16(level << 2);
    }
  }
  const down = r.r8(screen + 0x1c) & 63;
  x = s16(x >> Math.min(down, 31));
  y = s16(y >> Math.min(down, 31));
  x = s16(x + r.r16(screen + 0x0a));
  y = s16(y + r.r16(screen + 0x0c));
  let entry = (r.r32(at + 0x12) & 0xffffff) + level;
  let res = entry + r.r32s(entry);
  if (r.r8(res) === 3) {
    x = s16(r.r8(at + 0x12) ? x - r.r16(res + 4) : x + r.r16(res + 4));
    y = s16(y + r.r16(res + 6));
    const index = r.r16s(res + 2);
    if (r.r8(res + 1) !== 0) r.w8(G.newSprInvert, r.r8(G.newSprInvert) ^ 1);
    entry += s16(index << 2);
    res = entry + r.r32s(entry);
  }
  let step = r.r8(at + 0x22);
  if (step) {
    const lim = r.r8s(at + 0x23);
    if (lim >= 0) {
      const d3 = (level & 0xffff) >>> 2;
      if ((d3 & 0xff) > (lim & 0xff)) {
        const span = s8(r.r8(screen + 0x1e) - r.r8(at + 0x23));
        if (span > 0) step = Math.floor((step * ((d3 - r.r8(at + 0x23)) & 0xff)) / span) & 0xffff;
      }
    }
    const k = step & 63;
    x = s16(k < 16 ? (((x & 0xffff) >>> k) << k) : 0);
  }
  r.w32(G.newSprPtr, entry);
  x = s16(x - ((r.r16(res + 2)) >>> 1));
  y = s16(y - ((r.r16(res + 4)) >>> 1));
  r.w16(G.newSprXY, x);
  r.w16(G.newSprXY + 2, y);
  r.w16(G.newSprZ, z);
}
function storePlace(vm: Vm, e: number): void {
  const r = vm.ram, at = sprites(vm) + e;
  r.w32(at + 8, r.r32(G.newSprPtr));
  r.w32(at + 0x0c, r.r32(G.newSprXY));
  r.w16(at + 0x10, r.r16(G.newSprZ));
  r.w8(at + 8, r.r8(G.newSprInvert));
}

/** address of the bitmap an element currently shows */
export function bitmapOf(vm: Vm, at: number): number {
  const p = vm.ram.r32(at + 8) & 0xffffff;
  return p + vm.ram.r32s(p);
}

/** does the screen whose head element is `head` cross the current rectangle; sets the clip to the overlap */
function screenCrosses(vm: Vm, head: number): boolean {
  const r = vm.ram, at = sprites(vm) + head;
  r.w8(G.overlap, 0);
  // each edge is read only when the tests before it passed
  const rc = (o: number) => r.r16s(G.rect + o);
  const x1 = r.r16s(at + 0x0c);
  if (x1 > rc(4)) return false;
  const y1 = r.r16s(at + 0x0e);
  if (y1 > rc(6)) return false;
  const x2 = r.r16s(at + 0x16);
  if (x2 < rc(0)) return false;
  const y2 = r.r16s(at + 0x18);
  if (y2 < rc(2)) return false;
  r.w16(G.clip, x1 >= rc(0) ? x1 : rc(0));
  r.w16(G.clip + 2, y1 >= rc(2) ? y1 : rc(2));
  r.w16(G.clip + 4, x2 <= rc(4) ? x2 : rc(4));
  r.w16(G.clip + 6, y2 <= rc(6) ? y2 : rc(6));
  r.w8(G.overlap, 1);
  return true;
}
/** draw every settled element of the screen whose head element is `head` */
function drawScreenElements(vm: Vm, head: number): void {
  const r = vm.ram, a1 = sprites(vm);
  for (let e = r.r16s(a1 + head + 6); e !== 0; e = r.r16s(a1 + e + 6)) {
    const at = a1 + e;
    if (r.r8s(at) < 0 || r.r8s(at + 8) < 0 || r.r16s(at + 0x10) < 0) continue;
    vm.host.blit(at);
    r.w8(G.drawFlag593, 1);
  }
}

/** grow the dirty box by element `e` */
function addBox(vm: Vm, e: number): void {
  const r = vm.ram, at = sprites(vm) + e;
  if (r.r16s(at + 0x10) < 0) return;
  const bm = bitmapOf(vm, at);
  const grow = (pos: number, size: number, lo: number, hi: number) => {
    let v = r.r16s(pos);
    if (!(v > r.r16s(lo))) r.w16(lo, v);
    v = s16(v + r.r16(size));
    if (!(v < r.r16s(hi))) r.w16(hi, v);
  };
  grow(at + 0x0c, bm + 2, G.bbox, G.bbox + 4);
  grow(at + 0x0e, bm + 4, G.bbox + 2, G.bbox + 6);
}

interface Walk { d1: number; d2: number; d3: number }

/** link element `d1` into the screen list at its depth rank (farthest first) */
function rank(vm: Vm, w: Walk): void {
  const r = vm.ram, a1 = sprites(vm), at = a1 + w.d1;
  const depth = r.r16s(at + 0x10), ord = r.r8s(at + 0x20), num = r.r8s(at + 1);
  let prev: number, next: number = w.d3;
  for (;;) {
    prev = next;
    next = r.r16s(a1 + next + 6);
    if (next === 0) break;
    const o = a1 + next;
    if (r.r8s(o) < 0) continue;
    const d = r.r16s(o + 0x10);
    if (depth < d) continue;
    if (depth > d) break;
    const c = r.r8s(o + 0x20);
    if (ord < c) continue;
    if (ord > c) break;
    const n = r.r8s(o + 1);
    if (num < n) continue;
    if (num > n) break;
    if (r.r8(at) !== 0xff) continue;
    break;
  }
  r.w16(at + 6, next);
  r.w16(a1 + prev + 6, w.d1);
  r.w8(at, 0);
  if (w.d2 === prev) w.d2 = w.d1;
}

/** rectangle around the old box of `e` and its new place, when they touch */
function touches(vm: Vm, e: number): boolean {
  const r = vm.ram, at = sprites(vm) + e;
  const oldBm = bitmapOf(vm, at);
  const p = r.r32(G.newSprPtr);
  const newBm = p + r.r32s(p);
  const fail = () => { r.w8(G.moved, 0); return false; };
  if (r.r16s(at + 0x10) < 0 || r.r16s(G.newSprZ) < 0) return fail();
  const x = r.r16s(at + 0x0c);
  const nx = r.r16s(G.newSprXY);
  if (x > s16(nx + r.r16(newBm + 2))) return fail();
  const y = r.r16s(at + 0x0e);
  const ny = r.r16s(G.newSprXY + 2);
  if (y > s16(ny + r.r16(newBm + 4))) return fail();
  const x2 = s16(x + r.r16(oldBm + 2));
  if (x2 < nx) return fail();
  const y2 = s16(y + r.r16(oldBm + 4));
  if (y2 < ny) return fail();
  const nx2 = s16(nx + r.r16(newBm + 2)), ny2 = s16(ny + r.r16(newBm + 4));
  r.w16(G.bbox, x > nx ? nx : x);
  r.w16(G.bbox + 2, y > ny ? ny : y);
  r.w16(G.bbox + 4, x2 >= nx2 ? x2 : nx2);
  r.w16(G.bbox + 6, y2 >= ny2 ? y2 : ny2);
  r.w8(G.moved, 1);
  return true;
}

/** turn the dirty box (or the element's own box) into the rectangle to repaint on screen `head` */
function dirtyRect(vm: Vm, w: Walk): boolean {
  const r = vm.ram, a1 = sprites(vm);
  if (r.r8(G.moved) === 0) {
    const at = a1 + w.d1;
    if (r.r16s(at + 0x10) < 0) return false;
    const bm = bitmapOf(vm, at);
    const x = r.r16(at + 0x0c), y = r.r16(at + 0x0e);
    r.w16(G.bbox, x);
    r.w16(G.bbox + 2, y);
    r.w16(G.bbox + 4, x + r.r16(bm + 2));
    r.w16(G.bbox + 6, y + r.r16(bm + 4));
  }
  const head = a1 + w.d3;
  const bb = (o: number) => r.r16s(G.bbox + o);
  const edge = (o: number) => r.r16s(head + o);
  if (bb(0) > edge(0x16) || bb(2) > edge(0x18) || bb(4) < edge(0x0c) || bb(6) < edge(0x0e)) return false;
  const bx = [bb(0), bb(2), bb(4), bb(6)];
  const x1 = edge(0x0c), y1 = edge(0x0e), x2 = edge(0x16), y2 = edge(0x18);
  const left = (bx[0]! >= x1 ? bx[0]! : x1) & 0xfff0;
  const top = bx[1]! >= y1 ? bx[1]! : y1;
  const right = (bx[2]! <= x2 ? bx[2]! : x2) | 0x0f;
  const bottom = bx[3]! <= y2 ? bx[3]! : y2;
  r.w16(G.rect, left);
  r.w16(G.rect + 2, top);
  r.w16(G.rect + 4, right);
  r.w16(G.rect + 6, bottom);
  r.w16(G.rectWords, ((right - left + 1) & 0xffff) >>> 2);
  r.w32(G.rectDst, (Math.imul(top & 0xffff, 0xa0) >>> 0) + r.r32(G.screenA) + ((left << 16 >> 16) >> 1));
  return true;
}

/** the mouse pointer is taken off or put back around direct drawing */
function cursorAfterDraw(vm: Vm, screen: number): void {
  const r = vm.ram;
  if (r.r8s(G.mouseState) >= 0 && r.r8(G.mouseState) !== 2 && r.r8(G.switching) === 0) {
    if (r.r8(0x374d) === 0) vm.host.call('cursorSave');
    else vm.host.call('cursorErase');
  }
  const present = () => {
    if (r.r8(G.switching) !== 0) return;
    if (r.r8(0x374d) !== 0 && r.r8s(G.mouseState) >= 0) vm.host.call('cursorDraw');
    r.w8(G.mouseBusy, 0xff);
  };
  if (r.r8(screen + 1) & 0x20) return present();
  if (r.r8(G.switching) === 0) {
    if (r.r8(0xb6a7) === 0) vm.host.presentRect();
    return present();
  }
  if (r.r8(0xb6a7) === 0) addDirty(vm);
}
function addDirty(vm: Vm): void {
  const r = vm.ram;
  let p = r.r32(G.dirtyListPtr);
  for (const o of [G.rect, G.rectWords, G.rect + 2, G.rect + 6]) { r.w16(p, r.r16(o)); p += 2; }
  r.w32(G.dirtyListPtr, p);
  if (p > G.dirtyListEnd) throw new VmError('too many dirty rectangles', 0x16);
}

/** repaint the rectangle around the dirty box on every screen it crosses */
function repaint(vm: Vm, screen: number, w: Walk): void {
  const r = vm.ram;
  if (r.r8(screen) & 0x40) return;
  r.w8(G.drawFlag593 - 0x0d, 0);
  if (!dirtyRect(vm, w)) return;
  for (const s of openScreens(vm)) {
    const head = r.r16s(s + 2);
    if (head === 0 || !screenCrosses(vm, head)) continue;
    if (!(r.r8(s + 1) & 0x40)) vm.host.clearRect();
    drawScreenElements(vm, head);
  }
  cursorAfterDraw(vm, screen);
}

/** repaint one screen */
function drawScreen(vm: Vm, screen: number, head: number): void {
  const r = vm.ram, a1 = sprites(vm);
  if (r.r8(G.firstDraw) !== 0 || r.r8s(screen) < 0) {
    for (const o of [0, 2, 4]) r.w16(screen + 0x16 + o, r.r16(screen + 0x16 + o) + r.r16(screen + 0x2a + o));
    for (let e = r.r16s(a1 + head + 6); e !== 0; e = r.r16s(a1 + e + 6)) {
      if (r.r8s(a1 + e + 0x21) >= 0 && r.r8(a1 + e) === 0) r.w8(a1 + e, 2);
    }
    r.w8(screen, r.r8(screen) & 0x7f);
  }
  r.w8(G.b675, r.r8(screen + 1) & 0x04 ? 1 : 0);
  r.w8(0xb6a7, 0);
  if (r.r8(screen) & 0x20) {
    r.w8(0xb6a7, 1);
    r.w8(0xb6a6, r.r8(0xb6a6) - 1);
    if (r.r8(0xb6a6) === 0) r.w8(0xb6a7, 0xff);
  }
  const w: Walk = { d1: head, d2: head, d3: head };
  const scrollDone = () => {
    if (r.r8s(0xb6a7) < 0) {
      r.w8(screen, r.r8(screen) & ~0x20);
      const x = r.r16(screen + 0x0e), y = r.r16(screen + 0x10);
      r.w16(G.rect, x);
      r.w16(G.rect + 2, y);
      r.w16(G.rect + 4, x + r.r16(screen + 0x12));
      r.w16(G.rect + 6, y + r.r16(screen + 0x14));
      vm.host.call('scrollPage');
    }
  };

  if (r.r8(screen + 1) & 0x10) {
    // the screen repaints as a whole
    const x = r.r16(screen + 0x0e), y = r.r16(screen + 0x10);
    const x2 = (x + r.r16(screen + 0x12)) & 0xffff, y2 = (y + r.r16(screen + 0x14)) & 0xffff;
    r.w16(G.clip, x); r.w16(G.clip + 2, y); r.w16(G.rect, x); r.w16(G.rect + 2, y);
    r.w16(G.clip + 4, x2); r.w16(G.clip + 6, y2); r.w16(G.rect + 4, x2); r.w16(G.rect + 6, y2);
    r.w16(G.rectWords, ((x2 - x + 1) & 0xffff) >>> 2);
    if (!(r.r8(screen + 1) & 0x40)) vm.host.clearRect();
    w.d1 = head;
    for (;;) {
      w.d2 = w.d1;
      w.d1 = r.r16s(a1 + w.d1 + 6);
      if (w.d1 === 0) break;
      const state = r.r8(a1 + w.d1);
      if (state === 0) continue;
      if (state === 1) {
        r.w16(a1 + w.d2 + 6, r.r16(a1 + w.d1 + 6));
        r.w16(a1 + w.d1 + 4, r.r16(G.sprFree));
        r.w16(G.sprFree, w.d1);
        w.d1 = w.d2;
        continue;
      }
      place(vm, w.d1);
      r.w16(a1 + w.d2 + 6, r.r16(a1 + w.d1 + 6));
      storePlace(vm, w.d1);
      rank(vm, w);
      w.d1 = w.d2;
    }
    // every open screen crossing this one is drawn; a screen with flag bit 3 takes over as "current"
    let current = screen;
    for (const s of openScreens(vm)) {
      if (r.r8(s + 1) & 0x08) current = s;
      const h = r.r16s(s + 2);
      if (h === 0 || !screenCrosses(vm, h)) continue;
      drawScreenElements(vm, h);
    }
    void current;
    if (r.r8(G.switching) === 0 && r.r8(0xb6a7) === 0) vm.host.presentRect();
    scrollDone();
    return;
  }

  // element by element
  // the link group of the element being handled (the original's d4)
  let group = -1;
  const move = () => {
    place(vm, w.d1);
    r.w16(a1 + w.d2 + 6, r.r16(a1 + w.d1 + 6));
    storePlace(vm, w.d1);
  };
  const drop = () => {
    r.w16(a1 + w.d2 + 6, r.r16(a1 + w.d1 + 6));
    r.w16(a1 + w.d1 + 4, r.r16(G.sprFree));
    r.w16(G.sprFree, w.d1);
    w.d1 = w.d2;
  };
  const enter = () => { move(); addBox(vm, w.d1); rank(vm, w); w.d1 = w.d2; };
  const change = () => { addBox(vm, w.d1); enter(); };
  const leave = () => { addBox(vm, w.d1); drop(); };
  /** an element that moved and does not link to others */
  const single = () => {
    place(vm, w.d1);
    const together = touches(vm, w.d1);
    r.w16(a1 + w.d2 + 6, r.r16(a1 + w.d1 + 6));
    if (!together) repaint(vm, screen, w);
    storePlace(vm, w.d1);
    rank(vm, w);
    repaint(vm, screen, w);
    w.d1 = w.d2;
  };
  w.d1 = head;
  for (;;) {
    w.d2 = w.d1;
    w.d1 = r.r16s(a1 + w.d1 + 6);
    if (w.d1 === 0) break;
    const state = r.r8(a1 + w.d1);
    if (state === 0) continue;
    r.w8(G.moved, 0);
    group = r.r16s(a1 + w.d1 + 0x1e);
    r.w16(G.bbox, 0x7fff); r.w16(G.bbox + 2, 0x7fff); r.w16(G.bbox + 4, 0x8000); r.w16(G.bbox + 6, 0x8000);
    if (state === 2 && group < 0) { single(); continue; }
    const first = w.d1, before = w.d2;
    if (state === 0xff) enter();
    else if (state === 2) change();
    else leave();
    // a linked group is repainted with one rectangle
    if (state === 2 || group >= 0) {
      for (;;) {
        w.d2 = w.d1;
        w.d1 = r.r16s(a1 + w.d1 + 6);
        if (w.d1 === 0) break;
        if ((group & 0xffff) !== r.r16(a1 + w.d1 + 0x1e)) continue;
        const s = r.r8(a1 + w.d1);
        if (s === 0) continue;
        if (s & 0x80) enter();
        else if (s === 2) change();
        else leave();
      }
    }
    w.d1 = first;
    w.d2 = before;
    r.w8(G.moved, 1);
    repaint(vm, screen, w);
    w.d1 = w.d2;
  }
  scrollDone();
}

/** the frame-end redraw (without the wait for the display, which the host paces) */
export function drawFrame(vm: Vm): void {
  const r = vm.ram;
  if (r.r8(G.b4dd) !== 0) vm.host.call('driverPoll');
  if (r.r8(G.switching) !== 0) {
    vm.host.call('waitBeam');
    if (r.r8(G.needVsync) !== 0) { r.w8(G.needVsync, 0); vm.host.call('vsync'); }
  }
  vm.host.call('frameWait', r.r8(G.frameTicks));
  r.w8(G.tickCount, 0);
  if (r.r8(G.switching) !== 0) {
    if (r.r8s(G.mouseState) >= 0) {
      redrawDirty(vm);
      r.w8(G.mouseLock, 1);
      if (r.r8(G.mouseState) !== 2) vm.host.call('cursorErase');
      r.w8(G.mouseLock, 0);
      r.w8(G.mouseBusy, 0xff);
      if (r.r8(G.mouseState) === 0) r.w8(G.mouseState, 0xff);
    } else redrawDirty(vm);
    r.w32(G.dirtyListPtr, G.dirtyList);
  }
  r.w8(G.drawFlag593, 0);
  r.w32(G.saveRects.a, r.r32(G.screenB));
  r.w32(G.saveRects.b, r.r32(G.saveRects.e));
  r.w32(G.saveRects.c, r.r32(G.saveRects.f));
  r.w16(G.saveRects.d, r.r16(G.saveRects.g));
  for (let s = r.r16s(G.firstScreen); s !== 0;) {
    const screen = vm.mainVram + s;
    if (!(r.r8(screen) & 0x40)) drawScreen(vm, screen, r.r16s(screen + 2));
    s = r.r16s(screen + 4);
  }
  r.w8(G.firstDraw, 0);
  if (r.r8(G.switching) !== 0 && r.r8(G.drawFlag593) !== 0) {
    if (r.r8s(G.mouseState) > 0) {
      while (r.r8(G.mouseState) !== 0 && r.r8s(G.mouseState) >= 0) {
        r.w8(G.mouseBusy, r.r8(G.mouseBusy) + 1);
        if (r.r8(G.mouseBusy) === 0) break;
        r.w8(G.mouseBusy, r.r8(G.mouseBusy) - 1);
      }
    }
    const a = r.r32(G.screenA);
    r.w32(G.screenA, r.r32(G.screenB));
    r.w32(G.screenB, a);
    vm.host.call('flip');
    if (r.r8s(G.mouseState) > 0) { r.w8(G.mouseLock, 1); r.w8(G.mouseBusy, 0xff); }
  }
}
function redrawDirty(vm: Vm): void {
  const r = vm.ram;
  for (let p = G.dirtyList as number; p < r.r32(G.dirtyListPtr); p += 8) {
    r.w16(G.rect, r.r16(p));
    r.w16(G.rectWords, r.r16(p + 2));
    r.w16(G.rect + 2, r.r16(p + 4));
    r.w16(G.rect + 6, r.r16(p + 6));
    vm.host.call('copyRect');
  }
}
