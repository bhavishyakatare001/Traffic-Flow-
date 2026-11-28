# Model Implementation and Experiments

All numbers below come from `python ml-pipeline/experiments.py` and are stored in [`results.json`](results.json). Every model uses the same chronological split, the same windows and the same metrics, in vehicles per hour. MAPE ignores the (very few) zero-volume targets.

## 1. Model implementation

Code: [`ml-pipeline/train.py`](../ml-pipeline/train.py), class `EnhancedTrafficLSTM`.

```
input  [batch, 24 hours, 14 features]
  -> LSTM(14 -> 128) -> Dropout(0.2)
  -> LSTM(128 -> 64) -> Dropout(0.2)
  -> concat[ last time step (64) , mean over all 24 steps (64) ]   # 128
  -> Linear(128 -> 64) -> ReLU -> Dropout(0.1)
  -> Linear(64 -> 6)                                               # t+1h ... t+6h
```

About 132,000 trainable parameters. The design choice worth noting is the **multi-scale pooling**: the last hidden state captures recent momentum, while the mean over the sequence captures the day's overall shape.

| Setting | Value |
|---|---|
| Loss | Smooth L1 (Huber), `beta=0.01` on min-max scaled targets (behaves close to L1) |
| Optimiser | AdamW, learning rate 0.002, weight decay 1e-4 |
| Schedule | ReduceLROnPlateau (factor 0.5, patience 2) |
| Regularisation | Dropout, gradient clipping (max norm 1.0), early stopping (patience 6, up to 25 epochs) |
| Batch size | 128 |
| Export | ONNX (opset 17, dynamic batch); `train.py` asserts the ONNX output matches PyTorch within 1e-4 |

Reproduction check: running the shipped ONNX model on the test windows reproduces the stored metrics exactly (MAE 200.04, RMSE 321.36, R² 0.9735).

## 2. Experiments run

Purpose: find out how much of the LSTM's accuracy comes from the model itself, and how much any reasonable model would get from the daily cycle.

| # | Model | What it tests | Val MAE | Test MAE | Test RMSE | Test MAPE | Test R² |
|---|---|---|---|---|---|---|---|
| E1 | Persistence | Repeat the last observed hour for all 6 hours | 1608.6 | 1585.9 | 2112.5 | 100.6% | -0.145 |
| E2 | Seasonal naive | Same hour yesterday | 549.3 | 566.7 | 1031.1 | 25.4% | 0.727 |
| E3 | Ridge regression | Linear model on the flattened 24x14 window | 272.9 | 268.4 | 401.3 | 14.3% | 0.959 |
| E4 | Gradient boosting | `HistGradientBoostingRegressor`, 200 iterations, one model per horizon, same flattened window | 202.6 | **199.6** | **317.3** | 9.7% | **0.974** |
| E5 | LSTM (shipped) | Architecture above | 203.6 | 200.0 | 321.4 | **9.4%** | 0.974 |

Test MAE per forecast horizon (vehicles/h):

| Model | t+1h | t+2h | t+3h | t+4h | t+5h | t+6h |
|---|---|---|---|---|---|---|
| Persistence | 585.9 | 1063.1 | 1490.6 | 1846.1 | 2134.0 | 2395.9 |
| Seasonal naive | 566.6 | 566.6 | 566.7 | 566.7 | 566.7 | 567.1 |
| Ridge | 204.5 | 262.0 | 277.7 | 281.3 | 287.3 | 297.8 |
| Gradient boosting | **157.5** | 187.5 | 201.3 | 209.1 | 217.0 | 225.3 |
| LSTM | 174.1 | **185.9** | **200.1** | **204.6** | **210.9** | **224.6** |

![Model comparison](figures/04_model_comparison.png)
![Error by horizon](figures/05_error_by_horizon.png)

### What the experiments show

- **The LSTM is far better than naive forecasting.** It cuts MAE by 65% against seasonal naive and by 25% against Ridge.
- **It is not better than gradient boosting.** Test MAE is 200.0 versus 199.6, and gradient boosting is ahead on RMSE and R². The LSTM is slightly ahead from t+2h to t+6h, gradient boosting at t+1h. These differences are a single run on one split with no confidence intervals, so the honest reading is a tie.
- **R² of 0.97 is not by itself impressive.** Seasonal naive, which has no model at all, already reaches 0.73, and a linear model 0.96. The repeating daily cycle does most of the work; the models are separated by how well they handle the rush-hour ramps.
- **Validation and test errors agree** (203.6 versus 200.0 for the LSTM), so the model was not tuned to the validation set.
- **Persistence is useless beyond an hour** (R² below zero over 6 hours) because traffic changes sharply into and out of rush hour.

Why keep the LSTM then? It satisfies the project brief (a deep sequence model), it is already exported to ONNX and integrated into the backend, and it forecasts all six horizons in a single pass. If the only goal were accuracy per unit of compute, gradient boosting trains in about 30 seconds on CPU and is a serious alternative.

## 3. Not run (and why)

- **LSTM ablations and multiple seeds.** PyTorch is not available in the environment these experiments were generated in, so `train.py` was not re-run. The repository also does not record earlier LSTM iterations or training logs, so there is no learning curve to show.
- **Training-data note.** The shipped model was trained before gap-spanning windows were removed (4.7% of its training windows). The baselines in E3 and E4 were trained on the cleaned windows. The effect of retraining the LSTM on cleaned windows is untested.

Suggested next experiments, in priority order:

1. Retrain the LSTM and gradient boosting with 5 different seeds and report mean ± standard deviation. This settles whether the 0.4 MAE gap is noise.
2. Ablate the architecture: last-step-only versus multi-scale pooling; one LSTM layer versus two.
3. Ablate the inputs: drop the weather features to measure what they contribute.

Each is a change to the constants at the top of `train.py` followed by `python train.py && python experiments.py`.

## 4. Reproduce

```bash
cd ml-pipeline
pip install -r requirements.txt
python preprocess.py        # cleaning, features, split, scaling, windows
python train.py             # trains the LSTM, writes metrics and the ONNX model (needs PyTorch)
python experiments.py       # baselines, evaluation, figures, docs/results.json
python experiments.py --skip-gbm   # quicker run without gradient boosting
```

`experiments.py` evaluates the LSTM through the exported ONNX model, so it does not need PyTorch.
