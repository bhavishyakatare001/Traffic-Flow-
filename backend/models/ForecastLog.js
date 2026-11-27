const mongoose = require("mongoose");

const predictionSchema = new mongoose.Schema(
  {
    timestamp: { type: Date, required: true },
    predictedVolume: { type: Number, required: true },
    congestionLevel: {
      type: String,
      enum: ["Low", "Moderate", "High", "Severe"],
      required: true,
    },
    congestionPercent: { type: Number, required: true },
  },
  { _id: false }
);

const forecastLogSchema = new mongoose.Schema(
  {
    roadSegmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RoadSegment",
      required: true,
      index: true,
    },
    requestedAt: { type: Date, required: true, default: Date.now },
    inputWeather: { type: mongoose.Schema.Types.Mixed },
    predictions: [predictionSchema],
    modelVersion: { type: String, default: "1.0.0" },
  },
  { timestamps: true }
);

module.exports = mongoose.model("ForecastLog", forecastLogSchema);
