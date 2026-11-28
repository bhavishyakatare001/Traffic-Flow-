# Complete Free Deployment Guide: Traffic Flow Forecasting System

This project is built using a MERN-compatible architecture optimized for **100% Free Tier Cloud Deployment**:
- **ML Model Runtime:** Bundled inside the Node.js backend using `onnxruntime-node` (no expensive GPU or separate Python microservice required).
- **Database:** MongoDB Atlas (Free M0 Sandbox - 512MB storage, forever free).
- **Backend API:** Render (Free Web Service) or Railway / Koyeb.
- **Frontend App:** Vercel (Free Global Edge CDN) or Netlify.

---

## 1. Database Setup (MongoDB Atlas — Free Forever)

1. Go to [mongodb.com/cloud/atlas](https://www.mongodb.com/cloud/atlas) and sign up for a free account.
2. Click **Create a Deployment** -> Select **M0 (Free)**.
3. Choose a provider and region closest to you (e.g. AWS / us-east-1).
4. Under **Security Quickstart**:
   - Create a database user with username and password (e.g., `traffic_user` / `YourStrongPassword123`).
   - Under **Network Access**, add IP Address `0.0.0.0/0` (Allow Access from Anywhere) so Render/Vercel can connect.
5. Click **Connect** -> **Drivers** -> Copy your Connection String:
   ```
   mongodb+srv://traffic_user:<password>@cluster0.xxxx.mongodb.net/traffic-forecasting?retryWrites=true&w=majority
   ```
6. **Automatic Seeding:** The first time the backend connects to your new MongoDB Atlas database, it will automatically detect 0 roads and seed all 4 road segments and 72 hours of historical records automatically.

### How to Feed the Dataset to MongoDB:
- **Option 1 (Automatic):** Just start the server (`node server.js` or `npm start`). It detects an empty DB and seeds automatically.
- **Option 2 (Calibrated Seed):** Run `npm run seed` in `backend/` to reset and seed 72h across all 4 corridors.
- **Option 3 (Real UCI Dataset CSV):** Run `npm run import-csv` in `backend/` to import real historical records directly from `Metro_Interstate_Traffic_Volume.csv` (48,204 rows).

---

## 2. Where & How to Deploy the Deep Learning Model

### Why you DO NOT need a separate Python/GPU server:
- During development, the PyTorch model was exported to **ONNX (`traffic_model.onnx`)** with its input scalers (`scaler_params.json`).
- These artifacts are checked directly into [`backend/ml_artifacts/`](file:///c:/Users/samsung/OneDrive/Desktop/traffic-forecasting/backend/ml_artifacts).
- In production, Node.js uses `onnxruntime-node` on CPU. It executes the multi-horizon LSTM in **< 10ms with only ~120 MB RAM usage**.
- **Result:** Your model deploys directly inside your Node.js backend on Render's 512 MB free tier with zero extra cost.

---

## 3. Backend Deployment (Render — Free Tier)

1. Push your repository to GitHub.
2. Sign in to [render.com](https://render.com) and click **New +** -> **Web Service**.
3. Connect your GitHub repository.
4. Configure the service:
   - **Name:** `traffic-forecasting-api`
   - **Root Directory:** `backend`
   - **Environment:** `Node`
   - **Build Command:** `npm install`
   - **Start Command:** `node server.js`
   - **Instance Type:** `Free` (0.1 CPU, 512 MB RAM)
5. Under **Environment Variables**, add:
   - `PORT`: `5000`
   - `NODE_ENV`: `production`
   - `MONGO_URI`: `mongodb+srv://traffic_user:yourPassword@cluster0.xxxx.mongodb.net/traffic-forecasting?retryWrites=true&w=majority`
   - `CORS_ORIGIN`: `*` (or your frontend domain once deployed)
6. Click **Deploy Web Service**.
   - Your backend will be live at: `https://traffic-forecasting-api.onrender.com`
   - Test it at: `https://traffic-forecasting-api.onrender.com/api/health`

---

## 4. Frontend Deployment (Vercel — Free Tier)

1. Sign in to [vercel.com](https://vercel.com) and click **Add New...** -> **Project**.
2. Import your GitHub repository.
3. Configure the project:
   - **Framework Preset:** `Vite`
   - **Root Directory:** Click edit and select `frontend`
   - **Build Command:** `npm run build`
   - **Output Directory:** `dist`
4. Under **Environment Variables**, add:
   - `VITE_API_URL`: `https://traffic-forecasting-api.onrender.com/api`
5. Click **Deploy**.
   - Your dashboard will be live at: `https://traffic-forecasting.vercel.app`

---

## 5. Verification Checklist

- [ ] Visit `https://your-backend.onrender.com/api/health` -> should return `status: "ok"`, `mongodb: "connected"`, `onnxModel: "loaded"`.
- [ ] Open `https://your-frontend.vercel.app` -> dashboard loads road segments and 24h history.
- [ ] Click **Run 6h Traffic Forecast** -> "Latest Active Forecast" spotlight banner updates immediately.
- [ ] Check MongoDB Atlas -> `forecastlogs` collection contains each saved forecast run.
