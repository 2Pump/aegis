/**
 * REGISTRY SYNC (pure; no IO) — keeps Phrourax's lists of Tydro assets and Nado market names current
 * (scripts/sync-registries.ts, run weekly by .github/workflows/registry-sync.yml).
 *
 *   added    a market that is new upstream          → written automatically (the normal case: a new listing)
 *   changed  same id / same symbol, different data  → never written: needs a person (it can change how wallets classify)
 *   removed  gone upstream                         → never written: a delisted market's name stays, so history still reads
 *
 * Sources: Tydro from Aave's address book (the canonical list the existing sync script uses); Nado from its gateway's
 * `symbols` query (Nado's own market list). Addresses and ids are never invented: they come only from those sources.
 */
import type { TydroReserve } from './tydro-registry.js';

export interface RegistryDiff<T> {
  added: T[];
  changed: Array<{ before: T; after: T }>;
  removed: T[];
}

export type NadoProduct = { id: number; symbol: string; type: 'spot' | 'perp' };

/** Nado: ids the registry lacks are additions; same id with another symbol or type is a change. */
export function diffNado(registry: ReadonlyMap<number, { symbol: string; type: 'spot' | 'perp' }>, upstream: ReadonlyMap<number, { symbol: string; type: 'spot' | 'perp' }>, keep: ReadonlySet<number> = new Set()): RegistryDiff<NadoProduct> {
  const out: RegistryDiff<NadoProduct> = { added: [], changed: [], removed: [] };
  for (const [id, u] of upstream) {
    const r = registry.get(id);
    if (!r) out.added.push({ id, ...u });
    else if (r.symbol !== u.symbol || r.type !== u.type) out.changed.push({ before: { id, ...r }, after: { id, ...u } });
  }
  for (const [id, r] of registry) if (!upstream.has(id) && !keep.has(id)) out.removed.push({ id, ...r });
  out.added.sort((a, b) => a.id - b.id);
  return out;
}

/** Tydro: matched by symbol; any address or decimals difference is a change. */
export function diffTydro(registry: readonly TydroReserve[], upstream: readonly TydroReserve[]): RegistryDiff<TydroReserve> {
  const out: RegistryDiff<TydroReserve> = { added: [], changed: [], removed: [] };
  const norm = (r: TydroReserve) => `${r.decimals}|${r.underlying.toLowerCase()}|${r.aToken.toLowerCase()}|${r.vToken.toLowerCase()}`;
  const mine = new Map(registry.map((r) => [r.symbol, r]));
  const theirs = new Map(upstream.map((r) => [r.symbol, r]));
  for (const [s, u] of theirs) {
    const r = mine.get(s);
    if (!r) out.added.push(u);
    else if (norm(r) !== norm(u)) out.changed.push({ before: r, after: u });
  }
  for (const [s, r] of mine) if (!theirs.has(s)) out.removed.push(r);
  return out;
}

export const isEmpty = (d: RegistryDiff<unknown>) => !d.added.length && !d.changed.length && !d.removed.length;
export const needsReview = (d: RegistryDiff<unknown>) => d.changed.length > 0 || d.removed.length > 0;

const SAFE_SYMBOL = /^[A-Za-z0-9._-]{1,40}$/;

/**
 * Append new Nado products to nado-registry.ts's RAW list and date the snapshot. Refuses a symbol that isn't a plain
 * ticker (the file is source code), and a file whose RAW list it can't find.
 */
export function appendNadoProducts(file: string, added: readonly NadoProduct[], today: string): string {
  for (const p of added) {
    if (!Number.isInteger(p.id) || p.id < 0) throw new Error(`bad product id ${p.id}`);
    if (!SAFE_SYMBOL.test(p.symbol)) throw new Error(`refusing product symbol ${JSON.stringify(p.symbol)}`);
  }
  const start = file.indexOf('const RAW: readonly P[] = [');
  const end = start < 0 ? -1 : file.indexOf('\n];', start);
  if (start < 0 || end < 0) throw new Error('RAW product list not found in nado-registry.ts');
  const lines = added.map((p) => `  [${p.id}, '${p.symbol}', '${p.type}'], // added ${today} by scripts/sync-registries.ts`).join('\n');
  let out = `${file.slice(0, end)}\n${lines}${file.slice(end)}`;
  out = out.replace(/export const NADO_PRODUCTS_FETCHED = '[0-9-]+';/, `export const NADO_PRODUCTS_FETCHED = '${today}';`);
  return out;
}

/** One line per difference, for the commit message, the job log and any issue. */
export function describe(name: string, d: RegistryDiff<{ symbol: string; id?: number }>): string[] {
  const label = (x: { symbol: string; id?: number }) => (x.id !== undefined ? `${x.symbol} (#${x.id})` : x.symbol);
  return [
    ...d.added.map((x) => `${name}: new ${label(x)}`),
    ...d.changed.map((c) => `${name}: CHANGED ${label(c.before)} → ${label(c.after)}`),
    ...d.removed.map((x) => `${name}: no longer listed upstream: ${label(x)}`),
  ];
}
