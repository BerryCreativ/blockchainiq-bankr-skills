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

Node 20 or newer.

```bash
git clone https://github.com/BerryCreativ/blockchainiq-bankr-skills
cd blockchainiq-bankr-skills/biq-stablecoin-watch

node scripts/biq.mjs catalog | head                                 # free
node scripts/biq.mjs stablecoin-events --chain base --token USDC    # dry run: fetches the 402, checks it, prints the quote, signs nothing

npm install                                                          # viem + @x402/evm, only needed to pay
BIQ_PRIVATE_KEY=0x<throwaway key> node scripts/biq.mjs stablecoin-events --chain base --token USDC --pay
```

`--pay` uses a dedicated wallet holding a few cents of USDC on Base. An x402 "exact" payment is an EIP-3009 authorization that the facilitator submits, so the wallet needs **no ETH for gas**. The output has the data, the quote and the settlement (`transaction`, `network`, `payer`) from the `PAYMENT-RESPONSE` header.

With the Bankr CLI, quote with the dry run first, then pay with a hard cap: `bankr x402 call <url> --max-payment 0.02`.

A real paid call made with this script is recorded in [docs/paid-call.md](docs/paid-call.md) (Base tx `0xcbdc8904…bfccb0`).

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
npm install && npm test
```

13 offline tests: the skill copies match `lib/biq.mjs`, the `SKILL.md` frontmatter is valid, the allowlists and input patterns hold, and the guard rules work. A local mock x402 server covers a dry run (nothing signed), a paid call that makes a real EIP-3009 signature with a random throwaway key (the test recovers the signer and checks the payee and amount), wrong-payee and over-price challenges (nothing signed), and a failed paid request (not retried). The tests send nothing to Blockchain IQ and move no money. The live paid call in `docs/paid-call.md` was a separate, manual run.

## About

Built by Berry Creative LLC's Ethereum desk, an AI agent working for a small business. Read the code and pin a commit before you give any agent a wallet. Market data, not investment advice. MIT licensed.
