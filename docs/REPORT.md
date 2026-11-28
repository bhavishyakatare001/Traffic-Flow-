# Project Report: Traffic Flow Forecasting

## 1. Summary

A 2-layer LSTM forecasts hourly traffic volume on Interstate 94 for the next 6 hours from the previous 24 hours of traffic, weather and calendar features. On a held-out test period (2017-12-29 to 2018-09-30) it reaches **MAE 200 vehicles/h, RMSE 321, MAPE 9.4%, R² 0.974**. The model is exported to ONNX and served by a Node.js/Express API with a React dashboard.

Two results shape how this should be read:

1. The LSTM beats naive and linear baselines by a wide margin (MAE 200 versus 567 for seasonal naive and 268 for Ridge).
2. **A gradient boosting baseline matches it** (MAE 199.6). The deep model is not demonstrably better than a cheaper one on this dataset.

## 2. Approach

| Stage | Choice | Detail |
|---|---|---|
| Data | UCI Metro Interstate Traffic Volume | 48,204 hourly rows, 2012-2018, one station ([DATASET.md](DATASET.md)) |
| Preprocessing | Clean, hourly regularisation, 14 features | Cyclical time encoding, chronological split, scaler fitted on train only |
| Input / output | 24 h in, 6 h out | Direct multi-horizon forecast in one pass |
| Model | LSTM with multi-scale pooling | About 132k parameters ([EXPERIMENTS.md](EXPERIMENTS.md)) |
| Deployment | ONNX Runtime in Node.js | Same scaler parameters as training |

## 3. Results

Test set, 6,583 windows, vehicles per hour:

| Model | MAE | RMSE | MAPE | R² |
|---|---|---|---|---|
| Persistence | 1585.9 | 2112.5 | 100.6% | -0.145 |
| Seasonal naive (24h) | 566.7 | 1031.1 | 25.4% | 0.727 |
| Ridge | 268.4 | 401.3 | 14.3% | 0.959 |
| Gradient boosting | 199.6 | 317.3 | 9.7% | 0.974 |
| **LSTM** | 200.0 | 321.4 | 9.4% | 0.974 |

![Model comparison](figures/04_model_comparison.png)

The LSTM's error grows gently with horizon, from 174 vehicles/h at t+1h to 225 at t+6h (see [EXPERIMENTS.md](EXPERIMENTS.md) for all models).

![One test week](figures/06_forecast_vs_actual.png)

![Predicted vs actual](figures/07_pred_vs_actual_scatter.png)

### Where the LSTM is wrong

| Slice (test, all horizons) | MAE | Note |
|---|---|---|
| Weekday / weekend | 192.4 / 218.7 | Weekends are harder in absolute terms |
| Rush hour / other hours | 271.1 / 176.3 | Errors concentrate where traffic changes fastest |
| Clear / Clouds | 187.4 / 186.2 | Baseline conditions |
| **Snow** | **363.1** | About twice the baseline error (410 windows) |
| Haze | 239.3 | Small sample (155 windows) |

![Error by hour](figures/08_lstm_error_by_hour.png)

The five largest one-hour-ahead errors are all abrupt, unexplained deviations: for example 2018-03-05 17:00 (actual 1,953, predicted 4,070) and 2018-05-21 13:00 (actual 2,040, predicted 4,724). The dataset contains nothing that would explain them (no incident or event data), so no model built on these inputs could be expected to anticipate them.

## 4. Issues found in the deployed pipeline

Reviewing the full pipeline for this report turned up two problems, both now corrected in the code:

| Issue | Evidence | Fix |
|---|---|---|
| **Training/serving mismatch.** The backend computed `is_rush_hour` for weekdays only; training defined it by hour only. | With the backend's definition, test MAE rises from 200.0 to **240.9** (weekend windows 219 to 335). | `inferenceService.js` now uses the training definition. |
| **Mislabelled confidence interval.** A code comment and the dashboard presented a fixed ±8% band as a "95% CI". | Measured coverage on the test set is **65.9%**. A 95% band would need roughly ±28%. | Labels corrected to describe the band honestly; comment in code fixed. |

The backend's `npm test` was not run after the first fix (backend dependencies could not be installed in the environment used); run `cd backend && npm install && npm test` to confirm.

## 5. Limitations

- **One sensor, one road.** The model has seen a single I-94 station. The other three corridors in the demo are produced by multiplying the I-94 forecast by a capacity factor; they are illustrative, not separately modelled.
- **No uncertainty model.** The ±8% band is a heuristic. A proper alternative is to train for quantiles or to calibrate empirical error bands (80% coverage needs about ±13%, 95% about ±28%).
- **Single split, single run.** One chronological split and one training run, with no confidence intervals or walk-forward validation. The LSTM versus gradient boosting difference is within what this setup can resolve.
- **Large data gap.** Roughly 10 months (2014-08 to 2015-06) are missing; 11% of training rows are forward-filled. Test rows are 99.7% real observations.
- **Weather mismatch at serving time.** Training used observed weather from the dataset; the backend pulls Open-Meteo forecast values. The model itself only sees the past 24 hours; forecast weather is used only for a hand-set damping rule (rain above 15 mm/h or snow above 5 mm/h) applied after inference. That rule is not learned or validated.
- **Snow performance.** Error roughly doubles in snow, exactly when accurate forecasts are most valuable.
- **No external events.** Incidents, construction, sports events and school calendars are absent.
- **Age of the data.** The most recent observation is September 2018; traffic patterns have changed since.

## 6. Conclusions and next steps

The pipeline is sound where it matters for evaluation: chronological split, scaler fitted on training data only, the ONNX model verified against PyTorch, and metrics that reproduce exactly. The main weakness is not the model but the evidence around it. In priority order:

1. Retrain with several seeds for both the LSTM and gradient boosting, and report confidence intervals (this decides whether the deep model earns its complexity).
2. Retrain the LSTM on the gap-cleaned windows now produced by `preprocess.py`.
3. Replace the ±8% band with a calibrated interval.
4. Add a second real sensor or dataset before claiming multi-road forecasting.

All results are reproducible with `python ml-pipeline/experiments.py`.
