"""Noise suppression measured before any is shipped: the bench's own noisy phrases, cleaned by a
suppressor, then heard by the models as the bench hears them.

    cd engine
    uv run --no-sync python -m quality.denoise dump --conditions clean,fan,babble,music --n 40
    uv run --no-sync python -m quality.denoise setup rnnoise      # an environment of its own, in .cache
    uv run --no-sync python -m quality.denoise apply rnnoise      # runs in that environment
    uv run --no-sync python -m quality.run --models turbo --device cuda \\
        --conditions clean,fan,babble,music --n 40 --set quality.conditions.DENOISED=rnnoise --label rnnoise

Three suppressors, each what a page of Kryakl's could run on the microphone before the sound
leaves it:
webrtc  WebRTC's, the one Chromium's `noiseSuppression` turns on (livekit's build of it)
rnnoise RNNoise (Xiph, BSD), a small network made for calls; it works at 48 kHz
dfn3    DeepFilterNet3 (MIT/Apache), a larger network, the strongest of the three; 48 kHz too

`apply` needs only numpy and the suppressor's own package, so it runs in an environment made by
`setup`, never in the engine's: the packages pull in torch or a Python the engine does not use.
"""

from __future__ import annotations

import subprocess
import sys
import time
import wave
from pathlib import Path

import numpy as np

RATE = 16000
ROOT = Path(__file__).resolve().parents[2] / ".cache" / "speech-quality" / "denoise"
ENVS = ROOT / "envs"
SUPPRESSORS = {
    "webrtc": ("3.12", ["numpy", "livekit"]),
    "rnnoise": ("3.12", ["numpy", "pyrnnoise"]),
    # deepfilterlib has wheels up to Python 3.11, and deepfilternet 0.5.6 reads torchaudio's old backend.
    "dfn3": ("3.11", ["numpy<2", "torch==2.0.1", "torchaudio==2.0.2", "deepfilternet==0.5.6"]),
}


def _read(path: Path) -> np.ndarray:
    with wave.open(str(path), "rb") as w:
        return np.frombuffer(w.readframes(w.getnframes()), dtype="<i2").copy()


def _write(path: Path, x: np.ndarray) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes(np.clip(x, -32768, 32767).astype("<i2").tobytes())


def _same_length(x: np.ndarray, n: int) -> np.ndarray:
    return x[:n] if len(x) >= n else np.concatenate([x, np.zeros(n - len(x), dtype=x.dtype)])


# Each takes a phrase as 16-bit samples at 16 kHz and gives back the same, as long, fresh state each time.


def _webrtc():
    from livekit import rtc

    step = RATE // 100  # WebRTC's frames are 10 ms

    def run(x: np.ndarray) -> np.ndarray:
        apm = rtc.AudioProcessingModule(noise_suppression=True)
        padded = _same_length(x, -(-len(x) // step) * step)
        out = np.empty_like(padded)
        for i in range(0, len(padded), step):
            frame = rtc.AudioFrame(padded[i : i + step].tobytes(), RATE, 1, step)
            apm.process_stream(frame)
            out[i : i + step] = np.frombuffer(frame.data, dtype=np.int16)
        return out[: len(x)]

    return run


def _rnnoise():
    from pyrnnoise import RNNoise

    def run(x: np.ndarray) -> np.ndarray:
        denoiser = RNNoise(sample_rate=RATE)
        frames = [frame for _, frame in denoiser.denoise_chunk(x[np.newaxis, :], partial=True)]
        out = np.concatenate(frames, axis=-1).reshape(-1) if frames else np.zeros(0, np.int16)
        return _same_length(out.astype(np.int16), len(x))

    return run


def _dfn3():
    import torch
    import torchaudio.functional as F
    from df.enhance import enhance, init_df

    model, state, _ = init_df()  # DeepFilterNet3, downloaded once into the user's cache
    sr = state.sr()

    def run(x: np.ndarray) -> np.ndarray:
        audio = torch.from_numpy(x.astype(np.float32) / 32768).unsqueeze(0)
        loud = F.resample(audio, RATE, sr)
        clean = enhance(model, state, loud)
        back = F.resample(clean, sr, RATE).squeeze(0).numpy()
        return _same_length((back * 32768).round().astype(np.int16), len(x))

    return run


LIFT_TO = -25.0  # dBFS: a phrase quieter than this is raised before the suppressor and lowered after
LIFT_MOST = 40.0


def _lifted(run):
    """A suppressor after a gain, as it would sit behind the badge's level: some of the bench's phrases
    are 40 dB quieter than a microphone gives, and DeepFilterNet takes such speech for noise."""

    def lifted(x: np.ndarray) -> np.ndarray:
        rms = float(np.sqrt(np.mean(x.astype(np.float64) ** 2))) / 32768 or 1e-9
        gain = 10 ** (min(LIFT_MOST, max(0.0, LIFT_TO - 20 * np.log10(rms))) / 20)
        out = run(np.clip(x.astype(np.float64) * gain, -32768, 32767).astype(np.int16))
        return (out.astype(np.float64) / gain).round().astype(np.int16)

    return lifted


def apply(name: str, lift: bool = False) -> None:
    run = {"webrtc": _webrtc, "rnnoise": _rnnoise, "dfn3": _dfn3}[name]()
    if lift:
        run = _lifted(run)
    folder = f"{name}-lifted" if lift else name
    sources = sorted((ROOT / "input").glob("*/*.wav"))
    if not sources:
        raise SystemExit("nothing to clean: run `dump` first")
    started = time.perf_counter()
    seconds = 0.0
    done = 0
    for src in sources:
        out = ROOT / folder / src.parent.name / src.name
        if out.exists() and out.stat().st_mtime >= src.stat().st_mtime:
            continue
        x = _read(src)
        _write(out, run(x))
        seconds += len(x) / RATE
        done += 1
    took = time.perf_counter() - started
    print(f"{folder}: {done} phrases, {seconds:.0f} s of sound in {took:.1f} s ({took / max(seconds, 1e-9):.3f} s a second of sound)")


def setup(name: str) -> Path:
    python, packages = SUPPRESSORS[name]
    env = ENVS / name
    exe = env / "Scripts" / "python.exe"
    if not exe.exists():
        subprocess.run(["uv", "venv", "-q", str(env), "--python", python], check=True)
    extra = ["--index-url", "https://download.pytorch.org/whl/cpu", "--extra-index-url", "https://pypi.org/simple"] if name == "dfn3" else []
    subprocess.run(["uv", "pip", "install", "-q", "--python", str(exe), *packages, *extra], check=True)
    return exe


def dump(langs: list[str], conds: list[str], n: int) -> None:
    """The noisy phrases the bench makes, written for the suppressors (conditions.DUMP)."""
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    from quality import conditions
    from quality.run import phrases_of
    from quality.sets import load

    conditions.DUMP = True
    count = 0
    for lang in langs:
        phrases = phrases_of(lang, n, "fleurs")
        sounds = [load(p) for p in phrases]
        for cond in conds:
            for i, p in enumerate(phrases):
                others = [sounds[(i + k) % len(sounds)] for k in range(1, 5)]
                conditions.make(sounds[i], cond, p["id"], others)
                count += 1
    print(f"{count} phrases written into {ROOT / 'input'}")


def table(model: str, names: list[str]) -> str:
    """Words wrong in a hundred per condition and language, each suppressor beside none (`input`),
    from the newest run labelled denoise-<name>-<model>; then phrases lost (nothing typed) and
    phrases in a wrong language."""
    import json

    runs = ROOT.parent / "runs"
    found = {}
    for name in names:
        files = sorted(runs.glob(f"* denoise-{name}-{model}.json"))
        if files:
            found[name] = json.loads(files[-1].read_text("utf-8"))["items"]
    if "input" not in found:
        raise SystemExit(f"no run labelled denoise-input-{model}")

    def wer(items) -> float:
        return 100 * sum(i["errors"] for i in items) / max(1, sum(i["words"] for i in items))

    base = found["input"]
    conds = [c for c in ("clean", "fan", "babble", "music") if any(i["cond"] == c for i in base)]
    langs = [l for l in ("ru", "uk", "en") if any(i["lang"] == l for i in base)]
    head = "| | " + " | ".join(found) + " |"
    lines = [head, "|" + "---|" * (len(found) + 1)]
    for cond in conds:
        for lang in langs + ["all"]:
            cells = []
            for items in found.values():
                picked = [i for i in items if i["cond"] == cond and (lang == "all" or i["lang"] == lang)]
                cells.append(f"{wer(picked):.1f}")
            label = f"**{cond}**" if lang == "all" else f"{cond} {lang}"
            lines.append(f"| {label} | " + " | ".join(cells) + " |")
    noisy = [c for c in conds if c != "clean"]
    cells = [f"{wer([i for i in items if i['cond'] in noisy]):.1f}" for items in found.values()]
    lines.append("| **noise, all** | " + " | ".join(cells) + " |")
    cells = [str(sum(1 for i in items if not i["hyp"].strip())) for items in found.values()]
    lines.append("| phrases lost | " + " | ".join(cells) + " |")
    cells = [str(sum(1 for i in items if i["wrong"])) for items in found.values()]
    lines.append("| wrong language | " + " | ".join(cells) + " |")
    return "\n".join(lines)


def main(argv: list[str]) -> None:
    import argparse

    p = argparse.ArgumentParser(prog="quality.denoise")
    sub = p.add_subparsers(dest="cmd", required=True)
    d = sub.add_parser("dump")
    d.add_argument("--langs", default="ru,uk,en")
    d.add_argument("--conditions", default="clean,fan,babble,music")
    d.add_argument("--n", type=int, default=40)
    t = sub.add_parser("table")
    t.add_argument("model")
    t.add_argument("--names", default="input,webrtc,rnnoise,dfn3")
    sub.add_parser("setup").add_argument("name", choices=sorted(SUPPRESSORS))
    ap = sub.add_parser("apply")
    ap.add_argument("name", choices=sorted(SUPPRESSORS))
    ap.add_argument("--lift", action="store_true", help=f"raise a phrase under {LIFT_TO:.0f} dBFS first, into <name>-lifted")
    a = p.parse_args(argv)
    if a.cmd == "dump":
        dump(a.langs.split(","), a.conditions.split(","), a.n)
    elif a.cmd == "table":
        print(table(a.model, a.names.split(",")))
    elif a.cmd == "setup":
        print(setup(a.name))
    else:
        exe = ENVS / a.name / "Scripts" / "python.exe"
        if Path(sys.executable).resolve() != exe.resolve():
            if not exe.exists():
                setup(a.name)
            # Isolated (-I): the suppressor's environment, this file alone.
            raise SystemExit(subprocess.run([str(exe), "-I", __file__, "apply", a.name, *(["--lift"] if a.lift else [])]).returncode)
        apply(a.name, a.lift)


if __name__ == "__main__":
    main(sys.argv[1:])
