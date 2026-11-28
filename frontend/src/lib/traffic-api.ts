/**
 * traffic-api.ts — API Client & Adapter for FlowCast Backend
 *
 * Connects the FlowCast React Dashboard to the Node.js/Express ONNX backend.
 */

export type Congestion = "Low" | "Moderate" | "High" | "Severe";

export interface Road {
  id: string;
  name: string;
  code?: string;
  corridor?: string;
  lanes?: number;
  speedLimitKmh?: number;
  maxHourlyCapacity?: number;
  capacityMultiplier?: number;
}

export interface HistoryPoint {
  timestamp: string;
  volume: number;
  congestion_level?: Congestion;
}

export interface PredictionPoint {
  timestamp: string;
  volume: number;
  congestion_level: Congestion;
  congestion_percent?: number;
  confidence?: {
    lower: number;
    upper: number;
  };
  deltaFromPrev?: number;
  deltaPctFromPrev?: number;
  weather?: {
    tempC: number;
    rain1h: number;
    snow1h: number;
    cloudsAll: number;
  };
}

export interface ForecastRes {
  predictions: PredictionPoint[];
  peak_congestion_level: Congestion;
  currentVolume?: number;
  generatedAt?: string;
  recommendation?: string;
  peakWarning?: {
    peakVolume: number;
    peakHour: string;
    congestionLevel: Congestion;
    congestionPercent: number;
    recommendation?: string;
    message?: string;
  };
  road?: Road;
}

export interface RecentForecast {
  id: string;
  generated_at: string;
  road_name: string;
  road_id: string;
  next_hour_volume: number;
  peak_congestion_level: Congestion;
  temperature: number;
  rain_1h: number;
  is_holiday: boolean;
}

export interface ModelMetrics {
  r2: number;
  rmse: number;
  mae: number;
  mape_percent?: number;
}

const API_BASE = import.meta.env.VITE_API_URL || "http://localhost:5000/api";

export const isDemo = false;

export function levelFor(volume: number, maxCap = 6500): Congestion {
  const ratio = volume / maxCap;
  if (ratio < 0.4) return "Low";
  if (ratio < 0.7) return "Moderate";
  if (ratio < 0.9) return "High";
  return "Severe";
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const url = `${API_BASE}${path}`;
  const res = await fetch(url, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...(options?.headers || {}),
    },
  });

  if (!res.ok) {
    const errorBody = await res.json().catch(() => ({}));
    throw new Error(errorBody.error || `HTTP error ${res.status}`);
  }

  return res.json();
}

export const api = {
  async roads(): Promise<Road[]> {
    const res = await request<{ success: boolean; data: any[] }>("/roads");
    return (res.data || []).map((r) => ({
      id: r.id || r._id,
      name: r.name,
      code: r.code,
      corridor: r.corridor,
      lanes: r.lanes,
      speedLimitKmh: r.speedLimitKmh,
      maxHourlyCapacity: r.maxHourlyCapacity,
      capacityMultiplier: r.capacityMultiplier,
    }));
  },

  async history(roadId: string): Promise<HistoryPoint[]> {
    if (!roadId) return [];
    const res = await request<{ success: boolean; data: any[] }>(`/history/${roadId}?hours=24`);
    return (res.data || []).map((h) => ({
      timestamp: h.timestamp,
      volume: h.volume ?? h.trafficVolume ?? 0,
      congestion_level: h.congestion_level ?? h.congestionLevel ?? "Low",
    }));
  },

  async metrics(): Promise<ModelMetrics> {
    const res = await request<any>("/analytics/metrics");
    const m = res.modelMetrics || res;
    return {
      r2: res.r2 ?? m.r2 ?? 0.9735,
      rmse: res.rmse ?? m.rmse ?? 321.36,
      mae: res.mae ?? m.mae ?? 200.04,
      mape_percent: res.mape_percent ?? m.mape_percent ?? 9.44,
    };
  },

  async recent(): Promise<RecentForecast[]> {
    const res = await request<{ success: boolean; data: any[] }>("/forecasts/recent");
    return (res.data || []).map((r) => ({
      id: r.id || r._id,
      generated_at: r.generated_at || r.requestedAt,
      road_name: r.road_name || r.roadSegmentId?.name || "Corridor",
      road_id: r.road_id || r.roadSegmentId?._id || "",
      next_hour_volume: r.next_hour_volume ?? r.predictions?.[0]?.predictedVolume ?? 0,
      peak_congestion_level: r.peak_congestion_level || "Moderate",
      temperature: r.temperature ?? 20,
      rain_1h: r.rain_1h ?? 0,
      is_holiday: !!r.is_holiday,
    }));
  },

  async forecast(payload: {
    road_id: string;
    temperature: number;
    rain_1h: number;
    snow_1h: number;
    clouds_all: number;
    is_holiday: boolean;
    horizon_hours?: number;
  }): Promise<ForecastRes> {
    const body = {
      roadId: payload.road_id,
      manualWeather: {
        tempC: payload.temperature,
        rain1h: payload.rain_1h,
        snow1h: payload.snow_1h,
        cloudsAll: payload.clouds_all,
        isHoliday: payload.is_holiday,
      },
    };

    const res = await request<any>("/forecast", {
      method: "POST",
      body: JSON.stringify(body),
    });

    const list = res.predictions || res.forecast || [];
    const predictions: PredictionPoint[] = list.map((p: any) => ({
      timestamp: p.timestamp,
      volume: p.volume ?? p.predictedVolume ?? 0,
      congestion_level: p.congestion_level ?? p.congestionLevel ?? "Low",
      congestion_percent: p.congestion_percent ?? p.congestionPercent ?? 0,
      confidence: p.confidence,
      deltaFromPrev: p.deltaFromPrev,
      deltaPctFromPrev: p.deltaPctFromPrev,
      weather: p.weather,
    }));

    const peak =
      res.peak_congestion_level ||
      res.peakWarning?.congestionLevel ||
      predictions[0]?.congestion_level ||
      "Moderate";

    return {
      predictions,
      peak_congestion_level: peak,
      currentVolume: res.currentVolume,
      generatedAt: res.generatedAt || new Date().toISOString(),
      recommendation: res.recommendation,
      peakWarning: res.peakWarning,
      road: res.road,
    };
  },
};
