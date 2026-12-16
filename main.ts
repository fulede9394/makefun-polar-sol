// Polar Night: inverse-volatility weighting behind a trend gate, with total
// exposure scaled by market breadth. Distinct from plain trend/equal-weight:
// calmer assets carry more weight, and the book de-risks as fewer assets hold
// their trend. Rebalances every 6 bars toward target weights; drift under
// 3% of equity is left alone so fees (10 bps + 5 bps slippage) stay small.
import { runBars, type BuyInput, type SellInput } from './vendor/makefun-bars.ts';

const LOOKBACK = 24;          // hours of closes kept for trend + volatility
const TREND_SPAN = 18;        // EMA span for the trend gate
const MOMENTUM_HOURS = 12;    // ranking window for picking the strongest names
const KEEP_NAMES = 5;         // at most this many assets held at once
const EXPOSURE_FLOOR = 0.6;   // invested share even when breadth is zero
const REBALANCE_EVERY = 24;   // bars between target checks
const MAX_WEIGHT = 0.24;      // under the 2500 bps cap
const DRIFT = 0.03;           // ignore target gaps below 3% of equity
const SLIPPAGE_BPS = 300;

const closes = new Map<string, number[]>();
let barsSeen = 0;

function ema(values: number[], span: number): number {
  const k = 2 / (span + 1);
  let acc = values[0];
  for (let i = 1; i < values.length; i++) acc = values[i] * k + acc * (1 - k);
  return acc;
}

function hourlyVol(values: number[]): number {
  const rets: number[] = [];
  for (let i = 1; i < values.length; i++) rets.push(Math.log(values[i] / values[i - 1]));
  const mean = rets.reduce((a, b) => a + b, 0) / rets.length;
  const variance = rets.reduce((a, r) => a + (r - mean) ** 2, 0) / rets.length;
  return Math.sqrt(variance);
}

await runBars({
  onBatch(state, batch) {
    for (const bar of batch.bars) {
      const series = closes.get(bar.symbol) ?? [];
      series.push(Number(BigInt(bar.c)));
      if (series.length > LOOKBACK + 8) series.shift();
      closes.set(bar.symbol, series);
    }
    barsSeen++;
    if (state.warmingUp) return [];
    const symbols = state.hello.symbols.map((s) => s.symbol);
    const ready = symbols.filter((s) => (closes.get(s)?.length ?? 0) >= LOOKBACK);
    if (ready.length === 0) return [];
    const firstTrade = state.account.positions.length === 0;
    if (!firstTrade && barsSeen % REBALANCE_EVERY !== 0) return [];

    // Trend gate, keep the strongest few by recent momentum, inverse-vol
    // weights among the survivors; breadth scales total exposure.
    const candidates: { symbol: string; momentum: number }[] = [];
    for (const symbol of ready) {
      const series = closes.get(symbol)!;
      const last = series[series.length - 1];
      if (last > ema(series, TREND_SPAN)) {
        candidates.push({ symbol, momentum: last / series[series.length - 1 - MOMENTUM_HOURS] - 1 });
      }
    }
    candidates.sort((a, b) => b.momentum - a.momentum);
    const raw = new Map<string, number>();
    for (const { symbol } of candidates.slice(0, KEEP_NAMES)) {
      raw.set(symbol, 1 / Math.max(hourlyVol(closes.get(symbol)!), 1e-4));
    }
    const breadth = candidates.length / ready.length;
    const exposure = EXPOSURE_FLOOR + (1 - EXPOSURE_FLOOR) * breadth;
    const rawTotal = [...raw.values()].reduce((a, b) => a + b, 0);
    const equity = Number(state.equity);
    const minNotional = Number(BigInt(state.hello.fees.min_notional_quote_units));

    const orders: (BuyInput | SellInput)[] = [];
    let cashLeft = Number(state.cash);
    for (const symbol of symbols) {
      const held = state.positions.get(symbol);
      const heldValue = held ? Number(state.value(symbol, held.qty)) : 0;
      let target = 0;
      if (rawTotal > 0 && raw.has(symbol)) {
        target = Math.min(MAX_WEIGHT, (exposure * raw.get(symbol)!) / rawTotal) * equity;
      }
      const gap = target - heldValue;
      if (Math.abs(gap) < DRIFT * equity && !firstTrade) continue;
      if (gap > 0) {
        const spend = Math.min(gap, cashLeft, Number(state.weightRoom(symbol)));
        if (spend >= minNotional) {
          orders.push({ side: 'buy', symbol, notional_quote_units: BigInt(Math.floor(spend)), max_slippage_bps: SLIPPAGE_BPS });
          cashLeft -= spend;
        }
      } else if (held && held.qty > 0n) {
        const close = state.close(symbol);
        if (close === null) continue;
        const sellValue = Math.min(-gap, heldValue);
        if (sellValue < minNotional && target > 0) continue;
        const qty = target <= 0 ? held.qty : (held.qty * BigInt(Math.floor(sellValue))) / BigInt(Math.max(1, Math.floor(heldValue)));
        if (qty > 0n) orders.push({ side: 'sell', symbol, qty, max_slippage_bps: SLIPPAGE_BPS });
      }
    }
    return orders.slice(0, state.hello.caps.max_orders_per_bar);
  },
});
