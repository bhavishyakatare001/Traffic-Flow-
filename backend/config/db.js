const mongoose = require("mongoose");
const path = require("path");

let mongodInstance = null;

const connectDB = async () => {
  const uri = process.env.MONGO_URI;
  const isPlaceholder = !uri || uri.includes("<user>") || uri.includes("<password>");

  if (!isPlaceholder) {
    try {
      const conn = await mongoose.connect(uri, { serverSelectionTimeoutMS: 5000 });
      console.log(`✅ MongoDB connected to Atlas/Remote: ${conn.connection.host}`);
      return conn;
    } catch (error) {
      console.warn(`⚠️ Failed connecting to remote Mongo (${error.message}). Checking in-memory fallback...`);
    }
  }

  // In-memory fallback for local dev & testing
  try {
    const { MongoMemoryServer } = require("mongodb-memory-server");
    const localCache = path.join(__dirname, "..", "node_modules", ".cache", "mongodb-memory-server");
    mongodInstance = await MongoMemoryServer.create({
      binary: {
        downloadDir: localCache,
        version: "8.2.6",
      },
    });
    const memoryUri = mongodInstance.getUri();
    const conn = await mongoose.connect(memoryUri);
    console.log(`✅ MongoDB connected to in-memory instance: ${memoryUri}`);
    return conn;
  } catch (memErr) {
    console.error(`❌ Could not connect to MongoDB or start in-memory server: ${memErr.message}`);
    process.exit(1);
  }
};

// Graceful cleanup
process.on("SIGINT", async () => {
  if (mongodInstance) await mongodInstance.stop();
  await mongoose.disconnect();
  process.exit(0);
});

module.exports = connectDB;
