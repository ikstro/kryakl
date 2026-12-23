"""Sound in and out: any audio or video file to 16 kHz mono samples, samples to Ogg Opus.

PyAV carries its own FFmpeg, so nothing has to be installed on the system.
"""

from __future__ import annotations

import time
from pathlib import Path
from typing import Callable

import av
import numpy as np

RATE = 16000
BAD_SHARE = 0.02  # more damaged packets than this and the file is refused
# A dictated phrase quieter than this (its loudest sound, dBFS) is raised before speech is looked
# for and recognized, up to LIFT_TO, by LIFT_MOST dB at most; None: left as it came. Dictation
# hears the microphone with no gain control of the browser's (2026-11-10). Measured 2026-11-11
# (docs/speech-quality.md): 7 % fewer wrong words with turbo, 5 % with small and Parakeet, the
# VAD no longer missing faint and far speech.
LIFT_BELOW: float | None = -20.0
LIFT_TO = -6.0
LIFT_MOST = 30.0

# A recording's quiet voices raised beside the loud ones (`level`): a voice more than this many dB under
# the recording's loud speech comes up to it; None: a recording is heard as it is. Measured 2026-12-23
# (docs/speech-quality.md, quality/recordings.py): a voice 30 dB under the other lost 9 phrases of 50
# through Groq and 12 of 50 here, none with 18; voices alike read as before.
LEVEL_BELOW: float | None = 18.0
LEVEL_MOST = 30.0      # dB raised at most
LEVEL_ABOVE = 10.0     # dB over the recording's own floor: under it is a pause, never raised
LEVEL_FRAME = 0.1      # seconds a loudness is read over
LEVEL_REACH = 1.0      # seconds each side whose loudest frame says how loud the voice is there

Progress = Callable[[float], None]


class Every:
    """Calls `report` with a share done at most once a second: an hour of audio has 180 000 packets."""

    def __init__(self, report: Progress | None, seconds: float = 1.0):
        self.report = report
        self.seconds = seconds
        self.last = 0.0

    def __call__(self, share: float) -> None:
        now = time.monotonic()
        if self.report and now - self.last >= self.seconds:
            self.last = now
            self.report(min(max(share, 0.0), 1.0))


def decode(path: Path | str, progress: Progress | None = None) -> np.ndarray:
    """The file's audio mixed down to mono float32 at 16 kHz.

    A damaged packet here and there (phones often leave one at the very start)
    is skipped, as players do; a file mostly damaged is refused. Progress is
    the time read over the file's length, when the file knows its length (a
    browser recording does not).
    """
    report = Every(progress)
    resampler = av.AudioResampler(format="flt", layout="mono", rate=RATE)
    parts: list[np.ndarray] = []
    packets = bad = 0
    with av.open(str(path)) as container:
        if not container.streams.audio:
            raise ValueError("The file has no sound")
        stream = container.streams.audio[0]
        length = container.duration / av.time_base if container.duration else 0.0
        for packet in container.demux(stream):
            packets += 1
            if length and packet.pts is not None:
                report(float(packet.pts * stream.time_base) / length)
            try:
                frames = packet.decode()
            except av.error.InvalidDataError:
                bad += 1
                continue
            for frame in frames:
                frame.pts = None  # MediaRecorder's chunks carry gaps the resampler must not fill
                for out in resampler.resample(frame):
                    parts.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            parts.append(out.to_ndarray().reshape(-1))
    if packets and bad / packets > BAD_SHARE:
        raise ValueError(f"The file is damaged: {bad} of {packets} pieces of sound cannot be read")
    if not parts:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(parts).astype(np.float32, copy=False)


def mix(tracks: list[tuple[np.ndarray, float]]) -> np.ndarray:
    """Tracks with their start offsets in seconds, summed into one, clipped to [-1, 1]."""
    length = max((int(offset * RATE) + len(samples) for samples, offset in tracks), default=0)
    out = np.zeros(length, dtype=np.float32)
    for samples, offset in tracks:
        start = int(offset * RATE)
        out[start:start + len(samples)] += samples
    np.clip(out, -1.0, 1.0, out=out)
    return out


def pad(samples: np.ndarray, offset: float) -> np.ndarray:
    """The track shifted right by its offset, so its times match the mix."""
    if offset <= 0:
        return samples
    return np.concatenate([np.zeros(int(offset * RATE), dtype=np.float32), samples])


def save_opus(samples: np.ndarray, path: Path, bitrate: int = 24000, progress: Progress | None = None) -> None:
    """Mono Ogg Opus, about 11 MB an hour: enough to hear again what was said."""
    report = Every(progress)
    tmp = path.with_suffix(".part")
    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype(np.int16)
    with av.open(str(tmp), "w", format="ogg") as out:
        stream = out.add_stream("libopus", rate=RATE)
        stream.bit_rate = bitrate
        stream.layout = "mono"
        step = RATE * 10
        for start in range(0, len(pcm), step):
            report(start / max(len(pcm), 1))
            frame = av.AudioFrame.from_ndarray(pcm[start:start + step].reshape(1, -1), format="s16", layout="mono")
            frame.sample_rate = RATE
            for packet in stream.encode(frame):
                out.mux(packet)
        for packet in stream.encode(None):
            out.mux(packet)
    tmp.replace(path)


def to_wav(samples: np.ndarray) -> bytes:
    """16-bit mono WAV at 16 kHz in memory: 32 KB a second, lossless."""
    import io
    import wave

    out = io.BytesIO()
    with wave.open(out, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(RATE)
        w.writeframes((np.clip(samples, -1.0, 1.0) * 32767).astype("<i2").tobytes())
    return out.getvalue()


def to_flac(samples: np.ndarray) -> bytes:
    """16-bit mono FLAC at 16 kHz in memory, by PyAV's FFmpeg: lossless, about half a WAV."""
    import io

    pcm = (np.clip(samples, -1.0, 1.0) * 32767).astype(np.int16)
    out = io.BytesIO()
    with av.open(out, "w", format="flac") as container:
        stream = container.add_stream("flac", rate=RATE)
        stream.layout = "mono"
        step = RATE * 10
        for start in range(0, len(pcm), step):
            frame = av.AudioFrame.from_ndarray(pcm[start:start + step].reshape(1, -1), format="s16", layout="mono")
            frame.sample_rate = RATE
            for packet in stream.encode(frame):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return out.getvalue()


def lift(samples: np.ndarray) -> np.ndarray:
    """A quiet phrase made louder (LIFT_BELOW); its loudest sound is taken past single clicks."""
    if LIFT_BELOW is None or not len(samples):
        return samples
    peak = float(np.percentile(np.abs(samples), 99.9))
    if peak <= 0 or 20 * np.log10(peak) >= LIFT_BELOW:
        return samples
    gain = min(10 ** ((LIFT_TO - 20 * np.log10(peak)) / 20), 10 ** (LIFT_MOST / 20))
    return np.clip(samples * gain, -1.0, 1.0).astype(np.float32)


def level(samples: np.ndarray) -> np.ndarray:
    """A recording with its quiet voices raised to LEVEL_BELOW under the loud ones; the rest left as it is, bit for bit.

    How loud the voice is at a moment is its loudest frame within LEVEL_REACH, so a voice is raised as a
    whole and its own soft syllables keep their place; the gain glides from one voice to the next."""
    frame = int(LEVEL_FRAME * RATE)
    count = len(samples) // frame
    if LEVEL_BELOW is None or count < 3:
        return samples
    power = np.mean(np.square(samples[:count * frame].reshape(count, frame), dtype=np.float64), axis=1)
    if not power.any():
        return samples
    db = 10 * np.log10(np.maximum(power, 1e-10))
    reach = int(LEVEL_REACH / LEVEL_FRAME)
    around = np.pad(db, reach, mode="edge")
    voice = np.lib.stride_tricks.sliding_window_view(around, 2 * reach + 1).max(axis=1)
    floor, loud = float(np.percentile(db, 5)), float(np.percentile(voice, 90))
    gain = np.clip(loud - LEVEL_BELOW - voice, 0.0, LEVEL_MOST)
    gain[voice < floor + LEVEL_ABOVE] = 0.0
    if not gain.any():
        return samples
    # The least gain nearby, then a glide: a loud voice's first syllable never comes out raised.
    near = np.lib.stride_tricks.sliding_window_view(np.pad(gain, 1, mode="edge"), 3)
    gain = near.min(axis=1)
    at = (np.arange(count) + 0.5) * frame
    out = samples.astype(np.float32, copy=True)
    # Ten seconds at a time: an hour's gains are not all made at once.
    step = 10 * RATE
    for start in range(0, len(out), step):
        part = np.interp(np.arange(start, min(start + step, len(out))), at, gain)
        if part.any():
            out[start:start + step] *= (10 ** (part / 20)).astype(np.float32)
    return np.clip(out, -1.0, 1.0)


def duration(samples: np.ndarray) -> float:
    return len(samples) / RATE
