# Dataset Description and Preprocessing

## 1. Dataset

**Metro Interstate Traffic Volume** (UCI Machine Learning Repository): hourly westbound traffic volume on Interstate 94 at Minnesota DOT automatic traffic recorder station 301, between Minneapolis and St. Paul, joined with hourly weather and holiday information.

| Property | Value |
|---|---|
| File | `ml-pipeline/data/Metro_Interstate_Traffic_Volume.csv` |
| Raw rows | 48,204 |
| Period | 2012-10-02 09:00 to 2018-09-30 23:00 |
| Target | `traffic_volume`: vehicles per hour (mean 3,291, max 7,280 after deduplication) |
| Task | Given the last 24 hours, forecast the next 6 hours of `traffic_volume` |

### Columns

| Column | Type | Description | Used by model |
|---|---|---|---|
| `date_time` | datetime | Hour of observation (local time) | Yes (time features) |
| `traffic_volume` | int | Hourly vehicle count (target) | Yes |
| `temp` | float | Temperature in Kelvin | Yes (converted to °C) |
| `rain_1h` | float | Rain in the last hour (mm) | Yes |
| `snow_1h` | float | Snow in the last hour (mm) | Yes |
| `clouds_all` | int | Cloud cover (%) | Yes |
| `holiday` | string | Holiday name, or `None` | Yes (binary flag) |
| `weather_main` | string | Weather category (Clouds, Clear, Rain, ...) | No (used for EDA and error analysis only) |
| `weather_description` | string | Finer weather description | No |

## 2. What the data looks like

![Hourly profile](figures/01_hourly_profile.png)

Weekdays have two clear peaks (around 07:00 and 16:00); weekends have one broad midday plateau. This daily and weekly cycle is the dominant signal in the data, which is why simple seasonal baselines already score well (see [REPORT.md](REPORT.md)).

![Timeline](figures/02_timeline_and_gap.png)

![Weather](figures/03_weather_vs_traffic.png)

## 3. Data quality findings

| Issue | Size | Handling |
|---|---|---|
| Duplicate timestamps (several weather rows per hour) | 7,629 extra rows over 5,445 timestamps; traffic volume is identical across duplicates in every case | Keep first row per timestamp |
| Missing hours | 2,588 gaps over 1 hour in the deduplicated series; 86 longer than 6 hours; one of about 7,380 hours (2014-08-08 to 2015-06-11, roughly 10 months) | Gaps of 6 hours or less forward-filled; longer gaps left as gaps |
| Zero-Kelvin temperature readings | 10 rows (temperature 0 K) | Set to missing, then forward/back-filled |
| Extreme rain spike | 1 row recorded as 9,831 mm in one hour | Clipped to 100 mm |
| Zero traffic volume | 2 rows | Kept (excluded from MAPE only) |

Forward-filling creates 3,504 rows that are not in the raw file (7.9% of the cleaned data). They are concentrated in the training period: 11.2% of train rows are filled versus 0.4% of validation and 0.3% of test, so the test metrics are almost entirely measured on real observations.

## 4. Preprocessing pipeline

Implemented in [`ml-pipeline/preprocess.py`](../ml-pipeline/preprocess.py). Run with `python preprocess.py`.

1. **Clean anomalies.** Fix zero-Kelvin temperatures and clip the rain spike (table above).
2. **Order and deduplicate.** Parse timestamps, sort chronologically, drop duplicate timestamps.
3. **Regularise to an hourly grid.** Reindex to a complete hourly range and forward-fill gaps of up to 6 hours. Rows still missing after that are dropped, leaving 44,079 hourly rows.
4. **Engineer features** (14 in total):

| Group | Features |
|---|---|
| Weather | `temp_c`, `rain_1h`, `snow_1h`, `clouds_all` |
| Cyclical time | `hour_sin/cos`, `dow_sin/cos`, `month_sin/cos` (sine/cosine encoding so 23:00 and 00:00 are neighbours) |
| Flags | `is_weekend`, `is_rush_hour` (07-10 and 16-19, by hour only), `is_holiday` |
| History | `traffic_volume` (past values are an input as well as the target) |

5. **Chronological split, no shuffling.** 70% / 15% / 15% by row order:

| Split | Rows | Period |
|---|---|---|
| Train | 30,855 | 2012-10-02 to 2017-03-28 |
| Validation | 6,612 | 2017-03-28 to 2017-12-29 |
| Test | 6,612 | 2017-12-29 to 2018-09-30 |

6. **Scale.** `MinMaxScaler` fitted on the training split only, then applied to validation and test, so no information leaks from the future. Parameters are exported to `backend/ml_artifacts/scaler_params.json` so the Node.js backend applies identical scaling.
7. **Window.** Sliding windows of 24 hourly steps (input, shape `24 x 14`) predicting the next 6 hourly volumes (output, shape `6`). Windows that span a gap in the timeline are discarded, because they would otherwise join hours that are not actually consecutive.

| Split | Windows kept | Windows dropped for spanning a gap |
|---|---|---|
| Train | 29,380 | 1,446 (4.7%) |
| Validation | 6,554 | 29 (0.4%) |
| Test | 6,583 | 0 |

Step 7's gap filter was added after the model in `backend/ml_artifacts/` was trained; see the note in [EXPERIMENTS.md](EXPERIMENTS.md). It does not change the test windows or the scaler file.
