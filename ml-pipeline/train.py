"""
train.py — Enhanced PyTorch LSTM Training, Evaluation & ONNX Export

Trains an Enhanced Multi-Scale Temporal Context LSTM model on the preprocessed traffic data,
uses Huber/Smooth L1 loss and LR scheduling for superior time-series generalization,
evaluates on test set, saves metrics, and exports to ONNX format.
"""

import os
import json
import numpy as np
import torch
import torch.nn as nn
from torch.utils.data import TensorDataset, DataLoader
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

# ─── Configuration ────────────────────────────────────────────────────────────
PROCESSED_DIR = os.path.join(os.path.dirname(__file__), "processed")
ARTIFACTS_DIR = os.path.join(os.path.dirname(__file__), "..", "backend", "ml_artifacts")
SCALER_PATH = os.path.join(ARTIFACTS_DIR, "scaler_params.json")

BATCH_SIZE = 128
EPOCHS = 25
LEARNING_RATE = 0.002
PATIENCE = 6

HIDDEN_SIZE_1 = 128
HIDDEN_SIZE_2 = 64
DROPOUT = 0.2
FC_HIDDEN = 64

DEVICE = torch.device("cuda" if torch.cuda.is_available() else "cpu")


# ─── Enhanced Model Definition ────────────────────────────────────────────────
class EnhancedTrafficLSTM(nn.Module):
    """
    2-Layer LSTM with Multi-Scale Temporal Context Pooling.
    Combines the final hidden state with global sequence pooling to capture
    both immediate momentum and overall 24-hour diurnal traffic flow.
    """

    def __init__(self, input_size: int, hidden1: int, hidden2: int,
                 fc_hidden: int, output_size: int, dropout: float):
        super().__init__()
        self.lstm1 = nn.LSTM(input_size, hidden1, batch_first=True, dropout=0)
        self.dropout1 = nn.Dropout(dropout)
        self.lstm2 = nn.LSTM(hidden1, hidden2, batch_first=True, dropout=0)
        self.dropout2 = nn.Dropout(dropout)
        # hidden2 * 2 because we concatenate last step + average temporal context
        self.fc1 = nn.Linear(hidden2 * 2, fc_hidden)
        self.relu = nn.ReLU()
        self.dropout3 = nn.Dropout(0.1)
        self.fc2 = nn.Linear(fc_hidden, output_size)

    def forward(self, x):
        # x: [batch, seq_len, features]
        out, _ = self.lstm1(x)
        out = self.dropout1(out)
        out, _ = self.lstm2(out)
        out = self.dropout2(out)
        # Multi-scale temporal context: last time step + mean sequence representation
        last_step = out[:, -1, :]
        mean_pool = out.mean(dim=1)
        context = torch.cat([last_step, mean_pool], dim=-1)
        h = self.dropout3(self.relu(self.fc1(context)))
        return self.fc2(h)


def load_data():
    """Load preprocessed numpy arrays."""
    print("Loading preprocessed data...", flush=True)
    X_train = np.load(os.path.join(PROCESSED_DIR, "X_train.npy"))
    y_train = np.load(os.path.join(PROCESSED_DIR, "y_train.npy"))
    X_val = np.load(os.path.join(PROCESSED_DIR, "X_val.npy"))
    y_val = np.load(os.path.join(PROCESSED_DIR, "y_val.npy"))
    X_test = np.load(os.path.join(PROCESSED_DIR, "X_test.npy"))
    y_test = np.load(os.path.join(PROCESSED_DIR, "y_test.npy"))

    print(f"  Train: {X_train.shape}, Val: {X_val.shape}, Test: {X_test.shape}", flush=True)
    return X_train, y_train, X_val, y_val, X_test, y_test


def create_loaders(X_train, y_train, X_val, y_val, X_test, y_test):
    """Create PyTorch DataLoaders."""
    train_ds = TensorDataset(torch.FloatTensor(X_train), torch.FloatTensor(y_train))
    val_ds = TensorDataset(torch.FloatTensor(X_val), torch.FloatTensor(y_val))
    test_ds = TensorDataset(torch.FloatTensor(X_test), torch.FloatTensor(y_test))

    train_loader = DataLoader(train_ds, batch_size=BATCH_SIZE, shuffle=True)
    val_loader = DataLoader(val_ds, batch_size=BATCH_SIZE, shuffle=False)
    test_loader = DataLoader(test_ds, batch_size=BATCH_SIZE, shuffle=False)

    return train_loader, val_loader, test_loader


def train_model(model, train_loader, val_loader, criterion, optimizer, scheduler):
    """Train with early stopping on validation loss."""
    best_val_loss = float("inf")
    patience_counter = 0
    best_state = None

    for epoch in range(1, EPOCHS + 1):
        # Training
        model.train()
        train_loss = 0.0
        for X_batch, y_batch in train_loader:
            X_batch, y_batch = X_batch.to(DEVICE), y_batch.to(DEVICE)
            optimizer.zero_grad()
            pred = model(X_batch)
            loss = criterion(pred, y_batch)
            loss.backward()
            torch.nn.utils.clip_grad_norm_(model.parameters(), max_norm=1.0)
            optimizer.step()
            train_loss += loss.item() * X_batch.size(0)
        train_loss /= len(train_loader.dataset)

        # Validation
        model.eval()
        val_loss = 0.0
        with torch.no_grad():
            for X_batch, y_batch in val_loader:
                X_batch, y_batch = X_batch.to(DEVICE), y_batch.to(DEVICE)
                pred = model(X_batch)
                loss = criterion(pred, y_batch)
                val_loss += loss.item() * X_batch.size(0)
        val_loss /= len(val_loader.dataset)

        scheduler.step(val_loss)
        current_lr = optimizer.param_groups[0]["lr"]

        print(f"  Epoch {epoch:2d}/{EPOCHS}: train_loss={train_loss:.6f}, val_loss={val_loss:.6f}, lr={current_lr:.6f}", flush=True)

        # Early stopping check
        if val_loss < best_val_loss:
            best_val_loss = val_loss
            patience_counter = 0
            best_state = {k: v.cpu().clone() for k, v in model.state_dict().items()}
        else:
            patience_counter += 1
            if patience_counter >= PATIENCE:
                print(f"  ⏹ Early stopping at epoch {epoch} (patience={PATIENCE})", flush=True)
                break

    # Restore best model
    model.load_state_dict(best_state)
    model.to(DEVICE)
    return model, best_val_loss


def evaluate_model(model, test_loader, scaler_params):
    """Evaluate on test set, returning inverse-scaled metrics."""
    model.eval()
    all_preds = []
    all_targets = []

    with torch.no_grad():
        for X_batch, y_batch in test_loader:
            X_batch = X_batch.to(DEVICE)
            pred = model(X_batch)
            all_preds.append(pred.cpu().numpy())
            all_targets.append(y_batch.numpy())

    preds = np.concatenate(all_preds)
    targets = np.concatenate(all_targets)

    # Inverse scale the target (traffic_volume)
    t_min = scaler_params["target_min"]
    t_max = scaler_params["target_max"]
    preds_inv = preds * (t_max - t_min) + t_min
    targets_inv = targets * (t_max - t_min) + t_min

    # Compute metrics
    mae = mean_absolute_error(targets_inv.flatten(), preds_inv.flatten())
    rmse = np.sqrt(mean_squared_error(targets_inv.flatten(), preds_inv.flatten()))
    r2 = r2_score(targets_inv.flatten(), preds_inv.flatten())

    # MAPE (avoid division by zero)
    mask = targets_inv.flatten() > 0
    mape = np.mean(np.abs((targets_inv.flatten()[mask] - preds_inv.flatten()[mask]) / targets_inv.flatten()[mask])) * 100

    metrics = {
        "mae": round(float(mae), 2),
        "rmse": round(float(rmse), 2),
        "mape_percent": round(float(mape), 2),
        "r2": round(float(r2), 4),
        "test_samples": int(targets.shape[0]),
        "architecture": {
            "type": "Enhanced Multi-Scale LSTM",
            "input_features": len(scaler_params["feature_order"]),
            "seq_len": scaler_params["seq_len"],
            "horizon": scaler_params["horizon"],
            "hidden_sizes": [HIDDEN_SIZE_1, HIDDEN_SIZE_2],
            "dropout": DROPOUT,
            "fc_hidden": FC_HIDDEN
        }
    }

    print(f"\n📊 Test Metrics:", flush=True)
    print(f"  MAE:  {mae:.2f} vehicles/hour", flush=True)
    print(f"  RMSE: {rmse:.2f} vehicles/hour", flush=True)
    print(f"  MAPE: {mape:.2f}%", flush=True)
    print(f"  R²:   {r2:.4f}", flush=True)

    return metrics


def export_onnx(model, input_size, seq_len):
    """Export to ONNX with dynamic batch size and verify output."""
    model.eval()
    model.cpu()

    onnx_path = os.path.join(ARTIFACTS_DIR, "traffic_model.onnx")
    dummy_input = torch.randn(1, seq_len, input_size)

    # PyTorch inference
    with torch.no_grad():
        pytorch_output = model(dummy_input).numpy()

    # Export
    try:
        torch.onnx.export(
            model,
            dummy_input,
            onnx_path,
            opset_version=17,
            input_names=["input"],
            output_names=["output"],
            dynamic_axes={
                "input": {0: "batch_size"},
                "output": {0: "batch_size"}
            },
            dynamo=False
        )
    except (TypeError, Exception) as e:
        print(f"  Note on dynamo=False: {e}, attempting standard export...", flush=True)
        torch.onnx.export(
            model,
            dummy_input,
            onnx_path,
            opset_version=17,
            input_names=["input"],
            output_names=["output"],
            dynamic_axes={
                "input": {0: "batch_size"},
                "output": {0: "batch_size"}
            }
        )
    print(f"\n💾 ONNX model saved to {onnx_path}", flush=True)

    # Verify with onnxruntime
    import onnxruntime as ort
    session = ort.InferenceSession(onnx_path)
    onnx_output = session.run(None, {"input": dummy_input.numpy()})[0]

    max_diff = np.max(np.abs(pytorch_output - onnx_output))
    print(f"  ONNX verification: max diff = {max_diff:.8f} (threshold: 1e-4)", flush=True)
    assert max_diff < 1e-4, f"ONNX output mismatch! Max diff: {max_diff}"
    print("  ✅ ONNX output matches PyTorch output", flush=True)

    return onnx_path


def main():
    print(f"Device: {DEVICE}", flush=True)

    # Load scaler params
    with open(SCALER_PATH) as f:
        scaler_params = json.load(f)

    input_size = len(scaler_params["feature_order"])
    seq_len = scaler_params["seq_len"]
    horizon = scaler_params["horizon"]

    # Load data
    X_train, y_train, X_val, y_val, X_test, y_test = load_data()

    # Create loaders
    train_loader, val_loader, test_loader = create_loaders(
        X_train, y_train, X_val, y_val, X_test, y_test
    )

    # Build enhanced model
    model = EnhancedTrafficLSTM(
        input_size=input_size,
        hidden1=HIDDEN_SIZE_1,
        hidden2=HIDDEN_SIZE_2,
        fc_hidden=FC_HIDDEN,
        output_size=horizon,
        dropout=DROPOUT
    ).to(DEVICE)
    print(f"\nModel: {model}", flush=True)
    total_params = sum(p.numel() for p in model.parameters())
    print(f"Total parameters: {total_params:,}", flush=True)

    # Train with Huber / SmoothL1Loss and ReduceLROnPlateau
    criterion = nn.SmoothL1Loss(beta=0.01)
    optimizer = torch.optim.AdamW(model.parameters(), lr=LEARNING_RATE, weight_decay=1e-4)
    scheduler = torch.optim.lr_scheduler.ReduceLROnPlateau(optimizer, mode="min", factor=0.5, patience=2)

    print("\nTraining enhanced model...", flush=True)
    model, best_val_loss = train_model(model, train_loader, val_loader, criterion, optimizer, scheduler)
    print(f"  Best validation loss: {best_val_loss:.6f}", flush=True)

    # Evaluate
    metrics = evaluate_model(model, test_loader, scaler_params)

    # Save metrics
    os.makedirs(ARTIFACTS_DIR, exist_ok=True)
    metrics_path = os.path.join(ARTIFACTS_DIR, "model_metrics.json")
    with open(metrics_path, "w") as f:
        json.dump(metrics, f, indent=2)
    print(f"  Metrics saved to {metrics_path}", flush=True)

    # Save PyTorch model checkpoint
    pth_path = os.path.join(ARTIFACTS_DIR, "traffic_model.pth")
    torch.save(model.state_dict(), pth_path)
    print(f"  PyTorch model weights saved to {pth_path}", flush=True)

    # Export ONNX
    export_onnx(model, input_size, seq_len)

    print("\n🎉 Enhanced model training and export complete!", flush=True)


if __name__ == "__main__":
    main()
