/**
 * trafficController.js — Request handlers for all traffic API endpoints
 * Supports both standard API contract and Lovable frontend schema conventions.
 */

const { z } = require("zod");
const mongoose = require("mongoose");
const path = require("path");
const fs = require("fs");
const RoadSegment = require("../models/RoadSegment");
const TrafficHistory = require("../models/TrafficHistory");
const ForecastLog = require("../models/ForecastLog");
const { fetchWeatherForecast, expandManualWeather } = require("../services/weatherService");
const inferenceService = require("../services/inferenceService");

// ─── Health Check ────────────────────────────────────────────────────────────
exports.healthCheck = async (req, res) => {
  const mongoStatus =
    mongoose.connection.readyState === 1 ? "connected" : "disconnected";
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    mongodb: mongoStatus,
    onnxModel: inferenceService.isModelLoaded() ? "loaded" : "not loaded",
    uptime: Math.round(process.uptime() * 100) / 100,
  });
};

// ─── List Road Segments ──────────────────────────────────────────────────────
exports.getRoads = async (req, res) => {
  try {
    const roads = await RoadSegment.find().sort({ name: 1 }).lean();
    const formatted = roads.map((r) => ({
      ...r,
      id: r._id.toString(),
      _id: r._id,
    }));
    res.json({ success: true, count: formatted.length, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ─── Historical Traffic Data ─────────────────────────────────────────────────
exports.getHistory = async (req, res) => {
  try {
    const { roadId } = req.params;
    const hours = parseInt(req.query.hours, 10) || 48;

    if (!mongoose.Types.ObjectId.isValid(roadId)) {
      return res.status(400).json({ success: false, error: "Invalid roadId format" });
    }

    const road = await RoadSegment.findById(roadId);
    if (!road) {
      return res.status(404).json({ success: false, error: "Road segment not found" });
    }

    const since = new Date(Date.now() - hours * 3600000);
    let records = await TrafficHistory.find({
      roadSegmentId: roadId,
      timestamp: { $gte: since },
    })
      .sort({ timestamp: 1 })
      .lean();

    // Fallback: if records are sparse, fetch latest available records
    if (records.length === 0) {
      const fallback = await TrafficHistory.find({ roadSegmentId: roadId })
        .sort({ timestamp: -1 })
        .limit(hours)
        .lean();
      records = fallback.reverse();
    }

    const formatted = records.map((h) => ({
      ...h,
      id: h._id.toString(),
      volume: h.trafficVolume,
      trafficVolume: h.trafficVolume,
    }));

    res.json({
      success: true,
      roadId,
      roadName: road.name,
      hours,
      count: formatted.length,
      data: formatted,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ─── Run Forecast ────────────────────────────────────────────────────────────
exports.runForecast = async (req, res) => {
  try {
    // Normalize body: support both roadId and road_id
    const roadId = req.body.roadId || req.body.road_id;
    if (!roadId) {
      return res.status(400).json({
        success: false,
        error: "Validation failed",
        details: [{ path: ["roadId"], message: "roadId or road_id is required" }],
      });
    }

    // Validate ObjectId format
    if (!mongoose.Types.ObjectId.isValid(roadId)) {
      return res.status(400).json({ success: false, error: "Invalid roadId format" });
    }

    // Check model readiness
    if (!inferenceService.isModelLoaded()) {
      return res.status(503).json({
        success: false,
        error: "ONNX inference model is not loaded yet. Please try again shortly.",
      });
    }

    // Fetch road segment
    const road = await RoadSegment.findById(roadId);
    if (!road) {
      return res.status(404).json({ success: false, error: "Road segment not found" });
    }

    // Determine target date/time
    let targetDate = new Date();
    const targetDateTime = req.body.targetDateTime || req.body.target_date_time;
    if (targetDateTime) {
      const parsedDate = new Date(targetDateTime);
      if (!isNaN(parsedDate.getTime())) {
        targetDate = parsedDate;
      }
    }

    // Query historical records prior to targetDate (need 24 timesteps for LSTM input)
    let history = await TrafficHistory.find({
      roadSegmentId: roadId,
      timestamp: { $lte: targetDate },
    })
      .sort({ timestamp: -1 })
      .limit(24)
      .lean();

    if (history.length < 24) {
      history = await TrafficHistory.find({ roadSegmentId: roadId })
        .sort({ timestamp: -1 })
        .limit(24)
        .lean();
    }

    if (history.length < 24) {
      return res.status(400).json({
        success: false,
        error: `Insufficient historical data for road ${road.code}: found ${history.length} records, need 24. Please run seed script first.`,
      });
    }

    history.reverse();

    // Normalize weather: support both manualWeather object and flat parameters
    const tempC = req.body.manualWeather?.tempC ?? req.body.temperature ?? req.body.tempC;
    const rain1h = req.body.manualWeather?.rain1h ?? req.body.rain_1h ?? req.body.rain1h;
    const snow1h = req.body.manualWeather?.snow1h ?? req.body.snow_1h ?? req.body.snow1h;
    const cloudsAll = req.body.manualWeather?.cloudsAll ?? req.body.clouds_all ?? req.body.cloudsAll;
    const isHoliday = req.body.manualWeather?.isHoliday ?? req.body.is_holiday ?? req.body.isHoliday;

    const hasManualWeather = tempC !== undefined || rain1h !== undefined || snow1h !== undefined || cloudsAll !== undefined || isHoliday !== undefined;

    let futureWeather;
    if (hasManualWeather) {
      futureWeather = expandManualWeather(
        { tempC, rain1h, snow1h, cloudsAll, isHoliday },
        6,
        targetDate
      );
    } else {
      futureWeather = await fetchWeatherForecast(
        road.coordinates.lat,
        road.coordinates.lng,
        6,
        targetDate
      );
    }

    // Run ONNX inference
    const { predictions, peakWarning, recommendation } = await inferenceService.predict(
      history,
      road,
      futureWeather,
      targetDate
    );

    const generatedAt = new Date();

    // Save forecast log to MongoDB
    const log = await ForecastLog.create({
      roadSegmentId: roadId,
      requestedAt: generatedAt,
      inputWeather: {
        tempC: tempC ?? 20,
        rain1h: rain1h ?? 0,
        snow1h: snow1h ?? 0,
        cloudsAll: cloudsAll ?? 50,
        isHoliday: !!isHoliday,
        source: hasManualWeather ? "manual" : "open-meteo",
      },
      predictions,
      modelVersion: "1.2.0",
    });

    const currentObserved = history[history.length - 1];
    const currentVolume = currentObserved ? (currentObserved.trafficVolume ?? currentObserved.volume ?? 0) : 0;

    // Formatted predictions supporting both camelCase and snake_case
    const formattedPredictions = predictions.map((p) => ({
      timestamp: p.timestamp,
      volume: p.predictedVolume,
      predictedVolume: p.predictedVolume,
      congestion_level: p.congestionLevel,
      congestionLevel: p.congestionLevel,
      congestion_percent: p.congestionPercent,
      congestionPercent: p.congestionPercent,
      confidence: p.confidence,
      deltaFromPrev: p.deltaFromPrev,
      deltaPctFromPrev: p.deltaPctFromPrev,
      weather: p.weather,
    }));

    // Find peak congestion level across predictions
    const peakLevel = peakWarning.congestionLevel;

    // Return response satisfying both Lovable frontend and API contract
    res.json({
      success: true,
      generatedAt: generatedAt.toISOString(),
      currentVolume,
      road: {
        id: road._id.toString(),
        _id: road._id,
        name: road.name,
        code: road.code,
        corridor: road.corridor,
        lanes: road.lanes,
        speedLimitKmh: road.speedLimitKmh,
        maxHourlyCapacity: road.maxHourlyCapacity,
        capacityMultiplier: road.capacityMultiplier,
      },
      historical: history.slice(-24).map((h) => ({
        timestamp: h.timestamp,
        volume: h.trafficVolume,
        trafficVolume: h.trafficVolume,
        congestionLevel: h.congestionLevel,
        congestion_level: h.congestionLevel,
      })),
      forecast: formattedPredictions,
      predictions: formattedPredictions,
      peak_congestion_level: peakLevel,
      peakWarning,
      recommendation,
      forecastLogId: log._id.toString(),
    });
  } catch (error) {
    console.error("Forecast error:", error);
    res.status(500).json({ success: false, error: error.message });
  }
};

// ─── Recent Forecast Logs ────────────────────────────────────────────────────
exports.getRecentForecasts = async (req, res) => {
  try {
    const logs = await ForecastLog.find()
      .sort({ requestedAt: -1 })
      .limit(20)
      .populate("roadSegmentId", "name code corridor maxHourlyCapacity")
      .lean();

    const formatted = logs.map((log) => {
      const road = log.roadSegmentId || {};
      const firstPred = log.predictions?.[0] || {};
      
      // Calculate peak level from predictions
      const levels = ["Low", "Moderate", "High", "Severe"];
      let maxIdx = 0;
      for (const p of log.predictions || []) {
        const idx = levels.indexOf(p.congestionLevel);
        if (idx > maxIdx) maxIdx = idx;
      }
      const peakLevel = levels[maxIdx];

      return {
        id: log._id.toString(),
        _id: log._id,
        generated_at: log.requestedAt,
        requestedAt: log.requestedAt,
        road_id: road._id ? road._id.toString() : "",
        road_name: road.name || "Road",
        next_hour_volume: firstPred.predictedVolume || 0,
        peak_congestion_level: peakLevel,
        temperature: log.inputWeather?.tempC ?? 20,
        rain_1h: log.inputWeather?.rain1h ?? 0,
        snow_1h: log.inputWeather?.snow1h ?? 0,
        clouds_all: log.inputWeather?.cloudsAll ?? 40,
        is_holiday: !!log.inputWeather?.isHoliday,
        predictions: log.predictions || [],
      };
    });

    res.json({ success: true, count: formatted.length, data: formatted });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};

// ─── Analytics & Metrics ─────────────────────────────────────────────────────
exports.getAnalyticsMetrics = async (req, res) => {
  try {
    const metricsPath = path.join(
      __dirname,
      "..",
      "ml_artifacts",
      "model_metrics.json"
    );
    let modelMetrics = { r2: 0.9661, rmse: 363.68, mae: 236.32, mape_percent: 11.58 };
    if (fs.existsSync(metricsPath)) {
      modelMetrics = JSON.parse(fs.readFileSync(metricsPath, "utf-8"));
    }

    const distribution = await TrafficHistory.aggregate([
      {
        $group: {
          _id: "$congestionLevel",
          count: { $sum: 1 },
        },
      },
      { $sort: { _id: 1 } },
    ]);

    const totalRecords = distribution.reduce((sum, d) => sum + d.count, 0);
    const congestionDistribution = {};
    for (const d of distribution) {
      congestionDistribution[d._id] = {
        count: d.count,
        percent: totalRecords > 0 ? Math.round((d.count / totalRecords) * 100 * 10) / 10 : 0,
      };
    }

    const forecastCount = await ForecastLog.countDocuments();

    res.json({
      success: true,
      r2: modelMetrics.r2,
      rmse: modelMetrics.rmse,
      mae: modelMetrics.mae,
      mape_percent: modelMetrics.mape_percent,
      modelMetrics,
      congestionDistribution,
      totalHistoryRecords: totalRecords,
      totalForecasts: forecastCount,
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
};
