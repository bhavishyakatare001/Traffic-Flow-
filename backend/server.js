/**
 * server.js — Express entry point
 *
 * Loads environment, connects MongoDB, initializes ONNX model,
 * and starts the Express server with CORS-enabled REST API.
 */

require("dotenv").config({ path: require("path").join(__dirname, ".env") });
const express = require("express");
const cors = require("cors");
const connectDB = require("./config/db");
const trafficRoutes = require("./routes/trafficRoutes");
const inferenceService = require("./services/inferenceService");

const app = express();
const PORT = process.env.PORT || 5000;

// ─── Middleware ──────────────────────────────────────────────────────────────
app.use(
  cors({
    origin: process.env.CORS_ORIGIN || "*",
    methods: ["GET", "POST"],
    allowedHeaders: ["Content-Type", "Authorization"],
  })
);
app.use(express.json());

// ─── Request logging ─────────────────────────────────────────────────────────
app.use((req, res, next) => {
  console.log(`${new Date().toISOString()} ${req.method} ${req.url}`);
  next();
});

// ─── Routes ──────────────────────────────────────────────────────────────────
// Root / welcome route
app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Traffic Flow Forecasting API is running",
    endpoints: {
      health: "GET /api/health",
      roads: "GET /api/roads",
      history: "GET /api/history/:roadId?hours=48",
      forecast: "POST /api/forecast",
      recentForecasts: "GET /api/forecasts/recent",
      analyticsMetrics: "GET /api/analytics/metrics",
    },
  });
});

// Convenient shortcut for health check
app.get("/health", (req, res) => res.redirect("/api/health"));

// Mount traffic routes under /api
app.use("/api", trafficRoutes);

// ─── 404 handler ─────────────────────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Endpoint not found",
    message: `Cannot ${req.method} ${req.originalUrl}`,
    hint: "All API routes are prefixed with /api (e.g. /api/health, /api/roads, /api/forecast). Visit GET / to view available endpoints.",
  });
});

// ─── Error handler ───────────────────────────────────────────────────────────
app.use((err, req, res, next) => {
  console.error("Unhandled error:", err);
  res.status(500).json({ success: false, error: "Internal server error" });
});

// ─── Start Server ────────────────────────────────────────────────────────────
async function start() {
  try {
    // Connect to MongoDB
    await connectDB();

    // Initialize ONNX model
    await inferenceService.initialize();

    // Auto-seed if database is empty
    const RoadSegment = require("./models/RoadSegment");
    const count = await RoadSegment.countDocuments();
    if (count === 0) {
      console.log("ℹ️ No road segments found. Auto-seeding initial dataset...");
      const { seedData } = require("./scripts/seed");
      await seedData();
    }

    // Start listening
    app.listen(PORT, () => {
      console.log(`\n🚀 Server running on http://localhost:${PORT}`);
      console.log(`📡 API base: http://localhost:${PORT}/api`);
      console.log(`🔧 Health: http://localhost:${PORT}/api/health\n`);
    });
  } catch (error) {
    console.error("Failed to start server:", error);
    process.exit(1);
  }
}

start();

module.exports = app; // For testing
