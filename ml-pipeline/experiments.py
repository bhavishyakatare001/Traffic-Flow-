"""
experiments.py — EDA, baseline comparison and LSTM evaluation

Reproduces every number and figure used in docs/REPORT.md:

  1. EDA figures (hourly profile, long-run timeline, weather effect)
  2. Four baselines trained/evaluated on exactly the same chronological split and
     windows as the LSTM: persistence, seasonal-naive (same hour yesterday),
     Ridge regression and gradient boosting
  3. The trained LSTM, evaluated through the exported ONNX model (the same artifact
     the backend serves), so no PyTorch install is needed to reproduce results
  4. Error analysis of the LSTM (per forecast horizon, hour of day, weekday/weekend,
     weather) and forecast-vs-actual plots

Usage:
    python experiments.py              # full run (~1-2 min)
    python experiments.py --skip-gbm   # skip gradient boosting for a quick run

Outputs:
    docs/results.json
    docs/figures/*.png
"""

import os
import json
import time
import argparse

import numpy as np
import pandas as pd
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from sklearn.linear_model import Ridge
from sklearn.ensemble import HistGradientBoostingRegressor

import preprocess as P

ROOT = os.path.dirname(os.path.abspath(__file__))
DOCS_DIR = os.path.join(ROOT, "..", "docs")
FIG_DIR = os.path.join(DOCS_DIR, "figures")
ONNX_PATH = os.path.join(ROOT, "..", "backend", "ml_artifacts", "traffic_model.onnx")

SEED = 42
HORIZONS = [f"t+{h}h" for h in range(1, P.HORIZON + 1)]
COLORS = {
    "Persistence": "#9aa5b1",
    "Seasonal naive (24h)": "#c9a227",
    "Ridge": "#4c9f70",
    "Gradient boosting": "#d1703c",
    "LSTM": "#2f5fd0",
}

plt.rcParams.update({
    "figure.dpi": 130,
    "axes.spines.top": False,
    "axes.spines.right": False,
    "axes.grid": True,
    "grid.alpha": 0.25,
    "font.size": 10,
})


# ─── Data ─────────────────────────────────────────────────────────────────────
def prepare():
    """Run the same cleaning / split / scaling / windowing as preprocess.py."""
    df = P.engineer_features(P.load_and_clean(P.DATA_PATH))
    train_df, val_df, test_df = P.split_data(df)
    scaler, sp = P.fit_scaler(train_df)
    tidx = sp["target_index"]

    out = {}
    for name, part in [("train", train_df), ("val", val_df), ("test", test_df)]:
        scaled = scaler.transform(part[P.FEATURE_COLS].values)
        X, y, idx = P.create_windows(scaled, P.SEQ_LEN, P.HORIZON, tidx,
                                     part["date_time"].values, return_index=True)
        # forecast origin = last observed hour of each window
        origin = part["date_time"].reset_index(drop=True).iloc[idx + P.SEQ_LEN - 1].reset_index(drop=True)
        weather = part["weather_main"].reset_index(drop=True).iloc[idx + P.SEQ_LEN - 1].reset_index(drop=True)
        out[name] = {"X": X, "y": y, "origin": origin, "weather": weather}
    return df, sp, out


def inv(a, sp):
    return a * (sp["target_max"] - sp["target_min"]) + sp["target_min"]


def metrics(y_true, y_pred):
    err = y_pred - y_true
    mask = y_true > 0
    return {
        "mae": round(float(np.abs(err).mean()), 2),
        "rmse": round(float(np.sqrt((err ** 2).mean())), 2),
        "mape_percent": round(float((np.abs(err[mask]) / y_true[mask]).mean() * 100), 2),
        "r2": round(float(1 - (err ** 2).sum() / ((y_true - y_true.mean()) ** 2).sum()), 4),
    }


def per_horizon_mae(y_true, y_pred):
    return [round(float(v), 1) for v in np.abs(y_pred - y_true).mean(axis=0)]


# ─── Models ───────────────────────────────────────────────────────────────────
def predict_persistence(X, sp):
    last = X[:, -1, sp["target_index"]]
    return np.tile(last[:, None], (1, P.HORIZON))


def predict_seasonal_naive(X, sp):
    # Window rows 0..23 are hours t-23..t. Forecast hour t+h (h=1..6) happened
    # 24h earlier at t+h-24, which is window row h-1.
    return X[:, :P.HORIZON, sp["target_index"]].copy()


def fit_ridge(d):
    model = Ridge(alpha=1.0)
    model.fit(d["train"]["X"].reshape(len(d["train"]["X"]), -1), d["train"]["y"])
    return lambda X: model.predict(X.reshape(len(X), -1))


def fit_gbm(d):
    Xtr = d["train"]["X"].reshape(len(d["train"]["X"]), -1)
    models = []
    for h in range(P.HORIZON):
        m = HistGradientBoostingRegressor(
            max_iter=200, learning_rate=0.08, max_leaf_nodes=31,
            l2_regularization=1.0, random_state=SEED,
        )
        m.fit(Xtr, d["train"]["y"][:, h])
        models.append(m)
    return lambda X: np.column_stack([m.predict(X.reshape(len(X), -1)) for m in models])


def lstm_predict_fn():
    import onnxruntime as ort
    sess = ort.InferenceSession(ONNX_PATH)

    def predict(X):
        return np.concatenate([
            sess.run(None, {"input": X[i:i + 512].astype(np.float32)})[0]
            for i in range(0, len(X), 512)
        ])
    return predict


# ─── Figures ──────────────────────────────────────────────────────────────────
def save(fig, name):
    os.makedirs(FIG_DIR, exist_ok=True)
    fig.tight_layout()
    fig.savefig(os.path.join(FIG_DIR, name), bbox_inches="tight")
    plt.close(fig)
    print(f"  saved docs/figures/{name}")


def fig_hourly_profile(df):
    d = df.copy()
    d["hour"] = d["date_time"].dt.hour
    d["kind"] = np.where(d["date_time"].dt.dayofweek >= 5, "Weekend", "Weekday")
    prof = d.groupby(["kind", "hour"])["traffic_volume"].mean().unstack(0)
    fig, ax = plt.subplots(figsize=(7, 3.8))
    ax.plot(prof.index, prof["Weekday"], color="#2f5fd0", lw=2, label="Weekday")
    ax.plot(prof.index, prof["Weekend"], color="#d1703c", lw=2, label="Weekend")
    ax.set_xticks(range(0, 24, 3))
    ax.set_xlabel("Hour of day")
    ax.set_ylabel("Mean traffic volume (vehicles/h)")
    ax.set_title("Weekdays show twin rush-hour peaks; weekends do not")
    ax.legend(frameon=False)
    save(fig, "01_hourly_profile.png")


def fig_timeline(df, n_train, n_val):
    d = df.set_index("date_time")["traffic_volume"]
    daily = d.resample("D").mean()          # days with no data stay NaN -> visible gap
    fig, ax = plt.subplots(figsize=(9, 3.6))
    ax.plot(daily.index, daily.values, color="#2f5fd0", lw=0.7)
    t = df["date_time"]
    for x, lbl in [(t.iloc[n_train], "val starts"), (t.iloc[n_train + n_val], "test starts")]:
        ax.axvline(x, color="#444", ls="--", lw=1)
        ax.text(x, ax.get_ylim()[1] * 0.97, " " + lbl, fontsize=8, va="top")
    step = t.diff().dt.total_seconds() / 3600
    j = step.idxmax()
    ax.axvspan(t.iloc[j - 1], t.iloc[j], color="#d1703c", alpha=0.18)
    ax.text(t.iloc[j - 1], ax.get_ylim()[0] + 150, f" ~{int(step.max())}h of missing data", fontsize=8, color="#a04a1f")
    ax.set_ylabel("Daily mean volume (vehicles/h)")
    ax.set_title("I-94 traffic volume, 2012-2018, with chronological split and the largest data gap")
    save(fig, "02_timeline_and_gap.png")


def fig_weather(df):
    g = df.groupby("weather_main")["traffic_volume"].agg(["mean", "count"])
    g = g[g["count"] >= 100].sort_values("mean")
    fig, ax = plt.subplots(figsize=(7, 3.8))
    ax.barh(g.index, g["mean"], color="#2f5fd0")
    ax.set_xlabel("Mean traffic volume (vehicles/h)")
    ax.set_title("Mean traffic volume by weather category (categories with 100+ hours)")
    ax.grid(axis="y", alpha=0)
    save(fig, "03_weather_vs_traffic.png")


def fig_model_comparison(results):
    names = list(results)
    maes = [results[n]["test"]["mae"] for n in names]
    fig, ax = plt.subplots(figsize=(7.5, 3.8))
    bars = ax.bar(range(len(names)), maes, color=[COLORS[n] for n in names])
    ax.set_xticks(range(len(names)))
    ax.set_xticklabels([n.replace(" (", "\n(") for n in names], fontsize=9)
    ax.bar_label(bars, fmt="%.0f", padding=2)
    ax.set_ylim(0, max(maes) * 1.12)
    ax.set_ylabel("Test MAE (vehicles/h), lower is better")
    ax.set_title("Test-set error by model (6-hour forecast, averaged over horizons)")
    ax.grid(axis="x", alpha=0)
    save(fig, "04_model_comparison.png")


def fig_horizon(results):
    fig, ax = plt.subplots(figsize=(7, 3.8))
    for n, r in results.items():
        ax.plot(HORIZONS, r["test"]["per_horizon_mae"], marker="o", lw=2, color=COLORS[n], label=n)
    ax.set_ylabel("Test MAE (vehicles/h)")
    ax.set_xlabel("Forecast horizon")
    ax.set_title("Error grows with horizon; persistence degrades fastest")
    ax.legend(frameon=False, fontsize=8)
    save(fig, "05_error_by_horizon.png")


def fig_forecast(test, pred_inv, true_inv, start=1500, n=168):
    sl = slice(start, start + n)
    origin = test["origin"].iloc[sl].reset_index(drop=True)
    fig, ax = plt.subplots(figsize=(10, 3.8))
    ax.plot(origin + pd.Timedelta(hours=1), true_inv[sl, 0], color="#222", lw=1.8, label="Actual")
    ax.plot(origin + pd.Timedelta(hours=1), pred_inv[sl, 0], color="#2f5fd0", lw=1.5, label="LSTM, 1h ahead")
    ax.plot(origin + pd.Timedelta(hours=6), pred_inv[sl, 5], color="#d1703c", lw=1.5, ls="--", label="LSTM, 6h ahead")
    ax.set_ylabel("Vehicles/h")
    ax.set_title("One test week: the LSTM follows the daily cycle but misses the Mar 5 afternoon dip")
    ax.legend(frameon=False, ncol=3, fontsize=8)
    fig.autofmt_xdate()
    save(fig, "06_forecast_vs_actual.png")


def fig_scatter(pred_inv, true_inv):
    fig, ax = plt.subplots(figsize=(4.8, 4.6))
    hb = ax.hexbin(true_inv[:, 0], pred_inv[:, 0], gridsize=45, cmap="Blues", mincnt=1, bins="log")
    lim = [0, 7500]
    ax.plot(lim, lim, color="#d1703c", lw=1.2, ls="--")
    ax.set_xlim(lim); ax.set_ylim(lim)
    ax.set_xlabel("Actual (vehicles/h)")
    ax.set_ylabel("Predicted, 1h ahead")
    ax.set_title("LSTM predicted vs actual (test)")
    ax.grid(alpha=0.15)
    fig.colorbar(hb, ax=ax, label="windows (log)")
    save(fig, "07_pred_vs_actual_scatter.png")


def fig_error_by_hour(by_hour):
    fig, ax = plt.subplots(figsize=(7.5, 3.6))
    ax.bar(list(by_hour), list(by_hour.values()), color="#2f5fd0")
    ax.set_xticks(range(0, 24, 3))
    ax.set_xlabel("Hour of day being forecast")
    ax.set_ylabel("LSTM test MAE (vehicles/h)")
    ax.set_title("LSTM error is lowest overnight and highest around rush hours")
    ax.grid(axis="x", alpha=0)
    save(fig, "08_lstm_error_by_hour.png")


# ─── Main ─────────────────────────────────────────────────────────────────────
def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--skip-gbm", action="store_true", help="skip gradient boosting (slowest baseline)")
    args = ap.parse_args()
    np.random.seed(SEED)

    print("Preparing data (same pipeline as preprocess.py)...")
    df, sp, d = prepare()
    n_split = {k: len(v["X"]) for k, v in d.items()}
    print(f"Windows: {n_split}")

    print("\nEDA figures...")
    n = len(df)
    fig_hourly_profile(df)
    fig_timeline(df, int(n * P.TRAIN_RATIO), int(n * P.VAL_RATIO))
    fig_weather(df)

    true = {k: inv(d[k]["y"], sp) for k in ("val", "test")}

    print("\nFitting / running models...")
    predictors = {
        "Persistence": lambda X: predict_persistence(X, sp),
        "Seasonal naive (24h)": lambda X: predict_seasonal_naive(X, sp),
    }
    t0 = time.time(); predictors["Ridge"] = fit_ridge(d); print(f"  Ridge fitted in {time.time()-t0:.1f}s")
    if not args.skip_gbm:
        t0 = time.time(); predictors["Gradient boosting"] = fit_gbm(d); print(f"  Gradient boosting fitted in {time.time()-t0:.1f}s")
    predictors["LSTM"] = lstm_predict_fn()

    results, preds_test = {}, {}
    for name, fn in predictors.items():
        results[name] = {}
        for split in ("val", "test"):
            p = inv(fn(d[split]["X"]), sp)
            if name == "LSTM" and split == "test":
                preds_test[name] = p
            m = metrics(true[split].ravel(), p.ravel())
            m["per_horizon_mae"] = per_horizon_mae(true[split], p)
            results[name][split] = m
        t = results[name]["test"]
        print(f"  {name:22s} test MAE {t['mae']:7.2f}  RMSE {t['rmse']:7.2f}  MAPE {t['mape_percent']:5.2f}%  R2 {t['r2']:.4f}")

    # ── LSTM error analysis on test ──
    lp, lt = preds_test["LSTM"], true["test"]
    abs_err = np.abs(lp - lt)
    origin = d["test"]["origin"]
    tgt_time = pd.DataFrame(
        {h: origin + pd.Timedelta(hours=h + 1) for h in range(P.HORIZON)}
    )
    tgt_hour = tgt_time.apply(lambda c: c.dt.hour).values
    tgt_wkend = tgt_time.apply(lambda c: c.dt.dayofweek >= 5).values
    rush = ((tgt_hour >= 7) & (tgt_hour < 10)) | ((tgt_hour >= 16) & (tgt_hour < 19))

    by_hour = {int(h): round(float(abs_err[tgt_hour == h].mean()), 1) for h in range(24)}
    analysis = {
        "mae_by_target_hour": by_hour,
        "mae_weekday": round(float(abs_err[~tgt_wkend].mean()), 1),
        "mae_weekend": round(float(abs_err[tgt_wkend].mean()), 1),
        "mae_rush_hour": round(float(abs_err[rush].mean()), 1),
        "mae_non_rush": round(float(abs_err[~rush].mean()), 1),
    }
    w = d["test"]["weather"]
    by_weather = {}
    for cat in sorted(w.unique()):
        mask = (w == cat).values
        if mask.sum() >= 100:
            by_weather[cat] = {"windows": int(mask.sum()), "mae": round(float(abs_err[mask].mean()), 1)}
    analysis["mae_by_weather_at_forecast_origin"] = by_weather

    worst = np.argsort(-abs_err[:, 0])[:5]
    analysis["worst_1h_errors"] = [
        {"time": str((origin.iloc[i] + pd.Timedelta(hours=1))), "actual": int(lt[i, 0]), "predicted": int(lp[i, 0])}
        for i in worst
    ]
    results["_lstm_error_analysis"] = analysis

    print("\nLSTM error analysis (test):")
    print(f"  weekday MAE {analysis['mae_weekday']} | weekend MAE {analysis['mae_weekend']}")
    print(f"  rush-hour MAE {analysis['mae_rush_hour']} | non-rush MAE {analysis['mae_non_rush']}")
    print(f"  by weather: {by_weather}")
    print(f"  worst 1h errors: {analysis['worst_1h_errors']}")

    # ── Serving-side sanity checks (what the deployed API depends on) ──
    raw_ts = set(pd.to_datetime(pd.read_csv(P.DATA_PATH, usecols=["date_time"])["date_time"]))
    is_filled = ~df["date_time"].isin(raw_ts)          # rows created by forward-filling gaps
    cut_tr, cut_va = int(n * P.TRAIN_RATIO), int(n * (P.TRAIN_RATIO + P.VAL_RATIO))
    filled_share = {"train": is_filled.iloc[:cut_tr].mean() * 100, "test": is_filled.iloc[cut_va:].mean() * 100}
    X_test = d["test"]["X"]
    iw, ir = P.FEATURE_COLS.index("is_weekend"), P.FEATURE_COLS.index("is_rush_hour")
    X_old = X_test.copy()
    X_old[:, :, ir] = X_test[:, :, ir] * (1 - X_test[:, :, iw])  # old backend: weekday-only rush hour
    mae_old = float(np.abs(inv(predictors["LSTM"](X_old), sp) - lt).mean())
    pred0 = np.maximum(0, lp)
    rel_err = np.abs(lt - pred0) / np.maximum(pred0, 1)
    results["_serving_checks"] = {
        "mae_training_rush_hour_definition": round(float(abs_err.mean()), 2),
        "mae_old_weekday_only_rush_hour_definition": round(mae_old, 2),
        "band_pm8pct_coverage_percent": round(float((rel_err <= 0.08).mean() * 100), 1),
        "relative_half_width_for_80pct_coverage_percent": round(float(np.quantile(rel_err, 0.80) * 100), 1),
        "relative_half_width_for_95pct_coverage_percent": round(float(np.quantile(rel_err, 0.95) * 100), 1),
        "forward_filled_rows_in_test_split_percent": round(float(filled_share["test"]), 1),
        "forward_filled_rows_in_train_split_percent": round(float(filled_share["train"]), 1),
    }
    sc = results["_serving_checks"]
    print(f"\nServing checks: MAE {sc['mae_training_rush_hour_definition']} (training rush-hour def) vs "
          f"{sc['mae_old_weekday_only_rush_hour_definition']} (old weekday-only def); "
          f"+/-8% band coverage {sc['band_pm8pct_coverage_percent']}%; "
          f"95% coverage needs +/-{sc['relative_half_width_for_95pct_coverage_percent']}%")

    print("\nResult figures...")
    model_results = {k: v for k, v in results.items() if not k.startswith("_")}
    fig_model_comparison(model_results)
    fig_horizon(model_results)
    fig_forecast(d["test"], lp, lt)
    fig_scatter(lp, lt)
    fig_error_by_hour(by_hour)

    results["_dataset"] = {
        "raw_rows": int(len(pd.read_csv(P.DATA_PATH))),
        "cleaned_rows": int(n),
        "date_range": [str(df["date_time"].min()), str(df["date_time"].max())],
        "windows": n_split,
        "seq_len": P.SEQ_LEN,
        "horizon": P.HORIZON,
        "n_features": len(P.FEATURE_COLS),
    }
    os.makedirs(DOCS_DIR, exist_ok=True)
    with open(os.path.join(DOCS_DIR, "results.json"), "w") as f:
        json.dump(results, f, indent=2)
    print("\nSaved docs/results.json")


if __name__ == "__main__":
    main()
