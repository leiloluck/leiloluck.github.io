#!/usr/bin/env python3
"""
Build the seamless loops of the app from the original long recordings.

Most of them were "1 hour" videos: a tune pasted after itself by hand, 17 to 200 ms off, often
with a fade-out or silence in between. Copying one of those repetitions copies the mistake, so
each recipe below names the musically exact length and a splice where the recording itself
offers the same music twice.

A file plays from its start and then repeats from `loopStart` for ever, like game music: the
opening is clean (no ring of a previous repetition), and an intro is heard once.

    start   where the music starts in the source (seconds)
    length  one repetition in the source, exactly
    splice  source time at which playback jumps back by `length`, between two equal passages
    fade    crossfade there in ms; "power" for music that is played anew, not copied

The repetition is resampled to a whole number of MP3 frames (at most 0.06 %, one cent) and
encoded so that its bytes can be appended to themselves (see make_seamless_loop.py).

Usage:   python tools/build_loops.py <ffmpeg> [name ...]      (all without a name; needs numpy, scipy)
         --out DIR   write there instead of audio/
The sources are read from git history. Writes tools/loops.json; then run generate_audio_index.py.
"""
import json
import subprocess
import sys
from pathlib import Path

import numpy as np

APP = Path(__file__).resolve().parent.parent
SR, RATE, FRAME, KBPS = 44100, 32000, 1152, 64
TABLE = APP / "tools" / "loops.json"
FB = 144 * KBPS * 1000 // RATE
LIMIT = "alimiter=limit=0.95:attack=5:release=60:level=false"

R = {
    # 120 bpm. The video faded out after 144 s; before that the 64 s lobby loop is there twice.
    "start game/kahoot": dict(start=1.49, length=64.0, splice=68.72, fade=10),
    # 115 bpm, sections of 12 bars; 60 bars, without the ending and 4 s of silence.
    "start game/game_show": dict(start=0.03, length=125.21739, splice=127.0, fade=20),
    # 125 bpm, 480 eighths. The video joined two of them 17 ms short.
    "mid game/baba wall": dict(start=1.38, length=115.2, splice=117.35, fade=20),
    # The one video that was cut exactly right.
    "mid game/baba box": dict(start=0.30, length=133.504014, splice=135.2, fade=20),
    # 138 bpm, blocks of 27.829 s; five of them. The video was 38 ms short.
    "mid game/Millionaire 1": dict(start=0.05, length=139.14585, splice=140.2, fade=20),
    # 120 bpm, phrases of 40 s; three of them. The videos were 87 and up to 490 ms short.
    "end game/Millionaire 2": dict(start=0.03, length=120.0056, splice=126.15, fade=40),
    "end game/Millionaire 3": dict(start=0.05, length=120.0057, splice=124.2, fade=40),
    # Played live. A A B A; the fade-out is already the next round.
    "victory/Price is right": dict(start=1.13, length=62.035, splice=63.60, fade=14, power=1),
    # The song once from the top, then the 92.8 s the video repeated.
    "start game/Spanish Flea": dict(start=0.45, length=92.825714, splice=119.72, fade=20),
    # Played live: 18 bars. The video had pasted them four times, 32.14 / 32.44 / 32.31 s apart.
    # The third copy is the one whose last chord rings out.
    "victory/Family_Feud": dict(start=0.36, pre=[(3.0, 67.578 - 3.0)], length=32.355, splice=33.09, shift=64.578,
                                fade=16, power=1),
    # 64 beats. The source is cut off 0.24 s before the next round, so its last note is rung out.
    "start game/Jeopardy": dict(start=0.28, length=29.0833, splice=29.108, fade=4, ring=0.30),
    # 256 pulses after an intro of 6 s, which the video repeated every time, after a fade-out.
    "victory/shop": dict(start=0.03, length=51.81716, splice=57.02, fade=20),
    # The opening of the video, then its 152.2 s loop.
    "start game/elevator": dict(start=0.52, pre=[(8.0, 292.7012)], length=152.197354, splice=None, fade=20),
    # Played live. The tune twice; the band's own third start is the join. What followed was an
    # unfinished middle part, fading out, and 3 s of silence.
    "victory/credits": dict(start=0.62, length=51.917, splice=52.95, fade=12, power=1),
}
COMMIT = {"victory/shop": "d53aef1"}


def source(ffmpeg, name):
    r = R[name]
    need = max([(r["splice"] or 0) + r.get("shift", 0), *(q + p for p, q in r.get("pre", []))]) + r["length"] + 20
    mp3 = subprocess.run(["git", "show", f"{COMMIT.get(name, 'a221619')}:pig-game/audio/{name}.mp3"],
                         cwd=APP, check=True, capture_output=True).stdout
    pcm = subprocess.run([ffmpeg, "-v", "error", "-i", "-", "-t", str(need), "-map", "0:a:0", "-ac", "1", "-ar", str(SR),
                          "-f", "f32le", "-"], input=mp3, capture_output=True).stdout
    return np.frombuffer(pcm, np.float32).astype(float)


def join(a, b, at, n, power):
    """a up to sample `at`, then b (same time axis), crossfaded over n samples."""
    t = np.clip((np.arange(max(len(a), len(b))) - at + n / 2) / n, 0, 1)
    pad = lambda v: np.pad(v, (0, len(t) - len(v)))
    ga, gb = (np.cos(t * np.pi / 2), np.sin(t * np.pi / 2)) if power else (1 - t, t)
    return pad(a) * ga + pad(b) * gb


def ring_out(x, n, order=700):
    """Continue x by n samples the way it was sounding (linear prediction), dying away."""
    from scipy.linalg import solve_toeplitz
    s = x[-5000:]
    r = np.correlate(s, s, "full")[len(s) - 1:][:order + 1] / len(s)
    a = solve_toeplitz(r[:-1] + np.r_[r[0] * 1e-5, np.zeros(order - 1)], r[1:])
    out = np.r_[s, np.zeros(n)]
    for i in range(len(s), len(out)):
        out[i] = a @ out[i - order:i][::-1]
    return out[len(s):] * np.exp(-np.arange(n) / SR / 0.07) * np.linspace(1, 0, n)


def build(x, r):
    """The recording from its start through the first join; returns it with loopStart (samples)."""
    S = lambda t: int(round(t * SR))
    m, n = S(r["length"]), S(r["fade"] / 1000)
    s = x[S(r["start"]):]
    shift = r["start"]                                   # source time = output time + shift
    for at, to in r.get("pre", []):                      # move to another copy of the same music
        o = at - r["start"]
        src = to if to > 100 else at + to                # a lag, or an absolute offset
        lag = S(to if r.get("shift") is None else r["shift"])
        s = join(s[:S(o) + n], x[S(r["start"]) + lag:], S(o), n, False)
        shift = r["start"] + lag / SR
    w = r["splice"]
    if w is None:                                        # anywhere: both sides are the same recording
        w = shift + 12 + r["length"]
    else:
        w = w + (r.get("shift") or 0)
    at = S(w - shift)
    back = np.r_[np.zeros(m), s]                         # the same recording, one repetition later
    if r.get("ring"):                                    # let the cut-off note ring under the new start
        head = s[:at].copy()
        tail = ring_out(head, S(r["ring"]))
        out = back.copy()
        out[:at] = head
        gap = back[at:at + len(tail)] * (np.arange(at, at + len(tail)) >= m)
        out[at:at + len(tail)] = gap + tail
        out[at + len(tail):] = back[at + len(tail):]
        s2 = out
    else:
        s2 = join(s[:at + n], back, at, n, r.get("power"))
    start = max(at - m, 0) + S(0.35)
    return s2[:start + m + SR], start, m, at


def resample(y, at, step, n, half=32):
    """n samples of y, starting at position `at`, `step` apart (windowed sinc, low-passed for RATE)."""
    fc = min(1, 1 / step) * 0.985
    grid = np.linspace(-half, half, half * 2 * 1024 + 1)
    table = fc * np.sinc(fc * grid) * np.kaiser(len(grid), 9)
    out = np.empty(n)
    for i in range(0, n, 100000):
        p = at + np.arange(i, min(i + 100000, n)) * step
        b = np.floor(p).astype(int)
        k = b[:, None] + np.arange(-half + 1, half + 1)
        q = (k - p[:, None] + half) * 1024
        j = q.astype(int)
        h = table[j] + (table[np.minimum(j + 1, len(table) - 1)] - table[j]) * (q - j)
        out[i:i + len(p)] = (y[k] * h).sum(1)
    return out


def encode(ffmpeg, s, start, m):
    """[opening][one repetition] as MP3 frames; the repetition can be appended to itself."""
    frames = round(m / SR * RATE / FRAME)
    loop = s[start:start + m]
    a = int(np.ceil(start / m * frames)) + 1             # frames of the opening
    size, step = frames * FRAME, m / (frames * FRAME)
    pad = 2000 + int(a * FRAME * step)
    y = np.r_[np.zeros(max(pad - start, 0)), s[max(start - pad, 0):start], loop, loop[:4000]]    # loop starts at `pad`
    round_ = np.r_[loop[-2000:], loop, loop[:4000]]
    one = resample(round_, 2000, step, size)
    big = np.r_[resample(y, pad - a * FRAME * step, step, a * FRAME), np.tile(one, 4)].astype(np.float32)
    mp3 = subprocess.run([ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-", "-af", LIMIT,
                          "-c:a", "libmp3lame", "-b:a", f"{KBPS}k", "-reservoir", "0", "-write_xing", "0",
                          "-id3v2_version", "0", "-f", "mp3", "-"],
                         input=big.tobytes(), check=True, capture_output=True).stdout
    p = lambda i: mp3[(a + i * frames) * FB:(a + (i + 1) * frames) * FB]
    if p(1) != p(2):
        sys.exit("the repetitions differ, so this would not be seamless")
    out = mp3[:a * FB] + p(1)
    if any(out[i] != 0xFF or (out[i + 4] << 1 | out[i + 5] >> 7) for i in range(0, len(out), FB)):
        sys.exit("a frame is out of place or leans on the one before it")
    return out, a, frames


def main():
    args = sys.argv[1:]
    dest = APP / "audio"
    if "--out" in args:
        i = args.index("--out")
        dest = Path(args[i + 1])
        del args[i:i + 2]
    if not args:
        sys.exit(__doc__)
    ffmpeg, names = args[0], args[1:] or list(R)
    for name in names:
        x = source(ffmpeg, name)
        s, start, m, at = build(x, R[name])
        out, a, frames = encode(ffmpeg, s, start, m)
        f = dest / f"{name}.mp3"
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(out)
        # Where the music joins, in the finished file (0.05 s: the encoder's and decoder's delay).
        done = dict(openingFrames=a, loopFrames=frames,
                    join=round((a * FRAME / RATE) + (at - start) / m * frames * FRAME / RATE + 0.05, 2))
        print(name, done, len(out), "bytes", flush=True)
        table = json.loads(TABLE.read_text())            # one build at a time writes here
        table[f"{name}.mp3"] = done
        TABLE.write_text(json.dumps(table, indent=1) + "\n")


if __name__ == "__main__":
    main()
