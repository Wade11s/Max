#!/usr/bin/env python3
"""Measure reduced-motion Button and Dialog behavior on real macOS.

Two checks run per variant (normal motion vs reduced motion):
1. Native NSH mount-batch trace (--trace --target macos) verifies Button
   transition declarations (100ms in normal mode, None in reduced motion) and
   Dialog ModalConfig animation (Fade in normal mode, None in reduced motion).
2. Process-isolated ScreenCaptureKit capture (tools/verify/window_frames.swift)
   records 60fps frames strictly from the launched nsh-macos-host PID, cropped
   to the Max Reader Dialog rect before writing to disk. No other application
   window or desktop wallpaper can enter the capture.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
import subprocess
import time
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
SWIFT_SRC = ROOT / "tools" / "verify" / "window_frames.swift"
HELPER_BIN = ROOT / ".scratch" / "nsh-migration" / "bin" / "window_frames"
VARIANTS = (("normal", "normal-motion", False), ("reduced", "reduced-motion", True))


def ensure_helper() -> Path:
    HELPER_BIN.parent.mkdir(parents=True, exist_ok=True)
    if not HELPER_BIN.exists() or SWIFT_SRC.stat().st_mtime > HELPER_BIN.stat().st_mtime:
        subprocess.run(
            [
                "swiftc", "-O",
                "-framework", "ScreenCaptureKit",
                "-framework", "AppKit",
                "-framework", "CoreMedia",
                "-framework", "CoreImage",
                "-framework", "ImageIO",
                str(SWIFT_SRC), "-o", str(HELPER_BIN),
            ],
            check=True,
        )
    return HELPER_BIN


def run_trace_variant(name: str, label: str, reduced: bool, out: Path) -> dict:
    run = out / f"{name}-trace"
    home = run / "home"
    data = home / "Library" / "Application Support" / "Max Reader"
    data.mkdir(parents=True, exist_ok=True)
    env = {
        **os.environ,
        "HOME": str(home),
        "MAX_READER_DATA_DIR": str(data),
    }
    command = [
        "nsh", "test", ".macos/App.motion.macos.test.tsx",
        "--filter", f"dialog and buttons work under {label}",
        "--target", "macos", "--trace",
    ]
    proc = subprocess.run(
        command,
        cwd=ROOT / "nsh",
        env=env,
        capture_output=True,
        text=True,
        timeout=60,
    )
    combined = proc.stdout + "\n" + proc.stderr
    log_path = run / "trace.log"
    log_path.write_text(combined)
    if proc.returncode != 0:
        raise RuntimeError(f"trace test exited {proc.returncode}: {combined[-1200:]}")
    button_transitions = len(re.findall(r"transition: Some\(Transition \{[^}]*duration: 100\.0", combined))
    any_transitions = len(re.findall(r"transition: Some\(", combined))
    modal_animations = [
        {"id": int(m.group(1)), "animation": m.group(2)}
        for m in re.finditer(r"ModalConfig \{ id: (\d+), config: ModalConfig \{ animation: ([A-Za-z]+)", combined)
    ]
    dialog_modals = [entry for entry in modal_animations if entry["animation"] != "Slide"]
    return {
        "reducedMotion": reduced,
        "buttonTransitions100ms": button_transitions,
        "anyTransitions": any_transitions,
        "dialogModals": dialog_modals,
        "log": str(log_path),
    }


def wait_for_marker(log: Path, process: subprocess.Popen, timeout_s: float = 40) -> str:
    deadline = time.time() + timeout_s
    while time.time() < deadline:
        text = log.read_text(errors="replace") if log.exists() else ""
        match = re.search(r"VIDEO_ARM (?:normal|reduced)-motion (\d+)", text)
        if match:
            return match.group(1)
        if process.poll() is not None:
            raise RuntimeError(f"test exited before VIDEO_ARM: {text[-1200:]}")
        time.sleep(0.1)
    raise TimeoutError(f"VIDEO_ARM did not appear in {log}")


def marker_ms(log: Path, marker: str) -> int:
    text = log.read_text(errors="replace")
    match = re.search(rf"{marker} (?:normal|reduced)-motion (\d+)", text)
    if not match:
        raise RuntimeError(f"missing {marker} in {log}: {text[-1200:]}")
    return int(match.group(1))


def mae(left: np.ndarray, right: np.ndarray) -> float:
    return float(np.abs(left - right).mean())


def contact_sheet(frames: list[np.ndarray], indices: list[int], out: Path, label: str) -> None:
    chosen = sorted(set(indices))[:14]
    if not chosen:
        return
    tile_w, tile_h = 500, 262
    sheet = Image.new("RGB", (tile_w * 2, ((len(chosen) + 1) // 2) * (tile_h + 28)), "white")
    draw = ImageDraw.Draw(sheet)
    for position, index in enumerate(chosen):
        image = Image.fromarray(frames[index].astype("uint8"), mode="L").resize((tile_w, tile_h)).convert("RGB")
        x = (position % 2) * tile_w
        y = (position // 2) * (tile_h + 28)
        sheet.paste(image, (x, y + 24))
        draw.text((x + 8, y + 4), f"{label} frame {index + 1}", fill="black")
    sheet.save(out, quality=90)


def analyze(frames_dir: Path, out: Path, label: str) -> dict:
    files = sorted(frames_dir.glob("*.png"))
    if len(files) < 15:
        raise RuntimeError(f"only {len(files)} frames captured in {frames_dir}")
    frames = [np.asarray(Image.open(path).convert("L"), dtype=np.int16) for path in files]
    baseline_end = min(10, max(3, len(frames) // 8))
    baseline = np.mean(np.stack(frames[1:baseline_end]), axis=0, dtype=np.float64)
    baseline_std = float(np.std(baseline))
    if baseline_std < 3.0:
        raise RuntimeError(f"baseline crop had std {baseline_std:.3f}; the Max Reader window was not visible")
    stable_start = max(len(frames) - 10, (len(frames) * 3) // 4)
    stable = np.mean(np.stack(frames[stable_start:]), axis=0, dtype=np.float64)
    contrast = mae(stable, baseline)
    if contrast < 6:
        raise RuntimeError(f"dialog contrast was only {contrast:.3f}; the crop missed the dialog")

    all_progress = [
        {
            "frame": idx + 1,
            "progress": round(mae(frame, baseline) / contrast, 4),
            "stableMae": round(mae(frame, stable), 4),
        }
        for idx, frame in enumerate(frames)
    ]
    first_change = next((i for i, r in enumerate(all_progress) if r["progress"] > 0.05), None)
    if first_change is None:
        raise RuntimeError("dialog transition never appeared in captured frames")
    window_start = max(0, first_change - 2)
    window_end = min(len(frames), first_change + 24)
    window_rows = all_progress[window_start:window_end]
    max_progress = max(row["progress"] for row in window_rows)
    if max_progress > 1.15:
        raise RuntimeError(f"progress overshot to {max_progress:.4f}; window motion or space switch contaminated the capture")

    intermediate = [
        row["frame"] for row in window_rows
        if 0.05 < row["progress"] < 0.95 and row["stableMae"] > 0.05 * contrast
    ]
    distinct_intermediate = []
    last_prog = None
    for fnum in intermediate:
        row = all_progress[fnum - 1]
        if last_prog is None or abs(row["progress"] - last_prog) > 0.01:
            distinct_intermediate.append(fnum)
            last_prog = row["progress"]

    sheet_indices = [
        max(0, first_change - 1),
        *[min(len(frames) - 1, first_change + offset) for offset in range(10)],
        min(len(frames) - 1, stable_start),
    ]
    contact_sheet(frames, sheet_indices, out / f"{label}-contact.jpg", label)
    return {
        "frameCount": len(frames),
        "firstChangeFrame": first_change + 1,
        "dialogContrast": round(contrast, 3),
        "intermediateFrames": intermediate,
        "distinctIntermediateFrames": distinct_intermediate,
        "distinctIntermediateCount": len(distinct_intermediate),
        "progress": window_rows,
    }


def run_video_variant(name: str, label: str, reduced: bool, out: Path, helper: Path) -> dict:
    run = out / name
    home = run / "home"
    data = home / "Library" / "Application Support" / "Max Reader"
    data.mkdir(parents=True, exist_ok=True)
    log = run / "test.log"
    run.mkdir(parents=True, exist_ok=True)
    env = {
        **os.environ,
        "HOME": str(home),
        "MAX_READER_DATA_DIR": str(data),
    }
    command = [
        "nsh", "test", "test-fixtures/App.motion-video.macos.test.tsx",
        "--filter", f"dialog video {label}", "--target", "macos",
        "--foreground", "--display", "1",
    ]
    with log.open("wb") as handle:
        test_process = subprocess.Popen(command, cwd=ROOT / "nsh", env=env, stdout=handle, stderr=handle)
    capture_process = None
    frames_dir = run / "frames"
    frames_dir.mkdir(exist_ok=True)
    try:
        wait_for_marker(log, test_process)
        pid = 0
        deadline = time.time() + 10
        while True:
            pg = subprocess.run(
                ["pgrep", "-P", str(test_process.pid), "-f", "nsh-macos-host"],
                capture_output=True,
                text=True,
            )
            pids = [int(line) for line in pg.stdout.split() if line.strip().isdigit()]
            if pids:
                pid = pids[-1]
                break
            if test_process.poll() is not None:
                raise RuntimeError(f"test exited before nsh-macos-host started: {log.read_text(errors='replace')[-1200:]}")
            if time.time() >= deadline:
                raise RuntimeError("nsh-macos-host child pid was not found")
            time.sleep(0.1)
        scale_match = re.search(rf"WINDOW_SCALE {label} ([0-9.]+)", log.read_text(errors="replace"))
        if not scale_match:
            raise RuntimeError(f"WINDOW_SCALE is missing in {log}")
        scale = float(scale_match.group(1))
        capture_start_ms = int(time.time() * 1000)
        capture_process = subprocess.Popen(
            [str(helper), str(pid), str(scale), "420", "220", "4.6", str(frames_dir)],
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            text=True,
        )
        cap_out, cap_err = capture_process.communicate(timeout=20)
        test_code = test_process.wait(timeout=30)
        if capture_process.returncode != 0 or test_code != 0:
            raise RuntimeError(
                f"test exit {test_code}, capture exit {capture_process.returncode}: {cap_err} / {log.read_text(errors='replace')[-1200:]}"
            )
        result = analyze(frames_dir, run, name)
        result.update({
            "pid": pid,
            "captureSummary": cap_out.strip(),
            "captureStartMs": capture_start_ms,
            "pressMs": marker_ms(log, "VIDEO_PRESS"),
            "log": str(log),
            "reducedMotion": reduced,
            "rawFrames": "deleted after analysis",
        })
        return result
    finally:
        if test_process.poll() is None:
            test_process.terminate()
            try:
                test_process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                test_process.kill()
        if capture_process is not None and capture_process.poll() is None:
            capture_process.terminate()
            try:
                capture_process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                capture_process.kill()
        if os.environ.get("MOTION_KEEP_RAW") != "1":
            shutil.rmtree(frames_dir, ignore_errors=True)


def run_video_variant_with_retry(name: str, label: str, reduced: bool, out: Path, helper: Path) -> dict:
    for attempt in range(2):
        try:
            return run_video_variant(name, label, reduced, out, helper)
        except RuntimeError as error:
            message = str(error)
            if attempt == 0 and any(marker in message for marker in ("overshot", "contrast", "frames")):
                continue
            raise
    raise RuntimeError("motion capture retry exhausted")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=str(ROOT / ".scratch" / "nsh-migration" / "runs" / "motion-audit" / time.strftime("%Y%m%dT%H%M%SZ")))
    args = parser.parse_args()
    for tool in ("nsh", "pgrep", "swiftc"):
        if shutil.which(tool) is None:
            raise SystemExit(f"missing required tool: {tool}")
    helper = ensure_helper()
    out = Path(args.out).resolve()
    out.mkdir(parents=True, exist_ok=True)
    report: dict = {
        "ok": False,
        "method": "real macOS NSH mount-batch trace (Button + Dialog) and PID-isolated ScreenCaptureKit 60fps Dialog frame audit; not a timing benchmark",
        "trace": {},
        "variants": {},
    }
    try:
        for name, label, reduced in VARIANTS:
            report["trace"][name] = run_trace_variant(name, label, reduced, out)
        for name, label, reduced in VARIANTS:
            report["variants"][name] = run_video_variant_with_retry(name, label, reduced, out, helper)

        t_normal = report["trace"]["normal"]
        t_reduced = report["trace"]["reduced"]
        trace_ok = (
            t_normal["buttonTransitions100ms"] > 0
            and t_reduced["anyTransitions"] == 0
            and any(m["animation"] == "Fade" for m in t_normal["dialogModals"])
            and len(t_reduced["dialogModals"]) > 0
            and all(m["animation"] == "None" for m in t_reduced["dialogModals"])
        )

        v_normal = report["variants"]["normal"]
        v_reduced = report["variants"]["reduced"]
        normal_count = v_normal.get("distinctIntermediateCount", -1)
        reduced_count = v_reduced.get("distinctIntermediateCount", -1)
        video_ok = normal_count >= 2 and reduced_count <= 1 and normal_count > reduced_count

        report["ok"] = bool(trace_ok and video_ok)
        report["verdict"] = {
            "traceOk": trace_ok,
            "videoOk": video_ok,
            "normalButtonTransitions100ms": t_normal["buttonTransitions100ms"],
            "reducedAnyTransitions": t_reduced["anyTransitions"],
            "normalDialogModals": t_normal["dialogModals"],
            "reducedDialogModals": t_reduced["dialogModals"],
            "normalDistinctIntermediateFrames": normal_count,
            "reducedDistinctIntermediateFrames": reduced_count,
        }
    except (
        OSError,
        RuntimeError,
        ValueError,
        KeyError,
        json.JSONDecodeError,
        subprocess.SubprocessError,
    ) as error:
        report["error"] = str(error)
    (out / "results.json").write_text(json.dumps(report, indent=2, sort_keys=True) + "\n")
    print(json.dumps({"ok": report["ok"], "verdict": report.get("verdict"), "error": report.get("error")}, indent=2))
    print(f"evidence: {out}")
    return 0 if report["ok"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
