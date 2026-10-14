// Metrics engine reconstructed from TradeZella's public help-center definitions.
// Each export notes its evidence grade: [documented] = formula stated by TradeZella,
// [inferred] = shape documented but constants or details not public (see README).

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const mean = (xs) => (xs.length ? sum(xs) / xs.length : 0);
const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const round = (n, d = 2) => (Number.isFinite(n) ? Math.round(n * 10 ** d) / 10 ** d : n);

export const dayKey = (iso) => {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

// [documented] Trade risk from stop loss; planned R = initial target / risk; realized R = net P&L / risk.
export function rMultiples(trade) {
  if (trade.stopLoss == null) return { risk: null, plannedR: null, realizedR: null };
  const mult = trade.multiplier || 1;
  const risk = Math.abs(trade.entryPrice - trade.stopLoss) * trade.qty * mult;
  if (!risk) return { risk: null, plannedR: null, realizedR: null };
  const target = trade.profitTarget == null ? null : Math.abs(trade.profitTarget - trade.entryPrice) * trade.qty * mult;
  return {
    risk: round(risk),
    plannedR: target == null ? null : round(target / risk),
    realizedR: round(trade.netPnl / risk),
  };
}

// [documented] Daily P&L series keyed by close date.
export function dailyPnl(trades) {
  const days = new Map();
  for (const t of trades) {
    const k = dayKey(t.closeTime);
    const d = days.get(k) || { day: k, netPnl: 0, trades: 0, wins: 0, losses: 0 };
    d.netPnl += t.netPnl; d.trades++;
    if (t.netPnl > 0) d.wins++; else if (t.netPnl < 0) d.losses++;
    days.set(k, d);
  }
  return [...days.values()].map((d) => ({ ...d, netPnl: round(d.netPnl) })).sort((a, b) => a.day.localeCompare(b.day));
}

export function equityCurve(trades) {
  let cum = 0;
  return [...trades].sort((a, b) => a.closeTime.localeCompare(b.closeTime)).map((t) => {
    cum += t.netPnl;
    return { time: t.closeTime, cum: round(cum) };
  });
}

// [documented] Max drawdown = (peak - trough) / peak * 100, where peak is the cumulative P&L before the drop.
// Also returns the dollar drawdown used by the recovery factor.
export function maxDrawdown(trades) {
  let peak = 0, worstPct = 0, worstAbs = 0;
  for (const p of equityCurve(trades)) {
    peak = Math.max(peak, p.cum);
    const drop = peak - p.cum;
    worstAbs = Math.max(worstAbs, drop);
    if (peak > 0) worstPct = Math.max(worstPct, (drop / peak) * 100);
    else if (drop > 0) worstPct = 100; // drawdown below a non-positive peak: no profit cushion at all
  }
  return { pct: round(Math.min(worstPct, 100)), abs: round(worstAbs) };
}

function streaks(values) {
  let current = 0, maxWin = 0, maxLoss = 0, run = 0;
  for (const v of values) {
    if (v > 0) run = run > 0 ? run + 1 : 1;
    else if (v < 0) run = run < 0 ? run - 1 : -1;
    else run = 0;
    maxWin = Math.max(maxWin, run);
    maxLoss = Math.min(maxLoss, run);
    current = run;
  }
  return { current, maxWin, maxLoss: -maxLoss };
}

// [documented] Dashboard header widgets (help article 7118437).
export function summary(trades) {
  const pnls = trades.map((t) => t.netPnl);
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p < 0);
  const grossWin = sum(wins);
  const grossLoss = Math.abs(sum(losses));
  const days = dailyPnl(trades);
  const avgWin = mean(wins);
  const avgLoss = Math.abs(mean(losses));
  const ordered = [...trades].sort((a, b) => a.closeTime.localeCompare(b.closeTime));
  return {
    netPnl: round(sum(pnls)),
    totalTrades: trades.length,
    winners: wins.length,
    losers: losses.length,
    breakeven: trades.length - wins.length - losses.length,
    tradeWinPct: trades.length ? round((wins.length / trades.length) * 100) : 0,
    profitFactor: grossLoss ? round(grossWin / grossLoss) : grossWin > 0 ? Infinity : 0,
    dayWinPct: days.length ? round((days.filter((d) => d.netPnl > 0).length / days.length) * 100) : 0,
    avgWin: round(avgWin),
    avgLoss: round(avgLoss),
    avgWinLossRatio: avgLoss ? round(avgWin / avgLoss) : avgWin > 0 ? Infinity : 0,
    expectancy: round(mean(pnls)),
    largestWin: round(wins.length ? Math.max(...wins) : 0),
    largestLoss: round(losses.length ? Math.min(...losses) : 0),
    tradeStreak: streaks(ordered.map((t) => t.netPnl)),
    dayStreak: streaks(days.map((d) => d.netPnl)),
    tradingDays: days.length,
  };
}

// Banded scoring: [threshold, score] pairs, descending. Within a band the score
// is interpolated linearly up to the next band's floor (e.g. 2.4–2.59 → 90–99).
function bandScore(value, bands, floorScore) {
  if (!Number.isFinite(value)) return value > 0 ? 100 : floorScore;
  for (let i = 0; i < bands.length; i++) {
    const [lo, score] = bands[i];
    if (value >= lo) {
      if (i === 0) return score;
      const [hi, nextScore] = bands[i - 1];
      return round(score + ((value - lo) / (hi - lo)) * (nextScore - 1 - score));
    }
  }
  return floorScore;
}

// [documented] Avg win/loss bands: 2.6=100; 2.4–2.59=90–99; 2.2–2.39=80–89; 2.0–2.19=70–79;
// 1.9–1.99=60–69; 1.8–1.89=50–59; <1.8=20.
export const AVG_WIN_LOSS_BANDS = [[2.6, 100], [2.4, 90], [2.2, 80], [2.0, 70], [1.9, 60], [1.8, 50]];
// [inferred] Profit-factor bands are not quoted in public snippets; reuse the avg W/L shape.
export const PROFIT_FACTOR_BANDS = AVG_WIN_LOSS_BANDS;
// [inferred] Recovery-factor bands: undocumented; chosen so 3.5+ reads as excellent.
export const RECOVERY_FACTOR_BANDS = [[3.5, 100], [3.0, 70], [2.5, 60], [2.0, 50], [1.5, 30], [1.0, 1]];

// [documented] Zella Score 2.0 weights.
export const ZELLA_WEIGHTS = {
  winPct: 0.15, profitFactor: 0.25, avgWinLoss: 0.20,
  maxDrawdown: 0.20, recoveryFactor: 0.10, consistency: 0.10,
};

// [inferred] Consistency: TradeZella doesn't publish the formula. We score the
// coefficient of variation of daily P&L (lower spread relative to typical day = more consistent).
export function consistencyScore(trades) {
  const days = dailyPnl(trades).map((d) => d.netPnl);
  if (days.length < 2) return days.length ? 100 : 0;
  const mu = mean(days);
  const sd = Math.sqrt(mean(days.map((x) => (x - mu) ** 2)));
  const typical = mean(days.map(Math.abs));
  if (!typical) return 100;
  const score = 100 / (1 + sd / typical);
  return round(clamp(mu < 0 ? score / 2 : score, 0, 100));
}

export function zellaScore(trades, { winPctTopThreshold = 60 } = {}) {
  const s = summary(trades);
  const dd = maxDrawdown(trades);
  const recoveryFactor = dd.abs ? s.netPnl / dd.abs : s.netPnl > 0 ? Infinity : 0;
  const components = {
    // [documented] win% / top threshold (default 60) × 100, capped at 100.
    winPct: round(clamp((s.tradeWinPct / winPctTopThreshold) * 100, 0, 100)),
    profitFactor: bandScore(s.profitFactor, PROFIT_FACTOR_BANDS, 20),
    avgWinLoss: bandScore(s.avgWinLossRatio, AVG_WIN_LOSS_BANDS, 20),
    // [documented] score = 100 − max drawdown %.
    maxDrawdown: round(clamp(100 - dd.pct, 0, 100)),
    recoveryFactor: s.netPnl <= 0 ? 0 : bandScore(recoveryFactor, RECOVERY_FACTOR_BANDS, 0),
    consistency: consistencyScore(trades),
  };
  const score = trades.length
    ? round(sum(Object.entries(ZELLA_WEIGHTS).map(([k, w]) => components[k] * w)))
    : 0;
  return { score, components, raw: { ...s, maxDrawdownPct: dd.pct, maxDrawdownAbs: dd.abs, recoveryFactor: round(recoveryFactor) } };
}

// [documented shape] Reports: group by a dimension (tag, symbol, playbook, weekday, hour…).
export function groupReport(trades, keyFn) {
  const groups = new Map();
  for (const t of trades) {
    const keys = [].concat(keyFn(t)).filter((k) => k != null && k !== '');
    for (const k of keys) {
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
  }
  return [...groups.entries()].map(([key, ts]) => {
    const s = summary(ts);
    return { key, trades: ts.length, netPnl: s.netPnl, winPct: s.tradeWinPct, profitFactor: s.profitFactor, expectancy: s.expectancy };
  }).sort((a, b) => b.netPnl - a.netPnl);
}

export const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const reportKeys = {
  symbol: (t) => t.symbol,
  side: (t) => t.side,
  tag: (t) => t.tags,
  playbook: (t) => t.playbookName || null,
  weekday: (t) => WEEKDAYS[new Date(t.openTime).getDay()],
  hour: (t) => `${String(new Date(t.openTime).getHours()).padStart(2, '0')}:00`,
};

// [documented] Playbook rule adherence: % of a playbook's rules ticked on a trade.
export function ruleAdherence(trade, playbook) {
  if (!playbook || !playbook.rules.length) return null;
  const followed = trade.rulesFollowed.filter((r) => playbook.rules.includes(r)).length;
  return round((followed / playbook.rules.length) * 100);
}
