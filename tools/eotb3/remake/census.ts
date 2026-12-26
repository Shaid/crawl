/**
 * Static census of the user's EYE.RES class objects: opcodes reachable from every handler, and every runtime function
 * call site, by name. Prints counts only.  Usage: npx tsx tools/eotb3/remake/census.ts [EYE.RES]
 */
import { OPS, disassemble } from './disasm.ts';
import { ResFile } from './res.ts';

const res = ResFile.load(process.argv[2] ?? 'data/eotb3/dosvga/EYE.RES');
const classes = res.classes();
const ops = new Map<number, number>();
const fns = new Map<string, { sites: number; classes: Set<string> }>();
let insns = 0, handlers = 0, bad = 0, passArgs = 0;
for (const c of classes) {
  handlers += Object.keys(c.handlers).length;
  const list = disassemble(c.code, Object.values(c.handlers));
  bad += list.bad;
  for (const i of list.insns.values()) {
    insns++;
    ops.set(i.op, (ops.get(i.op) ?? 0) + 1);
    if (OPS[i.op] === 'RCRS') {
      const name = c.runtimeFns[String(i.arg)] ?? `?${i.arg}`;
      const e = fns.get(name) ?? { sites: 0, classes: new Set<string>() };
      e.sites++; e.classes.add(c.name); fns.set(name, e);
    }
    if (OPS[i.op] === 'PASS' && i.arg) passArgs++;
  }
}
console.log(`classes ${classes.length}, handlers ${handlers}, reachable instructions ${insns}, decode failures ${bad}, PASS with arguments ${passArgs}`);
console.log(`opcodes used ${ops.size}/${OPS.length}; unused: ${OPS.map((n, i) => (ops.has(i) ? '' : n)).filter(Boolean).join(' ') || 'none'}`);
console.log([...ops].sort((a, b) => b[1] - a[1]).map(([o, n]) => `${OPS[o]} ${n}`).join(', '));
console.log(`runtime functions called ${fns.size}`);
for (const [name, e] of [...fns].sort((a, b) => b[1].sites - a[1].sites)) console.log(`${name} ${e.sites} ${e.classes.size}`);
