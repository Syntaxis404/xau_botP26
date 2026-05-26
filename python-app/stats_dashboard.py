"""
stats_dashboard.py
──────────────────
Advanced trading statistics dashboard.

Computes rich metrics from signal_history.json and persists them to
trades/stats_dashboard.json so the Node.js API and React dashboard can
serve them without recomputing on every request.

JSON schema (trades/stats_dashboard.json):
  computed_at        — ISO UTC string
  summary            — high-level KPIs (winrate, pf, avg_rr, signals, pnl)
  by_session         — per-session breakdown {count, wins, losses, win_rate, avg_rr, pnl}
  by_strategy        — per-strategy breakdown
  by_day_of_week     — Mon-Sun breakdown {count, wins, win_rate}
  accuracy_by_score  — bucketed by score tier (<50, 50-70, 70-85, 85+)
  best_hours         — top UTC hours by win rate (min 3 closed signals)
  signals_per_day    — rolling 7-day and all-time averages
  simulated_drawdown — peak drawdown from cumulative P&L curve
  equity_curve       — [{ date, cumulative_pnl, drawdown }] for chart
  last_signal        — most recent signal full record
  last_trade_signal  — most recent BUY or SELL signal (excl NO TRADE)

Usage:
    from stats_dashboard import refresh, get_dashboard

    # After each signal cycle:
    refresh()

    # Read computed stats (dict — may be empty dict if not computed yet):
    data = get_dashboard()
"""

from __future__ import annotations

import json
import os
from collections import defaultdict
from datetime import datetime, timezone
from typing import Any

try:
    from config import TRADES_DIR
except ImportError:
    TRADES_DIR = os.path.join(os.path.dirname(__file__), "trades")

_HISTORY_FILE   = os.path.join(TRADES_DIR, "signal_history.json")
_DASHBOARD_FILE = os.path.join(TRADES_DIR, "stats_dashboard.json")

os.makedirs(TRADES_DIR, exist_ok=True)


# ── IO ─────────────────────────────────────────────────────────────────────────

def _load_history() -> list[dict]:
    try:
        with open(_HISTORY_FILE) as f:
            data = json.load(f)
        return data if isinstance(data, list) else []
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def _save_dashboard(data: dict) -> None:
    tmp = _DASHBOARD_FILE + ".tmp"
    try:
        with open(tmp, "w") as f:
            json.dump(data, f, indent=2, default=str)
        os.replace(tmp, _DASHBOARD_FILE)
    except Exception as e:
        print(f"[stats_dashboard] save error: {e}")


def get_dashboard() -> dict:
    """Return the last computed dashboard JSON (empty dict if not available)."""
    try:
        with open(_DASHBOARD_FILE) as f:
            return json.load(f)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


# ── Helpers ────────────────────────────────────────────────────────────────────

def _win_rate(wins: int, total: int) -> float | None:
    if total == 0:
        return None
    return round(wins / total * 100, 1)


def _safe_mean(values: list[float]) -> float | None:
    return round(sum(values) / len(values), 2) if values else None


def _profit_factor(win_pnls: list[float], loss_pnls: list[float]) -> float | None:
    gross_win  = sum(p for p in win_pnls  if p is not None and p > 0)
    gross_loss = abs(sum(p for p in loss_pnls if p is not None and p < 0))
    if gross_loss == 0:
        return None if gross_win == 0 else 999.0
    return round(gross_win / gross_loss, 2)


def _simulated_pnl(outcome: str, rr: float | None, unit: float = 10.0) -> float | None:
    """
    When pnl_usd is unavailable (signals-only mode), simulate P&L:
      win  → +unit * rr  (or +unit if rr unknown)
      loss → -unit
    """
    if outcome == "win":
        return unit * (rr or 1.0)
    if outcome == "loss":
        return -unit
    return None


def _parse_ts(ts: str) -> datetime | None:
    try:
        return datetime.fromisoformat(ts.replace("Z", "+00:00"))
    except Exception:
        return None


# ── Core compute ───────────────────────────────────────────────────────────────

def compute(entries: list[dict]) -> dict:
    """Compute all advanced statistics from a list of signal history entries."""

    # Partition entries
    all_entries     = entries
    trade_entries   = [e for e in entries if e.get("signal") in ("BUY", "SELL")]
    closed          = [e for e in trade_entries if e.get("outcome") in ("win", "loss")]
    wins            = [e for e in closed if e.get("outcome") == "win"]
    losses          = [e for e in closed if e.get("outcome") == "loss"]
    pending         = [e for e in trade_entries if e.get("outcome") == "pending"]
    filtered        = [e for e in entries if e.get("outcome") == "filtered"]

    # ── Summary KPIs ──────────────────────────────────────────────────────────
    win_rate = _win_rate(len(wins), len(closed))

    # P&L — use real values when available, simulated otherwise
    def _pnl(e: dict) -> float | None:
        if e.get("pnl_usd") is not None:
            return float(e["pnl_usd"])
        return _simulated_pnl(e.get("outcome", ""), e.get("rr_ratio"))

    closed_pnls = [_pnl(e) for e in closed]
    closed_pnls = [p for p in closed_pnls if p is not None]
    total_pnl   = round(sum(closed_pnls), 2) if closed_pnls else 0.0

    win_pnls  = [_pnl(e) for e in wins  if _pnl(e) is not None]
    loss_pnls = [_pnl(e) for e in losses if _pnl(e) is not None]

    rr_values = [float(e["rr_ratio"]) for e in closed if e.get("rr_ratio") is not None]
    avg_rr    = _safe_mean(rr_values)

    # Signals per day
    dates_all   = [e["timestamp"][:10] for e in all_entries   if e.get("timestamp")]
    dates_trade = [e["timestamp"][:10] for e in trade_entries if e.get("timestamp")]
    unique_days  = len(set(dates_all))
    signals_per_day_all   = round(len(all_entries)   / unique_days, 1) if unique_days else 0.0
    signals_per_day_trade = round(len(trade_entries) / unique_days, 1) if unique_days else 0.0

    # 7-day rolling count
    now = datetime.now(timezone.utc)
    entries_7d = [
        e for e in all_entries
        if e.get("timestamp") and (now - (_parse_ts(e["timestamp"]) or now)).days < 7
    ]
    trades_7d = [e for e in entries_7d if e.get("signal") in ("BUY", "SELL")]

    summary = {
        "total_signals":       len(all_entries),
        "trade_signals":       len(trade_entries),
        "filtered_signals":    len(filtered),
        "pending_signals":     len(pending),
        "closed_trades":       len(closed),
        "wins":                len(wins),
        "losses":              len(losses),
        "win_rate":            win_rate,
        "profit_factor":       _profit_factor(win_pnls, loss_pnls),
        "avg_rr":              avg_rr,
        "total_pnl_usd":       total_pnl,
        "avg_pnl_per_trade":   round(total_pnl / len(closed_pnls), 2) if closed_pnls else 0.0,
        "best_trade_usd":      round(max(win_pnls),  2) if win_pnls  else 0.0,
        "worst_trade_usd":     round(min(loss_pnls), 2) if loss_pnls else 0.0,
        "unique_trading_days": unique_days,
        "signals_per_day":     signals_per_day_all,
        "trade_signals_per_day": signals_per_day_trade,
        "signals_last_7d":     len(entries_7d),
        "trades_last_7d":      len(trades_7d),
        "pnl_is_simulated":    not any(e.get("pnl_usd") is not None for e in closed),
    }

    # ── By session ────────────────────────────────────────────────────────────
    session_data: dict[str, dict] = defaultdict(lambda: {
        "count": 0, "wins": 0, "losses": 0, "rr_values": [], "pnl_values": [],
    })
    for e in trade_entries:
        sess = e.get("session") or "Unknown"
        session_data[sess]["count"] += 1
        if e.get("outcome") == "win":
            session_data[sess]["wins"] += 1
            pnl = _pnl(e)
            if pnl is not None:
                session_data[sess]["pnl_values"].append(pnl)
            if e.get("rr_ratio") is not None:
                session_data[sess]["rr_values"].append(float(e["rr_ratio"]))
        elif e.get("outcome") == "loss":
            session_data[sess]["losses"] += 1
            pnl = _pnl(e)
            if pnl is not None:
                session_data[sess]["pnl_values"].append(pnl)

    by_session: dict[str, dict] = {}
    for sess, d in session_data.items():
        total_closed = d["wins"] + d["losses"]
        by_session[sess] = {
            "count":    d["count"],
            "wins":     d["wins"],
            "losses":   d["losses"],
            "win_rate": _win_rate(d["wins"], total_closed),
            "avg_rr":   _safe_mean(d["rr_values"]),
            "total_pnl": round(sum(d["pnl_values"]), 2),
        }

    # ── By strategy ───────────────────────────────────────────────────────────
    strat_data: dict[str, dict] = defaultdict(lambda: {
        "count": 0, "wins": 0, "losses": 0, "pnl_values": [],
    })
    for e in trade_entries:
        strat = e.get("strategy") or "unknown"
        strat_data[strat]["count"] += 1
        if e.get("outcome") == "win":
            strat_data[strat]["wins"] += 1
            pnl = _pnl(e)
            if pnl is not None:
                strat_data[strat]["pnl_values"].append(pnl)
        elif e.get("outcome") == "loss":
            strat_data[strat]["losses"] += 1
            pnl = _pnl(e)
            if pnl is not None:
                strat_data[strat]["pnl_values"].append(pnl)

    by_strategy: dict[str, dict] = {}
    for strat, d in strat_data.items():
        total_closed = d["wins"] + d["losses"]
        by_strategy[strat] = {
            "count":     d["count"],
            "wins":      d["wins"],
            "losses":    d["losses"],
            "win_rate":  _win_rate(d["wins"], total_closed),
            "total_pnl": round(sum(d["pnl_values"]), 2),
        }

    # ── By day of week ────────────────────────────────────────────────────────
    _DAY_NAMES = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    day_data: dict[str, dict] = defaultdict(lambda: {"count": 0, "wins": 0, "losses": 0})
    for e in trade_entries:
        ts = _parse_ts(e.get("timestamp", ""))
        if ts is None:
            continue
        day = _DAY_NAMES[ts.weekday()]
        day_data[day]["count"] += 1
        if e.get("outcome") == "win":
            day_data[day]["wins"] += 1
        elif e.get("outcome") == "loss":
            day_data[day]["losses"] += 1

    by_day_of_week = {
        day: {
            "count":    day_data[day]["count"],
            "wins":     day_data[day]["wins"],
            "losses":   day_data[day]["losses"],
            "win_rate": _win_rate(day_data[day]["wins"], day_data[day]["wins"] + day_data[day]["losses"]),
        }
        for day in _DAY_NAMES
    }

    # ── Accuracy by score tier ─────────────────────────────────────────────────
    _TIERS = [
        ("EXTREME (85+)",   lambda s: s >= 85),
        ("HIGH (70-84)",     lambda s: 70 <= s < 85),
        ("MEDIUM (50-69)",   lambda s: 50 <= s < 70),
        ("LOW (<50)",        lambda s: s < 50),
    ]
    accuracy_by_score: dict[str, dict] = {}
    for tier_label, predicate in _TIERS:
        tier_closed = [e for e in closed if predicate(e.get("score") or 0)]
        tier_wins   = [e for e in tier_closed if e.get("outcome") == "win"]
        accuracy_by_score[tier_label] = {
            "count":    len(tier_closed),
            "wins":     len(tier_wins),
            "win_rate": _win_rate(len(tier_wins), len(tier_closed)),
        }

    # ── Best hours (UTC) ──────────────────────────────────────────────────────
    hour_data: dict[int, dict] = defaultdict(lambda: {"count": 0, "wins": 0, "losses": 0})
    for e in closed:
        ts = _parse_ts(e.get("timestamp", ""))
        if ts is None:
            continue
        h = ts.hour
        hour_data[h]["count"] += 1
        if e.get("outcome") == "win":
            hour_data[h]["wins"] += 1
        else:
            hour_data[h]["losses"] += 1

    best_hours = []
    for hour, d in sorted(hour_data.items()):
        total_h = d["wins"] + d["losses"]
        if total_h < 3:
            continue
        best_hours.append({
            "hour":     hour,
            "count":    total_h,
            "wins":     d["wins"],
            "win_rate": _win_rate(d["wins"], total_h),
        })
    best_hours.sort(key=lambda x: (x["win_rate"] or 0, x["count"]), reverse=True)
    best_hours = best_hours[:8]

    # ── Equity curve + simulated drawdown ─────────────────────────────────────
    sorted_closed = sorted(
        [e for e in closed if e.get("timestamp")],
        key=lambda e: e["timestamp"],
    )

    equity_curve  = []
    cumulative    = 0.0
    peak          = 0.0
    max_drawdown  = 0.0
    max_dd_pct    = 0.0

    for e in sorted_closed:
        pnl = _pnl(e)
        if pnl is None:
            continue
        cumulative += pnl
        if cumulative > peak:
            peak = cumulative
        dd = peak - cumulative
        if dd > max_drawdown:
            max_drawdown = dd
            max_dd_pct   = (dd / peak * 100) if peak > 0 else 0.0
        equity_curve.append({
            "time":           e.get("timestamp", "")[:10],
            "cumulative_pnl": round(cumulative, 2),
            "drawdown":       round(cumulative - peak, 2),
            "result":         e.get("outcome"),
        })

    simulated_drawdown = {
        "max_drawdown_usd": round(max_drawdown, 2),
        "max_drawdown_pct": round(max_dd_pct, 1),
        "current_equity":   round(cumulative, 2),
        "peak_equity":      round(peak, 2),
        "is_simulated":     not any(e.get("pnl_usd") is not None for e in closed),
    }

    # ── Last signals ──────────────────────────────────────────────────────────
    reversed_entries = list(reversed(all_entries))
    last_signal      = reversed_entries[0] if reversed_entries else None
    last_trade       = next(
        (e for e in reversed_entries if e.get("signal") in ("BUY", "SELL")), None
    )

    return {
        "computed_at":        datetime.now(timezone.utc).isoformat(),
        "summary":            summary,
        "by_session":         by_session,
        "by_strategy":        by_strategy,
        "by_day_of_week":     by_day_of_week,
        "accuracy_by_score":  accuracy_by_score,
        "best_hours":         best_hours,
        "simulated_drawdown": simulated_drawdown,
        "equity_curve":       equity_curve[-200:],  # keep last 200 points
        "last_signal":        last_signal,
        "last_trade_signal":  last_trade,
    }


# ── Public API ─────────────────────────────────────────────────────────────────

def refresh() -> dict:
    """
    Recompute all advanced stats from signal_history.json and persist to
    stats_dashboard.json.

    Returns the computed stats dict.  Non-fatal: exceptions are caught and
    printed so they never crash the calling bot cycle.
    """
    try:
        entries = _load_history()
        data    = compute(entries)
        _save_dashboard(data)
        return data
    except Exception as exc:
        print(f"[stats_dashboard] refresh error: {exc}")
        return {}


def format_performance_telegram() -> str:
    """Return a compact Telegram-formatted performance summary."""
    d = get_dashboard()
    if not d:
        return "📊 Sin datos todavía — el dashboard se genera tras el primer ciclo."

    s   = d.get("summary", {})
    wr  = s.get("win_rate")
    pf  = s.get("profit_factor")
    rr  = s.get("avg_rr")
    pnl = s.get("total_pnl_usd", 0.0)
    sim = s.get("pnl_is_simulated", True)

    wr_str  = f"{wr:.1f}%" if wr  is not None else "—"
    pf_str  = f"{pf:.2f}"  if pf  is not None else "—"
    rr_str  = f"{rr:.2f}"  if rr  is not None else "—"
    pnl_pfx = "+" if pnl >= 0 else ""
    sim_note = " _(simulado)_" if sim else ""

    lines = [
        "📊 *PERFORMANCE — XAU/USD*",
        "─────────────────────────────────────────",
        "",
        f"🎯 Win Rate:       *{wr_str}*",
        f"⚖️ Profit Factor:  *{pf_str}*",
        f"📐 R:R Promedio:   *{rr_str}*",
        f"💰 P&L total:      *{pnl_pfx}${pnl:.2f}*{sim_note}",
        "",
        f"── Señales ─────────────────────────────",
        f"📤 Total enviadas:  {s.get('trade_signals', 0)}",
        f"✅ Ganadas:         {s.get('wins', 0)}",
        f"❌ Perdidas:        {s.get('losses', 0)}",
        f"⏳ Pendientes:      {s.get('pending_signals', 0)}",
        f"📅 Días activos:    {s.get('unique_trading_days', 0)}",
        f"📈 Señales/día:     {s.get('trade_signals_per_day', 0.0):.1f}",
        "",
        "── Por sesión ──────────────────────────",
    ]

    for sess, sd in sorted(d.get("by_session", {}).items()):
        wr_s = f"{sd['win_rate']:.1f}%" if sd["win_rate"] is not None else "—"
        lines.append(f"  {sess:<10} {sd['count']:>3} señales  WR:{wr_s}")

    dd = d.get("simulated_drawdown", {})
    lines += [
        "",
        "── Drawdown ────────────────────────────",
        f"📉 Max drawdown:   ${dd.get('max_drawdown_usd', 0):.2f} ({dd.get('max_drawdown_pct', 0):.1f}%)",
        f"💼 Equity actual:  ${dd.get('current_equity', 0):.2f}{sim_note}",
        "",
        f"⏰ {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
    ]
    return "\n".join(lines)


def format_last_signal_telegram() -> str:
    """Return a Telegram-formatted block for the last signal."""
    d = get_dashboard()
    sig = d.get("last_trade_signal") or d.get("last_signal")
    if not sig:
        return "📡 Sin señales registradas todavía."

    direction = sig.get("signal", "?")
    d_icon = {"BUY": "🟢", "SELL": "🔴"}.get(direction, "⚪")
    score  = sig.get("score", "?")
    grade  = sig.get("grade", "?")
    sess   = sig.get("session", "?")
    strat  = sig.get("strategy", "?")
    regime = sig.get("regime", "?")
    entry  = sig.get("entry_price")
    sl     = sig.get("sl")
    tp     = sig.get("tp")
    rr     = sig.get("rr_ratio")
    warn   = sig.get("warnings", [])
    ts     = sig.get("timestamp", "")[:16].replace("T", " ")
    outcome = sig.get("outcome", "pending")

    outcome_icon = {"win": "✅", "loss": "❌", "pending": "⏳", "filtered": "🚫"}.get(outcome, "❓")

    lines = [
        f"{d_icon} *ÚLTIMA SEÑAL — XAU/USD*",
        "─────────────────────────────────────────",
        f"📡 Señal:        {direction}  {outcome_icon} {outcome}",
        f"🎯 Score:        {score}/100 — {grade}",
        f"🕐 Hora:         {ts} UTC",
        f"📊 Sesión:       {sess}",
        f"🔧 Estrategia:   {strat}",
        f"🌊 Régimen:      {regime}",
        "",
        "── Niveles ─────────────────────────────",
        f"📍 Entry:   {entry}" if entry else "📍 Entry:   —",
        f"🛑 SL:      {sl}"    if sl    else "🛑 SL:      —",
        f"🎯 TP:      {tp}"    if tp    else "🎯 TP:      —",
        f"📐 R:R:     {rr:.2f}" if rr  else "📐 R:R:     —",
    ]
    if warn:
        lines += ["", "⚠️ " + "  ⚠️ ".join(warn[:3])]

    lines += ["", f"⏰ {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}"]
    return "\n".join(lines)


def format_history_telegram(limit: int = 10) -> str:
    """Return a Telegram-formatted recent signal history table."""
    entries = _load_history()
    recent  = list(reversed(entries))[:limit]

    if not recent:
        return "📋 Sin historial de señales todavía."

    lines = [f"📋 *HISTORIAL — últimas {min(limit, len(recent))} señales*",
             "─────────────────────────────────────────"]

    for e in recent:
        sig     = e.get("signal", "?")
        outcome = e.get("outcome", "?")
        score   = e.get("score", "?")
        sess    = e.get("session", "?")[:6]
        ts      = e.get("timestamp", "")[:16].replace("T", " ")

        d_icon = {"BUY": "🟢", "SELL": "🔴"}.get(sig, "⚪")
        o_icon = {"win": "✅", "loss": "❌", "pending": "⏳", "filtered": "🚫"}.get(outcome, "❓")

        pnl = e.get("pnl_usd")
        pnl_str = f" ${pnl:+.1f}" if pnl is not None else ""

        lines.append(f"{d_icon}{o_icon} {sig:<8} {score:>3}pts {sess:<7} {ts[:10]}{pnl_str}")

    d = get_dashboard()
    s = d.get("summary", {})
    wr = s.get("win_rate")
    wr_str = f"{wr:.1f}%" if wr is not None else "—"
    lines += [
        "",
        f"📊 Win Rate: *{wr_str}* · Total: {s.get('trade_signals', 0)} señales",
        f"⏰ {datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
    ]
    return "\n".join(lines)
