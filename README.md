# Traffic Flow Forecasting Using Deep Learning

A complete deep learning pipeline + Node.js/Express/MongoDB backend for predicting traffic congestion.

## Project Structure

```
ml-pipeline/     # Python: data preprocessing + PyTorch LSTM training + ONNX export
backend/         # Node.js: Express REST API with ONNX Runtime inference
```

## Quick Start

### 1. Train the Model

```bash
cd ml-pipeline
pip install -r requirements.txt
python preprocess.py
python train.py
```

### 2. Start the Backend

```bash
cd backend
npm install
cp .env.example .env   # Edit MONGO_URI
node scripts/seed.js   # Seed database
npm start
```

### 3. API Documentation

See [backend/API_CONTRACT.md](backend/API_CONTRACT.md) for full endpoint docs.

## Tech Stack

- **ML:** Python 3, PyTorch, ONNX
- **Backend:** Node.js, Express, MongoDB (Mongoose), onnxruntime-node
- **Weather:** Open-Meteo API (free, no key)
- **Target:** Render Free Tier (512 MB RAM)
