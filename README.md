# Traffic Flow Forecasting

**Live dashboard:** [Open Traffic Flow Forecasting](https://traffic-flow-six.vercel.app/)

The dashboard is deployed on Vercel and provides six-hour traffic forecasts, congestion levels and weather scenarios. The frontend reads its API base URL from `VITE_API_URL`; without that variable it uses `http://localhost:5000/api` for local development.

Deep learning forecasts of hourly highway traffic volume, from raw data to a deployed API and dashboard. An LSTM reads the previous 24 hours of traffic, weather and calendar features and predicts the next 6 hours on Interstate 94 (Minneapolis-St. Paul).

![One test week: forecast vs actual](docs/figures/06_forecast_vs_actual.png)

## Results at a glance

Held-out test period (2017-12-29 to 2018-09-30, 6,583 windows), vehicles per hour:

| Model | MAE | RMSE | MAPE | R² |
|---|---|---|---|---|
| Persistence (repeat last hour) | 1585.9 | 2112.5 | 100.6% | -0.145 |
| Seasonal naive (same hour yesterday) | 566.7 | 1031.1 | 25.4% | 0.727 |
| Ridge regression | 268.4 | 401.3 | 14.3% | 0.959 |
| Gradient boosting | 199.6 | 317.3 | 9.7% | 0.974 |
| **LSTM (deployed)** | 200.0 | 321.4 | 9.4% | 0.974 |

The LSTM reduces error by 65% against seasonal naive and 25% against Ridge, and is statistically indistinguishable from gradient boosting in this setup. Details, caveats and error analysis are in the [project report](docs/REPORT.md).

## Documentation

| Deliverable | Where |
|---|---|
| Runnable project | [`ml-pipeline/`](ml-pipeline/) (Python), [`backend/`](backend/), [`frontend/`](frontend/) |
| Dataset description and preprocessing | [docs/DATASET.md](docs/DATASET.md) |
| Model implementation and documented experiments | [docs/EXPERIMENTS.md](docs/EXPERIMENTS.md) |
| Evaluation results, visualisations, limitations | [docs/REPORT.md](docs/REPORT.md), [docs/figures/](docs/figures/), [docs/results.json](docs/results.json) |
| Final demonstration guide | [docs/DEMO.md](docs/DEMO.md) |
| API reference | [backend/API_CONTRACT.md](backend/API_CONTRACT.md) |

## How it works

```
CSV (48k hourly rows)
  -> preprocess.py   clean, 14 features, chronological split, scaler (train only), 24h -> 6h windows
  -> train.py        2-layer LSTM + multi-scale pooling -> PyTorch weights + ONNX model + metrics
  -> experiments.py  baselines, evaluation, figures, docs/results.json
  -> backend/        Express API runs the ONNX model with onnxruntime-node
  -> frontend/       React dashboard: 6-hour forecast, congestion level, weather what-ifs
```

## Repository structure

```
ml-pipeline/
  data/                  Metro_Interstate_Traffic_Volume.csv
  preprocess.py          Cleaning, feature engineering, scaling, windowing
  train.py               LSTM training, evaluation, ONNX export
  experiments.py         Baselines, evaluation and figures (no PyTorch needed)
  requirements.txt
backend/
  ml_artifacts/          traffic_model.onnx, traffic_model.pth, scaler_params.json, model_metrics.json
  controllers/ routes/ services/ models/ config/ scripts/ tests/
frontend/                React + Vite + TypeScript + Tailwind + Recharts
docs/                    Report, dataset, experiments, demo guide, figures, results.json
```

## Quick start

### 1. Machine learning pipeline

```bash
cd ml-pipeline
pip install -r requirements.txt
# Download the UCI CSV linked below and place it at data/Metro_Interstate_Traffic_Volume.csv
python preprocess.py     # writes processed arrays and ../backend/ml_artifacts/scaler_params.json
python train.py          # trains the LSTM, exports ONNX (requires PyTorch)
python experiments.py    # reproduces every table and figure in docs/
```

`experiments.py` evaluates the shipped ONNX model, so you can reproduce all reported results without retraining. Add `--skip-gbm` for a faster run.

### 2. Backend

```bash
cd backend
npm install
cp .env.example .env     # set MONGO_URI, or leave the placeholder to use an in-memory database
npm run seed
npm start                # http://localhost:5000
npm test
```

### 3. Frontend

```bash
cd frontend
npm install
npm run dev              # http://localhost:5173
```

## API

| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Server, database and model status |
| `GET` | `/api/roads` | Monitored road segments |
| `GET` | `/api/history/:roadId?hours=48` | Recent observations |
| `POST` | `/api/forecast` | 6-hour forecast with optional manual weather |
| `GET` | `/api/forecasts/recent` | Forecast request log |
| `GET` | `/api/analytics/metrics` | Stored model test metrics |

Full request and response schemas: [backend/API_CONTRACT.md](backend/API_CONTRACT.md).

## Limitations

- The model is trained on a single I-94 sensor. The other corridors in the demo are capacity-scaled copies of its forecast.
- Forecast error roughly doubles in snow (MAE 363 versus about 187 in clear weather).
- The dashboard's ±8% band is a heuristic that covers 66% of test cases; it is not a 95% interval.
- One training run and one chronological split, so small differences between models are not significant.
- The dataset ends in September 2018 and has a 10-month gap in 2014-2015.

See [docs/REPORT.md](docs/REPORT.md) for the full discussion and next steps.

## Tech stack

- **ML:** Python, PyTorch, scikit-learn, pandas, NumPy, matplotlib, ONNX / ONNX Runtime
- **Backend:** Node.js, Express, MongoDB (Mongoose), onnxruntime-node, Zod
- **Frontend:** React, TypeScript, Vite, Tailwind CSS, Recharts, TanStack Query and Router
- **Weather:** Open-Meteo API (no key required)
- **Hosting target:** Render free tier (512 MB RAM) for the API, Vercel for the frontend

## Data

The raw CSV is not committed to this repository. Download **Metro Interstate Traffic Volume** from the [UCI Machine Learning Repository](https://archive.ics.uci.edu/dataset/492/metro+interstate+traffic+volume) and place it at `ml-pipeline/data/Metro_Interstate_Traffic_Volume.csv` before running preprocessing. The dataset is Metro Interstate Traffic Volume, UCI Machine Learning Repository. Hourly westbound I-94 volume at MN DOT ATR station 301 with weather and holiday data, 2012-2018.
