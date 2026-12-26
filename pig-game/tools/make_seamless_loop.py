#!/usr/bin/env python3
"""
Cut a track into a loop that repeats without the smallest gap, as an MP3.

An MP3 never loops cleanly by itself: the encoder adds silence at both ends, and the
player has to jump back at the wrap. So this script makes a file that is not looped at all:

  * the loop is an exact number of MP3 frames long (1152 samples each), at a constant
    bitrate with no bit reservoir, so every frame stands on its own;
  * the loop is encoded several times in a row and one repetition is cut out of the
    middle, once the encoder has settled. Its frames are byte for byte the ones that would
    come next, so the file can be appended to itself any number of times and the decoder
    sees one continuous recording.

The app does that appending (see "Seamless loops" in index.html). What the source has
beyond the loop point (the ring of the last note) is mixed into the start, so nothing is lost.

Usage:   python tools/make_seamless_loop.py <ffmpeg> <source> <out.mp3> <frames>
funny:   114 bpm x 25 bars = 52.632 s = 1462 frames of 36 ms
Rich:    a live performance, so nothing in it repeats exactly and one repetition is the whole
         piece. The players slow down at the end (last beats 0.77 s, 0.93 s); the opening
         comes in one more such beat later, as at their own section joins:
         229.896 s = 6386 frames, with the final chord still ringing under it.
Then set the loop length in SEAMLESS_LOOPS (generate_audio_index.py) and run that script.
Needs numpy.
"""
import subprocess
import sys

import numpy as np

RATE, FRAME, KBPS = 32000, 1152, 64          # at 32 kHz / 64 kb/s a frame is exactly 288 bytes
FRAME_BYTES = 144 * KBPS * 1000 // RATE
LIMIT = "alimiter=limit=0.95:attack=5:release=60:level=false"


def main(ffmpeg, source, out, frames):
    n = int(frames) * FRAME
    pcm = subprocess.run([ffmpeg, "-v", "error", "-i", source, "-ac", "1", "-ar", str(RATE),
                          "-f", "f32le", "-"], check=True, capture_output=True).stdout
    x = np.frombuffer(pcm, np.float32).astype(float)
    if len(x) < n:
        sys.exit(f"source is {len(x) / RATE:.3f} s, shorter than the loop ({n / RATE:.3f} s)")
    loop, tail = x[:n].copy(), x[n:2 * n]
    if len(tail):
        loop[:len(tail)] += tail * np.cos(np.linspace(0, np.pi / 2, len(tail))) ** 2

    mp3 = subprocess.run([ffmpeg, "-v", "error", "-f", "f32le", "-ar", str(RATE), "-ac", "1", "-i", "-",
                          "-af", LIMIT, "-c:a", "libmp3lame", "-b:a", f"{KBPS}k", "-reservoir", "0",
                          "-write_xing", "0", "-id3v2_version", "0", "-f", "mp3", "-"],
                         input=np.tile(loop, 4).astype(np.float32).tobytes(),
                         check=True, capture_output=True).stdout
    size = int(frames) * FRAME_BYTES
    one, two = mp3[size:2 * size], mp3[2 * size:3 * size]
    if one != two:
        sys.exit("the repetitions differ, so this would not be seamless")
    if any(one[i] != 0xFF or (one[i + 4] << 1 | one[i + 5] >> 7) for i in range(0, size, FRAME_BYTES)):
        sys.exit("a frame is out of place or leans on the one before it")
    with open(out, "wb") as f:
        f.write(one)
    print(f"{out}: {n / RATE:.3f} s, {size} bytes, repeats exactly")


if __name__ == "__main__":
    if len(sys.argv) != 5:
        sys.exit(__doc__)
    main(*sys.argv[1:])
