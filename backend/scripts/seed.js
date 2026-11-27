/**
 * seed.js — Database Seed Script
 *
 * Seeds 4 road segments and 72 hours of sample historical traffic
 * records into MongoDB for development and testing.
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const RoadSegment = require("../models/RoadSegment");
const TrafficHistory = require("../models/TrafficHistory");
const { getCongestionLevel } = require("../services/inferenceService");

// ─── Road Segments ───────────────────────────────────────────────────────────
const ROAD_SEGMENTS = [
  {
    name: "I-94 Westbound Main Corridor",
    code: "I94-WB",
    corridor: "Interstate 94",
    lanes: 4,
    speedLimitKmh: 105,
    maxHourlyCapacity: 6500,
    capacityMultiplier: 1.0,
    coordinates: { lat: 44.8831, lng: -93.2178 },
  },
  {
    name: "City Ring Road Express",
    code: "CRR-EX",
    corridor: "Metropolitan Ring",
    lanes: 3,
    speedLimitKmh: 90,
    maxHourlyCapacity: 5000,
    capacityMultiplier: 0.85,
    coordinates: { lat: 44.9537, lng: -93.09 },
  },
  {
    name: "Downtown Arterial Ave",
    code: "DTA-AVE",
    corridor: "Downtown Grid",
    lanes: 2,
    speedLimitKmh: 50,
    maxHourlyCapacity: 3000,
    capacityMultiplier: 0.65,
    coordinates: { lat: 44.9778, lng: -93.265 },
  },
  {
    name: "Airport Bypass Highway",
    code: "APT-BYP",
    corridor: "Airport Connector",
    lanes: 3,
    speedLimitKmh: 80,
    maxHourlyCapacity: 4500,
    capacityMultiplier: 0.75,
    coordinates: { lat: 44.884, lng: -93.2218 },
  },
];

/**
 * Generate realistic traffic volume for a given hour.
 * Uses a diurnal curve with morning and evening rush hour peaks.
 */
function generateTrafficVolume(hour, maxCapacity, multiplier, isWeekend) {
  const weekdayPattern = [
    0.08, 0.05, 0.04, 0.04, 0.06, 0.15, // 00-05
    0.35, 0.65, 0.78, 0.70, 0.55, 0.50, // 06-11 (morning rush)
    0.52, 0.55, 0.53, 0.58, 0.72, 0.82, // 12-17 (evening rush)
    0.68, 0.45, 0.30, 0.22, 0.15, 0.10, // 18-23
  ];
  const weekendPattern = [
    0.06, 0.04, 0.03, 0.03, 0.04, 0.08, // 00-05
    0.15, 0.22, 0.30, 0.38, 0.42, 0.48, // 06-11
    0.52, 0.55, 0.52, 0.48, 0.45, 0.40, // 12-17
    0.35, 0.28, 0.22, 0.18, 0.12, 0.08, // 18-23
  ];

  const pattern = isWeekend ? weekendPattern : weekdayPattern;
  const baseFraction = pattern[hour];

  // Random variation (±12%)
  const noise = 1 + (Math.random() - 0.5) * 0.24;
  const volume = Math.round(maxCapacity * (multiplier || 1.0) * baseFraction * noise);

  return Math.max(50, volume);
}

/**
 * Generate weather data with seasonal and diurnal variation.
 */
function generateWeather(hour, dayOfYear) {
  const seasonalTemp = 15 + 15 * Math.sin((2 * Math.PI * (dayOfYear - 80)) / 365);
  const diurnalVar = 5 * Math.sin((2 * Math.PI * (hour - 6)) / 24);
  const tempC = seasonalTemp + diurnalVar + (Math.random() - 0.5) * 4;

  const rain1h = Math.random() < 0.12 ? Math.round(Math.random() * 5 * 10) / 10 : 0;
  const snow1h = tempC < 1 && Math.random() < 0.08 ? Math.round(Math.random() * 2 * 10) / 10 : 0;
  const cloudsAll = Math.round(Math.random() * 100);

  return { tempC: Math.round(tempC * 10) / 10, rain1h, snow1h, cloudsAll };
}

async function seedData() {
  // Clear existing data
  await RoadSegment.deleteMany({});
  await TrafficHistory.deleteMany({});
  console.log("  Cleared existing road and history data");

  // Insert road segments
  const roads = await RoadSegment.insertMany(ROAD_SEGMENTS);
  console.log(`  ✅ Inserted ${roads.length} road segments`);

  // Generate 72 hours of historical data for each road
  const now = new Date();
  const records = [];
  const hoursBack = 72;

  for (const road of roads) {
    for (let h = hoursBack; h >= 0; h--) {
      const timestamp = new Date(now.getTime() - h * 3600000);
      timestamp.setMinutes(0, 0, 0);

      const hour = timestamp.getHours();
      const dow = timestamp.getDay();
      const isWeekend = dow === 0 || dow === 6;
      const dayOfYear = Math.floor(
        (timestamp - new Date(timestamp.getFullYear(), 0, 0)) / 86400000
      );

      const volume = generateTrafficVolume(
        hour,
        road.maxHourlyCapacity,
        road.capacityMultiplier,
        isWeekend
      );

      const weather = generateWeather(hour, dayOfYear);
      const { level: congestionLevel } = getCongestionLevel(volume, road.maxHourlyCapacity);

      records.push({
        roadSegmentId: road._id,
        timestamp,
        trafficVolume: volume,
        tempC: weather.tempC,
        rain1h: weather.rain1h,
        snow1h: weather.snow1h,
        cloudsAll: weather.cloudsAll,
        isHoliday: false,
        congestionLevel,
      });
    }
  }

  // Batch insert
  await TrafficHistory.insertMany(records);
  console.log(`  ✅ Inserted ${records.length} historical traffic records (${hoursBack + 1} hours × ${roads.length} roads)`);

  return roads;
}

async function seed() {
  try {
    await connectDB();
    console.log("\n🌱 Starting database seed...\n");
    await seedData();
    console.log("\n✅ Seed complete!");
  } catch (error) {
    console.error("❌ Seed error:", error);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
}

if (require.main === module) {
  seed();
}

module.exports = { seedData };
