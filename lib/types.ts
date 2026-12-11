// Κοινοί τύποι δεδομένων μεταξύ backend (API routes) και frontend.

export type RangeKey = "24h" | "7d" | "30d";

export interface PageRow {
  /** Τίτλος σελίδας/άρθρου */
  title: string;
  /** Διαδρομή URL (path) — άδειο στο real-time */
  path?: string;
  /** Ενεργοί χρήστες ή προβολές, ανάλογα με το context */
  value: number;
}

export interface ChannelRow {
  /** Όνομα πηγής/καναλιού (π.χ. Organic Search, Social, Direct) */
  channel: string;
  /** Συνεδρίες (sessions) */
  sessions: number;
  /** Ποσοστό επί του συνόλου (0-100) */
  share: number;
}

export interface TimePoint {
  /** Ετικέτα άξονα Χ (ώρα ή ημερομηνία) */
  label: string;
  /** Προβολές σελίδων (τρέχουσα περίοδος) */
  pageViews: number;
  /** Ενεργοί χρήστες */
  users: number;
  /** Προβολές της ΠΡΟΗΓΟΥΜΕΝΗΣ περιόδου (ίδια θέση) — για σύγκριση */
  prevPageViews?: number;
}

/** Απάντηση του /api/realtime (ειδήσεις «σήμερα», ανανέωση κάθε 30") */
export interface RealtimeData {
  /** Top άρθρα ειδήσεων σήμερα (προβολές) */
  topPages: PageRow[];
  /** Κατανομή ανά συσκευή */
  byDevice: { device: string; users: number }[];
  /** Κατανομή ανά χώρα (top) */
  byCountry: { country: string; users: number }[];
  /** true αν τα δεδομένα είναι ψεύτικα (demo mode) */
  demo: boolean;
  /** ISO timestamp παραγωγής */
  generatedAt: string;
}

export interface KpiValue {
  current: number;
  previous: number;
  /** Ποσοστιαία μεταβολή vs προηγούμενη περίοδος (μπορεί να είναι null) */
  changePct: number | null;
}

/** Ένα σημείο της μηνιαίας χρονοσειράς (πλήρης ημερολογιακός μήνας, 1 → τέλος). */
export interface MonthPoint {
  /** Μορφή "YYYYMM" (π.χ. "202601") */
  ym: string;
  /** Ετικέτα άξονα Χ (π.χ. "Ιαν 26") */
  label: string;
  /** Προβολές σελίδων */
  pageViews: number;
  /** Ενεργοί χρήστες */
  users: number;
  /** Συνεδρίες */
  sessions: number;
  /**
   * Μόνο για τον τρέχοντα μήνα: πρόβλεψη ολόκληρου του μήνα με αναλογία
   * (τιμή ολοκληρωμένων ημερών / ημέρες × ημέρες μήνα).
   */
  forecast?: { pageViews: number; users: number; sessions: number };
  /** Ολοκληρωμένες ημέρες που μετρήθηκαν (τρέχων μήνας) */
  daysElapsed?: number;
  /** Ημέρες του μήνα */
  daysInMonth?: number;
  /**
   * true για ΜΕΛΛΟΝΤΙΚΟΥΣ μήνες πρόβλεψης (όχι πραγματικά δεδομένα GA4).
   * Οι τιμές pageViews/users/sessions είναι τότε η πρόβλεψη του μήνα.
   */
  isForecast?: boolean;
  /** Σημείωση πρόβλεψης (εποχικότητα / μεγάλα γεγονότα) */
  note?: string;
}

/** Απάντηση του /api/monthly — μηνιαία ιστορικά στοιχεία. */
export interface MonthlyData {
  months: MonthPoint[];
  /** true αν ο τελευταίος ΠΡΑΓΜΑΤΙΚΟΣ μήνας είναι ο τρέχων (ημιτελής) */
  partialLast: boolean;
  /** true αν περιλαμβάνονται μήνες πρόβλεψης (isForecast) */
  hasForecast?: boolean;
  demo: boolean;
  generatedAt: string;
}

/** Απάντηση του /api/historical */
export interface HistoricalData {
  range: RangeKey;
  kpis: {
    pageViews: KpiValue;
    activeUsers: KpiValue;
    sessions: KpiValue;
    /** Μέση διάρκεια συνεδρίας σε δευτερόλεπτα */
    avgSessionDuration: KpiValue;
    /** Ποσοστό εμπλοκής (engagement rate) 0-100 */
    engagementRate: KpiValue;
  };
  timeseries: TimePoint[];
  topArticles: PageRow[];
  channels: ChannelRow[];
  demo: boolean;
  generatedAt: string;
}
