const express = require("express");
const router = express.Router();
const ctrl = require("../controllers/trafficController");

// Health check
router.get("/health", ctrl.healthCheck);

// Road segments
router.get("/roads", ctrl.getRoads);

// Historical traffic data
router.get("/history/:roadId", ctrl.getHistory);

// Run forecast (ONNX inference)
router.post("/forecast", ctrl.runForecast);

// Recent forecast logs
router.get("/forecasts/recent", ctrl.getRecentForecasts);

// Analytics & model metrics
router.get("/analytics/metrics", ctrl.getAnalyticsMetrics);

module.exports = router;
