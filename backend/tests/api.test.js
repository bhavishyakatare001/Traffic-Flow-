/**
 * api.test.js — Automated API endpoint tests
 *
 * Tests /api/health, /api/roads, and /api/forecast for valid responses.
 * Requires the server to be running and database to be seeded.
 *
 * Usage: node tests/api.test.js
 */

const http = require("http");

const BASE_URL = process.env.TEST_URL || "http://127.0.0.1:5000";

let passed = 0;
let failed = 0;

function request(method, path, body = null) {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE_URL);
    const options = {
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      method,
      headers: { "Content-Type": "application/json" },
      timeout: 15000,
    };

    const req = http.request(options, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, body: JSON.parse(data) });
        } catch {
          resolve({ status: res.statusCode, body: data });
        }
      });
    });

    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("Request timeout"));
    });

    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function assert(condition, testName, detail = "") {
  if (condition) {
    passed++;
    console.log(`  ✅ ${testName}`);
  } else {
    failed++;
    console.log(`  ❌ ${testName}${detail ? " — " + detail : ""}`);
  }
}

async function waitForServer(retries = 20, delay = 1000) {
  for (let i = 0; i < retries; i++) {
    try {
      const res = await request("GET", "/api/health");
      if (res.status === 200) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, delay));
  }
  return false;
}

async function runTests() {
  console.log("\n🧪 Running API Tests...\n");

  // Ensure server is up
  const isUp = await waitForServer(3, 500);
  if (!isUp) {
    console.log("Starting server in-process for tests...");
    require("../server");
    const ready = await waitForServer(25, 1000);
    if (!ready) {
      console.error("❌ Server failed to start within timeout.");
      process.exit(1);
    }
  }

  // ─── Test 1: Health Check ──────────────────────────────────────────────────
  console.log("── GET /api/health ──");
  try {
    const res = await request("GET", "/api/health");
    assert(res.status === 200, "Status 200");
    assert(res.body.status === "ok", "Status is 'ok'");
    assert(res.body.mongodb === "connected", "MongoDB connected");
    assert(res.body.onnxModel === "loaded", "ONNX model loaded");
    assert(typeof res.body.uptime === "number", "Uptime is a number");
  } catch (e) {
    failed++;
    console.log(`  ❌ Health check failed: ${e.message}`);
  }

  // ─── Test 2: Roads List ────────────────────────────────────────────────────
  console.log("\n── GET /api/roads ──");
  let roadId = null;
  try {
    const res = await request("GET", "/api/roads");
    assert(res.status === 200, "Status 200");
    assert(res.body.success === true, "success is true");
    assert(res.body.count >= 1, `Found ${res.body.count} road(s)`);
    assert(Array.isArray(res.body.data), "data is an array");

    if (res.body.data.length > 0) {
      const road = res.body.data[0];
      roadId = road._id;
      assert(typeof road.name === "string", "Road has name");
      assert(typeof road.code === "string", "Road has code");
      assert(typeof road.maxHourlyCapacity === "number", "Road has maxHourlyCapacity");
      assert(road.coordinates && typeof road.coordinates.lat === "number", "Road has coordinates");
    }
  } catch (e) {
    failed++;
    console.log(`  ❌ Roads list failed: ${e.message}`);
  }

  // ─── Test 3: History ───────────────────────────────────────────────────────
  if (roadId) {
    console.log("\n── GET /api/history/:roadId ──");
    try {
      const res = await request("GET", `/api/history/${roadId}?hours=48`);
      assert(res.status === 200, "Status 200");
      assert(res.body.success === true, "success is true");
      assert(res.body.count >= 1, `Found ${res.body.count} history records`);
    } catch (e) {
      failed++;
      console.log(`  ❌ History failed: ${e.message}`);
    }
  }

  // ─── Test 4: Forecast ──────────────────────────────────────────────────────
  if (roadId) {
    console.log("\n── POST /api/forecast ──");
    try {
      const res = await request("POST", "/api/forecast", {
        roadId,
        manualWeather: {
          tempC: 22,
          rain1h: 0,
          snow1h: 0,
          cloudsAll: 40,
          isHoliday: false,
        },
      });
      assert(res.status === 200, "Status 200");
      assert(res.body.success === true, "success is true");
      assert(Array.isArray(res.body.forecast), "forecast is an array");
      assert(res.body.forecast.length === 6, `Forecast has ${res.body.forecast.length} predictions`);

      if (res.body.forecast.length > 0) {
        const pred = res.body.forecast[0];
        assert(typeof pred.predictedVolume === "number", "Prediction has volume");
        assert(pred.predictedVolume > 0, `Volume is positive (${pred.predictedVolume})`);
        assert(
          ["Low", "Moderate", "High", "Severe"].includes(pred.congestionLevel),
          `Valid congestion level: ${pred.congestionLevel}`
        );
        assert(typeof pred.congestionPercent === "number", "Has congestion percent");
      }

      assert(res.body.peakWarning !== undefined, "Has peak warning");
      assert(Array.isArray(res.body.historical), "Has historical context");
    } catch (e) {
      failed++;
      console.log(`  ❌ Forecast failed: ${e.message}`);
    }
  }

  // ─── Test 5: Recent Forecasts ──────────────────────────────────────────────
  console.log("\n── GET /api/forecasts/recent ──");
  try {
    const res = await request("GET", "/api/forecasts/recent");
    assert(res.status === 200, "Status 200");
    assert(res.body.success === true, "success is true");
    assert(Array.isArray(res.body.data), "data is an array");
  } catch (e) {
    failed++;
    console.log(`  ❌ Recent forecasts failed: ${e.message}`);
  }

  // ─── Test 6: Analytics Metrics ─────────────────────────────────────────────
  console.log("\n── GET /api/analytics/metrics ──");
  try {
    const res = await request("GET", "/api/analytics/metrics");
    assert(res.status === 200, "Status 200");
    assert(res.body.success === true, "success is true");
    assert(res.body.modelMetrics !== undefined, "Has model metrics");
    assert(typeof res.body.totalHistoryRecords === "number", "Has total history count");
  } catch (e) {
    failed++;
    console.log(`  ❌ Analytics metrics failed: ${e.message}`);
  }

  // ─── Test 7: Validation Error ──────────────────────────────────────────────
  console.log("\n── POST /api/forecast (invalid) ──");
  try {
    const res = await request("POST", "/api/forecast", {});
    assert(res.status === 400, "Status 400 for missing roadId");
    assert(res.body.success === false, "success is false");
  } catch (e) {
    failed++;
    console.log(`  ❌ Validation test failed: ${e.message}`);
  }

  // ─── Summary ──────────────────────────────────────────────────────────────
  console.log(`\n${"═".repeat(50)}`);
  console.log(`  Results: ${passed} passed, ${failed} failed`);
  console.log(`${"═".repeat(50)}\n`);

  process.exit(failed > 0 ? 1 : 0);
}

runTests();
