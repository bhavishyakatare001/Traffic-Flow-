# API Contract — Traffic Flow Forecasting Backend

> **Base URL:** `http://localhost:5000/api` (local dev) or `https://<your-render-app>.onrender.com/api` (Render production)  
> **CORS:** Enabled for all origins by default (`CORS_ORIGIN=*` or specific domain).  
> **Content-Type:** `application/json`

---33

## Quick Reference Table

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health status of server, MongoDB, and ONNX model |
| `GET` | `/api/roads` | List all monitored road segments |
| `GET` | `/api/history/:roadId?hours=48` | Recent historical traffic observations |
| `POST` | `/api/forecast` | Run 6-hour deep learning forecast with weather context |
| `GET` | `/api/forecasts/recent` | Recent forecast request audit logs |
| `GET` | `/api/analytics/metrics` | Model test metrics (MAE, RMSE, $R^2$) & congestion distribution |

---

## 1. Health Check

### `GET /api/health`
Checks server responsiveness, MongoDB connectivity, and ONNX inference engine readiness.

#### Response (200 OK)
```json
{
  "status": "ok",
  "timestamp": "2026-11-24T10:00:00.000Z",
  "mongodb": "connected",
  "onnxModel": "loaded",
  "uptime": 124.58
}
```

---

## 2. List Road Segments

### `GET /api/roads`
Returns all monitored road corridors with their design capacity and coordinates.

#### Response (200 OK)
```json
{
  "success": true,
  "count": 4,
  "data": [
    {
      "_id": "6743a1b2c3d4e5f6a7b8c9d0",
      "name": "I-94 Westbound Main Corridor",
      "code": "I94-WB",
      "corridor": "Interstate 94",
      "lanes": 4,
      "speedLimitKmh": 105,
      "maxHourlyCapacity": 6500,
      "capacityMultiplier": 1.0,
      "coordinates": {
        "lat": 44.8831,
        "lng": -93.2178
      },
      "createdAt": "2026-11-24T08:00:00.000Z",
      "updatedAt": "2026-11-24T08:00:00.000Z"
    },
    {
      "_id": "6743a1b2c3d4e5f6a7b8c9d1",
      "name": "City Ring Road Express",
      "code": "CRR-EX",
      "corridor": "Metropolitan Ring",
      "lanes": 3,
      "speedLimitKmh": 90,
      "maxHourlyCapacity": 5000,
      "capacityMultiplier": 0.85,
      "coordinates": {
        "lat": 44.9537,
        "lng": -93.09
      },
      "createdAt": "2026-11-24T08:00:00.000Z",
      "updatedAt": "2026-11-24T08:00:00.000Z"
    },
    {
      "_id": "6743a1b2c3d4e5f6a7b8c9d2",
      "name": "Downtown Arterial Ave",
      "code": "DTA-AVE",
      "corridor": "Downtown Grid",
      "lanes": 2,
      "speedLimitKmh": 50,
      "maxHourlyCapacity": 3000,
      "capacityMultiplier": 0.65,
      "coordinates": {
        "lat": 44.9778,
        "lng": -93.265
      },
      "createdAt": "2026-11-24T08:00:00.000Z",
      "updatedAt": "2026-11-24T08:00:00.000Z"
    },
    {
      "_id": "6743a1b2c3d4e5f6a7b8c9d3",
      "name": "Airport Bypass Highway",
      "code": "APT-BYP",
      "corridor": "Airport Connector",
      "lanes": 3,
      "speedLimitKmh": 80,
      "maxHourlyCapacity": 4500,
      "capacityMultiplier": 0.75,
      "coordinates": {
        "lat": 44.884,
        "lng": -93.2218
      },
      "createdAt": "2026-11-24T08:00:00.000Z",
      "updatedAt": "2026-11-24T08:00:00.000Z"
    }
  ]
}
```

---

## 3. Historical Traffic Records

### `GET /api/history/:roadId?hours=48`
Fetches chronological historical traffic and weather records for the specified road.

#### Path & Query Parameters
- `roadId` (string, required): MongoDB `_id` of the RoadSegment.
- `hours` (integer, optional): Number of past hours to retrieve (default: `48`).

#### Response (200 OK)
```json
{
  "success": true,
  "roadId": "6743a1b2c3d4e5f6a7b8c9d0",
  "roadName": "I-94 Westbound Main Corridor",
  "hours": 48,
  "count": 48,
  "data": [
    {
      "_id": "6743b0000000000000000001",
      "roadSegmentId": "6743a1b2c3d4e5f6a7b8c9d0",
      "timestamp": "2026-11-22T10:00:00.000Z",
      "trafficVolume": 3420,
      "tempC": 14.5,
      "rain1h": 0,
      "snow1h": 0,
      "cloudsAll": 35,
      "isHoliday": false,
      "congestionLevel": "Moderate"
    }
  ]
}
```

#### Error (400 Bad Request)
```json
{
  "success": false,
  "error": "Invalid roadId format"
}
```

---

## 4. Run Forecast (ONNX Inference)

### `POST /api/forecast`
Generates a multi-step (next 6 hours) forecast of traffic volume and congestion level. Uses Open-Meteo live forecast or manual weather overrides.

#### Request Body
```json
{
  "roadId": "6743a1b2c3d4e5f6a7b8c9d0",
  "targetDateTime": "2026-11-24T12:00:00.000Z",
  "manualWeather": {
    "tempC": 22.5,
    "rain1h": 2.5,
    "snow1h": 0,
    "cloudsAll": 75,
    "isHoliday": false
  }
}
```
*Note: Both `targetDateTime` and `manualWeather` are optional. When omitted, the API uses `Date.now()` and fetches real-time Open-Meteo hourly weather for the road's GPS coordinates.*

#### Response (200 OK)
```json
{
  "success": true,
  "road": {
    "id": "6743a1b2c3d4e5f6a7b8c9d0",
    "name": "I-94 Westbound Main Corridor",
    "code": "I94-WB",
    "corridor": "Interstate 94",
    "lanes": 4,
    "speedLimitKmh": 105,
    "maxHourlyCapacity": 6500,
    "capacityMultiplier": 1.0
  },
  "historical": [
    {
      "timestamp": "2026-11-23T12:00:00.000Z",
      "trafficVolume": 4320,
      "congestionLevel": "Moderate"
    }
  ],
  "forecast": [
    {
      "timestamp": "2026-11-24T13:00:00.000Z",
      "predictedVolume": 3850,
      "congestionLevel": "Moderate",
      "congestionPercent": 59
    },
    {
      "timestamp": "2026-11-24T14:00:00.000Z",
      "predictedVolume": 4200,
      "congestionLevel": "Moderate",
      "congestionPercent": 65
    },
    {
      "timestamp": "2026-11-24T15:00:00.000Z",
      "predictedVolume": 4900,
      "congestionLevel": "High",
      "congestionPercent": 75
    },
    {
      "timestamp": "2026-11-24T16:00:00.000Z",
      "predictedVolume": 5450,
      "congestionLevel": "High",
      "congestionPercent": 84
    },
    {
      "timestamp": "2026-11-24T17:00:00.000Z",
      "predictedVolume": 5980,
      "congestionLevel": "Severe",
      "congestionPercent": 92
    },
    {
      "timestamp": "2026-11-24T18:00:00.000Z",
      "predictedVolume": 4800,
      "congestionLevel": "High",
      "congestionPercent": 74
    }
  ],
  "peakWarning": {
    "peakVolume": 5980,
    "peakHour": "2026-11-24T17:00:00.000Z",
    "congestionLevel": "Severe",
    "congestionPercent": 92,
    "message": "⚠️ SEVERE congestion expected around 2026-11-24T17:00:00.000Z with 5980 vehicles/hr (92% capacity)"
  },
  "forecastLogId": "6743c5555555555555555555"
}
```

---

## 5. Recent Forecast Logs

### `GET /api/forecasts/recent`
Returns the 20 most recently generated forecasts for the audit and activity log table.

#### Response (200 OK)
```json
{
  "success": true,
  "count": 1,
  "data": [
    {
      "_id": "6743c5555555555555555555",
      "roadSegmentId": {
        "_id": "6743a1b2c3d4e5f6a7b8c9d0",
        "name": "I-94 Westbound Main Corridor",
        "code": "I94-WB",
        "corridor": "Interstate 94",
        "maxHourlyCapacity": 6500
      },
      "requestedAt": "2026-11-24T10:15:30.000Z",
      "modelVersion": "1.0.0",
      "predictions": [
        {
          "timestamp": "2026-11-24T11:00:00.000Z",
          "predictedVolume": 3850,
          "congestionLevel": "Moderate",
          "congestionPercent": 59
        }
      ]
    }
  ]
}
```

---

## 6. Model Analytics & Metrics

### `GET /api/analytics/metrics`
Returns offline test set validation metrics and live database congestion distribution statistics.

#### Response (200 OK)
```json
{
  "success": true,
  "modelMetrics": {
    "mae": 236.32,
    "rmse": 363.68,
    "mape_percent": 11.58,
    "r2": 0.9661,
    "test_samples": 6583,
    "architecture": {
      "type": "2-Layer LSTM",
      "input_features": 14,
      "seq_len": 24,
      "horizon": 6,
      "hidden_sizes": [128, 64],
      "dropout": 0.2,
      "fc_hidden": 32
    }
  },
  "congestionDistribution": {
    "Low": { "count": 112, "percent": 38.6 },
    "Moderate": { "count": 120, "percent": 41.4 },
    "High": { "count": 45, "percent": 15.5 },
    "Severe": { "count": 13, "percent": 4.5 }
  },
  "totalHistoryRecords": 290,
  "totalForecasts": 15
}
```

---

## Frontend Integration Snippet (React / Lovable)

```typescript
// services/trafficApi.ts
import axios from "axios";

const API_BASE = import.meta.env.VITE_API_BASE_URL || "http://localhost:5000/api";

export const trafficApi = {
  getHealth: () => axios.get(`${API_BASE}/health`).then(r => r.data),
  getRoads: () => axios.get(`${API_BASE}/roads`).then(r => r.data),
  getHistory: (roadId: string, hours = 48) =>
    axios.get(`${API_BASE}/history/${roadId}?hours=${hours}`).then(r => r.data),
  postForecast: (payload: { roadId: string; targetDateTime?: string; manualWeather?: any }) =>
    axios.post(`${API_BASE}/forecast`, payload).then(r => r.data),
  getRecentForecasts: () => axios.get(`${API_BASE}/forecasts/recent`).then(r => r.data),
  getAnalytics: () => axios.get(`${API_BASE}/analytics/metrics`).then(r => r.data),
};
```
