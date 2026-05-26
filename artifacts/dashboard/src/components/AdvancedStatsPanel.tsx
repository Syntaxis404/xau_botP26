/**
 * AdvancedStatsPanel.tsx
 * ──────────────────────
 * Advanced signal statistics dashboard panel.
 * Reads from GET /stats/dashboard (pre-computed by Python stats_dashboard.py).
 *
 * Sections:
 *   - KPI summary row (winrate, PF, avg R:R, P&L, signals/day)
 *   - Win rate gauge bar
 *   - By-session accuracy table
 *   - Score tier accuracy bars
 *   - Equity curve mini-chart
 *   - Signal frequency by day-of-week
 *   - Best hours table
 *   - Last trade signal card
 */

import { useQuery } from "@tanstack/react-query";
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine, LineChart, Line, Cell,
} from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import {
  TrendingUp, TrendingDown, Target, Clock, BarChart2,
  Activity, Award, AlertTriangle, Zap, ChevronRight,
} from "lucide-react";

// ── Types ──────────────────────────────────────────────────────────────────────

interface Summary {
  total_signals: number;
  trade_signals: number;
  filtered_signals: number;
  pending_signals: number;
  closed_trades: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  profit_factor: number | null;
  avg_rr: number | null;
  total_pnl_usd: number;
  avg_pnl_per_trade: number;
  best_trade_usd: number;
  worst_trade_usd: number;
  unique_trading_days: number;
  signals_per_day: number;
  trade_signals_per_day: number;
  signals_last_7d: number;
  trades_last_7d: number;
  pnl_is_simulated: boolean;
}

interface SessionStat {
  count: number;
  wins: number;
  losses: number;
  win_rate: number | null;
  avg_rr: number | null;
  total_pnl: number;
}

interface ScoreTier {
  count: number;
  wins: number;
  win_rate: number | null;
}

interface HourStat {
  hour: number;
  count: number;
  wins: number;
  win_rate: number | null;
}

interface DayOfWeek {
  count: number;
  wins: number;
  losses: number;
  win_rate: number | null;
}

interface DrawdownInfo {
  max_drawdown_usd: number;
  max_drawdown_pct: number;
  current_equity: number;
  peak_equity: number;
  is_simulated: boolean;
}

interface EquityPoint {
  time: string;
  cumulative_pnl: number;
  drawdown: number;
  result: string;
}

interface SignalRecord {
  signal: string;
  score: number;
  grade: string;
  session: string;
  strategy: string;
  regime: string;
  entry_price: number | null;
  sl: number | null;
  tp: number | null;
  rr_ratio: number | null;
  timestamp: string;
  outcome: string;
  warnings: string[];
}

interface DashboardData {
  computed_at: string | null;
  summary: Summary;
  by_session: Record<string, SessionStat>;
  by_strategy: Record<string, { count: number; wins: number; losses: number; win_rate: number | null; total_pnl: number }>;
  by_day_of_week: Record<string, DayOfWeek>;
  accuracy_by_score: Record<string, ScoreTier>;
  best_hours: HourStat[];
  simulated_drawdown: DrawdownInfo;
  equity_curve: EquityPoint[];
  last_signal: SignalRecord | null;
  last_trade_signal: SignalRecord | null;
}

// ── Helpers ────────────────────────────────────────────────────────────────────

const fmt = {
  pct:   (v: number | null) => v == null ? "—" : `${v.toFixed(1)}%`,
  num2:  (v: number | null) => v == null ? "—" : v.toFixed(2),
  usd:   (v: number)        => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2 }).format(v),
  time:  (iso: string)      => iso.slice(0, 16).replace("T", " ") + " UTC",
};

const muted = "text-muted-foreground";
const green = "text-emerald-400";
const red   = "text-red-400";
const wrColor = (wr: number | null) => wr == null ? muted : wr >= 55 ? green : wr >= 45 ? "text-amber-400" : red;
const pnlColor = (v: number) => v > 0 ? green : v < 0 ? red : muted;

// ── Sub-components ─────────────────────────────────────────────────────────────

function KpiCard({
  label, value, sub, icon: Icon, highlight,
}: {
  label: string;
  value: React.ReactNode;
  sub?: React.ReactNode;
  icon?: React.FC<{ className?: string }>;
  highlight?: "green" | "red" | "amber" | "blue" | "none";
}) {
  const colors: Record<string, string> = {
    green: "border-emerald-500/25 bg-emerald-500/5",
    red:   "border-red-500/25 bg-red-500/5",
    amber: "border-amber-500/25 bg-amber-500/5",
    blue:  "border-blue-500/25 bg-blue-500/5",
    none:  "border-border/40 bg-background/40",
  };
  const cls = colors[highlight ?? "none"];
  return (
    <div className={`border rounded-md p-3 ${cls}`}>
      <div className={`text-[10px] uppercase tracking-widest mb-1 flex items-center gap-1 ${muted}`}>
        {Icon && <Icon className="w-3 h-3" />}
        {label}
      </div>
      <div className="text-sm font-bold font-mono leading-tight">{value}</div>
      {sub && <div className={`text-[10px] mt-0.5 ${muted}`}>{sub}</div>}
    </div>
  );
}

function WinRateBar({ wr }: { wr: number | null }) {
  const pct = wr ?? 0;
  const color = pct >= 55 ? "bg-emerald-500" : pct >= 45 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="space-y-1">
      <div className="flex justify-between text-[10px]">
        <span className={muted}>Win Rate</span>
        <span className={`font-mono font-semibold ${wrColor(wr)}`}>{fmt.pct(wr)}</span>
      </div>
      <div className="h-1.5 w-full rounded-full bg-border/30">
        <div
          className={`h-1.5 rounded-full transition-all duration-700 ${color}`}
          style={{ width: `${Math.min(pct, 100)}%` }}
        />
      </div>
      <div className="flex justify-between text-[9px] text-muted-foreground/60">
        <span>0%</span>
        <span>50%</span>
        <span>100%</span>
      </div>
    </div>
  );
}

function SessionTable({ bySession }: { bySession: Record<string, SessionStat> }) {
  const sessions = Object.entries(bySession).sort((a, b) => b[1].count - a[1].count);
  if (sessions.length === 0) return (
    <div className={`text-xs ${muted} italic`}>No session data yet</div>
  );

  const SESSION_ICONS: Record<string, string> = {
    "London":    "🇬🇧",
    "New York":  "🗽",
    "Asian":     "🌏",
    "Sydney":    "🦘",
    "Overlap":   "⚡",
    "Off-Hours": "🌙",
    "Unknown":   "❓",
  };

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-xs">
        <thead>
          <tr className={`${muted} text-[10px] uppercase tracking-wider border-b border-border/30`}>
            <th className="text-left py-1.5 font-medium">Session</th>
            <th className="text-right py-1.5 font-medium">Signals</th>
            <th className="text-right py-1.5 font-medium">W/L</th>
            <th className="text-right py-1.5 font-medium">Win Rate</th>
            <th className="text-right py-1.5 font-medium">Avg R:R</th>
            <th className="text-right py-1.5 font-medium">P&L</th>
          </tr>
        </thead>
        <tbody>
          {sessions.map(([name, s]) => (
            <tr key={name} className="border-b border-border/20 hover:bg-muted/10 transition-colors">
              <td className="py-1.5 font-medium">
                {SESSION_ICONS[name] ?? "📍"} {name}
              </td>
              <td className="text-right py-1.5 font-mono">{s.count}</td>
              <td className={`text-right py-1.5 font-mono text-[11px]`}>
                <span className={green}>{s.wins}</span>
                <span className={muted}>/</span>
                <span className={red}>{s.losses}</span>
              </td>
              <td className={`text-right py-1.5 font-mono font-semibold ${wrColor(s.win_rate)}`}>
                {fmt.pct(s.win_rate)}
              </td>
              <td className={`text-right py-1.5 font-mono ${muted}`}>
                {fmt.num2(s.avg_rr)}
              </td>
              <td className={`text-right py-1.5 font-mono ${pnlColor(s.total_pnl)}`}>
                {s.total_pnl >= 0 ? "+" : ""}{s.total_pnl.toFixed(1)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function ScoreTierBars({ tiers }: { tiers: Record<string, ScoreTier> }) {
  const tierOrder = ["EXTREME (85+)", "HIGH (70-84)", "MEDIUM (50-69)", "LOW (<50)"];
  const tierColors: Record<string, string> = {
    "EXTREME (85+)": "bg-emerald-500",
    "HIGH (70-84)":  "bg-blue-500",
    "MEDIUM (50-69)":"bg-amber-500",
    "LOW (<50)":     "bg-red-500",
  };

  return (
    <div className="space-y-2.5">
      {tierOrder.map(tier => {
        const d = tiers[tier];
        if (!d) return null;
        const wr  = d.win_rate ?? 0;
        const cls = tierColors[tier] ?? "bg-gray-500";
        return (
          <div key={tier} className="space-y-0.5">
            <div className="flex justify-between text-[10px]">
              <span className={muted}>{tier}</span>
              <span className={`font-mono font-semibold ${wrColor(d.win_rate)}`}>
                {fmt.pct(d.win_rate)}
                <span className={`ml-1 ${muted} font-normal`}>({d.count} señales)</span>
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-border/30">
              <div
                className={`h-1.5 rounded-full transition-all duration-700 ${cls}`}
                style={{ width: `${Math.min(wr, 100)}%` }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

function EquityCurveChart({ data }: { data: EquityPoint[] }) {
  if (!data || data.length < 2) return (
    <div className={`flex items-center justify-center h-32 text-xs ${muted} border border-dashed border-border/30 rounded`}>
      La curva de equity aparecerá tras cerrar al menos 2 operaciones
    </div>
  );

  const isPositive = data[data.length - 1].cumulative_pnl >= 0;
  const lineColor  = isPositive ? "#10b981" : "#ef4444";

  return (
    <ResponsiveContainer width="100%" height={120}>
      <LineChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" />
        <XAxis dataKey="time" tick={false} axisLine={false} tickLine={false} />
        <YAxis
          tick={{ fontSize: 9, fill: "rgba(255,255,255,0.4)" }}
          axisLine={false} tickLine={false} width={42}
          tickFormatter={v => `$${v}`}
        />
        <Tooltip
          contentStyle={{ background: "#1a1a2e", border: "1px solid rgba(255,255,255,0.1)", fontSize: 10 }}
          formatter={(v: number) => [`$${v.toFixed(2)}`, "Equity"]}
          labelFormatter={(l) => String(l).slice(0, 10)}
        />
        <ReferenceLine y={0} stroke="rgba(255,255,255,0.2)" strokeDasharray="4 4" />
        <Line
          type="monotone" dataKey="cumulative_pnl"
          stroke={lineColor} strokeWidth={1.5} dot={false}
          activeDot={{ r: 3 }}
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

function DayOfWeekChart({ byDay }: { byDay: Record<string, DayOfWeek> }) {
  const dayOrder = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const data = dayOrder.map(d => ({
    day:      d,
    count:    byDay[d]?.count ?? 0,
    win_rate: byDay[d]?.win_rate ?? 0,
    wins:     byDay[d]?.wins ?? 0,
    losses:   byDay[d]?.losses ?? 0,
  }));

  if (data.every(d => d.count === 0)) return (
    <div className={`flex items-center justify-center h-24 text-xs ${muted} border border-dashed border-border/30 rounded`}>
      Sin datos por día todavía
    </div>
  );

  return (
    <ResponsiveContainer width="100%" height={90}>
      <BarChart data={data} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" vertical={false} />
        <XAxis dataKey="day" tick={{ fontSize: 9, fill: "rgba(255,255,255,0.5)" }} axisLine={false} tickLine={false} />
        <YAxis tick={{ fontSize: 9, fill: "rgba(255,255,255,0.4)" }} axisLine={false} tickLine={false} width={22} />
        <Tooltip
          contentStyle={{ background: "#1a1a2e", border: "1px solid rgba(255,255,255,0.1)", fontSize: 10 }}
          formatter={(v: number, name: string) => [
            name === "win_rate" ? `${v.toFixed(1)}%` : v,
            name === "win_rate" ? "Win Rate" : "Señales",
          ]}
        />
        <Bar dataKey="count" fill="rgba(99,102,241,0.6)" radius={[2,2,0,0]} name="count">
          {data.map((d, i) => (
            <Cell
              key={i}
              fill={d.win_rate >= 55 ? "rgba(16,185,129,0.7)" : d.win_rate >= 45 ? "rgba(245,158,11,0.7)" : "rgba(99,102,241,0.5)"}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

function LastSignalCard({ sig }: { sig: SignalRecord | null }) {
  if (!sig) return (
    <div className={`text-xs ${muted} italic`}>Sin señal reciente</div>
  );

  const dir     = sig.signal;
  const dirCls  = dir === "BUY" ? green : dir === "SELL" ? red : muted;
  const dirIcon = dir === "BUY" ? "▲" : dir === "SELL" ? "▼" : "●";
  const outcomeIcon: Record<string, string> = {
    win: "✅", loss: "❌", pending: "⏳", filtered: "🚫",
  };

  return (
    <div className="grid grid-cols-2 gap-2 text-xs">
      <div className="col-span-2 flex items-center gap-2">
        <span className={`font-bold text-base font-mono ${dirCls}`}>{dirIcon} {dir}</span>
        <Badge variant="outline" className="text-[9px] rounded-sm px-1">
          {outcomeIcon[sig.outcome] ?? "❓"} {sig.outcome}
        </Badge>
        <span className={`${muted} text-[10px] ml-auto`}>{fmt.time(sig.timestamp)}</span>
      </div>

      <div className="space-y-1">
        <div className={`text-[9px] uppercase tracking-wider ${muted}`}>Score</div>
        <div className="font-mono font-semibold">{sig.score}/100</div>
        <div className={`text-[10px] ${muted}`}>{sig.grade}</div>
      </div>
      <div className="space-y-1">
        <div className={`text-[9px] uppercase tracking-wider ${muted}`}>Session</div>
        <div className="font-mono font-semibold">{sig.session}</div>
        <div className={`text-[10px] ${muted}`}>{sig.strategy}</div>
      </div>

      {sig.entry_price != null && (
        <div className="col-span-2 border-t border-border/20 pt-2 grid grid-cols-3 gap-2 font-mono text-[11px]">
          <div>
            <div className={`text-[9px] ${muted}`}>Entry</div>
            <div className="font-semibold">{sig.entry_price}</div>
          </div>
          {sig.sl != null && (
            <div>
              <div className={`text-[9px] ${muted}`}>SL</div>
              <div className={`font-semibold ${red}`}>{sig.sl}</div>
            </div>
          )}
          {sig.tp != null && (
            <div>
              <div className={`text-[9px] ${muted}`}>TP</div>
              <div className={`font-semibold ${green}`}>{sig.tp}</div>
            </div>
          )}
          {sig.rr_ratio != null && (
            <div>
              <div className={`text-[9px] ${muted}`}>R:R</div>
              <div className="font-semibold text-blue-400">{sig.rr_ratio.toFixed(2)}</div>
            </div>
          )}
        </div>
      )}

      {sig.warnings && sig.warnings.length > 0 && (
        <div className="col-span-2 flex items-start gap-1 text-[10px] text-amber-400/80">
          <AlertTriangle className="w-3 h-3 mt-0.5 shrink-0" />
          <span>{sig.warnings.slice(0, 2).join(" · ")}</span>
        </div>
      )}
    </div>
  );
}

// ── Loading skeleton ───────────────────────────────────────────────────────────

function StatsSkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        {Array.from({ length: 6 }).map((_, i) => (
          <Skeleton key={i} className="h-16 rounded-md" />
        ))}
      </div>
      <Skeleton className="h-40 rounded-md" />
      <Skeleton className="h-32 rounded-md" />
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function AdvancedStatsPanel() {
  const { data, isLoading, error, dataUpdatedAt } = useQuery<DashboardData>({
    queryKey: ["stats-dashboard"],
    queryFn:  async () => {
      const res = await fetch("/api/stats/dashboard");
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res.json();
    },
    refetchInterval: 30_000,
    staleTime:       20_000,
  });

  if (isLoading) return <StatsSkeleton />;

  const noData = !data || !data.computed_at;

  const updatedAt = dataUpdatedAt
    ? new Date(dataUpdatedAt).toLocaleTimeString()
    : "—";

  if (noData || error) {
    return (
      <Card className="border-border/40 bg-card/60">
        <CardHeader className="pb-2">
          <CardTitle className="text-xs text-muted-foreground uppercase tracking-widest flex items-center gap-2">
            <BarChart2 className="w-3.5 h-3.5" />
            Estadísticas Avanzadas
          </CardTitle>
        </CardHeader>
        <CardContent>
          <div className={`text-sm ${muted} text-center py-6`}>
            {error
              ? `⚠️ Error al cargar: ${String(error)}`
              : "📊 Sin datos todavía — el dashboard se genera tras el primer ciclo del bot"}
          </div>
        </CardContent>
      </Card>
    );
  }

  const { summary: s, by_session, by_strategy, by_day_of_week,
          accuracy_by_score, best_hours, simulated_drawdown,
          equity_curve, last_trade_signal, computed_at } = data;

  const wrHL = s.win_rate == null ? "none" : s.win_rate >= 55 ? "green" : s.win_rate >= 45 ? "amber" : "red";
  const pfHL = s.profit_factor == null ? "none" : s.profit_factor >= 1.5 ? "green" : s.profit_factor >= 1.0 ? "amber" : "red";
  const pnlHL = s.total_pnl_usd >= 0 ? "green" : "red";

  return (
    <div className="space-y-4">

      {/* ── Header ─────────────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between">
        <h2 className="text-xs font-semibold text-muted-foreground uppercase tracking-widest flex items-center gap-2">
          <BarChart2 className="w-3.5 h-3.5" />
          Estadísticas Avanzadas de Señales — XAU/USD
        </h2>
        <span className={`text-[10px] ${muted}`}>
          Actualizado: {computed_at ? new Date(computed_at).toLocaleString() : updatedAt}
          {s.pnl_is_simulated && (
            <Badge variant="outline" className="ml-2 text-[9px] text-amber-400 border-amber-500/30 px-1 py-0">
              P&L simulado
            </Badge>
          )}
        </span>
      </div>

      {/* ── KPI Row ────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <KpiCard
          label="Win Rate" icon={Target} highlight={wrHL as "green" | "red" | "amber" | "blue" | "none"}
          value={<span className={wrColor(s.win_rate)}>{fmt.pct(s.win_rate)}</span>}
          sub={`${s.wins}W / ${s.losses}L`}
        />
        <KpiCard
          label="Profit Factor" icon={Award} highlight={pfHL as "green" | "red" | "amber" | "blue" | "none"}
          value={<span>{fmt.num2(s.profit_factor)}</span>}
          sub="≥1.5 ideal"
        />
        <KpiCard
          label="R:R Promedio" icon={Activity}
          value={<span className="text-blue-400">{fmt.num2(s.avg_rr)}</span>}
          sub={`${s.closed_trades} cerradas`}
        />
        <KpiCard
          label="P&L Total" icon={s.total_pnl_usd >= 0 ? TrendingUp : TrendingDown}
          highlight={pnlHL as "green" | "red" | "amber" | "blue" | "none"}
          value={<span className={pnlColor(s.total_pnl_usd)}>{s.total_pnl_usd >= 0 ? "+" : ""}{s.total_pnl_usd.toFixed(2)}</span>}
          sub={s.pnl_is_simulated ? "simulado" : "real"}
        />
        <KpiCard
          label="Señales Enviadas" icon={Zap}
          value={s.trade_signals}
          sub={`${s.trade_signals_per_day.toFixed(1)}/día`}
        />
        <KpiCard
          label="Días Activos" icon={Clock}
          value={s.unique_trading_days}
          sub={`${s.signals_last_7d} últ.7d`}
        />
      </div>

      {/* ── Win Rate Bar + Drawdown ────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
              Rendimiento Global
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3 space-y-3">
            <WinRateBar wr={s.win_rate} />
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div className="text-center">
                <div className={`text-[9px] uppercase ${muted}`}>Mejor</div>
                <div className={`font-mono font-semibold ${green}`}>
                  +{s.best_trade_usd.toFixed(1)}
                </div>
              </div>
              <div className="text-center">
                <div className={`text-[9px] uppercase ${muted}`}>Promedio</div>
                <div className={`font-mono font-semibold ${pnlColor(s.avg_pnl_per_trade)}`}>
                  {s.avg_pnl_per_trade >= 0 ? "+" : ""}{s.avg_pnl_per_trade.toFixed(1)}
                </div>
              </div>
              <div className="text-center">
                <div className={`text-[9px] uppercase ${muted}`}>Peor</div>
                <div className={`font-mono font-semibold ${red}`}>
                  {s.worst_trade_usd.toFixed(1)}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
              <TrendingDown className="w-3 h-3" /> Drawdown Simulado
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className={`text-[9px] ${muted}`}>Max Drawdown</div>
                <div className={`font-mono font-semibold ${red}`}>
                  -{simulated_drawdown.max_drawdown_usd.toFixed(2)}
                </div>
                <div className={`text-[10px] ${muted}`}>
                  ({simulated_drawdown.max_drawdown_pct.toFixed(1)}%)
                </div>
              </div>
              <div>
                <div className={`text-[9px] ${muted}`}>Equity Actual</div>
                <div className={`font-mono font-semibold ${pnlColor(simulated_drawdown.current_equity)}`}>
                  {simulated_drawdown.current_equity >= 0 ? "+" : ""}{simulated_drawdown.current_equity.toFixed(2)}
                </div>
                <div className={`text-[10px] ${muted}`}>
                  Pico: {simulated_drawdown.peak_equity.toFixed(2)}
                </div>
              </div>
            </div>
            {simulated_drawdown.is_simulated && (
              <div className={`text-[9px] mt-2 ${muted} italic`}>
                ℹ️ P&L simulado (signals-only mode activo)
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Equity Curve ──────────────────────────────────────────────────── */}
      <Card className="border-border/40 bg-card/60">
        <CardHeader className="pb-2 pt-3 px-4">
          <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
            <TrendingUp className="w-3 h-3" /> Curva de Equity
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-3">
          <EquityCurveChart data={equity_curve} />
        </CardContent>
      </Card>

      {/* ── By Session ────────────────────────────────────────────────────── */}
      <Card className="border-border/40 bg-card/60">
        <CardHeader className="pb-2 pt-3 px-4">
          <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest flex items-center gap-1.5">
            <Clock className="w-3 h-3" /> Precisión por Sesión
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-3">
          <SessionTable bySession={by_session} />
        </CardContent>
      </Card>

      {/* ── Score Tiers + Day of Week ──────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
              Precisión por Score
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <ScoreTierBars tiers={accuracy_by_score} />
          </CardContent>
        </Card>

        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
              Señales por Día de Semana
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <DayOfWeekChart byDay={by_day_of_week} />
          </CardContent>
        </Card>
      </div>

      {/* ── Strategy Breakdown ────────────────────────────────────────────── */}
      <Card className="border-border/40 bg-card/60">
        <CardHeader className="pb-2 pt-3 px-4">
          <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
            Rendimiento por Estrategia
          </CardTitle>
        </CardHeader>
        <CardContent className="px-4 pb-3">
          {Object.keys(by_strategy).length === 0 ? (
            <div className={`text-xs ${muted} italic`}>Sin datos por estrategia todavía</div>
          ) : (
            <div className="space-y-2">
              {Object.entries(by_strategy)
                .sort((a, b) => b[1].count - a[1].count)
                .map(([name, d]) => {
                  const wr = d.win_rate ?? 0;
                  const color = wr >= 55 ? "bg-emerald-500" : wr >= 45 ? "bg-amber-500" : "bg-red-500";
                  return (
                    <div key={name} className="space-y-0.5">
                      <div className="flex justify-between text-[10px]">
                        <span className={`${muted} flex items-center gap-1`}>
                          <ChevronRight className="w-2.5 h-2.5" /> {name}
                        </span>
                        <span className={`font-mono font-semibold ${wrColor(d.win_rate)}`}>
                          {fmt.pct(d.win_rate)}
                          <span className={`ml-1 font-normal ${muted}`}>({d.count})</span>
                        </span>
                      </div>
                      <div className="h-1 w-full rounded-full bg-border/30">
                        <div className={`h-1 rounded-full ${color}`} style={{ width: `${Math.min(wr, 100)}%` }} />
                      </div>
                    </div>
                  );
                })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Best Hours + Last Signal ──────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
              Mejores Horarios (UTC)
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            {best_hours.length === 0 ? (
              <div className={`text-xs ${muted} italic`}>
                Mínimo 3 operaciones por hora para aparecer aquí
              </div>
            ) : (
              <div className="space-y-1.5">
                {best_hours.slice(0, 6).map(h => (
                  <div key={h.hour} className="flex items-center gap-2 text-xs">
                    <span className={`font-mono w-14 font-semibold ${muted}`}>
                      {String(h.hour).padStart(2, "0")}:00
                    </span>
                    <div className="flex-1 h-1.5 bg-border/30 rounded-full overflow-hidden">
                      <div
                        className={`h-1.5 rounded-full ${(h.win_rate ?? 0) >= 55 ? "bg-emerald-500" : (h.win_rate ?? 0) >= 45 ? "bg-amber-500" : "bg-red-400"}`}
                        style={{ width: `${Math.min(h.win_rate ?? 0, 100)}%` }}
                      />
                    </div>
                    <span className={`font-mono text-[11px] font-semibold w-12 text-right ${wrColor(h.win_rate)}`}>
                      {fmt.pct(h.win_rate)}
                    </span>
                    <span className={`text-[10px] ${muted} w-10 text-right`}>{h.count} ops</span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border/40 bg-card/60">
          <CardHeader className="pb-2 pt-3 px-4">
            <CardTitle className="text-[10px] text-muted-foreground uppercase tracking-widest">
              Última Señal de Trading
            </CardTitle>
          </CardHeader>
          <CardContent className="px-4 pb-3">
            <LastSignalCard sig={last_trade_signal} />
          </CardContent>
        </Card>
      </div>

    </div>
  );
}
