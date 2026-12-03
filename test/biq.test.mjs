import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { generatePrivateKey, privateKeyToAccount } from 'viem/accounts';
import { recoverTypedDataAddress } from 'viem';
import {
  resolve, pickRequirement, decodeChallenge, call, usd, signerFromPrivateKey,
  RESOURCES, SKILL_ALLOW, PAY_TO, USDC_BASE, BASE_CAIP2, ORIGIN,
} from '../lib/biq.mjs';

const root = new URL('..', import.meta.url).pathname;
const skills = readdirSync(root).filter((d) => existsSync(`${root}${d}/SKILL.md`));

const good = (url, amount = '10000') => ({
  x402Version: 2,
  resource: { url },
  accepts: [
    { scheme: 'exact', network: 'solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp', amount, asset: 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', payTo: 'HJF8', maxTimeoutSeconds: 300 },
    { scheme: 'exact', network: BASE_CAIP2, amount, asset: USDC_BASE, payTo: PAY_TO, maxTimeoutSeconds: 300, extra: { name: 'USD Coin', version: '2' } },
  ],
});

test('three skills, each with its own identical copy of lib/biq.mjs', () => {
  assert.deepEqual(skills.sort(), Object.keys(SKILL_ALLOW).sort());
  const lib = readFileSync(`${root}lib/biq.mjs`, 'utf8');
  for (const s of skills) assert.equal(readFileSync(`${root}${s}/scripts/biq.mjs`, 'utf8'), lib, `${s} copy drifted; run npm run sync`);
});

test('SKILL.md frontmatter has name matching folder and a description', () => {
  for (const s of skills) {
    const md = readFileSync(`${root}${s}/SKILL.md`, 'utf8');
    const fm = md.match(/^---\n([\s\S]*?)\n---\n/);
    assert.ok(fm, `${s}: no frontmatter`);
    assert.match(fm[1], new RegExp(`^name: ${s}$`, 'm'));
    assert.match(fm[1], /^description: >\n {2}\S/m);
    for (const r of SKILL_ALLOW[s]) assert.ok(md.includes(`\`${r}\``), `${s}: ${r} not documented`);
  }
});

test('every allowlisted resource is a known resource with a ceiling of at most $0.10', () => {
  for (const list of Object.values(SKILL_ALLOW)) for (const r of list) {
    assert.ok(RESOURCES[r], r);
    assert.ok(RESOURCES[r].ceiling <= 100_000n);
  }
});

test('resolve pins origin, refuses unknown resources, bad params and bad filters', () => {
  assert.equal(resolve('brief').url, `${ORIGIN}/api/x402/v1/brief`);
  assert.equal(resolve('network', 'eth').url, `${ORIGIN}/api/x402/v1/network/eth`);
  assert.throws(() => resolve('pass-data-pro-annual'), /allowlist/);
  assert.throws(() => resolve('brief', undefined, {}, SKILL_ALLOW['biq-chain-pulse']), /allowlist/);
  for (const bad of ['../brief', 'ETH', 'eth/../../x', 'a'.repeat(33), '', undefined]) assert.throws(() => resolve('network', bad), /refused/);
  assert.equal(resolve('stablecoin-events', undefined, { chain: 'base', token: 'USDC' }).url, `${ORIGIN}/api/x402/v1/stablecoins/events?chain=base&token=USDC`);
  assert.throws(() => resolve('stablecoin-events', undefined, { chain: 'optimism' }), /refused/);
  assert.throws(() => resolve('stablecoin-events', undefined, { since: '2026-1-1' }), /refused/);
  assert.throws(() => resolve('brief', undefined, { chain: 'base' }), /takes no/);
});

test('guard accepts only exact / Base / USDC / pinned payTo / under cap / short validity', () => {
  const url = `${ORIGIN}/api/x402/v1/brief`;
  assert.equal(pickRequirement(good(url), { url, capAtomic: 10_000n }).network, BASE_CAIP2);
  const mutate = (f) => { const c = good(url); f(c.accepts[1]); return c; };
  assert.throws(() => pickRequirement(mutate((a) => { a.payTo = '0x000000000000000000000000000000000000dEaD'; }), { url, capAtomic: 10_000n }), /payTo/);
  assert.throws(() => pickRequirement(mutate((a) => { a.asset = '0x0000000000000000000000000000000000000001'; }), { url, capAtomic: 10_000n }), /asset/);
  assert.throws(() => pickRequirement(mutate((a) => { a.amount = '10001'; }), { url, capAtomic: 10_000n }), /amount/);
  assert.throws(() => pickRequirement(mutate((a) => { a.amount = '1e3'; }), { url, capAtomic: 10_000n }), /amount/);
  assert.throws(() => pickRequirement(mutate((a) => { a.scheme = 'upto'; }), { url, capAtomic: 10_000n }), /scheme/);
  assert.throws(() => pickRequirement(mutate((a) => { a.maxTimeoutSeconds = 86400; }), { url, capAtomic: 10_000n }), /timeout/);
  assert.throws(() => pickRequirement(good(`${url}?x=1`), { url, capAtomic: 10_000n }), /challenge is for/);
  assert.throws(() => pickRequirement(good(url), { url, capAtomic: 200_000n }), /hard limit/);
});

test('decodeChallenge rejects junk', () => {
  assert.throws(() => decodeChallenge(undefined), /missing/);
  assert.throws(() => decodeChallenge('!!!'), /base64 JSON|shape/);
  assert.throws(() => decodeChallenge(Buffer.from(JSON.stringify({ x402Version: 1, accepts: [] })).toString('base64')), /shape/);
});

test('usd formatting', () => {
  assert.equal(usd(10_000n), '$0.01');
  assert.equal(usd(50_000n), '$0.05');
  assert.equal(usd(100_000n), '$0.10');
});

// A local stand-in for the API: returns a 402 challenge, then checks the payment header.
function mockServer({ amount = '10000', payTo = PAY_TO, failPaid = false } = {}) {
  const seen = { paidRequests: 0, payloads: [] };
  const server = createServer((req, res) => {
    const url = `${ORIGIN}${req.url}`;
    const sig = req.headers['payment-signature'];
    if (!sig) {
      const ch = good(url, amount); ch.accepts[1].payTo = payTo;
      res.writeHead(402, { 'payment-required': Buffer.from(JSON.stringify(ch)).toString('base64') });
      return res.end('{}');
    }
    seen.paidRequests += 1;
    seen.payloads.push(JSON.parse(Buffer.from(sig, 'base64').toString('utf8')));
    const receipt = Buffer.from(JSON.stringify({ success: true, transaction: '0xabc', network: BASE_CAIP2 })).toString('base64');
    res.writeHead(failPaid ? 500 : 200, { 'content-type': 'application/json', 'payment-response': receipt });
    res.end(JSON.stringify({ ok: true }));
  });
  return new Promise((r) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    const fetchImpl = (u, opts) => fetch(u.replace(ORIGIN, `http://127.0.0.1:${port}`), opts);
    r({ server, fetchImpl, seen });
  }));
}

test('dry run quotes a paid resource and signs nothing', async () => {
  const { server, fetchImpl, seen } = await mockServer();
  try {
    const r = await call('brief', { fetchImpl });
    assert.equal(r.dryRun, true);
    assert.equal(r.quote.usd, '$0.01');
    assert.equal(seen.paidRequests, 0);
  } finally { server.close(); }
});

test('paid call with a throwaway key: one real EIP-3009 signature to the pinned payee, one retry', async () => {
  const { server, fetchImpl, seen } = await mockServer();
  try {
    const pk = generatePrivateKey();
    const signer = await signerFromPrivateKey(pk);
    const r = await call('brief', { fetchImpl, signer });
    assert.equal(r.paid, true);
    assert.equal(r.settlement.transaction, '0xabc');
    assert.equal(seen.paidRequests, 1);
    const p = seen.payloads[0];
    assert.equal(p.accepted.payTo, PAY_TO);
    const auth = p.payload.authorization;
    assert.equal(auth.to.toLowerCase(), PAY_TO.toLowerCase());
    assert.equal(auth.value, '10000');
    const recovered = await recoverTypedDataAddress({
      domain: { name: 'USD Coin', version: '2', chainId: 8453, verifyingContract: USDC_BASE },
      types: { TransferWithAuthorization: [
        { name: 'from', type: 'address' }, { name: 'to', type: 'address' }, { name: 'value', type: 'uint256' },
        { name: 'validAfter', type: 'uint256' }, { name: 'validBefore', type: 'uint256' }, { name: 'nonce', type: 'bytes32' }] },
      primaryType: 'TransferWithAuthorization',
      message: { ...auth, value: BigInt(auth.value), validAfter: BigInt(auth.validAfter), validBefore: BigInt(auth.validBefore) },
      signature: p.payload.signature,
    });
    assert.equal(recovered, privateKeyToAccount(pk).address);
  } finally { server.close(); }
});

test('wrong payee or over-price challenge: nothing is signed', async () => {
  for (const opts of [{ payTo: '0x000000000000000000000000000000000000dEaD' }, { amount: '20000' }]) {
    const { server, fetchImpl, seen } = await mockServer(opts);
    let signed = 0;
    try {
      await assert.rejects(call('brief', { fetchImpl, signer: { sign: async () => { signed += 1; return {}; } } }), /guard/);
      assert.equal(signed, 0);
      assert.equal(seen.paidRequests, 0);
    } finally { server.close(); }
  }
});

test('a failed paid request is not retried and surfaces the settlement hash', async () => {
  const { server, fetchImpl, seen } = await mockServer({ failPaid: true });
  try {
    const signer = await signerFromPrivateKey(generatePrivateKey());
    await assert.rejects(call('brief', { fetchImpl, signer }), /not retried; settled in 0xabc/);
    assert.equal(seen.paidRequests, 1);
  } finally { server.close(); }
});

test('--max-usd can only lower the cap', async () => {
  const { server, fetchImpl } = await mockServer({ amount: '50000' });
  try {
    await assert.rejects(call('event-risk', { fetchImpl, capAtomic: 10_000n, signer: { sign: async () => ({}) } }), /amount/);
    const r = await call('event-risk', { fetchImpl, capAtomic: 900_000n });
    assert.equal(r.quote.usd, '$0.05');
  } finally { server.close(); }
});

test('bad private key is refused before any import or request', async () => {
  await assert.rejects(signerFromPrivateKey('0x1234'), /32-byte/);
  await assert.rejects(signerFromPrivateKey(undefined), /32-byte/);
});

test('each skill folder ships .env.example identical to lib/env.example, with an empty key', () => {
  const ex = readFileSync(`${root}lib/env.example`, 'utf8');
  assert.match(ex, /^BIQ_PRIVATE_KEY=0x$/m);
  for (const s of skills) assert.equal(readFileSync(`${root}${s}/.env.example`, 'utf8'), ex, `${s}: .env.example drifted; run npm run sync`);
});

test('whoami derives the address, reads the USDC balance, and never prints the key', async () => {
  const { whoami } = await import('../lib/biq.mjs');
  const pk = generatePrivateKey();
  process.env.BIQ_PRIVATE_KEY = pk;
  let body;
  const fetchImpl = async (_u, o) => { body = JSON.parse(o.body); return new Response(JSON.stringify({ jsonrpc: '2.0', id: 1, result: '0x' + (4_970_000).toString(16) })); };
  try {
    const r = await whoami({ fetchImpl });
    assert.equal(r.address, privateKeyToAccount(pk).address);
    assert.equal(r.usdc, '$4.97');
    assert.equal(body.params[0].to, USDC_BASE);
    assert.ok(!JSON.stringify(r).includes(pk.slice(2)));
    await assert.rejects(whoami({ fetchImpl: async () => new Response('{}', { status: 500 }) }), /HTTP 500/);
  } finally { delete process.env.BIQ_PRIVATE_KEY; }
});

test('new-wallet writes a mode-600 .env, prints only the address, and will not overwrite', async () => {
  const { newWallet } = await import('../lib/biq.mjs');
  const { mkdtempSync, readFileSync: rf, statSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(`${tmpdir()}/biq-`);
  const file = `${dir}/.env`;
  try {
    const r = await newWallet(file);
    const txt = rf(file, 'utf8');
    const pk = txt.match(/^BIQ_PRIVATE_KEY=(0x[0-9a-f]{64})$/m)[1];
    assert.equal(r.address, privateKeyToAccount(pk).address);
    assert.ok(!JSON.stringify(r).includes(pk.slice(2)));
    assert.equal(statSync(file).mode & 0o777, 0o600);
    await assert.rejects(newWallet(file), /already exists/);
  } finally { rmSync(dir, { recursive: true }); }
});
