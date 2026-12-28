"use client";
// Αυτόματη ανανέωση που δεν καίει CPU στο Vercel χωρίς λόγο:
//  - κρυφό tab → καμία κλήση
//  - 30' χωρίς ποντίκι/πληκτρολόγιο → παύση (ξεχασμένη οθόνη)
//  - επιστροφή → ανανέωση μόνο αν πέρασε το διάστημα από την τελευταία
import { useEffect, useState } from "react";

export const IDLE_MS = 30 * 60_000;
const EVENTS = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;

let lastActive = Date.now();
let bound = false;
const wakeups = new Set<() => void>();
const isIdle = () => Date.now() - lastActive >= IDLE_MS;

function bind() {
  if (bound) return;
  bound = true;
  lastActive = Date.now();
  const onActive = () => {
    const was = isIdle();
    lastActive = Date.now();
    if (was) wakeups.forEach((f) => f());
  };
  EVENTS.forEach((e) => window.addEventListener(e, onActive, { passive: true, capture: true }));
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) return;
    lastActive = Date.now();
    wakeups.forEach((f) => f());
  });
}

/** Επαναλαμβάνει το load κάθε ms. Η πρώτη φόρτωση γίνεται από όποιον το καλεί. */
export function startPolling(load: () => void, ms: number): () => void {
  bind();
  let last = Date.now();
  const tick = () => {
    if (document.hidden || isIdle() || Date.now() - last < ms - 1000) return;
    last = Date.now();
    load();
  };
  const id = setInterval(tick, ms);
  wakeups.add(tick);
  return () => {
    clearInterval(id);
    wakeups.delete(tick);
  };
}

/** Ένδειξη ότι η ανανέωση σταμάτησε, ώστε κανείς να μη διαβάζει παλιά νούμερα για ζωντανά. */
export function IdleNotice() {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    bind();
    const check = () => setIdle(isIdle());
    const id = setInterval(check, 15_000);
    wakeups.add(check);
    return () => {
      clearInterval(id);
      wakeups.delete(check);
    };
  }, []);
  if (!idle) return null;
  return (
    <div role="status" style={{ position: "fixed", bottom: 16, left: "50%", transform: "translateX(-50%)", zIndex: 1000, background: "#1f2937", color: "#fff", padding: "10px 16px", borderRadius: 8, fontSize: 14 }}>
      Η ανανέωση σταμάτησε. Κούνησε το ποντίκι για νέα στοιχεία.
    </div>
  );
}
