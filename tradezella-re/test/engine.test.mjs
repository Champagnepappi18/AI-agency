import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executionsFromCsv, buildTrades, parseDateTime } from '../app/lib/importer.js';
import { summary, zellaScore, maxDrawdown, rMultiples, groupReport, reportKeys, ruleAdherence } from '../app/lib/metrics.js';

const t = (netPnl, closeTime, extra = {}) => ({ netPnl, closeTime, openTime: closeTime, symbol: 'X', side: 'LONG', tags: [], rulesFollowed: [], ...extra });

test('parses TradeZella mm/dd/yy dates with 24h and AM/PM times', () => {
  assert.equal(parseDateTime('03/05/24', '14:30').getHours(), 14);
  assert.equal(parseDateTime('03/05/24', '2:30 PM').getHours(), 14);
  assert.equal(parseDateTime('03/05/24', '12:05 AM').getHours(), 0);
  assert.equal(parseDateTime('03/05/2024 09:31').getFullYear(), 2024);
});

test('execution CSV aggregates into round-trip trades incl. scale-in, partials and flips', () => {
  const csv = [
    'Date,Time,Symbol,Side,Qty,Price,Fees',
    '01/02/24,09:30,AAPL,Buy,100,10,1',
    '01/02/24,09:35,AAPL,Buy,100,12,1',   // scale in → avg 11
    '01/02/24,09:40,AAPL,Sell,50,13,0.5', // partial
    '01/02/24,09:45,AAPL,Sell,150,14,1.5',// flat → trade 1 closed
    '01/02/24,10:00,TSLA,Sell,10,200,0',  // short
    '01/02/24,10:05,TSLA,Buy,30,190,0',   // cover 10 and flip long 20
    '01/02/24,10:10,TSLA,Sell,20,195,0',
  ].join('\n');
  const { trades, openPositions } = buildTrades(executionsFromCsv(csv));
  assert.equal(openPositions.length, 0);
  assert.equal(trades.length, 3);
  const [aapl, tslaShort, tslaLong] = trades;
  assert.equal(aapl.side, 'LONG');
  assert.equal(aapl.entryPrice, 11);
  assert.equal(aapl.exitPrice, 13.75);
  assert.equal(aapl.grossPnl, 550);
  assert.equal(aapl.netPnl, 546);
  assert.equal(tslaShort.side, 'SHORT');
  assert.equal(tslaShort.netPnl, 100);
  assert.equal(tslaLong.side, 'LONG');
  assert.equal(tslaLong.qty, 20);
  assert.equal(tslaLong.netPnl, 100);
});

test('dashboard summary matches documented definitions', () => {
  const trades = [t(300, '2024-01-02T15:00:00'), t(-100, '2024-01-02T16:00:00'), t(-50, '2024-01-03T15:00:00'), t(150, '2024-01-04T15:00:00')];
  const s = summary(trades);
  assert.equal(s.netPnl, 300);
  assert.equal(s.tradeWinPct, 50);
  assert.equal(s.profitFactor, 3);          // 450 / 150
  assert.equal(s.dayWinPct, 66.67);         // days: +200, -50, +150
  assert.equal(s.avgWinLossRatio, 3);       // 225 / 75
  assert.equal(s.expectancy, 75);
  assert.deepEqual(s.tradeStreak, { current: 1, maxWin: 1, maxLoss: 2 });
});

test('max drawdown uses peak cumulative P&L before the drop', () => {
  const trades = [t(1000, '2024-01-01'), t(-250, '2024-01-02'), t(500, '2024-01-03'), t(-300, '2024-01-04')];
  // peaks 1000 → trough 750 (25%), peak 1250 → 950 (24%)
  assert.deepEqual(maxDrawdown(trades), { pct: 25, abs: 300 });
});

test('zella score: documented win% threshold and avg W/L bands, weights sum to the score', () => {
  const trades = [t(260, '2024-01-01'), t(-100, '2024-01-02'), t(-100, '2024-01-03'), t(-100, '2024-01-04')];
  const z = zellaScore(trades);
  assert.equal(z.components.winPct, 41.67);   // 25 / 60 × 100, as in TradeZella's worked example
  assert.equal(z.components.avgWinLoss, 100); // ratio 260/100 = 2.6 → top band
  assert.equal(z.components.profitFactor, 20); // 260/300 < 1.8 → floor
  assert.equal(z.components.maxDrawdown, 0);   // fell 300 from a 260 peak → ≥100% drawdown
  assert.equal(z.components.recoveryFactor, 0);// net P&L negative
  const weighted = 0.15 * 41.67 + 0.25 * 20 + 0.2 * 100 + 0.1 * z.components.consistency;
  assert.equal(z.score, Math.round(weighted * 100) / 100);
});

test('avg W/L bands interpolate within a band', () => {
  const mk = (ratio) => zellaScore([t(ratio * 100, '2024-01-01'), t(-100, '2024-01-02')]).components.avgWinLoss;
  assert.equal(mk(2.6), 100);
  assert.equal(mk(2.4), 90);
  assert.equal(mk(2.5), 94.5);
  assert.equal(mk(1.85), 54.5);
  assert.equal(mk(1.5), 20);
});

test('R-multiples from stop loss and profit target', () => {
  const r = rMultiples({ entryPrice: 100, stopLoss: 98, profitTarget: 106, qty: 50, multiplier: 1, netPnl: 150 });
  assert.deepEqual(r, { risk: 100, plannedR: 3, realizedR: 1.5 });
});

test('reports group by multi-valued tags and rule adherence', () => {
  const trades = [t(100, '2024-01-01', { tags: ['FOMO', 'A+'] }), t(-50, '2024-01-02', { tags: ['FOMO'] })];
  const rep = groupReport(trades, reportKeys.tag);
  assert.deepEqual(rep.map((r) => [r.key, r.trades, r.netPnl]), [['A+', 1, 100], ['FOMO', 2, 50]]);
  assert.equal(ruleAdherence({ rulesFollowed: ['a', 'c'] }, { rules: ['a', 'b', 'c', 'd'] }), 50);
});
