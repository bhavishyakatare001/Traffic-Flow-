3/**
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
    // Load scaler params
    if (!fs.existsSync(SCALER_PATH)) {
      throw new Error(`Scaler params file not found at ${SCALER_PATH}`);
    }
    const raw = fs.readFileSync(SCALER_PATH, "utf-8");
    scalerParams = JSON.parse(raw);
    console.log(`✅ Scaler params loaded: ${scalerParams.feature_order.length} features (seq_len=${scalerParams.seq_len}, horizon=${scalerParams.horizon})`);

    // Load ONNX model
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
  const percent = Math.round(ratio * 100);
  let level;
  if (ratio < 0.4) level = "Low";
  else if (ratio < 0.7) level = "Moderate";
  else if (ratio < 0.9) level = "High";
  else level = "Severe";
  return { level, percent };
}

/**
 * Build a feature vector for one timestep.
 * Feature order must match scaler_params.feature_order exactly:
 * [temp_c, rain_1h, snow_1h, clouds_all, hour_sin, hour_cos, dow_sin, dow_cos,
 *  month_sin, month_cos, is_weekend, is_rush_hour, is_holiday, traffic_volume]
 */
function buildFeatureVector(record) {
  const dt = new Date(record.timestamp);
  const hour = dt.getHours();
  const dow = dt.getDay(); // 0=Sunday
  // Convert to Monday=0 convention matching Python's dayofweek
  const pyDow = dow === 0 ? 6 : dow - 1;
  const month = dt.getMonth() + 1; // 1-12

  const features = {
    temp_c: typeof record.tempC === "number" ? record.tempC : 20,
    rain_1h: typeof record.rain1h === "number" ? record.rain1h : 0,
    snow_1h: typeof record.snow1h === "number" ? record.snow1h : 0,
    clouds_all: typeof record.cloudsAll === "number" ? record.cloudsAll : 50,
    hour_sin: Math.sin((2 * Math.PI * hour) / 24),
    hour_cos: Math.cos((2 * Math.PI * hour) / 24),
    dow_sin: Math.sin((2 * Math.PI * pyDow) / 7),
    dow_cos: Math.cos((2 * Math.PI * pyDow) / 7),
    month_sin: Math.sin((2 * Math.PI * month) / 12),
    month_cos: Math.cos((2 * Math.PI * month) / 12),
    is_weekend: pyDow >= 5 ? 1 : 0,
    is_rush_hour: (pyDow < 5 && ((hour >= 7 && hour < 10) || (hour >= 16 && hour < 19))) ? 1 : 0,
    is_holiday: record.isHoliday ? 1 : 0,
    traffic_volume: typeof record.trafficVolume === "number" ? record.trafficVolume : 0,
  };

  // Build vector in feature_order
  return scalerParams.feature_order.map((name, idx) => scaleValue(features[name], idx));
}

/**
 * Run ONNX inference given 24 hours of historical records.
 *
 * @param {Array<Object>} history - Last 24 hourly records
 * @param {Object} road - Road segment document (capacityMultiplier, maxHourlyCapacity)
 * @param {Array<Object>} futureWeather - Next 6 hours of weather data
 * @param {Date} [baseDate] - Reference timestamp for predictions
 * @returns {Object} { predictions, peakWarning }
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

  // Take the last seqLen records
  const recentHistory = history.slice(-seqLen);

  // Build input tensor [1, seqLen, numFeatures]
  const inputData = new Float32Array(seqLen * numFeatures);
  for (let t = 0; t < seqLen; t++) {
    const vec = buildFeatureVector(recentHistory[t]);
    for (let f = 0; f < numFeatures; f++) {
      inputData[t * numFeatures + f] = vec[f];
    }
  }

  const inputTensor = new ort.Tensor("float32", inputData, [1, seqLen, numFeatures]);

  // Run inference
  const results = await session.run({ input: inputTensor });
  const output = results.output.data; // Float32Array of length `horizon`

  // Base road capacity & multiplier
  const multiplier = typeof road.capacityMultiplier === "number" ? road.capacityMultiplier : 1.0;
  const maxCap = road.maxHourlyCapacity || 6500;

  const predictions = [];
  let peakVolume = -1;
  let peakHour = null;

  for (let i = 0; i < horizon; i++) {
    const baseVolume = Math.max(0, inverseScaleTarget(output[i]));
    // Apply road's capacityMultiplier to scale base highway forecast to this road
    const volume = Math.round(baseVolume * multiplier);

    const { level, percent } = getCongestionLevel(volume, maxCap);
    const timestamp = futureWeather[i]?.timestamp || new Date(baseDate.getTime() + (i + 1) * 3600000);

    predictions.push({
      timestamp,
      predictedVolume: volume,
      congestionLevel: level,
      congestionPercent: percent,
    });

    if (volume > peakVolume) {
      peakVolume = volume;
      peakHour = timestamp;
    }
  }

  const peakCongestion = getCongestionLevel(peakVolume, maxCap);
  const timeFormatted = peakHour instanceof Date ? peakHour.toISOString() : new Date(peakHour).toISOString();
  const peakWarning = {
    peakVolume,
    peakHour,
    congestionLevel: peakCongestion.level,
    congestionPercent: peakCongestion.percent,
    message:
      peakCongestion.level === "Severe"
        ? `⚠️ SEVERE congestion expected around ${timeFormatted} with ${peakVolume} vehicles/hr (${peakCongestion.percent}% capacity)`
        : peakCongestion.level === "High"
          ? `🟠 HIGH congestion expected around ${timeFormatted} with ${peakVolume} vehicles/hr (${peakCongestion.percent}% capacity)`
          : peakCongestion.level === "Moderate"
            ? `🟡 MODERATE congestion expected (peak: ${peakVolume} vehicles/hr, ${peakCongestion.percent}% capacity)`
            : `🟢 Traffic expected to remain light and free-flowing (peak: ${peakVolume} vehicles/hr)`,
  };

  return { predictions, peakWarning };
}

module.exports = { initialize, isModelLoaded, predict, getCongestionLevel };
