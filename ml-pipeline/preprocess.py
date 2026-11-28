"""
preprocess.py — Traffic Volume Data Preprocessing & Feature Engineering

Loads the UCI Metro Interstate Traffic Volume dataset, fixes data anomalies & outliers,
engineers cyclical and temporal features, creates sliding windows (24h -> 6h forecast),
fits MinMaxScaler strictly on the train split, and exports scaler parameters for the Node.js backend.
"""

import os
import json
import numpy as np
import pandas as pd
from sklearn.preprocessing import MinMaxScaler

# ─── Configuration ────────────────────────────────────────────────────────────
DATA_PATH = os.path.join(os.path.dirname(__file__), "data", "Metro_Interstate_Traffic_Volume.csv")
OUTPUT_DIR = os.path.join(os.path.dirname(__file__), "processed")
ARTIFACTS_DIR = os.path.join(os.path.dirname(__file__), "..", "backend", "ml_artifacts")
SEQ_LEN = 24       # Past 24 hours as input
HORIZON = 6        # Predict next 6 hours
TRAIN_RATIO = 0.70
VAL_RATIO = 0.15
# TEST_RATIO = 0.15 (remainder)

# Features used by the model (order matters for scaler)
FEATURE_COLS = [
    "temp_c", "rain_1h", "snow_1h", "clouds_all",
    "hour_sin", "hour_cos", "dow_sin", "dow_cos",
    "month_sin", "month_cos",
    "is_weekend", "is_rush_hour", "is_holiday",
    "traffic_volume"
]

TARGET_COL = "traffic_volume"


def load_and_clean(path: str) -> pd.DataFrame:
    """Load CSV, handle outliers, parse dates, sort, deduplicate, and fill small gaps."""
    print(f"Loading data from {path}...")
    # keep_default_na=False ensures "None" in holiday is read as literal string "None", not NaN
    df = pd.read_csv(path, keep_default_na=False)

    # Clean extreme sensor anomalies before processing
    # 1. Temperature: 0 Kelvin (-273.15 C) is an erroneous sensor reading (normal min in MN is ~ -30 C / 243 K)
    temp_anomalies = df["temp"] < 200.0  # < -73.15 C
    if temp_anomalies.any():
        print(f"  Fixed {temp_anomalies.sum()} zero/erroneous temperature sensor readings via forward fill.")
        df.loc[temp_anomalies, "temp"] = np.nan
        df["temp"] = df["temp"].ffill().bfill()

    # 2. Rain: 9831.3 mm in 1 hour is a recorded UCI sensor glitch. Clip to 100 mm (extreme cloudburst limit)
    rain_spikes = df["rain_1h"] > 100.0
    if rain_spikes.any():
        print(f"  Clipped {rain_spikes.sum()} extreme rain sensor spike(s) (>100mm) to realistic torrential limit.")
        df.loc[rain_spikes, "rain_1h"] = 100.0

    # Parse datetime
    df["date_time"] = pd.to_datetime(df["date_time"])

    # Sort chronologically
    df = df.sort_values("date_time").reset_index(drop=True)

    # Drop duplicate timestamps (keep first occurrence)
    df = df.drop_duplicates(subset="date_time", keep="first").reset_index(drop=True)
    print(f"  After dedup: {len(df)} rows")

    # Set datetime as index to fill small hourly gaps via forward-fill
    df = df.set_index("date_time")

    # Reindex to hourly frequency spanning the data
    full_range = pd.date_range(start=df.index.min(), end=df.index.max(), freq="h")
    df = df.reindex(full_range)
    df.index.name = "date_time"

    # Forward-fill gaps up to 6 hours (beyond that, data is too sparse)
    df = df.ffill(limit=6)

    # Drop rows still containing NaN (large gaps)
    df = df.dropna(subset=["traffic_volume"])

    df = df.reset_index()
    print(f"  Cleaned dataset: {len(df)} rows, {df['date_time'].min()} to {df['date_time'].max()}")
    return df


def engineer_features(df: pd.DataFrame) -> pd.DataFrame:
    """Create all engineered features from cleaned data."""
    print("Engineering features...")
    dt = df["date_time"]

    # Temperature: Kelvin to Celsius
    df["temp_c"] = df["temp"] - 273.15

    # Cyclical time encodings
    hour = dt.dt.hour
    dow = dt.dt.day_of_week
    month = dt.dt.month

    df["hour_sin"] = np.sin(2 * np.pi * hour / 24)
    df["hour_cos"] = np.cos(2 * np.pi * hour / 24)
    df["dow_sin"] = np.sin(2 * np.pi * dow / 7)
    df["dow_cos"] = np.cos(2 * np.pi * dow / 7)
    df["month_sin"] = np.sin(2 * np.pi * month / 12)
    df["month_cos"] = np.cos(2 * np.pi * month / 12)

    # Binary flags
    df["is_weekend"] = (dow >= 5).astype(float)
    df["is_rush_hour"] = (
        ((hour >= 7) & (hour < 10)) | ((hour >= 16) & (hour < 19))
    ).astype(float)

    # Holiday: robust string check
    holiday_str = df["holiday"].astype(str).str.strip()
    df["is_holiday"] = ((holiday_str != "None") & (holiday_str != "") & (holiday_str != "nan")).astype(float)
    print(f"  Holidays identified: {int(df['is_holiday'].sum())} hours")

    # Ensure rain/snow/clouds/traffic are float
    df["rain_1h"] = df["rain_1h"].astype(float)
    df["snow_1h"] = df["snow_1h"].astype(float)
    df["clouds_all"] = df["clouds_all"].astype(float)
    df["traffic_volume"] = df["traffic_volume"].astype(float)

    print(f"  Feature columns: {FEATURE_COLS}")
    return df


def split_data(df: pd.DataFrame):
    """Strict chronological split (no shuffling)."""
    n = len(df)
    train_end = int(n * TRAIN_RATIO)
    val_end = int(n * (TRAIN_RATIO + VAL_RATIO))

    train_df = df.iloc[:train_end].copy()
    val_df = df.iloc[train_end:val_end].copy()
    test_df = df.iloc[val_end:].copy()

    print(f"  Split: train={len(train_df)}, val={len(val_df)}, test={len(test_df)}")
    return train_df, val_df, test_df


def fit_scaler(train_df: pd.DataFrame):
    """Fit MinMaxScaler on training data only, return scaler and params dict."""
    scaler = MinMaxScaler()
    scaler.fit(train_df[FEATURE_COLS].values)

    params = {
        "feature_order": FEATURE_COLS,
        "seq_len": SEQ_LEN,
        "horizon": HORIZON,
        "data_min": [float(x) for x in scaler.data_min_],
        "data_max": [float(x) for x in scaler.data_max_],
        "target_index": FEATURE_COLS.index(TARGET_COL),
        "target_min": float(scaler.data_min_[FEATURE_COLS.index(TARGET_COL)]),
        "target_max": float(scaler.data_max_[FEATURE_COLS.index(TARGET_COL)])
    }
    return scaler, params


def create_windows(data: np.ndarray, seq_len: int, horizon: int, target_idx: int,
                   timestamps=None, return_index: bool = False):
    """Create sliding windows: X=[seq_len, features], y=[horizon] target values.

    If `timestamps` (datetime64 array aligned with `data`) is given, any window that
    spans a gap in the hourly series is discarded. Without this, windows built across
    the dataset's missing stretches (one is ~10 months long) would stitch together
    hours that are not actually consecutive.

    With `return_index=True`, also returns the start row of every kept window.
    """
    span = seq_len + horizon - 1
    X, y, idx = [], [], []
    dropped = 0
    for i in range(len(data) - seq_len - horizon + 1):
        if timestamps is not None:
            elapsed_h = (timestamps[i + span] - timestamps[i]) / np.timedelta64(1, "h")
            if elapsed_h != span:
                dropped += 1
                continue
        X.append(data[i:i + seq_len])
        y.append(data[i + seq_len:i + seq_len + horizon, target_idx])
        idx.append(i)
    if timestamps is not None:
        print(f"    dropped {dropped} window(s) that span a time gap")
    X = np.array(X, dtype=np.float32)
    y = np.array(y, dtype=np.float32)
    if return_index:
        return X, y, np.array(idx)
    return X, y


def main():
    # Load and clean
    df = load_and_clean(DATA_PATH)

    # Engineer features
    df = engineer_features(df)

    # Split
    train_df, val_df, test_df = split_data(df)

    # Fit scaler on training data
    scaler, scaler_params = fit_scaler(train_df)

    # Scale all splits
    train_scaled = scaler.transform(train_df[FEATURE_COLS].values)
    val_scaled = scaler.transform(val_df[FEATURE_COLS].values)
    test_scaled = scaler.transform(test_df[FEATURE_COLS].values)

    # Create sliding windows
    print("Creating sliding windows...")
    tidx = scaler_params["target_index"]
    X_train, y_train = create_windows(train_scaled, SEQ_LEN, HORIZON, tidx, train_df["date_time"].values)
    X_val, y_val = create_windows(val_scaled, SEQ_LEN, HORIZON, tidx, val_df["date_time"].values)
    X_test, y_test = create_windows(test_scaled, SEQ_LEN, HORIZON, tidx, test_df["date_time"].values)
    print(f"  Windows: train={X_train.shape}, val={X_val.shape}, test={X_test.shape}")

    # Save processed data
    os.makedirs(OUTPUT_DIR, exist_ok=True)
    np.save(os.path.join(OUTPUT_DIR, "X_train.npy"), X_train)
    np.save(os.path.join(OUTPUT_DIR, "y_train.npy"), y_train)
    np.save(os.path.join(OUTPUT_DIR, "X_val.npy"), X_val)
    np.save(os.path.join(OUTPUT_DIR, "y_val.npy"), y_val)
    np.save(os.path.join(OUTPUT_DIR, "X_test.npy"), X_test)
    np.save(os.path.join(OUTPUT_DIR, "y_test.npy"), y_test)
    print(f"  Saved to {OUTPUT_DIR}/")

    # Save scaler params for Node.js backend
    os.makedirs(ARTIFACTS_DIR, exist_ok=True)
    scaler_path = os.path.join(ARTIFACTS_DIR, "scaler_params.json")
    with open(scaler_path, "w") as f:
        json.dump(scaler_params, f, indent=2)
    print(f"  Scaler params saved to {scaler_path}")

    print("\n✅ Preprocessing complete!")
    print(f"   Features: {len(FEATURE_COLS)} | Seq length: {SEQ_LEN} | Horizon: {HORIZON}")
    print(f"   Train windows: {X_train.shape[0]} | Val windows: {X_val.shape[0]} | Test windows: {X_test.shape[0]}")


if __name__ == "__main__":
    main()
