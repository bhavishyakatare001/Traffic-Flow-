import { createFileRoute } from "@tanstack/react-router";
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import {
  api,
  levelFor,
  type Congestion,
  type ForecastRes,
  type PredictionPoint,
} from "@/lib/traffic-api";
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Calendar,
  Car,
  CheckCircle2,
  Clock as ClockIcon,
  Cloud,
  CloudRain,
  CloudSnow,
  Cpu,
  Flame,
  Gauge,
  Info,
  Layers,
  Loader2,
  Navigation,
  PartyPopper,
  Radio,
  RefreshCw,
  Sliders,
  Sparkles,
  Sun,
  Target,
  Thermometer,
  TrendingDown,
  TrendingUp,
  Zap,
} from "lucide-react";

export const Route = (createFileRoute as any)("/")({
  head: () => ({
    meta: [
      { title: "FlowCast AI — Neural Traffic Intelligence" },
      {
        name: "description",
        content: "Deep Learning multi-step traffic volume and congestion forecasting.",
      },
    ],
  }),
  component: Dashboard,
});

const LEVELS: Congestion[] = ["Low", "Moderate", "High", "Severe"];

const badgeStyles: Record<Congestion, { bg: string; text: string; border: string; glow: string }> = {
  Low: {
    bg: "bg-emerald-500/15",
    text: "text-emerald-400",
    border: "border-emerald-500/40",
    glow: "rgba(16, 185, 129, 0.4)",
  },
  Moderate: {
    bg: "bg-amber-500/15",
    text: "text-amber-400",
    border: "border-amber-500/40",
    glow: "rgba(245, 158, 11, 0.4)",
  },
  High: {
    bg: "bg-orange-500/15",
    text: "text-orange-400",
    border: "border-orange-500/40",
    glow: "rgba(249, 115, 22, 0.4)",
  },
  Severe: {
    bg: "bg-rose-500/20",
    text: "text-rose-400",
    border: "border-rose-500/50",
    glow: "rgba(244, 63, 94, 0.5)",
  },
};

const levelColor: Record<Congestion, string> = {
  Low: "#10b981",
  Moderate: "#f59e0b",
  High: "#f97316",
  Severe: "#f43f5e",
};

const hhmm = (t: string) =>
  new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const fullTime = (t: string) =>
  new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function Slider({
  icon,
  label,
  value,
  unit,
  min,
  max,
  step,
  onChange,
}: {
  icon: ReactNode;
  label: string;
  value: number;
  unit: string;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
  return (
    <div className="rounded-xl border border-white/5 bg-slate-900/60 p-3 transition hover:border-cyan-500/30">
      <div className="mb-2 flex items-center justify-between text-xs">
        <span className="flex items-center gap-2 font-medium text-slate-400">
          {icon}
          {label}
        </span>
        <span className="font-mono font-semibold text-cyan-400">
          {value}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(+e.target.value)}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-cyan-400"
        style={{
          background: `linear-gradient(90deg, #06b6d4 ${pct}%, #334155 ${pct}%)`,
        }}
      />
    </div>
  );
}

function LiveClock() {
  const [time, setTime] = useState<string>("");
  useEffect(() => {
    setTime(new Date().toLocaleTimeString());
    const interval = setInterval(() => setTime(new Date().toLocaleTimeString()), 1000);
    return () => clearInterval(interval);
  }, []);
  return (
    <div className="flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-950/40 px-3 py-1 font-mono text-xs text-cyan-300">
      <span className="relative flex h-2 w-2">
        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
        <span className="relative inline-flex h-2 w-2 rounded-full bg-cyan-400" />
      </span>
      <span>{time || "--:--:--"}</span>
    </div>
  );
}

export function Dashboard() {
  const qc = useQueryClient();

  // Road queries & selection
  const roads = useQuery({ queryKey: ["roads"], queryFn: api.roads });
  const [selectedRoadId, setSelectedRoadId] = useState("");
  useEffect(() => {
    if (!selectedRoadId && roads.data?.[0]) {
      setSelectedRoadId(roads.data[0].id);
    }
  }, [roads.data, selectedRoadId]);

  // Weather state
  const [weather, setWeather] = useState({
    temperature: 18,
    rain_1h: 0,
    snow_1h: 0,
    clouds_all: 30,
    is_holiday: false,
  });

  // Display mode: volume vs capacity
  const [viewMode, setViewMode] = useState<"volume" | "capacity">("volume");

  // History & Metrics queries
  const history = useQuery({
    queryKey: ["history", selectedRoadId],
    queryFn: () => api.history(selectedRoadId),
    enabled: !!selectedRoadId,
  });

  const metrics = useQuery({ queryKey: ["metrics"], queryFn: api.metrics });
  const recent = useQuery({ queryKey: ["recent"], queryFn: api.recent });

  // Forecast state & mutation
  const [latestForecast, setLatestForecast] = useState<ForecastRes | null>(null);
  const [isFreshRun, setIsFreshRun] = useState(false);

  const runForecastMutation = useMutation({
    mutationFn: () =>
      api.forecast({
        road_id: selectedRoadId,
        ...weather,
        horizon_hours: 6,
      }),
    onSuccess: (data) => {
      setLatestForecast(data);
      setIsFreshRun(true);
      qc.invalidateQueries({ queryKey: ["recent"] });
      // Clear visual "fresh" pulse after 6 seconds
      setTimeout(() => setIsFreshRun(false), 6000);
    },
  });

  // Auto-run forecast on initial road selection
  useEffect(() => {
    if (selectedRoadId) {
      runForecastMutation.mutate();
    }
  }, [selectedRoadId]); // eslint-disable-line react-hooks/exhaustive-deps

  // Selected road details
  const activeRoad = roads.data?.find((r) => r.id === selectedRoadId);
  const maxCapacity = activeRoad?.maxHourlyCapacity || 6500;

  // Combine historical + forecast for Recharts
  const timelineData = useMemo(() => {
    const points: Array<{
      t: string;
      fullTimestamp: string;
      historical: number | null;
      forecast: number | null;
      capacityLoad: number | null;
      upperBand: number | null;
      lowerBand: number | null;
    }> = (history.data ?? []).map((p) => ({
      t: hhmm(p.timestamp),
      fullTimestamp: p.timestamp,
      historical: p.volume,
      forecast: null,
      capacityLoad: Math.round((p.volume / maxCapacity) * 100),
      upperBand: null,
      lowerBand: null,
    }));

    if (latestForecast?.predictions?.length && points.length > 0) {
      const lastPoint = points[points.length - 1];
      // Bridge the gap so the lines meet seamlessly at the "NOW" boundary
      lastPoint.forecast = lastPoint.historical;
      lastPoint.upperBand = lastPoint.historical;
      lastPoint.lowerBand = lastPoint.historical;

      latestForecast.predictions.forEach((pred) => {
        points.push({
          t: hhmm(pred.timestamp),
          fullTimestamp: pred.timestamp,
          historical: null,
          forecast: pred.volume,
          capacityLoad: Math.round((pred.volume / maxCapacity) * 100),
          upperBand: pred.confidence?.upper ?? Math.round(pred.volume * 1.08),
          lowerBand: pred.confidence?.lower ?? Math.round(pred.volume * 0.92),
        });
      });
    }

    return points;
  }, [history.data, latestForecast, maxCapacity]);

  // Key KPI values
  const lastObservedPoint = history.data?.at(-1);
  const currentVolume = lastObservedPoint?.volume ?? 0;
  const currentLevel = levelFor(currentVolume, maxCapacity);

  const nextHourPred = latestForecast?.predictions?.[0];
  const nextHourVolume = nextHourPred?.volume ?? null;
  const deltaFromNow =
    nextHourVolume != null && currentVolume > 0
      ? ((nextHourVolume - currentVolume) / currentVolume) * 100
      : null;

  const peakForecastVolume = latestForecast?.predictions?.length
    ? Math.max(...latestForecast.predictions.map((p) => p.volume))
    : 0;

  const peakCongestion = latestForecast?.peak_congestion_level || "Moderate";
  const nowMarker = lastObservedPoint ? hhmm(lastObservedPoint.timestamp) : undefined;

  // Preset Scenario Handlers
  const applyPreset = (preset: "clear" | "rain" | "snow" | "holiday" | "rush") => {
    if (preset === "clear") {
      setWeather({ temperature: 22, rain_1h: 0, snow_1h: 0, clouds_all: 10, is_holiday: false });
    } else if (preset === "rain") {
      setWeather({ temperature: 14, rain_1h: 25, snow_1h: 0, clouds_all: 95, is_holiday: false });
    } else if (preset === "snow") {
      setWeather({ temperature: -4, rain_1h: 0, snow_1h: 12, clouds_all: 100, is_holiday: false });
    } else if (preset === "holiday") {
      setWeather({ temperature: 20, rain_1h: 0, snow_1h: 0, clouds_all: 40, is_holiday: true });
    } else if (preset === "rush") {
      setWeather({ temperature: 18, rain_1h: 5, snow_1h: 0, clouds_all: 70, is_holiday: false });
    }
  };

  return (
    <div className="dark min-h-screen bg-[#070b14] font-sans text-slate-100">
      {/* Animated Top Ambient Flow Bar */}
      <div className="flow-bar h-1 w-full" />

      {/* Main Container */}
      <div className="grid min-h-[calc(100vh-4px)] lg:grid-cols-[330px_minmax(0,1fr)]">
        {/* ─── LEFT SIDEBAR: CONTROL & SCENARIO LAB ────────────────────── */}
        <aside className="border-r border-white/5 bg-[#090f1d]/80 p-5 backdrop-blur-xl lg:sticky lg:top-0 lg:h-screen lg:overflow-y-auto">
          {/* Brand Header */}
          <div className="mb-6 flex items-center gap-3">
            <div className="grid h-11 w-11 place-items-center rounded-xl bg-linear-to-br from-cyan-400 to-indigo-600 shadow-[0_0_20px_-3px_rgba(6,182,212,0.6)]">
              <Zap className="h-6 w-6 text-white" />
            </div>
            <div>
              <div className="text-xl font-extrabold tracking-tight">
                Flow<span className="text-gradient">Cast AI</span>
              </div>
              <div className="text-[10px] font-semibold uppercase tracking-[0.2em] text-cyan-400">
                Neural Traffic Command
              </div>
            </div>
          </div>

          {/* Road Corridors Selector */}
          <div className="mb-6">
            <div className="mb-2.5 flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
              <span className="flex items-center gap-1.5">
                <Navigation className="h-3.5 w-3.5 text-cyan-400" /> Monitored Corridors
              </span>
              <span className="rounded-full bg-cyan-500/10 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                {roads.data?.length ?? 0} active
              </span>
            </div>

            <div className="space-y-2">
              {roads.data?.map((road) => {
                const isSelected = selectedRoadId === road.id;
                return (
                  <button
                    key={road.id}
                    onClick={() => setSelectedRoadId(road.id)}
                    className={`group flex w-full items-center justify-between rounded-xl border p-3 text-left transition-all ${
                      isSelected
                        ? "border-cyan-500/60 bg-cyan-950/40 text-white shadow-[0_0_20px_-4px_rgba(6,182,212,0.3)]"
                        : "border-white/5 bg-slate-900/40 text-slate-400 hover:border-cyan-500/30 hover:bg-slate-800/40 hover:text-slate-200"
                    }`}
                  >
                    <div className="min-w-0 flex-1 pr-2">
                      <div className="flex items-center gap-2">
                        <Car
                          className={`h-4 w-4 shrink-0 transition ${
                            isSelected ? "text-cyan-400" : "text-slate-500 group-hover:text-cyan-400"
                          }`}
                        />
                        <span className="truncate text-sm font-semibold">{road.name}</span>
                      </div>
                      <div className="mt-1 flex items-center gap-2 text-[11px] text-slate-500">
                        <span className="font-mono">{road.code}</span>
                        <span>•</span>
                        <span>{road.lanes ? `${road.lanes} lanes` : "Multi-lane"}</span>
                        <span>•</span>
                        <span className="font-mono">{(road.maxHourlyCapacity || 6500) / 1000}k cap</span>
                      </div>
                    </div>
                    {isSelected && (
                      <span className="relative flex h-2.5 w-2.5 shrink-0">
                        <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-cyan-400 opacity-75" />
                        <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-cyan-400" />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* What-If Scenario Presets */}
          <div className="mb-6">
            <div className="mb-2 text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
              ⚡ Simulation Presets
            </div>
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <button
                onClick={() => applyPreset("clear")}
                className="flex items-center gap-1.5 rounded-lg border border-white/5 bg-slate-900/60 px-2.5 py-1.5 text-slate-300 transition hover:border-emerald-500/40 hover:bg-emerald-500/10"
              >
                <Sun className="h-3.5 w-3.5 text-emerald-400" /> Normal Flow
              </button>
              <button
                onClick={() => applyPreset("rain")}
                className="flex items-center gap-1.5 rounded-lg border border-white/5 bg-slate-900/60 px-2.5 py-1.5 text-slate-300 transition hover:border-blue-500/40 hover:bg-blue-500/10"
              >
                <CloudRain className="h-3.5 w-3.5 text-blue-400" /> Heavy Rain
              </button>
              <button
                onClick={() => applyPreset("snow")}
                className="flex items-center gap-1.5 rounded-lg border border-white/5 bg-slate-900/60 px-2.5 py-1.5 text-slate-300 transition hover:border-sky-500/40 hover:bg-sky-500/10"
              >
                <CloudSnow className="h-3.5 w-3.5 text-sky-400" /> Snowstorm
              </button>
              <button
                onClick={() => applyPreset("rush")}
                className="flex items-center gap-1.5 rounded-lg border border-white/5 bg-slate-900/60 px-2.5 py-1.5 text-slate-300 transition hover:border-orange-500/40 hover:bg-orange-500/10"
              >
                <Flame className="h-3.5 w-3.5 text-orange-400" /> Friday Rush
              </button>
            </div>
          </div>

          {/* What-If Weather Sliders */}
          <div className="mb-6 space-y-2.5">
            <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-[0.16em] text-slate-400">
              <span className="flex items-center gap-1.5">
                <Sliders className="h-3.5 w-3.5 text-cyan-400" /> Weather Overrides
              </span>
              <span className="font-mono text-[10px] text-cyan-400">Live ONNX Features</span>
            </div>

            <Slider
              icon={<Thermometer className="h-3.5 w-3.5 text-rose-400" />}
              label="Temperature"
              unit="°C"
              min={-30}
              max={40}
              step={1}
              value={weather.temperature}
              onChange={(v) => setWeather({ ...weather, temperature: v })}
            />
            <Slider
              icon={<CloudRain className="h-3.5 w-3.5 text-blue-400" />}
              label="Rainfall (1h)"
              unit=" mm"
              min={0}
              max={50}
              step={0.5}
              value={weather.rain_1h}
              onChange={(v) => setWeather({ ...weather, rain_1h: v })}
            />
            <Slider
              icon={<CloudSnow className="h-3.5 w-3.5 text-sky-300" />}
              label="Snowfall (1h)"
              unit=" mm"
              min={0}
              max={20}
              step={0.5}
              value={weather.snow_1h}
              onChange={(v) => setWeather({ ...weather, snow_1h: v })}
            />
            <Slider
              icon={<Cloud className="h-3.5 w-3.5 text-slate-400" />}
              label="Cloud Coverage"
              unit="%"
              min={0}
              max={100}
              step={5}
              value={weather.clouds_all}
              onChange={(v) => setWeather({ ...weather, clouds_all: v })}
            />

            {/* Public Holiday Toggle */}
            <div className="flex items-center justify-between rounded-xl border border-white/5 bg-slate-900/60 p-3 text-sm">
              <span className="flex items-center gap-2 text-xs font-medium text-slate-300">
                <PartyPopper className="h-4 w-4 text-purple-400" /> Public Holiday Factor
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={weather.is_holiday}
                onClick={() => setWeather({ ...weather, is_holiday: !weather.is_holiday })}
                className={`relative h-6 w-11 rounded-full transition-colors ${
                  weather.is_holiday ? "bg-cyan-500 shadow-[0_0_15px_rgba(6,182,212,0.6)]" : "bg-slate-700"
                }`}
              >
                <span
                  className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${
                    weather.is_holiday ? "left-5.5" : "left-0.5"
                  }`}
                />
              </button>
            </div>
          </div>

          {/* Primary Action Button */}
          <button
            onClick={() => runForecastMutation.mutate()}
            disabled={!selectedRoadId || runForecastMutation.isPending}
            className="group relative flex w-full items-center justify-center gap-2.5 overflow-hidden rounded-xl bg-linear-to-r from-cyan-500 via-teal-500 to-indigo-600 px-4 py-4 text-sm font-bold uppercase tracking-wider text-white shadow-[0_0_30px_-5px_rgba(6,182,212,0.5)] transition hover:scale-[1.02] active:scale-[0.98] disabled:opacity-50"
          >
            <span className="absolute inset-0 -translate-x-full bg-linear-to-r from-transparent via-white/20 to-transparent transition-transform duration-700 group-hover:translate-x-full" />
            {runForecastMutation.isPending ? (
              <Loader2 className="h-5 w-5 animate-spin" />
            ) : (
              <Sparkles className="h-5 w-5 text-white" />
            )}
            <span>Generate New 6h Forecast</span>
          </button>
        </aside>

        {/* ─── MAIN CONTENT AREA ────────────────────────────────────────── */}
        <main className="space-y-6 p-6 lg:p-8">
          {/* Top Status & Telemetry Bar */}
          <header className="glass flex flex-wrap items-center justify-between gap-4 rounded-2xl p-5">
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-xs text-slate-400">
                <Radio className="h-3.5 w-3.5 text-cyan-400" />
                <span>Live Corridor:</span>
                <span className="font-semibold text-white">{activeRoad?.name}</span>
                <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono text-[10px] text-cyan-300">
                  {activeRoad?.corridor}
                </span>
              </div>
              <h1 className="mt-1.5 text-2xl font-black tracking-tight sm:text-3xl">
                Traffic Flow <span className="text-gradient">Predictor & Intelligence</span>
              </h1>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {/* Telemetry Pills */}
              <div className="flex items-center gap-2 rounded-xl border border-white/5 bg-slate-900/70 px-3 py-1.5 text-xs text-slate-300">
                <Cpu className="h-3.5 w-3.5 text-cyan-400" />
                <span className="font-mono text-cyan-300">ONNX v1.2</span>
                <span className="text-slate-500">|</span>
                <span className="text-emerald-400">R² {metrics.data?.r2.toFixed(3) ?? "0.966"}</span>
              </div>

              <LiveClock />
            </div>
          </header>

          {/* ─── NEW PREDICTION SPOTLIGHT (HIGHLY VISIBLE RESULT BANNER) ─── */}
          {latestForecast && (
            <div
              className={`relative overflow-hidden rounded-2xl border p-6 transition-all duration-700 ${
                isFreshRun
                  ? "border-cyan-400 bg-linear-to-r from-cyan-950/60 via-slate-900/90 to-indigo-950/60 shadow-[0_0_40px_-5px_rgba(6,182,212,0.5)]"
                  : "border-cyan-500/30 bg-slate-900/70 shadow-[0_0_20px_-5px_rgba(6,182,212,0.2)]"
              }`}
            >
              <div className="pointer-events-none absolute -right-20 -top-20 h-56 w-56 rounded-full bg-cyan-500/10 blur-3xl" />

              {/* Spotlight Title & Timestamp Badge */}
              <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="flex items-center gap-1.5 rounded-full border border-cyan-400/50 bg-cyan-500/20 px-3 py-1 font-mono text-xs font-bold uppercase tracking-wider text-cyan-300">
                    <Sparkles className="h-3.5 w-3.5 text-cyan-300 animate-spin" />
                    Latest Active Forecast
                  </span>
                  <span className="text-xs text-slate-400">
                    Generated at:{" "}
                    <span className="font-mono font-semibold text-white">
                      {latestForecast.generatedAt ? fullTime(latestForecast.generatedAt) : "Just now"}
                    </span>
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Target Corridor:</span>
                  <span className="rounded-md border border-white/10 bg-white/5 px-2.5 py-0.5 text-xs font-bold text-white">
                    {activeRoad?.code}
                  </span>
                </div>
              </div>

              {/* 4 Summary Highlight Cards */}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                {/* 1. Baseline Current Volume */}
                <div className="rounded-xl border border-white/5 bg-slate-950/60 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Current Baseline</span>
                    <Radio className="h-3.5 w-3.5 text-cyan-400" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-extrabold text-white">
                      {currentVolume.toLocaleString()}
                    </span>
                    <span className="text-xs text-slate-400">veh/h</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <span
                      className={`rounded-full px-2 py-0.5 font-semibold ${badgeStyles[currentLevel].bg} ${badgeStyles[currentLevel].text}`}
                    >
                      {currentLevel} Flow
                    </span>
                    <span className="text-slate-500">
                      ({Math.round((currentVolume / maxCapacity) * 100)}% cap)
                    </span>
                  </div>
                </div>

                {/* 2. Next-Hour Prediction */}
                <div className="rounded-xl border border-cyan-500/30 bg-cyan-950/20 p-4">
                  <div className="flex items-center justify-between text-xs text-cyan-300">
                    <span>+1h Volume Forecast</span>
                    <ClockIcon className="h-3.5 w-3.5 text-cyan-400" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-extrabold text-cyan-300">
                      {nextHourVolume != null ? nextHourVolume.toLocaleString() : "—"}
                    </span>
                    <span className="text-xs text-slate-400">veh/h</span>
                  </div>
                  <div className="mt-2 text-xs">
                    {deltaFromNow != null && (
                      <span
                        className={`inline-flex items-center gap-1 font-mono font-bold ${
                          deltaFromNow >= 0 ? "text-amber-400" : "text-emerald-400"
                        }`}
                      >
                        {deltaFromNow >= 0 ? (
                          <ArrowUpRight className="h-3.5 w-3.5" />
                        ) : (
                          <ArrowDownRight className="h-3.5 w-3.5" />
                        )}
                        {deltaFromNow >= 0 ? "+" : ""}
                        {deltaFromNow.toFixed(1)}% vs now
                      </span>
                    )}
                  </div>
                </div>

                {/* 3. Peak 6-Hour Congestion */}
                <div className="rounded-xl border border-white/5 bg-slate-950/60 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Peak 6h Volume</span>
                    <Flame className="h-3.5 w-3.5 text-orange-400" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-extrabold text-white">
                      {peakForecastVolume.toLocaleString()}
                    </span>
                    <span className="text-xs text-slate-400">veh/h</span>
                  </div>
                  <div className="mt-2 flex items-center gap-2 text-xs">
                    <span
                      className={`rounded-full px-2.5 py-0.5 font-bold ${badgeStyles[peakCongestion].bg} ${badgeStyles[peakCongestion].text}`}
                    >
                      {peakCongestion} Peak
                    </span>
                    <span className="text-slate-500">
                      ({Math.round((peakForecastVolume / maxCapacity) * 100)}% cap)
                    </span>
                  </div>
                </div>

                {/* 4. Model Confidence & Safety */}
                <div className="rounded-xl border border-white/5 bg-slate-950/60 p-4">
                  <div className="flex items-center justify-between text-xs text-slate-400">
                    <span>Prediction Confidence</span>
                    <Target className="h-3.5 w-3.5 text-indigo-400" />
                  </div>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-mono text-3xl font-extrabold text-indigo-300">66%</span>
                    <span className="text-xs text-slate-400">of test actuals inside band</span>
                  </div>
                  <div className="mt-2 text-xs text-slate-400">
                    Band: <span className="font-mono text-slate-200">±8% of forecast</span>
                  </div>
                </div>
              </div>

              {/* Recommendation Box */}
              {latestForecast.recommendation && (
                <div className="mt-4 flex items-start gap-3 rounded-xl border border-white/10 bg-black/40 p-3.5 text-xs text-slate-300">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                  <div>
                    <span className="font-bold text-white">AI Travel Recommendation: </span>
                    <span>{latestForecast.recommendation}</span>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ─── 6-HOUR DETAILED PREDICTION CARDS (PROPER VISUAL DISPLAY) ── */}
          {latestForecast?.predictions?.length ? (
            <section className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-bold tracking-tight text-white sm:text-lg">
                    Hour-By-Hour Prediction Breakdown
                  </h2>
                  <p className="text-xs text-slate-400">
                    Exact projected hourly flow rates with capacity indicators and delta shifts
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-400">Congestion Legend:</span>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    {LEVELS.map((lvl) => (
                      <span
                        key={lvl}
                        className={`rounded-full px-2 py-0.5 font-bold ${badgeStyles[lvl].bg} ${badgeStyles[lvl].text}`}
                      >
                        {lvl}
                      </span>
                    ))}
                  </div>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-6">
                {latestForecast.predictions.map((p, i) => {
                  const capPct = Math.min(100, Math.round((p.volume / maxCapacity) * 100));
                  const b = badgeStyles[p.congestion_level];
                  return (
                    <div
                      key={p.timestamp}
                      className="group relative overflow-hidden rounded-2xl border border-white/5 bg-slate-900/60 p-4 transition-all duration-300 hover:scale-[1.03] hover:border-cyan-500/40 hover:bg-slate-900/90 hover:shadow-[0_0_20px_-5px_rgba(6,182,212,0.3)]"
                    >
                      {/* Top Time & Offset */}
                      <div className="flex items-center justify-between text-xs">
                        <span className="rounded-md bg-white/5 px-2 py-0.5 font-mono font-bold text-cyan-400">
                          +{i + 1}h
                        </span>
                        <span className="font-mono text-slate-400">{hhmm(p.timestamp)}</span>
                      </div>

                      {/* Main Projected Volume */}
                      <div className="my-3 text-center">
                        <div className="font-mono text-2xl font-black text-white">
                          {p.volume.toLocaleString()}
                        </div>
                        <div className="text-[10px] uppercase tracking-wider text-slate-400">
                          veh / hour
                        </div>
                      </div>

                      {/* Congestion Badge */}
                      <div className="mb-2.5 text-center">
                        <span
                          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold ${b.bg} ${b.text} ${b.border}`}
                        >
                          <span className="h-1.5 w-1.5 rounded-full bg-current" />
                          {p.congestion_level}
                        </span>
                      </div>

                      {/* Capacity Bar */}
                      <div className="space-y-1">
                        <div className="flex justify-between text-[10px] text-slate-400">
                          <span>Capacity</span>
                          <span className="font-mono font-semibold text-slate-200">{capPct}%</span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${capPct}%`,
                              backgroundColor: levelColor[p.congestion_level],
                            }}
                          />
                        </div>
                      </div>

                      {/* Confidence Band */}
                      {p.confidence && (
                        <div className="mt-2.5 border-t border-white/5 pt-2 text-[10px] text-slate-400">
                          <span>±8% band: </span>
                          <span className="font-mono text-slate-300">
                            {p.confidence.lower.toLocaleString()} – {p.confidence.upper.toLocaleString()}
                          </span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </section>
          ) : null}

          {/* ─── INTERACTIVE TIMELINE CHART ─────────────────────────────── */}
          <section className="glass rounded-2xl p-6">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-lg font-bold text-white">Traffic Volume & Forecast Timeline</h2>
                <p className="text-xs text-slate-400">
                  Last 24 hours observed traffic merged seamlessly with the 6-hour neural forecast
                </p>
              </div>

              {/* View Toggle */}
              <div className="flex items-center gap-2">
                <div className="flex rounded-lg border border-white/10 bg-slate-900/60 p-1 text-xs">
                  <button
                    onClick={() => setViewMode("volume")}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      viewMode === "volume"
                        ? "bg-cyan-500 text-white shadow-sm"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Volume (veh/h)
                  </button>
                  <button
                    onClick={() => setViewMode("capacity")}
                    className={`rounded-md px-3 py-1 font-medium transition ${
                      viewMode === "capacity"
                        ? "bg-cyan-500 text-white shadow-sm"
                        : "text-slate-400 hover:text-white"
                    }`}
                  >
                    Capacity Load (%)
                  </button>
                </div>

                <div className="flex items-center gap-3 text-xs">
                  <span className="flex items-center gap-1.5 text-slate-300">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#06b6d4]" /> Observed (24h)
                  </span>
                  <span className="flex items-center gap-1.5 text-purple-400">
                    <span className="h-2.5 w-2.5 rounded-full bg-[#a855f7]" /> AI Forecast (6h)
                  </span>
                </div>
              </div>
            </div>

            <div className="h-96 w-full">
              {history.isError ? (
                <div className="grid h-full place-items-center text-sm text-rose-400">
                  Failed to load historical telemetry records.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={timelineData} margin={{ left: 0, right: 10, top: 10, bottom: 0 }}>
                    <defs>
                      <linearGradient id="colorHistorical" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#06b6d4" stopOpacity={0.4} />
                        <stop offset="95%" stopColor="#06b6d4" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="colorForecast" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#a855f7" stopOpacity={0.5} />
                        <stop offset="95%" stopColor="#a855f7" stopOpacity={0.0} />
                      </linearGradient>
                      <linearGradient id="colorBand" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#a855f7" stopOpacity={0.15} />
                        <stop offset="100%" stopColor="#a855f7" stopOpacity={0.05} />
                      </linearGradient>
                    </defs>

                    <CartesianGrid stroke="#1e293b" strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="t"
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      axisLine={{ stroke: "#334155" }}
                    />
                    <YAxis
                      stroke="#64748b"
                      fontSize={11}
                      tickLine={false}
                      axisLine={false}
                      tickFormatter={(v: number) =>
                        viewMode === "volume"
                          ? `${(v / 1000).toFixed(1)}k`
                          : `${v}%`
                      }
                    />
                    <Tooltip
                      cursor={{ stroke: "#06b6d4", strokeDasharray: "4 4" }}
                      contentStyle={{
                        backgroundColor: "rgba(15, 23, 42, 0.95)",
                        borderColor: "#334155",
                        borderRadius: "12px",
                        boxShadow: "0 10px 25px -5px rgba(0,0,0,0.5)",
                        fontFamily: "JetBrains Mono",
                      }}
                      labelStyle={{ color: "#f8fafc", fontWeight: 700 }}
                      formatter={(val: any, name: string) => {
                        if (val == null) return ["-", name];
                        return viewMode === "volume"
                          ? [`${Number(val).toLocaleString()} veh/h`, name]
                          : [`${val}% capacity`, name];
                      }}
                    />

                    {/* NOW Reference Marker */}
                    {nowMarker && latestForecast && (
                      <ReferenceLine
                        x={nowMarker}
                        stroke="#00f5a0"
                        strokeDasharray="4 4"
                        strokeWidth={2}
                        label={{
                          value: "FORECAST START (NOW)",
                          fill: "#00f5a0",
                          fontSize: 10,
                          fontWeight: 700,
                          position: "top",
                        }}
                      />
                    )}

                    {viewMode === "volume" ? (
                      <>
                        <Area
                          type="monotone"
                          dataKey="historical"
                          name="Observed Traffic"
                          stroke="#06b6d4"
                          strokeWidth={2.5}
                          fill="url(#colorHistorical)"
                          isAnimationActive={false}
                        />
                        <Area
                          type="monotone"
                          dataKey="forecast"
                          name="Predicted Forecast"
                          stroke="#a855f7"
                          strokeWidth={3}
                          strokeDasharray="6 3"
                          fill="url(#colorForecast)"
                          isAnimationActive={false}
                        />
                      </>
                    ) : (
                      <Area
                        type="monotone"
                        dataKey="capacityLoad"
                        name="Capacity Load"
                        stroke="#06b6d4"
                        strokeWidth={2.5}
                        fill="url(#colorHistorical)"
                        isAnimationActive={false}
                      />
                    )}
                  </AreaChart>
                </ResponsiveContainer>
              )}
            </div>
          </section>

          {/* ─── AUDIT LOG: RECENT MODEL RUNS TABLE ─────────────────────── */}
          <section className="glass rounded-2xl p-6">
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-white">Prediction Audit Log</h2>
                <p className="text-xs text-slate-400">
                  Historical log of all inference queries, scenarios, and outputs
                </p>
              </div>
              <span className="rounded-full border border-white/10 bg-white/5 px-3 py-1 font-mono text-xs text-slate-300">
                {recent.data?.length ?? 0} saved runs
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-white/5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th className="pb-3 pr-4">Timestamp</th>
                    <th className="pb-3 pr-4">Corridor</th>
                    <th className="pb-3 pr-4">Next Hour (+1h)</th>
                    <th className="pb-3 pr-4">Peak Level</th>
                    <th className="pb-3 pr-4">Temperature</th>
                    <th className="pb-3 pr-4">Precipitation</th>
                    <th className="pb-3">Holiday</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/5">
                  {recent.data?.length ? (
                    recent.data.map((r) => {
                      const b = badgeStyles[r.peak_congestion_level];
                      return (
                        <tr key={r.id} className="transition-colors hover:bg-white/5">
                          <td className="py-3 pr-4 font-mono text-xs text-slate-400">
                            {new Date(r.generated_at).toLocaleString([], {
                              month: "short",
                              day: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </td>
                          <td className="pr-4 font-semibold text-white">{r.road_name}</td>
                          <td className="pr-4 font-mono font-bold text-cyan-400">
                            {r.next_hour_volume.toLocaleString()} veh/h
                          </td>
                          <td className="pr-4">
                            <span
                              className={`rounded-full border px-2.5 py-0.5 text-xs font-bold ${b.bg} ${b.text} ${b.border}`}
                            >
                              {r.peak_congestion_level}
                            </span>
                          </td>
                          <td className="pr-4 font-mono text-slate-300">{r.temperature}°C</td>
                          <td className="pr-4 font-mono text-slate-300">{r.rain_1h} mm</td>
                          <td>
                            {r.is_holiday ? (
                              <span className="font-semibold text-purple-400">Yes</span>
                            ) : (
                              <span className="text-slate-500">No</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  ) : (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No forecast runs logged yet. Click "Generate New 6h Forecast" above.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

export default Dashboard;
