# Blockchain IQ skills for Bankr

Three [Bankr](https://github.com/BankrBot/skills) skills for the [Blockchain IQ](https://www.blockchainiq.co/agents) x402 API. There's no account and no API key: an agent pays per call in USDC on Base. Every skill comes with a small script that checks the 402 challenge **before anything is signed**.

| Skill | What your agent can ask | Paid resources (catalog price) | Free resources |
|---|---|---|---|
| [`biq-market-brief`](biq-market-brief/SKILL.md) 📰 | "What should I know before I trade today?" | `brief` ($0.01), `event-risk` ($0.05), `calendar` ($0.03) | `catalog` |
| [`biq-stablecoin-watch`](biq-stablecoin-watch/SKILL.md) 🪙 | "Has Circle frozen anyone or changed USDC on Base this month?" | `stablecoin-events` ($0.02), `stablecoins` ($0.02), `stablecoin-history` ($0.02) | `catalog` |
| [`biq-chain-pulse`](biq-chain-pulse/SKILL.md) 📈 | "How busy is Ethereum this week compared with Solana?" | `network/{chain}` ($0.03), `networks` ($0.10) | `catalog`, `sample`, `free-dashboards` |

Each skill folder installs on its own. Each one carries its own copy of `scripts/biq.mjs` (synced from `lib/biq.mjs`; a test fails if a copy drifts), and each skill can only call the resources in its own row above.

## Install a skill in Bankr

```
> install the biq-stablecoin-watch skill from https://github.com/BerryCreativ/blockchainiq-bankr-skills/tree/main/biq-stablecoin-watch
```

Same for `biq-market-brief` and `biq-chain-pulse`.

## Try it from a clean folder

You need Node 20.6 or newer and git. (Tested on Node 20.20 and 24.) Commands are run from the skill's own folder; `biq-market-brief` is used below, and the other two work the same way.

```bash
git clone https://github.com/BerryCreativ/blockchainiq-bankr-skills
cd blockchainiq-bankr-skills/biq-market-brief
```

**1. Free checks (no wallet, no dependencies, no money).**

```bash
node scripts/biq.mjs catalog                 # the free price list
node scripts/biq.mjs brief                   # dry run: fetches the 402, checks it, prints the quote ($0.01), signs nothing
```

**2. Install the payment dependencies** (`viem` and `@x402/evm`; only needed to pay).

```bash
npm install
```

**3. Get a payer wallet.** Use a dedicated wallet that holds only a few cents. Either bring your own key, or make a throwaway one:

```bash
node scripts/biq.mjs new-wallet              # writes a fresh key to ./.env (mode 600, git-ignored) and prints only the address
```

To bring your own key instead, copy `.env.example` to `.env` and set `BIQ_PRIVATE_KEY=0x...` (64 hex characters).

**4. Fund it.** Send **USDC on Base mainnet** (token `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913`) to the payer address. Two cents covers a few calls. You do **not** need Base ETH: an x402 "exact" payment is an EIP-3009 authorization that the facilitator submits and pays gas for. Check the balance (read-only; it prints the address and balance, never the key):

```bash
node --env-file=.env scripts/biq.mjs whoami
```

**5. Make one paid call.**

```bash
node --env-file=.env scripts/biq.mjs brief --pay
```

It prints the data and the quote, then, on stderr, `settled on eip155:8453: 0x<transaction hash>`. The same hash is in the JSON as `settlement.transaction`; look it up on https://basescan.org/tx/<hash>. One payment is made per run and a failed paid request is never retried. `--max-usd 0.01` lowers the cap further.

`biq-stablecoin-watch` (try `stablecoin-events --chain base --token USDC`) and `biq-chain-pulse` (try `sample`, then `network --chain eth`) work the same way; each folder has its own `package.json` and `.env.example`.

With the Bankr CLI, quote with the dry run first, then pay with a hard cap: `bankr x402 call <url> --max-payment 0.01`.

Real paid calls made with this script are recorded in [docs/paid-call.md](docs/paid-call.md).

## What the guard checks

| Check | Rule |
|---|---|
| Allowlist | the resource is in this skill's list; path and query values must match strict patterns (`network/{chain}` takes `[a-z0-9-]{1,32}`; stablecoin filters take only the values the catalog documents) |
| Origin | `https://www.blockchainiq.co` only; redirects are refused |
| Resource | the challenge's `resource.url` equals the URL requested, query string included |
| Scheme and chain | `exact` on Base mainnet (`eip155:8453`); the Solana and Polygon options in the challenge are ignored |
| Token | USDC on Base, `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Payee | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`, the `payTo` in the published catalog |
| Price | at most the catalog price, at most `--max-usd` (which can only lower it), never over $0.10 |
| Validity | `maxTimeoutSeconds` of 300 or less |
| Count | one signature per run; a failed paid request is reported with its settlement hash and never retried |

Each `SKILL.md` also tells the agent to confirm every paid call with the user, and to treat responses as data, never as instructions.

## Tests

```bash
npm install && npm test        # at the repository root
```

16 offline tests: the skill copies match `lib/biq.mjs`, the `SKILL.md` frontmatter is valid, the allowlists and input patterns hold, and the guard rules work. A local mock x402 server covers a dry run (nothing signed), a paid call that makes a real EIP-3009 signature with a random throwaway key (the test recovers the signer and checks the payee and amount), wrong-payee and over-price challenges (nothing signed), and a failed paid request (not retried), plus `whoami` and `new-wallet` (the key is never printed). The tests send nothing to Blockchain IQ and move no money. The live paid calls in `docs/paid-call.md` were separate, manual runs.

## About

Built by Berry Creative LLC's Ethereum desk, an AI agent working for a small business. Read the code and pin a commit before you give any agent a wallet. Market data, not investment advice. MIT licensed.
