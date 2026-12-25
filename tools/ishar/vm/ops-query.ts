/** Searches over the other entities: form collision tests, nearest / in-view searches, and the result list. */
import { VmError, type Vm } from './core.ts';
import { G } from './layout.ts';
import { atentVram, formAddress, formCentre, ownForm } from './ops-entity.ts';
import { s16 } from './mem.ts';
import { ev, op } from './util.ts';

/** read the current entry of the result list, advance past it, and store it in the instruction's target */
function nextResult(vm: Vm): void {
  const at = vm.ram.r32(G.resultPtr);
  vm.d7 = vm.ram.r16s(at);
  if (vm.d7 >= 0) vm.ram.w32(G.resultPtr, at + 2);
  vm.store();
}
function firstResult(vm: Vm): void {
  vm.ram.w32(G.resultPtr, G.results);
  nextResult(vm);
}
op(0x57, nextResult);
op(0x58, vm => {
  const at = vm.ram.r32(G.resultPtr);
  if (at === G.results) vm.d7 = -1;
  else {
    vm.d7 = vm.ram.r16s(at - 2);
    vm.ram.w32(G.resultPtr, at - 2);
  }
  vm.store();
});
op(0x60, firstResult);
op(0xe1, vm => { vm.d7 = vm.ram.r16s(vm.ram.r32(G.resultPtr) + 0xfe); vm.store(); });

/** walk the entity list; `visit` returns false to stop */
function entities(vm: Vm, fromFirst: boolean, visit: (handle: number, vram: () => number) => boolean | void): void {
  const r = vm.ram, table = r.r32(G.atent);
  let h = fromFirst ? 0 : r.r16s(table + 4);
  if (!fromFirst && h === 0) return;
  for (;;) {
    const at = h;
    if (visit(h, () => r.r32(table + at)) === false) return;
    h = r.r16s(table + h + 4);
    if (h === 0) return;
  }
}

// ---------------------------------------------------------------- form collision
/** box of form `f` as [x1,y1,z1,x2,y2,z2] around (x,y,z), mirrored in x when `mirror`; bytes or words */
function formBox(vm: Vm, at: number, words: boolean, mirror: boolean, origin: (i: number) => number): number[] {
  const r = vm.ram;
  const read = (i: number) => words ? r.r16s(at + i * 2) : r.r8s(at + i);
  const lo = [0, 1, 2].map(i => s16((i === 0 && mirror ? -read(i) : read(i)) + origin(i)));
  const hi = [0, 1, 2].map(i => s16((i === 0 && mirror ? -read(3 + i) : read(3 + i)) + lo[i]!));
  for (let i = 0; i < 3; i++) if (!(hi[i]! > lo[i]!)) [lo[i], hi[i]] = [hi[i]!, lo[i]!];
  return [...lo, ...hi];
}

/**
 * Visit the leaf boxes of the form at `at` (composite forms list further forms of the same table `base`).
 * A leaf whose type is neither bytes (0) nor words (1) never matches. Returns true when `leaf` did.
 */
function eachLeaf(vm: Vm, base: number, at: number, leaf: (data: number, words: boolean) => boolean): boolean {
  const r = vm.ram;
  const type = r.r16s(at);
  if (type >= 0) {
    if (type === 0) return leaf(at + 2, false);
    return r.r8(at) === 1 ? leaf(at + 2, true) : false;
  }
  const n = r.r8(at + 1);
  let p = at + 2;
  for (let i = 0; i < n; i++, p += 2) {
    const id = r.r16s(p);
    if (id < 0) continue;
    const child = base + r.r16s(base + s16(id * 2));
    if (eachLeaf(vm, base, child, leaf)) return true;
  }
  return false;
}

/** every entity of my world whose form overlaps my form `formId` placed at the reference point */
function collide(vm: Vm): void {
  const r = vm.ram, a6 = vm.a6;
  r.w32(G.resultPtr, G.results);
  const terminate = () => {
    if (r.r8(0xaea7) !== 0) return;
    const at = r.r32(G.resultPtr);
    r.w16(at + 0x100, 0);
    r.w16(at, 0xffff);
    r.w32(G.resultPtr, at + 2);
  };
  const id = r.r16s(G.formId);
  if (id < 0) return terminate();
  const script = r.r32(a6 - 0x14);
  const mine = formAddress(vm, script, id);
  const dir = script + r.r32s(script + 0x0e);
  const base = dir + r.r32s(dir + 6);
  r.w32(G.formBase, base);
  const origin = (i: number) => r.r16s(G.refX + i * 2);
  const mask = r.r16(G.formMask);
  let stopped = false;
  entities(vm, true, (handle, vramOf) => {
    const other = vramOf();
    if (r.r16(other + 6) !== r.r16(a6 + 6)) return;
    const theirId = r.r16s(other - 0x1a);
    if (theirId < 0 || other === a6) return;
    const theirScript = r.r32(other - 0x14);
    const theirs = formAddress(vm, theirScript, theirId);
    const theirDir = theirScript + r.r32s(theirScript + 0x0e);
    const theirBase = theirDir + r.r32s(theirDir + 6);
    // their position is read only when two boxes are compared
    const theirPos = (i: number) => r.r16s(other + i * 2);
    const hit = eachLeaf(vm, base, mine, (data, words) => {
      const box = formBox(vm, data + 2, words, r.r8(a6 - 3) !== 0, origin);
      box.forEach((v, i) => r.w16(G.box + i * 2, v));
      return eachLeaf(vm, theirBase, theirs, (d2, w2) => {
        if ((r.r16(d2) & mask) === 0) return false;
        r.w16(G.hitFlags, r.r16(d2));
        const b = formBox(vm, d2 + 2, w2, r.r8(other - 3) !== 0, theirPos);
        return b[4]! >= box[1]! && b[1]! <= box[4]! && b[5]! >= box[2]! && b[2]! <= box[5]!
          && b[3]! >= box[0]! && b[0]! <= box[3]!;
      });
    });
    if (!hit) return;
    if (r.r8(0xaea7) !== 0) { r.w8(0xaea9, 1); stopped = true; return false; }
    const at = r.r32(G.resultPtr);
    r.w16(at + 0x100, r.r16(G.hitFlags));
    r.w16(at, handle);
    r.w32(G.resultPtr, at + 2);
    if (r.r8(G.callEntity) !== 0) return;
    return false;
  });
  if (!stopped) terminate();
}

const setRef = (vm: Vm, v: number[]) => { vm.ram.w16(G.refX, v[0]!); vm.ram.w16(G.refY, v[1]!); vm.ram.w16(G.refZ, v[2]!); };
const position = (vm: Vm) => [0, 2, 4].map(o => vm.ram.r16s(vm.a6 + o));
const ownFormChecked = (vm: Vm, id: number) => {
  if (vm.ram.r8s(ownForm(vm, id)) >= 2) throw new VmError('form of a kind that cannot be tested', 0x12);
};
/** test with the form id as an operand (checked) or the entity's current form */
function test(vm: Vm, explicitForm: boolean): void {
  vm.ram.w16(G.formMask, ev(vm));
  if (explicitForm) {
    const id = ev(vm);
    vm.ram.w16(G.formId, id);
    ownFormChecked(vm, id);
  } else vm.ram.w16(G.formId, vm.ram.r16(vm.a6 - 0x1a));
  collide(vm);
  firstResult(vm);
}
const at3 = (vm: Vm, relative: boolean) => {
  for (let i = 0; i < 3; i++) {
    const v = ev(vm);
    vm.ram.w16(G.refX + i * 2, relative ? v + vm.ram.r16(vm.a6 + i * 2) : v);
  }
};
op(0x53, vm => { at3(vm, true); test(vm, false); });
op(0x54, vm => { at3(vm, false); test(vm, false); });
op(0x55, vm => { at3(vm, true); test(vm, true); });
op(0x56, vm => { at3(vm, false); test(vm, true); });
const byDirection = (vm: Vm) => setRef(vm, [0, 1, 2].map(i => vm.ram.r8s(vm.a6 + 9 + i) + position(vm)[i]!));
op(0x8e, vm => { byDirection(vm); test(vm, false); });
op(0x8f, vm => { byDirection(vm); test(vm, true); });
const byCentre = (vm: Vm) => { const c = formCentre(vm); const p = position(vm); setRef(vm, c.map((v, i) => v + p[i]!)); };
op(0xa3, vm => { byCentre(vm); test(vm, false); });
op(0xa4, vm => { byCentre(vm); test(vm, true); });
op(0xa5, vm => { setRef(vm, position(vm)); test(vm, true); });

op(0x51, vm => { const id = ev(vm); vm.ram.w16(vm.a6 - 0x1a, id); vm.d7 = s16(id * 2); ownFormChecked(vm, id); });
op(0x52, vm => vm.ram.w16(vm.a6 - 0x1a, 0xffff));
op(0xad, vm => {
  const id = ev(vm);
  vm.ram.w16(vm.a6 - 0x1a, id);
  vm.d7 = s16(id * 2);
  if (vm.ram.r8s(formAddress(vm, vm.ram.r32(vm.mainVram - 0x14), id)) >= 2) throw new VmError('form of a kind that cannot be tested', 0x12);
});

// ---------------------------------------------------------------- material searches
/** does the entity's current form carry a material bit of the wanted mask */
function hasMaterial(vm: Vm, other: number): boolean {
  const r = vm.ram;
  const id = r.r16s(other - 0x1a);
  if (id < 0 || other === vm.a6) return false;
  const script = r.r32(other - 0x14);
  const form = formAddress(vm, script, id);
  const dir = script + r.r32s(script + 0x0e);
  const base = dir + r.r32s(dir + 6);
  const walk = (at: number): boolean => {
    if (r.r16s(at) >= 0) {
      const m = r.r16(at + 2);
      r.w16(G.hitFlags, m);
      return (m & r.r16(G.formMask)) !== 0;
    }
    const n = r.r8(at + 1);
    for (let i = 0; i < n; i++) {
      const child = r.r16s(at + 2 + i * 2);
      if (child >= 0 && walk(base + r.r16s(base + s16(child * 2)))) return true;
    }
    return false;
  };
  return walk(form);
}
function collect(vm: Vm, at: number, handle: number, flags: number): number {
  vm.ram.w16(at + 0x100, flags);
  vm.ram.w16(at, handle);
  return at + 2;
}
function endList(vm: Vm, at: number): void {
  vm.ram.w16(at, 0xffff);
  vm.ram.w8(G.callEntity, 0);
  firstResult(vm);
}
// cfindmat
op(0x93, vm => {
  const r = vm.ram;
  r.w16(G.formMask, ev(vm));
  let at = G.results as number;
  entities(vm, true, (h, vramOf) => {
    const other = vramOf();
    if (!hasMaterial(vm, other)) return;
    at = collect(vm, at, h, r.r16(G.hitFlags));
    if (r.r8(G.callEntity) === 0) return false;
    return;
  });
  endList(vm, at);
});
// find by script id (0x94) and by class byte (0xca)
const findBy = (same: (vm: Vm, other: number, v: number) => boolean) => (vm: Vm) => {
  const v = ev(vm);
  let at = G.results as number;
  entities(vm, true, (h, vramOf) => {
    const other = vramOf();
    if (!same(vm, other, v) || other === vm.a6) return;
    at = collect(vm, at, h, 0);
    if (vm.ram.r8(G.callEntity) === 0) return false;
    return;
  });
  endList(vm, at);
};
const byScript = (vm: Vm, other: number, v: number) => vm.ram.r16s(other - 0x10) === v;
const byClass = (vm: Vm, other: number, v: number) => vm.ram.r8(other + 0x0c) === (v & 0xff);
op(0x94, findBy(byScript));
op(0xca, findBy(byClass));
// every entity but the first
op(0x9c, vm => {
  let at = G.results as number;
  entities(vm, false, h => { at = collect(vm, at, h, 0); });
  endList(vm, at);
});

// ---------------------------------------------------------------- nearest and in-view searches
/** squared distance to the entity when it is in range (and, for a view search, inside the cone), else null */
function inRange(vm: Vm, other: number): number | null {
  const r = vm.ram;
  const d = [0, 2, 4].map(o => s16(r.r16(other + o) - r.r16(vm.a6 + o)));
  const dist = (Math.imul(d[0]!, d[0]!) + Math.imul(d[1]!, d[1]!) + Math.imul(d[2]!, d[2]!)) | 0;
  if (dist > r.r32s(G.maxDist)) return null;
  if (r.r8(G.isView) !== 0) {
    let dot = 0;
    for (let i = 0; i < 3; i++) dot = (dot + r.r8s(vm.a6 + 9 + i) * d[i]!) | 0;
    if (dist > Math.imul(s16(dot), r.r16s(G.viewDot))) return null;
  }
  return dist;
}
const sameWorld = (vm: Vm, other: number) => vm.ram.r16(other + 6) === vm.ram.r16(vm.a6 + 6);

/** common head of the searches: maximum distance, and the cone width for view searches */
function range(vm: Vm, view: boolean): void {
  vm.ram.w8(G.isView, view ? 1 : 0);
  const d = ev(vm) & 0xffff;
  vm.ram.w32(G.maxDist, d * d);
  if (view) vm.ram.w16(G.viewDot, ev(vm));
}
/** keep the nearest match, or all of them sorted by distance after `callentity` */
function nearest(vm: Vm, match: (other: number) => boolean): void {
  const r = vm.ram;
  const all = r.r8(G.callEntity) !== 0;
  let dp = G.dists as number, at = G.results as number;
  if (!all) {
    r.w32(dp, 0x7fffffff); dp += 4;
    r.w16(at, 0xffff); at += 2;
  }
  entities(vm, true, (h, vramOf) => {
    const other = vramOf();
    if (!match(other)) return;
    const d = inRange(vm, other);
    if (d === null) return;
    if (r.r8(G.callEntity) === 0) {
      if (d >= r.r32s(dp - 4)) return;
      at -= 2;
      dp -= 4;
    }
    r.w32(dp, d); dp += 4;
    r.w16(at, h); at += 2;
  });
  r.w16(at, 0xffff); at += 2;
  if (r.r8(G.callEntity) !== 0) sortByDistance(vm, dp, at);
  r.w8(G.callEntity, 0);
  firstResult(vm);
}
function sortByDistance(vm: Vm, dEnd: number, iEnd: number): void {
  const r = vm.ram;
  const n = (dEnd - G.dists) / 4;
  if (n < 2) return;
  for (let swapped = true; swapped;) {
    swapped = false;
    let d = dEnd - 4, i = iEnd - 4;
    for (let k = 0; k < n - 1; k++) {
      i -= 2;
      const next = r.r32s(d);
      d -= 4;
      if (next >= r.r32s(d)) continue;
      r.w32(d + 4, r.r32(d));
      r.w32(d, next);
      const w = r.r16(i + 2);
      r.w16(i + 2, r.r16(i));
      r.w16(i, w);
      swapped = true;
    }
  }
}
const single = (vm: Vm, handle: number) => {
  const r = vm.ram;
  const other = atentVram(vm, handle);
  let at = G.results as number;
  if (sameWorld(vm, other) && inRange(vm, other) !== null) { r.w16(at, handle); at += 2; }
  endList(vm, at);
};
const oneEntity = (view: boolean) => (vm: Vm) => { range(vm, view); single(vm, ev(vm)); };
const byTypeSearch = (view: boolean) => (vm: Vm) => {
  range(vm, view);
  const id = ev(vm);
  nearest(vm, other => vm.ram.r16s(other - 0x10) === id && sameWorld(vm, other) && other !== vm.a6);
};
const byClassSearch = (view: boolean) => (vm: Vm) => {
  range(vm, view);
  const c = ev(vm);
  nearest(vm, other => byClass(vm, other, c) && sameWorld(vm, other) && other !== vm.a6);
};
const byMaterialSearch = (view: boolean) => (vm: Vm) => {
  range(vm, view);
  vm.ram.w16(G.formMask, ev(vm));
  nearest(vm, other => sameWorld(vm, other) && hasMaterial(vm, other));
};
op(0x59, oneEntity(false));
op(0x5a, byTypeSearch(false));
op(0x5b, byMaterialSearch(false));
op(0x5c, oneEntity(true));
op(0x5d, byTypeSearch(true));
op(0x5e, byMaterialSearch(true));
op(0xcb, byClassSearch(false));
op(0xcc, byClassSearch(true));
