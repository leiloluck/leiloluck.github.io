# Context — poltergeist.exe

> Subpage of **leiloluck.github.io**. Read this before touching any file in this
> folder. It is the source of truth for what this app is and the constraints it
> must respect.

---

## The Objective (verbatim intent from the owner)

A sound app that lets you **toggle a set of prank sounds** — a cat meowing, a dog
barking, a doorbell ringing, knocking on wood/a door, etc. — and then plays them
through a (Bluetooth) speaker at **random intervals** while the phone is **locked
and pocketed**.

The use case: hide a Bluetooth speaker somewhere in a room. Every once in a while,
at an unpredictable interval, the app fires one of the selected sounds. People hear
a meow, look for the cat, find nothing. Silence for a while. Then a knock. They look
again. It is very funny. poltergeist.exe is meant to be the **one and only tool**
needed to pull this off:

1. Open the app.
2. Tap which sounds to activate.
3. Choose how often (interval).
4. Tap **start**.
5. It keeps making sounds at random intervals until you stop it — even with the
   screen off.

---

## Hard Requirements (do not regress these)

These are the explicit asks. Treat them as a checklist.

- [x] **Toggle sounds** — multi-select. **First run arms the Cat only**, not all of them:
      arming everything made the grid read as "all selected" at a glance and hid the fact
      that these are choices. A small **Select all** button sits in the section label; its
      text states what the next tap does, so it reads **Deselect all** only once every
      sound is armed, and it tracks manual taps too. Deselecting all keeps the Cat — the
      app must never be left with nothing armed, or UNLEASH is dead with no visible
      reason.
- [ ] **Random intervals** — not a fixed metronome. The chosen interval is a *base*;
      each actual gap is randomized around it so it feels unpredictable.
- [x] **Interval options** — a **5 second** option (tagged `test`, for checking the rig
      before you hide the speaker), then less frequent presets (**30 s**, **1 min**, …),
      plus a **Custom** option (1–3600 s / 1–360 min) for anything else. The unit control
      renders **both** SEC and MIN with the active one latched. As a lone "MIN" label it
      read as a static unit rather than a switch, and the owner reasonably concluded
      seconds were unsupported — they always were; only the affordance was missing.
- [x] **No immediate repeats** — `pickNextSound()` bans the most recently scheduled
      sounds, as many as it can while still leaving a real choice (`AVOID_RECENT = 2`):
      **1 armed** repeats (there is no alternative); **2 armed** ban the last one, so they
      strictly alternate; **3 or more armed** ban the last two. Beware the boundary: at
      exactly 3 armed sounds banning two leaves a single candidate, so the ORDER becomes a
      fixed rotation (A B C A B C) and only the interval stays random — arm a fourth sound
      for an unpredictable order. `rescheduleFromNow()` rebuilds the history from the hits
      that actually survived, so toggling a sound mid-session cannot ban clips the listener
      never heard.
- [x] **Runs until stopped** — start/stop control; keeps going indefinitely. STOP also
      silences a clip that is *already playing*: entries stay in `scheduled` until their
      `onended` fires, so `clearScheduled()` can still reach them. (They used to be
      dropped one second after their start time, which left up to ten seconds of sound
      coming out of a hidden speaker after you pressed STOP.)
- [x] **Plays on top of whatever is already playing** — starting the prank must not stop
      the music it is meant to hide under; that is the whole reason the volume control is
      a *relative* audio slider. Settings -> **Share the speaker**, on by default. It is a
      toggle rather than unconditional behaviour because on iOS the OS makes mixing and
      locked-screen playback mutually exclusive. See "Share the speaker" below for what
      each side costs, and do not regress it by unconditionally creating the keep-alive
      `<audio>` element or setting MediaSession metadata.
- [x] **Close button (X, top right)** — `shutdownApp()`. No web page can terminate its own
      OS process; there is no such API, and on Android the system alone decides when to
      reclaim a process. So the X does the part that actually matters: stops the queue,
      stops the heartbeat and keep-alive, detaches the Media Session handlers (or the
      lock-screen notification outlives the app), revokes the keep-alive blob, and calls
      `audioCtx.close()` — `close()`, not `suspend()`, because that is what hands the audio
      device back and drops the partial wakelock. Then `window.close()`. Per spec a script
      may only close a window it opened, but an INSTALLED app window qualifies, so this
      genuinely closes a WebAPK and silently does nothing in a plain tab — which the app
      detects and explains rather than looking broken. `audioCtx` is nulled so
      `ensureAudio()` rebuilds if the window survives, and `closing` gates
      `applyUpdateIfSafe()` so a queued update cannot resurrect a closed app.
      **Memory (v26.09.18):** closing a context does *not* free decoded audio, since an
      `AudioBuffer` lives as long as something references it. The X now also drops every
      `sound.buffer`, the primer buffer and both gain nodes, resets
      `navigator.audioSession.type` to `'auto'` (iOS), and clears the preview timer.
      `loadFirstAvailable()` captures the context it started on and stops when that is no
      longer `audioCtx`. Before this, a load still in flight at close threw on the null
      context and walked on through every fallback filename, re-filling the memory the X
      had just released.

- [x] **Changes apply immediately** — arming or disarming a sound, changing the interval
      or toggling chaos timing while running calls `rescheduleFromNow()`, which drops
      every not-yet-started hit and rebuilds the horizon. Without it the queue still held
      up to 30 minutes of hits built from the *old* settings, so a change appeared to do
      nothing at all.
- [ ] **Works while the phone is locked / screen off.** This is the whole point.
      (Literal "phone turned off" = powered down is impossible for any web app;
      this means screen locked / app backgrounded.)
- [ ] **Bluetooth speaker reliability** — BT speakers drop to standby when idle and
      then *clip the start* of the next sound. The app must **wake the speaker**
      before each sound so it plays immediately and in full. See "Audio engine".
- [ ] **Lightweight.**
- [ ] **Works perfectly offline once installed** — no mandatory connection. The
      installed app must boot and run with zero network; when a connection exists it
      updates in the background; offline it keeps working from cache.
- [ ] **Serves the newest version when online** — a deployed change must reach the
      phone (on the next open, or instantly via the Update button). It must never get
      permanently stuck on a stale build.
- [ ] **"Update" button + tappable version** — manual escape hatch that jumps to the
      newest build (online); offline it is a no-op that confirms the cached build.
- [ ] **Installable on Android *and* iPhone** — a real home-screen install. Android /
      desktop use the native prompt; iPhone Safari has no prompt, so the Install button
      shows "Add to Home Screen" steps. Runs standalone + offline once installed.
      **Browser matters:** only Chrome (with Google Mobile Services) and Samsung
      Internet mint a WebAPK — a real Android app package. **Brave produces a shortcut
      instead**, so Android never gives the app its own entry under Settings → Apps and
      there is no per-app battery toggle to set to Unrestricted. Brave is detected and
      the install sheet says so.

      **Which browser can install at all (v26.09.18):** `installAdvice()` in `js/app.js`
      checks the current browser against the ones that can actually produce a real
      install — Chrome or Samsung Internet on Android, Safari/Chrome/Edge/Firefox on
      iOS 16.4+ (not an in-app browser). When the browser is one of the wrong ones (an
      Android browser that only makes a shortcut, an iOS in-app browser, or iOS <
      16.4 outside Safari) a banner appears above the Annoy tab: "Open this page in
      Chrome/Safari to install it for offline use." On a browser that IS right, the same
      logic instead confirms it in the Settings tab, quietly, next to Install. Same
      function (independently copied) in the meditation timer and the Pig Game.
- [ ] **Version number tied to the current date** — format `vYY.MM.DD`
      (e.g. `v26.06.18`, year.month.day). Bump it on every change.
- [ ] **Owner supplies the sound files** as `.mp3`s dropped into `resources/`. The
      app picks them up automatically (see `resources/README.md` for filenames).

---

## How the requirements are met (implementation notes)

### Audio engine — locked-screen + Bluetooth reliability

This is the hard part and mirrors the proven approach in `../meditation-timer/`.

- **Web Audio on the hardware clock.** `setTimeout`/`requestAnimationFrame` are
  throttled or frozen when the screen is off, so they cannot drive playback. Instead
  every upcoming sound is **pre-scheduled ahead of time** on the `AudioContext`
  clock via `source.start(when)`. The Web Audio engine keeps running while locked,
  so scheduled sounds still fire.
- **Rolling schedule horizon.** At start we schedule every hit (with its randomized
  gap and anti-repeat sound pick) out to a horizon (~30 min / capped count). Whenever
  the app gets CPU again (becomes visible, or a foreground heartbeat ticks) we
  *replenish* the horizon. A locked phone therefore keeps annoying people for the
  whole horizon even if JS never wakes; in practice the phone gets touched and the
  horizon is topped up continuously.
  At least the next hit is always queued, even past the horizon (20 min or a long
  custom interval), so the countdown always names it and a locked phone never depends
  on JS waking up to queue it.
- **Keep-alive — two halves, each doing a different job.** Both run for the whole
  session and **neither is optional**:
  1. A **Web Audio 25 Hz tone at amplitude 0.002**. This clears Chrome's audibility
     gate, which is an exact constant: mean-square power ≥ `-72.24719896` dBFS, i.e.
     RMS ≥ 2⁻¹² (`services/audio/output_stream.cc`). Ours sits at −57 dBFS — 15 dB of
     margin — and is inaudible (small speakers can't reproduce 25 Hz at all). Clearing
     that gate is what stops Chrome throttling timers and **freezing the page**; a
     frozen page's AudioContext stops too and every pre-scheduled sound dies with it.
     It must **NOT** be digital silence — v26.06.19 shipped a zero-filled buffer and
     died on lock exactly this way.
  2. A looping **`<audio>` element** carrying the same faint tone, **10 seconds long**.
     Since **Android 17** (stable 2026-06-16) background audio without a foreground
     service is *silently muted*, and Chrome only runs its `mediaPlayback` foreground
     service while it shows a media notification — which requires a real media element
     with a duration **over 5 seconds**. A bare AudioContext is `kAmbient` and is
     explicitly ignored for Android audio focus. So on a current Android this element
     is what keeps the sound audible at all; the Web Audio half is what keeps the page
     unfrozen. The 10 s clip length is load-bearing, not arbitrary.

  Full writeup incl. sources: `knowledge/locked-screen-audio.md`. Waking the speaker
  is still the primer's job — see below.
- **Wake primer.** Bluetooth speakers put the amplifier on standby after a stretch of
  silence (the 25 Hz keep-alive is too faint to count as signal) and take about a
  second to come back, often with a fade-in, so the first part of the next sound is
  lost. Until v26.10.23 the primer was a 0.13 s blip 0.6 s ahead, and on a 10 min
  interval the 0.6 s `kitty-meow.mp3` (loud from its first sample) vanished entirely
  while `knock.mp3` (0.6 s of leading silence, then raps for over a second) got
  through. The primer is now a **sustained 40 Hz tone at 0.01 (-40 dBFS)** that starts
  `PRIMER_LEAD` = 2.5 s before every sound and runs `PRIMER_TAIL` = 0.3 s under its
  onset, with 0.4 s raised-cosine fades, so the speaker is fully awake at the onset
  and is never let back to sleep in between.
  **It must be genuinely inaudible** (owner's requirement: no hum before a sound gives
  the prank away). Hearing at 40 Hz only starts around 51 dB SPL (ISO 226), so even a
  speaker that reproduced 40 Hz flat at full volume (~90 dB SPL for full scale) puts
  this tone below threshold, and portable speakers reproduce 40 Hz far worse than flat.
  To the speaker's electronics it is still plainly non-zero, which is all that waking
  needs. v26.10.23 briefly shipped 70 Hz at 0.05: 14 dB louder, and in a range bigger
  speakers do reproduce, i.e. a faint audible hum. Do not raise either value.
  It is tied to each sound, not a continuous noise floor.
  Immediate sounds (first hit, Play a sound now, test taps) use `immediateLead()`:
  the full 2.6 s only when the speaker may be idle, 0.3 s while one of our sounds is
  playing or ended under `AWAKE_HOLD` = 3 s ago. A primer that has to start late
  enters at a whole period of the sine, so it starts at zero rather than with a click.
- **Anti-auto-off nudges.** Speakers also switch themselves fully OFF after some
  minutes with no audio (the owner's does at 15 min), and an OFF speaker cannot be woken
  by anything. Digital silence counts as no audio, so a "silent sound" would not help:
  `planNudges()` plays the same inaudible primer tone wherever the stretch between wake
  signals (each hit's own primer counts) would exceed `NUDGE_EVERY` = 300 s, planned out
  to the horizon with the hits and stopped with them. Five minutes, not fifteen, so the
  nudge lands well before the shortest common auto-off timers rather than on them.
  `rescheduleFromNow()` and `skipNow()` reset `lastWake` from what really played, so a
  dropped plan cannot leave a longer gap.
- **Media Session API** metadata is set so the OS treats this as active media
  playback (helps keep the session alive and shows on the lock screen). It grants no
  exemption on its own — it is metadata on top of an existing player.
- **Battery.** `new AudioContext({ latencyHint: 'playback' })` is the single biggest
  win: on Android it selects `AAUDIO_PERFORMANCE_MODE_POWER_SAVING` and a ~21 ms
  buffer instead of the raw hardware buffer, cutting device callbacks from 200-500/s
  to ~47/s. Nothing here needs low latency. The countdown runs on
  `requestAnimationFrame` (which the browser stops dead when the page is hidden, so a
  pocketed phone spends nothing on it) rather than the old 1 Hz `setInterval`; the
  schedule top-up is driven by each sound's own `onended` with a 60 s interval only as
  a safety net. What remains — an open audio track holding the CPU out of suspend —
  is the unavoidable price of playing anything at all with the screen off.
- **Context recovery.** `audioCtx.onstatechange` resumes a context the OS suspended
  (audio focus lost to a call or notification), and `visibilitychange` + the Page
  Lifecycle `resume` event top the schedule back up. Without this a single interruption
  silently ended the session.
- **Another app always wins** (v26.12.26a). With Share the speaker off, the OS pauses the
  keep-alive element when another app plays or a call comes in. Never answer with `play()`:
  it takes the audio focus back and stops the other app (older builds did so after 400 ms).
  The session carries on through Web Audio underneath, `outputYielded` is set and the
  "running" card appears, because the other app's media card has replaced ours. Chrome
  resumes the element by itself after a call.
- **The context's clock stands still while suspended**, so "how long since the last sound"
  (is the Bluetooth speaker still awake?) is measured with `Date.now()` (`lastSoundWall`).
- **iOS.** `navigator.audioSession.type = 'playback'` is set when available. WebKit's
  `shouldOverrideBackgroundPlaybackRestriction()` returns true *only* for that session
  type, so it is the one lever that makes backgrounded playback possible on an iPhone.

### Randomization

- `gap = base × U(0.75, 1.25)` when randomize is on (default), floored to
  `MIN_GAP_MS`. Average stays ≈ the chosen interval, but timing is unpredictable.
  (The UI and the help text quote the same range; an earlier draft of this file said
  0.5–1.5, which never matched the code.)
- A toggle can switch to exact, fixed intervals.
- If the app is backgrounded for longer than the scheduling horizon, `nextHitTime`
  falls behind `currentTime`. It is clamped forward to one fresh gap on the next fill;
  without that clamp every missed hit was queued and collapsed onto the same instant,
  firing up to `MAX_AHEAD` sounds simultaneously when the phone woke up.

### Caches

Two caches, and the split matters:

- `poltergeist-<VERSION>` — the shell. Version-keyed, replaced wholesale on every bump,
  so index.html / app.js / styles.css are always from one deploy and can never skew.
- `poltergeist-sounds` — the mp3s. **Unversioned and never evicted.** They are
  about 1.9 MB and change far less often than the code; keeping them in the versioned cache
  meant every bump silently re-downloaded all of them over mobile data.

`caches.keys()` is per **origin**, not per app, and this site hosts several. Every
deletion — in `activate`, in `hardReset()`, anywhere — must be prefix-scoped, and must
skip the sounds cache.

### Delete app

Settings -> **Delete app** (`deleteApp()` in `js/app.js`) removes everything this app
stored on the device. It first stops the run and releases every audio resource by calling
`shutdownApp()`, which returns before its own close screen thanks to the `deleting` flag.
It then unregisters this app's worker (filtered by scope), deletes every `poltergeist-*`
cache, removes this app's localStorage keys (`soundannoyer-state`,
`soundannoyer-installed`, `soundannoyer-drift-recovered`) and any IndexedDB, and shows a
"deleted" screen. Every step is prefix-scoped, because Cache Storage and localStorage are
per ORIGIN and this site hosts several apps: `localStorage.clear()` or an unscoped
`caches.keys()` sweep would destroy the Meditation Timer's 44 MB soundtrack. It never
reloads, because a reload would reinstall the app on the spot.

A web page cannot uninstall its own PWA: the home-screen icon belongs to the OS and no API
removes it. What the button guarantees is that every byte the app wrote and its worker
registration are gone, so the icon is an empty shell that reinstalls from scratch if
opened again. The deleted screen says exactly that.

### Offline-first + freshness

- **Cache-first service worker** (`sw.js`). On install it precaches the whole shell,
  the icons, **and every sound**, so the installed app boots and plays with zero
  network. Every same-origin request is served from cache first (instant, offline).
- **Precaching uses `cache: 'reload'`.** This is not a detail. A plain `addAll()`
  fetches through the browser's HTTP cache, and GitHub Pages serves everything with
  `Cache-Control: max-age=600` — so a worker installing within ten minutes of a deploy
  could bake *old* bytes into the *new* version's cache and, because cache-first never
  revalidates, pin the app to a stale build under a fresh version number **forever**.
  That was the real cause of "I open it and get the old version".
- **Old-cache eviction is prefix-scoped** to `poltergeist-`. `caches.keys()` is
  per-origin, and this site hosts several apps: the old unscoped filter deleted the
  Meditation Timer's cache — including its 44 MB downloaded soundtrack — on every
  poltergeist.exe update, and vice versa.
- **`skipWaiting()` is NOT called on install.** The shell is cache-first, so a worker
  that activates mid-session serves the new JS/CSS to a page running the old code. The
  new worker waits; `js/app.js` sends it `SKIP_WAITING` the moment no session is
  running, and the reload then follows unconditionally. An update that arrives during a
  run is applied when the run ends instead of being dropped (which is what the previous
  build did — it deferred the *reload* while letting the worker take over anyway).
- Registered with `updateViaCache:'none'` so a bumped `sw.js` is detected promptly.
- **Self-heal.** The page asks the active worker for its `VERSION` and compares it with
  `APP_VERSION`. A mismatch means the cache is serving a shell from a different deploy;
  the app repairs itself once per browsing session (guarded against reload loops).
- The **Update** button (and the tappable **version** label) escalate gently: probe
  real connectivity → hand over an already-waiting worker → `reg.update()` → only if
  the versions still disagree, wipe *this app's* caches and re-register. **Offline it
  does nothing destructive** and just confirms the cached build. That guard is
  essential — and it now probes a real byte rather than trusting `navigator.onLine`,
  which reports `true` on a captive portal or a dead uplink.
- `tools/check_versions.py` enforces the three-file version lockstep; run it before
  every push (`--bump` sets both apps to today).

### Sounds / resources

- `js/app.js` has a `SOUNDS` catalogue. Each sound lists several candidate
  filenames (`files: [...]`, English + Spanish); the first one that decodes from
  `resources/` wins, so the exact name dropped in doesn't matter.
- If no file matches, the app falls back to a **synthesized stand-in** so every
  button works and the app is testable before the real files are dropped in. Real
  files override the synth automatically once present.
- Current sounds (25, all supplied + normalized): Cat, Dog, Knock, Sparrow,
  Crickets, Crowd gasp, Ding, Mosquito, Mouse, Vibrate, Sneeze, Morning birds, plus 8 laughs
  (Kids, Boy, Child, Woman, Guffaw, Sitcom, Crowd, Laugh track) and 5 ghosts (Ghost, Wooo, Moan, Sad
  ghost, Ghost cry); CC0 Freesound clips chosen in the 2026-10-26 audition, sources in
  `resources/candidates/README.md`.
  (The placeholder Doorbell was dropped once real sounds arrived; "Ding" covers the
  bell niche, and a `doorbell.mp3` would be picked up by the Ding entry.)
- **Cat is `kitty-meow.mp3`** since v26.10.12d: the CC0 "Cute Kitten Meow"
  (Freesound 448084 by Breviceps) chosen in the 2026-10-12 audition (record and
  workflow in `resources/candidates/README.md`, tool page `resources/dev.html`, formerly
  `sounds.html`).
  The old meme `cat-meow.mp3` sits second in the Cat `files:` list purely as an
  offline fallback for installs that predate the swap. The new filename is
  deliberate: the sounds cache is unversioned and cache-first, so a file replaced
  at the same URL would keep serving the old bytes.

### Sound list: pages

The sounds are three swipeable **pages**, not one wrapping grid. `SOUNDS` entries carry a
`page`, `PAGES` in `js/app.js` fixes the order (**Haunted**, **Laughs**, **Animals & people**)
and `renderSounds()` draws a row of page buttons over a sideways scroller with one full-width
page each; a page is the app's usual wrapping grid, so every sound of a page is visible at
once. Haunted holds the five ghost clips plus Knock, Ding and Vibrate; Sneeze
and Crowd gasp sit with the animals as "people". The app opens on Haunted.

* **Arming is global, not per page.** Sounds armed on different pages play mixed together:
  the scheduler only ever looks at the armed set (`pickNextSound`), never at pages. Select all
  / Deselect all in the section label act on every page (Deselect all keeps the Cat, the
  never-nothing-armed floor). Each page button reports `N of M on` (`updatePageTabs()`), so a
  sound armed on another page is never invisible.

Behaviour that must not regress (the owner asked for each):

* **The page scrolls vertically wherever a finger lands.** The pager has `overflow-y: hidden`
  and its height is set to the page in view, so a vertical drag has nothing to capture and
  chains to the document. Never give it `overflow-y: auto/scroll` or `overscroll-behavior-y`.
  The height follows the page only once a swipe has come to rest (140 ms debounce), so nothing
  below jumps while a finger is down, and only a WIDTH change re-seats the scroll position.
* **Nothing fades.** An earlier mock faded the edge column and its text popped in and out at
  the boundary. Pages snap whole (`scroll-snap-type: x mandatory`, `scroll-snap-stop: always`)
  and clip hard at the pager's edge. No opacity, no gradients, no transitions.
* **Mouse works too.** The page buttons are the obvious route; click-and-drag also pages
  (pointer capture only after 6 px, so a plain click still arms; a drag swallows its closing
  click; snapping is off while dragging and the release settles on a page, a 60 px flick is
  enough). Shift+wheel and trackpads work natively; the plain wheel keeps scrolling the page.
  Do not rely on `(hover: hover)` for any mouse affordance: touch laptops report no hover.
* **No rebuild under the finger.** `prepareSounds()` (first tap) only refreshes buttons in
  place, and `renderSounds()` keeps the page in view, so a tap never snaps you back.

History: a first version (v26.10.26a, commit aebaf2d) used one swipeable *shelf* row per group with a
half-cut column as the "more" cue; the owner preferred pages. `resources/ui-proposal.html`
(framed in the "UI proposal" tab of `resources/dev.html`) mocks the pages.

### Test mode

- A **Test mode** toggle (next to Chaos timing). When on, tapping any sound *plays*
  it (a real preview through the primer + keep-alive path) instead of arming /
  disarming it. Clearly signalled: dashed sound borders, a pink toggle, the hint
  switches to "🔊 tap to hear", and the status line reads "test mode — tap a sound
  to hear it". Turn it off to go back to arming sounds for a run.

### Start with a sound

- Third toggle, **"Start with a sound"** (default **on**). On → UNLEASH fires one
  sound immediately (handy to confirm it works / gauge the volume). Off → the session
  stays silent for the first interval, so pressing UNLEASH isn't given away by an
  instant sound (discreet start). State is persisted like the other toggles.

### Two tabs + single-page scroll

- The UI is split into two tabs under a sticky segmented control:
  - **Annoy** — the entire app: hero/countdown, UNLEASH (+ skip), the sound grid, and
    the interval picker. Sized to fit one screen on common phones.
  - **Settings** — the three toggles (chaos / test / start-with-a-sound), the app plate
    (the home-screen icon the OS will install, next to the name), the How-it-works /
    Install / Update buttons, and the version + offline badge.
- **There is no nested scroll container.** The whole page scrolls as one. The previous
  build made the sound grid its own `overflow:auto; overscroll-behavior:contain`
  scroller, which *trapped* touches: a finger landing on a sound button couldn't
  drag-scroll the page. The grid is now plain auto-height; if a tab is taller than the
  screen the page scrolls normally, and tapping a button never blocks that.
- Tappable controls carry `touch-action: manipulation` (crisp taps, no double-tap
  zoom, drags still scroll).

### Loudness normalization

- `tools/normalize_sounds.py` normalizes every file in `resources/` to a consistent
  perceived loudness (−14 LUFS, EBU R128 via ffmpeg `loudnorm`) so no sound is
  conspicuously louder/quieter than the next. It is idempotent (skips files already
  on target) and must be re-run after adding new files. See `resources/README.md`.
- Requires `ffmpeg` on PATH. This is a local authoring step, not part of the page.

---

## Name and location

Renamed from **SoundAnnoyer** to **poltergeist.exe** on 2026-08-31, and the folder moved
from `/sound-annoyer/` to `/poltergeist/`. The folder is `poltergeist`, not
`poltergeist.exe`: a URL path ending in `.exe` looks like a malware download and invites
trouble from scanners and cautious users. `.exe` lives in the display name only.

The move is not free, and the cost was accepted deliberately:

* The manifest `id` changed from `/sound-annoyer/` to `/poltergeist/`. Chrome identifies
  an installed app by `id`, so **every pre-rename installation is orphaned** and has to be
  installed again. There is no way to keep an installed app across an `id` change.
* `/sound-annoyer/` kept a two-file migration shim for the transition: `index.html`
  redirected to `/poltergeist/`, and `sw.js` was a retirement worker (a cache-first worker
  outlives its app, so without it the old cached shell would have been served forever and
  the redirect never reached). The owner had it **removed on 2026-10-12**: old
  `/sound-annoyer/` URLs now 404, and a device that still carries the cached retirement
  worker keeps being redirected to `/poltergeist/` until the browser drops it (its script
  now 404s, which unregisters it). The `sound-annoyer-*` caches it used to clean up are
  long gone, and every remaining cache sweep is prefix-scoped anyway.
* **localStorage keys deliberately kept their old names** (`soundannoyer-state`,
  `soundannoyer-installed`, `soundannoyer-drift-recovered`). Storage is scoped to the
  ORIGIN, not the path, so reusing them carries every saved setting across the move.
  Renaming them would have silently reset armed sounds, interval and toggles.

## Icons and pixel art

The ghost and speaker are hand-plotted 16-colour pixel grids, not emoji and not traced
artwork. They appear inline in `index.html` as `<svg shape-rendering="crispEdges">` with
`image-rendering: pixelated`, so the 1px grid stays hard at any size and there is nothing
extra to precache for offline. The generator lives in the scratchpad, not the repo; the
grids are small enough to edit by hand in the SVG if needed.

The hero holds that art at rest but is ALSO the flash target when a sound fires, so
`HERO_IDLE_ART` snapshots it at load and `setHeroIdleArt()` restores it. Without that the
first fired sound destroys the artwork permanently.

App icons put the same two sprites inside the Win98 window frame, nearest-neighbour
scaled so the pixels stay square at 192/512/180 and the maskable 512.

---

## Relative audio (app-only volume)

`masterGain` is the app's own gain node, wholly separate from the device volume, so the
prank can sit under music that is already playing. The slider is squared before it hits
the node (`volumeGain()`), because perceived loudness is roughly cubic and a linear
slider feels dead at the quiet end. Changes ramp with `setTargetAtTime`; a step change on
a live gain node clicks. `input` applies live while dragging, `change` writes to storage,
so a drag is one save rather than fifty.

Only SOUNDS pass through it. The wake primer and the keep-alive have their own gains on
purpose: the keep-alive must stay above Chrome's audibility threshold or the whole
locked-screen mechanism collapses, so it must not be scalable to zero by this slider.

The slider only makes sense if the other audio is still playing, which is what **Share
the speaker** (below) is for. Do not change one without reading the other.

## Share the speaker (mixing with other media)

The slider above is worded as a *relative* level, and that word is the whole point: the
prank is meant to sit under someone's music, not to replace it. Getting the OS to allow
that meant giving up the three things that claim the audio output.

`mixWithMedia` (Settings -> **Share the speaker**, default **on**, persisted in
`STATE_KEY`) selects between:

| | Share the speaker ON | OFF |
|---|---|---|
| `navigator.audioSession.type` (iOS 16.4+) | `'ambient'` | `'playback'` |
| Keep-alive `<audio>` element | not created | created |
| MediaSession metadata + handlers | cleared | set |
| Other app's music | keeps playing | stops |
| Locked-screen playback | Android yes, iPhone no | yes |
| Shade controls (Resume/Stop/Close) | "running" card with Stop | yes |

Why each one:

* **iOS.** `audioSession.type` is the OS-level contract. `'playback'` means "this page
  owns the output" and iOS stops the other app; `'ambient'` means "mix me in". The catch
  is not negotiable: `'playback'` is the *literal* condition in WebCore's
  `shouldOverrideBackgroundPlaybackRestriction()`, so an iPhone only keeps a page's audio
  alive behind a lock screen while that page is claiming the output. **On iOS, mixing and
  locked-screen playback are mutually exclusive.** That is precisely why this is a toggle
  the user sets and not a decision made for them, and why the help modal says so plainly.
* **Both platforms.** An `HTMLMediaElement`, and a MediaSession carrying metadata and
  action handlers, are what promote a page to a *controllable media player*. Android
  answers that with full audio focus (`AudioFocusType::kGain`) and pauses whatever was
  playing. A plain Web Audio graph does not: Chromium files it as ambient content and
  asks for no focus at all.
* **Android keeps both.** The audibility gate that pins the media wakelock (see the audio
  engine section) is power-based, measured on the output stream, and has nothing to do
  with audio focus. The Web Audio keep-alive tone satisfies it on its own, so dropping the
  `<audio>` element costs the shade controls and nothing else.

The toggle is safe to flip mid-session: its handler re-applies the session type, rebuilds
the keep-alive under the new rule, and sets or clears the shade entry.

**Do not** "simplify" this by always creating the keep-alive `<audio>` element, or by
setting MediaSession metadata unconditionally. Either one silently reintroduces the
original bug: hitting UNLEASH kills the music it was supposed to hide under.

## Speaker state and the hero art

The hero shows the pixel ghost and speaker. The speaker's three wave arcs are separate
`<g class="wave wave-N">` groups, hidden by default:

* stopped: no waves at all. This is the clearest state signal in the UI.
* running: wave 1 solid, waves 2 and 3 on a two-frame `steps(1, end)` alternation.

The hero used to swap in the fired sound's emoji, which destroyed the artwork and named
what had ALREADY played. It now pulses the art and names the UPCOMING sound in `hero-sub`
("next sound: mosquito in 2:14"). The prankster wants to know what is coming; the victims
are the ones who should be surprised.

## Notification / lock-screen controls

The Media Session API has a fixed action vocabulary and there is **no close action**, so
the three requested controls map onto the three that exist:

| Requested | Action  | Shown when |
|-----------|---------|-----------|
| Resume    | `play`  | stopped   |
| Stop      | `pause` | running   |
| Close     | `stop`  | always    |

`play` and `pause` never appear together: the platform picks one from `playbackState`,
which gives the alternation for free. Setting a handler to `null` REMOVES that button, so
the shade only offers what currently makes sense. Seek and track actions are explicitly
nulled or they push the real controls out of the compact view.

`stopAnnoying()` sets `playbackState = 'paused'`, never `'none'`: `'none'` dismisses the
notification outright and takes Resume with it.

All of this applies only while **Share the speaker** is off. With it on, `setMediaSession()`
delegates to `clearMediaSession()` and the app deliberately has no media shade entry, because
registering one is what takes the audio focus away from the music. The in-app X is still
the way to close.

### "Running" notification (Share the speaker on, or the sound yielded to another app)

Without a media card a running prank was invisible outside the app, with no way to stop
it from the shade. Since v26.10.23, while a session runs with Share the speaker **on**,
`showRunNotification()` posts a plain Notifications API card ("poltergeist.exe is
running") through the service worker. A notification claims no audio focus, so the music
keeps playing. Details:

* One action, **Stop**. `sw.js` `notificationclick` posts `STOP_RUN` to every window and
  the page calls `stopAnnoying()`. Tapping the card body focuses (or reopens) the app.
* `silent: true`, so the card never dings or buzzes and gives the prank away.
* Permission is requested on the first UNLEASH (a user gesture). Denied means no card;
  nothing else changes. iOS only shows web notifications for home-screen installs and
  ignores actions.
* `syncRunNotification()` keeps exactly one card: it runs on start, stop and the Share the
  speaker toggle, and closes this card whenever the media card is the one showing (Share
  off). `shutdownApp()` closes it too, and every page load closes a leftover one from a
  killed window.

---

## Copy rules

* **No em dashes or en dashes in any reader-visible text.** Owner's instruction. Use a
  comma or a full stop. This applies to `index.html` copy and to every string literal in
  `js/app.js`; source *comments* are exempt.
* Status text names the thing rather than narrating a mood: the idle hero reads
  **"active noise confuser"**, not "idle, ready when you are".
* Buttons say what they do: **Activate** / **Stop**, and **Play a sound now** for the
  fire-one-immediately button (it was an unlabelled ⏭, which nobody could read).

## Tabs

Three: **🔊 Annoy**, **⚙ Settings**, **ⓘ** (info). The first two share the strip width
(`flex: 1 1 0`) so each is a large touch target; the info tab is glyph-width. `showTab()`
is table-driven (`TABS`), so adding a fourth is one line rather than another boolean.

The info panel carries the one-paragraph description and three numbered steps. Keep it
short: it exists so a first-time user knows what the app is for without reading Help.

---

## Style — Windows 98 (explicit override of the site style guide)

**This subpage overrides the root style guide.** `CLAUDE.md` sets a dark, minimal
theme site-wide "unless a subpage's `context.md` specifies otherwise" — this is that
specification. The owner asked for a Windows 98 skin here because the joke lands
better in a UI that looks like it escaped from 1998, and because the app is a prank
toy, not a utility. The previous dark "gremlin" theme (near-black, acid-green and
hot-pink accents) lives in git history if it is ever wanted back.

The look is not decoration but a system, and copying it half-way reads as a mistake
rather than a style. Every surface is exactly one of three things:

* **Raised** — you can press it. Buttons, tabs, keypad keys.
* **Sunken** — it holds content, or it is currently pressed. Wells, fields, the
  status bar, and any armed/selected button.
* **Flat** — background.

`css/styles.css` defines the four genuine bevel recipes as custom properties
(`--raised`, `--sunken`, `--window`, `--field`), each a four-shadow stack of 1px
outer and 1px inner edges. They match 98.css, which in turn mirrors the Win32
`DrawEdge()` edges. The palette is the real `COLOR_*` system colours: `#008080`
desktop teal, `#c0c0c0` button face, `#000080`→`#1084d0` active title bar. No
border-radius anywhere. Armed sound buttons wear the 50% dither wash Win98 uses for
a latched toolbar button. The three settings toggles are rendered as Win98
checkboxes — the honest 1998 translation of a switch — with the tick drawn from two
rotated rules so nothing extra has to be cached for offline.

**Deliberate deviations from 1998, all for usability on a phone:**
touch targets are 36–60px rather than 21px; body text is 11–13px rather than a flat
11px; safe-area insets and `svh` units are kept. Chrome (title bar, close button)
stays authentically small — it is not what you tap mid-prank.

`manifest.json` follows the skin: `theme_color` `#000080` (the title bar) and
`background_color` `#008080` (the teal desktop, used for the splash screen).

The reskin is CSS-only. Every class name and state hook (`.armed`, `.selected`,
`aria-checked`, `body.running`, …) is unchanged, so `js/app.js` was not touched.

---

## File map

| File | Purpose |
|---|---|
| `index.html` | UI shell (two tab panels + modals), CSP, PWA meta. No inline scripts/styles. |
| `css/styles.css` | Theme, tabbed layout, single-page scroll, responsive. Sized in `svh`, not `dvh` — `dvh` is re-evaluated every time Chrome's URL bar slides, so a `dvh`-sized shell repaints mid-scroll. Every `:hover` rule is gated behind `@media (hover: hover) and (pointer: fine)`, because on touch `:hover` latches on tap and stays. |
| `js/app.js` | Audio engine, random scheduler, anti-repeat shuffle, tabs, smart install (native prompt / iOS instructions), offline-safe update, BT wake. |
| `manifest.json` | PWA manifest. |
| `sw.js` | Service worker: cache-first / offline-first, precaches shell + all sounds, version-keyed cache. |
| `icons/` | `icon.svg` + `icon-192/512/180.png`. |
| `resources/` | Owner-supplied `.mp3` sounds (see its `README.md`), plus `dev.html` (audition + UI mock page, never cached by the service worker), `ui-proposal.html` and `candidates/`. |

## Versioning

Bump the version on **every** change, in lockstep, in three places:
`index.html` (the Settings `.version` button), `sw.js` (`VERSION`), and `js/app.js`
(`APP_VERSION`). Format `vYY.MM.DD` (year.month.day, e.g. `v26.06.18`).

Forgetting is silent and permanent — the browser only reinstalls a worker whose script
changed byte-for-byte, so an unbumped deploy never reaches anyone who already has the
app. Guard it:

```
python3 ../tools/check_versions.py          # verify lockstep across both apps
python3 ../tools/check_versions.py --bump   # set both to today
```

It also flags an app whose source files are newer than its version string.
