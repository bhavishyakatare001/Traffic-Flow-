/**
 * inferenceService.js — ONNX Runtime Inference Engine
 *
 * Loads the traffic ONNX model once at startup and provides
 * prediction capabilities with proper feature scaling.
 * Inference executes on CPU via onnxruntime-node.
 */

const ort = require("onnxruntime-node");
const path = require("path");
const fs = require("fs");

const MODEL_PATH = path.join(__dirname, "..", "ml_artifacts", "traffic_model.onnx");
const SCALER_PATH = path.join(__dirname, "..", "ml_artifacts", "scaler_params.json");

let session = null;
let scalerParams = null;
let modelLoaded = false;

/**
 * Initialize: load ONNX model and scaler params.
 * Called once at server startup.
 */
async function initialize() {
  try {
    if (!fs.existsSync(SCALER_PATH)) {
      throw new Error(`Scaler params file not found at ${SCALER_PATH}`);
    }
    const raw = fs.readFileSync(SCALER_PATH, "utf-8");
    scalerParams = JSON.parse(raw);
    console.log(`✅ Scaler params loaded: ${scalerParams.feature_order.length} features (seq_len=${scalerParams.seq_len}, horizon=${scalerParams.horizon})`);

    if (!fs.existsSync(MODEL_PATH)) {
      throw new Error(`ONNX model file not found at ${MODEL_PATH}`);
    }
    session = await ort.InferenceSession.create(MODEL_PATH, {
      executionProviders: ["cpu"],
    });
    modelLoaded = true;
    console.log(`✅ ONNX model loaded from ${MODEL_PATH}`);
  } catch (error) {
    console.error("❌ Failed to initialize inference service:", error.message);
    modelLoaded = false;
  }
}

/**
 * Check if model is ready for inference.
 */
function isModelLoaded() {
  return modelLoaded;
}

/**
 * Scale a single feature value using MinMax scaling.
 */
function scaleValue(value, featureIndex) {
  const min = scalerParams.data_min[featureIndex];
  const max = scalerParams.data_max[featureIndex];
  if (max === min) return 0;
  return (value - min) / (max - min);
}

/**
 * Inverse-scale a predicted traffic volume value.
 */
function inverseScaleTarget(scaledValue) {
  const { target_min, target_max } = scalerParams;
  return scaledValue * (target_max - target_min) + target_min;
}

/**
 * Compute congestion level from volume and capacity.
 * Levels:
 *  - < 40%: Low
 *  - 40% – 69%: Moderate
 *  - 70% – 89%: High
 *  - >= 90%: Severe
 */
function getCongestionLevel(volume, maxCapacity) {
  if (!maxCapacity || maxCapacity <= 0) maxCapacity = 6500;
  const ratio = volume / maxCapacity;
  const percent = Math.min(100, Math.max(0, Math.round(ratio * 100)));
  let level;
  if (ratio < 0.4) level = "Low";
  else if (ratio < 0.7) level = "Moderate";
  else if (ratio < 0.9) level = "High";
  else level = "Severe";
  return { level, percent };
}

/**
 * Build a feature vector for one timestep.
 * Normalizes input traffic volume to highway base scale so smaller roads
 * are not artificially double-damped.
 */
function buildFeatureVector(record, roadMultiplier = 1.0) {
  const dt = new Date(record.timestamp);
  const hour = dt.getHours();
  const dow = dt.getDay(); // 0=Sunday
  const pyDow = dow === 0 ? 6 : dow - 1;
  const month = dt.getMonth() + 1; // 1-12

  // Normalize volume to baseline highway scale for the neural network
  const mult = roadMultiplier > 0 ? roadMultiplier : 1.0;
  const rawVol = typeof record.trafficVolume === "number" ? record.trafficVolume : (record.volume || 0);
  const normalizedVolume = rawVol / mult;

  const features = {
    temp_c: typeof record.tempC === "number" ? record.tempC : (record.temperature ?? 20),
    rain_1h: typeof record.rain1h === "number" ? record.rain1h : (record.rain_1h ?? 0),
    snow_1h: typeof record.snow1h === "number" ? record.snow1h : (record.snow_1h ?? 0),
    clouds_all: typeof record.cloudsAll === "number" ? record.cloudsAll : (record.clouds_all ?? 50),
    hour_sin: Math.sin((2 * Math.PI * hour) / 24),
    hour_cos: Math.cos((2 * Math.PI * hour) / 24),
    dow_sin: Math.sin((2 * Math.PI * pyDow) / 7),
    dow_cos: Math.cos((2 * Math.PI * pyDow) / 7),
    month_sin: Math.sin((2 * Math.PI * month) / 12),
    month_cos: Math.cos((2 * Math.PI * month) / 12),
    is_weekend: pyDow >= 5 ? 1 : 0,
    // Must match ml-pipeline/preprocess.py exactly: rush hour is defined by hour of day only,
    // with no weekday condition. A weekday-only version here made test MAE 20% worse.
    is_rush_hour: ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 19)) ? 1 : 0,
    is_holiday: record.isHoliday || record.is_holiday ? 1 : 0,
    traffic_volume: normalizedVolume,
  };

  return scalerParams.feature_order.map((name, idx) => scaleValue(features[name], idx));
}

/**
 * Run ONNX inference given 24 hours of historical records.
 *
 * @param {Array<Object>} history - Last 24 hourly records
 * @param {Object} road - Road segment document (capacityMultiplier, maxHourlyCapacity)
 * @param {Array<Object>} futureWeather - Next 6 hours of weather data
 * @param {Date} [baseDate] - Reference timestamp for predictions
 * @returns {Object} { predictions, peakWarning, recommendation }
 */
async function predict(history, road, futureWeather = [], baseDate = new Date()) {
  if (!modelLoaded || !session) {
    throw new Error("Model not loaded. Call initialize() first.");
  }

  const seqLen = scalerParams.seq_len;
  const horizon = scalerParams.horizon;
  const numFeatures = scalerParams.feature_order.length;

  if (history.length < seqLen) {
    throw new Error(`Need at least ${seqLen} historical records, got ${history.length}`);
  }

  const recentHistory = history.slice(-seqLen);
  const multiplier = typeof road.capacityMultiplier === "number" ? road.capacityMultiplier : 1.0;
  const maxCap = road.maxHourlyCapacity || 6500;

  // Last observed traffic volume for smooth continuity & delta calculations
  const lastObserved = recentHistory[recentHistory.length - 1];
  const lastObservedVol = lastObserved ? (lastObserved.trafficVolume ?? lastObserved.volume ?? 0) : 0;

  // Build input tensor [1, seqLen, numFeatures]
  const inputData = new Float32Array(seqLen * numFeatures);
  for (let t = 0; t < seqLen; t++) {
    const vec = buildFeatureVector(recentHistory[t], multiplier);
    for (let f = 0; f < numFeatures; f++) {
      inputData[t * numFeatures + f] = vec[f];
    }
  }

  const inputTensor = new ort.Tensor("float32", inputData, [1, seqLen, numFeatures]);

  // Run inference
  const results = await session.run({ input: inputTensor });
  const output = results.output.data; // Float32Array of length `horizon`

  const predictions = [];
  let peakVolume = -1;
  let peakHour = null;
  let prevVolume = lastObservedVol;

  for (let i = 0; i < horizon; i++) {
    const rawPredicted = Math.max(0, inverseScaleTarget(output[i]));
    // Scale highway prediction to road's specific capacity
    let volume = Math.round(rawPredicted * multiplier);

    // Weather impact adjustments for severe snow/rain
    const w = futureWeather[i] || {};
    const rain = w.rain1h || w.rain_1h || 0;
    const snow = w.snow1h || w.snow_1h || 0;
    if (rain > 15 || snow > 5) {
      // Adverse weather reduces vehicle throughput / flow capacity by 8-15%
      const weatherDamping = 1 - Math.min(0.20, (rain * 0.004) + (snow * 0.015));
      volume = Math.round(volume * weatherDamping);
    }

    const { level, percent } = getCongestionLevel(volume, maxCap);
    const timestamp = futureWeather[i]?.timestamp || new Date(baseDate.getTime() + (i + 1) * 3600000);

    // Calculate delta vs previous step
    const deltaFromPrev = volume - prevVolume;
    const deltaPctFromPrev = prevVolume > 0 ? Math.round((deltaFromPrev / prevVolume) * 1000) / 10 : 0;
    prevVolume = volume;

    // Heuristic +/-8% band around the forecast. On the held-out test set it contains the
    // actual value ~66% of the time (see docs/REPORT.md), so it is NOT a 95% interval.
    const margin = Math.round(volume * 0.08);
    const confidence = {
      lower: Math.max(0, volume - margin),
      upper: volume + margin,
    };

    predictions.push({
      timestamp,
      volume,
      predictedVolume: volume,
      congestion_level: level,
      congestionLevel: level,
      congestion_percent: percent,
      congestionPercent: percent,
      confidence,
      deltaFromPrev,
      deltaPctFromPrev,
      weather: {
        tempC: w.tempC ?? 20,
        rain1h: rain,
        snow1h: snow,
        cloudsAll: w.cloudsAll ?? 40,
      },
    });

    if (volume > peakVolume) {
      peakVolume = volume;
      peakHour = timestamp;
    }
  }

  const peakCongestion = getCongestionLevel(peakVolume, maxCap);
  const peakTimeStr = new Date(peakHour).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  let recommendation = "✅ Traffic is moving smoothly. Optimal travel conditions throughout the next 6 hours.";
  if (peakCongestion.level === "Severe") {
    recommendation = `🚨 Critical gridlock expected around ${peakTimeStr} (${peakVolume.toLocaleString()} veh/h, ${peakCongestion.percent}% capacity). Recommend delaying non-essential travel or rerouting.`;
  } else if (peakCongestion.level === "High") {
    recommendation = `⚠️ Heavy congestion anticipated around ${peakTimeStr} (${peakVolume.toLocaleString()} veh/h). Best travel window is within the next 60 minutes.`;
  } else if (peakCongestion.level === "Moderate") {
    recommendation = `🟡 Moderate travel density expected near ${peakTimeStr}. Expect slight slowdowns near major interchange merges.`;
  }

  const peakWarning = {
    peakVolume,
    peakHour,
    congestionLevel: peakCongestion.level,
    congestionPercent: peakCongestion.percent,
    recommendation,
    message:
      peakCongestion.level === "Severe"
        ? `⚠️ SEVERE congestion expected around ${peakTimeStr} with ${peakVolume.toLocaleString()} vehicles/hr (${peakCongestion.percent}% capacity)`
        : peakCongestion.level === "High"
        ? `🟠 HIGH congestion expected around ${peakTimeStr} with ${peakVolume.toLocaleString()} vehicles/hr (${peakCongestion.percent}% capacity)`
        : peakCongestion.level === "Moderate"
        ? `🟡 MODERATE flow around ${peakTimeStr} (peak: ${peakVolume.toLocaleString()} vehicles/hr, ${peakCongestion.percent}% capacity)`
        : `🟢 Light, free-flowing traffic expected (peak: ${peakVolume.toLocaleString()} vehicles/hr)`,
  };

  return { predictions, peakWarning, recommendation };
}

module.exports = { initialize, isModelLoaded, predict, getCongestionLevel };
