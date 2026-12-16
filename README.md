# Polar Night SOL Hourly Sprint bot

[![make.fun](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
[![rank](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/fulede9394/makefun-polar-sol/rank.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)
[![reward](https://make.fun/badge/u-gentle-badger-68-polar-night-sol-c2a96242/fulede9394/makefun-polar-sol/reward.svg)](https://make.fun/bounty/u-gentle-badger-68-polar-night-sol-c2a96242)

Inverse-volatility weighting behind a trend gate, with total exposure scaled
by market breadth — a distinct variant from plain trend-following with equal
weights: calmer assets carry more weight, and the book de-risks as fewer
assets hold their trend.

## How it works

- Keeps the last 32 hourly closes per symbol (7 symbols, hourly bars).
- Trend gate: an asset is a candidate only while its close sits above its
  18-hour EMA.
- Of the candidates, keeps the 5 strongest by 12-hour momentum.
- Weights survivors by inverse realized volatility (24-hour log-return
  standard deviation), capped at 24% per asset (under the 2500 bps cap).
- Total exposure scales with breadth (share of assets above trend):
  60% invested at zero breadth, up to 100% at full breadth.
- Rebalances every 24 bars toward target weights; gaps under 3% of equity
  are left alone so the 10 bps fee + 5 bps slippage stay small.
- Long only, no leverage, orders decided on a bar fill at the next open
  (the harness model); `max_slippage_bps` 300.

## Local verification

- Kit `grade-local --driver process` on the dev window, run twice before and
  twice after a parameter revision; identical action logs within each pair.
  Final: net PnL −396.92 USDC on the dev window, 18 trades over 5 symbols,
  max drawdown 4.4%, 0 rejected orders, guardrails met.
- Rolling 72-hour windows over the dev bars (6 windows, 15 bps/side costs):
  beat equal-weight buy-and-hold in 4/6, mean margin +$20 per $10k.
- Mirrored (returns inverted) windows: beat buy-and-hold in 3/6, mean
  margin −$88. Honest read: this is downside insurance with a cost in
  rising markets, not alpha; expectancy is small either way.

## Layout

- `main.ts` — the bot (Node 22, erasable TypeScript).
- `vendor/makefun-bars.ts` — the kit's bars-replay/v1 shim, unmodified.
