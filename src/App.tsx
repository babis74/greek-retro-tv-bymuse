import { useCallback, useEffect, useMemo, useRef, useState } from "react";
// Standalone έκδοση (GitHub Pages / PWA): κανένας server, κανένας
// λογαριασμός, καμία AI λειτουργία. Ο κατάλογος είναι ενσωματωμένος
// (catalog.ts) και το πρόγραμμα υπολογίζεται τοπικά, ίδιο για όλους,
// από το ρολόι Europe/Athens. Ο player, το overscan, οι κάρτες
// YouTube, το πρόγραμμα, τα ωράρια και οι υπότιτλοι ΥΠ είναι
// ακριβώς όπως στην αρχική εφαρμογή — δεν άλλαξαν.
import { catalogVideos } from "./catalog";
import {
  ERAS, athensNow, buildBothDays, channelNames, currentProgram, fmtMin,
  type Override, type Program, type Video,
} from "./schedule";
import { InstallApp } from "./InstallApp";

// Guide display: consecutive gap-filler clips (music interludes / short
// bridges between programmes) collapse into one interlude row, like a
// printed guide — the screen still plays each clip in turn. Ad breaks
// stay as their own row.
function collapseFiller(programs: Program[]): Program[] {
  const out: Program[] = [];
  for (const p of programs) {
    const prev = out[out.length - 1];
    const mergeable = p.filler && p.video?.category !== "Διαφημίσεις";
    if (mergeable && prev?.filler && !prev.video && prev.endMin === p.startMin) {
      prev.endMin = p.endMin;
      if (p.slotLabel !== "Μουσικό διάλειμμα") prev.slotLabel = "Ενδιάμεσο πρόγραμμα";
    } else if (mergeable) {
      out.push({ ...p, video: null, slotLabel: p.slotLabel === "Μουσικό διάλειμμα" ? "Μουσικό διάλειμμα" : "Ενδιάμεσο πρόγραμμα" });
    } else {
      out.push(p);
    }
  }
  return out;
}

interface GuideEntry {
  id: number; dateText: string; channelName: string; startText: string;
  title: string; description: string; videoId: number | null; substitution: boolean;
}
interface State {
  videos: Video[];
  overrides: Override[];
  guideEntries: GuideEntry[];
  scheduleSeed: number;
  isOwner: boolean;
}
const DATA: State = {
  videos: catalogVideos,
  overrides: [],
  guideEntries: [],
  scheduleSeed: 1,
  isOwner: false,
};

declare global {
  interface Window {
    YT?: {
      Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer;
      PlayerState: { ENDED: number; PLAYING: number };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}
interface YTPlayer {
  loadVideoById: (o: { videoId: string; startSeconds?: number }) => void;
  loadPlaylist: (o: { list: string; listType: string; index?: number; startSeconds?: number }) => void;
  setVolume: (v: number) => void;
  mute: () => void; unMute: () => void; isMuted: () => boolean;
  playVideo: () => void; pauseVideo: () => void; destroy: () => void;
  getPlayerState: () => number;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  loadModule?: (module: string) => void;
  unloadModule?: (module: string) => void;
  setOption?: (module: string, option: string, value: unknown) => void;
  getOption?: (module: string, option: string) => unknown;
}

const WEEKDAYS = ["Κυριακή", "Δευτέρα", "Τρίτη", "Τετάρτη", "Πέμπτη", "Παρασκευή", "Σάββατο"];

function loadYT(): Promise<void> {
  return new Promise((resolve, reject) => {
    if (window.YT?.Player) { resolve(); return; }
    const prev = window.onYouTubeIframeAPIReady;
    const timer = setTimeout(() => reject(new Error("yt-timeout")), 8000);
    window.onYouTubeIframeAPIReady = () => { clearTimeout(timer); prev?.(); resolve(); };
    if (!document.querySelector('script[src*="youtube.com/iframe_api"]')) {
      const s = document.createElement("script");
      s.src = "https://www.youtube.com/iframe_api";
      s.onerror = () => { clearTimeout(timer); s.remove(); reject(new Error("yt-load")); };
      document.head.appendChild(s);
    }
  });
}

function StaticNoise() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const draw = () => {
      const w = canvas.width, h = canvas.height;
      const img = ctx.createImageData(w, h);
      for (let i = 0; i < img.data.length; i += 4) {
        const v = Math.random() * 255;
        img.data[i] = v; img.data[i + 1] = v; img.data[i + 2] = v; img.data[i + 3] = 255;
      }
      ctx.putImageData(img, 0, 0);
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, []);
  return <canvas ref={ref} width={240} height={180} className="pointer-events-none absolute inset-0 h-full w-full opacity-80" aria-hidden="true" />;
}

export function App() {

  const [channel, setChannel] = useState<number>(() => Number(localStorage.getItem("grtv-channel") ?? "1") === 2 ? 2 : 1);
  const [era, setEra] = useState<number>(() => {
    const e = Number(localStorage.getItem("grtv-era") ?? "1985");
    return (ERAS as readonly number[]).includes(e) ? e : 1985;
  });
  const [power, setPower] = useState(true);
  const [powerAnim, setPowerAnim] = useState<"on" | "off" | null>("on");
  const [volume, setVolume] = useState(70);
  const [muted, setMuted] = useState(true);
  const [effects, setEffects] = useState(() => localStorage.getItem("grtv-fx") !== "0");
  // Subtitles OFF by default (owner request 2026-12-29): the ΥΠ button
  // turns them on where the video actually has a caption track, and the
  // choice is remembered across programmes and visits.
  const [captions, setCaptions] = useState(() => localStorage.getItem("grtv-captions") === "1");
  const [view, setView] = useState<"tv" | "guide">("tv");
  const [guideMode, setGuideMode] = useState<"day" | "week">("day");
  const [staticBurst, setStaticBurst] = useState(0);
  const [standby, setStandby] = useState<null | "ended" | "error">(null);
  // Early advance: when a video ends (or fails) before its slot is over,
  // the flow moves immediately to the next programme instead of parking
  // on a ΔΙΑΛΕΙΜΜΑ card. The advanced programme plays from its start on
  // a virtual clock until the schedule catches up with it.
  const [advance, setAdvance] = useState<null | { key: string; startedAtMs: number }>(null);
  const [now, setNow] = useState(() => athensNow());

  useEffect(() => {
    const t = setInterval(() => setNow(athensNow()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => { localStorage.setItem("grtv-channel", String(channel)); }, [channel]);
  useEffect(() => { localStorage.setItem("grtv-era", String(era)); }, [era]);
  useEffect(() => { localStorage.setItem("grtv-fx", effects ? "1" : "0"); }, [effects]);
  useEffect(() => { localStorage.setItem("grtv-captions", captions ? "1" : "0"); }, [captions]);

  const data = DATA;
  const names = channelNames(era);

  const dayPrograms = useMemo(() => {
    if (!data) return { 1: [] as Program[], 2: [] as Program[] };
    // Both channels together: prime time claims first on both, then
    // daytime interleaved — at most one episode of the same series per
    // day across ΕΡΤ 1 and ΕΡΤ 2 combined, and neither channel starves.
    return buildBothDays({
      dateKey: now.dateKey, weekday: now.weekday, holiday: now.holiday,
      era, videos: data.videos, overrides: data.overrides, seed: data.scheduleSeed,
    });
  }, [data, now.dateKey, now.weekday, now.holiday, era]);

  const programs = channel === 1 ? dayPrograms[1] : dayPrograms[2];
  const { current: schedCurrent, next: schedNext } = currentProgram(programs, now.minutes);
  const advanceIdx = advance ? programs.findIndex((p) => p.key === advance.key) : -1;
  const advanceProgram = advanceIdx >= 0 ? (programs[advanceIdx] ?? null) : null;
  const useAdvance = !!(advance && advanceProgram?.video && advanceProgram.startMin > now.minutes);
  const current = useAdvance ? advanceProgram : schedCurrent;
  const next = useAdvance ? (programs[advanceIdx + 1] ?? null) : schedNext;
  const elapsedSec = useAdvance && advance
    ? Math.max(0, (Date.now() - advance.startedAtMs) / 1000)
    : current ? Math.max(0, (now.minutes - current.startMin) * 60 + now.seconds) : 0;
  const progress = current ? Math.min(1, elapsedSec / Math.max(1, (current.endMin - current.startMin) * 60)) : 0;

  // Move the flow to the next playable programme right now (video ended
  // early, failed, or its real duration is shorter than the elapsed part
  // of its slot). Standby only when nothing playable follows soon, or
  // when advances loop (every candidate failing).
  const flowRef = useRef<{ programs: Program[]; effKey: string | null; minutes: number }>({
    programs: [], effKey: null, minutes: 0,
  });
  useEffect(() => {
    flowRef.current = { programs, effKey: current?.key ?? null, minutes: now.minutes };
  });
  const advanceTimesRef = useRef<number[]>([]);
  const advanceToNext = useCallback(() => {
    const { programs: progs, effKey, minutes } = flowRef.current;
    const t = Date.now();
    advanceTimesRef.current = advanceTimesRef.current.filter((x) => t - x < 60000);
    if (advanceTimesRef.current.length >= 6) { setStandby("error"); return; }
    const fromIdx = effKey ? progs.findIndex((p) => p.key === effKey) : -1;
    const target = progs.slice(fromIdx + 1).find(
      (p) => p.video && p.startMin - minutes <= 45,
    );
    if (!target) { setStandby("ended"); return; }
    advanceTimesRef.current.push(t);
    setStandby(null);
    setNeedsTap(false);
    loadedKeyRef.current = "";
    if (target.startMin <= minutes) {
      // Already on air by the clock: normal synchronized load takes it.
      setAdvance(null);
      setNow(athensNow());
    } else {
      setAdvance({ key: target.key, startedAtMs: t });
    }
  }, []);
  const advanceRef = useRef(advanceToNext);
  advanceRef.current = advanceToNext;

  // --- YouTube player ---
  // The player is (re)created whenever its host element mounts — first load,
  // returning from GUIDE/ADMIN, or after the webview killed the iframe while
  // the app was in the background. Creating it once on mount left a dead
  // black screen on re-entry when the API was already cached.
  const [hostEl, setHostEl] = useState<HTMLDivElement | null>(null);
  const hostElRef = useRef<HTMLDivElement | null>(null);
  const hostRef = useCallback((el: HTMLDivElement | null) => {
    hostElRef.current = el;
    setHostEl(el);
  }, []);
  const playerRef = useRef<YTPlayer | null>(null);
  const [playerReady, setPlayerReady] = useState(false);
  const [playerEpoch, setPlayerEpoch] = useState(0);
  const [playerFailed, setPlayerFailed] = useState(false);
  const [needsTap, setNeedsTap] = useState(false);
  // Auto-recovery before the tap-to-play card (owner, 2026-12-30:
  // «κάποιες φορές βγάζει αυτό το πρόβλημα» — the ΠΑΤΑ ΓΙΑ
  // ΑΝΑΠΑΡΑΓΩΓΗ card appeared on the public page). Causes: the browser
  // blocks autoplay WITH SOUND for a freshly loaded programme in the
  // cross-origin embed (the viewer never taps the iframe itself — our
  // glass shield takes the taps), or a slow mobile connection leaves
  // the video cued/unstarted past the old single 3.5s check, which
  // showed the card immediately with no retry. Now checkPlaying runs a
  // recovery ladder instead: press play again, then start muted
  // (muted autoplay is almost always allowed) and restore the sound
  // once PLAYING; the card is only the last resort, and even then
  // muted retries continue quietly behind it.
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const playerFailedRef = useRef(false);
  playerFailedRef.current = playerFailed;
  const recoveryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recoveryAttemptsRef = useRef(0);
  const bufferingChecksRef = useRef(0);
  const soundRestoreTimersRef = useRef<ReturnType<typeof setTimeout>[]>([]);
  const stopRecovery = useCallback(() => {
    if (recoveryTimerRef.current) { clearTimeout(recoveryTimerRef.current); recoveryTimerRef.current = null; }
    recoveryAttemptsRef.current = 0;
    bufferingChecksRef.current = 0;
  }, []);
  // Recovery may have muted the player to get the picture started while
  // the viewer wants sound: unmute once playing, and if the browser
  // pauses it again for lack of a tap on the player itself, keep the
  // picture running muted and surface the ΠΑΤΑ ΓΙΑ ΗΧΟ pill instead.
  const restoreSoundIfWanted = useCallback((p: YTPlayer) => {
    if (mutedRef.current) return;
    let isMuted = false;
    try { isMuted = p.isMuted(); } catch { return; }
    if (!isMuted) return;
    soundRestoreTimersRef.current.forEach(clearTimeout);
    soundRestoreTimersRef.current = [
      setTimeout(() => { if (!mutedRef.current) { try { p.unMute(); } catch { /* mid-transition */ } } }, 700),
      setTimeout(() => {
        try {
          if (p.getPlayerState() === 2 && !mutedRef.current) {
            p.mute(); setMuted(true); p.playVideo();
          }
        } catch { /* mid-transition */ }
      }, 2600),
    ];
  }, []);
  // Tuning card shown while a programme loads and until YouTube's
  // start-of-video overlay (title, channel, share, cards) has faded —
  // the owner still saw those cards at every video start with the old
  // ~1.8s cover (2026-12-29), so the card now stays ~4.2s after
  // PLAYING and returns if the embed buffers again in the first
  // seconds. Our own ΣΥΝΤΟΝΙΣΜΟΣ card — like a real channel change —
  // covers that transition. The picture itself is also zoomed a
  // little (CRT overscan, see the host div) so YouTube's corner
  // chrome sits outside the visible frame.
  const [tuning, setTuning] = useState(false);
  const tuningTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const loadAtRef = useRef(0);
  const loadedKeyRef = useRef<string>("");
  const loadedVideoRef = useRef<number | null>(null);
  const everReadyRef = useRef(false);
  // The slot currently loaded in the player. Synchronized position is
  // ALWAYS derived from the Athens wall clock minus the slot start —
  // never from where the viewer left the channel. loadVideoById's
  // startSeconds is occasionally ignored by the embed (the programme
  // restarted from 0 on channel switch), so after every load we verify
  // the player's position against the clock and seek into sync.
  const slotRef = useRef<{ key: string; startMin: number; endMin: number; virtualStartMs: number | null } | null>(null);
  // Live playback facts for the player event handlers below (the player is
  // created once per host element, so its handlers read this ref, not state).
  const liveStateRef = useRef<{ power: boolean; standby: null | "ended" | "error"; hasVideo: boolean }>({
    power: true, standby: null, hasVideo: false,
  });
  const enforceSync = useCallback((thresholdSec = 4) => {
    const p = playerRef.current;
    const slot = slotRef.current;
    if (!p || !slot) return;
    let elapsed: number;
    if (slot.virtualStartMs !== null) {
      // Early-advanced programme: position runs on its own virtual clock
      // until the schedule catches up; never seek back to the slot start.
      elapsed = Math.max(0, (Date.now() - slot.virtualStartMs) / 1000);
    } else {
      const fresh = athensNow();
      if (fresh.minutes < slot.startMin || fresh.minutes >= slot.endMin) return;
      elapsed = Math.max(0, (fresh.minutes - slot.startMin) * 60 + fresh.seconds);
    }
    try {
      const dur = p.getDuration();
      if (dur > 0 && elapsed >= dur - 1) { advanceRef.current(); return; }
      if (Math.abs(p.getCurrentTime() - elapsed) > thresholdSec) p.seekTo(elapsed, true);
    } catch { /* player mid-transition; next check will catch it */ }
  }, []);
  // Fire-and-forget housekeeping: a guest on the public link may not be
  // allowed to write, and that must never surface as an error on their
  // television — the flow already moved to the next programme.
  // Standalone: δεν υπάρχει server να σημειώσει το χαλασμένο βίντεο·
  // η ροή έχει ήδη προχωρήσει στο επόμενο πρόγραμμα (advanceToNext).
  const reportBroken = { mutate: (_id: number) => undefined };
  // The catalog learns real durations from the player: when the actual
  // duration differs from the declared one, save it (fire-and-forget, no
  // refetch, so the running schedule never jumps mid-programme).
  const reportDuration = { mutate: (_a: { id: number; durationSec: number }) => undefined };
  const reportedDurationsRef = useRef<Set<number>>(new Set());
  const declaredDurationRef = useRef<number>(0);
  const learnDuration = useCallback(() => {
    const p = playerRef.current;
    const vid = loadedVideoRef.current;
    if (!p || !vid || reportedDurationsRef.current.has(vid)) return;
    try {
      const dur = p.getDuration();
      if (dur > 20 && Math.abs(dur - declaredDurationRef.current * 60) >= 90) {
        reportedDurationsRef.current.add(vid);
        reportDuration.mutate({ id: vid, durationSec: Math.round(dur) });
      }
    } catch { /* player mid-transition */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Captions via the official IFrame API module controls. Off (the
  // default): clear the track and unload the captions module, so no
  // auto-generated subtitles appear. On (ΥΠ button): load the module
  // and pick a track — Greek first, otherwise the first available;
  // videos without any caption track simply show nothing. Burned-in
  // subtitles that are part of the picture itself cannot be removed.
  const captionsRef = useRef(captions);
  captionsRef.current = captions;
  const applyCaptions = useCallback(() => {
    const p = playerRef.current;
    if (!p) return;
    try {
      if (captionsRef.current) {
        p.loadModule?.("captions");
        const list = p.getOption?.("captions", "tracklist") as
          | { languageCode?: string }[] | undefined;
        const track = Array.isArray(list) && list.length > 0
          ? (list.find((t) => t.languageCode?.startsWith("el")) ?? list[0])
          : { languageCode: "el" };
        p.setOption?.("captions", "track", track);
      } else {
        p.setOption?.("captions", "track", {});
        p.unloadModule?.("captions");
      }
    } catch { /* captions module not ready yet; onApiChange re-applies */ }
  }, []);
  useEffect(() => { applyCaptions(); }, [captions, applyCaptions]);

  useEffect(() => {
    if (!hostEl) return;
    let cancelled = false;
    let player: YTPlayer | null = null;
    let loadAttempt = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    setPlayerFailed(false);
    const tryLoad = () => {
    loadYT().then(() => {
      if (cancelled || !window.YT || hostElRef.current !== hostEl) return;
      const host = document.createElement("div");
      host.className = "h-full w-full";
      hostEl.replaceChildren(host);
      player = new window.YT.Player(host, {
        width: "100%", height: "100%",
        // Cleanest official chrome: no YouTube controls/keyboard/fullscreen
        // button (our own remote does volume, mute, fullscreen, channels),
        // no annotations/cards (iv_load_policy=3), related videos limited
        // to the same channel (rel=0). There is no official parameter
        // that suppresses the title bar, info cards or the end screen
        // entirely (showinfo retired 2018, modestbranding deprecated):
        // the flow instead advances to the next programme before the
        // end screen's last-20-seconds cards can appear (see the
        // end-screen guard below). We never cover or block the player.
        playerVars: {
          autoplay: 1, mute: 1, controls: 0, disablekb: 1, fs: 0,
          rel: 0, playsinline: 1, modestbranding: 1, iv_load_policy: 3,
          // Subtitles off by default; the ΥΠ button loads the captions
          // module on demand (see applyCaptions).
          cc_load_policy: 0, hl: "el",
        },
        events: {
          onReady: () => {
            if (cancelled) { try { player?.destroy(); } catch { /* already gone */ } return; }
            playerRef.current = player;
            everReadyRef.current = true;
            loadedKeyRef.current = "";
            setPlayerReady(true);
            applyCaptions();
          },
          // The captions module loads asynchronously per video; when it
          // (or any module) becomes ready, re-assert the ΥΠ choice so
          // subtitles never switch themselves back on.
          onApiChange: () => { applyCaptions(); },
          onStateChange: (e: { data: number }) => {
            if (e.data === window.YT?.PlayerState.PLAYING) {
              setNeedsTap(false); stopRecovery(); enforceSync(4); learnDuration(); applyCaptions();
              const p = player;
              if (p) restoreSoundIfWanted(p);
              // Keep the ΣΥΝΤΟΝΙΣΜΟΣ card up until YouTube's
              // start-of-video title/channel/share overlay has faded
              // (~3s of playback); lifting it at 1.8s still showed the
              // cards at every programme start (owner, 2026-12-29).
              if (tuningTimerRef.current) clearTimeout(tuningTimerRef.current);
              tuningTimerRef.current = setTimeout(() => setTuning(false), 4200);
            }
            // BUFFERING (3) in the first seconds of a programme brings
            // YouTube's overlay back; cover it again until playback
            // resumes and the fade timer above runs out.
            if (e.data === 3 && Date.now() - loadAtRef.current < 12000) {
              if (tuningTimerRef.current) clearTimeout(tuningTimerRef.current);
              setTuning(true);
              tuningTimerRef.current = setTimeout(() => setTuning(false), 15000);
            }
            // Video finished before its slot: flow straight into the next
            // programme instead of waiting on a ΔΙΑΛΕΙΜΜΑ card.
            if (e.data === window.YT?.PlayerState.ENDED) {
              const s = liveStateRef.current;
              if (s.power && s.hasVideo) advanceRef.current();
            }
            // PAUSED (2): a tap/click on the picture pauses the embed and
            // parks YouTube's whole paused UI on screen — title bar,
            // channel avatar/name, share button, next-video card, logo
            // (owner screenshot 2026-12-29). A real television has no
            // pause: resume immediately through the official API, with
            // no visibility gate (the in-app webview may not report
            // "visible"), so that UI never gets screen time. Power-off,
            // off-air and ΔΙΑΛΕΙΜΜΑ pauses are ours and stay paused.
            if (e.data === 2) {
              const s = liveStateRef.current;
              if (s.power && !s.standby && s.hasVideo) {
                try { player?.playVideo(); } catch { /* mid-transition */ }
              }
            }
          },
          onError: () => {
            const vid = loadedVideoRef.current;
            if (vid) reportBroken.mutate(vid);
            const s = liveStateRef.current;
            if (s.power && s.hasVideo) advanceRef.current();
            else setStandby("error");
          },
        },
      });
    }).catch(() => {
      if (cancelled) return;
      loadAttempt += 1;
      // A flaky mobile connection can drop or time out the iframe API
      // script; retry a few times behind the ΣΥΝΤΟΝΙΣΜΟΣ card before
      // asking the viewer to tap (the tap card is the last resort).
      if (loadAttempt < 3) retryTimer = setTimeout(tryLoad, 2000 * loadAttempt);
      else setPlayerFailed(true);
    });
    };
    tryLoad();
    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
      if (playerRef.current === player) playerRef.current = null;
      try { player?.destroy(); } catch { /* iframe already removed */ }
      loadedKeyRef.current = "";
      setPlayerReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hostEl, playerEpoch]);

  const currentVideo = current?.video ?? null;
  useEffect(() => {
    liveStateRef.current = { power, standby, hasVideo: !!currentVideo };
  });

  useEffect(() => {
    if (!playerReady || !playerRef.current) return;
    if (!power) { playerRef.current.pauseVideo(); return; }
    if (!currentVideo) { playerRef.current.pauseVideo(); return; }
    const key = `${current?.key}|${currentVideo.youtubeId}|${channel}|${era}`;
    if (current) {
      slotRef.current = {
        key, startMin: current.startMin, endMin: current.endMin,
        virtualStartMs: useAdvance && advance ? advance.startedAtMs : null,
      };
    }
    if (loadedKeyRef.current === key) { playerRef.current.playVideo(); enforceSync(4); return; }
    loadedKeyRef.current = key;
    loadAtRef.current = Date.now();
    stopRecovery();
    setTuning(true);
    if (tuningTimerRef.current) clearTimeout(tuningTimerRef.current);
    // Safety: never park the tuning card if PLAYING never arrives.
    // While the programme is still not playing (slow network, autoplay
    // recovery in progress) keep the card up a while longer instead of
    // revealing a frozen frame; the tap-to-play card sits above it.
    tuningTimerRef.current = setTimeout(() => {
      let st = -1;
      try { st = playerRef.current?.getPlayerState() ?? -1; } catch { /* mid-transition */ }
      if (st === 1 || st === 3) setTuning(false);
      else tuningTimerRef.current = setTimeout(() => setTuning(false), 12000);
    }, 15000);
    loadedVideoRef.current = currentVideo.id;
    declaredDurationRef.current = currentVideo.durationMin;
    setStandby(null);
    setNeedsTap(false);
    // Fresh Athens clock, not render state: joining mid-programme (first
    // open, channel switch, era switch, return from guide) starts at the
    // elapsed point of the slot, exactly like real television. An
    // early-advanced programme instead runs from its virtual start.
    const fresh = athensNow();
    const start = useAdvance && advance
      ? Math.max(0, Math.floor((Date.now() - advance.startedAtMs) / 1000))
      : current
        ? Math.max(0, Math.floor((fresh.minutes - current.startMin) * 60 + fresh.seconds))
        : Math.floor(elapsedSec);
    if (currentVideo.durationMin > 0 && start >= currentVideo.durationMin * 60) {
      // The archival video has already finished within its slot (real
      // duration shorter than declared): move straight to the next
      // programme in the flow — never a restart, never a dead screen.
      advanceRef.current();
      return;
    }
    if (currentVideo.playlistId && currentVideo.youtubeId.startsWith("playlist:")) {
      playerRef.current.loadPlaylist({ list: currentVideo.playlistId, listType: "playlist", index: 0, startSeconds: start });
    } else {
      playerRef.current.loadVideoById({ videoId: currentVideo.youtubeId, startSeconds: start });
      if (currentVideo.playlistId) {
        // Playlist attached: queue it after the scheduled video via loadPlaylist would restart;
        // keep scheduled video primary (TV flow), playlist used when video-only absent.
      }
    }
    playerRef.current.setVolume(volume);
    if (muted) playerRef.current.mute(); else playerRef.current.unMute();
    applyCaptions();
    // Verify the embed actually landed at startSeconds; seek if it
    // restarted from 0 or drifted (checked again on PLAYING above).
    const t1 = setTimeout(() => enforceSync(4), 900);
    const t2 = setTimeout(() => enforceSync(4), 2600);
    return () => { clearTimeout(t1); clearTimeout(t2); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playerReady, playerEpoch, power, current?.key, currentVideo?.id, channel, era]);

  // Gentle drift correction while watching: buffering must not pull the
  // viewer minutes behind the shared broadcast.
  useEffect(() => {
    if (!playerReady || !power || !currentVideo || standby) return;
    const t = setInterval(() => enforceSync(12), 20000);
    return () => clearInterval(t);
  }, [playerReady, power, currentVideo, standby, enforceSync]);

  // End-screen guard (owner, 2026-12-29: «οι κάρτες από το YouTube
  // φαίνονται μέσα στον player»): YouTube overlays its end-screen cards
  // over the last ~20 seconds of a video and offers no parameter to
  // disable them. When the archival video is about to end inside its
  // slot, cut to the next programme ~20s early — like a real channel
  // leaving a programme for the break — so the cards never get screen
  // time. Short idents/spots (<90s) are exempt: cutting 15–20s from them
  // would gut the programme, and they rarely carry end screens.
  useEffect(() => {
    if (!playerReady || !power || !currentVideo || standby) return;
    const t = setInterval(() => {
      const p = playerRef.current;
      const slot = slotRef.current;
      if (!p || !slot) return;
      try {
        // Pause watchdog: if the embed is paused while a programme
        // should be on air (tap on the picture, webview hiccup), press
        // play again at once — the paused YouTube UI (title, channel,
        // share, next-video card, logo) must not sit on the screen.
        if (p.getPlayerState() === 2) { p.playVideo(); return; }
        const dur = p.getDuration();
        const pos = p.getCurrentTime();
        if (dur < 90 || pos <= 0) return;
        const remaining = dur - pos;
        if (remaining > (dur >= 180 ? 20 : 15)) return;
        // Only when the video ends within (or just after) its slot; if
        // the schedule cuts it much earlier, the next load already
        // pre-empts the end screen.
        const slotDurSec = (slot.endMin - slot.startMin) * 60;
        const slotElapsed = slot.virtualStartMs !== null
          ? (Date.now() - slot.virtualStartMs) / 1000
          : (() => { const f = athensNow(); return (f.minutes - slot.startMin) * 60 + f.seconds; })();
        if (slotElapsed + remaining <= slotDurSec + 10) advanceRef.current();
      } catch { /* player mid-transition; next tick catches it */ }
    }, 500);
    return () => clearInterval(t);
  }, [playerReady, power, currentVideo, standby]);

  useEffect(() => {
    if (!playerRef.current || !playerReady) return;
    playerRef.current.setVolume(volume);
    if (muted) playerRef.current.mute(); else playerRef.current.unMute();
  }, [volume, muted, playerReady]);

  // Latest playback facts for the resume/watchdog handlers below.
  const playbackRef = useRef({
    power, hasVideo: !!currentVideo, standby, volume,
    startMin: current?.startMin ?? null, endMin: current?.endMin ?? null,
    advanceStartedAtMs: null as number | null,
  });
  useEffect(() => {
    playbackRef.current = {
      power, hasVideo: !!currentVideo, standby, volume,
      startMin: current?.startMin ?? null, endMin: current?.endMin ?? null,
      advanceStartedAtMs: useAdvance && advance ? advance.startedAtMs : null,
    };
  });
  // Synchronized position from a fresh Athens clock — never from state
  // captured before the app went to the background (timers freeze there).
  // Null when the slot itself has rolled over: the re-render after setNow
  // loads the new programme at the right point instead.
  const freshElapsedSec = useCallback((): number | null => {
    const s = playbackRef.current;
    if (s.advanceStartedAtMs !== null) {
      return Math.max(0, (Date.now() - s.advanceStartedAtMs) / 1000);
    }
    if (s.startMin === null || s.endMin === null) return null;
    const fresh = athensNow();
    if (fresh.minutes < s.startMin || fresh.minutes >= s.endMin) return null;
    return Math.max(0, (fresh.minutes - s.startMin) * 60 + fresh.seconds);
  }, []);

  // If playback is not actually running a few seconds after it should
  // be, recover automatically before bothering the viewer: press play
  // again (slow start / webview hiccup), then start muted if sound is
  // what the browser is blocking, restoring sound on PLAYING. Only
  // after the whole ladder fails does the tap-to-play card appear —
  // and muted retries keep running quietly behind it, so if the
  // network or policy clears, the card removes itself.
  const attemptRecovery = useCallback(() => {
    const s = playbackRef.current;
    if (!s.power || !s.hasVideo || s.standby || document.visibilityState !== "visible") return;
    const p = playerRef.current;
    if (!p) return; // player creation / its failure card handles this
    let st: number;
    try { st = p.getPlayerState(); } catch { st = -1; }
    if (st === 1 || st === 0) { stopRecovery(); setNeedsTap(false); return; }
    if (st === 3 && bufferingChecksRef.current < 3) {
      // Still loading on a slow connection: give it time, then re-check
      // instead of treating buffering as a failure.
      bufferingChecksRef.current += 1;
      recoveryTimerRef.current = setTimeout(attemptRecovery, 6000);
      return;
    }
    const attempt = recoveryAttemptsRef.current;
    recoveryAttemptsRef.current = attempt + 1;
    if (attempt >= 7) {
      setNeedsTap(true);
      recoveryTimerRef.current = setTimeout(() => {
        try { if (!mutedRef.current) p.mute(); p.playVideo(); } catch { /* retry below */ }
        recoveryTimerRef.current = setTimeout(attemptRecovery, 6000);
      }, 6000);
      return;
    }
    try {
      if (attempt >= 2 && !mutedRef.current) p.mute();
      p.playVideo();
    } catch { /* next attempt */ }
    recoveryTimerRef.current = setTimeout(attemptRecovery, attempt < 2 ? 1500 : 2500);
  }, [stopRecovery]);
  const checkPlaying = useCallback(() => {
    stopRecovery();
    attemptRecovery();
  }, [attemptRecovery, stopRecovery]);

  useEffect(() => {
    if (!playerReady || !power || !currentVideo || standby) return;
    const t = setTimeout(checkPlaying, 3500);
    return () => clearTimeout(t);
  }, [playerReady, playerEpoch, power, current?.key, channel, era, standby, checkPlaying]);

  // Coming back to the app: recompute the Athens-time position, recreate the
  // player if its iframe died in the background, otherwise seek back into
  // sync (only when drifted) and press play again.
  const resumePlayback = useCallback(() => {
    setNow(athensNow());
    const s = playbackRef.current;
    if (!s.power || !s.hasVideo || s.standby) return;
    const p = playerRef.current;
    if (!p || !hostElRef.current?.querySelector("iframe")) {
      // First creation still in flight: leave it alone. Recreate when a
      // player that once worked lost its iframe in the background, or
      // when the API script failed earlier and the viewer is back
      // (returning to the app / connection restored).
      if (everReadyRef.current || playerFailedRef.current) setPlayerEpoch((e) => e + 1);
      return;
    }
    const elapsed = freshElapsedSec();
    if (elapsed === null) return; // programme rolled over; load effect takes it
    try {
      if (p.getPlayerState() === 0) { advanceRef.current(); return; }
      if (Math.abs(p.getCurrentTime() - elapsed) > 5) p.seekTo(elapsed, true);
      p.playVideo();
    } catch {
      setPlayerEpoch((e) => e + 1);
      return;
    }
    setTimeout(checkPlaying, 2000);
  }, [checkPlaying, freshElapsedSec]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === "visible") resumePlayback(); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", resumePlayback);
    window.addEventListener("pageshow", resumePlayback);
    window.addEventListener("online", resumePlayback);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", resumePlayback);
      window.removeEventListener("pageshow", resumePlayback);
      window.removeEventListener("online", resumePlayback);
    };
  }, [resumePlayback]);

  const tapToPlay = useCallback(() => {
    setNow(athensNow());
    setNeedsTap(false);
    setPlayerFailed(false);
    const p = playerRef.current;
    if (!p || !hostElRef.current?.querySelector("iframe")) {
      setPlayerEpoch((e) => e + 1);
      return;
    }
    const s = playbackRef.current;
    const elapsed = freshElapsedSec();
    if (elapsed === null) { setPlayerEpoch((e) => e + 1); return; }
    try {
      p.seekTo(elapsed, true);
      p.setVolume(s.volume);
      p.unMute();
      setMuted(false);
      p.playVideo();
    } catch {
      setPlayerEpoch((e) => e + 1);
      return;
    }
    setTimeout(checkPlaying, 2000);
  }, [checkPlaying, freshElapsedSec]);

  const changeChannel = useCallback((ch: number) => {
    setChannel(ch);
    setStaticBurst(Date.now());
    setStandby(null);
    setAdvance(null);
    setNeedsTap(false);
    stopRecovery();
    loadedKeyRef.current = "";
  }, [stopRecovery]);
  const togglePower = useCallback(() => {
    setPower((p) => {
      setPowerAnim(p ? "off" : "on");
      return !p;
    });
    setNeedsTap(false);
    stopRecovery();
    loadedKeyRef.current = "";
  }, [stopRecovery]);
  const tvWrapRef = useRef<HTMLDivElement>(null);
  const fullscreen = useCallback(() => {
    void tvWrapRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT") return;
      if (e.key === "ArrowUp") changeChannel(channel === 1 ? 2 : 1);
      else if (e.key === "ArrowDown") changeChannel(channel === 1 ? 2 : 1);
      else if (e.key === "1") changeChannel(1);
      else if (e.key === "2") changeChannel(2);
      else if (e.key.toLowerCase() === "m") setMuted((m) => !m);
      else if (e.key.toLowerCase() === "c") setCaptions((c) => !c);
      else if (e.key.toLowerCase() === "g") setView((v) => (v === "guide" ? "tv" : "guide"));
      else if (e.key.toLowerCase() === "f") fullscreen();
      else if (e.key.toLowerCase() === "p") togglePower();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [channel, changeChannel, fullscreen, togglePower]);

  const showStatic = Date.now() - staticBurst < 650 && power;
  useEffect(() => {
    if (!showStatic) return;
    const t = setTimeout(() => setStaticBurst(0), 700);
    return () => clearTimeout(t);
  }, [showStatic, staticBurst]);

  const standbyCard = !power ? null : !currentVideo ? (
    <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center gap-3 bg-[#0a0c22] px-6 text-center">
      <TestCard names={names} channel={channel} era={era} />
      <p className="font-display text-lg tracking-widest text-[var(--accent)]">{current?.slotLabel ?? "ΕΚΤΟΣ ΠΡΟΓΡΑΜΜΑΤΟΣ"}</p>
      <p className="max-w-sm text-sm text-[var(--dim)]">
        {current?.slotLabel.includes("εικόνα ελέγχου") || !next
          ? "Η μετάδοση συνεχίζεται αύριο στις 06:00."
          : `Η μετάδοση συνεχίζεται στις ${fmtMin(next.startMin)} με «${next.video?.title ?? next.slotLabel}».`}
      </p>
    </div>
  ) : standby ? (
    <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center gap-3 bg-[#0a0c22]/95 px-6 text-center">
      <p className="font-display text-2xl tracking-widest text-[var(--accent)]">ΔΙΑΛΕΙΜΜΑ</p>
      <p className="max-w-sm text-sm text-[var(--dim)]">
        {standby === "error"
          ? "Ζητούμε συγγνώμη για τη διακοπή. Το συγκεκριμένο αρχειακό βίντεο δεν είναι διαθέσιμο αυτή τη στιγμή."
          : "Η εκπομπή ολοκληρώθηκε νωρίτερα από το προγραμματισμένο."}
      </p>
      {next && <p className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-xs"><span className="badge-next badge-sm">ΑΚΟΛΟΥΘΕΙ ΜΕΤΑ</span><span className="font-mono2 text-[var(--cyan)]">{fmtMin(next.startMin)}</span><span className="text-[var(--accent)]">{next.video?.title ?? next.slotLabel}</span></p>}
    </div>
  ) : null;

  return (
    <div className="min-h-screen w-full max-w-full text-[var(--text)]" style={{ paddingTop: "env(safe-area-inset-top)" }}>
      <header className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-3 pt-3 sm:gap-x-4 sm:px-4 sm:pt-4">
        <div>
          <div className="font-display text-base font-semibold tracking-[.1em] sm:text-lg sm:tracking-[.14em]">
            Η <span className="text-[var(--accent)]">ΕΡΤ</span> ΠΟΥ ΑΓΑΠΗΣΑΜΕ
          </div>
          <div className="text-xs tracking-wide text-[var(--dim)]">Η ελληνική τηλεόραση των ’80s &amp; ’90s</div>
        </div>
        <div className="font-mono2 text-sm text-[var(--cyan)]" aria-label="Ώρα Ελλάδας">{now.clock}</div>
        <div className="hidden text-sm capitalize text-[var(--dim)] sm:block">{now.dateLabel}{now.holiday ? " · εορταστικό πρόγραμμα" : ""}</div>
        <div className="flex w-full flex-col gap-2 sm:ml-auto sm:w-auto sm:flex-row sm:flex-wrap sm:items-center">
          <div className="grid w-full grid-cols-4 overflow-hidden rounded-lg border border-[var(--border)] sm:w-auto" role="group" aria-label="Ιστορική περίοδος">
            {ERAS.map((e) => (
              <button key={e} type="button" aria-pressed={era === e}
                className={`min-h-[52px] min-w-[64px] whitespace-nowrap px-2 py-2 font-display text-lg tracking-wide [overflow-wrap:normal] [word-break:normal] sm:min-h-[48px] sm:px-3 sm:text-sm ${era === e ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
                onClick={() => { setEra(e); setStaticBurst(Date.now()); setAdvance(null); setStandby(null); loadedKeyRef.current = ""; }}>
                {e}
              </button>
            ))}
          </div>
          <div className="flex w-full items-stretch gap-2 sm:w-auto">
            <button type="button" className="remote-btn min-w-0 flex-1 whitespace-nowrap px-2 text-sm sm:flex-none sm:px-3" aria-pressed={effects} onClick={() => setEffects((f) => !f)}>
              ΕΦΕ {effects ? "ON" : "OFF"}
            </button>
            <button type="button" className="remote-btn min-w-0 flex-1 whitespace-nowrap px-2 text-sm sm:flex-none sm:px-3" onClick={() => setView(view === "guide" ? "tv" : "guide")}>GUIDE</button>
            <InstallApp />
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-7xl px-3 pb-10 pt-3 sm:px-4 sm:pt-4" style={{ paddingBottom: "calc(2.5rem + env(safe-area-inset-bottom))" }}>
        {view === "guide" ? (
          <Guide
            data={data} era={era} now={now} mode={guideMode} setMode={setGuideMode}
            channel={channel} onWatch={(ch) => { changeChannel(ch); setView("tv"); }}
            dayPrograms={dayPrograms} onClose={() => setView("tv")}
          />
        ) : (
          <div className="grid grid-cols-[minmax(0,1fr)] gap-5 lg:grid-cols-[minmax(0,1fr)_360px]">
            <section aria-label="Τηλεόραση" className="min-w-0 max-w-full">
              <div className="mb-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto_auto] gap-1.5 sm:gap-2" role="group" aria-label="Εναλλαγή καναλιού">
                {([1, 2] as const).map((ch) => (
                  <button key={ch} type="button" aria-pressed={channel === ch}
                    aria-label={`Άμεση εναλλαγή στο κανάλι ${ch} ${names[ch - 1]}`}
                    onClick={() => changeChannel(ch)}
                    className={`remote-btn min-h-[56px] min-w-0 px-1 text-base sm:px-2 sm:text-lg ${channel === ch ? "!border-[var(--accent)] !bg-none font-semibold text-[var(--on-accent)]" : ""}`}
                    style={channel === ch ? { background: "linear-gradient(180deg,#ffc233,#f59e00)" } : undefined}>
                    {ch} · {names[ch - 1]}
                  </button>
                ))}
                <button type="button" aria-label="Επόμενο κανάλι από πάνω" onClick={() => changeChannel(channel === 1 ? 2 : 1)}
                  className="remote-btn min-h-[56px] min-w-0 px-1.5 text-sm sm:px-3 sm:text-base">CH +</button>
                <button type="button" aria-label="Προηγούμενο κανάλι από πάνω" onClick={() => changeChannel(channel === 1 ? 2 : 1)}
                  className="remote-btn min-h-[56px] min-w-0 px-1.5 text-sm sm:px-3 sm:text-base">CH −</button>
                <button type="button" aria-label="Υπότιτλοι" aria-pressed={captions}
                  title={captions ? "Υπότιτλοι: ανοιχτοί (όπου υπάρχουν)" : "Υπότιτλοι: κλειστοί"}
                  onClick={() => setCaptions((c) => !c)}
                  className={`remote-btn min-h-[56px] min-w-0 px-1.5 text-sm sm:px-3 sm:text-base ${captions ? "!border-[var(--accent)] font-semibold text-[var(--accent)]" : "text-[var(--dim)]"}`}>
                  ΥΠ
                </button>
              </div>
              <div className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 font-display tracking-wider">
                <span className="text-[var(--cyan)]">CH 0{channel}</span>
                <span className="text-lg">{names[channel - 1]}</span>
                <span className="flex items-center gap-1.5 text-sm text-[var(--red)]">
                  <span className="onair-dot inline-block h-2.5 w-2.5 rounded-full bg-[var(--red)]" /> ON AIR
                </span>
                <span className="badge-now badge-sm"><span className="badge-dot" />ΠΑΙΖΕΙ ΤΩΡΑ</span>
                <span className="min-w-0 flex-1 truncate text-xs normal-case tracking-normal text-[var(--dim)]">
                  {currentVideo?.title ?? current?.slotLabel ?? "—"}
                </span>
              </div>

              <div ref={tvWrapRef} className="bg-[var(--bg)]">
                <div className={`crt-screen aspect-[4/3] w-full ${effects ? "fx-scanlines fx-vignette" : ""}`}>
                  <div className={`absolute inset-0 ${powerAnim === "on" && power ? "power-on" : ""} ${!power ? "power-off" : ""}`}
                    onAnimationEnd={() => setPowerAnim(null)}>
                    {/* CRT overscan (owner's idea, 2026-12-29): the
                        picture is zoomed ~18% so YouTube's corner chrome
                        — title/channel top, share and logo bottom,
                        card thumbnails — falls outside the visible
                        frame, exactly like a real CRT cropping the
                        edges of the broadcast. The ΣΥΝΤΟΝΙΣΜΟΣ card
                        covers the start until the overlay fades. */}
                    <div ref={hostRef} className="h-full w-full" style={{ transform: "scale(1.18)" }} />
                  </div>
                  {/* Screen shield: taps land on our television glass, never
                      on the YouTube embed — a tap there pauses it and parks
                      YouTube's title/channel/share/next-card/logo UI inside
                      the screen (owner screenshot 2026-12-29). Tapping the
                      glass unmutes, like touching a real TV; our remote
                      does everything else. Standby/tuning/tap-to-play cards
                      and the sound pill sit above this layer. */}
                  {power && currentVideo && !standby && (
                    <button type="button" aria-label="Οθόνη τηλεόρασης — πάτα για ήχο"
                      className="absolute inset-0 z-[7] cursor-default bg-transparent"
                      onClick={() => { if (muted) setMuted(false); }} />
                  )}
                  {showStatic && <StaticNoise />}
                  {showStatic && (
                    <div className="pointer-events-none absolute inset-0 z-[9] flex items-center justify-center">
                      <span className="font-display text-2xl tracking-[.3em] text-white drop-shadow">CH 0{channel}</span>
                    </div>
                  )}
                  {standbyCard}
                  {!power && (
                    <div className="absolute inset-0 z-[8] flex items-center justify-center bg-black">
                      <span className="px-4 text-center font-display tracking-[.3em] text-[#33365e]">Η ΕΡΤ ΠΟΥ ΑΓΑΠΗΣΑΜΕ</span>
                    </div>
                  )}
                  {power && currentVideo && !standby && (!playerReady || tuning) && !playerFailed && !needsTap && (
                    <div className="absolute inset-0 z-[8] flex flex-col items-center justify-center gap-2 bg-[#0a0c22] px-6 text-center" role="status">
                      <p className="font-display text-lg tracking-[.18em] text-[var(--accent)] sm:text-xl sm:tracking-[.3em]">ΣΥΝΤΟΝΙΣΜΟΣ…</p>
                      <p className="text-xs text-[var(--dim)]">{names[channel - 1]} · {currentVideo.title}</p>
                    </div>
                  )}
                  {power && currentVideo && !standby && (playerFailed || needsTap) && (
                    <div className="absolute inset-0 z-[11] flex flex-col items-center justify-center gap-3 bg-[#0a0c22]/92 px-6 text-center">
                      <p className="font-display tracking-[.25em] text-[var(--dim)]">{names[channel - 1]}</p>
                      <button type="button" onClick={tapToPlay}
                        className="remote-btn min-h-[64px] px-6 text-lg font-semibold !border-[var(--accent)] text-[var(--on-accent)]"
                        style={{ background: "linear-gradient(180deg,#ffc233,#f59e00)" }}>
                        ▶ ΠΑΤΑ ΓΙΑ ΑΝΑΠΑΡΑΓΩΓΗ
                      </button>
                      <p className="max-w-sm text-sm text-[var(--dim)]">
                        {playerFailed
                          ? "Το σήμα δεν έφτασε. Πάτα για να ξανασυντονιστεί η τηλεόραση στο τρέχον πρόγραμμα."
                          : "Η αναπαραγωγή σταμάτησε. Πάτα για να συνεχίσει από το σημείο που βρίσκεται τώρα το πρόγραμμα."}
                      </p>
                    </div>
                  )}
                  {power && muted && currentVideo && !standby && playerReady && !needsTap && !playerFailed && (
                    <button type="button" onClick={() => setMuted(false)}
                      className="absolute bottom-3 left-3 z-[10] rounded-md border border-[var(--accent)] bg-black/70 px-3 py-2 font-display text-sm tracking-wider text-[var(--accent)]">
                      🔊 ΠΑΤΑ ΓΙΑ ΗΧΟ
                    </button>
                  )}
                  {power && currentVideo && (
                    // Channel bug, top-right like Greek TV of the era, and
                    // pointer-events-none: it never blocks the player (the
                    // old bottom-right spot sat over YouTube's logo corner).
                    <div className="pointer-events-none absolute right-3 top-3 z-[10] rounded bg-black/55 px-2 py-1 font-display text-sm tracking-widest text-white/85">
                      {names[channel - 1]}
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4">
                <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="badge-now"><span className="badge-dot" />ΠΑΙΖΕΙ ΤΩΡΑ</span>
                  {current && <span className="font-mono2 text-xs text-[var(--dim)]">{fmtMin(current.startMin)}–{fmtMin(current.endMin)}</span>}
                </div>
                <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <h1 className="min-w-0 max-w-full text-base [overflow-wrap:anywhere] font-medium leading-snug sm:text-lg">
                    {currentVideo?.title ?? current?.slotLabel ?? "Εκτός προγράμματος"}
                  </h1>
                  {currentVideo?.year && <span className="font-mono2 text-xs text-[var(--dim)]">{currentVideo.year}</span>}
                  {current && <span className="rounded border border-[var(--border)] px-2 py-0.5 text-xs text-[var(--dim)]">{currentVideo?.category ?? current.slotLabel}</span>}
                  {current && !current.documented && (
                    <span className="text-xs text-[var(--dim)]" title="Το πρόγραμμα είναι δημιουργική ανασύνθεση εμπνευσμένη από οδηγούς της εποχής">δημιουργική ανασύνθεση</span>
                  )}
                  {current?.documented && <span className="text-xs text-[var(--cyan)]">ιστορικά τεκμηριωμένο</span>}
                </div>
                {currentVideo?.description && <p className="mt-1 max-w-3xl text-sm leading-relaxed text-[var(--dim)]">{currentVideo.description}</p>}
                {currentVideo && !currentVideo.youtubeId.startsWith("playlist:") && (
                  <p className="mt-1.5 text-xs text-[var(--dim)]">
                    Πηγή υλικού:{" "}
                    <a className="text-[var(--cyan)] underline-offset-2 hover:underline" target="_blank" rel="noreferrer"
                      href={`https://www.youtube.com/watch?v=${currentVideo.youtubeId}`}>
                      {currentVideo.source || "YouTube"} · YouTube
                    </a>
                    {currentVideo.series ? <> · σειρά/εκπομπή: {currentVideo.series}</> : null}
                  </p>
                )}
                {current && (
                  <div className="mt-3">
                    <div className="flex justify-between font-mono2 text-xs text-[var(--dim)]">
                      <span>{fmtMin(current.startMin)}</span>
                      <span>λήγει {fmtMin(current.endMin)}</span>
                    </div>
                    <div className="mt-1 h-1.5 overflow-hidden rounded bg-[var(--surface2)]" role="progressbar"
                      aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Πρόοδος εκπομπής">
                      <div className="h-full bg-[var(--accent)] transition-[width] duration-1000" style={{ width: `${progress * 100}%` }} />
                    </div>
                  </div>
                )}
                {next && (
                  <p className="mt-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1">
                    <span className="badge-next">ΑΚΟΛΟΥΘΕΙ ΜΕΤΑ</span>
                    <span className="font-mono2 text-xs text-[var(--cyan)]">{fmtMin(next.startMin)}</span>
                    <span className="min-w-0 max-w-full text-[13px] text-[var(--text)] [overflow-wrap:anywhere]">{next.video?.title ?? next.slotLabel}</span>
                  </p>
                )}
              </div>
            </section>

            <aside className="flex min-w-0 max-w-full flex-col gap-5">
              <Remote
                power={power} muted={muted} volume={volume} channel={channel} names={names}
                captions={captions} onCaptions={() => setCaptions((c) => !c)}
                onPower={togglePower}
                onChannel={(d) => changeChannel(channel === 1 ? 2 : 1)}
                onPickChannel={changeChannel}
                onVolume={(d) => { setVolume((v) => Math.max(0, Math.min(100, v + d))); setMuted(false); }}
                onMute={() => setMuted((m) => !m)}
                onGuide={() => setView("guide")}
                onFullscreen={fullscreen}
              />
              <section aria-label="Επόμενες εκπομπές" className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
                <h2 className="font-display tracking-widest text-[var(--accent)]">ΣΤΗ ΣΥΝΕΧΕΙΑ · {names[channel - 1]}</h2>
                <ul className="mt-3 divide-y divide-[var(--border)]">
                  {collapseFiller(programs).filter((p) => p.endMin > now.minutes).slice(0, 7).map((p) => {
                    const isNow = current?.key === p.key;
                    return (
                      <li key={p.key} className={`flex gap-3 py-2.5 ${isNow ? "guide-row-current -mx-2 rounded px-2" : ""}`}>
                        <span className="shrink-0 font-mono2 text-xs leading-5 text-[var(--cyan)]">{fmtMin(p.startMin)}</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] leading-snug">{p.video?.title ?? p.slotLabel}</span>
                          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[var(--dim)]">
                            {isNow && <span className="badge-now badge-sm"><span className="badge-dot" />ΠΑΙΖΕΙ ΤΩΡΑ</span>}
                            <span>{p.video?.category ?? p.slotLabel} · {p.endMin - p.startMin}′</span>
                          </span>
                        </span>
                      </li>
                    );
                  })}
                </ul>
                <button type="button" className="remote-btn mt-3 w-full text-sm" onClick={() => setView("guide")}>
                  ΠΛΗΡΗΣ ΟΔΗΓΟΣ ΠΡΟΓΡΑΜΜΑΤΟΣ
                </button>
              </section>
            </aside>
          </div>
        )}

        <footer className="mt-10 max-w-full [overflow-wrap:anywhere] border-t border-[var(--border)] pt-4 text-xs leading-relaxed text-[var(--dim)]">
          Ανεπίσημη νοσταλγική αναπαράσταση της ελληνικής τηλεόρασης των δεκαετιών 1980–1990 — όχι επίσημη υπηρεσία της ΕΡΤ.
          Το πρόγραμμα είναι κοινό για όλους, συγχρονισμένο με την ώρα Ελλάδας (Europe/Athens), και αποτελεί δημιουργική
          ανασύνθεση εμπνευσμένη από τηλεοπτικούς οδηγούς της εποχής, εκτός όπου σημειώνεται ως ιστορικά τεκμηριωμένο.
          Το υλικό προέρχεται από δημόσια διαθέσιμα, ενσωματώσιμα βίντεο του YouTube (Αρχείο ΕΡΤ και άλλα κανάλια
          που ανεβάζουν παλιά ελληνική τηλεόραση)· η πηγή κάθε εκπομπής αναγράφεται κάτω από τον τίτλο της.
          Ο κατάλογος έχει σήμερα {data.videos.filter((v) => v.enabled && !v.broken).length} ενεργά βίντεο από{" "}
          {new Set(data.videos.filter((v) => v.enabled && !v.broken).map((v) => v.series || v.title)).size} διαφορετικές σειρές και εκπομπές,
          συλλεγμένα από δημόσιες λίστες και κανάλια (ΕΡΤ, GreekRetroTV και άλλα αρχεία παλιάς ελληνικής τηλεόρασης) και επαληθευμένα ένα-ένα ότι επιτρέπουν ενσωμάτωση.
          Και τα δύο κανάλια ξεκινούν στις 06:00 και κλείνουν γύρω στα μεσάνυχτα, με μεταμεσονύχτια ταινία έως τη 01:00 την Παρασκευή και το Σάββατο.
          Κάθε σειρά και εκπομπή προβάλλεται το πολύ μία φορά την ημέρα και στα δύο κανάλια μαζί, όπως στην πραγματική τηλεόραση (εξαιρούνται σήματα έναρξης/λήξης, δελτία ειδήσεων και διαφημιστικά διαλείμματα)·
          όπου δεν υπάρχει φρέσκο υλικό, εμφανίζεται εικόνα ελέγχου αντί για επανάληψη.
          Τα βίντεο αναπαράγονται μέσω του επίσημου YouTube player. Οι υπότιτλοι είναι κλειστοί· το κουμπί ΥΠ τους ανοίγει όπου το βίντεο διαθέτει υπότιτλους.
        </footer>
      </main>
    </div>
  );
}

function TestCard({ names, channel, era }: { names: [string, string]; channel: number; era: number }) {
  return (
    <div className="flex flex-col items-center gap-2" aria-hidden="true">
      <div className="flex overflow-hidden rounded-md border border-white/25">
        {["#c0c0c0", "#c0c000", "#00c0c0", "#00c000", "#c000c0", "#c00000", "#0000c0"].map((c) => (
          <span key={c} className="h-12 w-6 min-[400px]:w-7 sm:h-20 sm:w-12" style={{ background: c }} />
        ))}
      </div>
      <p className="font-display tracking-[.35em] text-white/85">{names[channel - 1]} · {era}</p>
    </div>
  );
}

function Remote(props: {
  power: boolean; muted: boolean; volume: number; channel: number; names: [string, string];
  captions: boolean; onCaptions: () => void;
  onPower: () => void; onChannel: (d: number) => void; onPickChannel: (ch: number) => void;
  onVolume: (d: number) => void; onMute: () => void; onGuide: () => void; onFullscreen: () => void;
}) {
  return (
    <section aria-label="Τηλεχειριστήριο" className="min-w-0 max-w-full rounded-2xl border border-[var(--border)] bg-gradient-to-b from-[#1d2150] to-[#11143a] p-3 shadow-xl sm:p-4">
      <div className="mb-3 flex items-center justify-between">
        <span className="font-display text-xs tracking-[.3em] text-[var(--dim)]">ΤΗΛΕΧΕΙΡΙΣΤΗΡΙΟ</span>
        <span className={`h-2 w-2 rounded-full ${props.power ? "bg-[var(--red)]" : "bg-[#33365e]"}`} aria-hidden="true" />
      </div>
      <div className="grid grid-cols-[repeat(4,minmax(0,1fr))] gap-2">
        <button type="button" aria-label="Power" onClick={props.onPower}
          className="remote-btn col-span-2 !bg-none text-[var(--red)]" style={{ background: "linear-gradient(180deg,#3a1530,#22091c)" }}>
          ⏻ POWER
        </button>
        <button type="button" aria-label="Οδηγός προγράμματος" onClick={props.onGuide} className="remote-btn">GUIDE</button>
        <button type="button" aria-label="Πλήρης οθόνη" onClick={props.onFullscreen} className="remote-btn">⛶ FULL</button>

        <button type="button" aria-label={`Κανάλι 1 ${props.names[0]}`} aria-pressed={props.channel === 1}
          onClick={() => props.onPickChannel(1)}
          className={`remote-btn col-span-2 ${props.channel === 1 ? "!border-[var(--accent)] text-[var(--accent)]" : ""}`}>
          1 · {props.names[0]}
        </button>
        <button type="button" aria-label={`Κανάλι 2 ${props.names[1]}`} aria-pressed={props.channel === 2}
          onClick={() => props.onPickChannel(2)}
          className={`remote-btn col-span-2 ${props.channel === 2 ? "!border-[var(--accent)] text-[var(--accent)]" : ""}`}>
          2 · {props.names[1]}
        </button>

        <button type="button" aria-label="Επόμενο κανάλι" onClick={() => props.onChannel(1)} className="remote-btn">CH +</button>
        <button type="button" aria-label="Προηγούμενο κανάλι" onClick={() => props.onChannel(-1)} className="remote-btn">CH −</button>
        <button type="button" aria-label="Αύξηση έντασης" onClick={() => props.onVolume(10)} className="remote-btn">VOL +</button>
        <button type="button" aria-label="Μείωση έντασης" onClick={() => props.onVolume(-10)} className="remote-btn">VOL −</button>

        <button type="button" aria-label={props.muted ? "Ενεργοποίηση ήχου" : "Σίγαση"} aria-pressed={props.muted}
          onClick={props.onMute} className="remote-btn col-span-2">
          {props.muted ? "🔇 MUTE" : "🔊 MUTE"}
        </button>
        <button type="button" aria-label="Υπότιτλοι" aria-pressed={props.captions}
          title={props.captions ? "Υπότιτλοι: ανοιχτοί (όπου υπάρχουν)" : "Υπότιτλοι: κλειστοί"}
          onClick={props.onCaptions}
          className={`remote-btn col-span-2 ${props.captions ? "!border-[var(--accent)] font-semibold text-[var(--accent)]" : "text-[var(--dim)]"}`}>
          ΥΠ
        </button>
        <div className="col-span-4 flex items-center gap-2 px-1" aria-label={`Ένταση ${props.muted ? 0 : props.volume}`}>
          <div className="h-2 min-w-0 flex-1 overflow-hidden rounded bg-[#0d1030]">
            <div className="h-full bg-[var(--cyan)]" style={{ width: `${props.muted ? 0 : props.volume}%` }} />
          </div>
          <span className="font-mono2 text-xs text-[var(--dim)]">{props.muted ? 0 : props.volume}</span>
        </div>
      </div>
      <p className="mt-3 hidden text-center text-[11px] text-[var(--dim)] sm:block">Πληκτρολόγιο: ↑↓ κανάλι · 1/2 · M ήχος · C υπότιτλοι · G οδηγός · F πλήρης οθόνη · P power</p>
    </section>
  );
}

function Guide(props: {
  data: State; era: number; now: ReturnType<typeof athensNow>;
  mode: "day" | "week"; setMode: (m: "day" | "week") => void;
  channel: number; onWatch: (ch: number) => void;
  dayPrograms: { 1: Program[]; 2: Program[] }; onClose: () => void;
}) {
  const names = channelNames(props.era);
  const week = useMemo(() => {
    if (props.mode !== "week") return [];
    const [y = 1985, m = 1, d = 1] = props.now.dateKey.split("-").map(Number);
    return Array.from({ length: 7 }, (_, i) => {
      const date = new Date(Date.UTC(y, m - 1, d + i));
      const pad = (n: number) => String(n).padStart(2, "0");
      const key = `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
      const wd = date.getUTCDay();
      const both = buildBothDays({
        dateKey: key, weekday: wd, holiday: false, era: props.era,
        videos: props.data.videos, overrides: props.data.overrides, seed: props.data.scheduleSeed,
      });
      return { key, label: `${WEEKDAYS[wd]} ${date.getUTCDate()}/${date.getUTCMonth() + 1}`, ch1: both[1], ch2: both[2] };
    });
  }, [props.mode, props.now.dateKey, props.era, props.data]);

  const row = (p: Program, isToday: boolean) => {
    const isNow = isToday && props.now.minutes >= p.startMin && props.now.minutes < p.endMin;
    const pct = isNow ? ((props.now.minutes - p.startMin) / (p.endMin - p.startMin)) * 100 : 0;
    return (
      <li key={p.key} className={`py-2.5 ${isNow ? "guide-row-current -mx-2 rounded px-2" : ""}`}>
        <div className="flex gap-3">
          <span className="w-[74px] shrink-0 font-mono2 text-[11px] leading-5 text-[var(--cyan)] sm:w-24 sm:text-xs">{fmtMin(p.startMin)}–{fmtMin(p.endMin)}</span>
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="min-w-0 max-w-full text-[13px] font-medium [overflow-wrap:anywhere] leading-snug">{p.video?.title ?? p.slotLabel}</span>
              {isNow && <span className="badge-now badge-sm"><span className="badge-dot" />ΠΑΙΖΕΙ ΤΩΡΑ</span>}
            </span>
            <span className="block text-xs text-[var(--dim)]">
              {p.slotLabel} · {p.video?.category ?? "—"} · {p.endMin - p.startMin}′
              {p.video?.year ? ` · ${p.video.year}` : ""}
              {p.documented ? " · ιστορικά τεκμηριωμένο" : " · ανασύνθεση"}
            </span>
            {p.video?.description && <span className="mt-0.5 block text-xs leading-relaxed text-[var(--dim)]">{p.video.description}</span>}
          </span>
        </div>
        {isNow && <div className="ml-[86px] mt-1.5 h-1 rounded bg-[var(--surface2)] sm:ml-24"><div className="h-full rounded bg-[var(--accent)]" style={{ width: `${pct}%` }} /></div>}
      </li>
    );
  };

  return (
    <section aria-label="Οδηγός προγράμματος" className="min-w-0 max-w-full">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h2 className="font-display text-xl tracking-wider sm:text-2xl">ΟΔΗΓΟΣ ΠΡΟΓΡΑΜΜΑΤΟΣ · {props.era}</h2>
        <div className="flex overflow-hidden rounded-lg border border-[var(--border)]" role="group" aria-label="Προβολή οδηγού">
          {(["day", "week"] as const).map((m) => (
            <button key={m} type="button" aria-pressed={props.mode === m}
              className={`px-3 py-2 font-display text-sm ${props.mode === m ? "bg-[var(--accent)] text-[var(--on-accent)]" : "bg-[var(--surface)] text-[var(--dim)]"}`}
              onClick={() => props.setMode(m)}>
              {m === "day" ? "ΗΜΕΡΑ" : "ΕΒΔΟΜΑΔΑ"}
            </button>
          ))}
        </div>
        <button type="button" className="remote-btn ml-auto px-4 text-sm" onClick={props.onClose}>← ΤΗΛΕΟΡΑΣΗ</button>
      </div>
      <p className="mb-4 text-sm text-[var(--dim)]">
        Και τα δύο κανάλια ξεκινούν στις 06:00 με κανονικό πρόγραμμα και κλείνουν γύρω στα μεσάνυχτα —
        Παρασκευή και Σάββατο η μεταμεσονύχτια ταινία τραβά έως τη 01:00, μετά λήξη προγράμματος.
      </p>

      {props.mode === "day" ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))]">
          {([1, 2] as const).map((ch) => (
            <div key={ch} className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
              <div className="mb-2 flex items-center justify-between">
                <h3 className="font-display text-lg tracking-wider"><span className="text-[var(--cyan)]">CH 0{ch}</span> {names[ch - 1]}</h3>
                <button type="button" className="remote-btn px-3 text-xs" onClick={() => props.onWatch(ch)}>ΠΑΡΑΚΟΛΟΥΘΗΣΗ</button>
              </div>
              <ul className="divide-y divide-[var(--border)]">
                {collapseFiller(ch === 1 ? props.dayPrograms[1] : props.dayPrograms[2]).map((p) => row(p, true))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {week.map((day, i) => (
            <div key={day.key}>
              <h3 className="mb-2 font-display text-lg capitalize tracking-wider text-[var(--accent)]">{day.label}</h3>
              <div className="grid grid-cols-[minmax(0,1fr)] gap-5 md:grid-cols-[repeat(2,minmax(0,1fr))]">
                {([1, 2] as const).map((ch) => (
                  <div key={ch} className="min-w-0 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3 sm:p-4">
                    <h4 className="mb-1 font-display tracking-wider"><span className="text-[var(--cyan)]">CH 0{ch}</span> {names[ch - 1]}</h4>
                    <ul className="divide-y divide-[var(--border)]">
                      {collapseFiller(ch === 1 ? day.ch1 : day.ch2).filter((p) => p.video || p.filler).map((p) => row(p, i === 0))}
                    </ul>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      {props.data.guideEntries.length > 0 && (
        <div className="mt-8 rounded-xl border border-[var(--border)] bg-[var(--surface)] p-4">
          <h3 className="font-display tracking-wider text-[var(--accent)]">ΙΣΤΟΡΙΚΟΙ ΟΔΗΓΟΙ ΑΠΟ ΑΡΧΕΙΟ</h3>
          <p className="mt-1 text-xs text-[var(--dim)]">Εκπομπές που εισήχθησαν από φωτογραφίες παλιών οδηγών. Όπου το αυθεντικό βίντεο δεν υπάρχει, η αντικατάσταση σημειώνεται καθαρά.</p>
          <ul className="mt-3 divide-y divide-[var(--border)]">
            {props.data.guideEntries.map((g: GuideEntry) => {
              const linked = props.data.videos.find((v) => v.id === g.videoId);
              return (
                <li key={g.id} className="py-2.5 text-[13px]">
                  <span className="font-mono2 text-xs text-[var(--cyan)]">{g.startText}</span>{" "}
                  <span className="font-medium">{g.title}</span>{" "}
                  <span className="text-[var(--dim)]">{g.channelName} {g.dateText}</span>
                  {g.description && <span className="block text-xs text-[var(--dim)]">{g.description}</span>}
                  {linked && (
                    <span className="block text-xs">
                      {g.substitution
                        ? <span className="text-[var(--accent)]">Αντικατάσταση ίδιας κατηγορίας: {linked.title}</span>
                        : <span className="text-[var(--cyan)]">Συνδεδεμένο βίντεο: {linked.title}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </section>
  );
}

