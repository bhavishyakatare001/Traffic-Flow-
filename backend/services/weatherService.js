/**
 * weatherService.js — Open-Meteo API Integration
 *
 * Fetches hourly weather forecast using the free Open-Meteo API.
 * Falls back to manual overrides or robust diurnal simulation if network is unavailable.
 */

const axios = require("axios");

const OPEN_METEO_URL = "https://api.open-meteo.com/v1/forecast";

/**
 * Fetch the next 6-hour weather forecast for given coordinates.
 * @param {number} lat - Latitude
 * @param {number} lng - Longitude
 * @param {number} hours - Number of forecast hours (default 6)
 * @param {Date} [baseDate] - Reference start date (default now)
 * @returns {Promise<Array<{timestamp: Date, tempC: number, rain1h: number, snow1h: number, cloudsAll: number}>>}
 */
async function fetchWeatherForecast(lat, lng, hours = 6, baseDate = new Date()) {
  try {
    const response = await axios.get(OPEN_METEO_URL, {
      params: {
        latitude: lat,
        longitude: lng,
        hourly: "temperature_2m,rain,snowfall,cloud_cover",
        forecast_days: 2,
        timezone: "UTC",
      },
      timeout: 5000,
    });

    const { hourly } = response.data;
    if (!hourly || !hourly.time) {
      throw new Error("Invalid Open-Meteo response structure");
    }

    const currentHourStr = baseDate.toISOString().slice(0, 13);
    let startIdx = hourly.time.findIndex((t) => t.startsWith(currentHourStr));
    if (startIdx === -1) startIdx = 0;

    const forecast = [];
    for (let i = startIdx + 1; i <= startIdx + hours && i < hourly.time.length; i++) {
      forecast.push({
        timestamp: new Date(hourly.time[i] + "Z"),
        tempC: Math.round((hourly.temperature_2m[i] ?? 18) * 10) / 10,
        rain1h: Math.round((hourly.rain[i] ?? 0) * 10) / 10,
        snow1h: Math.round((hourly.snowfall[i] ?? 0) * 10) / 10,
        cloudsAll: Math.round(hourly.cloud_cover[i] ?? 40),
      });
    }

    // Pad if fewer than hours returned
    while (forecast.length < hours) {
      const lastEntry = forecast[forecast.length - 1] || {
        tempC: 18, rain1h: 0, snow1h: 0, cloudsAll: 40,
      };
      const prevTime = forecast.length > 0
        ? new Date(forecast[forecast.length - 1].timestamp)
        : baseDate;
      forecast.push({
        timestamp: new Date(prevTime.getTime() + 3600000),
        tempC: lastEntry.tempC,
        rain1h: lastEntry.rain1h,
        snow1h: lastEntry.snow1h,
        cloudsAll: lastEntry.cloudsAll,
      });
    }

    return forecast;
  } catch (error) {
    // Graceful offline fallback
    return generateDefaultForecast(hours, baseDate);
  }
}

/**
 * Expand manual weather overrides to fill `hours` slots.
 * @param {Object} manual - { tempC, rain1h, snow1h, cloudsAll }
 * @param {number} hours
 * @param {Date} [baseDate]
 * @returns {Array}
 */
function expandManualWeather(manual, hours = 6, baseDate = new Date()) {
  const forecast = [];
  const start = baseDate instanceof Date ? baseDate : new Date(baseDate);

  for (let i = 1; i <= hours; i++) {
    forecast.push({
      timestamp: new Date(start.getTime() + i * 3600000),
      tempC: typeof manual.tempC === "number" ? manual.tempC : 20,
      rain1h: typeof manual.rain1h === "number" ? manual.rain1h : 0,
      snow1h: typeof manual.snow1h === "number" ? manual.snow1h : 0,
      cloudsAll: typeof manual.cloudsAll === "number" ? manual.cloudsAll : 40,
    });
  }
  return forecast;
}

/**
 * Generate realistic default forecast with day/night diurnal curve.
 */
function generateDefaultForecast(hours = 6, baseDate = new Date()) {
  const forecast = [];
  const start = baseDate instanceof Date ? baseDate : new Date(baseDate);

  for (let i = 1; i <= hours; i++) {
    const timestamp = new Date(start.getTime() + i * 3600000);
    const hour = timestamp.getHours();
    // Diurnal variation: warmest around 14:00 (2 PM), coolest around 04:00 (4 AM)
    const diurnal = 5 * Math.sin((2 * Math.PI * (hour - 8)) / 24);
    const tempC = Math.round((18 + diurnal) * 10) / 10;

    forecast.push({
      timestamp,
      tempC,
      rain1h: 0,
      snow1h: 0,
      cloudsAll: 35,
    });
  }
  return forecast;
}

module.exports = { fetchWeatherForecast, expandManualWeather, generateDefaultForecast };
