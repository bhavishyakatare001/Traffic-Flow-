const mongoose = require("mongoose");

const roadSegmentSchema = new mongoose.Schema(
  {
    name: { type: String, required: true },
    code: { type: String, required: true, unique: true },
    corridor: { type: String, required: true },
    lanes: { type: Number, required: true },
    speedLimitKmh: { type: Number, required: true },
    maxHourlyCapacity: { type: Number, required: true, default: 6500 },
    capacityMultiplier: { type: Number, required: true, default: 1.0 },
    coordinates: {
      lat: { type: Number, required: true },
      lng: { type: Number, required: true },
    },
  },
  { timestamps: true }
);

module.exports = mongoose.model("RoadSegment", roadSegmentSchema);
