import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { appendNadoProducts, describe as describeDiff, diffNado, diffTydro, isEmpty, needsReview } from '../src/registry-sync.js';
import { NADO_PRODUCTS } from '../src/nado-registry.js';
import { TYDRO_RESERVES } from '../src/tydro-registry.js';

const map = (rows: Array<[number, string, 'spot' | 'perp']>) => new Map(rows.map(([id, symbol, type]) => [id, { symbol, type }]));

describe('Nado market list', () => {
  it('a new listing is an addition; the NLP share (not in Nado’s list) is kept, not "removed"', () => {
    const upstream = new Map([...NADO_PRODUCTS].filter(([id]) => id !== 11));
    upstream.set(192, { symbol: 'NEWA-PERP', type: 'perp' });
    const d = diffNado(NADO_PRODUCTS, upstream, new Set([11]));
    expect(d.added).toEqual([{ id: 192, symbol: 'NEWA-PERP', type: 'perp' }]);
    expect(needsReview(d)).toBe(false);
  });

  it('a rename or a removal needs a person', () => {
    const d = diffNado(map([[2, 'BTC-PERP', 'perp'], [4, 'ETH-PERP', 'perp']]), map([[2, 'XBT-PERP', 'perp']]));
    expect(d.changed).toHaveLength(1);
    expect(d.removed).toEqual([{ id: 4, symbol: 'ETH-PERP', type: 'perp' }]);
    expect(needsReview(d)).toBe(true);
    expect(describeDiff('Nado', d)).toEqual(['Nado: CHANGED BTC-PERP (#2) → XBT-PERP (#2)', 'Nado: no longer listed upstream: ETH-PERP (#4)']);
  });

  it('new products are appended to the real registry file, dated, and it still reads back', () => {
    const file = readFileSync(new URL('../src/nado-registry.ts', import.meta.url), 'utf8');
    const out = appendNadoProducts(file, [{ id: 192, symbol: 'NEWA-PERP', type: 'perp' }, { id: 194, symbol: 'NEWB-PERP', type: 'perp' }], '2026-12-25');
    expect(out).toContain("  [192, 'NEWA-PERP', 'perp'], // added 2026-12-25 by scripts/sync-registries.ts\n  [194, 'NEWB-PERP', 'perp'],");
    expect(out).toContain("export const NADO_PRODUCTS_FETCHED = '2026-12-25';");
    expect(out.indexOf('[192,')).toBeLessThan(out.indexOf('export const NLP_PRODUCT_ID'));
    expect(out.split('\n').length).toBe(file.split('\n').length + 2);
  });

  it('refuses a symbol that is not a plain ticker (the registry is source code)', () => {
    expect(() => appendNadoProducts('const RAW: readonly P[] = [\n];', [{ id: 1, symbol: "x', 'perp']; evil()", type: 'perp' }], '2026-12-25')).toThrow(/refusing/);
  });
});

describe('Tydro asset list', () => {
  it('the same list is no change; a new asset is an addition; a moved address needs a person', () => {
    expect(isEmpty(diffTydro(TYDRO_RESERVES, TYDRO_RESERVES))).toBe(true);
    const extra = { symbol: 'NEW', decimals: 18, underlying: '0x0000000000000000000000000000000000000001', aToken: '0x0000000000000000000000000000000000000002', vToken: '0x0000000000000000000000000000000000000003' } as const;
    const add = diffTydro(TYDRO_RESERVES, [...TYDRO_RESERVES, extra]);
    expect(add.added.map((r) => r.symbol)).toEqual(['NEW']);
    expect(needsReview(add)).toBe(false);
    const moved = diffTydro(TYDRO_RESERVES, TYDRO_RESERVES.map((r, i) => (i === 0 ? { ...r, aToken: extra.aToken } : r)));
    expect(moved.changed).toHaveLength(1);
    expect(needsReview(moved)).toBe(true);
  });
});
