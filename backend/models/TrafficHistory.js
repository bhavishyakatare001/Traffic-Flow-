const mongoose = require("mongoose");

const trafficHistorySchema = new mongoose.Schema(
  {
    roadSegmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "RoadSegment",
      required: true,
      index: true,
    },
    timestamp: { type: Date, required: true, index: true },
    trafficVolume: { type: Number, required: true },
    tempC: { type: Number, required: true },
    rain1h: { type: Number, default: 0 },
    snow1h: { type: Number, default: 0 },
    cloudsAll: { type: Number, default: 0 },
    isHoliday: { type: Boolean, default: false },
    congestionLevel: {
      type: String,
      enum: ["Low", "Moderate", "High", "Severe"],
      required: true,
    },
  },
  { timestamps: true }
);

// Compound index for efficient queries
trafficHistorySchema.index({ roadSegmentId: 1, timestamp: -1 });

module.exports = mongoose.model("TrafficHistory", trafficHistorySchema);
