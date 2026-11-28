/**
 * importCsv.js — Import real historical traffic dataset from CSV into MongoDB
 *
 * Reads real UCI Metro Interstate Traffic Volume dataset from ml-pipeline/data/
 * and inserts historical records for roads into MongoDB.
 *
 * Usage:
 *   node scripts/importCsv.js             (imports latest 500 records by default)
 *   node scripts/importCsv.js --hours 72  (imports recent 72 hours)
 *   node scripts/importCsv.js --all       (imports full dataset)
 */

require("dotenv").config({ path: require("path").join(__dirname, "..", ".env") });
const fs = require("fs");
const readline = require("readline");
const path = require("path");
const mongoose = require("mongoose");
const connectDB = require("../config/db");
const RoadSegment = require("../models/RoadSegment");
const TrafficHistory = require("../models/TrafficHistory");
const { seedData } = require("./seed");
const { getCongestionLevel } = require("../services/inferenceService");

const CSV_PATH = path.join(
  __dirname,
  "..",
  "..",
  "ml-pipeline",
  "data",
  "Metro_Interstate_Traffic_Volume.csv"
);

async function importCsv() {
  console.log("\n📦 Metro Interstate Traffic Dataset Importer");
  console.log("============================================");

  if (!fs.existsSync(CSV_PATH)) {
    console.error(`❌ CSV file not found at: ${CSV_PATH}`);
    process.exit(1);
  }

  await connectDB();

  // Ensure road segments exist
  let roads = await RoadSegment.find();
  if (roads.length === 0) {
    console.log("ℹ️ No road segments found. Initializing road segments first...");
    roads = await seedData();
  }

  const primaryRoad = roads.find((r) => r.code === "I94-WB") || roads[0];
  console.log(`🛣️ Mapping primary dataset to road: ${primaryRoad.name} (${primaryRoad.code})`);

  // Parse command line arguments
  const args = process.argv.slice(2);
  const isAll = args.includes("--all");
  const hoursIdx = args.indexOf("--hours");
  const recordLimit = isAll ? Infinity : hoursIdx !== -1 ? parseInt(args[hoursIdx + 1], 10) || 72 : 500;

  console.log(`📖 Reading CSV records (Target: ${isAll ? "ALL rows" : `${recordLimit} records`})...`);

  const fileStream = fs.createReadStream(CSV_PATH);
  const rl = readline.createInterface({
    input: fileStream,
    crlfDelay: Infinity,
  });

  let isHeader = true;
  const rawRows = [];

  for await (const line of rl) {
    if (isHeader) {
      isHeader = false;
      continue;
    }
    if (!line.trim()) continue;

    // holiday,temp,rain_1h,snow_1h,clouds_all,weather_main,weather_description,date_time,traffic_volume
    const parts = line.split(",");
    if (parts.length >= 9) {
      rawRows.push({
        holiday: parts[0].trim(),
        tempK: parseFloat(parts[1]),
        rain1h: parseFloat(parts[2]) || 0,
        snow1h: parseFloat(parts[3]) || 0,
        cloudsAll: parseInt(parts[4], 10) || 0,
        dateTimeStr: parts[7].trim(),
        volume: parseInt(parts[8], 10) || 0,
      });
    }
  }

  console.log(`📊 Loaded ${rawRows.length} total rows from CSV.`);

  // Take the most recent rows up to recordLimit
  const selectedRows = isAll ? rawRows : rawRows.slice(-recordLimit);

  // Remap timestamps to recent hours relative to NOW so the forecast dashboard immediately uses them
  const now = new Date();
  now.setMinutes(0, 0, 0);

  const historyDocs = [];
  const total = selectedRows.length;

  for (let i = 0; i < total; i++) {
    const row = selectedRows[i];
    // Map backwards from now: oldest record is now - (total - i) hours
    const hoursAgo = total - 1 - i;
    const mappedTimestamp = new Date(now.getTime() - hoursAgo * 3600000);

    // Convert Kelvin to Celsius (filter anomaly 0K)
    let tempC = 20;
    if (row.tempK > 200) {
      tempC = Math.round((row.tempK - 273.15) * 10) / 10;
    }

    const { level: congestionLevel } = getCongestionLevel(
      row.volume,
      primaryRoad.maxHourlyCapacity
    );

    historyDocs.push({
      roadSegmentId: primaryRoad._id,
      timestamp: mappedTimestamp,
      trafficVolume: row.volume,
      tempC,
      rain1h: Math.min(row.rain1h, 100),
      snow1h: Math.min(row.snow1h, 100),
      cloudsAll: row.cloudsAll,
      isHoliday: row.holiday !== "None" && row.holiday !== "",
      congestionLevel,
    });
  }

  console.log(`💾 Inserting ${historyDocs.length} real historical records into MongoDB...`);

  // Clear existing history for primary road to avoid duplicate timestamps
  await TrafficHistory.deleteMany({ roadSegmentId: primaryRoad._id });
  await TrafficHistory.insertMany(historyDocs);

  console.log(`✅ Successfully imported ${historyDocs.length} real CSV records into MongoDB!`);
  console.log(`🕒 Timestamp range: ${historyDocs[0].timestamp.toISOString()} -> ${historyDocs[historyDocs.length - 1].timestamp.toISOString()}`);

  await mongoose.disconnect();
  console.log("\n✨ Done! Your database now has real historical dataset records.");
  process.exit(0);
}

importCsv().catch((err) => {
  console.error("❌ CSV import failed:", err);
  process.exit(1);
});
