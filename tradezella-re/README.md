# TradeZella — reverse-engineering report & clean-room reconstruction

This folder holds two things. The first is an evidence-graded analysis of how the
[TradeZella](https://www.tradezella.com) trading journal works. The second is
**Zella Journal** (`app/`), a working, dependency-free reconstruction of its core
journal built from that analysis.

The method follows the [REA (Reverse Engineer Anything)](https://github.com/morluto/rea)
workflow in `.agents/skills/reverse-engineer-anything`: route the target, collect
evidence with provenance, keep inference separate from fact, and list the unknowns.
Then build and test an implementation.

> Clean-room reconstruction for study and interoperability. No TradeZella code,
> assets or private data were accessed or copied. "TradeZella" and "Zella Score" are
> trademarks of TradeZella LLC. This project is not affiliated with them.

---

## 1. What was run and what was blocked

| REA step | Route REA prescribes | Status in this session |
|---|---|---|
| Live website observation (DOM, scripts, network) | `capture_browser_scenario` / browser observation | **Blocked.** The container's network policy denies `tradezella.com`, `app.tradezella.com` and `help.tradezella.com` (proxy answered 403 to CONNECT). |
| Static JS bundle analysis (routes, modules, API calls) | download bundles → `analyze_javascript_application` | **Blocked.** Same network denial. Running the `rea-agents` npm CLI was also refused by the session's permission policy. |
| Saved traffic (HAR) analysis | `inspect_web_network_capture` | Not attempted. Needs an authenticated HAR from a real account. |
| Public documentation & product evidence | evidence workflow | **Done** via web search over TradeZella's help center, release notes, job posts and third-party reviews (sources in §6). |
| Reconstruction + tests | "build a version for your project" | **Done.** See `app/` and `test/`. |

As a result, everything below is grounded in TradeZella's *published behaviour*
(help articles, release notes, job posts). None of it comes from inspecting the
shipped code. §7 lists the exact REA commands that would close the gaps once
network access is granted.

## 2. Architecture (inferred)

| Layer | Finding | Evidence | Confidence |
|---|---|---|---|
| Backend | Ruby on Rails | Official "Senior Full Stack Engineer" posting: stack "built on Rails and React" | High |
| Frontend | React SPA at `app.tradezella.com` | Same posting; marketing site and app run on separate hosts | High |
| Data | PostgreSQL, Redis, background job system | Syndicated (expired) job post | Medium |
| Help center | Intercom Articles (`help.tradezella.com` ↔ `intercom.help/tradezella-…`) | Article URLs resolve on both hosts | High |
| Ingestion | Broker auto-sync and per-broker file imports, plus a **Generic CSV** (execution-based or trade-history template, with column mapping) | Help article 8239862, integration pages | High |

## 3. Product surface (information architecture)

Sidebar sections: **Tracking**, **Back Testing**, **Mentor Mode**, **University**.
Under Tracking:

- **Dashboard**: six header widgets (Net P&L, Trade Win %, Profit Factor, Day Win %,
  Avg Win/Loss Trade, Trade Expectancy), Zella Score, cumulative and daily P&L charts,
  calendar, streak widgets, and customizable widgets with (i) explainers.
- **Day View** (Daily Journal): per-day stats, trades, and an "Add/View note" button.
  "Start my day" opens any date, including future ones.
- **Trade View**: master trade list with search, filter and sort. The trade page has
  Stats, Playbook, Executions and Attachments tabs, and Notes toggles between the trade
  note and the day's shared Daily Journal.
- **Notebook**: folders (Daily Journal, Trade Notes, Sessions Recap, plus custom) and
  per-folder default templates.
- **Reports**: 50+ reports and 30+ filters, including Symbol, Tags (one tab per tag
  category such as Mistakes, Emotions, Setups), Playbook, Day & Time, and Wins vs
  Losses.
- **Playbooks**: name, description, icon or color, and a rule checklist. Trades are
  assigned to a playbook, rule adherence is tracked, and **Missed Trades** (setups you
  didn't take) can be logged against a playbook.
- Pro-tier extras: **Trade Replay** (tick-by-tick, 1×–30×), **Backtesting** (sessions
  over 10+ years of data), **Zella AI**.

## 4. Data model (reconstructed)

```
Execution  { time, symbol, side: BUY|SELL, qty, price, fees, multiplier }
Trade      { id, symbol, side: LONG|SHORT, openTime, closeTime, qty,
             entryPrice (vwap of opening fills), exitPrice (vwap of closing fills),
             grossPnl, fees, netPnl, executions[],
             stopLoss?, profitTarget?, tags[], playbookId?, rulesFollowed[], notes }
Playbook   { id, name, description, color?, rules[] }
Note       { id, folder, title, body, day? (daily journal), tradeId? (trade note) }
```

Trades are **derived** from executions. A trade opens when a symbol's position leaves
zero and closes when it returns to zero. A fill that flips the position is split into
a close and a new open. The "Generic CSV" execution template (one row per fill, a
round trip = buy row + sell row, dates `mm/dd/yy`, 24h or AM/PM times) implies this
model. User annotations live beside the derived trade, keyed by a stable id, so
re-importing never wipes them.

## 5. Metric formulas

| Metric | Formula | Grade |
|---|---|---|
| Net P&L | Σ net P&L of closed trades (commissions included) | documented |
| Trade Win % | winners ÷ all trades taken | documented |
| Profit Factor | gross profit ÷ gross loss | documented |
| Day Win % | winning days ÷ trading days | documented |
| Avg Win/Loss | avg winning trade ÷ \|avg losing trade\| | documented |
| Trade Expectancy | average P&L per closed trade | documented |
| Trade risk | \|entry − stop loss\| × qty × multiplier | documented |
| Planned R | initial target ÷ trade risk | documented |
| Realized R | net P&L ÷ trade risk | documented |
| MAE / MFE | worst / best price during the trade (mirrored for shorts) | documented. **Not implemented**: needs intraday price data |
| Max drawdown % | (peak − trough) ÷ peak cumulative P&L × 100 | documented |

### Zella Score 2.0 (Dec 2024)

Six components are each scored 0–100 and combined with these weights:

| Component | Weight | Scoring | Grade |
|---|---|---|---|
| Profit Factor | 25% | Banded like Avg Win/Loss | **inferred** (bands not public) |
| Avg Win/Loss | 20% | ≥2.6→100 · 2.4–2.59→90–99 · 2.2–2.39→80–89 · 2.0–2.19→70–79 · 1.9–1.99→60–69 · 1.8–1.89→50–59 · <1.8→20 | documented |
| Max Drawdown | 20% | 100 − max drawdown % | documented |
| Trade Win % | 15% | win% ÷ top threshold (default 60) × 100, capped at 100 | documented (TradeZella's own example: 25% → 41.67) |
| Recovery Factor | 10% | net P&L ÷ max drawdown $. Bands are our own guess | **inferred** |
| Consistency | 10% | Our stand-in: 100 ÷ (1 + σ ÷ mean\|day\|) of daily P&L, halved if net negative | **inferred** (formula not public) |

Note: the documented drawdown formula is harsh early on. A small first-day profit
followed by a loss counts as a ~100% drawdown, so new accounts score 0 there. The
demo account shows this. We kept the documented behaviour instead of "fixing" it.

## 6. Sources

- [Introducing the All-New Zella Score](https://help.tradezella.com/en/articles/10305642-introducing-the-all-new-zella-score) · [December 2024 update](https://www.tradezella.com/blog/whats-new-december-2024) · [Zella Score announcement on X](https://x.com/TradeZella/status/1867685776449814855)
- [Understanding Dashboard Widgets and Stats](https://help.tradezella.com/en/articles/7118437-understanding-dashboard-widgets-and-stats) · [Trade Log page](https://help.tradezella.com/en/articles/7143872-understanding-the-trade-log-page) · [Day tab](https://help.tradezella.com/en/articles/5829446-understanding-the-day-tab) · [Trade Detail page](https://help.tradezella.com/en/articles/5860216-understanding-the-trade-detail-page)
- [Understanding R-Multiple](https://help.tradezella.com/en/articles/7190710-understanding-r-multiple) · [MAE and MFE](https://help.tradezella.com/en/articles/7218426-understanding-mae-and-mfe-maximizing-trade-potential) · [Profit targets & stop losses](https://help.tradezella.com/en/articles/12450459-how-to-set-profit-targets-and-stop-losses-in-tradezella-trade-page) · [Zella Scale](https://help.tradezella.com/en/articles/7218420-zella-scale-maximize-your-trade-insights)
- [Generic CSV import](https://help.tradezella.com/en/articles/8239862-how-to-import-trades-from-unsupported-broker-into-tradezella-via-generic-csv-file-upload) · [Notebook folders](https://help.tradezella.com/en/articles/7190696-organizing-and-managing-your-notes-within-your-tradezella-notebook) · [Getting started](https://help.tradezella.com/en/articles/13863136-getting-started-with-tradezella)
- [Reports: Tags](https://help.tradezella.com/en/articles/11595729-reports-tags) · [Reports: Playbook](https://help.tradezella.com/en/articles/11595424-reports-playbook) · [Reports: Symbol](https://help.tradezella.com/en/articles/11391905-reports-symbol) · [Reports: Day & Time](https://help.tradezella.com/en/articles/11391581-reports-day-time)
- [February 2023 release notes (playbooks, missed trades)](https://www.tradezella.com/blog/february-trader-software-release-notes) · [Missed trades on X](https://x.com/TradeZella/status/1818395446533816474)
- [Senior Full Stack Engineer posting](https://careers.tradezella.com/o/senior-full-stack-engineer) · [Ruby on Remote listing](https://rubyonremote.com/jobs/70474-senior-full-stack-engineer-ruby-on-rails-react-at-tradezella)
- Reviews: [StockBrokers.com](https://www.stockbrokers.com/review/tools/tradezella) · [LuxAlgo](https://www.luxalgo.com/blog/tradezella-review-journaling-and-backtesting-platform/) · [daytradingz](https://daytradingz.com/tradezella-review/)

## 7. Closing the gaps with REA

Allow `tradezella.com`, `app.tradezella.com` and `help.tradezella.com` in the
environment's network settings and approve running `rea-agents`. Then:

```bash
npx rea-agents setup --client claude_code --dry-run --json   # review, then without --dry-run
# 1. Public marketing site + login shell: scripts, chunks, network observations
#    → MCP: capture_browser_scenario { url: "https://app.tradezella.com/login", actions: [...] }
# 2. Download the app's JS chunks + source maps, then:
npx rea-agents analyze-javascript-application /abs/path/to/downloaded-chunks --json
# 3. With your own logged-in account, export a HAR from DevTools and:
#    → MCP: inspect_web_network_capture { path: "/abs/path/session.har" }
```

Open questions those steps would answer:

1. The exact Profit-Factor and Recovery-Factor bands, and the Consistency formula (look for the score function in the bundle).
2. The REST/GraphQL endpoints and payload shapes for trades, executions and notes.
3. How MAE/MFE are computed (which candle source and resolution).
4. How the Trade Replay data feed works.

## 8. Running the reconstruction

```bash
cd tradezella-re
npm test        # node:test — importer + metrics engine
npm start       # serves app/ on http://localhost:8080
```

Open the app and choose **Add Trades → Load demo account**, or paste or upload a CSV.
Everything is stored in the browser's `localStorage`. There is no backend and no
dependencies.

| Area | File |
|---|---|
| CSV parsing & execution → trade aggregation | `app/lib/importer.js` |
| Metrics, Zella Score, reports, R-multiples | `app/lib/metrics.js` |
| UI: Dashboard, Day View, Trade View, Notebook, Reports, Playbooks, Add Trades | `app/app.js`, `app/styles.css` |
| Tests | `test/engine.test.mjs` |

Not reconstructed: broker auto-sync, MAE/MFE (needs market data), Trade Replay,
Backtesting, Zella AI, Mentor Mode, Missed Trades, and multi-account support.
