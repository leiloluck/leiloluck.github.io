# Meditation Timer

A minimalist meditation timer PWA. The user picks a duration and a bell frequency; random,
pitched bell strikes fill the session and five bells close it. Installable on Android +
iPhone, offline-first. The duration and the bell frequency can both be changed while the
session runs; nothing is interrupted.

**v26.11.05a changes:** the plain C3 bell (`bell-2-c3`) is retired — it was CUT, not faded
(see Sounds) — so the palette is two bells and 10 pitched strikes instead of three and 17,
and the end bell is `RANDOM_BELLS[1]`; the end bells ring FIVE times instead of three
(`END_BELL_OFFSETS`), and a caption under the ring says so; the duration can be changed
during a session (it re-times it in place instead of stopping it) and the bell frequency /
Bell behavior changes still apply at once, all through the same re-sample; a bell that is
already ringing when the end moves is faded into the end bells (`clearTheEnding`) instead
of being cut or talked over; the bell set drops from 3.9 MB to 2.5 MB (precache and the
"Save for offline" label follow).

**v26.10.22 changes:** the Soundtrack mode is gone (random bells are the only sound); Bell
frequency moved from Settings to the Meditate page with six levels (none, 1 … 5); the end
chime is now the C3 random bell struck three times (the old `Single bowl sound.mp3` had a
stray tone ~24 s in); the shortest strike (G3 at +3 semitones) was retired.

**v26.10.22d changes:** Bell frequency on the Meditate page is a slider (six snapping
points) instead of six buttons — the prototype from `resources/bells.html` → "Slider",
"On release" snapping.

**v26.10.22c changes:** the end bell is fixed to Bright (G3) and its Settings section is
gone; new Settings → Bell behavior (Random / Fixed waits); the level waits evened out to
60 / 30 / 15 / 8 / 3 s; wording follows the behavior ("Random bell frequency" / "Average
wait time" vs "Bell frequency" / "Wait time"); a new Manual; a slider prototype for Bell
frequency in `resources/bells.html` (tab "Slider", not in the app).

**v26.10.22b changes:** Settings explains Bell frequency in a table (level glyphs → mean
silence between bells); the end bell is selectable (Long / Warm / Bright, always three
strikes) with a Test button; every strike audible for under 18 s is dropped from sessions
(`MIN_RING`).

**Version:** v26.12.26a (format `vYY.MM.DD` — year.month.day; bump on every change, in
lockstep across `index.html`, `sw.js` `VERSION`, `js/app.js` `APP_VERSION` and this file).

---

## Files

| File | Role |
|---|---|
| `index.html` | App shell, all markup, PWA meta tags |
| `css/styles.css` | Zen skin (sumi / kinari / gold / shu), ensō hero, breathing animation, responsive layout |
| `js/app.js` | Everything: audio engine, timer, bell scheduler, UI, PWA logic |
| `sw.js` | Service worker: cache-first shell, streaming audio |
| `manifest.json` | PWA manifest (standalone, amber theme) |
| `icons/` | App icon: the brushed gold ensō centred on a 10:10 clock; PNG (192, 512, 180, maskable 512) + SVG |
| `fonts/` | Self-hosted Latin subsets: Shippori Mincho 700, Zen Maru Gothic 500/700 + their OFL licences |
| `resources/` | Audio files |

---

## State Machine

The app has one global `state` variable with four values:

```
idle ──[Begin]──► playing ──[Pause]──► paused ──[Resume]──► playing
                    │                                         │
              [timer ends]                              [timer ends]
                    │                                         │
                    ▼                                         ▼
                finishing ──[fade complete]──► idle
```

- `idle` — no session running; UI shows selected duration
- `playing` — rAF loop ticking, bells scheduled on the audio clock
- `paused` — rAF stopped, pending strikes dropped, the sounding one faded over 2 s
- `finishing` — session timer hit 0; the end bells are ringing; the UI resets 3.5 s later

State transitions happen in: `startSession`, `pauseSession`, `resumeSession`, `stopSession` and `onSessionEnd`.

---

## Audio Engine

All audio goes through one Web Audio graph; every scheduled strike has its own gain stage
(see "Scheduled sources" below):

```
random strike ──► AudioBufferSource (playbackRate) ──► own GainNode (loudness match) ──► destination
end chime ×5  ──► AudioBufferSource (rate 1)       ──► own GainNode (same match)     ──► destination
end sentinel  ──► AudioBufferSource ──► own GainNode (0, silent) ─────────────────────► destination
keep-alive 25 Hz ──► AudioBufferSource (loop) ───────────────────────────────────────► destination
keep-alive <audio> (blob: WAV, plays outside the graph)
```

There is no soundtrack, no media-element source and no session fade any more (v26.10.22).
All fades are Web Audio gain ramps — never `setInterval` or CSS transitions.

`ensureAudio()` creates the context lazily (first call only, at init) and starts
`loadRandomBells()`, which decodes both bells — the end bell is one of them.

**Important:** read `gain.value` *before* `cancelScheduledValues()` — cancelling drops the
ramp in progress, and the value then reverts to the ramp's start, not where it had got to.
`releaseSources` does it in that order.

### Lock-screen scheduling (critical)

`requestAnimationFrame` and `setTimeout` are frozen by the OS while the phone is
locked or the tab is backgrounded. The **Web Audio hardware clock keeps running**
(as long as the context is not suspended). Therefore every audio event that must
fire while the screen is off is placed on the audio clock at session start, not
triggered by a JS timer:

- **Five end bells** (`scheduleChime`) — ONE bell, `RANDOM_BELLS[CHIME_BELL]`, the G3
  `bell-4-g3` (20 s, "Bright"), rung FIVE times (v26.11.05a; three before). Picked by ear
  in v26.10.22c from three candidates a v26.10.22b Settings section let the user try (C3
  `bell-2-c3` 28 s, the v26.10.22 default — retired in v26.11.05a, see Sounds; C3 −27¢
  `bell-1-c3-flat` 22 s); that section, its Test button and the `meditation-end-bell` key
  are gone again. All three were scanned for tones that are not partials of the bell (the
  old chime's fault): bell-1's flagged 246 / 680 Hz events are beating partials present
  from the first second, the others have none. Played as recorded (rate 1) at its
  loudness-matched gain, struck at `end`, `end+0.4` … `end+1.6` (`END_BELL_OFFSETS`). Each
  strike after the first damps the previous one to 0 over `CHIME_DAMP` (25 ms) landing
  exactly on the new onset, and stops it there: one bell rung again from the start, never
  five copies stacked, so no headroom stage is needed.
  Before v26.10.22 the chime was `resources/Single bowl sound.mp3` ×3 overlapping through a
  0.55 headroom gain; that file has a stray partial (~474 Hz) jumping in by +35 dB at
  24.3 s, which was the "beep" after the bell. The file is no longer referenced.
- **Random strikes** — one buffer source per strike of the sampled plan.

`scheduleAudioFrom(remainingMs)` (re)builds this entire schedule from
`audioCtx.currentTime`. It is called by `startSession`, `resumeSession` and
`resyncRunningSession` (a late decode, a bell frequency / Bell behavior / duration change).
The end bells land at `t0 + remaining`, unless a bell that is sounding right now would still
be ringing then: `clearTheEnding()` fades that one bell (its own gain, `ENDING_FADE` = 2 s,
shortest `MIN_ENDING_FADE` = 0.35 s) into a `ENDING_TAIL` (0.25 s) gap and moves the end
bells after it — never a cut, never the end bells over a ringing bell.

### Scheduled sources and the no-cut rule

`scheduledSources[]` holds every buffer source scheduled ahead. Each carries its own gain
stage (`src.__g`), start time (`src.__when`) and natural end (`src.__end`), set by
`scheduleBuffer()`:

- `dropPendingSources()` — stops only sources that have not started (silent, so no click)
  and keeps the sounding ones. Used by `resyncRunningSession` (late decode): a bell that is
  already ringing keeps ringing, and `scheduleAudioFrom` skips plan events in the past so
  it is not struck twice. Also used by every mid-session change (frequency, behavior,
  duration).
- `releaseSources()` — the same, then ramps each sounding source's own gain to 0.001 over
  `PAUSE_FADE_OUT` (2 s, exponential) and `stop()`s it at the end of the ramp on the audio
  clock. Used by pause, stop (including a paused session shortened past its own end, which
  goes through `stopSession`) and Begin (the previous session's ~22 s end bells may still be
  ringing).
- `clearScheduledSources()` — hard stop. Only the X (`shutdownApp`) uses it; the context is
  closed straight after anyway.

**No sound is ever hard-cut** (the X, and the chime's own 25 ms damp between its five
strikes, excepted). Every audio path and every stop path:

| Stop path | Random strike / end chime | Keep-alives |
|---|---|---|
| Pause (button, lock screen) | `releaseSources` 2 s | stopped after the fade |
| Stop / Reset, a paused session shortened past its end | `releaseSources` 2 s | stopped (inaudible 25 Hz) |
| Bell frequency, Bell behavior or duration change | `dropPendingSources` — ringing one untouched, the rest re-sampled and re-laid | untouched |
| Duration shortened to the moment of a ringing bell | that one bell faded into the end bells (`clearTheEnding`) | untouched |
| Begin while the last session still sounds | `releaseSources` 2 s | restarted |
| Session end | last bell rings out → 3 s gap → five end bells ring out | released by the sentinel after the last one |
| Late decode of the bells | `dropPendingSources` — ringing one untouched | untouched |
| Update reload | only when idle AND after `quietAt` | (same) |
| X close | hard stop + `ctx.close()` — deliberate | released |

Peaks: bells × their loudness gain are ≤ 0.46 FS (measured on the decoded buffers: C3 −27¢
0.41, G3 0.46; the C3 that had the highest twin, 0.49, is retired), and strikes never
overlap by construction. The only overlap is a released (fading, ≤ −6 dB within 0.2 s) bell
under a fresh strike after an immediate Stop → Begin, and a bell fading into the end bells
in the "shortened at the last moment" row above.

**Keeping the context awake.** Two layers that do *different* jobs — both always run
during a session (`startSilentKeepAlive()` used to be interval-only, which is a large
part of why the end bell went missing):

- `startKeepAlive()` loops a faint **25 Hz Web Audio tone at amplitude 0.002**. Its job
  is to clear Chrome's audibility gate — an exact constant, mean-square power
  ≥ `-72.24719896` dBFS (RMS ≥ 2⁻¹²), in `services/audio/output_stream.cc`. Ours sits
  at −57 dBFS, 15 dB clear. Passing that gate is what stops Chrome throttling timers
  and **freezing the page**; a frozen page's AudioContext stops too, and every
  pre-scheduled bell dies with it. It must never be digital silence.
- `startSilentKeepAlive()` loops a real `<audio>` element carrying the same faint tone
  from a generated 10-second WAV `Blob` (served as a `blob:` URL because the CSP
  permits `blob:` but not `data:` media). Its job is the **platform audio session**.
  On iOS, WebKit suspends the AudioContext whenever no media element is playing. On
  **Android 17** (stable 2026-06-16) background audio without a foreground service is
  *silently muted*, and Chrome only runs its `mediaPlayback` foreground service while a
  media notification is showing — which requires a real media element **longer than
  5 seconds**. A bare AudioContext is `kAmbient` and is explicitly ignored for Android
  audio focus. The 10 s clip length is therefore load-bearing. It is the app's only media
  element.

Both keep-alives are torn down on pause, stop and end, and the AudioContext is suspended
once the 2 s fade has landed (`restAudioAfterFade()`), so a long pause does not hold the
phone awake.

**Another app always wins** (v26.12.26a). When another app starts playing or a call comes in,
the OS pauses the silent element. Never answer with `play()`: it takes the audio focus back
and stops the other app (older builds did so after 400 ms). The session runs on and the
bells mix over the other app through Web Audio, which claims no focus. Chrome resumes the
element by itself after a call.

**Recovering a suspended context.** `audioCtx.onstatechange` resumes the context if the
OS suspends it (audio focus lost to a call or a notification), and a `visibilitychange`
handler does the same on return to the foreground. The Page Lifecycle `resume` event
only fires after an actual *freeze* — it does not fire on a plain suspend — so without
these a single interruption silently ended the session in total silence. This was the
concrete cause of "turning off the screen doesn't bring the final sound".

**`navigator.audioSession.type = 'playback'`** is set when available (Safari 16.4+).
WebKit's `shouldOverrideBackgroundPlaybackRestriction()` returns true *only* for that
session type, so it is the one lever that makes backgrounded playback work on iPhone.

**Ending the session is also on the audio clock.** `tick()` (the rAF loop) only updates
the visible countdown and disables the play button during the fade-out. While the screen
is off it does not run at all — so `onSessionEnd()` does not run either, and the old
build kept the keep-alive, the soundtrack element and the whole graph alive until the
user next picked the phone up. `scheduleAudioFrom()` now also schedules a silent
one-frame **end sentinel** after the chime; its `onended` calls `releaseAudioHold()`,
which stops both keep-alives and suspends the context. `onSessionEnd()` calls the same
function when the screen comes back — it is idempotent.

**The bells are decoded at page load, not at session start.** `ensureAudio()` runs during
init and starts `loadRandomBells()`, so Begin strikes at once and the end chime is ready.
The bells are **precached by the service worker**: they are the whole session, and one of
them is the end chime. A session begun before the decode lands shows "loading bells…" and
is re-laid (plan and chime) by `loadRandomBells` once it does. A failed load retries
quietly (1, 2, 4 s), then says so in the status line.

`bgFadeTimeout` stops the keep-alives once a pause's 2 s fade has landed. It is cleared on
resume, stop and Begin.

There are no session fades (v26.10.22 removed `fadeTrackOut`, `scaledFades` and the
"Fading out…" button state with the soundtrack): the bells ARE the session.

---

## Sounds

The Soundtrack (`type: 'loop'`, `resources/bowls long interval.mp3`, ~44 MB) was removed in
v26.10.22; random bells are the only sound and there is no Sound selector. The fixed
1-minute interval bell was retired in v26.10.14. Both are in git history (v26.10.12b and
v26.10.13).

### Random bells

The study behind them lives in `resources/bells.html`'s "Tuned 3" tab and
`resources/sources.md`. Two denoised, loudness-matched bell recordings
(`resources/random/*.flac`, lossless, ~2.5 MB total, precached best-effort into the audio
cache) — G3 −27¢ and C4 were retired as the palette's two shortest tails (v26.10.17), the
plain C3 in v26.11.05a (see below). No media element plays; every strike is a decoded
`AudioBufferSourceNode` whose `playbackRate` pitches it across ±3 semitones, with its own
gain stage carrying the loudness match.

- **The C3 was removed because it is CUT, not because it is short (v26.11.05a).**
  `bell-2-c3` stops dead while it is still ringing clearly: measured on the recording, its
  last 0.5 s sits at −39 dB and its last 10 ms at −126 dB below its own peak, i.e. the tone
  is truncated to digital silence in the final 25 ms. In a session that reads as a bell that
  ends abruptly; the other two fade out at −77 and −86 dB instead. Every pitch variant of
  the file inherits the cut (and the high ones are shorter as well), so the whole bell left
  the palette — and the precache, and (via `RETIRED_AUDIO`) phones that had cached it. The
  files stay on disk in `resources/random/` until a re-cut is approved. The end bell is
  still the G3, so `CHIME_BELL` is now `1`.
- **Pitch changes length too.** `playbackRate` resamples, so a strike at +n semitones also
  lasts 2^(−n/12) as long: the top of the window holds the shortest strikes. Any strike
  audible (ring40 / rate) for under `MIN_RING` = 18 s reads as a bell that ends early and
  is never struck (v26.10.22b; v26.10.22 dropped only G3 +3): G3 +1 / +2 / +3 (17.7, 16.7,
  15.7 s) and C3 −27¢ +3 (17.4 s). 10 strikes remain (v26.11.05a; 17 while the C3 was in);
  the shortest is C3 −27¢ +2 (18.4 s), the longest C3 −27¢ −3 (24.6 s).

- **Codec fallback (v26.10.14).** WebKit's `decodeAudioData` (AudioFileReaderCocoa.mm)
  maps FLAC to `audio/flac` and decodes it through AVFoundation, so iOS 11+ *should*
  decode it — unverified on a device. `loadRandomBell()` therefore tries `.flac`, and on a
  **decode** failure (not a network one) switches `randomCodec` to `'mp3'` for the page's
  life and loads the 320 kbps twins (`resources/random/*.mp3`, ~1.7 MB, same mean/peak
  level to 0.1 dB, ~−85 dB codec noise floor — 50 dB under the recordings' own hiss). The
  first bell is the probe, so a FLAC-less engine fetches one FLAC, not two. The twins are
  not precached; the page stores them in the audio cache itself on fallback (a first-visit
  fetch is not yet controlled by the worker). `RANDOM_BELLS[].file` has no extension.
- `loadRandomBells()` has an in-flight guard (`randomLoading`; init and Begin both ask)
  and drops its result if the app was closed meanwhile. A failure says so in the status
  line in every state; the next Begin retries.

- **The whole session is sampled instantly at start** (`sampleRandomPlan`): a strike at
  t = 0, then waits = ring-out + 8 s floor + a truncated-exponential draw (mean 8 s, hard
  cap 56 s = 2 × the longest audible ring), and never the same bell at the same pitch
  twice in a row (`pickRandomBell`). **The wait clock starts when the bell crosses its
  audible threshold (`ring40`) — not when its file ends**: the silent tail (bell_001
  carries ~1.3 s of it) is never counted as waiting time, and no sound is ever cut —
  every strike plays its full buffer to its natural end.
- **The ending is protected by the sample, not by a fade.** Nothing may collide with the
  last 3 s: the final bell is pulled in / dropped so it rings out, a 3 s gap follows, then
  the five end bells (`END_BELL_OFFSETS`) ring at the nominal end. The pulled-in
  final bell is the one place the 8 s floor does not hold: it may follow the previous
  ring-out by as little as 1 s (`tFit >= prev.t + prev.ring + 1`, the study's "squeeze"
  rule, same in bells.html). There are no start/end fades — the bells ARE the session.
- **The opening strike must fit too** (v26.10.14): `sampleRandomPlan` opens with a bell
  whose ring ends before D − 3 s, or with none. Every full session (≥ 1 min) fits any bell;
  this matters for a late-decode remainder, which used to be able to strike a bell that
  rang straight over the end bells.
- **Pause/stop never cut a ringing bell**: `releaseSources()` drops strikes that have not
  started and fades the sounding one (or the end bells) on its own gain over 2 s, stopping
  it when the fade lands. Resume re-schedules the remaining plan (`scheduleAudioFrom` skips
  events already past; a bell interrupted mid-ring is not restarted).
- A late decode re-samples the remainder of the session (translated so a strike lands
  immediately — or at resume, if paused — so the session never opens in silence waiting
  for a download) and re-lays it via `resyncRunningSession`, which leaves anything
  already sounding alone.
- The last-used duration (preset or custom) and bell frequency come back on open
  (`localStorage`: `meditation-duration`, `meditation-bell-frequency`).
- **Bell frequency (v26.10.22; was "Random bells amount" in Settings, v26.10.15).** Six
  levels on the Meditate page's slider (`BELL_LEVELS`). Each has a nominal `wait`: 60 / 30 / 15 /
  8 / 3 s (v26.10.22c; they were ≈ 80 / 36 / 15 / 6 / 2 s, which read as exponential).
  A stored pre-v26.10.22 amount is migrated once to level + 1. "Wait" is always measured
  from one bell's audible ring-out (ring40) to the next strike; bells never overlap.
- **Bell behavior (Settings, v26.10.22c): Random (default) or Fixed** (`bellMode`,
  `meditation-bell-mode`). The bell and its pitch are random in both; only the timing
  differs.
  - *Random*: a wait is `floor` + a truncated-exponential draw (mean `mean`), capped by
    `maxgap`, with floor/mean tuned so the measured mean equals `wait`. Sampler, 3000 ×
    15 min:

    | Level | Button | wait | floor | mean | maxgap | `minGap`† | measured mean | strikes / 15 min |
    |---|---|---|---|---|---|---|---|---|
    | 0 | cross | — | — | — | — | — | — | 0 (end bells only) |
    | 1 | one bell | 60 s | 30 s | 32 s | 200 s | 15 s | 59.4 s | 12 |
    | 2 | two bells | 30 s | 15 s | 16 s | 100 s | 8 s | 29.9 s | 18 |
    | 3 default | three bells | 15 s | 8 s | 8 s | 56 s | 1 s | 15.1 s | 25 |
    | 4 | four bells | 8 s | 4 s | 4.3 s | 44 s | 1 s | 8.3 s | 31 |
    | 5 | five bells | 3 s | 1 s | 2 s | 36 s | 1 s | 3.3 s | 37 |

    † the least the pulled-in final bell may follow the previous ring-out (the ending rule
    above). The strike count barely rises at the top because the ~18–25 s ring, not the
    wait, fills the session. (Re-measured at v26.11.05a with the two-bell palette; the
    counts are up from 11 / 17 / 23 / 28 / 33 because the retired C3 had the longest
    rings. The means still land on the level's nominal wait, which is what floor / mean
    were tuned for.)
  - *Fixed*: every wait is exactly `wait` (tested: zero error). The ending is NOT pulled in
    or shifted: a bell is struck only if it rings out before D − 3 s; otherwise the session
    waits in silence (up to one wait + one ring) for the five end bells — never a bell over
    them (tested over 300–1500 s sessions, every level).
  - `sampleRandomPlan(durSec, amt, after, mode)` takes level and mode (defaults:
    `bellLevel`, `bellMode`).
  - Wording follows the mode: the Meditate label reads "Random bell frequency" (Random) or
    "Bell frequency" (Fixed); the Settings table's wait column reads "Average wait time" or
    "Wait time".
- **A change applies at once, and never interrupts the session** (`setBellLevel`,
  `setBellMode`, `setSelectedDuration` → `retimeSession` → `resampleRunningPlan`). Strikes
  that already rang stay in the plan; the rest is re-sampled from the last strike under the
  new setting (`after`, its time relative to now; a wait already over strikes now), and a
  playing session is re-laid via `resyncRunningSession`, so a bell that is ringing rings out
  in full and the end bells are kept. Paused, only the plan changes; resume lays it. The
  re-sample is always against the CURRENT deadline, so the ending rule holds after any
  change — including a duration change (which only moves `sessionDurationMs` first).
  Measured over 5000 randomised mid-session re-samples: no strike is ever re-struck, none
  overlaps the next one, and none rings over the protected last 3 s.
- **A duration change mid-session re-times the session, it does not stop it** (v26.11.05a;
  before, any duration tap went through `stopSession`). The elapsed time is untouched; the
  clock, the ring (`setEnsoProgress`), the label under the clock and the lock-screen
  position (`updateMediaPosition`, which reads the live clock) follow at once, and the end
  bells move to the new end because the rest of the session is re-sampled for it. A new end
  that is already in the past ends the session there: while playing the end bells ring
  immediately (after `clearTheEnding` has faded whatever was sounding into them); while
  paused there is no audio to ring, so the session stops. Picking a duration during
  `finishing` only stores it for the next session — the end bells are left alone.

---

## Timer

`requestAnimationFrame` loop (`tick(now)`). Each frame computes:
```
elapsed = elapsedMs + (now - startTimestamp)
remaining = sessionDurationMs - elapsed
```

`elapsedMs` accumulates across pauses. On pause: `elapsedMs += performance.now() - startTimestamp`. On resume: `startTimestamp = performance.now()`.

`elapsedNow()` is the same expression for the rest of the app (a bell frequency change, a
duration change, the lock-screen position), so all of them agree with the visible clock.

A duration change mid-session (`retimeSession`) rewrites `sessionDurationMs` and leaves the
elapsed time alone, so `remaining` — and with it the clock, the ensō and the end bells —
moves at once, on the same session.

The rAF loop is cancelled with `cancelAnimationFrame(rafId)` on pause, stop, and session end. It drives the **display only** — the audio schedule is independent (see Lock-screen scheduling above), so a frozen rAF loop never affects whether the session ends or the bells ring.

---

## PWA install / update / version

This mirrors the SoundAnnoyer app so both behave the same. Three footer controls plus a
tappable version label:

- **Install app** — a *smart* button. If the browser queued a `beforeinstallprompt`
  (Android / desktop) it fires the native install dialog. Otherwise (iPhone Safari,
  which never fires it) it opens an **install-instructions modal** with platform steps
  (`installSteps()` detects iOS / Android / desktop). When the app is already running
  standalone the button shows "✓ Installed" and is disabled. `isStandalone()` =
  `matchMedia('(display-mode: standalone)')` `||` `navigator.standalone` (no localStorage
  flag — viewing in a browser correctly still offers install).
  The note above the button states the requirement in plain words, `INSTALL_REQUIREMENT` +
  the browser-specific advice from `installAdvice()`, in one box: "For offline use,
  install with Chrome on Android or Safari on iOS." then '✓ You are in Chrome. Tap
  Install.' / the Share-sheet steps / 'open the page in Chrome'. Only Chrome (and Samsung
  Internet) can mint a real Android WebAPK, so the requirement is stated up front rather
  than implied. Inside the installed app the note is hidden; on the Meditate tab only the
  *wrong browser* advice appears, as a banner.
- **Update** and the **tappable version** both call `runUpdate()` — the manual jump to
  the newest build. It escalates gently: probe real connectivity → hand over an already
  waiting worker → `reg.update()` → and only if the page's `APP_VERSION` still disagrees
  with the worker's `VERSION`, wipe *this app's* caches and re-register. **Offline-safe:
  do not remove this guard** — wiping caches with no network bricks the app. The probe
  fetches an actual byte rather than trusting `navigator.onLine`, which reports `true`
  on a captive portal or a dead uplink.
- **Delete app** — `deleteApp()` reuses `shutdownApp()`'s teardown (releasing every audio
  resource) but skips its close screen via the `deleting` flag, then unregisters this
  app's worker (scope-filtered), deletes every `meditation-timer-*` cache, its
  localStorage keys (`DELETE_KEYS` — every key in the table below plus the install and
  drift flags; the sound/duration keys were missing until v26.10.14) and any IndexedDB,
  and shows a "deleted" screen. Prefix-scoped,
  because Cache Storage and localStorage are per ORIGIN and this site hosts several apps.
  It never reloads (a reload would reinstall); removing the home-screen icon is the OS's
  to do, which no web page can automate.
- **Offline is part of Install** (v26.10.15: one button, no separate Offline section). An
  installed copy is only worth having if it works without a connection. The worker
  precaches the shell and the two bells (~3 MB) best-effort; `#install-btn` also runs
  `saveOffline()`, which re-fetches any bell that precache missed (progress "Saving for
  offline… n of 2" in `#install-status`), **and** runs the install flow (native prompt, or
  the steps modal); inside the installed app the same button reads "Save for offline ·
  3 MB" until every bell is cached, then "✓ Installed" with "Works offline." (disabled).
  `audioSaved` comes from `isAudioCached()`, which checks **this app's own audio cache**
  for the actual bell URLs (`OFFLINE_AUDIO`) — an old "is any `.mp3` cached on the
  origin?" check was fooled by SoundAnnoyer's twelve. Until v26.10.22 this button saved
  the 44 MB soundtrack.
- **Check for updates** and the tappable version sit in the same "App" section.

**Android Chrome:** native prompt + `appinstalled` + `display: standalone` + Media Session.
**iOS Safari:** no `beforeinstallprompt`, so Install opens the Add-to-Home-Screen steps;
standalone detected via `navigator.standalone`; no lock-screen media controls.

---

## Service Worker (`sw.js`)

Cache name includes `VERSION` constant — bump it to force cache invalidation after any file change.

**App shell** (HTML, CSS, JS, manifest, icons): pre-cached on the install event via `PRECACHE`, then served **cache-first** (`serveShell`) so the installed app boots and runs with zero network. On a cache miss it fetches and caches; uncached navigations fall back to `./index.html`.

### Caches

Two caches, and the split matters:

- `meditation-timer-<VERSION>` — the shell. Version-keyed, replaced wholesale on every
  bump, so index.html / app.js / styles.css always come from one deploy and cannot skew.
- `meditation-timer-audio` — the three FLAC bells and the MP3 twins (only on an engine
  that fell back). **Unversioned and never evicted as a whole**, so a version bump does
  not re-fetch the bells. On activate the worker deletes only `RETIRED_AUDIO` from it —
  the ~44 MB soundtrack and the old `Single bowl sound.mp3` chime (v26.10.22), so phones
  that had saved the soundtrack get the space back.

`caches.keys()` is per **origin**, not per app, and this site hosts several. Every
deletion — `activate`, `hardReset()`, anywhere — is prefix-scoped *and* skips the audio
cache. The same applies to anything that *reads* the origin's storage: `isAudioCached()`
checks the specific bell files in our own audio cache, never "is any audio cached
anywhere?", which SoundAnnoyer's twelve sounds once answered for it.

**Precaching uses `cache: 'reload'`.** A plain `addAll()` fetches through the browser's HTTP cache, and GitHub Pages serves everything `Cache-Control: max-age=600` — so a worker installing within ten minutes of a deploy could bake *old* bytes into the *new* version's cache and, because cache-first never revalidates, pin the app to a stale build under a fresh version number permanently. This was the real cause of "I open it and get the old version".

**Old-cache eviction is prefix-scoped** to `meditation-timer-`. `caches.keys()` is per-origin and this site hosts several apps; the old unscoped filter deleted SoundAnnoyer's cache on every update here, and SoundAnnoyer's returned the favour by deleting the 44 MB soundtrack the user had explicitly downloaded.

**The bells (~2.5 MB FLAC) ARE precached** — into the *audio* cache, best-effort, and only if not already there. Keeping them out of the atomic shell `addAll` means a flaky connection can't block a shell update; keeping them out of the versioned cache means they aren't re-downloaded on every bump. See the audio-engine section for why they must be offline at all.

**Freshness / auto-update:** comes from the SW lifecycle, not a per-launch network hit. The SW deliberately does **not** call `skipWaiting()` on install: the shell is cache-first, so a worker that activates mid-session would serve new JS/CSS to a page running the old code. Instead the new worker waits, and `app.js` sends it `SKIP_WAITING` (`applyUpdateIfSafe`) once `state === 'idle'` **and** `performance.now() >= quietAt` — from session stop, session end, and on becoming visible — after which `controllerchange` reloads unconditionally. `quietAt` is when the last sound has finished: stop + 2.6 s, or the nominal end + `endBellTail()` (~23 s). Before v26.10.14 a waiting update reloaded ~7 s after the session end and cut the old ~40 s end chime. The previous build had this backwards: it let the worker take over immediately and deferred the *reload*, which was then simply dropped, so an update arriving during a session never landed at all.

`app.js` registers with `updateViaCache:'none'` and re-checks on load, on foreground and on `online`, throttled to once a minute. It also compares its own `APP_VERSION` against the worker's `VERSION` and self-heals a mismatch once per browsing session.

**Audio (.mp3 / .flac)**: strategy for anything not already in the audio cache:
- If cached: serve the full `200` response
- If not cached + range request: pass through to network (native streaming)
- If not cached + full request (a bell decode, the offline save): fetch, cache, return

The `serveAudio` function strips the `Range` header from the cache key so the stored full response matches all subsequent requests regardless of range headers.

---

## localStorage Keys

| Key | Purpose |
|---|---|
| `meditation-custom-min` | Saved custom duration (integer, minutes) |
| `meditation-audio-cached` | `'1'` while every bell is in the audio cache (mirror of `isAudioCached()`, re-derived on every open) |
| `meditation-duration` | Last-used duration in minutes (preset or custom) |
| `meditation-bell-frequency` | Bell frequency level `0` … `5` (default `3`) |
| `meditation-bell-mode` | Bell behavior: `random` (default) \| `fixed` |
| `meditation-end-bell` | Legacy (v26.10.22b only): the end bell choice. Removed at init; in `DELETE_KEYS` |
| `meditation-sound`, `meditation-bells` | Legacy (≤ v26.10.12b): the Sound mode and the 1 … 3 amount. Removed at init after the amount is migrated (+1); still in `DELETE_KEYS` |

---

## Design

Zen / wabi-sabi, researched against Japanese design principles: *kanso* (simplicity,
remove the non-essential), *ma* (active negative space) and the *ensō*, the Zen circle
drawn in one brushstroke, left open for impermanence. The palette comes from the
traditional Japanese colours, lightened where needed for contrast on a phone screen.

| Token | Value | Source colour |
|---|---|---|
| `--bg` | `#151310` | sumi (ink), warm black |
| `--text` | `#efe6d2` | kinari (unbleached silk) |
| `--accent` | `#d9ae68` | kincha / gold leaf |
| `--muted` | `#a79d89` | rikyū-nezumi, lifted (~6.8:1 on bg) |
| `--border` | `#3b352c` | |
| `--shu` | `#d0553a` | shu (vermilion): only the close control and the icon seal |

Background: a radial "lamp over paper" glow high on the page, falling off to ink.

**Type:** *Shippori Mincho* 700 (title, countdown, Begin) gives a brush-serif
voice; *Zen Maru Gothic* 500/700 (all controls and small text) is rounded and legible at
12 px. Both are SIL OFL and self-hosted as Latin subsets (~52 KB total), precached by the
worker, so they work offline and need no third-party request. Mincho digits are
proportional, so `renderClock()` puts each character in a fixed-width cell (`.d` / `.c`).
Otherwise the clock would shift sideways every second.

**Layout (v26.10.12b: everything fits, on every portrait phone).** `html` and `body` are
`overflow: hidden`; `body` is `100svh` — the SMALL viewport height, the screen with every
browser bar showing, so the column can never be taller than the visible area — and `.app`
fills it; the pager is the one flexible child. Every vertical size is a fluid `clamp()` on
`svh` (header, tabs, buttons, labels, gaps), so a short screen scales the whole column
down together instead of only the ring. In the Meditate page the hero
(`.countdown-section`, `container-type: size`) takes whatever height the controls leave
and the ring is sized from that box with container units
(`min(100cqw, 100cqh − 44px, 40svh, 340px)`, countdown `17cqw`), so it shrinks on a short
phone and is capped on a tall one. The 44px is the room the two lines under the ring need
(the caption `.end-note` and the status line, 15px each plus both gaps). Spare height that
the width-limited ring cannot use
goes *above* it (`::before`), so Begin always sits right under the timer. Below Begin:
**Duration**, a 3-column grid (5/10/15, then 20/25/Custom), then **Bell frequency**, a
slider (v26.10.22d; about the height of the two button rows it replaced; verified to fit
at 360×640, 390×844 and 412×915 with no scroll).
Since v26.10.22c Settings (Manual, Bell behavior, the frequency table, App, Delete) fits
360×640, 390×844 and 412×915 without scrolling; the table rows are deliberately tight
(`.freq-table td` padding `clamp(0px, 0.22svh, 4px)`) for the 360×640 case. The Settings page flows top to bottom with the
same fluid gaps — no `space-between`, which used to stretch empty bands between the
sections on a tall phone — so Delete app stays on screen. The panels keep
`overflow-y: auto` purely as a safety net: landscape phones and very large system text
still scroll instead of clipping anything (touch pan verified).

**The caption under the ring (v26.11.05a):** "The session ends with five bells." in muted
text between the ensō and the status line — a caption, not a control, so nobody has to
guess how the session ends (the same reason the old "three bells close the session" hint
existed, and it says five now because five is what rings). It is 15px tall and its height
is taken out of the ring's maximum, so it costs ring size rather than pushing Begin off the
screen; verified at 360×640 (ring 221px), 390×844 (338px) and 412×915 (340px), no scroll,
everything on screen.

**Tabs and paging:** header, then two tabs (`TABS` + `showTab()` in app.js):
**Meditate** (the practice screen above) and **Settings**. The two pages sit side by side
on `.track` inside `.pager`; ONE CSS variable, `--p` on `.app` (0 = Meditate, 1 =
Settings), positions both the track (`translateX(--p × −50%)`) and the tab highlight
(`.tab-pill`, `translateX(--p × (100% + 6px))`), so they can never disagree. A tab tap just
sets `--p` and CSS eases it (0.38 s). **Swipe** (touch/pen only, `enableSwipe()`): while the
finger is down `.app.dragging` turns the easing off and `--p` follows 1:1 (resisting past
either end); on release it commits to the neighbour past 25 % of the width or at > 0.35
px/ms, else springs back. Vertical movement is never claimed (`touch-action: pan-y` on
`.pager` and on each `.panel`, which scrolls on its own), and the lift after a drag is
swallowed so it cannot tap a button. The page that is not showing is `inert` (and
`visibility: hidden` once its slide is done), so it is out of the tab order and the a11y
tree. Arrow keys move between tabs. `prefers-reduced-motion` switches pages without the
slide. A running session keeps running while Settings is open; `reopenApp()` always
returns to Meditate.

**Header and tabs:** the title is left-aligned; the top-right control is a pill reading
"Close app ×" (it is `shutdownApp`). The tabs are one connected, bordered track with a
single highlight pill inside it that slides between the halves (`--p`, see above) — not two
separate buttons.

**Settings, top to bottom:** **Manual** (three short lines, the user's own wording since
v26.10.22c: what the app is, Bell frequency, Close app; keep it short — an earlier version
read as generated filler), **Bell behavior** (Random / Fixed, see Sounds), **Bell
frequency** (a table, `renderLevelTable()`: each level's glyphs and its wait, the column
heading per Bell behavior; no strike counts, by request), **App** (a card with the app icon, name, tappable version and one status line; then the
install note — which always opens with the Chrome-on-Android / Safari-on-iOS requirement —
install + offline as one button, and Check for updates) and **Delete app** at the bottom.
The sections sit at their natural size with fluid gaps; no stretched empty bands. All
in-app copy is deliberately plain and short, with no em dashes. The Meditate tab only
shows the install advice as a banner when this browser cannot install at all.

**Bell frequency (Meditate page, v26.10.22d):** a slider (`#level-slider`, `role="slider"`)
with six points — none, then one to five bells; more bells = a shorter wait between strikes
(`BELL_LEVELS`, table above). It replaced six buttons; the user picked it from the
prototype in `resources/bells.html` → "Slider", with "On release" snapping.

- Above the track: the level's bells (`#level-glyphs`, a cross for none), which *pop*
  (260 ms scale-in) whenever the level shown changes, and its wait on the right in muted
  text ("Average wait 15 s" / "Wait 15 s" per Bell behavior, or "No bells, only the end
  bell"). Under the track: each point's wait in light gray (✕, 60 s … 3 s), the current
  one brighter. Points up to the current one are lit gold.
- The default point (`DEFAULT_LEVEL`, 15 s) carries a thin vertical line through the track
  (`.freq-default`, muted, under its dot and the thumb; v26.10.22e).
- Dragging: the thumb follows the pointer continuously and the readout previews the
  nearest level; nothing is committed. On release the thumb glides (240 ms, slight
  overshoot easing, `.anim`) to the nearest point and `setBellLevel` commits it — so a
  drag across five levels re-samples a running session once, not five times (tested). A
  tap jumps to the nearest point; arrow keys / Home / End step; a cancelled pointer goes
  back to the committed level.
- `touch-action: none` on the slider, and the pager's swipe handler ignores pointers that
  start on it, so dragging it never swipes to Settings (tested with real touch events).
- `buildLevelSlider()` adds the points, ticks and handlers once at init; `renderLevels()`
  repaints label, readout and thumb (it skips the thumb mid-drag). Reduced motion turns
  off the pop and the glide. Stored as `meditation-bell-frequency`.

**Ensō hero / progress:** the brushstroke path (generated, identical to the icon) is inline
in `index.html` and drawn twice: a faint ghost, and the gold ink masked by `#enso-arc`.
`setEnsoProgress()` sets the mask's `stroke-dashoffset` once a second (with a 1 s linear
CSS transition), so the ink fades along the stroke as time passes and the dry-brush tail
goes last. Starting a session changes nothing on screen, and stop/end sweeps the circle
back in over 1.4 s.

**Running animation:** `setPlayBtn()` also sets `body.running` / `body.paused`. While running,
the ensō and a soft glow behind it *breathe* (10 s cycle, about six breaths a minute).
It animates transform/opacity only (compositor, zero cost when hidden). Paused holds and
dims it. `prefers-reduced-motion` disables the breathing and the ring transition.

**Icon (tidied v26.10.15):** the brushed gold ensō — the same stroke as the in-app
progress ring — around a clock reading 10:10, on sumi ink. The stroke is *translated* so
its least-squares-fitted centre (48.59, 49.02 in its own coordinates) lands exactly on the
hands' pivot at (50, 50) and scaled 1.08; before, the ring was centred ~1.5 units away
from the pivot, which read as "not aligned". The vermilion hanko seal and the 12 o'clock
index dot are gone; the hands are slightly bolder. The ring's outer edge is at radius
35.3, inside the 40-unit maskable safe radius. The maskable and iOS 180 px PNGs are the
same artwork full-bleed (no rounded corners; iOS rounds it); 192 / 512 keep the rounded
square on transparency. All four PNGs are rendered from `icon.svg` (headless Chrome
screenshot of the SVG at the target size). Bump the `?v=` query on the icon links in
`index.html` and `manifest.json` when the artwork changes, or phones keep the old one.

---

## Close button (X, top right)

`shutdownApp()`, the same contract as poltergeist.exe's X. A web page cannot terminate
its own OS process, so the X releases everything the app holds: rAF loop and timers,
every scheduled bell, both keep-alives, the Media Session handlers and metadata, the
keep-alive `<audio>` element (paused **and** `src` removed, so its media buffer goes), the
keep-alive `blob:` URL, the decoded bells (`randomBuffers`), and
finally `audioCtx.close()` (not `suspend()`: close is what hands the device back and drops
the partial wakelock). `navigator.audioSession.type` goes back to `'auto'`. Then
`window.close()`, which works for an installed app window and is ignored in a plain tab.
In that case a "Closed" screen explains it and offers **Open again** (`reopenApp()`), which
rebuilds the graph through `ensureAudio()`.

`closing` gates `applyUpdateIfSafe()` (a queued update must not reload a closed app) and
`loadRandomBells()`: a bell load captures the context it started on and stops, retries included,
once that is no longer `audioCtx`. Otherwise a load still in flight would decode into a
dead context and refill the memory the X just released.

---

## Audio Files

| File | Duration | Type |
|---|---|---|
| `resources/random/bell-1-c3-flat.flac` … `bell-4-g3.flac` (2 shipped files: bells 1 and 4) | ~2.5 MB total, 20–22 s, 48 kHz/24-bit stereo | the random bells — denoised recordings (spectral subtraction, see `resources/sources.md`); names carry the bell and pitch. G3 −27¢ and C4 retired in v26.10.17 (the palette's two shortest tails — see the study's "Tuned 3" tab); `bell-2-c3` retired in v26.11.05a (it ends on a hard cut at −45 dB, see Sounds). `bell-4-g3` is also the end bell (v26.10.22) |
| `resources/random/bell-2-c3.flac` / `.mp3` | 1.55 MB / 1.1 MB, 28 s | **not shipped since v26.11.05a** (the plain C3, retired for its abrupt end). Kept on disk until a re-cut is approved; evicted from the audio cache by `sw.js` `RETIRED_AUDIO` |
| `resources/bowls long interval.mp3` | ~44 MB, ~1 hr | **unused since v26.10.22** (the removed Soundtrack). Kept on disk until deletion is approved |
| `resources/Single bowl sound.mp3` | ~1.5 MB, ~39 s | **unused since v26.10.22** (the old end chime; stray ~474 Hz tone at 24.3 s). Kept on disk until deletion is approved |
| `resources/random/*.mp3` (3 twins) | ~2.7 MB total | FLAC-less fallback: `ffmpeg -i x.flac -map_metadata -1 -c:a libmp3lame -b:a 320k x.mp3` (48 kHz kept; mean/peak identical to the FLAC within 0.1 dB). Re-encode them whenever a FLAC changes. |

All files have metadata stripped (`-map_metadata -1`; for MP3 sources with `-c:a copy`).

---

## Adding a New Bell

1. Denoise and loudness-match it as in `resources/sources.md`; drop the FLAC (and its
   320 kbps MP3 twin) into `resources/random/` with metadata stripped. **Check the tail
   before it ships**: measure the last 0.5 s and the last 10 ms against the file's own peak
   (the retired C3 failed exactly here — see Sounds). A bell that stops above ~−60 dB is
   heard as an abrupt end and must be re-cut or faded out, not shipped.
2. Add an entry to `RANDOM_BELLS` in `js/app.js` (`label`, `file` without extension,
   measured `ring40`/`ring50`, `gain`) and the FLAC to `RANDOM_BELLS` in `sw.js`.
   `CHIME_BELL` refers to a bell by index: keep it pointing at the G3 (index 1 since
   v26.11.05a — it follows the list, so re-check it whenever the palette changes).
3. Bump the version in all four places (see the top of this file).
