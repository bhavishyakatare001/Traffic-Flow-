import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { api, isDemo, levelFor, type Congestion, type ForecastRes } from "@/lib/traffic-api";
import { Activity, Car, CloudRain, CloudSnow, Cloud, Gauge, Loader2, PartyPopper, Radio, Target, Thermometer, TrendingDown, TrendingUp, Zap } from "lucide-react";

export const Route = (createFileRoute as any)("/")({
  head: () => ({ meta: [{ title: "FlowCast — Traffic Flow Forecasting" }, { name: "description", content: "6-hour AI traffic volume forecasts with what-if weather simulation." }] }),
  component: Dashboard,
});

const LEVELS: Congestion[] = ["Low", "Moderate", "High", "Severe"];
const badge: Record<Congestion, string> = {
  Low: "bg-ok/15 text-ok border-ok/40", Moderate: "bg-warn/15 text-warn border-warn/40",
  High: "bg-high/15 text-high border-high/40", Severe: "bg-destructive/15 text-destructive border-destructive/40",
};
const levelColor: Record<Congestion, string> = { Low: "var(--ok)", Moderate: "var(--warn)", High: "var(--high)", Severe: "var(--destructive)" };
const hhmm = (t: string) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

function Slider({ icon, label, value, unit, min, max, step, onChange }: { icon: ReactNode; label: string; value: number; unit: string; min: number; max: number; step: number; onChange: (v: number) => void }) {
  const pct = ((value - min) / (max - min)) * 100;
  return (
    <label className="block rounded-lg border border-border bg-background/40 p-3">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="flex items-center gap-2 text-muted-foreground">{icon}{label}</span>
        <span className="font-mono font-semibold text-primary">{value}{unit}</span>
      </div>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(+e.target.value)}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-primary"
        style={{ background: `linear-gradient(90deg, var(--primary) ${pct}%, var(--muted) ${pct}%)` }} />
    </label>
  );
}

function Kpi({ icon, label, accent, children, foot, delay = 0 }: { icon: ReactNode; label: string; accent: string; children: ReactNode; foot?: ReactNode; delay?: number }) {
  return (
    <div className="glass animate-rise relative overflow-hidden rounded-2xl p-5" style={{ animationDelay: `${delay}ms` }}>
      <div className="pointer-events-none absolute -right-10 -top-10 h-32 w-32 rounded-full opacity-30 blur-2xl" style={{ background: accent }} />
      <div className="mb-3 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">
        <span className="grid h-7 w-7 place-items-center rounded-lg" style={{ background: `color-mix(in oklab, ${accent} 20%, transparent)`, color: accent }}>{icon}</span>{label}
      </div>
      {children}
      {foot && <div className="mt-3 text-xs text-muted-foreground">{foot}</div>}
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => { setNow(new Date()); const i = setInterval(() => setNow(new Date()), 1000); return () => clearInterval(i); }, []);
  return <span className="font-mono text-sm text-foreground">{now ? now.toLocaleTimeString() : "--:--:--"}</span>;
}

function CorridorPulse({ points, level }: { points: { timestamp: string; volume: number }[]; level: Congestion }) {
  const speed = { Low: 2.2, Moderate: 3.6, High: 5.5, Severe: 8 }[level];
  const cars = { Low: 4, Moderate: 7, High: 10, Severe: 14 }[level];
  return (
    <section className="glass animate-rise grid gap-5 rounded-2xl p-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
      <div className="min-w-0">
        <div className="mb-3 flex items-center justify-between text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
          <span>Corridor pulse</span>
          <span className="rounded-full border px-2 py-0.5 font-mono normal-case tracking-normal" style={{ color: levelColor[level], borderColor: levelColor[level] }}>{level} flow</span>
        </div>
        <div className="relative h-24 overflow-hidden rounded-xl border border-border bg-background/60">
          {[0, 1, 2].map((lane) => (
            <div key={lane} className="absolute inset-x-0" style={{ top: `${18 + lane * 30}%` }}>
              <div className="lane-line h-px w-full" />
              {Array.from({ length: cars }, (_, i) => (
                <span key={i} className="car absolute -top-1 h-2 w-5 rounded-full"
                  style={{ background: lane === 1 ? "var(--magenta)" : levelColor[level], animationDuration: `${speed + lane * 0.6}s`, animationDelay: `${-(i / cars) * (speed + lane * 0.6)}s`, boxShadow: `0 0 10px ${levelColor[level]}` }} />
              ))}
            </div>
          ))}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-3 text-[11px] uppercase tracking-[0.18em] text-muted-foreground">24h congestion heat</div>
        <div className="grid h-24 grid-cols-24 gap-1">
          {points.map((p) => {
            const l = levelFor(p.volume);
            return <div key={p.timestamp} title={`${hhmm(p.timestamp)} · ${p.volume.toLocaleString()} veh/h · ${l}`} className="flex flex-col justify-end rounded-sm bg-muted/30">
              <div className="rounded-sm transition-all" style={{ height: `${Math.min(100, (p.volume / 6500) * 100)}%`, background: levelColor[l], boxShadow: `0 0 8px ${levelColor[l]}` }} />
            </div>;
          })}
        </div>
        <div className="mt-2 flex justify-between font-mono text-[10px] text-muted-foreground"><span>{points[0] ? hhmm(points[0].timestamp) : ""}</span><span>now</span></div>
      </div>
    </section>
  );
}

export function Dashboard() {
  const qc = useQueryClient();
  const roads = useQuery({ queryKey: ["roads"], queryFn: api.roads });
  const [road, setRoad] = useState("");
  useEffect(() => { if (!road && roads.data?.[0]) setRoad(roads.data[0].id); }, [roads.data, road]);
  const [w, setW] = useState({ temperature: 15, rain_1h: 0, snow_1h: 0, clouds_all: 40, is_holiday: false });
  const history = useQuery({ queryKey: ["history", road], queryFn: () => api.history(road), enabled: !!road });
  const metrics = useQuery({ queryKey: ["metrics"], queryFn: api.metrics });
  const recent = useQuery({ queryKey: ["recent"], queryFn: api.recent });
  const [fc, setFc] = useState<ForecastRes | null>(null);
  const run = useMutation({
    mutationFn: () => api.forecast({ road_id: road, ...w, horizon_hours: 6 }),
    onSuccess: (d) => { setFc(d); qc.invalidateQueries({ queryKey: ["recent"] }); },
  });
  useEffect(() => { setFc(null); if (road) run.mutate(); }, [road]); // eslint-disable-line react-hooks/exhaustive-deps

  const data = useMemo(() => {
    const h: { t: string; historical: number | null; forecast: number | null }[] = (history.data ?? []).map((p) => ({ t: hhmm(p.timestamp), historical: p.volume, forecast: null }));
    const last = h[h.length - 1];
    if (fc && last) {
      last.forecast = last.historical;
      fc.predictions.forEach((p) => h.push({ t: hhmm(p.timestamp), historical: null, forecast: p.volume }));
    }
    return h;
  }, [history.data, fc]);
  const lastPt = history.data?.at(-1);
  const nowLabel = lastPt ? hhmm(lastPt.timestamp) : undefined;
  const vols = (history.data ?? []).map((p) => p.volume);
  const avg = vols.length ? Math.round(vols.reduce((a, b) => a + b, 0) / vols.length) : 0;
  const peakH = vols.length ? Math.max(...vols) : 0;
  const next = fc?.predictions[0]?.volume;
  const delta = next != null && lastPt ? ((next - lastPt.volume) / lastPt.volume) * 100 : null;
  const peakIdx = fc ? LEVELS.indexOf(fc.peak_congestion_level) : -1;
  const roadName = roads.data?.find((r) => r.id === road)?.name ?? "—";
  const weatherImpact = Math.round((w.is_holiday ? 30 : 0) + Math.min(w.rain_1h, 20) + Math.min(w.snow_1h, 10) * 3);

  return (
    <div className="dark min-h-screen bg-background font-sans text-foreground">
      <div className="grid-bg min-h-screen">
        <div className="flow-bar h-1 w-full" />
        <div className="grid lg:grid-cols-[320px_minmax(0,1fr)]">
          {/* Sidebar */}
          <aside className="glass m-4 rounded-2xl p-5 lg:sticky lg:top-4 lg:h-[calc(100vh-2rem)] lg:overflow-y-auto">
            <div className="mb-6 flex items-center gap-3">
              <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground shadow-glow"><Zap className="h-5 w-5" /></div>
              <div>
                <div className="text-lg font-bold tracking-tight">Flow<span className="text-gradient">Cast</span></div>
                <div className="text-[11px] uppercase tracking-[0.2em] text-muted-foreground">Traffic AI Lab</div>
              </div>
            </div>

            <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">Road segment</div>
            <div className="mb-6 space-y-2">
              {roads.data?.map((r) => (
                <button key={r.id} onClick={() => setRoad(r.id)}
                  className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition ${road === r.id ? "border-primary/60 bg-primary/10 text-foreground shadow-glow" : "border-border bg-background/40 text-muted-foreground hover:border-primary/30 hover:text-foreground"}`}>
                  <Car className={`h-4 w-4 shrink-0 ${road === r.id ? "text-primary" : ""}`} />
                  <span className="min-w-0 flex-1 truncate">{r.name}</span>
                  {road === r.id && <span className="h-2 w-2 rounded-full bg-neon animate-pulse-dot" />}
                </button>
              ))}
              {roads.isError && <p className="text-xs text-destructive">Couldn't load roads.</p>}
            </div>

            <div className="mb-2 flex items-center justify-between">
              <span className="text-[11px] font-medium uppercase tracking-[0.18em] text-muted-foreground">What-if weather</span>
              <span className="rounded-full border border-magenta/40 bg-magenta/10 px-2 py-0.5 font-mono text-[10px] text-magenta">−{weatherImpact}% impact</span>
            </div>
            <div className="space-y-2.5">
              <Slider icon={<Thermometer className="h-3.5 w-3.5" />} label="Temperature" unit="°C" min={-30} max={40} step={1} value={w.temperature} onChange={(v) => setW({ ...w, temperature: v })} />
              <Slider icon={<CloudRain className="h-3.5 w-3.5" />} label="Rain (1h)" unit=" mm" min={0} max={50} step={0.5} value={w.rain_1h} onChange={(v) => setW({ ...w, rain_1h: v })} />
              <Slider icon={<CloudSnow className="h-3.5 w-3.5" />} label="Snow (1h)" unit=" mm" min={0} max={20} step={0.5} value={w.snow_1h} onChange={(v) => setW({ ...w, snow_1h: v })} />
              <Slider icon={<Cloud className="h-3.5 w-3.5" />} label="Cloud cover" unit="%" min={0} max={100} step={5} value={w.clouds_all} onChange={(v) => setW({ ...w, clouds_all: v })} />
              <div className="flex items-center justify-between rounded-lg border border-border bg-background/40 p-3 text-sm">
                <span className="flex items-center gap-2 text-xs text-muted-foreground"><PartyPopper className="h-3.5 w-3.5" />Public holiday</span>
                <button type="button" role="switch" aria-label="Holiday" aria-checked={w.is_holiday} onClick={() => setW({ ...w, is_holiday: !w.is_holiday })}
                  className={`relative h-6 w-11 rounded-full transition-colors ${w.is_holiday ? "bg-primary shadow-glow" : "bg-muted"}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-foreground transition-all ${w.is_holiday ? "left-5.5" : "left-0.5"}`} />
                </button>
              </div>
            </div>

            <button onClick={() => run.mutate()} disabled={!road || run.isPending}
              className="group relative mt-5 flex w-full items-center justify-center gap-2 overflow-hidden rounded-xl bg-primary px-4 py-3.5 text-sm font-bold uppercase tracking-wider text-primary-foreground shadow-glow transition hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50">
              <span className="absolute inset-0 -translate-x-full bg-linear-to-r from-transparent via-foreground/30 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
              {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Zap className="h-4 w-4" />} Run 6-Hour Forecast
            </button>
            {run.error && <p className="mt-2 text-xs text-destructive">Forecast failed: {run.error.message}</p>}
            {isDemo && <p className="mt-4 rounded-lg border border-warn/30 bg-warn/10 p-2.5 text-xs text-warn">Demo mode — connect VITE_API_URL for live data.</p>}
          </aside>

          {/* Main */}
          <main className="space-y-5 p-4 lg:pl-0">
            <header className="glass flex flex-wrap items-center justify-between gap-4 rounded-2xl px-6 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-xs text-muted-foreground"><Radio className="h-3.5 w-3.5 text-neon" />Live corridor · <span className="truncate text-foreground">{roadName}</span></div>
                <h1 className="mt-1 text-3xl font-bold tracking-tight">Traffic Flow <span className="text-gradient">Forecast</span></h1>
              </div>
              <div className="flex items-center gap-6">
                <div className="text-right"><div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">24h avg</div><div className="font-mono text-lg font-semibold">{avg.toLocaleString()}</div></div>
                <div className="text-right"><div className="text-[10px] uppercase tracking-[0.2em] text-muted-foreground">24h peak</div><div className="font-mono text-lg font-semibold">{peakH.toLocaleString()}</div></div>
                <div className="flex items-center gap-2 rounded-full border border-neon/30 bg-neon/10 px-3 py-1.5"><span className="h-2 w-2 rounded-full bg-neon animate-pulse-dot" /><Clock /></div>
              </div>
            </header>

            <CorridorPulse points={history.data ?? []} level={fc?.peak_congestion_level ?? levelFor(lastPt?.volume ?? 0)} />

            <div className="grid gap-4 md:grid-cols-3">
              <Kpi icon={<Gauge className="h-4 w-4" />} label="Next-hour volume" accent="var(--primary)" delay={0}
                foot={delta != null ? <span className={`inline-flex items-center gap-1 font-mono ${delta >= 0 ? "text-neon" : "text-magenta"}`}>{delta >= 0 ? <TrendingUp className="h-3.5 w-3.5" /> : <TrendingDown className="h-3.5 w-3.5" />}{delta >= 0 ? "+" : ""}{delta.toFixed(1)}% vs now</span> : "Run a forecast to predict"}>
                <div className="flex items-baseline gap-2"><span className="font-mono text-4xl font-bold">{next != null ? next.toLocaleString() : "—"}</span><span className="text-sm text-muted-foreground">veh/h</span></div>
              </Kpi>
              <Kpi icon={<Activity className="h-4 w-4" />} label="Peak congestion · 6h" accent={fc ? levelColor[fc.peak_congestion_level] : "var(--muted-foreground)"} delay={80}
                foot={<div className="flex gap-1.5">{LEVELS.map((l, i) => <div key={l} className="h-1.5 flex-1 rounded-full" style={{ background: i <= peakIdx ? levelColor[l] : "var(--muted)" }} />)}</div>}>
                {fc ? <span className={`inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-lg font-bold ${badge[fc.peak_congestion_level]}`}><span className="h-2 w-2 rounded-full bg-current animate-pulse-dot" />{fc.peak_congestion_level}</span> : <span className="font-mono text-4xl text-muted-foreground">—</span>}
              </Kpi>
              <Kpi icon={<Target className="h-4 w-4" />} label="Model accuracy" accent="var(--magenta)" delay={160}
                foot={metrics.data && <div className="h-1.5 overflow-hidden rounded-full bg-muted"><div className="h-full rounded-full bg-linear-to-r from-magenta to-primary" style={{ width: `${metrics.data.r2 * 100}%` }} /></div>}>
                <div className="flex gap-8 font-mono">
                  <div><div className="text-4xl font-bold">{metrics.data?.r2.toFixed(3) ?? "—"}</div><div className="text-xs text-muted-foreground">R² score</div></div>
                  <div><div className="text-4xl font-bold">{metrics.data?.rmse.toFixed(1) ?? "—"}</div><div className="text-xs text-muted-foreground">RMSE</div></div>
                </div>
              </Kpi>
            </div>

            <section className="glass rounded-2xl p-5">
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold">Volume timeline</h2>
                  <p className="text-xs text-muted-foreground">Last 24 hours observed + next 6 hours AI forecast</p>
                </div>
                <div className="flex gap-2 text-xs">
                  <span className="flex items-center gap-1.5 rounded-full border border-border bg-background/40 px-3 py-1"><span className="h-2 w-2 rounded-full bg-chart-1" />Historical</span>
                  <span className="flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-primary"><span className="h-2 w-2 rounded-full bg-primary" />AI forecast</span>
                </div>
              </div>
              <div className="h-96">
                {history.isError ? <p className="text-sm text-destructive">Couldn't load history.</p> : (
                  <ResponsiveContainer>
                    <AreaChart data={data} margin={{ left: 0, right: 10, top: 10 }}>
                      <defs>
                        <linearGradient id="gh" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--chart-1)" stopOpacity={0.5} /><stop offset="100%" stopColor="var(--chart-1)" stopOpacity={0} /></linearGradient>
                        <linearGradient id="gf" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="var(--primary)" stopOpacity={0.6} /><stop offset="100%" stopColor="var(--magenta)" stopOpacity={0} /></linearGradient>
                        <filter id="glow"><feGaussianBlur stdDeviation="3" result="b" /><feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge></filter>
                      </defs>
                      <CartesianGrid stroke="var(--border)" strokeDasharray="2 4" vertical={false} />
                      <XAxis dataKey="t" stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} />
                      <YAxis stroke="var(--muted-foreground)" fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${(v / 1000).toFixed(1)}k`} />
                      <Tooltip cursor={{ stroke: "var(--primary)", strokeDasharray: "3 3" }} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 12, fontFamily: "JetBrains Mono" }} labelStyle={{ color: "var(--foreground)" }} />
                      {nowLabel && fc && <ReferenceLine x={nowLabel} stroke="var(--neon)" strokeDasharray="4 4" label={{ value: "NOW", fill: "var(--neon)", fontSize: 11, position: "top" }} />}
                      <Area type="monotone" dataKey="historical" name="Historical" stroke="var(--chart-1)" fill="url(#gh)" strokeWidth={2.5} isAnimationActive={false} />
                      <Area type="monotone" dataKey="forecast" name="Forecast" stroke="var(--primary)" fill="url(#gf)" strokeWidth={3} strokeDasharray="7 4" filter="url(#glow)" isAnimationActive={false} />
                    </AreaChart>
                  </ResponsiveContainer>
                )}
              </div>
            </section>

            <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]">
              <section className="glass rounded-2xl p-5">
                <h2 className="text-lg font-semibold">Hour-by-hour outlook</h2>
                <p className="mb-4 text-xs text-muted-foreground">Forecast volume coloured by congestion level</p>
                {fc ? (
                  <>
                    <div className="h-40">
                      <ResponsiveContainer>
                        <BarChart data={fc.predictions.map((p) => ({ t: hhmm(p.timestamp), v: p.volume, l: p.congestion_level }))}>
                          <XAxis dataKey="t" stroke="var(--muted-foreground)" fontSize={10} tickLine={false} axisLine={false} />
                          <Tooltip cursor={{ fill: "var(--muted)", opacity: 0.3 }} contentStyle={{ background: "var(--popover)", border: "1px solid var(--border)", borderRadius: 12 }} />
                          <Bar dataKey="v" name="Volume" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                            {fc.predictions.map((p) => <Cell key={p.timestamp} fill={levelColor[p.congestion_level]} />)}
                          </Bar>
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                    <div className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-6">
                      {fc.predictions.map((p, i) => (
                        <div key={p.timestamp} className="animate-rise rounded-lg border border-border bg-background/40 p-2 text-center" style={{ animationDelay: `${i * 60}ms` }}>
                          <div className="font-mono text-[10px] text-muted-foreground">+{i + 1}h</div>
                          <div className="font-mono text-sm font-semibold">{(p.volume / 1000).toFixed(1)}k</div>
                          <div className="mx-auto mt-1 h-1 w-6 rounded-full" style={{ background: levelColor[p.congestion_level] }} />
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="grid h-52 place-items-center rounded-xl border border-dashed border-border text-center text-sm text-muted-foreground">
                    <div><Zap className="mx-auto mb-2 h-6 w-6 text-primary" />Run a forecast to see the next 6 hours</div>
                  </div>
                )}
              </section>

              <section className="glass rounded-2xl p-5">
                <div className="mb-4 flex items-center justify-between">
                  <div><h2 className="text-lg font-semibold">Recent forecasts</h2><p className="text-xs text-muted-foreground">Latest model runs and their conditions</p></div>
                  <span className="rounded-full border border-border bg-background/40 px-3 py-1 font-mono text-xs">{recent.data?.length ?? 0} runs</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead className="text-left text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
                      <tr>{["Time", "Road", "Next hour", "Peak", "Temp", "Rain", "Holiday"].map((h) => <th key={h} className="pb-3 pr-4 font-medium">{h}</th>)}</tr>
                    </thead>
                    <tbody>
                      {recent.data?.length ? recent.data.map((r) => (
                        <tr key={r.id} className="animate-rise border-t border-border transition-colors hover:bg-primary/5">
                          <td className="py-3 pr-4 font-mono text-xs text-muted-foreground">{new Date(r.generated_at).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
                          <td className="pr-4 font-medium">{r.road_name ?? roads.data?.find((x) => x.id === r.road_id)?.name ?? r.road_id}</td>
                          <td className="pr-4 font-mono">{r.next_hour_volume.toLocaleString()}</td>
                          <td className="pr-4"><span className={`rounded-full border px-2 py-0.5 text-xs font-semibold ${badge[r.peak_congestion_level]}`}>{r.peak_congestion_level}</span></td>
                          <td className="pr-4 font-mono">{r.temperature}°C</td>
                          <td className="pr-4 font-mono">{r.rain_1h} mm</td>
                          <td>{r.is_holiday ? <span className="text-magenta">Yes</span> : <span className="text-muted-foreground">No</span>}</td>
                        </tr>
                      )) : <tr><td colSpan={7} className="py-10 text-center text-muted-foreground">No forecasts yet — hit “Run 6-Hour Forecast”.</td></tr>}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

export default Dashboard;
