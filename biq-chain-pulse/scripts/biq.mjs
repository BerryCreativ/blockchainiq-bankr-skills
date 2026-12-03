#!/usr/bin/env node
// biq.mjs: guarded Blockchain IQ x402 client for Bankr skills.
// One file, no runtime dependencies for free calls and dry runs.
// Paying (--pay) lazily imports `viem` and `@x402/evm`.
// The same file is copied into every skill's scripts/ folder (tools/sync.mjs);
// a test fails if the copies drift.

import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ORIGIN = 'https://www.blockchainiq.co';
export const BASE_CAIP2 = 'eip155:8453';
export const USDC_BASE = '0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913';
export const PAY_TO = '0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e';
export const ABSOLUTE_MAX_ATOMIC = 100_000n; // $0.10: nothing this script calls should ever cost more

// Every resource these skills may touch, with its catalog price as a hard ceiling
// (USDC atomic units, 6 decimals). Anything not listed here is refused.
export const RESOURCES = {
  catalog: { path: '/api/x402/v1', ceiling: 0n },
  sample: { path: '/api/x402/v1/sample', ceiling: 0n },
  'free-dashboards': { path: '/api/x402/v1/free/dashboards', ceiling: 0n },
  brief: { path: '/api/x402/v1/brief', ceiling: 10_000n },
  'event-risk': { path: '/api/x402/v1/event-risk', ceiling: 50_000n },
  calendar: { path: '/api/x402/v1/calendar', ceiling: 30_000n },
  stablecoins: { path: '/api/x402/v1/stablecoins', ceiling: 20_000n },
  'stablecoin-events': {
    path: '/api/x402/v1/stablecoins/events',
    ceiling: 20_000n,
    query: {
      chain: /^(ethereum|base|arbitrum)$/,
      token: /^(USDC|EURC)$/,
      type: /^(blacklist|pause|minter|role|upgrade)$/,
      since: /^\d{4}-\d{2}-\d{2}$/,
    },
  },
  'stablecoin-history': { path: '/api/x402/v1/stablecoins/history', ceiling: 20_000n },
  network: { path: '/api/x402/v1/network/{chain}', ceiling: 30_000n, param: 'chain' },
  networks: { path: '/api/x402/v1/networks', ceiling: 100_000n },
};

// Which resources each skill may call. The script works out its skill from its own folder.
export const SKILL_ALLOW = {
  'biq-market-brief': ['catalog', 'brief', 'event-risk', 'calendar'],
  'biq-stablecoin-watch': ['catalog', 'stablecoins', 'stablecoin-events', 'stablecoin-history'],
  'biq-chain-pulse': ['catalog', 'sample', 'free-dashboards', 'network', 'networks'],
};

const eq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.toLowerCase() === b.toLowerCase();

export function usd(atomic) {
  const n = BigInt(atomic);
  return `$${n / 1_000_000n}.${(n % 1_000_000n).toString().padStart(6, '0').replace(/0{1,4}$/, '')}`;
}

/** Resolve a resource name (plus optional path parameter and query filters) to a pinned URL. */
export function resolve(name, param, query = {}, allow = Object.keys(RESOURCES)) {
  const r = allow.includes(name) ? RESOURCES[name] : undefined;
  if (!r) throw new Error(`refused: "${name}" is not in this skill's allowlist (${allow.join(', ')})`);
  let path = r.path;
  if (r.param) {
    if (typeof param !== 'string' || !/^[a-z0-9-]{1,32}$/.test(param)) {
      throw new Error(`refused: ${name} needs --${r.param} matching [a-z0-9-]{1,32}`);
    }
    path = path.replace(`{${r.param}}`, param);
  }
  const url = new URL(path, ORIGIN);
  for (const [k, v] of Object.entries(query)) {
    if (v === undefined) continue;
    const rule = r.query?.[k];
    if (!rule) throw new Error(`refused: ${name} takes no --${k} filter`);
    if (typeof v !== 'string' || !rule.test(v)) throw new Error(`refused: --${k} ${v} does not match ${rule}`);
    url.searchParams.set(k, v);
  }
  if (url.origin !== ORIGIN) throw new Error('refused: origin changed');
  return { url: url.toString(), ceiling: r.ceiling };
}

/** Decode the base64 JSON PAYMENT-REQUIRED header. */
export function decodeChallenge(header) {
  if (typeof header !== 'string' || header.length === 0 || header.length > 64_000) {
    throw new Error('guard: missing or oversized PAYMENT-REQUIRED header');
  }
  let c;
  try { c = JSON.parse(Buffer.from(header, 'base64').toString('utf8')); } catch { throw new Error('guard: PAYMENT-REQUIRED is not base64 JSON'); }
  if (c?.x402Version !== 2 || !Array.isArray(c.accepts)) throw new Error('guard: unsupported x402 challenge shape');
  return c;
}

/**
 * Pick the one payment option we accept, or throw. Runs before anything is signed.
 * Exact resource URL, scheme "exact", Base mainnet, Base USDC, pinned payTo,
 * amount <= min(cap, catalog ceiling, $0.10), validity <= 300 s.
 */
export function pickRequirement(challenge, { url, capAtomic }) {
  const cap = BigInt(capAtomic);
  if (cap <= 0n) throw new Error('guard: cap must be positive');
  if (cap > ABSOLUTE_MAX_ATOMIC) throw new Error(`guard: cap ${usd(cap)} is over the ${usd(ABSOLUTE_MAX_ATOMIC)} hard limit`);
  if (challenge?.resource?.url !== url) throw new Error(`guard: challenge is for ${challenge?.resource?.url}, not ${url}`);
  const why = [];
  for (const a of challenge.accepts) {
    if (a.scheme !== 'exact') { why.push('scheme'); continue; }
    if (a.network !== BASE_CAIP2) { why.push(`network ${a.network}`); continue; }
    if (!eq(a.asset, USDC_BASE)) { why.push('asset'); continue; }
    if (!eq(a.payTo, PAY_TO)) { why.push('payTo'); continue; }
    if (!/^\d+$/.test(String(a.amount)) || BigInt(a.amount) > cap) { why.push(`amount ${a.amount}`); continue; }
    if (!(a.maxTimeoutSeconds > 0 && a.maxTimeoutSeconds <= 300)) { why.push('timeout'); continue; }
    return a;
  }
  throw new Error(`guard: no acceptable payment option (${[...new Set(why)].join(', ') || 'none offered'})`);
}

/** Turn a viem account into an x402 "exact" signer (EIP-3009 authorization; needs no ETH for gas). */
export async function signerFromPrivateKey(pk) {
  if (!/^0x[0-9a-fA-F]{64}$/.test(pk || '')) throw new Error('BIQ_PRIVATE_KEY must be a 0x-prefixed 32-byte hex key');
  const { privateKeyToAccount } = await import('viem/accounts');
  const { ExactEvmScheme, toClientEvmSigner } = await import('@x402/evm');
  const account = privateKeyToAccount(pk);
  const scheme = new ExactEvmScheme(toClientEvmSigner(account));
  return { address: account.address, sign: async (req) => (await scheme.createPaymentPayload(2, req)).payload };
}

/**
 * Call one resource.
 *  - free resource: plain GET.
 *  - paid resource, no signer: fetch the 402, run the guard, return the quote. Nothing is signed.
 *  - paid resource with signer: guard, sign ONCE, retry ONCE. Never a second payment.
 */
export async function call(name, { param, query, allow, capAtomic, signer, fetchImpl = globalThis.fetch } = {}) {
  const { url, ceiling } = resolve(name, param, query, allow);
  const cap = capAtomic === undefined ? ceiling : (BigInt(capAtomic) < ceiling ? BigInt(capAtomic) : ceiling);
  const get = (headers = {}) => fetchImpl(url, { method: 'GET', redirect: 'error', headers });

  const first = await get();
  if (first.status !== 402) {
    if (!first.ok) throw new Error(`HTTP ${first.status} from ${url}`);
    return { resource: name, url, paid: false, data: await first.json() };
  }
  if (ceiling === 0n) throw new Error(`refused: ${name} is listed as free but asked for payment`);
  const challenge = decodeChallenge(first.headers.get('payment-required'));
  const req = pickRequirement(challenge, { url, capAtomic: cap });
  const quote = { amount: req.amount, usd: usd(req.amount), network: req.network, asset: req.asset, payTo: req.payTo };
  if (!signer) return { resource: name, url, paid: false, dryRun: true, quote };

  const payload = await signer.sign(req); // the only signature this function ever makes
  const header = Buffer.from(JSON.stringify({ x402Version: 2, resource: challenge.resource, accepted: req, payload })).toString('base64');
  const second = await get({ 'PAYMENT-SIGNATURE': header });
  const receipt = second.headers.get('payment-response');
  let settlement = null;
  if (receipt) { try { settlement = JSON.parse(Buffer.from(receipt, 'base64').toString('utf8')); } catch { /* keep null */ } }
  if (!second.ok) {
    const e = new Error(`paid request failed: HTTP ${second.status} (not retried${settlement?.transaction ? `; settled in ${settlement.transaction}` : ''})`);
    e.settlement = settlement;
    throw e;
  }
  return { resource: name, url, paid: true, quote, settlement, data: await second.json() };
}

/**
 * Read-only: show the payer address for BIQ_PRIVATE_KEY and its USDC balance on Base.
 * Sends no transaction and signs nothing. The key is never printed.
 */
export async function whoami({ fetchImpl = globalThis.fetch, rpc = 'https://mainnet.base.org' } = {}) {
  const signer = await signerFromPrivateKey(process.env.BIQ_PRIVATE_KEY);
  const data = '0x70a08231' + signer.address.slice(2).toLowerCase().padStart(64, '0');
  const res = await fetchImpl(rpc, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: USDC_BASE, data }, 'latest'] }),
  });
  if (!res.ok) throw new Error(`Base RPC HTTP ${res.status}`);
  const j = await res.json();
  if (j.error || typeof j.result !== 'string') throw new Error(`Base RPC error: ${JSON.stringify(j.error ?? j)}`);
  const atomic = BigInt(j.result);
  return { address: signer.address, network: 'Base mainnet (eip155:8453)', usdc: usd(atomic), usdcAtomic: atomic.toString(), note: 'Base ETH is not needed: x402 payments are gasless for the payer.' };
}

/**
 * Make a fresh throwaway wallet and save its key to ./.env (mode 600). Prints only the address.
 * Refuses to overwrite an existing file.
 */
export async function newWallet(file = '.env') {
  const { writeFileSync, existsSync } = await import('node:fs');
  if (existsSync(file)) throw new Error(`refused: ${file} already exists; not overwriting it`);
  const { generatePrivateKey, privateKeyToAccount } = await import('viem/accounts');
  const pk = generatePrivateKey();
  writeFileSync(file, `BIQ_PRIVATE_KEY=${pk}\n`, { mode: 0o600, flag: 'wx' });
  return { file, address: privateKeyToAccount(pk).address, note: 'Send a few cents of USDC on Base to this address (no ETH needed). The key stays in the file; it is not printed.' };
}

function parseArgs(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--pay') out.pay = true;
    else if (a === '--json') out.json = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[++i];
    else out._.push(a);
  }
  return out;
}

const HELP = `usage: node biq.mjs new-wallet      (writes a fresh throwaway key to ./.env, prints the address only)
       node biq.mjs whoami          (read-only: payer address and USDC balance for BIQ_PRIVATE_KEY)
       node biq.mjs <resource> [--chain <slug>] [--token USDC] [--type blacklist] [--since YYYY-MM-DD] [--max-usd 0.05] [--pay]

Without --pay, a paid resource is only quoted: the 402 is fetched and checked, nothing is signed.
With --pay, BIQ_PRIVATE_KEY (a dedicated wallet holding a few cents of USDC on Base) signs one
EIP-3009 authorization. No ETH is needed for gas. One payment per run, never retried.
Resources: ${Object.entries(RESOURCES).map(([k, v]) => `${k} (${v.ceiling === 0n ? 'free' : usd(v.ceiling)})`).join(', ')}`;

export async function main(argv = process.argv.slice(2)) {
  const args = parseArgs(argv);
  const name = args._[0];
  if (!name || name === 'help') { console.log(HELP); return 0; }
  if (name === 'new-wallet') { console.log(JSON.stringify(await newWallet(), null, 2)); return 0; }
  if (name === 'whoami') { console.log(JSON.stringify(await whoami(), null, 2)); return 0; }
  let capAtomic;
  if (args['max-usd'] !== undefined) {
    if (!/^\d+(\.\d{1,6})?$/.test(args['max-usd'])) throw new Error('--max-usd must be a number like 0.05');
    const [w, f = ''] = args['max-usd'].split('.');
    capAtomic = BigInt(w) * 1_000_000n + BigInt(f.padEnd(6, '0'));
  }
  let signer;
  if (args.pay) {
    signer = await signerFromPrivateKey(process.env.BIQ_PRIVATE_KEY);
    console.error(`paying from ${signer.address} (one payment at most)`);
  }
  const skill = basename(dirname(dirname(fileURLToPath(import.meta.url))));
  const allow = SKILL_ALLOW[skill] || Object.keys(RESOURCES);
  const res = RESOURCES[name];
  const param = res?.param ? args[res.param] : undefined;
  const query = {};
  for (const k of ['chain', 'token', 'type', 'since']) if (args[k] !== undefined && !(res?.param === k)) query[k] = args[k];
  const r = await call(name, { param, query, allow, capAtomic, signer });
  console.log(JSON.stringify(r, null, 2));
  if (r.settlement?.transaction) console.error(`settled on ${r.settlement.network}: ${r.settlement.transaction}`);
  return 0;
}

const isCli = process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];
if (isCli) main().catch((e) => { console.error(e.message); process.exit(1); });
