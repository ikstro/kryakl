"""The recordings' bench: what "Recordings and meetings" makes of a long recording of several people.

    cd engine
    uv run --no-sync python -m quality.recordings --models turbo --device cuda --label before
    uv run --no-sync python -m quality.recordings --models turbo --device cuda --set audio.LEVEL_BELOW=12.0 --label level
    uv run --no-sync python -m quality.recordings --models groq:whisper-large-v3-turbo --label groq-before
    uv run --no-sync python -m quality.recordings compare <before.json> <after.json>

A recording is FLEURS phrases of different readers one after another, as people take turns, about
four minutes a language (--n 25). It goes through the code a real job runs (`audio.level`, then
`asr.Transcriber.transcribe` or `asr.GroqWhisper.transcribe`), never a bench's own request.

even   everybody as loud
soft   every second one 20 dB quieter
faint  every second one 30 dB quieter

Real calls: .cache/speech-quality/calls/<lang>-<name>.<sound> with <lang>-<name>.txt beside it, what
was really said (--sets calls); never in git.

Besides the words wrong in a hundred: phrases lost (under a quarter of the phrase's words written in
its time), phrases in another language, and phrases with no sentence mark at their end. Raw results
(with the texts) go to .cache/speech-quality/runs/; `--report` appends the table, never a text, to
docs/speech-quality.md. Groq's key: GROQ_BENCH_KEY. Its free plan takes 30 minutes of sound an hour,
two hours a day, for each model; a limit is waited out and said.
"""

from __future__ import annotations

import argparse
import datetime as dt
import json
import os
import sys
import time
from collections import Counter
from pathlib import Path

import numpy as np

from quality import run as bench  # the test home and the models' folders, before asr
from quality.groqrec import KEY_ENV, PREFIX, is_groq
from quality.sets import ROOT, fetch_fleurs, load
from quality.wer import normalize, score, wrong_language

import asr
import audio
from audio import RATE

CASES = {"even": 0.0, "soft": -20.0, "faint": -30.0}
LOST = 0.25     # a phrase with a smaller share of its words written is lost
SLACK = 0.5     # seconds a word may stand outside its phrase
FLOOR_DB = -70.0


def conversation(phrases: list[dict], sounds: list[np.ndarray], quieter: float, seed: int) -> tuple[np.ndarray, list[dict]]:
    """The phrases in turn, every second one `quieter` dB, 0.4–1.2 s between; and where each is: {start, end, text}."""
    rng = np.random.default_rng(seed)
    parts, turns, at = [], [], 0
    for i, (p, s) in enumerate(zip(phrases, sounds)):
        rms = float(np.sqrt(np.mean(np.square(s, dtype=np.float64)))) or 1e-9
        # Everybody at -23 dBFS first: the readers' own microphones differ by more than the case does.
        gain = 10 ** ((-23.0 + (quieter if i % 2 else 0.0)) / 20) / rms
        gap = np.zeros(int(rng.uniform(0.4, 1.2) * RATE))
        parts += [s * gain, gap]
        turns.append({"start": at / RATE, "end": (at + len(s)) / RATE, "text": p["text"], "quiet": bool(quieter and i % 2)})
        at += len(s) + len(gap)
    x = np.concatenate(parts)
    x = x + rng.standard_normal(len(x)) * 10 ** (FLOOR_DB / 20)
    return np.clip(x, -1.0, 1.0).astype(np.float32), turns


def calls(langs: list[str]) -> list[dict]:
    folder = ROOT / "calls"
    out = []
    for text in sorted(folder.glob("*.txt")) if folder.exists() else []:
        lang = text.stem.split("-", 1)[0]
        sound = next((p for p in folder.glob(text.stem + ".*") if p.suffix != ".txt"), None)
        if sound and lang in langs:
            out.append({"lang": lang, "case": text.stem, "sound": audio.decode(sound), "turns": None, "ref": text.read_text("utf-8").strip()})
    return out


def recordings(langs: list[str], cases: list[str], n: int, sets: str) -> list[dict]:
    out = []
    for lang in langs if "fleurs" in sets else []:
        phrases = fetch_fleurs(lang, n)
        sounds = [load(p) for p in phrases]
        for case in cases:
            x, turns = conversation(phrases, sounds, CASES[case], len(lang) + n)
            out.append({"lang": lang, "case": case, "sound": x, "turns": turns, "ref": " ".join(t["text"] for t in turns)})
    return out + (calls(langs) if "calls" in sets else [])


def said_in(words: list[dict], start: float, end: float) -> str:
    """The words written within a phrase's time, by their middle."""
    return "".join(w["word"] for w in words if start - SLACK <= (w["start"] + w["end"]) / 2 <= end + SLACK).strip()


def phrase_results(turns: list[dict], segments: list[dict], lang: str) -> list[dict]:
    words = [w for s in segments for w in s["words"]]
    out = []
    for t in turns:
        text = said_in(words, t["start"], t["end"])
        ref = normalize(t["text"])
        found = sum((Counter(ref) & Counter(normalize(text))).values())
        out.append({"quiet": t["quiet"], "lost": found < LOST * len(ref), "wrong": bool(wrong_language(text, lang)),
                    "open": not text.rstrip("\"'”’»)]} ").endswith((".", "!", "?", "…")), "errors": score(t["text"], text)[0]})
    return out


def recognize(name: str, rec, sound: np.ndarray, expected: list[str], hotwords: str):
    heard = audio.level(sound)
    if is_groq(name):
        return rec.transcribe(heard, None, hotwords, None, expected)
    return rec.transcribe(heard, None, hotwords)


def keeping(answers: list[dict]):
    """asr.groq_post that also puts each good answer into `answers`."""
    def post(*args):
        status, headers, body = asr.groq_post(*args)
        if status == 200:
            answers.append(json.loads(body))
        return status, headers, body
    return post


def keep_raw(answers: list[dict], label: str) -> None:
    """A recording's answers written down, and what its segments miss of its words said in one line each."""
    folder = ROOT / "runs" / "raw"
    folder.mkdir(parents=True, exist_ok=True)
    for n, answer in enumerate(answers):
        (folder / f"{label} {n}.json").write_text(json.dumps(answer, ensure_ascii=False, indent=1), "utf-8")
        in_text, in_segments = (len(normalize(t)) for t in (answer.get("text") or "", " ".join(s["text"] for s in answer.get("segments") or [])))
        print(f"  raw {label} {n}: words in the text {in_text}, in the segments {in_segments}, in the words {len(answer.get('words') or [])}", flush=True)
    answers.clear()


def table(items: list[dict]) -> str:
    lines = ["| Model | lang | recording | words wrong, % | phrases lost | another language | no end mark | s |", "|" + "---|" * 8]
    def row(model, lang, case, group):
        phrases = [p for i in group for p in i["phrases"]]
        count = lambda key: f"{sum(p[key] for p in phrases)} / {len(phrases)}" if phrases else ""  # noqa: E731
        wer = 100 * sum(i["errors"] for i in group) / max(1, sum(i["words"] for i in group))
        lines.append(f"| {model} | {lang} | {case} | {wer:.1f} | {count('lost')} | {count('wrong')} | {count('open')} | {sum(i['took'] for i in group):.0f} |")
    for model in dict.fromkeys(i["model"] for i in items):
        mine = [i for i in items if i["model"] == model]
        for i in mine:
            row(model, i["lang"], i["case"], [i])
        row(model, "all", "all", mine)
    return "\n".join(lines)


def compare(before: str, after: str) -> str:
    """The second run against the first on the recordings both have, a model against itself or against another."""
    a, b = (json.loads(Path(f).read_text("utf-8")) for f in (before, after))
    key = lambda i: (i["lang"], i["case"])  # noqa: E731
    old = {key(i): i for i in a["items"]}
    pairs = [(old[key(i)], i) for i in b["items"] if key(i) in old]
    lines = [f"{b['label']} against {a['label']}", "", "| lang | recording | words wrong before | after | phrases lost before | after | phrases better | worse |", "|" + "---|" * 8]
    def row(lang, case, group):
        wer = lambda k: 100 * sum(p[k]["errors"] for p in group) / max(1, sum(p[k]["words"] for p in group))  # noqa: E731
        lost = lambda k: sum(x["lost"] for p in group for x in p[k]["phrases"])  # noqa: E731
        both = [(x["errors"], y["errors"]) for p in group for x, y in zip(p[0]["phrases"], p[1]["phrases"])]
        lines.append(f"| {lang} | {case} | {wer(0):.1f} | {wer(1):.1f} | {lost(0)} | {lost(1)} | {sum(y < x for x, y in both)} | {sum(y > x for x, y in both)} |")
    for p in pairs:
        row(*key(p[0]), [p])
    row("all", "all", pairs)
    return "\n".join(lines)


def main(argv: list[str]) -> None:
    if argv and argv[0] == "compare":
        print(compare(argv[1], argv[2]))
        return
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--models", default="turbo", help="turbo, large, small… or groq:<name>")
    p.add_argument("--device", default="cpu", choices=("cpu", "cuda"))
    p.add_argument("--langs", default="ru,uk,en")
    p.add_argument("--cases", default=",".join(CASES))
    p.add_argument("--n", type=int, default=25, help="phrases a recording")
    p.add_argument("--sets", default="fleurs", help="fleurs, calls (real ones), or fleurs,calls")
    p.add_argument("--hotwords", default=bench.NAMES)
    p.add_argument("--set", action="append", default=[], help="module.NAME=value")
    p.add_argument("--label", default="baseline")
    p.add_argument("--report", action="store_true")
    p.add_argument("--raw", action="store_true", help="keep Groq's answers as they came, in runs/raw")
    a = p.parse_args(argv)
    hotwords = "" if a.hotwords.strip().lower() == "none" else a.hotwords
    levers = bench.apply_levers(a.set)
    made = recordings(a.langs.split(","), a.cases.split(","), a.n, a.sets)
    items = []
    raws: list[dict] = []
    for raw in a.models.split(","):
        name = bench.ALIASES.get(raw, raw)
        if is_groq(name):
            key = os.environ.get(KEY_ENV, "")
            if not key:
                raise SystemExit(f"{KEY_ENV} is not set")
            asr.GROQ_MODEL = name[len(PREFIX):]
            rec = asr.GroqWhisper(key, post=keeping(raws) if a.raw else None, on_wait=lambda until: until and print(f"  Groq's limit: waiting until {dt.datetime.fromtimestamp(until):%H:%M}", flush=True))
        else:
            bench.place(name)
            rec = asr.Transcriber()
            rec.load(name, a.device)
        for r in made:
            started = time.perf_counter()
            segments, spoken = recognize(name, rec, r["sound"], bench.expected_for(r["lang"], None), hotwords)
            took = time.perf_counter() - started
            if a.raw and is_groq(name):
                keep_raw(raws, f"{a.label} {name[len(PREFIX):]} {r['lang']} {r['case']}")
            # By the words, as a transcript is made (merge.py), never by the segments' own text: Groq's segments
            # can miss a stretch its words have (2026-12-23).
            text = "".join(w["word"] for s in segments for w in s["words"]).strip()
            errors, words = score(r["ref"], text)
            items.append({"model": name, "lang": r["lang"], "case": r["case"], "seconds": round(len(r["sound"]) / RATE), "took": round(took, 1), "heard_as": spoken,
                          "errors": errors, "words": words, "phrases": phrase_results(r["turns"], segments, r["lang"]) if r["turns"] else [], "ref": r["ref"], "hyp": text})
            print(f"  {name} {r['lang']} {r['case']}: {100 * errors / max(1, words):.1f} %, {took:.0f} s", flush=True)
        if is_groq(name):
            print(f"  {rec.summary()}", flush=True)
        else:
            rec.unload()
    stamp = dt.datetime.now().strftime("%Y-%m-%d %H%M")
    (ROOT / "runs").mkdir(parents=True, exist_ok=True)
    out = ROOT / "runs" / f"{stamp} recordings {a.label}.json"
    out.write_text(json.dumps({"label": a.label, "at": stamp, "commit": bench.commit(), "args": vars(a), "levers": {k: repr(v) for k, v in levers.items()}, "items": items}, ensure_ascii=False, indent=1), "utf-8")
    print("\n" + table(items) + f"\n\nraw results: {out}")
    if a.report:
        with bench.REPORT.open("a", encoding="utf-8") as f:
            f.write(f"\n### recordings {a.label} · {stamp} · {bench.commit()}\n\n{a.n} phrases a recording" + (f"; levers {levers}" if levers else "") + "\n\n" + table(items) + "\n")


if __name__ == "__main__":
    main(sys.argv[1:])
