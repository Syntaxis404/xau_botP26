/**
 * stats-dashboard.ts
 * ──────────────────
 * API routes for the advanced signal statistics dashboard.
 *
 * Python writes trades/stats_dashboard.json after every signal cycle.
 * These routes serve that pre-computed JSON (zero recomputation cost).
 *
 * Routes:
 *   GET /stats/dashboard     — full stats_dashboard.json
 *   GET /stats/history       — signal_history.json (newest first, ?limit=N)
 *   GET /stats/last-signal   — most recent signal record
 *   GET /stats/summary       — KPI summary only (lightweight)
 */
import { Router, type IRouter } from "express";
import fs from "fs";
import path from "path";

const router: IRouter = Router();

const BOT_DIR        = path.resolve(process.cwd(), "../../python-app");
const DASHBOARD_FILE = path.join(BOT_DIR, "trades", "stats_dashboard.json");
const HISTORY_FILE   = path.join(BOT_DIR, "trades", "signal_history.json");

function readJson<T = unknown>(file: string, fallback: T): T {
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as T;
  } catch {
    return fallback;
  }
}

const EMPTY_DASHBOARD = {
  computed_at:        null,
  summary: {
    total_signals:          0,
    trade_signals:          0,
    filtered_signals:       0,
    pending_signals:        0,
    closed_trades:          0,
    wins:                   0,
    losses:                 0,
    win_rate:               null,
    profit_factor:          null,
    avg_rr:                 null,
    total_pnl_usd:          0,
    avg_pnl_per_trade:      0,
    best_trade_usd:         0,
    worst_trade_usd:        0,
    unique_trading_days:    0,
    signals_per_day:        0,
    trade_signals_per_day:  0,
    signals_last_7d:        0,
    trades_last_7d:         0,
    pnl_is_simulated:       true,
  },
  by_session:         {},
  by_strategy:        {},
  by_day_of_week:     {},
  accuracy_by_score:  {},
  best_hours:         [],
  simulated_drawdown: {
    max_drawdown_usd: 0,
    max_drawdown_pct: 0,
    current_equity:   0,
    peak_equity:      0,
    is_simulated:     true,
  },
  equity_curve:       [],
  last_signal:        null,
  last_trade_signal:  null,
};

/**
 * GET /stats/dashboard
 * Full pre-computed stats dashboard (all metrics).
 */
router.get("/stats/dashboard", (_req, res) => {
  const data = readJson(DASHBOARD_FILE, EMPTY_DASHBOARD);
  return res.json(data);
});

/**
 * GET /stats/summary
 * Lightweight KPI summary only — suitable for polling every few seconds.
 */
router.get("/stats/summary", (_req, res) => {
  const data = readJson(DASHBOARD_FILE, EMPTY_DASHBOARD) as typeof EMPTY_DASHBOARD;
  return res.json({
    computed_at:      data.computed_at,
    summary:          data.summary,
    last_signal:      data.last_signal,
    last_trade_signal: data.last_trade_signal,
  });
});

/**
 * GET /stats/history?limit=N&signal=BUY|SELL&outcome=win|loss|pending|filtered
 * Signal history newest-first.  Defaults: limit=50.
 */
router.get("/stats/history", (req, res) => {
  const limit   = Math.min(parseInt(String(req.query["limit"]  ?? "50"), 10), 500);
  const sigF    = String(req.query["signal"]  ?? "").toUpperCase() || null;
  const outF    = String(req.query["outcome"] ?? "").toLowerCase() || null;

  const raw     = readJson<unknown[]>(HISTORY_FILE, []);
  let entries   = Array.isArray(raw) ? (raw as Record<string, unknown>[]) : [];

  if (sigF) entries = entries.filter(e => String(e["signal"] ?? "").toUpperCase() === sigF);
  if (outF) entries = entries.filter(e => String(e["outcome"] ?? "").toLowerCase() === outF);

  const newest  = [...entries].reverse().slice(0, limit);
  return res.json({ count: newest.length, history: newest });
});

/**
 * GET /stats/last-signal
 * The most recent signal record (any type).
 */
router.get("/stats/last-signal", (_req, res) => {
  const raw   = readJson<unknown[]>(HISTORY_FILE, []);
  const arr   = Array.isArray(raw) ? raw : [];
  const last  = arr.length > 0 ? arr[arr.length - 1] : null;
  const trade = [...arr].reverse().find(
    (e) => ["BUY", "SELL"].includes(String((e as Record<string,unknown>)["signal"] ?? ""))
  ) ?? null;

  return res.json({ last_signal: last, last_trade_signal: trade });
});

export default router;
