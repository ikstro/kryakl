"""Songs with vocals, for the `music` condition: a player playing in the room while one dictates.

Six songs from Jamendo, kept on the Internet Archive, each under Creative Commons Attribution 3.0
by its author below; downloaded once into .cache/speech-quality/music/ (out of git) and only ever
mixed under the bench's phrases, never shipped. Two sung in Russian, four in English; a woman's
voice and men's; pop, rock, soul.
"""

from __future__ import annotations

import json
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np

from quality.sets import ROOT

DIR = ROOT / "music"

# (file, author, title, Internet Archive item, its file or None for its first song);
# all CC BY 3.0, https://creativecommons.org/licenses/by/3.0/
SONGS = [
    ("zdes-i-seychas.mp3", "Евгений Басистый", "Здесь и сейчас", "jamendo-247569", None),
    ("nerazgadannaya.mp3", "Евгений Басистый", "Неразгаданная", "jamendo-277317", None),
    ("guard-dog.mp3", "Mia Blixt", "Guard Dog", "jamendo-154257", "01-1295767-Mia Blixt-Guard Dog.mp3"),
    ("king-lear.mp3", "love askling", "King Lear (Shakespeare)", "jamendo-159698", "01-1355170-love askling-King Lear _Shakespeare_.mp3"),
    ("problem.mp3", "Tizzy Al", "Problem", "jamendo-291652", "01-1413538-Tizzy Al-Problem.mp3"),
    ("figments.mp3", "Silver Tongue", "Figments", "jamendo-159243", "02-1349919-Silver Tongue-Figments.mp3"),
]

_tracks: list[np.ndarray] | None = None


def _get(url: str):
    return urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "KryaklBench/1.0"}), timeout=120)


def _address(item: str, file: str | None) -> str:
    """The item's file; None: its first song (the Russian singles' names are stored as underscores)."""
    if file is None:
        with _get(f"https://archive.org/metadata/{item}") as r:
            files = json.load(r)["files"]
        file = sorted(f["name"] for f in files if f["name"].lower().endswith(".mp3"))[0]
    return f"https://archive.org/download/{item}/{urllib.parse.quote(file)}"


def fetch() -> list[Path]:
    DIR.mkdir(parents=True, exist_ok=True)
    paths = []
    for name, author, title, item, file in SONGS:
        path = DIR / name
        if not path.exists():
            print(f"  downloading {title} by {author}", flush=True)
            with _get(_address(item, file)) as r:
                data = r.read()
            path.with_suffix(".part").write_bytes(data)
            path.with_suffix(".part").replace(path)
        paths.append(path)
    (DIR / "SOURCES.txt").write_text(
        "".join(f"{title} by {author}, Jamendo, https://archive.org/details/{item}, CC BY 3.0\n" for _, author, title, item, _f in SONGS),
        encoding="utf-8",
    )
    return paths


def tracks() -> list[np.ndarray]:
    """The songs at 16 kHz, mono, read once."""
    global _tracks
    if _tracks is None:
        from audio import decode

        _tracks = []
        for path in fetch():
            cached = path.with_suffix(".npy")
            if not cached.exists():
                np.save(cached, decode(path).astype(np.float32))
            _tracks.append(np.load(cached))
    return _tracks
