// Execution-based import, modelled on TradeZella's "Generic CSV" execution template:
// one row per fill; a round trip is a BUY row plus a SELL row (help article 8239862).
// Fills are grouped per symbol into trades: a trade opens when the position leaves
// zero and closes when it returns to zero. A fill that flips the position is split.

const HEADER_ALIASES = {
  date: ['date'],
  time: ['time'],
  datetime: ['date&time', 'datetime', 'date time', 'date/time', 'timestamp'],
  symbol: ['symbol', 'ticker', 'instrument'],
  side: ['side', 'action', 'buy/sell', 'b/s'],
  qty: ['qty', 'quantity', 'shares', 'contracts', 'size'],
  price: ['price', 'fill price', 'avg price'],
  fees: ['fee', 'fees', 'commission', 'commissions'],
  multiplier: ['multiplier', 'point value'],
};

export function parseCsv(text) {
  const rows = [];
  let row = [], cell = '', inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') inQuotes = false;
      else cell += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else cell += ch;
  }
  row.push(cell);
  if (row.some((c) => c.trim() !== '')) rows.push(row);
  return rows;
}

function mapHeaders(header) {
  const idx = {};
  header.forEach((h, i) => {
    const key = h.trim().toLowerCase();
    for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(key) && idx[field] === undefined) idx[field] = i;
    }
  });
  return idx;
}

// mm/dd/yy (TradeZella's documented format), mm/dd/yyyy or ISO; 24h or AM/PM time.
export function parseDateTime(dateStr, timeStr = '') {
  const s = `${dateStr} ${timeStr}`.trim();
  const iso = Date.parse(s.includes('T') ? s : s.replace(' ', 'T'));
  if (/^\d{4}-\d{2}-\d{2}/.test(s) && !Number.isNaN(iso)) return new Date(iso);
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AaPp][Mm])?)?$/);
  if (!m) throw new Error(`Unrecognised date/time: "${s}"`);
  let [, mo, d, y, hh = '0', mm = '0', ss = '0', ampm] = m;
  let year = Number(y);
  if (year < 100) year += 2000;
  let hour = Number(hh);
  if (ampm) {
    const pm = ampm.toLowerCase() === 'pm';
    if (pm && hour < 12) hour += 12;
    if (!pm && hour === 12) hour = 0;
  }
  return new Date(year, Number(mo) - 1, Number(d), hour, Number(mm), Number(ss));
}

export function executionsFromCsv(text) {
  const [header, ...body] = parseCsv(text);
  if (!header) return [];
  const idx = mapHeaders(header);
  for (const required of ['symbol', 'side', 'qty', 'price']) {
    if (idx[required] === undefined) throw new Error(`Missing column: ${required}`);
  }
  if (idx.datetime === undefined && idx.date === undefined) throw new Error('Missing column: date or date&time');
  return body.map((r, line) => {
    const get = (f) => (idx[f] === undefined ? '' : String(r[idx[f]] ?? '').trim());
    const sideRaw = get('side').toUpperCase();
    const side = sideRaw.startsWith('B') ? 'BUY' : sideRaw.startsWith('S') ? 'SELL' : null;
    if (!side) throw new Error(`Row ${line + 2}: side must be Buy or Sell`);
    const when = idx.datetime !== undefined ? parseDateTime(get('datetime')) : parseDateTime(get('date'), get('time'));
    return {
      time: when.toISOString(),
      symbol: get('symbol').toUpperCase(),
      side,
      qty: Math.abs(Number(get('qty'))),
      price: Number(get('price')),
      fees: Math.abs(Number(get('fees') || 0)),
      multiplier: Number(get('multiplier') || 1),
    };
  });
}

export function buildTrades(executions) {
  const sorted = [...executions].sort((a, b) => a.time.localeCompare(b.time));
  const open = new Map();
  const trades = [];
  let seq = 0; // disambiguates a flip: closing and re-opening on the same fill

  const close = (t) => {
    const dir = t.side === 'LONG' ? 1 : -1;
    t.entryPrice = t._entryNotional / t.qty;
    t.exitPrice = t._exitNotional / t.qty;
    t.grossPnl = round2((t.exitPrice - t.entryPrice) * t.qty * dir * t.multiplier);
    t.netPnl = round2(t.grossPnl - t.fees);
    t.fees = round2(t.fees);
    delete t._entryNotional; delete t._exitNotional; delete t._pos;
    trades.push(t);
  };

  for (const ex of sorted) {
    let remaining = ex.qty;
    let feeLeft = ex.fees;
    const signed = ex.side === 'BUY' ? 1 : -1;
    while (remaining > 0) {
      let t = open.get(ex.symbol);
      if (!t) {
        seq = trades.filter((x) => x.symbol === ex.symbol && x.closeTime === ex.time).length;
        t = {
          id: `${ex.symbol}@${ex.time}#${++seq}`,
          symbol: ex.symbol,
          side: signed > 0 ? 'LONG' : 'SHORT',
          openTime: ex.time, closeTime: null,
          qty: 0, multiplier: ex.multiplier || 1, fees: 0,
          executions: [], _pos: 0, _entryNotional: 0, _exitNotional: 0,
          stopLoss: null, profitTarget: null, tags: [], playbookId: null, rulesFollowed: [], notes: '',
        };
        open.set(ex.symbol, t);
      }
      const opening = Math.sign(t._pos) === signed || t._pos === 0;
      const fill = opening ? remaining : Math.min(remaining, Math.abs(t._pos));
      const share = feeLeft * (fill / remaining);
      feeLeft -= share; remaining -= fill;
      t.fees += share;
      t.executions.push({ ...ex, qty: fill, fees: round2(share) });
      if (opening) { t._entryNotional += fill * ex.price; t.qty += fill; }
      else t._exitNotional += fill * ex.price;
      t._pos += signed * fill;
      if (t._pos === 0) { t.closeTime = ex.time; open.delete(ex.symbol); close(t); }
    }
  }
  return { trades, openPositions: [...open.values()] };
}

function round2(n) { return Math.round(n * 100) / 100; }
