/**
 * MM1's town-service tables read from the user's MM.EXE, for the world builder (town.ts) and the balance party (balance/party.ts). The same reader as
 * tools/mm1/export-events.ts `townTables` (Node exporter: it imports node:fs / node:path and reads `process.argv` at module load, so the browser shell must
 * not import it: R7 play audit, finding 1). Equality with that reader is a test (`__tests__/play-audit.test.ts`).
 * Addresses: CODE+0x1DF3 food price table DS:0x13D6, CODE+0x2196 shop stock pointer tables DS:0x1538 / 0x1542 / 0x154C (5 towns x 6 item ids per
 * category), CODE+0x2CC6 `right7` temple prices.
 */
const DS = 0x107b0;
export function townTables(img: Uint8Array) {
  const w = (o: number) => img[DS + o] | (img[DS + o + 1] << 8);
  const shopTables = ['A', 'B', 'C'].map((cat, k) => ({ key: cat, towns: [0, 1, 2, 3, 4].map(t => { const p = w([0x1538, 0x1542, 0x154c][k] + 2 * t); return [...img.subarray(DS + p, DS + p + 6)]; }) }));
  const wt = (o: number) => [0, 1, 2, 3, 4].map(i => w(o + 2 * i));
  const temple = { healInjuredOrAiling: wt(0x171d), healDeadClass: wt(0x1727), healEradicated: wt(0x1731), uncurse: wt(0x173b), tpc: [...img.subarray(DS + 0x1745, DS + 0x1745 + 5)], tpd: [...img.subarray(DS + 0x174a, DS + 0x174a + 5)] };
  return { temple, foodPricePerMember: [...img.subarray(DS + 0x13d6, DS + 0x13d6 + 5)], shopStock: shopTables, towns: ['sorpigal', 'portsmit', 'algary', 'dusk', 'erliquin'] };
}
