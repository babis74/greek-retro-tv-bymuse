import { useEffect, useState } from "react";

// "Install like an app" layer (owner request 2026-12-29): the page is a
// PWA — manifest + icons in index.html — so when it is opened in a phone
// browser it can be pinned to the home screen and then runs standalone,
// full-screen with its own icon, like an Android app. This component is
// only the button + instructions; it does not touch the player.
//
// - If the browser offers an install prompt (Android/Chrome fires
//   beforeinstallprompt), the panel's main button triggers it directly.
// - Otherwise the panel shows the manual steps for Android/Chrome and
//   iPhone/Safari.
// - If the page already runs standalone (installed), the button hides.

interface InstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

function isStandalone(): boolean {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    (navigator as { standalone?: boolean }).standalone === true
  );
}

export function InstallApp() {
  const [open, setOpen] = useState(false);
  const [promptEvent, setPromptEvent] = useState<InstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [standalone] = useState(isStandalone);

  useEffect(() => {
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setPromptEvent(e as InstallPromptEvent);
    };
    const onInstalled = () => { setInstalled(true); setPromptEvent(null); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    window.addEventListener("appinstalled", onInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", onPrompt);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  if (standalone) return null;

  const install = async () => {
    if (!promptEvent) return;
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") setInstalled(true);
    setPromptEvent(null);
  };

  return (
    <>
      <button type="button" className="remote-btn min-w-0 flex-1 whitespace-nowrap px-2 text-sm sm:flex-none sm:px-3"
        aria-label="Εγκατάσταση σαν εφαρμογή στην αρχική οθόνη"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}>
        📲 ΕΦΑΡΜΟΓΗ
      </button>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-3 sm:items-center sm:p-4"
          role="dialog" aria-modal="true" aria-label="Εγκατάσταση σαν εφαρμογή"
          onClick={() => setOpen(false)}>
          <div className="max-h-[92dvh] w-full min-w-0 max-w-[min(28rem,calc(100vw-1.5rem))] overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 shadow-2xl sm:p-5"
            onClick={(e) => e.stopPropagation()}>
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-lg tracking-wider">
                📺 Η ΕΡΤ σαν <span className="text-[var(--accent)]">εφαρμογή</span>
              </h2>
              <button type="button" aria-label="Κλείσιμο" className="remote-btn px-3 text-sm"
                onClick={() => setOpen(false)}>✕</button>
            </div>
            <p className="mt-2 text-sm leading-relaxed text-[var(--dim)]">
              Κάρφωσέ την στην αρχική οθόνη του κινητού σου: θα ανοίγει με δικό της
              εικονίδιο, σε πλήρη οθόνη, χωρίς μπάρες browser — σαν κανονική εφαρμογή.
            </p>

            {installed ? (
              <p className="mt-4 rounded-lg border border-[var(--accent)] px-3 py-2 text-sm text-[var(--accent)]">
                ✓ Έτοιμη! Βρες το εικονίδιο «ΕΡΤ Ρετρό» στην αρχική οθόνη σου.
              </p>
            ) : promptEvent ? (
              <button type="button" onClick={install}
                className="remote-btn mt-4 min-h-[56px] w-full text-base font-semibold !border-[var(--accent)] text-[var(--on-accent)]"
                style={{ background: "linear-gradient(180deg,#ffc233,#f59e00)" }}>
                📲 ΕΓΚΑΤΑΣΤΑΣΗ ΣΤΗΝ ΑΡΧΙΚΗ ΟΘΟΝΗ
              </button>
            ) : null}

            <div className="mt-4 space-y-3 text-sm leading-relaxed">
              <div>
                <p className="font-display tracking-wider text-[var(--cyan)]">ANDROID · CHROME</p>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-[var(--dim)]">
                  <li>Άνοιξε τον σύνδεσμο της τηλεόρασης στον <strong className="text-[var(--text)]">Chrome</strong> του κινητού.</li>
                  <li>Πάτα το μενού <strong className="text-[var(--text)]">⋮</strong> πάνω δεξιά.</li>
                  <li>Διάλεξε <strong className="text-[var(--text)]">«Εγκατάσταση εφαρμογής»</strong> ή <strong className="text-[var(--text)]">«Προσθήκη στην αρχική οθόνη»</strong>.</li>
                  <li>Επιβεβαίωσε με <strong className="text-[var(--text)]">«Εγκατάσταση»</strong> — το εικονίδιο μπαίνει στην αρχική οθόνη.</li>
                </ol>
              </div>
              <div>
                <p className="font-display tracking-wider text-[var(--cyan)]">IPHONE · SAFARI</p>
                <ol className="mt-1 list-decimal space-y-1 pl-5 text-[var(--dim)]">
                  <li>Άνοιξε τον σύνδεσμο στο <strong className="text-[var(--text)]">Safari</strong>.</li>
                  <li>Πάτα το κουμπί κοινοποίησης <strong className="text-[var(--text)]">⬆</strong>.</li>
                  <li>Διάλεξε <strong className="text-[var(--text)]">«Προσθήκη στην οθόνη Αφετηρίας»</strong> και μετά <strong className="text-[var(--text)]">«Προσθήκη»</strong>.</li>
                </ol>
              </div>
              <p className="text-xs text-[var(--dim)]">
                Δεν χρειάζεται κανένας λογαριασμός: όποιος ανοίγει τον σύνδεσμο
                βλέπει αμέσως την τηλεόραση — κανάλια, εποχές, οδηγό και
                τηλεχειριστήριο — και μπορεί να την καρφιτσώσει με τα βήματα
                παραπάνω. Στείλε τον σύνδεσμο σε όποιον θες να τη δει.
              </p>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
