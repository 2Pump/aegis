/**
 * Keep the lists of markets current — run weekly by .github/workflows/registry-sync.yml (packages/ink-io/src/registry-sync.ts).
 *
 *   pnpm sync:registries            # fetch, compare, write only additions; summary → registry-sync.md
 *
 * Tydro: Aave's address book (the canonical list; scripts/sync-tydro-registry.mjs regenerates the file from it).
 * Nado:  the gateway's `symbols` query (a plain GET; when Nado refuses, nothing is written and the run says so).
 * New markets are written. A changed or removed market is never written: it is listed for a person to review.
 * Outputs for the workflow (GITHUB_OUTPUT): changed=true|false (files were written), review=true|false.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  NADO_DIRECT, NADO_PRODUCTS, NLP_PRODUCT_ID, TYDRO_RESERVES, appendNadoProducts, describeRegistryDiff, diffNado, diffTydro, parseSymbols,
  registryDiffEmpty, registryNeedsReview, type TydroReserve,
} from '@aegis/ink-io';

const root = join(fileURLToPath(new URL('.', import.meta.url)), '..');
const BOOK = 'https://raw.githubusercontent.com/aave-dao/aave-address-book/main/src/ts/AaveV3InkWhitelabel.ts';
const today = new Date().toISOString().slice(0, 10);
const lines: string[] = [];
const problems: string[] = [];
let changed = false;
let review = false;

async function tydro() {
  const res = await fetch(BOOK, { signal: AbortSignal.timeout(20_000) });
  if (!res.ok) throw new Error(`Aave address book: HTTP ${res.status}`);
  const ts = await res.text();
  if (Number(ts.match(/export const CHAIN_ID = (\d+)/)?.[1]) !== 57073) throw new Error('Aave address book: not Ink (57073)');
  const block = ts.slice(ts.indexOf('export const ASSETS'), ts.indexOf('export const E_MODES'));
  const book: TydroReserve[] = [];
  for (const m of block.matchAll(/^  (\w+): \{([\s\S]*?)^  \},/gm)) {
    const get = (k: string) => m[2]!.match(new RegExp(`${k}: '(0x[0-9a-fA-F]{40})'`))?.[1] as `0x${string}`;
    book.push({ symbol: m[1]!, decimals: Number(m[2]!.match(/decimals: (\d+)/)?.[1]), underlying: get('UNDERLYING'), aToken: get('A_TOKEN'), vToken: get('V_TOKEN') });
  }
  if (!book.length || book.some((r) => !r.underlying || !r.aToken || !r.vToken)) throw new Error('Aave address book: could not read the asset list');
  const d = diffTydro(TYDRO_RESERVES, book);
  lines.push(...describeRegistryDiff('Tydro', d));
  if (registryNeedsReview(d)) review = true;
  else if (d.added.length) {
    // additions only: regenerate the file from the same source, exactly as the existing script does
    execFileSync('node', [join(root, 'scripts/sync-tydro-registry.mjs')], { stdio: 'inherit' });
    changed = true;
  }
  console.log(`Tydro: ${book.length} assets upstream, ${TYDRO_RESERVES.length} in the site's list${registryDiffEmpty(d) ? ' — no change' : ''}`);
}

async function nado() {
  const res = await fetch(`${NADO_DIRECT.gateway}/query?type=symbols`, { signal: AbortSignal.timeout(20_000) });
  const type = res.headers.get('content-type') ?? '';
  if (!res.ok || !type.includes('json')) throw new Error(`Nado symbols: HTTP ${res.status}${type.includes('html') ? ' (Cloudflare page)' : ''} — refused, nothing written`);
  const p = parseSymbols(await res.json());
  if (!p.ok) throw new Error(`Nado symbols: ${p.error.message}`);
  // the NLP vault share isn't in Nado's symbols list (see nado-registry.ts): keep its name
  const d = diffNado(NADO_PRODUCTS, p.value, new Set([NLP_PRODUCT_ID]));
  lines.push(...describeRegistryDiff('Nado', d));
  if (d.changed.length) review = true;
  if (d.removed.length) review = true;
  if (d.added.length && !d.changed.length) {
    const f = join(root, 'packages/ink-io/src/nado-registry.ts');
    writeFileSync(f, appendNadoProducts(readFileSync(f, 'utf8'), d.added, today));
    changed = true;
  }
  console.log(`Nado: ${p.value.size} products upstream, ${NADO_PRODUCTS.size} in the site's list${registryDiffEmpty(d) ? ' — no change' : ''}`);
}

async function main() {
  for (const [name, step] of [['Tydro', tydro], ['Nado', nado]] as const) {
    try {
      await step();
    } catch (e) {
      problems.push(`${name}: ${String(e instanceof Error ? e.message : e).slice(0, 300)}`);
    }
  }
  report();
}

function report() {
  const summary = [
    `# Market lists — ${today}`,
    '',
    ...(lines.length ? lines.map((l) => `- ${l}`) : ['- no new, changed or removed markets']),
    ...(problems.length ? ['', '**Could not check:**', ...problems.map((p) => `- ${p}`)] : []),
    ...(review ? ['', 'A market was renamed, changed or removed upstream. Nothing was written for that venue; a person should look.'] : []),
  ].join('\n');
  writeFileSync(join(root, 'registry-sync.md'), summary + '\n');
  console.log(summary);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `changed=${changed}\nreview=${review}\nproblems=${problems.length > 0}\n`);
  // an unreachable source doesn't stop the other venue's update; the workflow's last step marks the run red
}

main().catch((e) => {
  console.error(`sync-registries: ${String(e).slice(0, 300)}`);
  process.exitCode = 1;
});
