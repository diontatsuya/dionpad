# DionPad

A mini token launchpad for **GIWA Sepolia testnet** (chain 91342), built with the
official [`@ammora-protocol/sdk`](https://www.npmjs.com/package/@ammora-protocol/sdk)
(0.4.4) + viem. One static page, no backend.

Live: https://diontatsuya.github.io/dionpad/

## What it does

- **Discover** the latest token launches from the official Ammora LaunchFactory
  (read on-chain via RPC).
- **Connect wallet** (injected provider — e.g. the OKX Wallet in-app browser);
  the app switches/adds GIWA Sepolia automatically.
- **Register your own launch Config** (official template economics: 1B supply,
  9 decimals, 1% trading fee, graduation at 0.05 WETH, zero creation fee).
- **Create a token** on your config, then **buy/sell on the bonding curve** —
  every trade shows the quote, fee, minimum received, approvals and the full
  transaction plan *before* asking for a signature.
- **Graduation view**: bonding-curve progress and migration once the target is hit.
- Wrap ETH → WETH helper for trading.

## How to use

1. Open the live page from a wallet browser (OKX Wallet) so an injected
   provider is available.
2. Get GIWA Sepolia testnet ETH from a faucet (e.g. via ammora.org missions).
3. Connect, register a Config (one tx), create a token (one tx), wrap a little
   ETH and trade on the curve.

## Development

```sh
npm install
node build.mjs   # bundles src/ into a single dist/index.html
```

`index.html` at the repo root is the built single-file site served by GitHub Pages.

## Disclaimer

Testnet only. Tokens here have no monetary value. Nothing in this repo is
financial advice; review every transaction in your wallet before signing.
