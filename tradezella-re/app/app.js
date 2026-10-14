import { executionsFromCsv, buildTrades } from './lib/importer.js';
import {
  summary, zellaScore, dailyPnl, equityCurve, rMultiples, groupReport, reportKeys,
  ruleAdherence, dayKey, ZELLA_WEIGHTS,
} from './lib/metrics.js';

// ---------- store (localStorage, mirrors TradeZella's entities) ----------
const KEY = 'zella-journal:v1';
const blank = () => ({
  executions: [],
  tradeMeta: {},       // id -> { stopLoss, profitTarget, tags, playbookId, rulesFollowed, notes }
  playbooks: [],       // { id, name, description, color, rules: [] }
  folders: ['Daily Journal', 'Trade Notes', 'Sessions Recap'],
  notes: [],           // { id, folder, title, body, day?, tradeId?, updated }
  templates: { 'Daily Journal': '## Pre-market plan\n\n## What went well\n\n## What to improve\n' },
});
let state;
try { state = { ...blank(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { state = blank(); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* storage unavailable */ } };
const uid = () => Math.random().toString(36).slice(2, 10);

function allTrades() {
  const { trades } = buildTrades(state.executions);
  return trades.map((t) => {
    const meta = state.tradeMeta[t.id] || {};
    const merged = { ...t, ...meta, tags: meta.tags || [], rulesFollowed: meta.rulesFollowed || [] };
    const pb = state.playbooks.find((p) => p.id === merged.playbookId);
    merged.playbookName = pb ? pb.name : null;
    return { ...merged, ...rMultiples(merged) };
  });
}

// ---------- formatting ----------
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => `${n < 0 ? '−' : ''}$${Math.abs(n).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const compactMoney = (n) => `${n > 0 ? '+' : n < 0 ? '−' : ''}$${Math.round(Math.abs(n)).toLocaleString()}`;
const signedMoney = (n) => `${n > 0 ? '+' : ''}${money(n)}`;
const cls = (n) => (n > 0 ? 'pos' : n < 0 ? 'neg' : '');
const num = (n, d = 2) => (n === Infinity ? '∞' : n == null ? '—' : Number(n).toFixed(d));
const time = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const date = (iso) => new Date(iso).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' });

// ---------- tooltip ----------
const tip = $('#tooltip');
document.addEventListener('pointermove', (e) => {
  const target = e.target.closest('[data-tip]');
  if (!target) { tip.hidden = true; return; }
  tip.textContent = target.dataset.tip;
  tip.hidden = false;
  const x = Math.min(e.clientX + 12, window.innerWidth - tip.offsetWidth - 8);
  tip.style.left = `${x}px`; tip.style.top = `${e.clientY + 14}px`;
});

// ---------- charts (inline SVG, single series each) ----------
function lineChart(points, { w = 560, h = 220 } = {}) {
  if (points.length < 2) return '<p class="muted">Not enough trades to chart.</p>';
  const pad = { l: 56, r: 12, t: 12, b: 24 };
  const ys = points.map((p) => p.cum);
  const min = Math.min(0, ...ys), max = Math.max(0, ...ys);
  const x = (i) => pad.l + (i / (points.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + (1 - (v - min) / (max - min || 1)) * (h - pad.t - pad.b);
  const ticks = [min, (min + max) / 2, max];
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.cum).toFixed(1)}`).join('');
  const area = `${d}L${x(points.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const hits = points.map((p, i) => `<rect x="${x(i) - (w / points.length) / 2}" y="${pad.t}" width="${Math.max(w / points.length, 2)}" height="${h - pad.t - pad.b}" fill="transparent" data-tip="${esc(date(p.time))} · cumulative ${money(p.cum)}"/>`).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Cumulative net P&L">
    ${ticks.map((t) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${money(Math.round(t))}</text>`).join('')}
    <line x1="${pad.l}" x2="${w - pad.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--axis)"/>
    <path d="${area}" fill="var(--series-1)" opacity=".12"/>
    <path d="${d}" fill="none" stroke="var(--series-1)" stroke-width="2" stroke-linejoin="round"/>
    ${hits}
  </svg>`;
}

function barChart(days, { w = 560, h = 220 } = {}) {
  if (!days.length) return '<p class="muted">No trading days yet.</p>';
  const pad = { l: 56, r: 12, t: 12, b: 24 };
  const vals = days.map((d) => d.netPnl);
  const min = Math.min(0, ...vals), max = Math.max(0, ...vals);
  const y = (v) => pad.t + (1 - (v - min) / (max - min || 1)) * (h - pad.t - pad.b);
  const slot = (w - pad.l - pad.r) / days.length;
  const bw = Math.max(2, slot - 2);
  const bars = days.map((d, i) => {
    const x0 = pad.l + i * slot + 1;
    const top = Math.min(y(d.netPnl), y(0)), height = Math.max(1, Math.abs(y(d.netPnl) - y(0)));
    return `<rect x="${x0}" y="${top}" width="${bw}" height="${height}" rx="${Math.min(4, bw / 2)}" fill="${d.netPnl >= 0 ? 'var(--good)' : 'var(--bad)'}"/>
      <rect x="${x0 - 1}" y="${pad.t}" width="${slot}" height="${h - pad.t - pad.b}" fill="transparent" data-tip="${esc(d.day)} · ${signedMoney(d.netPnl)} · ${d.trades} trade${d.trades === 1 ? '' : 's'}"/>`;
  }).join('');
  return `<svg class="chart" viewBox="0 0 ${w} ${h}" role="img" aria-label="Daily net P&L, gains above and losses below zero">
    ${[min, max].map((t) => `<line x1="${pad.l}" x2="${w - pad.r}" y1="${y(t)}" y2="${y(t)}" stroke="var(--grid)"/><text x="${pad.l - 6}" y="${y(t) + 4}" text-anchor="end">${money(Math.round(t))}</text>`).join('')}
    <line x1="${pad.l}" x2="${w - pad.r}" y1="${y(0)}" y2="${y(0)}" stroke="var(--axis)"/>
    ${bars}
  </svg>`;
}

const COMPONENT_LABELS = {
  winPct: 'Win %', profitFactor: 'Profit factor', avgWinLoss: 'Avg win/loss',
  maxDrawdown: 'Max drawdown', recoveryFactor: 'Recovery factor', consistency: 'Consistency',
};

function radar(components, size = 220) {
  const keys = Object.keys(COMPONENT_LABELS);
  const padX = 44; // room for side labels
  const c = size / 2, r = size / 2 - 34;
  const pt = (i, v) => {
    const a = -Math.PI / 2 + (i / keys.length) * Math.PI * 2;
    return [c + Math.cos(a) * r * (v / 100), c + Math.sin(a) * r * (v / 100)];
  };
  const rings = [25, 50, 75, 100].map((v) => `<polygon points="${keys.map((_, i) => pt(i, v).join(',')).join(' ')}" fill="none" stroke="var(--grid)"/>`).join('');
  const shape = keys.map((k, i) => pt(i, components[k]).join(',')).join(' ');
  const labels = keys.map((k, i) => {
    const [lx, ly] = pt(i, 122);
    return `<text x="${lx}" y="${ly + 4}" text-anchor="middle">${COMPONENT_LABELS[k]}</text>`;
  }).join('');
  const dots = keys.map((k, i) => {
    const [px, py] = pt(i, components[k]);
    return `<circle cx="${px}" cy="${py}" r="4" fill="var(--accent)" stroke="var(--surface)" stroke-width="2"/><circle cx="${px}" cy="${py}" r="12" fill="transparent" data-tip="${COMPONENT_LABELS[k]}: ${num(components[k], 1)} / 100 (weight ${ZELLA_WEIGHTS[k] * 100}%)"/>`;
  }).join('');
  return `<svg class="chart" viewBox="${-padX} 0 ${size + padX * 2} ${size}" role="img" aria-label="Zella score components">${rings}<polygon points="${shape}" fill="var(--accent)" fill-opacity=".2" stroke="var(--accent)" stroke-width="2"/>${dots}${labels}</svg>`;
}

function calendar(days, monthIso) {
  const byDay = Object.fromEntries(days.map((d) => [d.day, d]));
  const [y, m] = monthIso.split('-').map(Number);
  const first = new Date(y, m - 1, 1), count = new Date(y, m, 0).getDate();
  const cells = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => `<div class="cal-head">${d}</div>`);
  for (let i = 0; i < first.getDay(); i++) cells.push('<div class="cal-day blank"></div>');
  for (let d = 1; d <= count; d++) {
    const k = `${monthIso}-${String(d).padStart(2, '0')}`;
    const info = byDay[k];
    cells.push(`<div class="cal-day ${info ? (info.netPnl >= 0 ? 'win' : 'loss') : ''}">${d}${info
      ? `<div class="pnl ${cls(info.netPnl)}" title="${signedMoney(info.netPnl)}">${compactMoney(info.netPnl)}</div><div class="muted">${info.trades} trade${info.trades === 1 ? '' : 's'}</div>` : ''}</div>`);
  }
  return `<div class="calendar">${cells.join('')}</div>`;
}

// ---------- views ----------
const views = {};
let calMonth = null;

views.dashboard = () => {
  const trades = allTrades();
  if (!trades.length) return emptyState();
  const s = summary(trades);
  const z = zellaScore(trades);
  const days = dailyPnl(trades);
  calMonth ||= days[days.length - 1].day.slice(0, 7);
  const tile = (label, value, sub = '', info = '', klass = '') => `<div class="card tile"><div class="label">${label}${info ? ` <span class="info" data-tip="${esc(info)}">i</span>` : ''}</div><div class="value ${klass}">${value}</div><div class="sub">${sub}</div></div>`;
  return `<h1>Dashboard</h1>
  <div class="grid tiles">
    ${tile('Net P&L', signedMoney(s.netPnl), `${s.totalTrades} trades`, 'Total realized net profit and loss for all closed trades', cls(s.netPnl))}
    ${tile('Trade win %', `${num(s.tradeWinPct, 1)}%`, `${s.winners}W · ${s.breakeven}BE · ${s.losers}L`, 'Winning trades out of total trades taken')}
    ${tile('Profit factor', num(s.profitFactor), '', 'Gross profit ÷ gross loss (net of fees). Above 1.0 is profitable')}
    ${tile('Day win %', `${num(s.dayWinPct, 1)}%`, `${s.tradingDays} trading days`, 'Winning trading days out of total trading days')}
    ${tile('Avg win/loss trade', num(s.avgWinLossRatio), `<span class="pos">${money(s.avgWin)}</span> / <span class="neg">−${money(s.avgLoss)}</span>`, 'Average winning trade ÷ average losing trade')}
    ${tile('Trade expectancy', signedMoney(s.expectancy), 'per trade', 'Average amount expected to win or lose per closed trade', cls(s.expectancy))}
  </div>
  <div class="grid two" style="margin-top:16px">
    <div class="card"><h2>Zella score</h2>
      <div class="score-wrap"><div>${radar(z.components)}</div>
        <div><div class="score-big">${num(z.score, 1)}</div><div class="muted" style="margin-bottom:10px">out of 100</div>
        ${Object.entries(COMPONENT_LABELS).map(([k, label]) => `<div style="margin:6px 0"><div class="row" style="justify-content:space-between"><span>${label} <span class="muted">· ${ZELLA_WEIGHTS[k] * 100}%</span></span><span>${num(z.components[k], 1)}</span></div><div class="bar-track"><div class="bar-fill" style="width:${z.components[k]}%"></div></div></div>`).join('')}
        <p class="muted" style="font-size:12px">Raw: PF ${num(z.raw.profitFactor)}, W/L ${num(z.raw.avgWinLossRatio)}, max DD ${num(z.raw.maxDrawdownPct, 1)}%, recovery ${num(z.raw.recoveryFactor)}</p></div></div></div>
    <div class="card"><h2>Daily net cumulative P&L</h2>${lineChart(equityCurve(trades))}</div>
    <div class="card"><h2>Net daily P&L</h2>${barChart(days)}</div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Calendar</h2>
      <div class="row"><button data-cal="-1" aria-label="Previous month">‹</button><strong>${new Date(calMonth + '-01T00:00').toLocaleDateString([], { month: 'long', year: 'numeric' })}</strong><button data-cal="1" aria-label="Next month">›</button></div></div>
      ${calendar(days, calMonth)}</div>
  </div>
  <div class="grid tiles" style="margin-top:16px">
    ${tile('Current trade streak', streakText(s.tradeStreak.current), `best ${s.tradeStreak.maxWin}W · worst ${s.tradeStreak.maxLoss}L`)}
    ${tile('Current day streak', streakText(s.dayStreak.current), `best ${s.dayStreak.maxWin}W · worst ${s.dayStreak.maxLoss}L`)}
    ${tile('Largest win', money(s.largestWin), '', '', 'pos')}
    ${tile('Largest loss', signedMoney(s.largestLoss), '', '', 'neg')}
  </div>`;
};
const streakText = (n) => (n > 0 ? `${n} win${n > 1 ? 's' : ''}` : n < 0 ? `${-n} loss${n < -1 ? 'es' : ''}` : '—');

views.day = () => {
  const trades = allTrades();
  if (!trades.length) return emptyState();
  const days = dailyPnl(trades).reverse();
  return `<h1>Day View</h1>${days.map((d) => {
    const ts = trades.filter((t) => dayKey(t.closeTime) === d.day);
    const s = summary(ts);
    const note = state.notes.find((n) => n.folder === 'Daily Journal' && n.day === d.day);
    return `<section class="card day-card"><div class="row" style="justify-content:space-between">
      <h2 style="margin:0">${new Date(d.day + 'T00:00').toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })} · <span class="${cls(d.netPnl)}">${signedMoney(d.netPnl)}</span></h2>
      <button data-day-note="${d.day}">${note ? 'View note' : 'Add note'}</button></div>
      <p class="muted">${s.totalTrades} trades · win ${num(s.tradeWinPct, 0)}% · PF ${num(s.profitFactor)} · commissions ${money(ts.reduce((a, t) => a + t.fees, 0))}</p>
      ${tradeTable(ts)}</section>`;
  }).join('')}`;
};

function tradeTable(trades) {
  return `<div class="table-wrap"><table><thead><tr><th>Open</th><th>Symbol</th><th>Side</th><th>Qty</th><th>Entry</th><th>Exit</th><th>Net P&L</th><th>R</th><th>Playbook</th><th>Tags</th></tr></thead><tbody>
  ${trades.map((t) => `<tr class="clickable" data-trade="${esc(t.id)}"><td>${date(t.openTime)} ${time(t.openTime)}</td><td><strong>${esc(t.symbol)}</strong></td><td>${t.side}</td><td>${t.qty}</td><td>${num(t.entryPrice)}</td><td>${num(t.exitPrice)}</td><td class="${cls(t.netPnl)}">${signedMoney(t.netPnl)}</td><td>${t.realizedR == null ? '—' : `${num(t.realizedR)}R`}</td><td>${esc(t.playbookName || '')}</td><td>${t.tags.map((g) => `<span class="chip">${esc(g)}</span>`).join('')}</td></tr>`).join('')}
  </tbody></table></div>`;
}

let tradeFilter = { q: '', side: '', result: '' };
views.trades = () => {
  const trades = allTrades();
  if (!trades.length) return emptyState();
  const q = tradeFilter.q.toLowerCase();
  const shown = trades.filter((t) => (!q || t.symbol.toLowerCase().includes(q) || t.tags.some((g) => g.toLowerCase().includes(q)))
    && (!tradeFilter.side || t.side === tradeFilter.side)
    && (!tradeFilter.result || (tradeFilter.result === 'win' ? t.netPnl > 0 : t.netPnl < 0))).reverse();
  const s = summary(shown);
  return `<h1>Trade View</h1>
  <div class="row" style="margin-bottom:12px">
    <input id="f-q" placeholder="Filter symbol or tag" value="${esc(tradeFilter.q)}" aria-label="Filter symbol or tag"/>
    <select id="f-side" aria-label="Side"><option value="">All sides</option><option ${tradeFilter.side === 'LONG' ? 'selected' : ''}>LONG</option><option ${tradeFilter.side === 'SHORT' ? 'selected' : ''}>SHORT</option></select>
    <select id="f-result" aria-label="Result"><option value="">Wins & losses</option><option value="win" ${tradeFilter.result === 'win' ? 'selected' : ''}>Winners</option><option value="loss" ${tradeFilter.result === 'loss' ? 'selected' : ''}>Losers</option></select>
    <span class="muted">${shown.length} trades · <span class="${cls(s.netPnl)}">${signedMoney(s.netPnl)}</span> · PF ${num(s.profitFactor)} · win ${num(s.tradeWinPct, 1)}%</span>
  </div>
  <div class="card">${tradeTable(shown)}</div>`;
};

function openTrade(id) {
  const t = allTrades().find((x) => x.id === id);
  if (!t) return;
  const pb = state.playbooks.find((p) => p.id === t.playbookId);
  const modal = $('#modal');
  modal.innerHTML = `<form method="dialog" id="trade-form">
    <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(t.symbol)} · ${t.side} · <span class="${cls(t.netPnl)}">${signedMoney(t.netPnl)}</span></h2><button value="cancel" aria-label="Close">✕</button></div>
    <p class="muted">${date(t.openTime)} ${time(t.openTime)} → ${time(t.closeTime)} · ${t.qty} @ ${num(t.entryPrice)} → ${num(t.exitPrice)} · gross ${signedMoney(t.grossPnl)} · fees ${money(t.fees)}</p>
    <div class="grid tiles" style="margin-bottom:12px">
      <label class="field">Stop loss<input name="stopLoss" type="number" step="any" value="${t.stopLoss ?? ''}"/></label>
      <label class="field">Profit target<input name="profitTarget" type="number" step="any" value="${t.profitTarget ?? ''}"/></label>
      <div><div class="muted" style="font-size:12px">Trade risk / planned R / realized R</div><strong>${t.risk == null ? '—' : money(t.risk)} · ${num(t.plannedR)}R · ${num(t.realizedR)}R</strong></div>
    </div>
    <div class="grid two">
      <label class="field">Playbook<select name="playbookId"><option value="">— none —</option>${state.playbooks.map((p) => `<option value="${p.id}" ${p.id === t.playbookId ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}</select></label>
      <label class="field">Tags (comma separated)<input name="tags" value="${esc(t.tags.join(', '))}" placeholder="FOMO, A+ setup"/></label>
    </div>
    ${pb ? `<div class="checks" style="margin-top:10px"><strong>Rules followed</strong> <span class="muted">(${num(ruleAdherence(t, pb), 0)}%)</span>${pb.rules.map((r) => `<label><input type="checkbox" name="rule" value="${esc(r)}" ${t.rulesFollowed.includes(r) ? 'checked' : ''}/>${esc(r)}</label>`).join('')}</div>` : ''}
    <label class="field" style="margin-top:10px">Trade note<textarea name="notes">${esc(t.notes || '')}</textarea></label>
    <h2 style="margin-top:14px">Executions</h2>
    <div class="table-wrap"><table><thead><tr><th>Time</th><th>Side</th><th>Qty</th><th>Price</th><th>Fees</th></tr></thead><tbody>
      ${t.executions.map((e) => `<tr><td>${time(e.time)}</td><td>${e.side}</td><td>${e.qty}</td><td>${num(e.price)}</td><td>${money(e.fees)}</td></tr>`).join('')}</tbody></table></div>
    <div class="row" style="justify-content:flex-end;margin-top:14px"><button value="cancel">Cancel</button><button class="primary" value="save">Save</button></div>
  </form>`;
  modal.showModal();
  modal.onclose = () => {
    if (modal.returnValue !== 'save') return;
    const f = new FormData($('#trade-form'));
    const numOrNull = (v) => (v === '' ? null : Number(v));
    state.tradeMeta[id] = {
      stopLoss: numOrNull(f.get('stopLoss')),
      profitTarget: numOrNull(f.get('profitTarget')),
      playbookId: f.get('playbookId') || null,
      tags: String(f.get('tags')).split(',').map((s) => s.trim()).filter(Boolean),
      rulesFollowed: f.getAll('rule').map(String),
      notes: String(f.get('notes')),
    };
    // TradeZella files trade-specific notes into the "Trade Notes" notebook folder.
    const body = state.tradeMeta[id].notes;
    let note = state.notes.find((n) => n.tradeId === id);
    if (body && !note) state.notes.push(note = { id: uid(), folder: 'Trade Notes', tradeId: id, title: `${t.symbol} ${t.side} — ${dayKey(t.openTime)}`, body, updated: new Date().toISOString() });
    else if (note) Object.assign(note, { body, updated: new Date().toISOString() });
    save(); render();
  };
}

let notebookSel = { folder: 'Daily Journal', noteId: null };
views.notebook = () => {
  const notes = state.notes.filter((n) => n.folder === notebookSel.folder).sort((a, b) => b.updated.localeCompare(a.updated));
  const note = state.notes.find((n) => n.id === notebookSel.noteId);
  return `<h1>Notebook</h1><div class="notebook">
    <div class="card"><h2>Folders</h2><div class="list">${state.folders.map((f) => `<button data-folder="${esc(f)}" aria-pressed="${f === notebookSel.folder}">${esc(f)} <span class="muted">${state.notes.filter((n) => n.folder === f).length}</span></button>`).join('')}</div>
      <button id="add-folder" style="margin-top:10px">+ Folder</button>
      <button id="edit-template" style="margin-top:6px">Edit template</button></div>
    <div class="card"><div class="row" style="justify-content:space-between"><h2>Notes</h2><button id="add-note" class="primary">+ New</button></div>
      <div class="list">${notes.map((n) => `<button data-note="${n.id}" aria-pressed="${n.id === notebookSel.noteId}">${esc(n.title)}<br/><span class="muted">${date(n.updated)}</span></button>`).join('') || '<p class="muted">No notes yet.</p>'}</div></div>
    <div class="card">${note ? `<input id="note-title" value="${esc(note.title)}" style="width:100%;font-weight:600;margin-bottom:8px" aria-label="Title"/>
      <textarea id="note-body" style="min-height:50vh" aria-label="Note body">${esc(note.body)}</textarea>
      <div class="row" style="justify-content:space-between;margin-top:8px"><button class="danger" id="del-note">Delete</button><button class="primary" id="save-note">Save</button></div>`
      : '<p class="empty">Select or create a note.</p>'}</div>
  </div>`;
};

function upsertDayNote(day) {
  let note = state.notes.find((n) => n.folder === 'Daily Journal' && n.day === day);
  if (!note) {
    note = { id: uid(), folder: 'Daily Journal', day, title: `Daily Journal — ${day}`, body: state.templates['Daily Journal'] || '', updated: new Date().toISOString() };
    state.notes.push(note); save();
  }
  notebookSel = { folder: 'Daily Journal', noteId: note.id };
  location.hash = '#notebook';
}

let reportDim = 'symbol';
views.reports = () => {
  const trades = allTrades();
  if (!trades.length) return emptyState();
  const rows = groupReport(trades, reportKeys[reportDim]);
  const max = Math.max(1, ...rows.map((r) => Math.abs(r.netPnl)));
  const dims = { symbol: 'Symbol', tag: 'Tags', playbook: 'Playbook', weekday: 'Day of week', hour: 'Time of day (open)', side: 'Long vs short' };
  return `<h1>Reports</h1>
  <div class="row" style="margin-bottom:12px">${Object.entries(dims).map(([k, v]) => `<button data-dim="${k}" class="${k === reportDim ? 'primary' : ''}">${v}</button>`).join('')}</div>
  <div class="card">${rows.length ? `<div class="table-wrap"><table><thead><tr><th>${dims[reportDim]}</th><th>Trades</th><th>Net P&L</th><th style="width:30%"></th><th>Win %</th><th>Profit factor</th><th>Expectancy</th></tr></thead><tbody>
    ${rows.map((r) => `<tr><td><strong>${esc(r.key)}</strong></td><td>${r.trades}</td><td class="${cls(r.netPnl)}">${signedMoney(r.netPnl)}</td>
      <td><div class="bar-track" style="height:8px"><div class="bar-fill" style="width:${(Math.abs(r.netPnl) / max) * 100}%;background:${r.netPnl >= 0 ? 'var(--good)' : 'var(--bad)'}"></div></div></td>
      <td>${num(r.winPct, 1)}%</td><td>${num(r.profitFactor)}</td><td class="${cls(r.expectancy)}">${signedMoney(r.expectancy)}</td></tr>`).join('')}
  </tbody></table></div>` : '<p class="empty">No trades carry this dimension yet. Tag trades or assign playbooks from Trade View.</p>'}</div>`;
};

views.playbooks = () => {
  const trades = allTrades();
  return `<h1>Playbooks</h1>
  <div class="card" style="margin-bottom:16px"><h2>New playbook</h2>
    <form id="pb-form" class="grid two"><label class="field">Name<input name="name" required/></label><label class="field">Description<input name="description"/></label>
    <label class="field" style="grid-column:1/-1">Rules (one per line)<textarea name="rules" placeholder="Wait for opening range break&#10;Volume above 20-day average&#10;Stop below VWAP"></textarea></label>
    <div><button class="primary">Create playbook</button></div></form></div>
  ${state.playbooks.map((p) => {
    const ts = trades.filter((t) => t.playbookId === p.id);
    const s = summary(ts);
    const adherence = ts.length ? ts.reduce((a, t) => a + ruleAdherence(t, p), 0) / ts.length : null;
    return `<div class="card" style="margin-bottom:12px"><div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(p.name)}</h2><button class="danger" data-del-pb="${p.id}">Delete</button></div>
      <p class="muted">${esc(p.description)}</p>
      <p>${ts.length} trades · <span class="${cls(s.netPnl)}">${signedMoney(s.netPnl)}</span> · win ${num(s.tradeWinPct, 1)}% · PF ${num(s.profitFactor)} · expectancy ${signedMoney(s.expectancy)} · rules followed ${adherence == null ? '—' : `${num(adherence, 0)}%`}</p>
      <ul>${p.rules.map((r) => `<li>${esc(r)}</li>`).join('')}</ul></div>`;
  }).join('') || '<p class="empty">No playbooks yet.</p>'}`;
};

const TEMPLATE = 'Date,Time,Symbol,Side,Qty,Price,Fees\n01/02/24,09:31,AAPL,Buy,100,185.20,1.00\n01/02/24,09:47,AAPL,Sell,100,186.05,1.00\n';
views.import = () => `<h1>Add Trades</h1>
  <div class="grid two">
    <div class="card"><h2>Generic CSV (execution based)</h2>
      <p class="muted">One row per fill. Columns: Date (mm/dd/yy) + Time (24h or AM/PM) or a combined Date&amp;Time; Symbol; Side (Buy/Sell); Qty; Price; optional Fees and Multiplier.</p>
      <input type="file" id="csv-file" accept=".csv,text/csv" aria-label="CSV file"/>
      <textarea id="csv-text" placeholder="…or paste CSV here" style="margin-top:8px">${esc(TEMPLATE)}</textarea>
      <div class="row" style="margin-top:8px"><button class="primary" id="import-csv">Import</button><button id="dl-template">Download template</button></div>
      <p id="import-msg" class="muted" role="status"></p></div>
    <div class="card"><h2>Sample & data</h2>
      <p class="muted">${state.executions.length} executions stored locally in this browser.</p>
      <div class="row"><button id="load-demo" class="primary">Load demo account</button><button id="export">Export JSON</button><button class="danger" id="reset">Delete all data</button></div></div>
  </div>`;

function emptyState() {
  return `<div class="empty card"><h1>No trades yet</h1><p>Import a CSV of executions or load the demo account to explore.</p><button class="primary" onclick="location.hash='#import'">Add trades</button></div>`;
}

// ---------- demo data (deterministic PRNG) ----------
function demo() {
  let seed = 42;
  const rand = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const symbols = [['AAPL', 190], ['TSLA', 240], ['NVDA', 480], ['AMD', 150], ['SPY', 470], ['META', 350]];
  const execs = [];
  const fmt = (d) => d.toISOString();
  const start = new Date(); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - 70);
  const tradeTags = ['A+ setup', 'FOMO', 'Revenge trade', 'Followed plan', 'Early exit', 'Oversized'];
  const meta = {};
  for (let day = 0; day < 70; day++) {
    const d = new Date(start); d.setDate(start.getDate() + day);
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const n = 1 + Math.floor(rand() * 4);
    for (let k = 0; k < n; k++) {
      const [sym, base] = symbols[Math.floor(rand() * symbols.length)];
      const long = rand() > 0.35;
      const open = new Date(d); open.setHours(9, 30 + Math.floor(rand() * 300), 0);
      const close = new Date(open.getTime() + (3 + rand() * 60) * 60000);
      const entry = +(base * (1 + (rand() - 0.5) * 0.04)).toFixed(2);
      const win = rand() < 0.54;
      const move = entry * (win ? 0.004 + rand() * 0.012 : -(0.003 + rand() * 0.008));
      const exit = +(entry + (long ? move : -move)).toFixed(2);
      const qty = 25 * (1 + Math.floor(rand() * 6));
      execs.push({ time: fmt(open), symbol: sym, side: long ? 'BUY' : 'SELL', qty, price: entry, fees: 1, multiplier: 1 });
      execs.push({ time: fmt(close), symbol: sym, side: long ? 'SELL' : 'BUY', qty, price: exit, fees: 1, multiplier: 1 });
      const stopDist = entry * 0.006;
      meta[`${sym}@${fmt(open)}`] = {
        stopLoss: +(long ? entry - stopDist : entry + stopDist).toFixed(2),
        profitTarget: +(long ? entry + stopDist * 2 : entry - stopDist * 2).toFixed(2),
        tags: [tradeTags[win ? (rand() > 0.5 ? 0 : 3) : 1 + Math.floor(rand() * 5)]],
        playbookIdx: Math.floor(rand() * 2), rulesFollowed: win ? 3 : Math.floor(rand() * 3),
      };
    }
  }
  const playbooks = [
    { id: uid(), name: 'Opening Range Breakout', description: 'Break of the first 15-min range with volume.', rules: ['Wait for 15-min range', 'Volume > 1.5× average', 'Stop below range midpoint'] },
    { id: uid(), name: 'VWAP Reclaim', description: 'Trend continuation after reclaiming VWAP.', rules: ['Higher low above VWAP', 'Market aligned', 'Risk ≤ 1% of account'] },
  ];
  state = { ...blank(), executions: execs, playbooks };
  for (const t of buildTrades(execs).trades) {
    const m = meta[t.id.split('#')[0]];
    if (!m) continue;
    const pb = playbooks[m.playbookIdx];
    state.tradeMeta[t.id] = { stopLoss: m.stopLoss, profitTarget: m.profitTarget, tags: m.tags, playbookId: pb.id, rulesFollowed: pb.rules.slice(0, m.rulesFollowed), notes: '' };
  }
  save();
}

// ---------- router & events ----------
function render() {
  const route = (location.hash || '#dashboard').slice(1);
  const view = views[route] || views.dashboard;
  $('#view').innerHTML = view();
  document.querySelectorAll('[data-route]').forEach((a) => { if (a.dataset.route === route) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
}
window.addEventListener('hashchange', render);

document.addEventListener('click', (e) => {
  const el = e.target.closest('button, tr[data-trade]');
  if (!el) return;
  const d = el.dataset;
  if (d.trade) return openTrade(d.trade);
  if (d.cal) {
    const [y, m] = calMonth.split('-').map(Number);
    const next = new Date(y, m - 1 + Number(d.cal), 1);
    calMonth = `${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, '0')}`;
    return render();
  }
  if (d.dayNote) return upsertDayNote(d.dayNote);
  if (d.dim) { reportDim = d.dim; return render(); }
  if (d.folder) { notebookSel = { folder: d.folder, noteId: null }; return render(); }
  if (d.note) { notebookSel.noteId = d.note; return render(); }
  if (d.delPb) { state.playbooks = state.playbooks.filter((p) => p.id !== d.delPb); save(); return render(); }
  switch (el.id) {
    case 'add-folder': {
      const name = prompt('Folder name');
      if (name && !state.folders.includes(name)) { state.folders.push(name); save(); render(); }
      break;
    }
    case 'edit-template': {
      const body = prompt(`Default template for "${notebookSel.folder}"`, state.templates[notebookSel.folder] || '');
      if (body != null) { state.templates[notebookSel.folder] = body; save(); }
      break;
    }
    case 'add-note': {
      const n = { id: uid(), folder: notebookSel.folder, title: 'Untitled', body: state.templates[notebookSel.folder] || '', updated: new Date().toISOString() };
      state.notes.push(n); notebookSel.noteId = n.id; save(); render();
      break;
    }
    case 'save-note': {
      const n = state.notes.find((x) => x.id === notebookSel.noteId);
      Object.assign(n, { title: $('#note-title').value, body: $('#note-body').value, updated: new Date().toISOString() });
      if (n.tradeId) state.tradeMeta[n.tradeId] = { ...(state.tradeMeta[n.tradeId] || {}), notes: n.body };
      save(); render();
      break;
    }
    case 'del-note':
      state.notes = state.notes.filter((x) => x.id !== notebookSel.noteId); notebookSel.noteId = null; save(); render();
      break;
    case 'import-csv':
      try {
        const execs = executionsFromCsv($('#csv-text').value);
        const seen = new Set(state.executions.map((x) => JSON.stringify(x)));
        const fresh = execs.filter((x) => !seen.has(JSON.stringify(x)));
        state.executions.push(...fresh); save();
        const { openPositions } = buildTrades(state.executions);
        $('#import-msg').textContent = `Imported ${fresh.length} executions (${execs.length - fresh.length} duplicates skipped). ${openPositions.length ? `${openPositions.length} position(s) still open.` : ''}`;
      } catch (err) { $('#import-msg').textContent = `Import failed: ${err.message}`; }
      break;
    case 'dl-template': download('generic-execution-template.csv', TEMPLATE, 'text/csv'); break;
    case 'load-demo': demo(); location.hash = '#dashboard'; render(); break;
    case 'export': download('zella-journal.json', JSON.stringify(state, null, 2), 'application/json'); break;
    case 'reset': if (confirm('Delete all trades, notes and playbooks?')) { state = blank(); save(); render(); } break;
  }
});

document.addEventListener('input', (e) => {
  const map = { 'f-q': 'q', 'f-side': 'side', 'f-result': 'result' };
  if (map[e.target.id]) {
    tradeFilter[map[e.target.id]] = e.target.value;
    const pos = e.target.selectionStart;
    render();
    const again = document.getElementById(e.target.id);
    again.focus(); if (pos != null && again.setSelectionRange) again.setSelectionRange(pos, pos);
  }
});

document.addEventListener('change', async (e) => {
  if (e.target.id === 'csv-file' && e.target.files[0]) $('#csv-text').value = await e.target.files[0].text();
});

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'pb-form') return;
  e.preventDefault();
  const f = new FormData(e.target);
  state.playbooks.push({ id: uid(), name: String(f.get('name')), description: String(f.get('description')), rules: String(f.get('rules')).split('\n').map((s) => s.trim()).filter(Boolean) });
  save(); render();
});

function download(name, text, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

render();
