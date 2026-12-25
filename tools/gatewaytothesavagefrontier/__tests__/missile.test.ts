import { existsSync, readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { hunkData } from '../amiga/export-view.ts';
import { readTables } from '../battlefield.ts';
import { readTurnTables } from '../sight.ts';
import { missile, type Battle } from '../turns.ts';
import type { Fighter } from '../combat.ts';

const EXE = resolve('data/ssi/GatewayToSavageFrontier/data/GateWay');
const cases: number[][] = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, '../vectors/missile.json.gz'))).toString());

describe.skipIf(!existsSync(EXE))('a flying missile moves the view as the game', () => {
  const wrong = (shift = 0) => {
    const data = hunkData(readFileSync(EXE))[1];
    const tables = readTurnTables(data, readTables(data));
    return cases.filter(([x1, y1, x2, y2, vx, vy, ex, ey]) => {
      const b = { tables, view: { x: vx, y: vy }, show: true, env: {} } as unknown as Battle;
      const at = (x: number, y: number) => ({ x, y } as Fighter);
      try {
        missile(b, at(x1, y1), at(x2 + shift > 49 ? x2 - shift : x2 + shift, y2), 0);
      } catch {
        return true;
      }
      // where the game never returns, the port only has to end
      return ex !== undefined && (b.view.x !== ex || b.view.y !== ey);
    }).length;
  };

  it('over every made-up flight', () => expect(wrong()).toBe(0));
  it('control: another target is noticed', () => expect(wrong(9)).toBeGreaterThan(cases.length / 2));
});
