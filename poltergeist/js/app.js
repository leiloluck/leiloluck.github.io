/* app.js — poltergeist.exe
   Fires prank sounds through a (Bluetooth) speaker at random intervals while the
   phone is locked. See ../context.md for the full brief.

   Locked-screen reliability:
   setTimeout / requestAnimationFrame are throttled or frozen when the screen is
   off, so they cannot drive playback. Every upcoming sound is therefore
   PRE-SCHEDULED on the AudioContext hardware clock via source.start(when) — that
   clock keeps running while locked. We schedule out to a horizon and top it up
   whenever the app gets CPU again (visible / heartbeat).

   Bluetooth standby + surviving the locked screen:
   BT speakers drop to standby when idle and clip the start of the next sound, and
   Chrome exempts a page from its background-freezing behavior only while the page
   counts as "playing audio" (documented: developer.chrome.com/docs/web-platform/
   page-lifecycle-api) — a frozen page's AudioContext stops too. That audibility
   check is power-based, not just "is a media element playing": a literal
   all-zero stream does NOT qualify (confirmed by prior art solving this exact
   problem, e.g. github.com/t-mullen/silent-audio), only a genuinely nonzero
   signal does. One keep-alive handles both problems: a continuous 25 Hz tone,
   clearly nonzero but at a very low amplitude — inaudible in the room (small
   speakers can't reproduce 25 Hz, and the level sits below the human hearing
   threshold at that frequency even on big ones). See knowledge/locked-screen-
   audio.md for the full writeup, including the caveat that the exact dBFS
   numbers below are an engineering safety margin, not a verified Chromium
   constant. A sustained "wake primer" tone is additionally scheduled around
   every real sound, from 2.5 s before it until just after it starts, so a speaker
   that dozed off mid-gap is fully awake by the time the sound plays.

   Sharing the speaker with whatever is already playing:
   The point of this app is to sit UNDER someone's music, not to replace it, so by
   default it asks the OS to mix rather than to take the output over. Two separate
   things had to give way for that, one per platform:
     * iOS  — navigator.audioSession.type. 'playback' means "this page owns the
              output" and iOS stops the other app; 'ambient' means "mix me in".
     * both — an HTMLMediaElement and a MediaSession with metadata/handlers make this
              page a *controllable media player*, which on Android takes full audio
              focus (AudioFocusType::kGain) and pauses whatever was playing. A plain
              Web Audio graph does not: Chromium files it as ambient content.
   The catch is on iOS only, and it is an OS rule we cannot argue with: 'playback' is
   the literal condition in WebCore's shouldOverrideBackgroundPlaybackRestriction(),
   so an iPhone will only keep a page's audio alive behind a locked screen while that
   page is claiming the output for itself. Mixing and locked-screen playback are
   therefore mutually exclusive on iOS, which is why "Share the speaker" is a toggle
   the user sets rather than a decision made for them. On Android both still hold at
   once: the audibility gate that pins the media wakelock (see below) is power-based
   and reads the Web Audio stream just fine, with no audio focus involved.

   Separately, on Android, per-app battery optimization for Chrome itself can cut
   background audio regardless of anything this page does — that is an OS-level
   setting (Settings → Apps → Chrome → Battery → Unrestricted), not something any
   in-page trick can fix. See knowledge/locked-screen-audio.md §4. */

'use strict';

const APP_VERSION = 'v26.12.26a';

// ── Sound catalogue ──────────────────────────────────────────────────────────
// Drop real files into resources/ (see resources/README.md). Until a matching file
// exists, a synthesized stand-in is used so every button works and the app is
// testable. `synth(ctx)` returns an AudioBuffer; `files` lists candidate filenames
// (English + Spanish) - the first one that decodes wins, so it doesn't matter which
// naming you drop in.

// The UI shows the sounds as three PAGES (swipe sideways, or tap the page buttons). Every sound
// carries a `page`; PAGES fixes the page order and the first one is what opens. A page with no
// sounds is simply not drawn. Arming is global, not per page: sounds armed on different pages
// play mixed together (the scheduler only ever looks at the armed set). Knock, Ding and Vibrate
// count as haunted; Sneeze and Crowd gasp sit with the animals as "people".
const PAGES = ['Haunted', 'Laughs', 'Animals & people'];

const SOUNDS = [
  // — laughs (CC0 clips from Freesound, picked in the 2026-10-26 audition; sources and
  //   processing in resources/candidates/README.md) —
  { id: 'laugh-kids',   name: 'Kids laugh',   tag: 'ha ha',   emoji: '🧒', page: 'Laughs', synth: synthBlip,
    files: ['laugh-kids.mp3'] },
  { id: 'laugh-boy',    name: 'Boy laugh',    tag: 'ha ha',   emoji: '👦', page: 'Laughs', synth: synthBlip,
    files: ['laugh-boy.mp3'] },
  { id: 'laugh-child',  name: 'Child laugh',  tag: 'ha ha',   emoji: '🧒', page: 'Laughs', synth: synthBlip,
    files: ['laugh-child.mp3'] },
  { id: 'laugh-woman',  name: 'Woman laugh',  tag: 'ha ha',   emoji: '👩', page: 'Laughs', synth: synthBlip,
    files: ['laugh-woman.mp3'] },
  { id: 'laugh-guffaw', name: 'Guffaw',       tag: 'ha ha',   emoji: '😂', page: 'Laughs', synth: synthBlip,
    files: ['laugh-guffaw.mp3'] },
  { id: 'laugh-sitcom', name: 'Sitcom',       tag: 'ha ha',   emoji: '📺', page: 'Laughs', synth: synthBlip,
    files: ['laugh-sitcom.mp3'] },
  { id: 'laugh-crowd',  name: 'Crowd laugh',  tag: 'ha ha',   emoji: '🤣', page: 'Laughs', synth: synthBlip,
    files: ['laugh-crowd.mp3'] },
  { id: 'laugh-track',  name: 'Laugh track',  tag: 'ha ha',   emoji: '🎞️', page: 'Laughs', synth: synthBlip,
    files: ['laugh-track.mp3'] },
  // — haunted: ghosts (CC0 Freesound clips, 2026-10-26 audition; sources in
  //   resources/candidates/README.md). Knock, Ding and Vibrate follow them on the same page. —
  { id: 'ghost-classic', name: 'Ghost', tag: 'woo', emoji: '👻', page: 'Haunted', synth: synthBlip,
    files: ['ghost-classic.mp3'] },
  { id: 'ghost-woo', name: 'Wooo', tag: 'woo', emoji: '💨', page: 'Haunted', synth: synthBlip,
    files: ['ghost-woo.mp3'] },
  { id: 'ghost-moan', name: 'Moan', tag: 'woo', emoji: '😮', page: 'Haunted', synth: synthBlip,
    files: ['ghost-moan.mp3'] },
  { id: 'ghost-sad', name: 'Sad ghost', tag: 'woo', emoji: '😔', page: 'Haunted', synth: synthBlip,
    files: ['ghost-sad.mp3'] },
  { id: 'ghost-cry', name: 'Ghost cry', tag: 'woo', emoji: '😢', page: 'Haunted', synth: synthBlip,
    files: ['ghost-cry.mp3'] },
  // — animals: mammals —
  // The Cat sound is the CC0 "cute kitten meow" (Freesound 448084) since v26.10.12d,
  // shipped as kitty-meow.mp3. cat-meow.mp3 stays second in the list purely as an
  // offline fallback for installs that predate it; a new filename was required because
  // the sounds cache is unversioned and cache-first.
  { id: 'cat',          name: 'Cat',          tag: 'meow',    emoji: '🐱', page: 'Animals & people', synth: synthMeow,
    files: ['kitty-meow.mp3', 'cat-meow.mp3', 'gato-miau.mp3', 'meow.mp3'] },
  { id: 'dog',          name: 'Dog',          tag: 'bark',    emoji: '🐶', page: 'Animals & people', synth: synthBark,
    files: ['dog-bark.mp3', 'bark.mp3', 'ladrido.mp3'] },
  { id: 'mouse',        name: 'Mouse',        tag: 'squeak',  emoji: '🐭', page: 'Animals & people', synth: synthBlip,
    files: ['mouse-squeak.mp3', 'mouse.mp3', 'raton.mp3'] },
  // — animals: birds (kept adjacent) —
  { id: 'bird',         name: 'Sparrow',      tag: 'chirp',   emoji: '🐦', page: 'Animals & people', synth: synthBird,
    files: ['bird-chirp.mp3', 'sparrow.mp3', 'pajaro.mp3'] },
  { id: 'morningbirds', name: 'Morning birds',tag: 'garden',  emoji: '🐤', page: 'Animals & people', synth: synthBird,
    files: ['morning-birds.mp3', 'garden-birds.mp3'] },
  // — animals: insects —
  { id: 'crickets',     name: 'Crickets',     tag: 'awkward', emoji: '🦗', page: 'Animals & people', synth: synthBlip,
    files: ['crickets.mp3', 'grillos.mp3'] },
  { id: 'mosquito',     name: 'Mosquito',     tag: 'buzz',    emoji: '🦟', page: 'Animals & people', synth: synthBlip,
    files: ['mosquito.mp3', 'mosquito-buzz.mp3'] },
  // — human —
  { id: 'sneeze',       name: 'Sneeze',       tag: 'achoo',   emoji: '🤧', page: 'Animals & people', synth: synthBlip,
    files: ['sneeze.mp3', 'estornudo.mp3'] },
  { id: 'gasp',         name: 'Crowd gasp',   tag: 'shock',   emoji: '😱', page: 'Animals & people', synth: synthBlip,
    files: ['crowd-gasp.mp3', 'gasp.mp3'] },
  // — mechanical / objects —
  { id: 'knock',        name: 'Knock',        tag: 'on wood', emoji: '🚪', page: 'Haunted', synth: synthKnock,
    files: ['knock.mp3', 'knock-on-wood.mp3', 'toque.mp3'] },
  { id: 'ding',         name: 'Ding',         tag: 'notify',  emoji: '🛎️', page: 'Haunted', synth: synthDoorbell,
    files: ['ding.mp3', 'doorbell.mp3', 'timbre.mp3'] },
  { id: 'vibrate',      name: 'Vibrate',      tag: 'phone',   emoji: '📳', page: 'Haunted', synth: synthBlip,
    files: ['phone-vibrate.mp3', 'vibrate.mp3'] },
];

// ── Interval presets (ms) ────────────────────────────────────────────────────

const PRESETS = [
  { ms: 5000,    label: '5 sec',  tag: '' },
  { ms: 30000,   label: '30 sec', tag: '' },
  { ms: 60000,   label: '1 min',  tag: '' },
  { ms: 120000,  label: '2 min',  tag: '' },
  { ms: 240000,  label: '4 min',  tag: '' },
  { ms: 360000,  label: '6 min',  tag: '' },
  { ms: 480000,  label: '8 min',  tag: '' },
  { ms: 600000,  label: '10 min', tag: '' },
  { ms: 1200000, label: '20 min', tag: '' },
];

// ── Scheduling constants ─────────────────────────────────────────────────────

// Bluetooth speakers put their amplifier on standby after a stretch of silence (the 25 Hz
// keep-alive is too faint to count as signal) and need about a second to come back, often
// with a fade-in, so whatever arrives first is lost. A 0.6 s meow vanished completely while
// the knock, which starts with 0.6 s of silence and raps for over a second, got through.
// So the primer is a sustained tone that starts PRIMER_LEAD before every sound and keeps
// going PRIMER_TAIL into it: the speaker is awake well before the onset and is never let
// back to sleep between the primer and the sound.
const PRIMER_LEAD  = 2.5;     // s — wake tone starts this long before each sound
const PRIMER_TAIL  = 0.3;     // s — and runs on this far under the sound's onset
const FIRST_LEAD   = PRIMER_LEAD + 0.1;   // s — an immediate sound on an idle speaker
const AWAKE_LEAD   = 0.3;     // s — an immediate sound while the speaker is still awake
const AWAKE_HOLD   = 3;       // s after our last sound the speaker is taken to be awake
// A frozen page's AudioContext stops rendering, so pre-scheduling cannot outlive a
// freeze anyway; the horizon only has to cover JS being *throttled*, which is at worst
// one wake-up a minute. Ten minutes is ample, and halving it halves the number of source
// nodes hanging off the audio graph for the whole session.
const HORIZON_SEC  = 600;     // schedule 10 min ahead
const MAX_AHEAD    = 90;      // …but never queue more than this many hits at once
const MIN_GAP_MS   = 1500;    // floor so randomization can't bunch sounds up
// The wake tone must be genuinely inaudible, not just quiet. 40 Hz at 0.01 is -40 dBFS:
// hearing at 40 Hz only starts around 51 dB SPL (ISO 226), so even a speaker that played
// 40 Hz flat at full volume (~90 dB SPL for full scale) would land below the threshold,
// and portable speakers reproduce 40 Hz far worse than flat. To the speaker's electronics
// it is still plainly non-zero, which is all that waking it needs. (v26.10.23 shipped
// 70 Hz at 0.05, 14 dB louder and in a range bigger speakers do reproduce: a faint hum.)
const PRIMER_AMP   = 0.01;    // -40 dBFS
const PRIMER_FREQ  = 40;      // Hz
const PRIMER_FADE  = 0.4;     // s — fade in / out, so the tone never thumps
// Speakers also switch themselves fully OFF after some minutes with no audio (often 15 to
// 30), and a switched-off speaker cannot be woken by anything. Digital silence counts as
// no audio, so during long gaps the same inaudible tone is played as a nudge, often enough
// that no stretch without signal ever reaches the shortest common auto-off timers.
const NUDGE_EVERY  = 300;     // s — longest stretch without any wake signal

const HEARTBEAT_MS = 60000;   // schedule-top-up safety net (see startHeartbeat)

const KEEPALIVE_FREQ = 25;    // Hz — subsonic; real speakers can't reproduce it
const KEEPALIVE_AMP  = 0.002; // Chrome's audibility gate is exact: mean-square power
                              // >= -72.24719896 dBFS, i.e. RMS >= 2^-12 (1/4096), in
                              // services/audio/output_stream.cc. A 0.002 sine has RMS
                              // 1.41e-3 -> -57 dBFS: 15 dB of margin over the gate,
                              // and still ~57 dB below full scale, so inaudible.
                              // Do NOT lower this toward the gate, and NEVER to zero.

// ── State ────────────────────────────────────────────────────────────────────

let running       = false;
let selectedIntervalMs = 240000;   // default: 4 min (a preset, so a button is preselected)
let customSeconds = null;
let randomize     = true;
let testMode      = false;       // when on, tapping a sound previews it (no arm/disarm)
let startWithSound = true;       // UNLEASH fires one sound at once (vs. a discreet start)
let mixWithMedia   = true;       // play UNDER other apps' audio instead of taking the output
const armed       = new Set();   // ids of active sounds

let audioCtx     = null;
let masterGain   = null;
let volumePct    = 80;      // app-only gain, 0-100. NOT the system volume.
let primerGain   = null;
let primerBuffer = null;
let keepAliveSrc = null;
let outputYielded = false;   // another app took the output from our media element
let keepAliveEl  = null;   // looping <audio> carrying the faint keep-alive tone
let keepAliveUrl = null;   // blob: URL for the generated keep-alive clip

let scheduled        = [];   // { soundSrc, primerSrc, when, soundId }
let nextHitTime      = 0;    // ctx time of the next hit still to be scheduled
let recentIds        = [];   // most-recent-first ids of scheduled hits (anti-repeat)
let heartbeatId      = null;
let lastSoundEnd     = -Infinity;   // ctx time the last sound finished (see immediateLead)
let lastSoundWall    = -Infinity;   // the same moment on the wall clock
let nudges           = [];   // { src, when } anti-auto-off wake tones (see planNudges)
let lastWake         = 0;    // ctx time of the latest wake signal planned so far
let runStartedAt     = 0;    // ctx time of UNLEASH: the speaker was awake then

// ── Audio setup ──────────────────────────────────────────────────────────────

function ensureAudio() {
  if (audioCtx) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  // latencyHint:'playback' is the single biggest battery win available here, and it is
  // not just a hint: in Chrome it maps to AAUDIO_PERFORMANCE_MODE_POWER_SAVING on
  // Android and to a ~21 ms (1024-frame) buffer instead of the raw hardware buffer.
  // That is roughly 47 device callbacks per second instead of 200-500 — a 5-10x cut in
  // CPU wakeups, for free, because nothing here is latency-sensitive: every sound is
  // scheduled seconds to minutes ahead of when it plays.
  // renderSizeHint aligns the render quantum with the device burst (Chrome 153+);
  // unknown dictionary members are ignored, so older engines just skip it.
  for (const opts of [{ latencyHint: 'playback', renderSizeHint: 'hardware' },
                      { latencyHint: 'playback' },
                      undefined]) {
    try { audioCtx = opts ? new Ctx(opts) : new Ctx(); break; } catch (e) { /* try simpler */ }
  }

  if (!audioCtx) {
    elHeroStatus.textContent = Ctx ? 'audio unavailable, tap Activate to retry' : 'use a browser with Web Audio';
    return;
  }
  applyAudioSessionType();

  // If the OS suspends the context (audio focus lost to a call/notification while
  // locked), every pre-scheduled sound is dead until it is resumed. Take it back.
  audioCtx.onstatechange = () => {
    if (!running || !audioCtx) return;
    // iOS reports 'interrupted' (a phone call, Siri); Android reports 'suspended'.
    // Handling only the latter meant one incoming call silently ended the session.
    if (audioCtx.state === 'suspended' || audioCtx.state === 'interrupted') {
      audioCtx.resume().then(fillSchedule).catch(() => {});
    }
  };

  masterGain = audioCtx.createGain();
  masterGain.gain.value = volumeGain();
  masterGain.connect(audioCtx.destination);

  primerGain = audioCtx.createGain();
  primerGain.gain.value = PRIMER_AMP;
  primerGain.connect(audioCtx.destination);

  primerBuffer = makePrimerBuffer();
  lastSoundEnd = -Infinity;   // a new context has a new clock
  prepareSounds();
}

// Build the soft, low wake tone that brings a sleeping Bluetooth speaker up before a sound.
function makePrimerBuffer() {
  const sr   = audioCtx.sampleRate;
  const len  = Math.floor(sr * (PRIMER_LEAD + PRIMER_TAIL));
  const fade = Math.floor(sr * PRIMER_FADE);
  const buf  = audioCtx.createBuffer(1, len, sr);
  const ch   = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    // Raised-cosine edges so the tone has no click at on/offset.
    const edge = Math.min(i, len - 1 - i);
    const env  = edge >= fade ? 1 : 0.5 - 0.5 * Math.cos((Math.PI * edge) / fade);
    ch[i] = Math.sin(2 * Math.PI * PRIMER_FREQ * t) * env;
  }
  return buf;
}

// Lead time for a sound that should play "now" (first hit, Play a sound now, test taps).
// The full wake lead only when the speaker may have dozed off; while something of ours is
// playing, or only just stopped, it is awake and a 2.6 s wait would make taps feel dead.
function immediateLead() {
  const now = audioCtx.currentTime;
  // Wall clock, not the context's: that one stands still while the app is stopped, so a
  // start an hour later looked like seconds later and a sleeping speaker ate the sound.
  const quietFor = Math.abs(Date.now() - lastSoundWall) / 1000;
  const busy = scheduled.some(e => e.when - PRIMER_LEAD <= now)
            || nudges.some(n => n.when <= now && now < n.when + PRIMER_LEAD + PRIMER_TAIL);
  return busy || quietFor < AWAKE_HOLD ? AWAKE_LEAD : FIRST_LEAD;
}

// Synthesize a stand-in for every sound immediately, then try to replace each with
// the first real file that decodes. Buffers therefore always exist by the time we
// play; a real file silently takes over once found.
function prepareSounds() {
  SOUNDS.forEach(sound => {
    sound.buffer = sound.synth(audioCtx);
    sound.isDemo = true;
    loadFirstAvailable(sound, 0);
  });
  // In place, not renderSounds(): this runs on the first tap after load, and a rebuild would
  // snap every swiped shelf back to its start (and eat the tap that triggered it).
  SOUNDS.forEach(refreshSoundBtn);
}

function loadFirstAvailable(sound, i) {
  if (i >= sound.files.length) return; // none found → keep the synth stand-in
  // Loads belong to the context that started them. After the close button nulls (or a
  // later rebuild replaces) audioCtx, a load still in flight must stop here: it used to
  // throw on the null context, fall into .catch, and go on fetching every fallback file,
  // re-filling the buffers shutdownApp() had just released.
  const ctx = audioCtx;
  const stale = () => ctx !== audioCtx;
  fetch(`./resources/${sound.files[i]}`)
    .then(r => { if (!r.ok) throw new Error('missing'); return r.arrayBuffer(); })
    .then(buf => stale() ? null : ctx.decodeAudioData(buf))
    .then(decoded => {
      if (!decoded || stale()) return;
      sound.buffer = decoded;
      sound.isDemo = false;
      sound.loadedFile = sound.files[i];
      // Update just this button. The old code called renderSounds() here, which wipes and
      // rebuilds all twelve — once per sound as its mp3 lands, so the whole grid was torn
      // down a dozen times during boot. A tap that landed on a button in the moment
      // between its removal and its replacement went nowhere.
      refreshSoundBtn(sound);
    })
    .catch(() => { if (!stale()) loadFirstAvailable(sound, i + 1); });
}

// ── Audio session (iOS/Safari 16.4+) ─────────────────────────────────────────
// The OS-level contract with every other app on the phone:
//   'ambient'  — mix this page into whatever is already playing (share the speaker).
//   'playback' — this page owns the output; iOS stops the other app.
// 'playback' is also the literal condition in WebCore's
// shouldOverrideBackgroundPlaybackRestriction(), i.e. the only thing that keeps audio
// alive behind a locked iPhone screen. So on iOS the two are mutually exclusive and
// this follows the user's choice rather than picking for them. No-op everywhere else
// (Android has no such property; there the mixing is handled by NOT becoming a
// controllable media player — see startKeepAlive / setMediaSession).
function applyAudioSessionType() {
  try {
    if (navigator.audioSession) navigator.audioSession.type = mixWithMedia ? 'ambient' : 'playback';
  } catch {}
}

// ── Keep-alive ───────────────────────────────────────────────────────────────
// Holds the audio output (and the BT link) open between sounds AND keeps the page
// counted as "playing audio" so Android doesn't freeze it when the screen locks.
// Inaudible in practice, but deliberately NOT digital silence — see header comment.

function startKeepAlive() {
  if (!audioCtx) return;
  stopKeepAlive();

  // Faint 25 Hz tone. v26.06.19 used a zero-filled buffer here (after an earlier
  // audible-hiss complaint) and that is exactly what broke locked-screen playback:
  // Chrome treats an all-zero output as "not audible", drops the media wakelock,
  // and Android freezes the page + AudioContext on lock — no scheduled sound ever
  // fires again. Do NOT "optimize" this back to pure silence. The loop is a whole
  // number of cycles, so it repeats seamlessly.
  const sr  = audioCtx.sampleRate;
  const len = sr * 2;                               // 2 s = 50 full cycles at 25 Hz
  const buf = audioCtx.createBuffer(1, len, sr);
  const ch  = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    ch[i] = Math.sin(2 * Math.PI * KEEPALIVE_FREQ * (i / sr)) * KEEPALIVE_AMP;
  }

  keepAliveSrc = audioCtx.createBufferSource();
  keepAliveSrc.buffer = buf;
  keepAliveSrc.loop = true;
  keepAliveSrc.connect(audioCtx.destination);
  keepAliveSrc.start();

  // A real, playing <audio> element carries the same faint tone: it keeps the
  // platform audio session alive where a Web Audio buffer alone is not enough
  // (notably iOS), and it is the strongest "this tab plays media" signal on
  // Android. Redundant with the buffer above on purpose — either alone keeps the
  // page alive if the other is muted or fails.
  //
  // But that strength is exactly the problem when sharing the speaker: an
  // HTMLMediaElement is a *persistent player*, so Android grants it full audio focus
  // and pauses the music the prank was supposed to hide under. The Web Audio buffer
  // above carries no such focus request and still satisfies the audibility gate that
  // pins the media wakelock, so in mix mode we run on that alone.
  if (mixWithMedia) releaseKeepAliveEl();
  else startKeepAliveEl();
}

function stopKeepAlive() {
  if (keepAliveSrc) {
    try { keepAliveSrc.stop(); } catch {}
    try { keepAliveSrc.disconnect(); } catch {}
    keepAliveSrc = null;
  }
  if (keepAliveEl) keepAliveEl.pause();
  outputYielded = false;
}

function startKeepAliveEl() {
  if (!keepAliveEl) {
    keepAliveUrl = URL.createObjectURL(makeKeepAliveWavBlob());
    keepAliveEl = new Audio(keepAliveUrl);
    keepAliveEl.loop = true;
    // Paused by the OS: another app started playing, or a call came in. Never answer that
    // with play(): it takes the audio focus back and stops the other app's music (until
    // v26.12.17b this retried after 400 ms, so Spotify died a moment after it started).
    // The prank carries on underneath through Web Audio, which claims no focus and whose
    // own tone keeps the page alive, exactly as with Share the speaker on. After a short
    // interruption (a call) Chrome resumes this element by itself.
    const el = keepAliveEl;
    const sync = () => {            // events arrive late, so read the element as it is now
      const now = running && el === keepAliveEl && el.paused;
      if (now === outputYielded) return;
      outputYielded = now;
      syncRunNotification();        // the other app's card replaces ours: keep a Stop around
    };
    el.addEventListener('pause', sync);
    el.addEventListener('play', sync);
  }
  keepAliveEl.currentTime = 0;
  keepAliveEl.play().catch(() => {});
}

// Fully let go of the keep-alive element and the blob: URL behind it. Pausing alone
// hands the audio focus back, but only this frees the decoder and the object URL.
function releaseKeepAliveEl() {
  if (keepAliveEl) {
    try { keepAliveEl.pause(); keepAliveEl.removeAttribute('src'); keepAliveEl.load(); } catch {}
  }
  if (keepAliveUrl) {
    try { URL.revokeObjectURL(keepAliveUrl); } catch {}
    keepAliveUrl = null;
  }
  keepAliveEl = null;
}

// 10 s mono WAV of the faint keep-alive tone (250 full cycles at 25 Hz, so it
// loops seamlessly). Served as a blob: URL — the CSP allows blob: media, not data:.
function makeKeepAliveWavBlob(seconds = 10, sampleRate = 8000) {
  const n = Math.floor(seconds * sampleRate);
  const buffer = new ArrayBuffer(44 + n * 2);
  const view = new DataView(buffer);
  const w = (off, str) => { for (let i = 0; i < str.length; i++) view.setUint8(off + i, str.charCodeAt(i)); };
  w(0, 'RIFF'); view.setUint32(4, 36 + n * 2, true); w(8, 'WAVE'); w(12, 'fmt ');
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true); view.setUint16(34, 16, true); w(36, 'data');
  view.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.sin(2 * Math.PI * KEEPALIVE_FREQ * (i / sampleRate)) * KEEPALIVE_AMP;
    view.setInt16(44 + i * 2, Math.round(s * 32767), true);
  }
  return new Blob([view], { type: 'audio/wav' });
}

// ── Volume ───────────────────────────────────────────────────────────────────
// This is the app's OWN gain node, entirely separate from the device volume, so the
// prank can sit quietly underneath music that is already playing. Perceived loudness is
// roughly the cube of the amplitude ratio, so a linear slider feels wrong at the quiet
// end; squaring it gives a usable taper without needing a real dB curve.
function volumeGain() {
  const v = Math.min(100, Math.max(0, volumePct)) / 100;
  return v * v;
}

function applyVolume(save) {
  if (masterGain && audioCtx) {
    // Ramp rather than jump: a step change on a live gain node clicks audibly.
    try {
      masterGain.gain.cancelScheduledValues(audioCtx.currentTime);
      masterGain.gain.setTargetAtTime(volumeGain(), audioCtx.currentTime, 0.02);
    } catch { masterGain.gain.value = volumeGain(); }
  }
  if (elVolumeValue) elVolumeValue.textContent = volumePct + '%';
  // Drives the navy fill behind the thumb (see --fill in styles.css).
  if (elVolume) elVolume.style.setProperty('--vol', String(volumePct / 100));
  if (save) saveState();
}

// ── Scheduling ───────────────────────────────────────────────────────────────

function computeGapMs(lastSound) {
  const base = selectedIntervalMs;
  const gap = randomize ? base * (0.75 + Math.random() * 0.5) : base;
  // Never let the next hit start before the previous clip has finished — at the 5-second
  // preset a three-second sound would otherwise talk over itself.
  const clipMs = lastSound && lastSound.buffer ? lastSound.buffer.duration * 1000 : 0;
  return Math.max(MIN_GAP_MS, clipMs + 250, gap);
}

function getArmedSounds() {
  return SOUNDS.filter(s => armed.has(s.id) && s.buffer);
}

// How many of the most recently scheduled sounds to keep out of the running.
const AVOID_RECENT = 2;

function rememberPick(id) {
  recentIds.unshift(id);
  if (recentIds.length > AVOID_RECENT) recentIds.length = AVOID_RECENT;
}

// Pick the next sound, avoiding the ones just played so a listener never hears the same
// clip twice running (or an A-B-A bounce once there are enough sounds to do better).
//
// We can only ever ban N-1 of N armed sounds, or there would be nothing left to choose:
//   1 armed  -> ban none, it repeats (there is no alternative)
//   2 armed  -> ban the last one     -> strict alternation
//   3+ armed -> ban the last two
// Note that at exactly 3 armed sounds this leaves a single candidate every time, so the
// ORDER becomes a fixed rotation — the randomness then lives entirely in the interval.
// Arm a fourth sound to get an unpredictable order back.
function pickNextSound(list) {
  if (list.length === 1) return list[0];
  const ban  = new Set(recentIds.slice(0, Math.min(AVOID_RECENT, list.length - 1)));
  const pool = list.filter(s => !ban.has(s.id));
  // pool cannot be empty by construction; fall back rather than return undefined if a
  // future change to the ban rule ever makes it so.
  const from = pool.length ? pool : list;
  return from[Math.floor(Math.random() * from.length)];
}

// Schedule one sound (plus its wake primer) at an absolute AudioContext time.
function scheduleHit(sound, when) {
  const now = audioCtx.currentTime;

  // Wake tone from PRIMER_LEAD before the sound until PRIMER_TAIL into it. With less room
  // than that (an immediate sound) it starts part-way in, at a whole period so the sine
  // enters at zero instead of with a click.
  let primerSrc = null;
  const primerAt = when - PRIMER_LEAD;
  const skip = Math.max(0, Math.ceil((now - primerAt) * PRIMER_FREQ) / PRIMER_FREQ);
  if (skip < PRIMER_LEAD) {
    primerSrc = audioCtx.createBufferSource();
    primerSrc.buffer = primerBuffer;
    primerSrc.connect(primerGain);
    primerSrc.start(primerAt + skip, skip);
  }

  const soundSrc = audioCtx.createBufferSource();
  soundSrc.buffer = sound.buffer;
  soundSrc.connect(masterGain);
  soundSrc.start(Math.max(now, when));

  const entry = { soundSrc, primerSrc, when, soundId: sound.id };
  soundSrc.onended = () => {
    if (audioCtx) { lastSoundEnd = audioCtx.currentTime; lastSoundWall = Date.now(); }
    scheduled = scheduled.filter(e => e !== entry);
    fillSchedule();   // top up as each one completes (foreground)
  };
  scheduled.push(entry);
  return entry;
}

// Fill the schedule out to the horizon (bounded by MAX_AHEAD).
function fillSchedule() {
  if (!running || !audioCtx) return;

  const now = audioCtx.currentTime;
  // Only drop entries whose onended must have been missed (a very long sound is well
  // under a minute). Anything more aggressive than this makes a playing sound
  // unreachable by clearScheduled(), so STOP stops scheduling but not the noise.
  scheduled = scheduled.filter(e => e.when > now - 60);

  const list = getArmedSounds();
  if (list.length === 0) { stopAnnoying(); return; }

  // If the page was frozen (or simply backgrounded) for longer than the horizon,
  // nextHitTime is far in the past. Without this clamp the loop below would queue
  // every missed hit and scheduleHit would collapse them all onto `now` — a wall of
  // up to MAX_AHEAD sounds firing simultaneously the moment the phone wakes up.
  // Drop the backlog and resume one fresh gap from here.
  if (nextHitTime < now) nextHitTime = now + computeGapMs() / 1000;

  // Always hold at least the next hit, however far out it is. With an interval longer
  // than the horizon (20 min, or a long custom one) nothing used to be queued until the
  // hit came within 10 min, so the countdown read "scheduling…" for half the gap and a
  // locked phone depended on JS waking up in time to queue it at all.
  const hasNext = () => scheduled.some(e => e.when > now);
  while ((nextHitTime < now + HORIZON_SEC || !hasNext()) && scheduled.length < MAX_AHEAD) {
    const sound = pickNextSound(list);
    scheduleHit(sound, nextHitTime);
    rememberPick(sound.id);
    nextHitTime += computeGapMs(sound) / 1000;
  }
  planNudges();
}

// Anti-auto-off nudges: a wake tone wherever the gap between wake signals (each hit's own
// primer counts as one) would otherwise exceed NUDGE_EVERY, planned out to the horizon.
// lastWake carries over between fills, so each fill only plans the stretch after it.
function planNudges() {
  const now = audioCtx.currentTime;
  nudges = nudges.filter(n => n.when > now - 60);
  // After a freeze lastWake can be far behind: nudge once now, not once per missed slot.
  if (lastWake < now - NUDGE_EVERY) lastWake = now - NUDGE_EVERY;
  const primers = scheduled.map(e => e.when - PRIMER_LEAD).filter(t => t > lastWake);
  const horizon = now + HORIZON_SEC;
  for (const t of [...primers, horizon]) {
    while (t - lastWake > NUDGE_EVERY) {
      lastWake += NUDGE_EVERY;
      scheduleNudge(lastWake);
    }
    if (t !== horizon) lastWake = Math.max(lastWake, t);
  }
}

function scheduleNudge(at) {
  const src = audioCtx.createBufferSource();
  src.buffer = primerBuffer;
  src.connect(primerGain);
  const when = Math.max(at, audioCtx.currentTime + 0.05);
  src.start(when);
  nudges.push({ src, when });
}

// Stop every nudge that starts after `after` (all of them by default).
function dropNudges(after = -Infinity) {
  nudges = nudges.filter(n => {
    if (n.when <= after) return true;
    try { n.src.stop(); } catch {}
    try { n.src.disconnect(); } catch {}
    return false;
  });
}

// Drop every hit that has not started yet and rebuild the horizon from the current
// settings. Used when the armed sounds or the interval change mid-session: without it the
// already-scheduled 30 minutes of hits keep using the OLD settings and the change appears
// to do nothing at all.
function rescheduleFromNow() {
  if (!running || !audioCtx) return;
  const now = audioCtx.currentTime;
  const keep = [];
  scheduled.forEach(e => {
    if (e.when <= now + 0.05) { keep.push(e); return; }   // already started — let it finish
    [e.soundSrc, e.primerSrc].forEach(src => {
      if (!src) return;
      try { src.onended = null; } catch {}
      try { src.stop(); } catch {}
      try { src.disconnect(); } catch {}
    });
  });
  scheduled = keep;
  // Future nudges were planned around the dropped hits. Replan from the last wake signal
  // that really happened, or a gap could run past NUDGE_EVERY. Erring older only makes
  // the next nudge come sooner.
  dropNudges(now);
  lastWake = Math.max(runStartedAt, lastSoundEnd,
                      ...nudges.map(n => n.when), ...keep.map(e => e.when - PRIMER_LEAD));
  // The hits we just dropped never made a sound, so they must not count as "recently
  // played" — otherwise toggling a sound mid-session bans clips the listener never heard.
  // `keep` is in ascending time order, so the tail is the most recent.
  recentIds = keep.slice(-AVOID_RECENT).map(e => e.soundId).reverse();
  const list = getArmedSounds();
  if (!list.length) { stopAnnoying(); return; }
  nextHitTime = now + computeGapMs() / 1000;
  fillSchedule();
  updateRunningStatus();
}

function clearScheduled() {
  dropNudges();
  scheduled.forEach(e => {
    [e.soundSrc, e.primerSrc].forEach(s => {
      if (!s) return;
      try { s.onended = null; } catch {}
      try { s.stop(); } catch {}
      try { s.disconnect(); } catch {}
    });
  });
  scheduled = [];
}

// ── Lifecycle ────────────────────────────────────────────────────────────────

function startAnnoying() {
  if (running) return;
  ensureAudio();
  if (!audioCtx) return;
  audioCtx.resume();

  const list = getArmedSounds();
  if (list.length === 0) {
    flashStatus('arm at least one sound');
    return;
  }

  // Test mode and a live session are mutually exclusive: renderTestMode() already stops a
  // run when test mode is switched on, but UNLEASH could still start one while it was on,
  // leaving every sound tap playing a preview instead of arming.
  if (testMode) {
    testMode = false;
    saveState();
    renderTestMode();
  }

  running = true;
  document.body.classList.add('running');
  // If a close was refused (a plain tab) the app is still alive and in use again, so
  // let deferred updates through once more.
  closing = false;
  recentIds = [];
  clearScheduled();
  runStartedAt = lastWake = audioCtx.currentTime;
  startKeepAlive();
  setMediaSession();
  syncRunNotification();

  if (startWithSound) {
    // Fire one sound right away (confirms it works / lets you gauge the volume).
    const first     = pickNextSound(list);
    // Far enough out to leave room for the wake primer. The Bluetooth speaker has been
    // idle up to this point, so this is the hit that most needs waking — and it was the
    // one hit that never got a primer at all.
    const firstWhen = audioCtx.currentTime + immediateLead();
    const entry     = scheduleHit(first, firstWhen);
    if (entry) entry.fired = true;      // flashed right here; don't flash again on the tick
    onFiredVisible(first);
    rememberPick(first.id);
    nextHitTime = firstWhen + (first.buffer?.duration ?? 0.5) + computeGapMs(first) / 1000;
  } else {
    // Discreet start: stay silent for the first interval so hitting UNLEASH isn't
    // given away by an immediate sound.
    nextHitTime = audioCtx.currentTime + computeGapMs() / 1000;
  }
  fillSchedule();
  startHeartbeat();

  setLaunchBtn();
  updateRunningStatus();
}

function stopAnnoying() {
  if (!running) return;
  running = false;
  document.body.classList.remove('running');

  clearScheduled();
  stopKeepAlive();
  stopHeartbeat();
  // 'none' would dismiss the notification outright, taking Resume with it. 'paused'
  // keeps the shade entry alive for as long as the platform chooses to hold it, so
  // Resume stays reachable. setMediaSession() below rebinds the handlers.
  // An open output stream holds a partial wakelock (roughly 12 mW -> 70 mW on an idle
  // device). Nothing released it before, so STOP left the phone awake indefinitely.
  // ensureAudio() / resume() bring it straight back on the next UNLEASH.
  // Whatever the state reads: a stop right after a start finds resume() still pending.
  if (audioCtx) audioCtx.suspend().catch(() => {});

  setLaunchBtn();
  setMediaSession();          // flip the shade to Resume
  syncRunNotification();      // nothing is running any more: drop the "running" card
  elHeroStatus.textContent = 'stopped, no sounds';
  elHeroSub.textContent = '';
  setHeroIdleArt();

  applyUpdateIfSafe(1500);   // a new build that landed mid-session lands now
}

// ── Close ────────────────────────────────────────────────────────────────────
//
// A web page cannot terminate its own OS process. Nothing in any browser exposes that,
// and on Android the system alone decides when to reclaim a process. What it CAN do is
// make the app stop holding things, which is the part that actually matters here: no
// queued sounds, no keep-alive, no lock-screen controls, and above all no open audio
// output stream — that last one is what pins a partial wakelock and keeps the phone from
// sleeping. After this the app is inert whether or not the window itself goes away.
//
// window.close() then closes the window. Per spec a script may only close a window it
// opened — but an INSTALLED app window counts, which is precisely why installing matters.
// In an ordinary browser tab it silently does nothing, so we detect that and say so
// rather than leaving a button that looks broken.
let closing = false;
let deleting = false;      // set by deleteApp(): shutdownApp then skips the close() screen

function shutdownApp() {
  closing = true;
  stopAnnoying();          // no-op when idle; stops the queue and suspends when running
  stopHeartbeat();
  stopKeepAlive();
  clearTimeout(previewStopTimer);

  // Drop the lock-screen controls, or the media notification outlives the app.
  clearMediaSession();
  closeRunNotification();

  // Release the keep-alive element and the blob: URL backing it.
  releaseKeepAliveEl();

  // close(), not suspend(): this is what hands the audio device back to the OS. Null the
  // reference too — ensureAudio() early-returns on a truthy audioCtx, so leaving a closed
  // one there would make UNLEASH silently dead if the window turns out to survive.
  if (audioCtx) {
    const ctx = audioCtx;
    audioCtx = null;
    try { ctx.close(); } catch {}
  }

  // Closing the context does NOT free the decoded audio: an AudioBuffer belongs to
  // whoever still references it, not to its context. Every sound's decoded PCM (plus the
  // primer) is the bulk of this app's memory, and it used to stay allocated after the X
  // for as long as the window lived. Drop it all so it can be collected. If the window
  // survives, the next UNLEASH or preview runs ensureAudio(), which rebuilds every buffer
  // (prepareSounds) and both gain nodes from scratch.
  SOUNDS.forEach(s => { s.buffer = null; });
  primerBuffer = null;
  masterGain = null;
  primerGain = null;

  // iOS: hand the audio session category back, so the OS stops treating this page as
  // a media player at all.
  try { if (navigator.audioSession) navigator.audioSession.type = 'auto'; } catch {}

  if (deleting) return;   // deleteApp() shows its own screen; the window must stay open

  try { window.close(); } catch {}

  // Still running a frame later? Then close() was refused — a plain tab. Say so.
  setTimeout(() => {
    if (!closing) return;
    elHeroEmoji.textContent  = '😴';
    elHeroStatus.textContent = 'closed, audio released';
    elHeroSub.textContent    = isStandalone()
      ? 'Swipe the app away to finish.'
      : 'A browser tab cannot close itself - close it yourself. Install the app for a real close.';
  }, 250);
}


// Two separate jobs, deliberately split so neither costs battery when it isn't needed:
//
//   * The countdown is cosmetic. It runs on requestAnimationFrame, which the browser
//     stops entirely the moment the page is hidden — so a pocketed phone spends zero
//     CPU on it. (The old build ran a 1 Hz setInterval that kept ticking, resuming the
//     context and writing to the DOM every second forever.)
//   * Topping the schedule up is not cosmetic, but it barely needs to run: every
//     scheduled sound tops the horizon up again from its own `onended`, and we also
//     top up on visibilitychange and on Page Lifecycle `resume`. The interval below is
//     only a safety net, so it ticks slowly.
function startHeartbeat() {
  stopHeartbeat();
  heartbeatId = setInterval(() => {
    if (!running) return;
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    fillSchedule();
  }, HEARTBEAT_MS);
  startCountdownLoop();
}

function stopHeartbeat() {
  if (heartbeatId) { clearInterval(heartbeatId); heartbeatId = null; }
  stopCountdownLoop();
}

let countdownRaf = null;
let lastCountdownPaint = 0;

function startCountdownLoop() {
  stopCountdownLoop();
  const frame = ts => {
    if (!running) { countdownRaf = null; return; }
    // The countdown only shows whole seconds; repainting it 60x a second is wasted work.
    if (ts - lastCountdownPaint >= 250) { lastCountdownPaint = ts; updateRunningStatus(); }
    countdownRaf = requestAnimationFrame(frame);
  };
  countdownRaf = requestAnimationFrame(frame);
}

function stopCountdownLoop() {
  if (countdownRaf) { cancelAnimationFrame(countdownRaf); countdownRaf = null; }
}

// ── Sound tap: arm/disarm, or preview in test mode ───────────────────────────

function onSoundClick(sound, btn) {
  if (testMode) previewSound(sound, btn);
  else          toggleSound(sound.id);
}

let previewStopTimer = null;

// Play a single sound right now (used by test mode). Goes through the same primer +
// keep-alive path as a real hit, so what you hear is what people will hear.
function previewSound(sound, btn) {
  ensureAudio();
  if (!audioCtx) return;
  audioCtx.resume();
  startKeepAlive();
  const lead  = immediateLead();
  const entry = scheduleHit(sound, audioCtx.currentTime + lead);
  if (entry) entry.fired = true;
  onFiredVisible(sound);

  if (btn) {
    btn.classList.remove('playing');
    void btn.offsetWidth;          // restart the pulse if tapped rapidly
    btn.classList.add('playing');
    setTimeout(() => btn.classList.remove('playing'), 420);
  }

  // Drop the keep-alive shortly after the preview so we don't hold the session open
  // when the app isn't actually running.
  clearTimeout(previewStopTimer);
  const doneMs = (lead + (sound.buffer?.duration ?? 1)) * 1000 + 1000;
  previewStopTimer = setTimeout(() => {
    if (running) return;
    stopKeepAlive();
    if (audioCtx) audioCtx.suspend().catch(() => {});   // an open output keeps the phone awake
  }, doneMs);
}

// ── Media Session ────────────────────────────────────────────────────────────

// Lock-screen / notification-shade controls.
//
// The Media Session API has a fixed vocabulary of actions; there is no "close" action, so
// the three the user wants map onto the three that exist:
//   play  -> resume   (shown only while stopped)
//   pause -> stop     (shown only while running)
//   stop  -> close the app entirely (shutdownApp)
// play and pause never appear together: the platform picks one based on playbackState,
// which is exactly the alternation we want. Setting a handler to null REMOVES the button,
// so the shade only ever offers the action that makes sense right now.
function setMediaSession() {
  if (!('mediaSession' in navigator)) return;
  // Sharing the speaker: metadata plus action handlers is what promotes this page to a
  // controllable media player, and Android answers that with full audio focus — the
  // music stops and these controls replace its lock-screen card. Giving up the shade
  // entry is the price of playing underneath it.
  if (mixWithMedia) { clearMediaSession(); return; }
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title:  'poltergeist.exe',
      artist: running ? 'running, sounds incoming' : 'stopped, no sounds',
      album:  'active noise confuser',
      artwork: [
        { src: './icons/icon-192.png', sizes: '192x192', type: 'image/png' },
        { src: './icons/icon-512.png', sizes: '512x512', type: 'image/png' },
      ],
    });
  } catch {}
  updateMediaSessionState();
}

// Hand the shade entry back: no metadata, no handlers, no playback state.
function clearMediaSession() {
  if (!('mediaSession' in navigator)) return;
  try {
    ['play', 'pause', 'stop', 'previoustrack', 'nexttrack']
      .forEach(a => navigator.mediaSession.setActionHandler(a, null));
    navigator.mediaSession.metadata = null;
    navigator.mediaSession.playbackState = 'none';
  } catch {}
}

function updateMediaSessionState() {
  if (!('mediaSession' in navigator)) return;
  const set = (action, fn) => {
    // An unsupported action throws rather than no-oping, and one throw would skip every
    // handler after it, so each is guarded independently.
    try { navigator.mediaSession.setActionHandler(action, fn); } catch {}
  };
  navigator.mediaSession.playbackState = running ? 'playing' : 'paused';
  set('play',  running ? null : () => startAnnoying());
  set('pause', running ? () => stopAnnoying() : null);
  set('stop',  () => shutdownApp());
  // Nothing here is seekable; leaving these bound would put dead scrub buttons in the
  // shade and push the ones that matter off the compact view.
  ['seekbackward', 'seekforward', 'seekto', 'previoustrack', 'nexttrack'].forEach(a => set(a, null));
}

// ── "Running" notification ───────────────────────────────────────────────────
//
// With Share the speaker on there is deliberately no media card (registering one takes
// the audio focus away from the music), which left a running prank invisible outside the
// app and no way to stop it from the shade. A plain Notifications API card fills that gap:
// it claims no audio focus at all, so the music keeps playing. It carries one action,
// Stop, handled in sw.js (notificationclick), which messages this page to stopAnnoying().
// silent: the card must never ding or buzz and give the prank away.
// With Share the speaker off the media card already shows state and Stop, so this one is
// closed rather than doubling it, unless another app took the output over: its card then
// stands where ours was (outputYielded).
const RUN_NOTE_TAG = 'poltergeist-running';

const runNoteWanted = () => running && (mixWithMedia || outputYielded);

function syncRunNotification() {
  if (runNoteWanted()) showRunNotification();
  else closeRunNotification();
}

async function showRunNotification() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
  try {
    // Asked on the first UNLEASH, which is a user gesture, so the prompt is allowed.
    if (Notification.permission === 'default' && !outputYielded) await Notification.requestPermission();
    if (Notification.permission !== 'granted') return;
    const reg = await navigator.serviceWorker.ready;
    if (!runNoteWanted()) return;   // stopped while the prompt was open
    await reg.showNotification('poltergeist.exe is running', {
      body: 'Sounds at random intervals.',
      tag: RUN_NOTE_TAG,
      icon: './icons/icon-192.png',
      silent: true,
      requireInteraction: true,
      actions: [{ action: 'stop', title: 'Stop' }],
    });
    // Stop was tapped during the await above: showNotification resolved after the close.
    if (!runNoteWanted()) closeRunNotification();
  } catch {}
}

async function closeRunNotification() {
  if (!('serviceWorker' in navigator)) return;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    if (!reg || !reg.getNotifications) return;
    (await reg.getNotifications({ tag: RUN_NOTE_TAG })).forEach(n => n.close());
  } catch {}
}

// ── Synthesized stand-in sounds ──────────────────────────────────────────────
// Rough but recognisable; only used until the real mp3s are dropped in.

function synthMeow(ctx) {
  const sr = ctx.sampleRate, dur = 0.6, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    const f = 520 + 240 * Math.sin(Math.PI * t / dur) + 18 * Math.sin(2 * Math.PI * 11 * t);
    const env = Math.sin(Math.PI * t / dur);
    let s = Math.sin(2 * Math.PI * f * t) * 0.6 + Math.sin(2 * Math.PI * f * 2 * t) * 0.2;
    ch[i] = s * env * 0.7;
  }
  return buf;
}

function synthBark(ctx) {
  const sr = ctx.sampleRate, dur = 0.5, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  const barks = [0.0, 0.26];
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let s = 0;
    barks.forEach(b => {
      const lt = t - b;
      if (lt >= 0 && lt < 0.16) {
        const env = Math.exp(-lt * 22) * (1 - Math.exp(-lt * 400));
        const f = 220 - 120 * lt;
        s += (Math.sin(2 * Math.PI * f * lt) + (Math.random() * 2 - 1) * 0.5) * env;
      }
    });
    ch[i] = s * 0.8;
  }
  return buf;
}

function synthDoorbell(ctx) {
  const sr = ctx.sampleRate, dur = 1.4, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  const tones = [{ at: 0.0, f: 660 }, { at: 0.5, f: 524 }];
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let s = 0;
    tones.forEach(tn => {
      const lt = t - tn.at;
      if (lt >= 0) {
        const env = Math.exp(-lt * 3.2);
        s += (Math.sin(2 * Math.PI * tn.f * lt) * 0.7 + Math.sin(2 * Math.PI * tn.f * 2 * lt) * 0.2) * env;
      }
    });
    ch[i] = s * 0.55;
  }
  return buf;
}

// Generic stand-in for sounds without a hand-tuned synth. Only ever heard if the
// real mp3 is missing — a neutral two-tone blip so the button still does something.
function synthBlip(ctx) {
  const sr = ctx.sampleRate, dur = 0.35, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  for (let i = 0; i < len; i++) {
    const t = i / sr, env = Math.sin(Math.PI * t / dur);
    ch[i] = (Math.sin(2 * Math.PI * 740 * t) * 0.5 + Math.sin(2 * Math.PI * 988 * t) * 0.3) * env * 0.6;
  }
  return buf;
}

function synthBird(ctx) {
  const sr = ctx.sampleRate, dur = 0.5, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  const chirps = [0.0, 0.16, 0.30];
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let s = 0;
    chirps.forEach(c => {
      const lt = t - c;
      if (lt >= 0 && lt < 0.1) {
        const env = Math.sin(Math.PI * lt / 0.1);
        const f = 2600 + 1600 * lt / 0.1;            // quick upward whistle
        s += Math.sin(2 * Math.PI * f * lt) * env;
      }
    });
    ch[i] = s * 0.5;
  }
  return buf;
}

function synthKnock(ctx) {
  const sr = ctx.sampleRate, dur = 0.7, len = Math.floor(sr * dur);
  const buf = ctx.createBuffer(1, len, sr), ch = buf.getChannelData(0);
  const knocks = [0.0, 0.18, 0.36];
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    let s = 0;
    knocks.forEach(k => {
      const lt = t - k;
      if (lt >= 0 && lt < 0.08) {
        const env = Math.exp(-lt * 80);
        s += ((Math.random() * 2 - 1) * 0.6 + Math.sin(2 * Math.PI * 90 * lt) * 0.8) * env;
      }
    });
    ch[i] = s * 0.9;
  }
  return buf;
}

// ── UI: elements ─────────────────────────────────────────────────────────────

const elHeroEmoji   = document.getElementById('hero-emoji');
// The hero holds inline pixel art at rest, but it is ALSO the flash target when a
// sound fires (it briefly shows that sound's emoji). Snapshot the art once at load so
// the idle look can be restored, instead of being destroyed by the first flash.
const HERO_IDLE_ART = elHeroEmoji.innerHTML;
function setHeroIdleArt() { elHeroEmoji.innerHTML = HERO_IDLE_ART; }
const elHeroStatus  = document.getElementById('hero-status');
const elHeroSub     = document.getElementById('hero-sub');
const elLaunch      = document.getElementById('btn-launch');
const elSkip        = document.getElementById('btn-skip');
const elVolume      = document.getElementById('volume');
const elVolumeValue = document.getElementById('volume-value');
const elSoundGroup  = document.getElementById('sound-group');
const elSoundHint   = document.getElementById('sound-hint');
const elSelectAllBtn = document.getElementById('select-all-btn');
const elIntervalGroup = document.getElementById('interval-group');
const elRandomToggle  = document.getElementById('randomize-toggle');
const elRandomSub   = document.getElementById('randomize-sub');
const elTestToggle  = document.getElementById('testmode-toggle');
const elTestSub     = document.getElementById('testmode-sub');
const elStartToggle = document.getElementById('startsound-toggle');
const elStartSub    = document.getElementById('startsound-sub');
const elMixToggle   = document.getElementById('mix-toggle');
const elMixSub      = document.getElementById('mix-sub');
const elInstallBtn  = document.getElementById('install-btn');
const elUpdateBtn   = document.getElementById('update-btn');
const elVersion     = document.getElementById('version');
const elHelpBtn     = document.getElementById('help-btn');
const elOfflineBadge= document.getElementById('offline-badge');
const elDeleteBtn   = document.getElementById('delete-btn');
const elDeletedLayer = document.getElementById('deleted-layer');
const elDeletedSub   = document.getElementById('deleted-sub');
const elDeletedReopen= document.getElementById('deleted-reopen-btn');

// Tabs
const elTabAnnoy     = document.getElementById('tab-annoy');
const elTabSettings  = document.getElementById('tab-settings');
const elPanelAnnoy   = document.getElementById('panel-annoy');
const elPanelSettings= document.getElementById('panel-settings');
const elTabInfo      = document.getElementById('tab-info');
const elPanelInfo    = document.getElementById('panel-info');

// Install instructions modal
const elInstallModalLayer   = document.getElementById('install-modal-layer');
const elInstallModal        = document.getElementById('install-modal');
const elInstallModalDismiss = document.getElementById('install-modal-dismiss');
const elInstallSummary      = document.getElementById('install-modal-summary');
const elInstallSteps        = document.getElementById('install-steps');
const elInstallCloseBtn     = document.getElementById('install-close-btn');
const elCloseBtn            = document.getElementById('close-btn');
// Wired here, not beside shutdownApp(): the handle is a `const` declared in this
// block, so referencing it any earlier is a temporal-dead-zone ReferenceError
// that aborts the whole script at load and leaves the page completely dead.
elCloseBtn.addEventListener('click', shutdownApp);
const elInstallProceedBtn   = document.getElementById('install-proceed-btn');
const elOpenChromeBtn       = document.getElementById('open-chrome-btn');

const elHelpModalLayer   = document.getElementById('help-modal-layer');
const elHelpModal        = document.getElementById('help-modal');
const elHelpModalDismiss = document.getElementById('help-modal-dismiss');
const elHelpDetailsBtn   = document.getElementById('help-details-btn');
const elHelpDetails      = document.getElementById('help-details');
const elHelpCloseBtn     = document.getElementById('help-close-btn');

const elModalLayer  = document.getElementById('custom-modal-layer');
const elModal       = document.getElementById('custom-modal');
const elModalDismiss= document.getElementById('custom-modal-dismiss');
const elCustomForm  = document.getElementById('custom-form');
const elCustomValue = document.getElementById('custom-value');
const elCustomError = document.getElementById('custom-error');
const elCustomCancel= document.getElementById('custom-cancel');
const elKeypad      = document.querySelector('.custom-keypad');

elVersion.textContent = APP_VERSION;

// ── UI: status ───────────────────────────────────────────────────────────────

let statusFlashTimer = null;

function flashStatus(msg) {
  elHeroStatus.textContent = msg;
  clearTimeout(statusFlashTimer);
  statusFlashTimer = setTimeout(() => {
    if (!running) elHeroStatus.textContent = idleStatus();
  }, 2200);
}

function idleStatus() {
  if (!window.AudioContext && !window.webkitAudioContext) return 'use a browser with Web Audio';
  if (testMode) return 'test mode, tap a sound to hear it';
  return getArmedSoundsCount() === 0 ? 'select at least one sound' : 'active noise confuser';
}

function getArmedSoundsCount() {
  return SOUNDS.filter(s => armed.has(s.id)).length;
}

// "3:58" for a minute or more, "45 sec" under a minute.
function formatCountdown(sec) {
  sec = Math.max(0, Math.ceil(sec));
  if (sec < 60) return `${sec} sec`;
  const m = Math.floor(sec / 60), s = sec % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

let lastCountdownText = '';

function updateRunningStatus() {
  if (!running) return;
  elHeroStatus.textContent = 'running, sounds incoming';
  const now = audioCtx.currentTime;

  // Flash the emoji when a hit actually STARTS. It used to be driven by onended, so the
  // visual arrived when the sound finished — up to ten seconds late on a long clip.
  scheduled.forEach(e => {
    if (!e.fired && e.when <= now) {
      e.fired = true;
      if (document.visibilityState === 'visible') {
        const sound = SOUNDS.find(x => x.id === e.soundId);
        if (sound) onFiredVisible(sound);
      }
    }
  });

  const next = scheduled
    .filter(e => e.when > now)
    .sort((a, b) => a.when - b.when)[0];
  let text;
  if (next) {
    // Name what is coming, not what just played. The prankster wants to know what to
    // expect; the victims are the ones who should be surprised.
    const s = SOUNDS.find(x => x.id === next.soundId);
    const label = s ? s.name.toLowerCase() : 'a sound';
    text = `next sound: ${label} in ${formatCountdown(next.when - now)}`;
  } else {
    text = 'next sound coming up';
  }
  // Only touch the DOM when the displayed value actually changes: hero-sub is
  // aria-live="polite", and rewriting it four times a second made a screen reader read
  // the countdown continuously.
  if (text !== lastCountdownText) {
    lastCountdownText = text;
    elHeroSub.textContent = text;
  }
}

function onFiredVisible(sound) {
  // The hero used to swap in the fired sound's emoji, which destroyed the pixel art and
  // told you what had ALREADY played. The upcoming sound is named in hero-sub instead;
  // here we only pulse the artwork.
  document.body.classList.remove('fired');
  void document.body.offsetWidth; // restart the animation
  document.body.classList.add('fired');
  setTimeout(() => document.body.classList.remove('fired'), 380);
}

function setLaunchBtn() {
  elLaunch.textContent = running ? 'Stop' : 'Activate';
  elSkip.classList.toggle('hidden', !running);
}

// ── UI: sound buttons ────────────────────────────────────────────────────────

// Rebuild the pager. Only for changes that affect every button (test mode, a fresh load of
// saved state) — for a single sound use refreshSoundBtn().
//
// Layout contract (css/styles.css, "Pages"): a row of page buttons, then a sideways scroller
// holding one full-width page per group; each page is the app's usual wrapping grid, so every
// sound of the page is visible at once. The page itself keeps scrolling vertically as normal;
// the scroller moves sideways only and never captures a vertical drag (see the CSS comment).
let pageRefs = [];       // { name, list, tab, sub, page } per drawn page, in order

function renderSounds() {
  // Keep the page in view across a rebuild.
  const keep = pageRefs.length ? currentPageIndex() : 0;
  elSoundGroup.innerHTML = '';
  pageRefs = [];

  const tabs = document.createElement('div');
  tabs.className = 'page-tabs';
  tabs.setAttribute('role', 'tablist');
  const pager = document.createElement('div');
  pager.className = 'pager';

  PAGES.forEach(pageName => {
    const list = SOUNDS.filter(x => x.page === pageName);
    if (!list.length) return;

    const tab = document.createElement('button');
    tab.type = 'button';
    tab.className = 'page-tab';
    tab.setAttribute('role', 'tab');
    const tabName = document.createElement('span');
    tabName.className = 'pt-name';
    tabName.textContent = pageName;
    const sub = document.createElement('span');
    sub.className = 'pt-sub';
    tab.append(tabName, sub);
    tabs.appendChild(tab);

    const page = document.createElement('div');
    page.className = 'page';
    page.id = 'sound-page-' + pageRefs.length;
    tab.setAttribute('aria-controls', page.id);
    page.setAttribute('role', 'tabpanel');
    page.setAttribute('aria-label', pageName);
    const grid = document.createElement('div');
    grid.className = 'page-grid';

    list.forEach(sound => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sound-btn' + (armed.has(sound.id) ? ' armed' : '') + (sound.isDemo ? ' demo' : '');
      btn.setAttribute('aria-pressed', armed.has(sound.id) ? 'true' : 'false');

      const emoji = document.createElement('span');
      emoji.className = 's-emoji';
      emoji.textContent = sound.emoji;

      const label = document.createElement('span');
      label.className = 's-label';
      const name = document.createElement('span');
      name.className = 's-name';
      name.textContent = sound.name;
      label.append(name);   // sub-text intentionally omitted — just the name

      btn.append(emoji, label);
      btn.addEventListener('click', () => onSoundClick(sound, btn));
      sound.btn = btn;
      grid.appendChild(btn);
    });

    page.appendChild(grid);
    pager.appendChild(page);
    pageRefs.push({ name: pageName, list, tab, sub, page });
  });

  elSoundGroup.append(tabs, pager);
  wirePager(pager, keep);
  updatePageTabs();
}

function currentPageIndex() {
  const pager = elSoundGroup.querySelector('.pager');
  if (!pager || !pageRefs.length) return 0;
  return Math.max(0, Math.min(pageRefs.length - 1, Math.round(pager.scrollLeft / Math.max(1, pager.clientWidth))));
}

// Each page button says how many of its sounds are armed, so a sound armed on another page
// is never invisible: "2 of 8 on" beats a silent selection you cannot see.
function updatePageTabs() {
  pageRefs.forEach(r => {
    const n = r.list.reduce((k, x) => k + (armed.has(x.id) ? 1 : 0), 0);
    r.sub.textContent = n ? n + ' of ' + r.list.length + ' on' : r.list.length + ' sounds';
    r.tab.classList.toggle('has-armed', n > 0);
  });
}

// Sideways paging. Touch needs nothing special: the pager is a plain overflow-x scroll-snap
// container, so a finger swipes it and a vertical drag still scrolls the page (it has no
// vertical overflow to capture). This adds: the page buttons, a pager height that follows the
// page in view, and click-and-drag for a mouse (Shift+wheel and trackpads already work
// natively; the plain wheel is left alone so it keeps scrolling the page).
function wirePager(pager, startIndex) {
  let current = 0, settle = null, lastW = 0;

  const goTo = (i, smooth) => pager.scrollTo({ left: i * pager.clientWidth, behavior: smooth ? 'smooth' : 'auto' });
  const mark = i => {
    current = i;
    pageRefs.forEach((r, k) => {
      r.tab.setAttribute('aria-selected', String(k === i));
      r.tab.tabIndex = k === i ? 0 : -1;
      r.page.inert = k !== i;
    });
  };
  // The height follows the page in view, but only once a swipe has come to rest, so nothing
  // below the pager jumps while a finger is down.
  const fit = () => { if (pageRefs[current]) pager.style.height = pageRefs[current].page.offsetHeight + 'px'; };

  pager.addEventListener('scroll', () => {
    mark(currentPageIndex());
    clearTimeout(settle);
    settle = setTimeout(fit, 140);
  }, { passive: true });

  pageRefs.forEach((r, i) => {
    r.tab.addEventListener('click', () => goTo(i, !matchMedia('(prefers-reduced-motion: reduce)').matches));
    r.tab.addEventListener('keydown', e => {
      const j = tabDestination(e, i, pageRefs.length);
      if (j === null) return;
      goTo(j, false);
      mark(j);
      pageRefs[j].tab.focus();
    });
  });

  // Re-seat on a WIDTH change (rotation, window resize); our own height changes must not
  // re-seat anything. A page changing height (the grid reflowing) refits the pager.
  if ('ResizeObserver' in window) {
    new ResizeObserver(() => {
      const w = pager.clientWidth;
      if (w === lastW) return;
      lastW = w;
      goTo(current, false);
      fit();
    }).observe(pager);
    const pageRO = new ResizeObserver(() => fit());
    pageRefs.forEach(r => pageRO.observe(r.page));
  } else {
    window.addEventListener('resize', () => { goTo(current, false); fit(); });
  }

  // Mouse drag. Pointer capture starts only after a 6 px move, so a plain click still reaches
  // its button; a drag that did move swallows the click it would otherwise end on. Snapping
  // is switched off while dragging (CSS .dragging) and the release settles on a page.
  let drag = null, swallow = false;
  pager.addEventListener('pointerdown', e => {
    if (e.pointerType !== 'mouse' || e.button !== 0) return;
    drag = { id: e.pointerId, x: e.clientX, left: pager.scrollLeft, start: currentPageIndex(), dx: 0, moved: false };
  });
  pager.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) return;
    drag.dx = e.clientX - drag.x;
    if (!drag.moved) {
      if (Math.abs(drag.dx) < 6) return;
      drag.moved = true;
      pager.setPointerCapture(e.pointerId);
      pager.classList.add('dragging');
    }
    pager.scrollLeft = drag.left - drag.dx;
  });
  const endDrag = () => {
    if (!drag) return;
    const d = drag;
    drag = null;
    if (!d.moved) return;
    swallow = true;
    setTimeout(() => { swallow = false; }, 0);
    pager.classList.remove('dragging');
    const w = pager.clientWidth;
    let target = Math.round((d.left - d.dx) / w);
    if (Math.abs(d.dx) > Math.min(60, w / 4)) target = d.start + (d.dx < 0 ? 1 : -1);   // a flick is enough
    goTo(Math.max(0, Math.min(pageRefs.length - 1, target)), true);
  };
  pager.addEventListener('pointerup', endDrag);
  pager.addEventListener('pointercancel', endDrag);
  pager.addEventListener('click', e => {
    if (swallow) { e.stopPropagation(); e.preventDefault(); }
  }, true);

  mark(startIndex);
  lastW = pager.clientWidth;
  goTo(startIndex, false);
  fit();
}

// In-place state update for one sound's button — no teardown, so a tap in flight is
// never lost and the pulse animation isn't interrupted.
function refreshSoundBtn(sound) {
  const btn = sound.btn;
  if (!btn) return;
  btn.classList.toggle('armed', armed.has(sound.id));
  btn.classList.toggle('demo', !!sound.isDemo);
  btn.setAttribute('aria-pressed', armed.has(sound.id) ? 'true' : 'false');
}

function toggleSound(id) {
  if (armed.has(id) && armed.size === 1) {
    flashStatus('arm another sound first');
    return;
  }
  if (armed.has(id)) armed.delete(id); else armed.add(id);
  saveState();
  const sound = SOUNDS.find(s => s.id === id);
  if (sound) refreshSoundBtn(sound);      // in place: never rebuild under the finger
  updateSelectAllBtn();
  setLaunchBtn();
  if (!running) elHeroStatus.textContent = idleStatus();
  else rescheduleFromNow();               // takes effect immediately, not in 30 minutes
}

// ── UI: interval buttons ─────────────────────────────────────────────────────

function renderIntervals() {
  elIntervalGroup.innerHTML = '';

  PRESETS.forEach(p => {
    const btn = makeIntervalBtn(p.label, p.tag, selectedIntervalMs === p.ms && !isCustomSelected());
    btn.addEventListener('click', () => setInterval_(p.ms));
    elIntervalGroup.appendChild(btn);
  });

  // Custom cell: sized in fitCustomCell() once the grid has actually laid out.
  const label = customSeconds ? formatMinutes(customSeconds) : 'Custom';
  const tag = customSeconds ? 'custom' : 'set';
  elCustomCell = makeIntervalBtn(label, tag, isCustomSelected());
  elCustomCell.addEventListener('click', openCustomModal);
  elIntervalGroup.appendChild(elCustomCell);
  fitCustomCell();
}

// The Custom button swallows the empty tail of the last preset row: 3 free cells -> it
// spans 3, 1 free cell -> it takes that one, a full row -> it gets its own row entire.
//
// The span cannot be written as a static rule. The grid is repeat(auto-fill, minmax(...)),
// so the column count is decided by the available width at layout time and changes when
// the window resizes or the phone rotates. The only honest source is the computed style
// after layout, which is why this is measured rather than declared.
let elCustomCell = null;

function gridColumnCount(el) {
  // getComputedStyle resolves auto-fill to the used track list ("84px 84px ..."), so the
  // number of entries IS the column count. A hidden panel has no tracks: it reports
  // "none", and we simply wait for the ResizeObserver to fire when the tab is shown.
  const tracks = getComputedStyle(el).gridTemplateColumns;
  if (!tracks || tracks === 'none') return 0;
  return tracks.split(' ').filter(Boolean).length;
}

function fitCustomCell() {
  if (!elCustomCell) return;
  const cols = gridColumnCount(elIntervalGroup);
  if (!cols) return;
  const tail = PRESETS.length % cols;               // cells already used in the last row
  const span = tail === 0 ? cols : cols - tail;     // exact fit, so it never wraps early
  const value = span > 1 ? `span ${span}` : '';
  // Only write on a real change: this runs from a ResizeObserver, and an unconditional
  // style write on every callback is how you get a resize loop.
  if (elCustomCell.style.gridColumn !== value) elCustomCell.style.gridColumn = value;
}

if (window.ResizeObserver) {
  new ResizeObserver(() => fitCustomCell()).observe(elIntervalGroup);
} else {
  window.addEventListener('resize', fitCustomCell);
}

function makeIntervalBtn(label, tag, selected) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('aria-pressed', String(selected));
  btn.className = 'interval-btn' + (selected ? ' selected' : '');
  const main = document.createElement('span');
  main.textContent = label;
  btn.appendChild(main);
  if (tag) {
    const t = document.createElement('span');
    t.className = 'i-tag';
    t.textContent = tag;
    btn.appendChild(t);
  }
  return btn;
}

function isCustomSelected() {
  return customSeconds != null && selectedIntervalMs === customSeconds * 1000
    && !PRESETS.some(p => p.ms === selectedIntervalMs);
}

function setInterval_(ms) {
  selectedIntervalMs = ms;
  saveState();
  renderIntervals();
  elIntervalGroup.querySelector('.selected')?.focus();
  rescheduleFromNow();   // a running session picks the new gap up straight away
}

function formatSeconds(sec) {
  if (sec % 60 === 0 && sec >= 60) return `${sec / 60}m`;
  return `${sec}s`;
}

// For the Custom button label: prefer minutes when the value is exact minutes.
function formatMinutes(sec) {
  if (sec % 60 === 0 && sec >= 60) return `${sec / 60} min`;
  return `${sec} sec`;
}

// ── UI: custom interval modal ────────────────────────────────────────────────

let customDraft = '';
// Keep exact seconds across a round trip through the rounded minutes display.
let originalSeconds = null;
let customUnit  = 'min'; // 'min' (default) or 'sec'

const elCustomUnitBtn = document.getElementById('custom-unit-btn');

function openCustomModal() {
  originalSeconds = null;
  // Convert stored seconds to display unit
  if (customSeconds) {
    if ((customUnit === 'min' || customSeconds > 3600) && customSeconds % 60 === 0) {
      customUnit = 'min';
      customDraft = String(customSeconds / 60);
    } else {
      customUnit  = 'sec';
      customDraft = String(customSeconds);
    }
  } else {
    customDraft = '';
  }
  elCustomError.textContent = '';
  renderCustomDisplay();
  elModalLayer.classList.remove('hidden');
  setModalOpen(true);
  requestAnimationFrame(() => elModal.focus());
}

function closeCustomModal() {
  if (elModalLayer.classList.contains('hidden')) return;
  elModalLayer.classList.add('hidden');
  setModalOpen(false);
  elCustomCell.focus();
  elCustomError.textContent = '';
}

function renderCustomDisplay() {
  elCustomValue.textContent = customDraft || '--';
  // Seconds were always supported, but a lone "MIN" reads as a unit label rather than a
  // control, so nobody found the switch. Show both options with the active one latched.
  elCustomUnitBtn.innerHTML = '';
  for (const u of ['sec', 'min']) {
    const span = document.createElement('span');
    span.className = 'unit-opt' + (customUnit === u ? ' on' : '');
    span.textContent = u.toUpperCase();
    elCustomUnitBtn.appendChild(span);
  }
  elCustomUnitBtn.setAttribute('aria-label',
    'Unit: ' + (customUnit === 'min' ? 'minutes' : 'seconds') + '. Tap to switch.');
}

function toggleCustomUnit() {
  const val = parseInt(customDraft, 10);
  if (customUnit === 'min') {
    if (val > 60) {
      elCustomError.textContent = 'Use minutes for gaps over 3600 seconds.';
      return;
    }
    customUnit = 'sec';
    customDraft = originalSeconds ?? (val > 0 ? String(val * 60) : '');
  } else {
    originalSeconds = customDraft;
    customUnit = 'min';
    // sec -> min used to blank the field for anything that wasn't a whole number of
    // minutes, so typing 90 and tapping MIN silently threw the number away. Round to the
    // nearest minute (never below 1) and keep the value.
    customDraft = (val && val > 0) ? String(Math.max(1, Math.min(360, Math.round(val / 60)))) : '';
  }
  elCustomError.textContent = '';
  renderCustomDisplay();
}

function applyKey(key) {
  const max = customUnit === 'min' ? 3 : 4; // max digits
  if (customDraft.length >= max) return;
  originalSeconds = null;
  customDraft = customDraft === '0' ? key : customDraft + key;
  renderCustomDisplay();
}

function submitCustom() {
  const val = parseInt(customDraft, 10);
  if (customUnit === 'min') {
    if (!val || val < 1 || val > 360) {
      elCustomError.textContent = 'Enter 1 to 360 minutes.';
      return;
    }
    customSeconds = val * 60;
  } else {
    if (!val || val < 1 || val > 3600) {
      elCustomError.textContent = 'Enter 1 to 3600 seconds.';
      return;
    }
    customSeconds = val;
  }
  selectedIntervalMs = customSeconds * 1000;
  saveState();
  renderIntervals();
  rescheduleFromNow();
  closeCustomModal();
}

elCustomUnitBtn.addEventListener('click', e => {
  if (e.target.closest('.unit-opt.on')) return;
  toggleCustomUnit();
});

// ── UI: help modal ───────────────────────────────────────────────────────────

function openHelpModal() {
  elHelpModalLayer.classList.remove('hidden');
  setModalOpen(true);
  requestAnimationFrame(() => elHelpModal.focus());
}

function closeHelpModal() {
  if (elHelpModalLayer.classList.contains('hidden')) return;
  elHelpModalLayer.classList.add('hidden');
  setModalOpen(false);
  elHelpBtn.focus();
}

elHelpBtn.addEventListener('click', openHelpModal);
elHelpModalDismiss.addEventListener('click', closeHelpModal);
elHelpCloseBtn.addEventListener('click', closeHelpModal);
elHelpDetailsBtn.addEventListener('click', () => {
  const nowHidden = elHelpDetails.classList.toggle('hidden');
  elHelpDetailsBtn.setAttribute('aria-expanded', String(!nowHidden));
  elHelpDetailsBtn.textContent = nowHidden ? '+ more details' : '- less';
});

// ── UI: tabs (Annoy / Settings / Info) ───────────────────────────────────────
// Pure show/hide. Defaults to Annoy on load so the countdown is visible while
// running. Table-driven so a fourth tab is one line, not another boolean.

const TABS = [
  { name: 'annoy',    tab: () => elTabAnnoy,    panel: () => elPanelAnnoy },
  { name: 'settings', tab: () => elTabSettings, panel: () => elPanelSettings },
  { name: 'info',     tab: () => elTabInfo,     panel: () => elPanelInfo },
];

function showTab(name) {
  const target = TABS.some(t => t.name === name) ? name : 'annoy';
  TABS.forEach(t => {
    const on = t.name === target;
    t.tab().tabIndex = on ? 0 : -1;
    t.panel().classList.toggle('hidden', !on);
    t.tab().setAttribute('aria-selected', on ? 'true' : 'false');
  });
  // Jump back to the top when switching, in case the previous panel was scrolled.
  window.scrollTo(0, 0);
}

function tabDestination(e, i, count) {
  if (e.altKey || e.ctrlKey || e.metaKey) return null;
  const targets = { ArrowLeft: (i + count - 1) % count, ArrowRight: (i + 1) % count,
                    Home: 0, End: count - 1 };
  if (!Number.isInteger(targets[e.key])) return null;
  e.preventDefault();
  return targets[e.key];
}

TABS.forEach((t, i) => {
  t.tab().tabIndex = i === 0 ? 0 : -1;
  t.tab().addEventListener('click', () => showTab(t.name));
  t.tab().addEventListener('keydown', e => {
    const j = tabDestination(e, i, TABS.length);
    if (j === null) return;
    showTab(TABS[j].name);
    TABS[j].tab().focus();
  });
});

// ────────────────────────────────────────────────────────────────────────────

elCustomForm.addEventListener('submit', e => { e.preventDefault(); submitCustom(); });
elKeypad.addEventListener('click', e => {
  const btn = e.target.closest('button');
  if (!btn) return;
  elCustomError.textContent = '';
  originalSeconds = null;
  if (btn.dataset.key) applyKey(btn.dataset.key);
  else if (btn.dataset.action === 'clear') { customDraft = ''; renderCustomDisplay(); }
  else if (btn.dataset.action === 'backspace') { customDraft = customDraft.slice(0, -1); renderCustomDisplay(); }
});
elCustomCancel.addEventListener('click', closeCustomModal);
elModalDismiss.addEventListener('click', closeCustomModal);
document.addEventListener('keydown', e => {
  if (!elInstallModalLayer.classList.contains('hidden')) {
    if (e.key === 'Escape') closeInstallModal();
    return;
  }
  if (!elHelpModalLayer.classList.contains('hidden')) {
    if (e.key === 'Escape') closeHelpModal();
    return;
  }
  if (elModalLayer.classList.contains('hidden')) return;
  if (e.key === 'Escape') return closeCustomModal();
  if (e.key === 'Enter' && !e.target.closest('button')) { e.preventDefault(); return submitCustom(); }
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (/^[0-9]$/.test(e.key) || e.key === 'Backspace') {
    e.preventDefault();
    elModal.focus({ preventScroll: true }); // Enter submits after typing, even after a unit click
    elCustomError.textContent = '';
    if (e.key === 'Backspace') {
      originalSeconds = null;
      customDraft = customDraft.slice(0, -1);
      renderCustomDisplay();
    } else applyKey(e.key);
  }
});

// ── UI: randomize toggle ─────────────────────────────────────────────────────

function renderRandomize() {
  elRandomToggle.setAttribute('aria-checked', randomize ? 'true' : 'false');
  elRandomSub.textContent = randomize ? 'gaps wobble 0.75x-1.25x' : 'exact, fixed intervals';
}

elRandomToggle.addEventListener('click', () => {
  randomize = !randomize;
  saveState();
  renderRandomize();
  rescheduleFromNow();
});

// ── UI: test mode toggle ─────────────────────────────────────────────────────
// When on, tapping any sound plays it (preview) instead of arming/disarming.

function renderTestMode() {
  elTestToggle.setAttribute('aria-checked', testMode ? 'true' : 'false');
  elTestSub.textContent = testMode ? 'tap sounds to hear' : 'preview each sound';
  document.body.classList.toggle('test-mode', testMode);
  updateSoundHint();
  if (testMode && running) stopAnnoying(); // test mode exits active session
  if (!running) elHeroStatus.textContent = idleStatus();
}

function updateSoundHint() {
  elSoundHint.textContent = testMode ? '🔊 tap to hear' : 'tap to arm';
}

// Select all / Deselect all. One button, and its label states what the NEXT tap does,
// so it flips to "Deselect all" only once every sound is armed.
function allArmed() {
  return SOUNDS.length > 0 && armed.size >= SOUNDS.length;
}

function updateSelectAllBtn() {
  elSelectAllBtn.textContent = allArmed() ? 'Deselect all' : 'Select all';
  updatePageTabs();
}

function toggleSelectAll() {
  if (allArmed()) {
    armed.clear();
    // Never strand the app with nothing armed: UNLEASH would be dead and the reason
    // would not be obvious. Deselecting everything keeps the cat, the same floor the
    // first run starts from.
    armed.add((SOUNDS.find(x => x.id === 'cat') || SOUNDS[0]).id);
  } else {
    SOUNDS.forEach(x => armed.add(x.id));
  }
  saveState();
  SOUNDS.forEach(refreshSoundBtn);        // in place; never rebuild under the finger
  updateSelectAllBtn();
  setLaunchBtn();
  if (!running) elHeroStatus.textContent = idleStatus();
  else rescheduleFromNow();               // mid-session changes apply immediately
}

elSelectAllBtn.addEventListener('click', toggleSelectAll);

elTestToggle.addEventListener('click', () => {
  testMode = !testMode;
  saveState();
  renderTestMode();
});

// ── UI: start-with-a-sound toggle ────────────────────────────────────────────
// On  → UNLEASH fires one sound immediately (confirm it works / gauge volume).
// Off → stays silent for the first interval, so starting isn't given away.

function renderStartSound() {
  elStartToggle.setAttribute('aria-checked', startWithSound ? 'true' : 'false');
  elStartSub.textContent = startWithSound ? 'fires one instantly' : 'waits (discreet)';
}

elStartToggle.addEventListener('click', () => {
  startWithSound = !startWithSound;
  saveState();
  renderStartSound();
});

// ── UI: share-the-speaker toggle ─────────────────────────────────────────────
// On  → mix into whatever is already playing (the point of the relative audio slider:
//        the prank sits underneath the music instead of replacing it).
// Off → take the output over, which is what buys locked-screen playback on an iPhone
//        and the Resume/Stop controls in the notification shade.
// Safe to flip mid-session: everything it changes is re-applied right here.

function renderMixMode() {
  elMixToggle.setAttribute('aria-checked', mixWithMedia ? 'true' : 'false');
  elMixSub.textContent = mixWithMedia
    ? 'plays under your music'
    : 'takes over (lock-screen safe)';
}

elMixToggle.addEventListener('click', () => {
  mixWithMedia = !mixWithMedia;
  saveState();
  renderMixMode();
  applyAudioSessionType();
  // The keep-alive element and the shade entry are the two things that claim the
  // output, so both have to be rebuilt under the new rule — but only while a session
  // is actually live; when idle there is nothing holding anything.
  if (running) {
    startKeepAlive();
    setMediaSession();
    syncRunNotification();    // one card at a time: the media card or the "running" one
  } else if (mixWithMedia) {
    releaseKeepAliveEl();
    clearMediaSession();
  }
});

// ── Buttons: launch + test ───────────────────────────────────────────────────

elLaunch.addEventListener('click', () => { running ? stopAnnoying() : startAnnoying(); });

// Skip ahead: play a sound now and restart the countdown from this moment.
function skipNow() {
  if (!running || !audioCtx) return;
  const list = getArmedSounds();
  if (!list.length) return;
  audioCtx.resume();
  const lead = immediateLead();   // before clearScheduled(), which hides a playing sound
  clearScheduled();
  lastWake = audioCtx.currentTime;  // the planned nudges are gone; this sound wakes it now
  const s = pickNextSound(list);
  const when = audioCtx.currentTime + lead;         // room for the wake primer
  const entry = scheduleHit(s, when);
  if (entry) entry.fired = true;
  onFiredVisible(s);
  rememberPick(s.id);
  nextHitTime = when + (s.buffer?.duration ?? 0.5) + computeGapMs(s) / 1000;
  fillSchedule();
  updateRunningStatus();
}

elSkip.addEventListener('click', skipNow);

// Relative audio. 'input' fires continuously while dragging so the change is audible as
// you move; the write to storage is deferred to 'change' so a drag is one save, not fifty.
elVolume.addEventListener('input',  () => { volumePct = Number(elVolume.value); applyVolume(false); });
elVolume.addEventListener('change', () => { volumePct = Number(elVolume.value); applyVolume(true);  });

// ── Persistence ──────────────────────────────────────────────────────────────

// Storage keys keep their pre-rename names on purpose. localStorage is scoped to the
// ORIGIN, not the path, so reusing them carries armed sounds, interval and toggles
// across the move from /sound-annoyer/ to /poltergeist/. Renaming them would silently
// reset every setting for anyone who had used the app before.
const STATE_KEY = 'soundannoyer-state';

function saveState() {
  try {
    localStorage.setItem(STATE_KEY, JSON.stringify({
      armed: [...armed],
      intervalMs: selectedIntervalMs,
      customSeconds,
      randomize,
      testMode,
      startWithSound,
      mixWithMedia,
      volumePct,
    }));
  } catch {}
}

function loadState() {
  let s = null;
  try { s = JSON.parse(localStorage.getItem(STATE_KEY)); } catch {}
  if (s && Array.isArray(s.armed)) {
    s.armed.forEach(id => { if (SOUNDS.some(x => x.id === id)) armed.add(id); });
    // Saved ids that no longer exist (a renamed sound, an older schema) used to leave the
    // app with nothing armed and no hint why. Fall back to the first-run behaviour.
    if (!armed.size) armed.add((SOUNDS.find(x => x.id === 'cat') || SOUNDS[0]).id);
    if (typeof s.intervalMs === 'number') selectedIntervalMs = s.intervalMs;
    if (Number.isInteger(s.customSeconds) && s.customSeconds > 0 && s.customSeconds <= 21600) customSeconds = s.customSeconds;
    if (typeof s.randomize === 'boolean') randomize = s.randomize;
    if (typeof s.testMode === 'boolean') testMode = s.testMode;
    if (typeof s.startWithSound === 'boolean') startWithSound = s.startWithSound;
    if (typeof s.mixWithMedia === 'boolean') mixWithMedia = s.mixWithMedia;
    if (typeof s.volumePct === 'number' && isFinite(s.volumePct))
      volumePct = Math.min(100, Math.max(0, Math.round(s.volumePct)));

    // Guarantee a button is always selected: if the saved interval is neither a
    // preset nor the saved custom value, fall back to the default.
    const matchesPreset = PRESETS.some(p => p.ms === selectedIntervalMs);
    const matchesCustom = customSeconds && selectedIntervalMs === customSeconds * 1000;
    if (!matchesPreset && !matchesCustom) selectedIntervalMs = 240000;
  } else {
    // First run: arm ONE sound (the cat — the app's signature prank), not all twelve.
    // Arming everything made the grid read as "all selected" at a glance and buried the
    // fact that these are choices; starting from one makes the toggling obvious.
    armed.add((SOUNDS.find(x => x.id === 'cat') || SOUNDS[0]).id);
  }
}

// ── PWA: install ─────────────────────────────────────────────────────────────
// Android / desktop fire `beforeinstallprompt` → we trigger the native prompt.
// iOS Safari never does, so the Install button instead opens step-by-step
// "Add to Home Screen" instructions. The button always shows (so iPhone users get
// it too) unless the app is already running standalone.

let deferredPrompt = window.deferredPrompt || null;

function isStandalone() {
  // Not just 'standalone': display_override lists minimal-ui, and Android can launch a
  // WebAPK fullscreen. Any of them means we are running as an installed app.
  return ['standalone', 'minimal-ui', 'fullscreen', 'window-controls-overlay']
           .some(mode => window.matchMedia(`(display-mode: ${mode})`).matches)
      || window.navigator.standalone === true;
}

function isIOS() {
  const ua = navigator.userAgent || '';
  // iPadOS 13+ reports as desktop Safari, so also treat touch-capable Mac as iOS.
  return /iphone|ipad|ipod/i.test(ua)
      || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

// Brave matters here in a way it doesn't for an ordinary PWA. Only Chrome (on a device
// with Google Mobile Services) and Samsung Internet mint a WebAPK — a real Android app
// package. Brave, despite being Chromium and despite firing beforeinstallprompt, only
// creates a home-screen shortcut. No app-drawer entry, and — the part that actually bites
// this app — no entry under Settings → Apps, so there is no per-app battery-optimization
// toggle to set to Unrestricted. Locked-screen playback is measurably less reliable there.
let isBrave = false;
if (navigator.brave && navigator.brave.isBrave) {
  navigator.brave.isBrave().then(v => { isBrave = !!v; renderInstallAdvice(); }).catch(() => {});
}

// ── Which browser can install this properly? ─────────────────────────────────
//
// Shared by poltergeist.exe, the meditation timer and the Pig Game (same rules, own copy
// in each app so each stays self-contained and offline):
//  * Android: only Chrome (with Google services) and Samsung Internet (on Samsung phones)
//    mint a WebAPK, a real installed app with offline storage of its own. Brave, Firefox,
//    Edge, Opera and in-app browsers only add a shortcut that opens the site in them.
//  * iPhone: since iOS 16.4 Safari, Chrome, Edge and Firefox can all Add to Home Screen,
//    so only in-app browsers (Instagram, WhatsApp, ...) and older iOS need Safari.
// Returns { text, wrong }: `wrong` = this browser cannot install it, say so up front.
function installAdvice() {
  if (isStandalone()) return { text: '', wrong: false };
  const ua = navigator.userAgent || '';
  const inApp = /FBAN|FBAV|Instagram|Line\/|Snapchat|TikTok|musical_ly|WhatsApp|GSA\/|; wv\)/i.test(ua);
  if (/android/i.test(ua)) {
    if (/SamsungBrowser/i.test(ua) && !inApp) {
      return { text: '✓ Samsung Internet can install this. Tap Install for offline use.', wrong: false };
    }
    const chrome = /Chrome\/\d/.test(ua) && !inApp && !isBrave &&
      !/EdgA|OPR\/|Opera|Firefox|YaBrowser|Vivaldi|DuckDuckGo|UCBrowser|MiuiBrowser|HuaweiBrowser/i.test(ua);
    return chrome
      ? { text: '✓ You are in Chrome. Tap Install for offline use.', wrong: false }
      : { text: '📲 Open this page in Chrome to install it for offline use.', wrong: true };
  }
  if (isIOS()) {
    const m = ua.match(/OS (\d+)_(\d+)/);
    const ver = m ? parseInt(m[1], 10) + parseInt(m[2], 10) / 100 : 99;   // iPadOS reports as Mac
    const safari = !/CriOS|FxiOS|EdgiOS|OPiOS/.test(ua) && !inApp;
    if (inApp || (!safari && ver < 16.04)) {
      return { text: '📲 Open this page in Safari to install it for offline use.', wrong: true };
    }
    return { text: 'For offline use: tap Share, then Add to Home Screen.', wrong: false };
  }
  return { text: '', wrong: false };   // desktop: the Install button covers it
}

// Settings always shows the advice on a phone; the Annoy tab shows it only when this
// browser cannot install the app, because that is the one case worth interrupting for.
function renderInstallAdvice() {
  const { text, wrong } = installAdvice();
  const note = document.getElementById('install-note');
  const banner = document.getElementById('install-banner');
  if (note)   { note.textContent = text; note.hidden = !text; }
  if (banner) { banner.textContent = wrong ? text : ''; banner.hidden = !wrong; }
}

const INSTALLED_KEY = 'soundannoyer-installed';

function wasInstalled() {
  try { return localStorage.getItem(INSTALLED_KEY) === '1'; } catch { return false; }
}

function refreshInstallUI() {
  renderInstallAdvice();
  if (isStandalone()) {
    // Definitive: we ARE the installed app. Nothing to do here.
    elInstallBtn.textContent = '✓ Installed';
    elInstallBtn.disabled = true;
    return;
  }
  // isStandalone() is only true inside the installed app, so the ordinary tab the user
  // installed FROM used to keep offering to install something they already had. The
  // remembered appinstalled flag fixes the label — but deliberately does NOT disable the
  // button. A remembered flag can outlive the install (they uninstalled, they cleared the
  // app, they are on a second device), and a permanently dead Install button is exactly
  // the "install is broken" symptom this whole pass exists to remove.
  elInstallBtn.textContent = wasInstalled() ? '✓ Installed, install again?' : '📲 Install to Home Screen';
  elInstallBtn.disabled = false;
}

window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault();          // keep our own button in charge of the prompt
  deferredPrompt = e;
  window.deferredPrompt = e;
  // Chrome does not fire this event while the app IS installed, so receiving it proves
  // it is not — which is how the remembered flag recovers if the user uninstalls.
  try { localStorage.removeItem(INSTALLED_KEY); } catch {}
  refreshInstallUI();
});

window.addEventListener('appinstalled', () => {
  deferredPrompt = null;
  window.deferredPrompt = null;
  try { localStorage.setItem(INSTALLED_KEY, '1'); } catch {}
  closeInstallModal();
  refreshInstallUI();
});

// Fire the browser's own install dialog. prompt() is one-shot per event instance and
// needs transient user activation, so this must run inside a click handler.
async function firePrompt() {
  const e = deferredPrompt;
  if (!e) return false;
  deferredPrompt = null;
  window.deferredPrompt = null;
  try {
    await e.prompt();
    await e.userChoice;
  } catch {
    // prompt() can reject without consuming the event (no transient activation, for
    // instance). Put it back so the next tap still gets the native dialog rather than
    // silently doing nothing.
    deferredPrompt = e;
    window.deferredPrompt = e;
    refreshInstallUI();
    return false;
  }
  refreshInstallUI();
  return true;
}

elInstallBtn.addEventListener('click', async () => {
  if (isStandalone()) return;
  // Brave DOES fire beforeinstallprompt (it is Chromium) but only ever produces a
  // home-screen shortcut. Going straight to the native dialog there would silently give
  // the user the worse outcome and they would never see the explanation, so on Brave we
  // always show the sheet first and let them choose.
  if (deferredPrompt && !isBrave) { firePrompt(); return; }
  openInstallModal();          // iOS, Brave, or no live prompt
});

// Install instructions modal (platform-specific steps).
function installSteps() {
  // Since iOS 16.4 Chrome, Edge and Firefox can Add to Home Screen too, so "open Safari"
  // is only a step where installAdvice() says this browser cannot (in-app, older iOS).
  const wrong = installAdvice().wrong;
  if (isIOS()) {
    return [
      ...(wrong ? ['Open this page in Safari first.'] : []),
      'Tap the Share button, the square with an upward arrow.',
      'Choose "Add to Home Screen", then tap "Add".',
    ];
  }
  if (/android/i.test(navigator.userAgent || '')) {
    if (isBrave) {
      return [
        'Brave can only add a shortcut, not a real installed app.',
        'For reliable locked-screen sounds, open this page in Chrome instead.',
        'Then: menu (⋮) → "Install app" → Confirm.',
      ];
    }
    return [
      ...(wrong ? ['This browser only adds a shortcut. Open this page in Chrome first.'] : []),
      'Open the browser menu (⋮, top-right).',
      'Tap "Install app" or "Add to Home screen".',
      'Confirm. It installs and runs offline.',
    ];
  }
  return [
    'Click the install icon in the address bar (⊕ / a small screen icon).',
    'Or open the browser menu and choose "Install poltergeist.exe".',
    'Confirm. It opens as its own app and runs offline.',
  ];
}

// Dialog layers sit outside main. Block background controls until dismissal.
function setModalOpen(open) {
  document.querySelector('main').inert = open;
  document.body.classList.toggle('modal-open', open);
}

function openInstallModal() {
  elInstallSummary.textContent = isBrave
    ? 'Heads up: Brave only makes a shortcut, so Android gives the app no battery '
      + 'settings of its own, so sounds are more likely to stop while the screen is off. '
      + 'Install from Chrome for the reliable version.'
    : 'Install poltergeist.exe as an app. Works fully offline, and locked-screen playback '
      + 'is more reliable once installed.';
  elInstallSteps.innerHTML = '';
  installSteps().forEach(step => {
    const li = document.createElement('li');
    li.textContent = step;
    elInstallSteps.appendChild(li);
  });
  // Only Chrome (with Google Mobile Services) and Samsung Internet mint a WebAPK — a
  // real Android package with its own app-drawer and Settings -> Apps entry, and so its
  // own battery toggle. Brave makes a bare shortcut, so offer a one-tap hop to Chrome.
  const canHopToChrome = isBrave && /android/i.test(navigator.userAgent || '');
  elOpenChromeBtn.classList.toggle('hidden', !canHopToChrome);
  // Offer the native dialog as the explicit second choice when one is available.
  elInstallProceedBtn.classList.toggle('hidden', !deferredPrompt);
  elInstallModalLayer.classList.remove('hidden');
  setModalOpen(true);
  requestAnimationFrame(() => elInstallModal.focus());
}

function closeInstallModal() {
  if (elInstallModalLayer.classList.contains('hidden')) return;
  elInstallModalLayer.classList.add('hidden');
  setModalOpen(false);
  elInstallBtn.focus();
}

elInstallModalDismiss.addEventListener('click', closeInstallModal);
elInstallCloseBtn.addEventListener('click', closeInstallModal);
elInstallProceedBtn.addEventListener('click', async () => {
  closeInstallModal();
  await firePrompt();
});

// Reopen this exact page in Chrome. An Android `intent:` URL with an explicit package is
// the only way a web page can hand itself to another browser; if Chrome is not installed
// the intent falls through to the Play Store listing via S.browser_fallback_url.
elOpenChromeBtn.addEventListener('click', () => {
  const here = location.href.replace(/^https?:\/\//, '');
  const store = 'https://play.google.com/store/apps/details?id=com.android.chrome';
  location.href = 'intent://' + here
    + '#Intent;scheme=https;package=com.android.chrome'
    + ';S.browser_fallback_url=' + encodeURIComponent(store) + ';end';
});

// ── PWA: update + freshness (offline-safe, app-scoped) ───────────────────────
//
// The contract from context.md: never permanently stuck on a stale build when online,
// never bricked when offline. Three mechanisms, weakest-to-strongest:
//
//   1. Automatic — the service worker lifecycle. A bumped VERSION in sw.js installs a
//      new worker, which precaches with cache:'reload' and takes over; controllerchange
//      then reloads us once into the new build (never mid-session).
//   2. Self-heal — if this page's APP_VERSION and the active worker's VERSION disagree,
//      the precache is serving a shell from a different deploy. That is the failure mode
//      that used to strand the app on an old build forever. We detect it and recover.
//   3. Manual — the Update button / tappable version, below.

const CACHE_PREFIX = 'poltergeist-';     // only ever touch OUR caches: caches.keys() is
                                         // per-origin and this site hosts several apps.
const AUDIO_CACHE = CACHE_PREFIX + 'sounds';   // must match sw.js — unversioned on purpose
const DRIFT_KEY = 'soundannoyer-drift-recovered';

let swReg = null;                        // our own registration, once it resolves

let updateMsgTimer = null;
let updateBusy = false;

function flashInstallStatus(msg, isOffline) {
  if (isOffline) elOfflineBadge.classList.add('is-offline');
  elUpdateBtn.textContent = msg;
  clearTimeout(updateMsgTimer);
  updateMsgTimer = setTimeout(() => {
    elUpdateBtn.textContent = 'Update';
    elUpdateBtn.disabled = false;
    refreshOfflineBadge();
  }, 2600);
}

// navigator.onLine only reports whether a network interface exists — a captive portal,
// a dead uplink or an offline BT-only connection all still say `true`. Deleting the
// caches on that word alone would brick the installed app, so probe a real byte.
async function isReallyOnline() {
  if (navigator.onLine === false) return false;
  try {
    const r = await fetch(`./manifest.json?probe=${Date.now()}`, { cache: 'no-store' });
    return r.ok;
  } catch { return false; }
}

// Ask the controlling worker which VERSION it was built from.
function getSwVersion(timeoutMs = 2000) {
  return new Promise(resolve => {
    const sw = navigator.serviceWorker && navigator.serviceWorker.controller;
    if (!sw) return resolve(null);
    const ch = new MessageChannel();
    const done = setTimeout(() => resolve(null), timeoutMs);
    ch.port1.onmessage = e => { clearTimeout(done); resolve((e.data && e.data.version) || null); };
    try { sw.postMessage({ type: 'GET_VERSION' }, [ch.port2]); }
    catch { clearTimeout(done); resolve(null); }
  });
}

// Tell a waiting worker to take over. controllerchange then reloads the page. If that
// never happens (the worker failed to activate), un-stick the button rather than leaving
// it disabled and saying "Updating…" forever.
function handOverToWaitingWorker(reg) {
  elUpdateBtn.textContent = 'Updating…';
  reg.waiting.postMessage({ type: 'SKIP_WAITING' });
  setTimeout(() => {
    if (pendingReload) flashInstallStatus('Update ready, press Stop', false);   // a session began
    else if (document.visibilityState !== 'hidden') flashInstallStatus('Update stalled, retry', false);
  }, 8000);
}

// A worker is still downloading. Hand over as soon as it finishes installing.
function awaitInstallThenHandOver(reg) {
  const sw = reg.installing;
  elUpdateBtn.textContent = 'Downloading…';
  sw.addEventListener('statechange', () => {
    if (sw.state === 'installed' && running) flashInstallStatus('Update ready, press Stop', false);
    else if (sw.state === 'installed' && reg.waiting) handOverToWaitingWorker(reg);
    else if (sw.state === 'redundant') flashInstallStatus('Update failed, retry', false);
  });
  setTimeout(() => {
    if (elUpdateBtn.textContent === 'Downloading…') flashInstallStatus('Still downloading…', false);
  }, 15000);
}

// What VERSION does the deployed sw.js say, right now, over the network? This does not
// trust the registration, the cache, or the running page — which is exactly the point:
// it is the one check that can still tell "you are stale" when every local signal agrees
// with itself and is simply out of date.
async function deployedVersion() {
  try {
    const r = await fetch(`./sw.js?probe=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return null;
    const m = (await r.text()).match(/const VERSION\s*=\s*'([^']+)'/);
    return m ? m[1] : null;
  } catch { return null; }
}

// Last resort: drop this app's caches and registration, then reload from the network.
// Only ever called after isReallyOnline() has confirmed a live connection.
async function hardReset() {
  // Re-check first: the window between deleting the shell and re-fetching it is the one
  // moment the app has no offline copy at all, and the earlier probe may be seconds old.
  if (!await isReallyOnline()) {
    flashInstallStatus('Offline, kept cache', true);
    return;
  }
  try {
    if ('caches' in window) {
      const keys = await caches.keys();
      // Never the sounds cache: those are unchanged assets and re-fetching 1.3 MB to
      // repair a code problem is pure waste (and breaks offline until it completes).
      await Promise.all(
        keys.filter(k => k.startsWith(CACHE_PREFIX) && k !== AUDIO_CACHE)
            .map(k => caches.delete(k))
      );
    }
    if ('serviceWorker' in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();   // ours only
      if (reg) await reg.unregister();
    }
  } catch {}
  window.location.reload();
}

async function runUpdate() {
  if (updateBusy) return;
  updateBusy = true;
  elUpdateBtn.disabled = true;
  elUpdateBtn.textContent = 'Checking…';

  try {
    if (!await isReallyOnline()) {
      flashInstallStatus('Offline, cached ✓', true);
      return;
    }

    const reg = swReg || ('serviceWorker' in navigator
      ? await navigator.serviceWorker.getRegistration()
      : null);

    // Applying an update reloads the page, which would cut a running session dead. The
    // whole point of this app is that it keeps going until you stop it, so a stray tap
    // must never end a prank: remember the update and let stopAnnoying() apply it.
    if (running && reg && (reg.waiting || reg.installing)) {
      waitingReg = reg;
      flashInstallStatus('Update ready, press Stop', false);
      return;
    }

    // A new build may already be installed and waiting from an earlier check.
    if (reg && reg.waiting) {
      handOverToWaitingWorker(reg);
      return;                           // controllerchange reloads us
    }

    // Non-destructive first: re-check sw.js. If a newer build is deployed the worker
    // installs and waits; we then hand over. Nothing is deleted, so a connection that
    // dies mid-check leaves the app fully intact.
    if (reg) {
      await reg.update();
      if (running && (reg.installing || reg.waiting)) {
        waitingReg = reg;
        flashInstallStatus('Update ready, press Stop', false);
        return;
      }
      if (reg.waiting)    { handOverToWaitingWorker(reg); return; }
      if (reg.installing) { awaitInstallThenHandOver(reg); return; }
    }

    // No newer worker was found. Before claiming we are current, verify it against the
    // deployed file rather than against local state — the failure this whole section
    // exists for is precisely "everything local agrees, and all of it is old".
    const swVersion = await getSwVersion();
    const live = await deployedVersion();
    if ((live && live !== APP_VERSION) || (swVersion && swVersion !== APP_VERSION)) {
      elUpdateBtn.textContent = 'Repairing…';
      await hardReset();
      return;
    }

    flashInstallStatus(`Newest ✓ ${APP_VERSION}`, false);
  } catch {
    flashInstallStatus('Check failed, retry', false);
  } finally {
    updateBusy = false;
  }
}

elUpdateBtn.addEventListener('click', runUpdate);
elVersion.addEventListener('click', runUpdate);   // the "date button" checks for updates

// Offline indicator in Settings.
function refreshOfflineBadge() {
  const offline = navigator.onLine === false;
  elOfflineBadge.textContent = offline ? '⚠ offline, running cached' : '✓ works offline';
  elOfflineBadge.classList.toggle('is-offline', offline);
}
window.addEventListener('online',  refreshOfflineBadge);
window.addEventListener('offline', refreshOfflineBadge);

// Keep the Install button label in sync if the app gets installed mid-session.
window.matchMedia('(display-mode: standalone)').addEventListener?.('change', refreshInstallUI);
refreshInstallUI();
refreshOfflineBadge();

// ── Delete app ───────────────────────────────────────────────────────────────
//
// Removes everything this app put on the device: its service-worker registration, its
// Cache Storage (the shell AND the twelve precached sounds), its localStorage keys and,
// best-effort, any IndexedDB it created.
//
// Two rules, both load-bearing:
//   * Cache Storage, localStorage, sessionStorage and IndexedDB are scoped to the
//     ORIGIN, not the path, and this origin hosts several apps. localStorage.clear() or
//     an unfiltered caches.keys() sweep would erase the Meditation Timer (including its
//     downloaded soundtrack) and the Pig Game along with this app. Every step below is
//     prefix-scoped.
//   * A web page CANNOT uninstall its own PWA. There is no API, and the home-screen
//     icon is the OS's to remove. What this does guarantee is that every byte the app
//     stored is gone and its worker is unregistered, so the icon becomes an empty shell
//     that reinstalls from scratch the next time the page is opened.
//
// The browser's HTTP cache is unreachable from script (Clear-Site-Data needs a response
// header, which a static GitHub Pages host cannot send). It is small and self-expiring.
const APP_SCOPE = new URL('./', location.href).pathname;   // '/poltergeist/'
const DELETE_KEYS = [STATE_KEY, INSTALLED_KEY, DRIFT_KEY];

async function usedBytes() {
  try { return navigator.storage && navigator.storage.estimate ? ((await navigator.storage.estimate()).usage || 0) : 0; }
  catch { return 0; }
}

// No app here uses IndexedDB today; this keeps the wipe honest if one ever does.
async function dropIndexedDB() {
  if (!('indexedDB' in window) || !indexedDB.databases) return;
  try {
    for (const db of await indexedDB.databases()) {
      if (db.name && (db.name.startsWith('poltergeist') || db.name.startsWith('soundannoyer'))) {
        indexedDB.deleteDatabase(db.name);
      }
    }
  } catch {}
}

async function deleteApp() {
  if (!confirm('Delete poltergeist.exe from this device?\n\n'
    + 'Its saved sounds, caches and settings are removed, and it will stop working '
    + 'offline. You can install it again later.')) return;

  elDeleteBtn.disabled = true;

  // Release every audio resource and stop the queue first (the same teardown the X
  // does), but keep the window so this screen can be shown.
  deleting = true;
  shutdownApp();

  const before = await usedBytes();

  // 1. This app's worker only. The scope filter is what protects the other apps' workers.
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs
      .filter(r => new URL(r.scope).pathname.startsWith(APP_SCOPE))
      .map(r => r.unregister()));
  } catch {}

  // 2. Cache Storage: only the caches this app created.
  try {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k.startsWith(CACHE_PREFIX)).map(k => caches.delete(k)));
  } catch {}

  // 3. localStorage: explicit keys only, never clear().
  DELETE_KEYS.forEach(k => { try { localStorage.removeItem(k); } catch {} });
  try {
    Object.keys(sessionStorage).filter(k => k.startsWith('poltergeist') || k.startsWith('soundannoyer'))
      .forEach(k => sessionStorage.removeItem(k));
  } catch {}
  await dropIndexedDB();

  const freed = Math.max(0, before - await usedBytes());
  const size = freed >= 1e9 ? (freed / 1e9).toFixed(1) + ' GB' : Math.round(freed / 1e6) + ' MB';

  // Never reload: that would re-fetch the shell and re-register the worker.
  elDeletedSub.textContent = (freed > 100000 ? `${size} freed. ` : '')
    + 'To remove the icon, delete it from your home screen like any other app. '
    + 'Opening this page again installs it fresh.';
  elDeletedLayer.classList.remove('hidden');
  setModalOpen(true);
  elDeletedReopen.focus();
}

elDeleteBtn.addEventListener('click', () => {
  deleteApp().catch(err => {
    console.error('Delete app failed:', err);
    elDeleteBtn.disabled = false;
  });
});

elDeletedReopen.addEventListener('click', () => location.reload());

// ── Init ─────────────────────────────────────────────────────────────────────

loadState();
elVolume.value = String(volumePct);
applyVolume(false);          // sync the readout before the graph exists; safe when null
renderSounds();
updateSelectAllBtn();
renderIntervals();
renderRandomize();
renderTestMode();
renderStartSound();
renderMixMode();
setLaunchBtn();
elHeroStatus.textContent = idleStatus();

// Create the audio graph + synth buffers up front so sounds are ready and the demo
// tags render. (Playback still waits for a user gesture to resume the context.)
ensureAudio();

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  if (running && audioCtx) {
    audioCtx.resume().catch(() => {});
    fillSchedule();
    updateRunningStatus();
    startCountdownLoop();          // rAF is stopped while hidden; restart it
  }
  applyUpdateIfSafe();             // a build that landed mid-session applies once idle
});

// Page Lifecycle: if Android froze the page anyway (e.g. audio focus was lost
// while locked), top the schedule back up the moment the page is thawed.
document.addEventListener('resume', () => {
  if (running && audioCtx) {
    audioCtx.resume().catch(() => {});
    fillSchedule();
  }
});

// ── Service worker: register + stay on the newest build ───────────────────────
//
// Deliberate design (the previous build got this subtly wrong):
//
//   The shell is served cache-first from a version-keyed cache, so index.html, app.js
//   and styles.css are only ever internally consistent *within one cache*. A worker
//   that activates mid-session therefore starts serving the NEW shell to a page still
//   running the OLD code. So sw.js does not call skipWaiting() on install; the new
//   worker sits in `waiting` until this page says it is safe to switch, and then the
//   switch and the reload happen together.
//
//   Previously the reload was the thing that got deferred while the worker switched
//   immediately — and because the deferred reload was simply dropped, an update applied
//   during a session never landed at all.

let waitingReg = null;     // registration holding a worker that is ready to take over
let pendingReload = false; // another window switched workers while we were running

// A controller already exists → an 'installed' worker is an update, not a first install.
// 'redundant' means the install failed: stay quiet, the old worker still serves the app
// and the next check retries.
function watchInstalling(reg, sw) {
  sw.addEventListener('statechange', () => {
    if (sw.state === 'installed' && navigator.serviceWorker.controller) noteUpdateReady(reg);
  });
}

// Switch to the new build — but never while sounds are running.
function applyUpdateIfSafe(delayMs = 0) {
  if (closing) return;   // shutting down; a reload would resurrect the app
  // A worker swapped in by another window: just reload once we are idle.
  if (pendingReload && !running) {
    pendingReload = false;
    setTimeout(() => {
      // A session started during the delay: put the flag back rather than dropping the
      // reload on the floor. It lands the next time we are idle.
      if (running) { pendingReload = true; return; }
      window.location.reload();
    }, delayMs);
    return;
  }
  if (!waitingReg || running) return;
  const reg = waitingReg;
  waitingReg = null;
  // The handover reloads the page. Let the "stopped - silence restored" line be read
  // first — a reload landing straight on top of it looks like a crash.
  setTimeout(() => {
    if (running) { waitingReg = reg; return; }   // a new session started: wait again
    if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });   // → reload
  }, delayMs);
}

function noteUpdateReady(reg) {
  if (!reg || !reg.waiting) return;
  waitingReg = reg;
  applyUpdateIfSafe();
}

if ('serviceWorker' in navigator) {
  const hadController = !!navigator.serviceWorker.controller;
  let reloading = false;

  // The Stop button on the "running" notification (sw.js notificationclick).
  navigator.serviceWorker.addEventListener('message', e => {
    if (e.data && e.data.type === 'STOP_RUN') stopAnnoying();
  });
  // A fresh page is never running, so a card left behind by a killed window is stale.
  closeRunNotification();

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // !hadController = the very first worker claiming a fresh page; there is no newer
    // build to reload into, and reloading here would just be a gratuitous refresh.
    if (!hadController || reloading) return;
    // Within this window we control the timing (we only send SKIP_WAITING when idle), but
    // clients.claim() also fires here when ANOTHER window applies the update. Reloading
    // then would kill a prank running in this one. The new worker has already taken over
    // either way; running the loaded page a little longer against the new cache is
    // harmless, because nothing further is fetched during a session.
    if (running) { pendingReload = true; return; }
    reloading = true;
    window.location.reload();
  });

  // updateViaCache:'none' → the sw.js script is always revalidated on update checks, so
  // a bumped VERSION is detected promptly even behind GitHub Pages' max-age=600.
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then(reg => {
    swReg = reg;

    // A worker may already be waiting from a previous visit, or already be installing
    // from the browser's own navigation update check, before any event of ours fires.
    if (reg.waiting && navigator.serviceWorker.controller) noteUpdateReady(reg);
    else if (reg.installing) watchInstalling(reg, reg.installing);

    reg.addEventListener('updatefound', () => {
      if (reg.installing) watchInstalling(reg, reg.installing);
    });

    // Check for a new build on load, on foreground and when the network comes back —
    // throttled, since each check is a real network round trip.
    let lastCheck = 0;
    const check = () => {
      if (Date.now() - lastCheck < 60000) return;
      lastCheck = Date.now();
      reg.update().catch(() => {});
    };
    check();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check();
    });
    window.addEventListener('online', check);
  }).catch(() => {});

  // Self-heal the stale-shell trap: if the active worker was built from a different
  // deploy than this page's JS, the cache is serving a mismatched shell. Recover once
  // per browsing session (guarded so an inconsistent deploy can't cause a reload loop).
  navigator.serviceWorker.ready.then(async () => {
    const swVersion = await getSwVersion();
    if (!swVersion || swVersion === APP_VERSION) return;
    if (closing) return;          // the app was closed or deleted: do not reinstall it
    if (running) return;
    // Remember the exact pair we tried. If a deploy really is internally inconsistent,
    // repairing cannot fix it — and retrying every launch would mean wiping the cache and
    // reloading forever. Recording the pair (not just "tried once") means a LATER, genuine
    // mismatch is still repaired.
    const pair = `${APP_VERSION}|${swVersion}`;
    try {
      if (localStorage.getItem(DRIFT_KEY) === pair) return;
      localStorage.setItem(DRIFT_KEY, pair);
    } catch {
      return;   // no storage → no loop protection → do not start one
    }
    if (await isReallyOnline()) hardReset();
  }).catch(() => {});
}

const SHARE_TITLE = 'poltergeist.exe';
const SHARE_TEXT  = 'A prank app that plays spooky sounds at random intervals.';

// ── Share ────────────────────────────────────────────────────────────────────
// Settings → Share. The standard pattern (web.dev "share" pattern; MDN, Web Share
// API): feature-detect navigator.share, call it straight from the tap (it needs a user
// gesture), and treat AbortError as the user simply closing the sheet. The phone's own
// share sheet then handles WhatsApp, Telegram and the rest. "Copy link" is always
// there, one tap. Where there is no share sheet (most desktop browsers), WhatsApp and
// Telegram links take its place. Same block in Pig Game, the meditation timer,
// poltergeist.exe and Your Final Words.
(function initShare() {
  const btnCopy = document.getElementById('share-copy');
  if (!btnCopy) return;
  const btnShare = document.getElementById('share-native');
  const linkWa   = document.getElementById('share-wa');
  const linkTg   = document.getElementById('share-tg');
  const SHARE_URL = new URL('./', location.href).href;           // the app, no query
  const data = { title: SHARE_TITLE, text: SHARE_TEXT, url: SHARE_URL };

  let canShare = typeof navigator.share === 'function';
  try { if (canShare && navigator.canShare) canShare = navigator.canShare(data); } catch {}
  btnShare.hidden = !canShare;
  linkWa.hidden = linkTg.hidden = canShare;
  linkWa.href = 'https://wa.me/?text=' + encodeURIComponent(data.text + ' ' + SHARE_URL);
  linkTg.href = 'https://t.me/share/url?url=' + encodeURIComponent(SHARE_URL)
    + '&text=' + encodeURIComponent(data.text);

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch {}
    // Older WebViews have no async clipboard: copy from a hidden textarea instead.
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }

  const label = btnCopy.textContent;
  let resetTimer = null;
  const flash = (text) => {
    btnCopy.textContent = text;
    clearTimeout(resetTimer);
    resetTimer = setTimeout(() => { btnCopy.textContent = label; }, 1800);
  };

  btnCopy.addEventListener('click', async () => {
    flash(await copyText(SHARE_URL) ? 'Copied ✓' : 'Copy failed');
  });

  btnShare.addEventListener('click', async () => {
    try {
      await navigator.share(data);
    } catch (err) {
      if (err && err.name === 'AbortError') return;          // the user closed the sheet
      if (await copyText(SHARE_URL)) flash('Copied ✓');
    }
  });
})();
