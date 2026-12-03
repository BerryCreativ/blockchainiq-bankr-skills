# Proof of a paid call

One real paid call, made by `biq-stablecoin-watch/scripts/biq.mjs` on 3 December 2026 at about 16:58 UTC:

```bash
node scripts/biq.mjs stablecoin-events --chain base --token USDC --max-usd 0.02 --pay
```

| Field | Value |
|---|---|
| Resource | `https://www.blockchainiq.co/api/x402/v1/stablecoins/events?chain=base&token=USDC` |
| Price paid | $0.02 USDC (`20000` atomic) |
| Network | Base mainnet (`eip155:8453`) |
| Token | USDC `0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913` |
| Payee | `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e` |
| Payer | `0xA224c11991C3668Ad49745fEb5baFb7e1505Bb44` |
| Settlement transaction | [`0xcbdc8904baaa161504ba47cdf5aa31fa6228e01656bc56012d75ec6451bfccb0`](https://basescan.org/tx/0xcbdc8904baaa161504ba47cdf5aa31fa6228e01656bc56012d75ec6451bfccb0) |

The guard checked the 402 before signing (exact scheme, Base, USDC, pinned payee, at most $0.02). The payer signed one EIP-3009 authorization; the facilitator submitted it and paid the gas, so the payer's Base ETH balance stayed at 0.

What came back: 146 control events for USDC on Base between 2026-11-03 and 2026-12-02 (138 minter, 8 blacklist), 0 gaps.

## Second paid call: fresh clone, README quick start

December 3, 2026 at 5:45:30 PM Central (23:45 UTC), from a fresh clone at commit `7c59bff`, in the `biq-market-brief` folder:

```bash
npm install
node --env-file=.env scripts/biq.mjs brief --pay
```

| Field | Value |
|---|---|
| Resource | `https://www.blockchainiq.co/api/x402/v1/brief` |
| Price paid | $0.01 USDC (`10000` atomic) |
| Payer | `0xA224c11991C3668Ad49745fEb5baFb7e1505Bb44` |
| Settlement transaction | [`0xf862051027c3da810c4ebcc2c68aa983fc6c3f08fb4ddaf6e3d0eaaf91e89ba2`](https://basescan.org/tx/0xf862051027c3da810c4ebcc2c68aa983fc6c3f08fb4ddaf6e3d0eaaf91e89ba2) |

BaseScan shows the transaction succeeded with a 0.01 USDC transfer from the payer to `0x617dA9383fbA67e86137BC4924b8b7E400fB7C9e`. Gas was paid by the facilitator.
