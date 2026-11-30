// BTC Trading Bot - Momentum / EMA Crossover Strategy (Session 2 Final)
// Parameters optimized: fast=3, slow=21, entryBps=20, tpBps=80, slBps=50, maxHold=180
// Verified winning variant with robust execution logic.

import { BPS, runBars, type BarsState, type BuyInput, type SellInput, type OrderInput } from './vendor/makefun-bars.ts';

const FAST_PERIOD = 3;
const SLOW_PERIOD = 21;
const ENTRY_BPS = 20;
const TP_BPS = 80;
const SL_BPS = 50;
const MAX_HOLD_BARS = 180;
const MAX_SLIPPAGE_BPS = 10000;

const history = new Map<string, (bigint | null)[]>();
const entryBars = new Map<string, number>();
const entryPrices = new Map<string, number>();

await runBars({
  onBatch(state, batch) {
    const orders: OrderInput[] = [];

    for (const { symbol } of state.hello.symbols) {
      const closes = history.get(symbol) ?? [];
      const closeBig = state.close(symbol);
      closes.push(closeBig !== null ? Number(closeBig) : null);
      history.set(symbol, closes);

      if (closeBig === null) continue;
      const currentPrice = Number(closeBig);

      // Check exit if we hold position in symbol
      const pos = state.positions.get(symbol);
      if (pos && pos.qty > 0n) {
        const entryBar = entryBars.get(symbol) ?? batch.seq;
        const entryPrice = entryPrices.get(symbol) ?? currentPrice;
        const heldBars = batch.seq - entryBar;
        const pnlBps = (currentPrice - entryPrice) / entryPrice * 10000;

        if (pnlBps >= TP_BPS || pnlBps <= -SL_BPS || heldBars >= MAX_HOLD_BARS) {
          orders.push({
            side: 'sell',
            symbol,
            qty: pos.qty,
            max_slippage_bps: MAX_SLIPPAGE_BPS,
          });
          entryBars.delete(symbol);
          entryPrices.delete(symbol);
          continue;
        }
      } else {
        // Check entry if no position
        if (state.positions.size >= state.hello.caps.max_open_positions) continue;
        if (closes.length < SLOW_PERIOD) continue;

        // Calculate fast and slow SMA
        let slowSum = 0;
        let slowCount = 0;
        for (let j = closes.length - SLOW_PERIOD; j < closes.length; j++) {
          const val = closes[j];
          if (val !== null) { slowSum += val; slowCount++; }
        }
        if (slowCount < SLOW_PERIOD) continue;
        const slowSma = slowSum / SLOW_PERIOD;

        let fastSum = 0;
        let fastCount = 0;
        for (let j = closes.length - FAST_PERIOD; j < closes.length; j++) {
          const val = closes[j];
          if (val !== null) { fastSum += val; fastCount++; }
        }
        if (fastCount < FAST_PERIOD) continue;
        const fastSma = fastSum / FAST_PERIOD;

        const diffBps = (fastSma - slowSma) / slowSma * 10000;
        if (diffBps >= ENTRY_BPS) {
          const { caps, fees } = state.hello;
          const even = state.cash / BigInt(Math.max(1, state.hello.symbols.length - state.positions.size));
          const byWeight = (BigInt(caps.max_weight_bps) * state.equity) / BPS;
          const slice = even < byWeight ? even : byWeight;
          if (slice >= BigInt(fees.min_notional_quote_units) && slice > 0n) {
            orders.push({
              side: 'buy',
              symbol,
              notional_quote_units: slice,
              max_slippage_bps: MAX_SLIPPAGE_BPS,
            });
            entryBars.set(symbol, batch.seq);
            entryPrices.set(symbol, currentPrice);
          }
        }
      }
    }

    return orders;
  },
});
