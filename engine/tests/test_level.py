import numpy as np

import audio
from audio import RATE


def voice(seconds: float, db: float, seed: int = 0) -> np.ndarray:
    rng = np.random.default_rng(seed)
    return (rng.standard_normal(int(seconds * RATE)) * 10 ** (db / 20)).astype(np.float32)


def db(x: np.ndarray) -> float:
    return 10 * float(np.log10(np.mean(np.square(x, dtype=np.float64))))


def call(second: float) -> np.ndarray:
    """A voice at -20 dBFS, a pause at -75, another voice at `second`, a pause, the first voice again."""
    return np.concatenate([voice(6, -20), voice(3, -75, 1), voice(6, second, 2), voice(3, -75, 3), voice(6, -20, 4)])


def test_off_or_with_voices_alike_nothing_changes(monkeypatch):
    x = call(-50)
    monkeypatch.setattr(audio, "LEVEL_BELOW", None)
    assert audio.level(x) is x
    monkeypatch.setattr(audio, "LEVEL_BELOW", 12.0)
    even = call(-26)
    assert audio.level(even) is even
    silence = np.zeros(RATE * 5, dtype=np.float32)
    assert audio.level(silence) is silence


def test_a_faint_voice_comes_up_and_the_rest_stays(monkeypatch):
    monkeypatch.setattr(audio, "LEVEL_BELOW", 12.0)
    x = call(-50)
    y = audio.level(x)
    assert len(y) == len(x) and y.dtype == np.float32
    assert abs(db(y[11 * RATE:13 * RATE]) + 32) < 1.0
    assert np.array_equal(y[:5 * RATE], x[:5 * RATE]) and np.array_equal(y[-5 * RATE:], x[-5 * RATE:])
    assert db(y[7 * RATE + RATE // 2:7 * RATE + RATE * 3 // 4]) < -70  # a pause is not made louder


def test_never_more_than_the_most(monkeypatch):
    monkeypatch.setattr(audio, "LEVEL_BELOW", 0.0)
    monkeypatch.setattr(audio, "LEVEL_MOST", 10.0)
    assert abs(db(audio.level(call(-50))[11 * RATE:13 * RATE]) + 40) < 1.0
