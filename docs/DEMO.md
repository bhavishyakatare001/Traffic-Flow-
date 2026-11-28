# Final Demonstration Guide

**Live deployed dashboard:** [Open Traffic Flow Forecasting](https://traffic-flow-six.vercel.app/)

Use the live dashboard for the demonstration. The local setup below is a fallback if the deployment is unavailable.

A 6-8 minute walkthrough covering approach, results and limitations. Figures referenced are in `docs/figures/`.

## Before you start

The live dashboard is the simplest option. If you need to run the project locally, use two terminals.

**Terminal 1 — backend**

```bash
cd backend
npm install
cp .env.example .env
npm start
```

The server connects to MongoDB using `MONGO_URI`. If it is unset or left as the example placeholder, local development uses `mongodb-memory-server` (which may download a MongoDB binary on first run). The server also auto-seeds the road and history data when the database is empty.

**Terminal 2 — frontend**

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173`. Set `VITE_API_URL` to your backend's `/api` base URL when it is not running at `http://localhost:5000/api`.

Before presenting, make one full local run with internet access if you plan to use the fallback database. Keep `docs/figures/04_model_comparison.png` and `06_forecast_vs_actual.png` open as a backup if the live demo fails.

## 1. The problem (1 min)

- Forecast I-94 traffic volume 1 to 6 hours ahead so congestion can be anticipated.
- Show `01_hourly_profile.png`: two weekday rush-hour peaks, a flat weekend. Predictable daily structure plus noise from weather and events.

## 2. Approach (2 min)

- Data: 6 years of hourly volume plus weather, 48k rows, with 10 months missing in the middle (`02_timeline_and_gap.png`).
- Preprocessing: fixed sensor errors, hourly grid, 14 features with cyclical time encoding, chronological 70/15/15 split, scaler fitted on train only.
- Model: 24 hours in, 6 hours out; 2-layer LSTM with last-step and mean pooling; exported to ONNX and served from Node.js.
- Key point to stress: evaluation is on the final 9 months, never seen in training or tuning.

## 3. Results (2 min)

- Show `04_model_comparison.png`: LSTM MAE 200 vs 567 (seasonal naive) vs 268 (Ridge).
- Say plainly that gradient boosting scores the same (199.6). The value of the LSTM here is that it meets the deep-learning brief and is already deployed, not that it beats every alternative.
- Show `06_forecast_vs_actual.png`: tracks the daily cycle; point out the 5 March dip it misses.

## 4. Live demo (1-2 min)

1. Open the dashboard, pick the I-94 corridor.
2. Request a 6-hour forecast; show the predicted volumes, congestion level and peak warning.
3. Click the **Snowstorm** preset and forecast again to show the weather damping rule's effect. Mention that this rule is hand-set, not learned.
4. Optional: `GET /api/analytics/metrics` to show the stored test metrics.

## 5. Limitations (1 min)

Lead with these before being asked:

- One sensor only; other corridors are scaled copies of the I-94 forecast.
- Error doubles in snow (MAE 363 vs 187).
- The displayed band is a ±8% heuristic covering 66% of test cases, not a 95% interval.
- Single run, single split; LSTM versus gradient boosting is a tie within this setup.

## Likely questions

| Question | Answer |
|---|---|
| Why an LSTM if gradient boosting ties? | It meets the brief and is integrated; boosting is a strong cheaper alternative, and I would retrain both with multiple seeds before claiming either is better. |
| How do you know there is no data leakage? | Chronological split with no shuffling, scaler fitted on the training split only, windows that span time gaps are removed. |
| Is R² = 0.97 good? | It is inflated by the daily cycle; seasonal naive alone scores 0.73. MAE against baselines is the fairer comparison. |
| How was the model validated for deployment? | ONNX output is checked against PyTorch (max difference under 1e-4), and running the ONNX model reproduces the stored test metrics exactly. |
| What went wrong during review? | A train/serve feature mismatch (rush hour defined differently) cost about 20% accuracy until fixed, and the "95%" label was wrong (measured 66%). Both are corrected. |
| What would you do next? | Multi-seed runs with confidence intervals, calibrated prediction intervals, a second sensor. |
