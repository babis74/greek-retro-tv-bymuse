// Deterministic broadcast schedule: same Athens wall-clock => same program
// for every viewer. Both channels broadcast a full day, 06:00 -> 00:00
// (01:00 on Friday/Saturday when the late film pulls the close), with
// sign-on/sign-off idents and an overnight test-card standby.

export interface Video {
  id: number; youtubeId: string; playlistId: string | null;
  title: string; series: string; source: string;
  category: string; year: number | null;
  durationMin: number; description: string; channelPref: number;
  eras: string; enabled: boolean; broken: boolean; sortOrder: number;
}

export interface Override {
  id: number; channel: number; era: number; weekday: number;
  startMin: number; videoId: number; note: string; documented: boolean;
}

export interface Program {
  key: string;
  channel: number;
  startMin: number; // minutes from broadcast-day midnight (can exceed 1440)
  endMin: number;
  video: Video | null; // null => standby / test card
  slotLabel: string;
  documented: boolean;
  substitution: boolean;
  filler?: boolean; // ad/music bridge filling the gap after a shorter programme
}

export const ERAS = [1980, 1985, 1990, 1995] as const;

export function channelNames(era: number): [string, string] {
  if (era <= 1980) return ["ΕΡΤ", "ΥΕΝΕΔ"];
  if (era <= 1985) return ["ΕΡΤ 1", "ΕΡΤ 2"];
  return ["ΕΤ1", "ΕΤ2"];
}

export interface AthensNow {
  dateKey: string; // YYYY-MM-DD of the broadcast day
  weekday: number; // 0=Sun..6=Sat of broadcast day
  minutes: number; // minutes into broadcast day clock (0..1439 wall, +1440 after midnight handled by caller logic)
  wallMinutes: number;
  seconds: number;
  clock: string;
  dateLabel: string;
  holiday: boolean;
}

const HOLIDAYS = new Set(["01-01", "01-06", "03-25", "08-15", "10-28", "12-25", "12-26"]);

export function athensNow(now = new Date()): AthensNow {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Athens", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false, weekday: "short",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "0";
  let hour = Number(get("hour")) % 24;
  const minute = Number(get("minute"));
  const second = Number(get("second"));
  const y = Number(get("year")), m = Number(get("month")), d = Number(get("day"));
  // Broadcast day: before 06:00 belongs to previous day's schedule.
  const base = new Date(Date.UTC(y, m - 1, d));
  if (hour < 6) base.setUTCDate(base.getUTCDate() - 1);
  const by = base.getUTCFullYear(), bm = base.getUTCMonth() + 1, bd = base.getUTCDate();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateKey = `${by}-${pad(bm)}-${pad(bd)}`;
  const wallMinutes = hour * 60 + minute;
  const minutes = hour < 6 ? wallMinutes + 1440 : wallMinutes;
  const weekday = base.getUTCDay();
  const dateLabel = new Intl.DateTimeFormat("el-GR", {
    timeZone: "Europe/Athens", weekday: "long", day: "numeric", month: "long",
  }).format(now);
  return {
    dateKey, weekday, minutes, wallMinutes, seconds: second,
    clock: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
    dateLabel,
    holiday: HOLIDAYS.has(`${pad(bm)}-${pad(bd)}`),
  };
}

export function fmtMin(min: number): string {
  const m = ((min % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

interface Slot { start: number; dur: number; cats: string[]; label: string }

// Daypart templates, per the owner's memory of ΕΡΤ (2026-12-29): BOTH
// channels start in the morning with a normal programme — channel 2 does
// NOT sign on in the afternoon — and the broadcast day ends around
// midnight, with a late film on Friday/Saturday pulling the close to
// 01:00, followed by the sign-off ident and the overnight test card.
// No midday break, no afternoon sign-on: continuous programme
// 06:00 -> 00:00 (01:00 Fri/Sat) on both channels, in every era.
// A zone with no era-close material left still shows the test card
// rather than repeating (strict era rule below) — that is a catalog
// gap, never a scheduled off-air block.
function template(channel: number, kind: "weekday" | "saturday" | "sunday", weekday: number): Slot[] {
  const S = (start: number, dur: number, cats: string[], label: string): Slot => ({ start, dur, cats, label });
  // Friday/Saturday night: the late film runs to 01:00 before sign-off.
  const lateFilm = weekday === 5 || weekday === 6;
  const signOff = lateFilm ? 1500 : 1440; // 01:00 / 00:00
  const lateSlot = (cats: string[], label: string): Slot =>
    lateFilm
      ? S(1380, 120, ["Ταινία", "Σειρά", "Κωμωδία", "Θέατρο", "Ντοκιμαντέρ"], "Μεταμεσονύχτια ταινία")
      : S(1380, 60, cats, label);
  const closing: Slot[] = [S(signOff, 5, ["Σήμα"], "Λήξη προγράμματος")];

  if (channel === 1) {
    const morning: Slot[] = [
      S(360, 5, ["Σήμα"], "Έναρξη προγράμματος"),
      S(365, 55, ["Ενημέρωση", "Ντοκιμαντέρ", "Πολιτισμός", "Μουσική"], kind === "sunday" ? "Κυριακάτικο πρωινό" : "Πρωινή ζώνη"),
      S(420, 60, ["Παιδικά"], kind === "weekday" ? "Παιδικό πρόγραμμα" : "Παιδικά του Σαββατοκύριακου"),
      S(480, 60, ["Ενημέρωση", "Μουσική", "Πολιτισμός", "Παιδικά"], "Πρωινό μαγκαζίνο"),
      S(540, 30, ["Ειδήσεις"], "Ειδήσεις"),
      S(570, 60, ["Σειρά", "Κωμωδία", "Πολιτισμός", "Μουσική", "Ενημέρωση"], "Πρωινή σειρά"),
      S(630, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
      S(640, 50, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική"], "Ντοκιμαντέρ"),
      S(690, 90, ["Ταινία", "Σειρά", "Κωμωδία", "Θέατρο", "Ντοκιμαντέρ", "Πολιτισμός"], "Μεσημεριανή ταινία"),
      S(780, 30, ["Ειδήσεις"], "Μεσημεριανό δελτίο ειδήσεων"),
    ];
    const evening: Slot[] = [
      S(990, 30, ["Παιδικά", "Εκπαιδευτικά"], "Παιδική ζώνη"),
      S(1020, 45, ["Παιδικά"], "Παιδικά"),
      S(1065, 30, ["Παιδικά", "Εκπαιδευτικά"], "Παιδική σειρά"),
      S(1095, 45, ["Ενημέρωση", "Αθλητικά", "Πολιτισμός", "Μουσική"], "Απογευματινό μαγκαζίνο"),
      S(1140, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
      S(1150, 50, ["Σειρά", "Κωμωδία", "Πολιτισμός", "Ενημέρωση"], "Βραδινή σειρά"),
      S(1200, 30, ["Ειδήσεις"], "Κεντρικό δελτίο ειδήσεων"),
      S(1230, 60, ["Σειρά", "Κωμωδία", "Θέατρο", "Πολιτισμός"], "Βραδινή σειρά"),
      S(1290, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
      S(1300, 80, ["Ταινία", "Σειρά", "Κωμωδία", "Θέατρο"], "Ταινία της βραδιάς"),
      lateSlot(["Ντοκιμαντέρ", "Πολιτισμός", "Μουσική", "Ενημέρωση"], "Νυχτερινό πρόγραμμα"),
      ...closing,
    ];
    if (kind === "saturday") {
      return [
        ...morning,
        S(810, 90, ["Αθλητικά", "Ενημέρωση"], "Αθλητικό μεσημέρι"),
        S(900, 90, ["Ταινία", "Σειρά", "Κωμωδία", "Θέατρο"], "Απογευματινή ταινία"),
        ...evening,
      ];
    }
    if (kind === "sunday") {
      return [
        ...morning,
        S(810, 90, ["Ταινία", "Σειρά", "Θέατρο", "Κωμωδία", "Ντοκιμαντέρ", "Πολιτισμός"], "Ελληνική ταινία"),
        S(900, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
        S(910, 50, ["Παιδικά"], "Παιδική ζώνη"),
        S(960, 60, ["Σειρά", "Ενημέρωση", "Πολιτισμός", "Μουσική", "Κωμωδία", "Αθλητικά", "Ντοκιμαντέρ"], "Απογευματινή ζώνη"),
        S(1020, 30, ["Παιδικά"], "Παιδική σειρά"),
        S(1050, 90, ["Αθλητικά"], "Αθλητική Κυριακή"),
        S(1140, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
        S(1150, 50, ["Σειρά", "Κωμωδία", "Πολιτισμός", "Ενημέρωση"], "Κυριακάτικη σειρά"),
        S(1200, 30, ["Ειδήσεις"], "Κεντρικό δελτίο ειδήσεων"),
        S(1230, 60, ["Σειρά", "Κωμωδία", "Θέατρο", "Πολιτισμός"], "Βραδινή σειρά"),
        S(1290, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
        S(1300, 80, ["Ταινία", "Σειρά", "Κωμωδία", "Θέατρο"], "Ταινία της βραδιάς"),
        lateSlot(["Ντοκιμαντέρ", "Πολιτισμός", "Μουσική", "Ενημέρωση"], "Νυχτερινό πρόγραμμα"),
        ...closing,
      ];
    }
    return [
      ...morning,
      S(810, 60, ["Ενημέρωση", "Μουσική", "Πολιτισμός", "Αθλητικά", "Σειρά", "Κωμωδία"], "Μεσημεριανό μαγκαζίνο"),
      S(870, 60, ["Σειρά", "Κωμωδία", "Θέατρο", "Πολιτισμός", "Ενημέρωση", "Μουσική"], "Απογευματινή σειρά"),
      S(930, 60, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική", "Παιδικά"], "Απογευματινό πρόγραμμα"),
      ...evening,
    ];
  }

  // Channel 2: culture-leaning, but a full broadcast day from the
  // morning like channel 1 — never an afternoon sign-on.
  const morning2: Slot[] = [
    S(360, 5, ["Σήμα"], "Έναρξη προγράμματος"),
    S(365, 55, ["Μουσική", "Πολιτισμός", "Ενημέρωση", "Ντοκιμαντέρ"], "Μουσικό πρωινό"),
    S(420, 60, ["Παιδικά", "Εκπαιδευτικά"], "Παιδικό πρόγραμμα"),
    S(480, 60, ["Πολιτισμός", "Ντοκιμαντέρ", "Εκπαιδευτικά", "Μουσική", "Ενημέρωση"], "Τέχνη και πολιτισμός"),
    S(540, 30, ["Ειδήσεις"], "Ειδήσεις"),
    S(570, 60, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική"], "Ντοκιμαντέρ"),
    S(630, 45, ["Παιδικά", "Εκπαιδευτικά", "Μουσική"], "Εκπαιδευτικό πρόγραμμα"),
    S(675, 75, ["Σειρά", "Θέατρο", "Ταινία", "Πολιτισμός", "Κωμωδία"], "Ξένη σειρά"),
    S(750, 30, ["Μουσική", "Πολιτισμός", "Ενημέρωση"], "Μουσική εκπομπή"),
    S(780, 30, ["Ειδήσεις"], "Μεσημεριανό δελτίο ειδήσεων"),
    S(810, 60, ["Ενημέρωση", "Πολιτισμός", "Ντοκιμαντέρ", "Μουσική"], "Κοινωνική εκπομπή"),
  ];
  const evening2: Slot[] = [
    S(1110, 30, ["Ειδήσεις"], "Δελτίο ειδήσεων"),
    S(1140, 60, ["Θέατρο", "Σειρά", "Πολιτισμός", "Κωμωδία"], "Θεατρική παράσταση"),
    S(1200, 30, ["Ενημέρωση", "Ειδήσεις", "Πολιτισμός"], "Ενημερωτική εκπομπή"),
    S(1230, 60, ["Μουσική", "Πολιτισμός", "Ενημέρωση"], "Συναυλία"),
    S(1290, 10, ["Διαφημίσεις", "Σήμα"], "Διαφημίσεις"),
    S(1300, 80, ["Ταινία", "Σειρά", "Ντοκιμαντέρ", "Θέατρο"], "Κινηματογραφική λέσχη"),
    lateSlot(["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική"], "Ιστορικό αφιέρωμα"),
    ...closing,
  ];
  if (kind === "saturday") {
    return [
      ...morning2,
      S(870, 60, ["Αθλητικά", "Ενημέρωση", "Μουσική"], "Αθλητικό απόγευμα"),
      S(930, 60, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική", "Παιδικά"], "Ντοκιμαντέρ"),
      S(990, 45, ["Παιδικά"], "Παιδική ζώνη"),
      S(1035, 45, ["Αθλητικά", "Ενημέρωση"], "Αθλητικές εικόνες"),
      S(1080, 30, ["Μουσική", "Πολιτισμός", "Ενημέρωση"], "Μουσική εκπομπή"),
      ...evening2,
    ];
  }
  if (kind === "sunday") {
    return [
      ...morning2,
      S(870, 60, ["Θέατρο", "Σειρά", "Πολιτισμός", "Κωμωδία"], "Κυριακάτικο θέατρο"),
      S(930, 60, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική", "Παιδικά"], "Ντοκιμαντέρ"),
      S(990, 45, ["Παιδικά"], "Παιδική ζώνη"),
      S(1035, 75, ["Αθλητικά"], "Ιστορικός αγώνας"),
      ...evening2,
    ];
  }
  return [
    ...morning2,
    S(870, 60, ["Θέατρο", "Σειρά", "Πολιτισμός", "Κωμωδία"], "Απογευματινό θέατρο"),
    S(930, 60, ["Ντοκιμαντέρ", "Πολιτισμός", "Ενημέρωση", "Μουσική", "Παιδικά"], "Ντοκιμαντέρ"),
    S(990, 45, ["Παιδικά"], "Παιδική ζώνη"),
    S(1035, 45, ["Παιδικά", "Θέατρο", "Εκπαιδευτικά"], "Θέατρο σκιών / παιδικά"),
    S(1080, 30, ["Πολιτισμός", "Μουσική", "Ενημέρωση"], "Τέχνη και πολιτισμός"),
    ...evening2,
  ];
}

// Shared per-day registry across BOTH channels: a series may air at most
// once a day in total (like real TV), and no video repeats the same day.
// Authentic exceptions: idents (Σήμα) at sign-on/sign-off, up to 3 distinct
// news bulletins, up to 4 distinct ad blocks. When a zone has no fresh
// material left, it shows the standby/test-card screen instead of
// repeating — old Greek TV closed for the night, it did not loop.
export interface DayRegistry {
  usedIds: Set<number>;
  seriesCount: Map<string, number>;
  fillerUsedIds: Set<number>;
  // Main-slot picks claimed ahead of assembly (see buildBothDays):
  // key `${dateKey}|${era}|${channel}|${slotStart}` -> chosen video.
  preclaimed: Map<string, Video | null>;
  // Owner-pinned video -> channel that claimed it, so the same pinned
  // video can never air on both channels at once.
  overrideClaimedBy: Map<number, number>;
}
export function newDayRegistry(): DayRegistry {
  return { usedIds: new Set(), seriesCount: new Map(), fillerUsedIds: new Set(), preclaimed: new Map(), overrideClaimedBy: new Map() };
}

function seriesCap(category: string): number {
  if (category === "Σήμα") return Number.POSITIVE_INFINITY;
  // Bulletins/ad blocks are distinct programmes each time; the binding
  // rule for them is "never the same video twice", not the series cap.
  if (category === "Ειδήσεις") return 10;
  if (category === "Διαφημίσεις") return 8;
  return 1;
}

export function buildDay(args: {
  dateKey: string; weekday: number; holiday: boolean;
  channel: number; era: number; videos: Video[]; overrides: Override[]; seed: number;
  registry?: DayRegistry;
  // Claim-only pass: pick main programmes for slots matching the filter
  // into registry.preclaimed and return [] (no filler, no assembly).
  claimOnly?: (slotStart: number) => boolean;
}): Program[] {
  const { dateKey, weekday, holiday, channel, era, videos, overrides, seed } = args;
  const registry = args.registry ?? newDayRegistry();
  const kind = holiday || weekday === 0 ? "sunday" : weekday === 6 ? "saturday" : "weekday";
  // Playlists never enter the auto-schedule (no episode marathons).
  // Historical accuracy (2026-12-28): nothing from the era's future —
  // a programme whose year is after the selected era never plays in it,
  // even if its era tag includes it (older reruns stay allowed, as on
  // real TV). Disabled audit rows (private channels etc.) are already
  // excluded by `enabled`.
  const pool = videos.filter(
    (v) => v.enabled && !v.broken && !v.youtubeId.startsWith("playlist:")
      && (v.year === null || v.year <= era)
      && v.eras.split(",").map((e) => Number(e.trim())).includes(era),
  );
  const seriesOf = (v: Video) => (v.series || v.title).trim();
  const register = (v: Video) => {
    registry.usedIds.add(v.id);
    if (v.category !== "Σήμα") {
      const k = seriesOf(v);
      registry.seriesCount.set(k, (registry.seriesCount.get(k) ?? 0) + 1);
    }
  };

  // Owner-pinned programmes claim their series first, so the auto-schedule
  // never puts a second episode of the same series on the same day.
  const dayOverrides = overrides.filter(
    (o) => o.channel === channel && o.era === era && (o.weekday === -1 || o.weekday === weekday),
  );
  for (const o of dayOverrides) {
    const video = videos.find((v) => v.id === o.videoId && v.enabled && !v.broken);
    if (video && !registry.overrideClaimedBy.has(video.id)) {
      registry.overrideClaimedBy.set(video.id, channel);
      if (!registry.usedIds.has(video.id)) register(video);
    }
  }

  // Era purity, strict (owner, 2026-12-29: «βίντεο του 1988 στην
  // κατηγορία 1995», then «βίντεο του 1981 να εμφανίζεται στο 1985»):
  // in 1985/1990/1995 a programme is at most 2 years older than the
  // era (1985 → 1983–85, 1995 → 1993–95), in every category, hard
  // cutoff — categories widen, age never does, and a zone with no
  // era-close material shows the test card. This applies to 1980
  // too (1978–80 only), even though that archive is thin and some
  // zones may show the test card — the owner's strict rule outranks
  // a full guide.
  const maxAge = 2;
  const ageOf = (v: Video) => (v.year === null ? 99 : era - v.year);
  const inAge = (v: Video) => ageOf(v) <= maxAge;
  const ageTier = (v: Video) => {
    const a = ageOf(v);
    return a <= 2 ? 0 : a <= 4 ? 1 : a <= 6 ? 2 : a <= 8 ? 3 : a <= 12 ? 4 : 5;
  };

  const pick = (slot: Slot, remaining: number, sub: number): Video | null => {
    // Short idents/ads only fill short slots. Short archival excerpts
    // may fill a long slot as a last resort (fitScore ranks them last
    // and the filler chain bridges the rest) — in the thin 1978–80
    // archive that beats hours of test card on both channels.
    const fits = (v: Video) => slot.dur <= 15
      || ((v.category !== "Σήμα" && v.category !== "Διαφημίσεις") && v.durationMin >= 2);
    // Sign-on must not show a sign-off ident and vice versa.
    const identOk = (v: Video) => {
      if (v.category !== "Σήμα") return true;
      const t = v.title.toUpperCase();
      if (slot.label.includes("Έναρξη")) return !/ΤΕΛΟΣ|ΛΗΞΗ/.test(t);
      if (slot.label.includes("Λήξη")) return !/ΕΝΑΡΞΗ/.test(t);
      return true;
    };
    const eligible = (v: Video) =>
      slot.cats.includes(v.category) && fits(v) && identOk(v)
      && !registry.usedIds.has(v.id)
      && (registry.seriesCount.get(seriesOf(v)) ?? 0) < seriesCap(v.category);
    const wideCats = slot.start < 1200
      ? ["Σειρά", "Κωμωδία", "Ταινία", "Θέατρο", "Ντοκιμαντέρ", "Πολιτισμός", "Μουσική", "Ενημέρωση", "Αθλητικά", "Παιδικά", "Εκπαιδευτικά"]
      : ["Σειρά", "Κωμωδία", "Ταινία", "Θέατρο", "Ντοκιμαντέρ", "Πολιτισμός", "Μουσική", "Ενημέρωση", "Αθλητικά"];
    const widePool = (ageOnly: boolean) => pool.filter((v) =>
      wideCats.includes(v.category) && fits(v)
      && (!ageOnly || inAge(v))
      && !registry.usedIds.has(v.id)
      && (registry.seriesCount.get(seriesOf(v)) ?? 0) < seriesCap(v.category));
    // Era-close material only; widen categories, never age. If no
    // era-close programme exists for a zone, it shows the test card —
    // old Greek TV closed rather than airing the wrong era's material
    // (owner's strict rule, 2026-12-29).
    // No repeat exceptions (2026-12-31 fault: both 1980 channels aired
    // the same programme — repeated idents/ads/music filler overlapped
    // across channels). A video airs at most once a day across BOTH
    // channels, idents, ads and music included; a zone with no fresh
    // era-close material shows the test card instead of a duplicate.
    let candidates = pool.filter((v) => eligible(v) && inAge(v));
    if (candidates.length === 0) candidates = widePool(true);
    // A long slot whose category only has short excerpts left (e.g. a
    // 5-minute Μουσικόραμα clip for a 60-minute prime-time zone) leaves a
    // filler chain that runs dry into ΔΙΑΛΕΙΜΜΑ. Widen to any real
    // programme that actually fills the slot before settling for that.
    if (slot.dur >= 45 && candidates.length > 0
      && !candidates.some((v) => v.durationMin >= slot.dur * 0.4)) {
      const wide = ["Σειρά", "Κωμωδία", "Ταινία", "Θέατρο", "Ντοκιμαντέρ", "Πολιτισμός", "Μουσική", "Ενημέρωση", "Αθλητικά", "Παιδικά"];
      const widened = pool.filter((v) =>
        wide.includes(v.category) && v.durationMin >= slot.dur * 0.4
        && inAge(v)
        && !registry.usedIds.has(v.id)
        && (registry.seriesCount.get(seriesOf(v)) ?? 0) < seriesCap(v.category));
      if (widened.length > 0) candidates = widened;
    }
    if (candidates.length === 0) return null;
    // Prefer programmes whose real duration fills the zone (a 3-minute
    // excerpt in a 60-minute slot leaves a long ΔΙΑΛΕΙΜΜΑ card), then this
    // channel's own material, then a deterministic per-day hash so series
    // rotate between weekdays and every viewer sees the same programme.
    // Hash keys are computed once per candidate — the catalog now holds
    // 1,000+ videos, so per-comparison hashing would be wasteful.
    const fitScore = (v: Video) => {
      if (slot.dur <= 15) return v.durationMin <= slot.dur + 10 ? 0 : 1;
      // A programme much shorter than its slot leaves dead air (the
      // 2026-12-27 ΔΙΑΛΕΙΜΜΑ bug: 39′ video in a 60′ slot). Strongly
      // prefer material that fills the slot; the gap-filler chain below
      // bridges whatever remainder is left.
      if (v.durationMin >= slot.dur * 0.85 && v.durationMin <= slot.dur + 45) return 0;
      if (v.durationMin >= slot.dur * 0.6) return 1;
      if (v.durationMin >= slot.dur * 0.4) return 2;
      return 3;
    };
    const catPref = (v: Video) => {
      if (slot.label === "Διαφημίσεις") return v.category === "Διαφημίσεις" ? 0 : 1;
      if (slot.label.includes("Έναρξη") || slot.label.includes("Λήξη")) return v.category === "Σήμα" ? 0 : 1;
      return 0;
    };
    const ranked = candidates
      .map((v) => ({
        v,
        // Duration fit and era closeness together: a well-fitting
        // programme from the era's own years beats both a short excerpt
        // of the right year and a perfect-length rerun from a decade
        // earlier.
        score: fitScore(v) * 2 + ageTier(v),
        cat: catPref(v),
        // Own-channel material first; the other channel's archive is a
        // fallback only when it fits the zone much better (fit dominates).
        pref: v.channelPref === 0 || v.channelPref === channel ? 0 : 1,
        h: hash(`${dateKey}|${era}|${seed}|${channel}|${slot.start}|${sub}|${v.id}`),
      }))
      .sort((a, b) => a.cat - b.cat || a.score - b.score || a.pref - b.pref || a.h - b.h);
    const choice = ranked[0]?.v ?? null;
    if (choice) register(choice);
    return choice;
  };

  // One programme per daypart slot, like a printed TV guide: the slot is
  // the programme's fixed place in the day. (If the archival video ends
  // before its slot, the ΔΙΑΛΕΙΜΜΑ card holds until the next programme.)
  // Evening slots claim material first so prime time is never left empty
  // because the morning burned through the catalog.
  let programs: Program[] = [];
  const slots = template(channel, kind, weekday);
  const ordered = [...slots].sort((a, b) => {
    const eveA = a.start >= 1140 && a.cats.length > 0 ? 0 : 1;
    const eveB = b.start >= 1140 && b.cats.length > 0 ? 0 : 1;
    return eveA - eveB || a.start - b.start;
  });
  for (const slot of ordered) {
    const preKey = `${dateKey}|${era}|${channel}|${slot.start}`;
    if (args.claimOnly) {
      if (args.claimOnly(slot.start) && !registry.preclaimed.has(preKey)) {
        registry.preclaimed.set(preKey, slot.cats.length > 0 ? pick(slot, slot.dur, 0) : null);
      }
      continue;
    }
    const video = registry.preclaimed.has(preKey)
      ? (registry.preclaimed.get(preKey) ?? null)
      : slot.cats.length > 0 ? pick(slot, slot.dur, 0) : null;
    // The programme occupies its real duration, not the whole slot: a
    // 39′ episode in a 60′ slot ends at +39′ and the gap-filler chain
    // (ads/music) bridges to the next programme. Joining late therefore
    // lands on playing material, never on a ΔΙΑΛΕΙΜΜΑ card. A remainder
    // under 3′ is absorbed into the programme (brief bridge at most).
    let endMin = slot.start + slot.dur;
    if (video?.category === "Διαφημίσεις") {
      // One ad break, capped: even the dedicated Διαφημίσεις zone shows
      // at most 10′ of spots (the compilations run 9–12′); the rest of
      // the zone is bridged with music/a short programme, never with a
      // second ad block (owner, 2026-12-29: «3 διαφημίσεις στη σειρά!!!
      // Ποια τηλεόραση έχει 3 διαφημίσεις στη σειρά;»).
      endMin = slot.start + Math.min(slot.dur, 10, Math.max(1, video.durationMin));
    } else if (video && video.durationMin > 0 && video.durationMin < slot.dur - 1) {
      endMin = slot.start + Math.max(1, video.durationMin);
    }
    programs.push({
      key: `${dateKey}-${channel}-${era}-${slot.start}`, channel,
      startMin: slot.start, endMin, video,
      // Honest guide label when a fallback category filled the zone.
      slotLabel: video && slot.cats.length > 0
        && (!slot.cats.includes(video.category)
          || (slot.label === "Διαφημίσεις" && video.category !== "Διαφημίσεις"))
        ? video.category : slot.label,
      documented: false, substitution: false,
    });
  }

  if (args.claimOnly) return [];

  // Manual overrides pin a video at an exact time, replacing overlaps.
  for (const o of dayOverrides) {
    const video = videos.find((v) => v.id === o.videoId && v.enabled && !v.broken);
    if (!video || registry.overrideClaimedBy.get(video.id) !== channel) continue;
    const start = o.startMin < 360 ? o.startMin + 1440 : o.startMin;
    const end = start + video.durationMin;
    programs = programs.filter((p) => p.endMin <= start || p.startMin >= end);
    programs.push({
      key: `override-${o.id}-${dateKey}`,
      channel, startMin: start, endMin: end, video,
      slotLabel: o.note || "Προγραμματισμένη εκπομπή",
      documented: o.documented, substitution: false,
    });
  }
  programs.sort((a, b) => a.startMin - b.startMin);

  // Gap bridging: wherever a programme ends before the next one starts
  // (short archival video, pinned override), bridge like real TV did —
  // a short programme or music interlude, then AT MOST ONE ad break
  // immediately before the next programme. Never two ad blocks in a
  // row, never ads next to the dedicated Διαφημίσεις zone, and a single
  // break is capped (8′ here, 10′ in the dedicated zone): the old chain
  // preferred ads and filled a 23′ gap with three compilations back to
  // back (owner, 2026-12-29). Deterministic per day/channel so every
  // viewer sees the same bridge; filler respects the same series/day
  // and no-repeat rules as main programmes. A zone whose main pick came
  // up empty (thin archive) is bridged the same way instead of parking
  // on the test card for the whole slot; only the overnight standby
  // after sign-off stays off-air.
  const fillerCats = ["Μουσική", "Ενημέρωση", "Πολιτισμός", "Ντοκιμαντέρ", "Εκπαιδευτικά",
    "Παιδικά", "Κωμωδία", "Σειρά", "Θέατρο", "Αθλητικά", "Ειδήσεις", "Σήμα"];
  const fillerPool = pool.filter(
    (v) => (v.category === "Διαφημίσεις" || fillerCats.includes(v.category))
      && v.durationMin >= 1 && v.durationMin <= 40,
  );
  const filled: Program[] = [];
  for (let i = 0; i < programs.length; i++) {
    const p = programs[i];
    if (!p) continue;
    const nextP = programs[i + 1];
    const bridgeNull = !p.video && !!nextP?.video
      && p.endMin - p.startMin >= 2
      && !p.slotLabel.includes("εικόνα ελέγχου");
    if (!bridgeNull) filled.push(p);
    if ((!p.video && !bridgeNull) || !nextP) continue;
    let cursor = bridgeNull ? p.startMin : p.endMin;
    const gapEnd = nextP.startMin;
    const gap = gapEnd - cursor;
    if (gap === 1) { if (bridgeNull) filled.push(p); else p.endMin = gapEnd; continue; }
    if (gap < 2) { if (bridgeNull) filled.push(p); continue; }

    // The single ad break for this gap, if any: only between two real
    // programmes, never adjacent to another ad block, sized to the gap.
    const adsAllowed = !!p.video && !!nextP.video
      && p.video.category !== "Διαφημίσεις"
      && nextP.video.category !== "Διαφημίσεις";
    const adTarget = !adsAllowed ? 0 : gap >= 14 ? 8 : gap >= 9 ? 5 : 0;
    let adChoice: Video | null = null;
    let adShown = 0;
    if (adTarget > 0) {
      const allAds = fillerPool.filter((v) =>
        v.category === "Διαφημίσεις" && v.id !== p.video?.id);
      const freshAds = allAds.filter((v) =>
        !registry.usedIds.has(v.id)
        && (registry.seriesCount.get(seriesOf(v)) ?? 0) < seriesCap(v.category));
      // Fresh era-close spots only: repeating an ad block that already
      // aired (possibly on the other channel at the same moment) was
      // part of the 2026-12-31 identical-programme fault.
      const adCandidates = freshAds.filter(inAge);
      adChoice = adCandidates
        .map((v) => ({
          v,
          covers: v.durationMin >= adTarget ? 0 : 1,
          age: ageTier(v),
          dist: Math.abs(v.durationMin - adTarget),
          h: hash(`${dateKey}|${era}|${seed}|${channel}|adbreak|${p.startMin}|${v.id}`),
        }))
        .sort((a, b) => a.covers - b.covers || a.age - b.age || a.dist - b.dist || a.h - b.h)[0]?.v ?? null;
      if (adChoice) {
        adShown = Math.min(adTarget, Math.max(1, adChoice.durationMin));
        if (adShown < 2) { adChoice = null; adShown = 0; }
      }
    }
    const fillEnd = gapEnd - adShown;

    // Non-ad bridge first: music interlude or a short real programme,
    // era-close where possible, varied rather than one category chained.
    const catPref = (v: Video) =>
      v.category === "Μουσική" ? 0
        : v.category === "Πολιτισμός" || v.category === "Ενημέρωση" ? 1
          : v.category === "Ντοκιμαντέρ" || v.category === "Εκπαιδευτικά" || v.category === "Παιδικά" ? 2
            : v.category === "Σήμα" ? 5 : 3;
    let prevFillerCat = "";
    let prevFillerId = -1;
    let idx = 0;
    while (fillEnd - cursor >= 2 && idx < 24) {
      const remaining = fillEnd - cursor;
      let candidates = fillerPool.filter((v) => {
        if (v.category === "Διαφημίσεις" || v.id === p.video?.id) return false;
        if (registry.usedIds.has(v.id)) return false;
        if ((registry.seriesCount.get(seriesOf(v)) ?? 0) >= seriesCap(v.category)) return false;
        if (v.category === "Παιδικά" && cursor >= 1200) return false;
        if (v.category === "Σήμα") {
          if (remaining > 6) return false;
          const t = v.title.toUpperCase();
          if (/ΤΕΛΟΣ|ΛΗΞΗ/.test(t) && cursor < 1380) return false;
          if (/ΕΝΑΡΞΗ/.test(t) && cursor >= 480) return false;
        } else if (v.category !== "Μουσική" && v.durationMin < 2) return false;
        return true;
      });
      candidates = candidates.filter(inAge);
      // No repeat fallback: in thin eras (1980) the bridge runs out of
      // fresh material and the remainder stays an honest Διάλειμμα /
      // test-card row rather than repeating a clip that may be playing
      // on the other channel at the same moment (2026-12-31 fault).
      const choice = candidates
        .map((v) => ({
          v,
          // A real programme must not be cut mid-episode to fit the gap;
          // music/ident compilations truncate cleanly.
          over: v.category !== "Μουσική" && v.category !== "Σήμα" && v.durationMin > remaining + 2 ? 1 : 0,
          fit: v.durationMin >= remaining - 2 && v.durationMin <= remaining + 10 ? 0
            : v.durationMin >= remaining * 0.5 ? 1
              : v.durationMin < remaining ? 2 : 3,
          age: ageTier(v),
          repeat: v.category === prevFillerCat ? 1 : 0,
          sameClip: v.id === prevFillerId ? 1 : 0,
          cat: catPref(v),
          used: registry.usedIds.has(v.id) ? 1 : 0,
          seriesUsed: (registry.seriesCount.get(seriesOf(v)) ?? 0) >= seriesCap(v.category) ? 1 : 0,
          h: hash(`${dateKey}|${era}|${seed}|${channel}|filler|${p.startMin}|${idx}|${v.id}`),
        }))
        .sort((a, b) => a.sameClip - b.sameClip || a.over - b.over || a.seriesUsed - b.seriesUsed || a.used - b.used || a.fit - b.fit || a.age - b.age
          || a.repeat - b.repeat || a.cat - b.cat || a.h - b.h)[0]?.v ?? null;
      if (!choice) break;
      registry.fillerUsedIds.add(choice.id);
      register(choice);
      const end = Math.min(fillEnd, cursor + Math.max(1, choice.durationMin));
      filled.push({
        key: `${p.key}-filler-${idx}`, channel,
        startMin: cursor, endMin: end, video: choice,
        slotLabel: choice.category === "Μουσική" ? "Μουσικό διάλειμμα"
          : choice.category === "Σήμα" ? "Σήμα" : "Ενδιάμεσο πρόγραμμα",
        documented: false, substitution: false, filler: true,
      });
      prevFillerCat = choice.category;
      prevFillerId = choice.id;
      cursor = end;
      idx += 1;
    }

    // Any remainder the bridge could not cover: first let the ad break
    // stretch a little (still one block, still capped), then an honest
    // short Διάλειμμα row so guide and screen agree.
    let leftover = fillEnd - cursor;
    if (leftover >= 2 && adChoice && adShown < 10) {
      const ext = Math.min(leftover, 10 - adShown, Math.max(0, adChoice.durationMin - adShown));
      if (ext > 0) { adShown += ext; leftover -= ext; }
    }
    if (leftover >= 2) {
      filled.push({
        key: `${p.key}-gap`, channel,
        startMin: cursor, endMin: cursor + leftover, video: null,
        slotLabel: "Διάλειμμα", documented: false, substitution: false, filler: true,
      });
      cursor += leftover;
    } else if (leftover > 0) {
      const last = filled[filled.length - 1];
      if (last && last.endMin === cursor) last.endMin += leftover;
      cursor += leftover;
    }

    if (adChoice && adShown > 0) {
      registry.fillerUsedIds.add(adChoice.id);
      register(adChoice);
      filled.push({
        key: `${p.key}-adbreak`, channel,
        startMin: cursor, endMin: gapEnd, video: adChoice,
        slotLabel: "Διαφημίσεις",
        documented: false, substitution: false, filler: true,
      });
    }
  }
  programs = filled;

  // Overnight standby between sign-off and next sign-on (06:00).
  const lastEnd = programs.reduce((m, p) => Math.max(m, p.endMin), 0);
  programs.push({
    key: `${dateKey}-${channel}-standby`, channel,
    startMin: lastEnd, endMin: 1800, video: null,
    slotLabel: "Λήξη προγράμματος — εικόνα ελέγχου",
    documented: false, substitution: false,
  });
  return programs;
}

// Both channels together, fairly: with a full broadcast day on each
// channel, building channel 1 first (including its gap filler) burned
// the whole era pool and left channel 2 on the test card all day
// (1980/1995 simulation, 2026-12-29). Instead: prime-time main
// programmes claim first on BOTH channels, then daytime main
// programmes claim interleaved slot by slot, and only then is each
// channel assembled with its gap filler.
export function buildBothDays(args: {
  dateKey: string; weekday: number; holiday: boolean;
  era: number; videos: Video[]; overrides: Override[]; seed: number;
}): { 1: Program[]; 2: Program[] } {
  const registry = newDayRegistry();
  const claim = (channel: number, filter: (slotStart: number) => boolean) =>
    buildDay({ ...args, channel, registry, claimOnly: filter });
  for (const ch of [1, 2]) claim(ch, (start) => start >= 1110);
  const kind = args.holiday || args.weekday === 0 ? "sunday" : args.weekday === 6 ? "saturday" : "weekday";
  const starts = [...new Set([1, 2].flatMap((ch) =>
    template(ch, kind, args.weekday).map((s) => s.start).filter((start) => start < 1110),
  ))].sort((a, b) => a - b);
  for (const start of starts) {
    for (const ch of [1, 2]) claim(ch, (s) => s === start);
  }
  return {
    1: buildDay({ ...args, channel: 1, registry }),
    2: buildDay({ ...args, channel: 2, registry }),
  };
}

export function currentProgram(programs: Program[], minutes: number): { current: Program | null; next: Program | null; index: number } {
  const idx = programs.findIndex((p) => minutes >= p.startMin && minutes < p.endMin);
  if (idx === -1) {
    const nextIdx = programs.findIndex((p) => p.startMin > minutes);
    return { current: null, next: nextIdx >= 0 ? (programs[nextIdx] ?? null) : null, index: -1 };
  }
  return { current: programs[idx] ?? null, next: programs[idx + 1] ?? null, index: idx };
}
