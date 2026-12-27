// Επικοινωνία με το Google Analytics Data API (GA4).
// Αν δεν υπάρχουν credentials, ή αν κάτι αποτύχει, γυρνάμε DEMO δεδομένα
// ώστε το dashboard να μη «σπάει» ποτέ.

import { BetaAnalyticsDataClient } from "@google-analytics/data";
import { OAuth2Client, GoogleAuth } from "google-auth-library";
import type {
  RealtimeData,
  HistoricalData,
  MonthlyData,
  MonthPoint,
  RangeKey,
  PageRow,
  ChannelRow,
  TimePoint,
} from "./types";
import { guardClient } from "./quotaGuard";
import { mockRealtime, mockHistorical, mockMonthly } from "./mock";
import { findSection, NEWS_PATHS } from "./sections";
import { futureForecasts } from "./forecast";

// Φίλτρο pagePath «αρχίζει με» (BEGINS_WITH)
function beginsWith(value: string) {
  return {
    filter: {
      fieldName: "pagePath",
      stringFilter: { matchType: "BEGINS_WITH" as const, value },
    },
  };
}

// Καθολικό scope: συγκεκριμένη ενότητα → μόνο αυτή· αλλιώς ΟΛΑ τα news paths.
// Τα paths είναι επαληθευμένα από GA4 export: τα άρθρα είναι top-level ανά
// κατηγορία (/koinonia/{slug}), ΟΧΙ κάτω από /news/ (που είναι μόνο το hub).
function scopeFilter(section: { pathContains: string } | null) {
  if (section) return beginsWith(section.pathContains);
  return { orGroup: { expressions: NEWS_PATHS.map((p) => beginsWith(p)) } };
}



const propertyId = process.env.GA4_PROPERTY_ID;

const hasOAuth = Boolean(
  process.env.GA4_OAUTH_CLIENT_ID &&
    process.env.GA4_OAUTH_CLIENT_SECRET &&
    process.env.GA4_OAUTH_REFRESH_TOKEN
);

const hasServiceAccount = Boolean(
  process.env.GA4_CREDENTIALS_JSON ||
    (process.env.GA4_CLIENT_EMAIL && process.env.GA4_PRIVATE_KEY)
);

// Όλες οι κλήσεις περνούν από τον φύλακα quota (lib/quotaGuard.ts).
function buildClient(): BetaAnalyticsDataClient | null {
  const raw = buildRawClient();
  return raw ? guardClient(raw) : null;
}

function buildRawClient(): BetaAnalyticsDataClient | null {
  try {
    // Προτεραιότητα: OAuth (σύνδεση με τον λογαριασμό του χρήστη).
    if (hasOAuth) {
      const oauth = new OAuth2Client(
        process.env.GA4_OAUTH_CLIENT_ID,
        process.env.GA4_OAUTH_CLIENT_SECRET
      );
      oauth.setCredentials({
        refresh_token: process.env.GA4_OAUTH_REFRESH_TOKEN,
      });
      // authClient → GoogleAuth (cast για το generic type του gax)
      const auth = new GoogleAuth({ authClient: oauth }) as unknown as GoogleAuth;
      return new BetaAnalyticsDataClient({ auth });
    }

    // Εναλλακτικά: service account.
    const json = process.env.GA4_CREDENTIALS_JSON;
    if (json) {
      return new BetaAnalyticsDataClient({ credentials: JSON.parse(json) });
    }
    const clientEmail = process.env.GA4_CLIENT_EMAIL;
    const privateKey = process.env.GA4_PRIVATE_KEY;
    if (clientEmail && privateKey) {
      return new BetaAnalyticsDataClient({
        credentials: {
          client_email: clientEmail,
          // Στα env vars τα newlines αποθηκεύονται ως \n — τα μετατρέπουμε πίσω.
          private_key: privateKey.replace(/\\n/g, "\n"),
        },
      });
    }
    return null;
  } catch (err) {
    console.error("[GA4] Σφάλμα δημιουργίας client:", err);
    return null;
  }
}

export function isConfigured(): boolean {
  return Boolean(propertyId && (hasOAuth || hasServiceAccount));
}

const property = `properties/${propertyId}`;

const DEVICE_GR: Record<string, string> = {
  mobile: "Κινητό",
  desktop: "Υπολογιστής",
  tablet: "Tablet",
  smart_tv: "Smart TV",
};

const num = (v: string | null | undefined) => Number(v ?? 0) || 0;

// ----------------------------- REAL-TIME -----------------------------

export async function getRealtime(): Promise<RealtimeData> {
  if (!isConfigured()) return mockRealtime();
  const client = buildClient();
  if (!client) return mockRealtime();

  const newsScope = scopeFilter(null);
  // ΜΗΝ χρησιμοποιείς dateRanges: "today" εδώ. Το standard Data API έχει
  // καθυστέρηση επεξεργασίας (ώρες) και το "today" μετριέται στη ΖΩΝΗ ΩΡΑΣ
  // ΤΟΥ PROPERTY — οπότε επιστρέφει ελάχιστα ή μηδενικά δεδομένα και τα
  // widgets έβγαζαν δεκάδες χρήστες αντί για χιλιάδες.
  // Αντ' αυτού δουλεύουμε με τις ΤΕΛΕΥΤΑΙΕΣ ΩΡΕΣ ΠΟΥ ΕΧΟΥΝ ΟΝΤΩΣ ΔΕΔΟΜΕΝΑ,
  // ίδια λογική με το rolling24h() — έτσι τα νούμερα του panel είναι
  // συγκρίσιμα με την κάρτα KPI «Ενεργοί χρήστες».
  const window2d = [{ startDate: "yesterday", endDate: "today" }];

  // --- Μέρος Α: ΕΙΔΗΣΕΙΣ (standard Data API — άφθονο quota, αξιόπιστο) ---
  let topPages: PageRow[];
  let byDevice: { device: string; users: number }[];
  let byCountry: { country: string; users: number }[];
  try {
    // Στάδιο 1: ωριαία δεδομένα → ποιες ώρες έχουν πραγματικά κίνηση.
    const [pagesRes] = await client.runReport({
      property,
      dateRanges: window2d,
      dimensions: [
        { name: "dateHour" },
        { name: "pageTitle" },
        { name: "pagePath" },
      ],
      metrics: [{ name: "screenPageViews" }],
      dimensionFilter: newsScope,
      orderBys: [{ dimension: { dimensionName: "dateHour" }, desc: true }],
      limit: 2000,
    });

    const pageRows = pagesRes.rows ?? [];
    const hoursWithData = [
      ...new Set(pageRows.map((r) => r.dimensionValues?.[0]?.value ?? "")),
    ]
      .filter(Boolean)
      .sort()
      .reverse();

    // Top άρθρα: οι 2 πιο πρόσφατες ώρες. Συσκευές/χώρες: τελευταίο 24ωρο.
    const recentHours = hoursWithData.slice(0, 2);
    const last24 = hoursWithData.slice(0, 24);

    // Αν (για οποιονδήποτε λόγο) δεν βρέθηκαν ώρες, πέφτουμε πίσω σε σκέτο
    // yesterday→today αντί να στείλουμε άδειο inListFilter (που σκάει).
    const scopedLast24 = last24.length
      ? {
          andGroup: {
            expressions: [
              newsScope,
              {
                filter: {
                  fieldName: "dateHour",
                  inListFilter: { values: last24 },
                },
              },
            ],
          },
        }
      : newsScope;

    // Στάδιο 2: συσκευές + χώρες, στο ίδιο 24ωρο παράθυρο.
    const [[deviceRes], [countryRes]] = await Promise.all([
      client.runReport({
        property,
        dateRanges: window2d,
        dimensions: [{ name: "deviceCategory" }],
        metrics: [{ name: "activeUsers" }],
        dimensionFilter: scopedLast24,
      }),
      // ΠΡΟΣΟΧΗ: μην βάζεις metricFilter σε αυτό το report. Εφαρμόζεται ΑΝΑ
      // ΓΡΑΜΜΗ (ανά χώρα), όχι ανά session, και το averageSessionDuration
      // καταρρέει όταν συνυπάρχει με φίλτρο pagePath — έκοβε ολόκληρες χώρες.
      // Το anti-bot φιλτράρισμα γίνεται σε επίπεδο GA4 property
      // (Admin → Data Settings → «Εξαίρεση γνωστών bots»), όχι εδώ.
      client.runReport({
        property,
        dateRanges: window2d,
        dimensions: [{ name: "country" }],
        metrics: [{ name: "activeUsers" }],
        dimensionFilter: scopedLast24,
        orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
        limit: 6,
      }),
    ]);

    // Άθροισε τα άρθρα των 2 πιο πρόσφατων ωρών ανά τίτλο.
    const agg = new Map<string, PageRow>();
    for (const row of pageRows) {
      const hour = row.dimensionValues?.[0]?.value ?? "";
      if (!recentHours.includes(hour)) continue;
      const title = row.dimensionValues?.[1]?.value || "(χωρίς τίτλο)";
      const path = row.dimensionValues?.[2]?.value || undefined;
      const v = num(row.metricValues?.[0]?.value);
      const cur = agg.get(title) ?? { title, path, value: 0 };
      cur.value += v;
      agg.set(title, cur);
    }
    topPages = [...agg.values()]
      .sort((a, b) => b.value - a.value)
      .slice(0, 8);
    byDevice = (deviceRes.rows ?? [])
      .map((row) => ({
        device:
          DEVICE_GR[row.dimensionValues?.[0]?.value ?? ""] ||
          row.dimensionValues?.[0]?.value ||
          "Άλλο",
        users: num(row.metricValues?.[0]?.value),
      }))
      .sort((a, b) => b.users - a.users);
    byCountry = (countryRes.rows ?? []).map((row) => ({
      country: row.dimensionValues?.[0]?.value || "(άγνωστη)",
      users: num(row.metricValues?.[0]?.value),
    }));
  } catch (err) {
    console.error("[GA4] Σφάλμα στα today-news, γυρνάω demo:", err);
    return mockRealtime();
  }

  return {
    topPages,
    byDevice,
    byCountry,
    demo: false,
    generatedAt: new Date().toISOString(),
  };
}

// ----------------------------- MONTHLY -----------------------------

// Σύντομα ονόματα μηνών (ελληνικά) για τις ετικέτες του άξονα Χ.
const MONTHS_GR_SHORT = [
  "Ιαν", "Φεβ", "Μαρ", "Απρ", "Μάι", "Ιουν",
  "Ιουλ", "Αυγ", "Σεπ", "Οκτ", "Νοε", "Δεκ",
];

// "YYYYMM" → "Ιαν 26"
function monthLabel(ym: string): string {
  const y = ym.slice(2, 4);
  const m = Number(ym.slice(4, 6)) - 1;
  return `${MONTHS_GR_SHORT[m] ?? ym.slice(4, 6)} ${y}`;
}

// Ο ανασχεδιασμός του site έγινε τον Απρίλιο 2026 — τα προηγούμενα δεδομένα
// αφορούν άλλη δομή/URLs και ΔΕΝ είναι συγκρίσιμα. Ο ίδιος ο Απρίλιος είναι
// μήνας μετάβασης (μερικά δεδομένα), οπότε ξεκινάμε από τον Μάιο 2026.
const LAUNCH_YEAR = 2026;
const LAUNCH_MONTH = 5; // Μάιος (1-based)

/**
 * Μηνιαία ιστορικά στοιχεία: προβολές / χρήστες / συνεδρίες ανά ημερολογιακό
 * μήνα (1η → τέλος). Χρησιμοποιεί το dimension `yearMonth`, οπότε η ομαδοποίηση
 * ανά πλήρη μήνα γίνεται αυτόματα από το GA4.
 */
export async function getMonthly(
  sectionKey?: string | null
): Promise<MonthlyData> {
  const section = findSection(sectionKey);
  if (!isConfigured()) return mockMonthly(sectionKey);
  const client = buildClient();
  if (!client) return mockMonthly(sectionKey);

  const now = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  const scope = scopeFilter(section);

  // ΣΗΜΑΝΤΙΚΟ: ΔΕΝ κάνουμε ΕΝΑ query για όλο το διάστημα με dimension yearMonth.
  // Το GA4 σε μεγάλα date ranges + φίλτρο pagePath χτυπάει cardinality όρια και
  // ρίχνει τα δεδομένα στο "(other)", που το φίλτρο δεν πιάνει → τα νούμερα
  // κατέρρεαν (π.χ. 94 αντί για ~17.000). Αντ' αυτού: ΕΝΑ μικρό query ανά μήνα.
  // Ημερομηνία στη ζώνη ώρας της Ελλάδας (ο server του Vercel τρέχει σε UTC).
  const athens = now.toLocaleDateString("sv-SE", { timeZone: "Europe/Athens" });
  const curY = Number(athens.slice(0, 4));
  const curM = Number(athens.slice(5, 7));
  const curD = Number(athens.slice(8, 10));
  const buckets: {
    ym: string;
    start: string;
    end: string;
    isCurrent: boolean;
    elapsed: number;
    lastDay: number;
  }[] = [];
  let y = LAUNCH_YEAR;
  let m = LAUNCH_MONTH;
  while (y < curY || (y === curY && m <= curM)) {
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const isCurrent = y === curY && m === curM;
    // Τρέχων μήνας: μόνο ΟΛΟΚΛΗΡΩΜΕΝΕΣ ημέρες (έως χθες), ώστε η πρόβλεψη να
    // βγαίνει σωστά με αναλογία. Την 1η του μήνα δεν υπάρχει πλήρης ημέρα →
    // δείχνουμε τη σημερινή (μερική) χωρίς πρόβλεψη.
    const elapsed = isCurrent ? curD - 1 : lastDay;
    buckets.push({
      ym: `${y}${p(m)}`,
      start: `${y}-${p(m)}-01`,
      end: isCurrent
        ? elapsed >= 1
          ? `${y}-${p(m)}-${p(elapsed)}`
          : "today"
        : `${y}-${p(m)}-${p(lastDay)}`,
      isCurrent,
      elapsed,
      lastDay,
    });
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }

  try {
    const months: MonthPoint[] = await Promise.all(
      buckets.map(async (b) => {
        const [res] = await client.runReport({
          property,
          dateRanges: [{ startDate: b.start, endDate: b.end }],
          metrics: [
            { name: "screenPageViews" },
            { name: "activeUsers" },
            { name: "sessions" },
          ],
          dimensionFilter: scope,
        });
        const row = res.rows?.[0];
        const point: MonthPoint = {
          ym: b.ym,
          label: monthLabel(b.ym),
          pageViews: num(row?.metricValues?.[0]?.value),
          users: num(row?.metricValues?.[1]?.value),
          sessions: num(row?.metricValues?.[2]?.value),
        };
        if (b.isCurrent && b.elapsed >= 1) {
          const k = b.lastDay / b.elapsed;
          point.forecast = {
            pageViews: Math.round(point.pageViews * k),
            users: Math.round(point.users * k),
            sessions: Math.round(point.sessions * k),
          };
          point.daysElapsed = b.elapsed;
          point.daysInMonth = b.lastDay;
        }
        return point;
      })
    );

    months.sort((a, b) => a.ym.localeCompare(b.ym));
    const curYm = `${curY}${p(curM)}`;
    const partialLast =
      months.length > 0 && months[months.length - 1].ym === curYm;

    // Προβλέψεις επόμενου τριμήνου — μόνο για το σύνολο των ειδήσεων
    // (οι στόχοι του πλάνου είναι συνολικοί, όχι ανά ενότητα).
    const forecasts = section ? [] : futureForecasts(curYm);
    months.push(...forecasts);

    return {
      months,
      partialLast,
      hasForecast: forecasts.length > 0,
      demo: false,
      generatedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.error("[GA4] Σφάλμα μηνιαίων, γυρνάω demo:", err);
    return mockMonthly(sectionKey);
  }
}

// ----------------------------- HISTORICAL -----------------------------

interface RangeDates {
  current: { startDate: string; endDate: string };
  previous: { startDate: string; endDate: string };
  timeDimension: "dateHour" | "date";
}

function rangeDates(range: RangeKey): RangeDates {
  switch (range) {
    case "24h":
      return {
        current: { startDate: "today", endDate: "today" },
        previous: { startDate: "yesterday", endDate: "yesterday" },
        timeDimension: "dateHour",
      };
    case "7d":
      // 7 ΟΛΟΚΛΗΡΩΜΕΝΕΣ μέρες (μέχρι χθες) — χωρίς τη μισή σημερινή.
      return {
        current: { startDate: "7daysAgo", endDate: "yesterday" },
        previous: { startDate: "14daysAgo", endDate: "8daysAgo" },
        timeDimension: "date",
      };
    case "30d":
      // 30 ΟΛΟΚΛΗΡΩΜΕΝΕΣ μέρες (μέχρι χθες).
      return {
        current: { startDate: "30daysAgo", endDate: "yesterday" },
        previous: { startDate: "60daysAgo", endDate: "31daysAgo" },
        timeDimension: "date",
      };
  }
}

const KPI_METRICS = [
  "screenPageViews",
  "activeUsers",
  "sessions",
  "averageSessionDuration",
  "engagementRate",
];

function kpiVal(current: number, previous: number) {
  const changePct =
    previous > 0 ? ((current - previous) / previous) * 100 : null;
  return { current, previous, changePct };
}

function labelFor(range: RangeKey, raw: string): string {
  // dateHour = YYYYMMDDHH ; date = YYYYMMDD
  if (range === "24h") {
    return raw.slice(8, 10) + ":00";
  }
  const m = raw.slice(4, 6);
  const d = raw.slice(6, 8);
  return `${d}/${m}`;
}

// --- Βοηθοί για κυλιόμενο 24ωρο (μορφή dateHour "YYYYMMDDHH") ---
function parseHour(s: string): Date {
  return new Date(
    Date.UTC(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8), +s.slice(8, 10))
  );
}
function fmtHour(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(
    d.getUTCHours()
  )}`;
}
// Λίστα `count` διαδοχικών ωρών (φθίνουσα) που τελειώνει στο `latest`.
function hoursBack(latest: string, count: number): string[] {
  const base = parseHour(latest).getTime();
  return Array.from({ length: count }, (_, i) =>
    fmtHour(new Date(base - i * 3600000))
  );
}

// Κυλιόμενο 24ωρο: τελευταίες 24 ώρες (με δεδομένα) vs προηγούμενες 24.
async function rolling24h(
  client: BetaAnalyticsDataClient,
  scope: ReturnType<typeof scopeFilter>
): Promise<HistoricalData> {
  const range: RangeKey = "24h";
  const dateRanges = [{ startDate: "3daysAgo", endDate: "today" }];
  const andHours = (hours: string[]) => ({
    andGroup: {
      expressions: [
        scope,
        { filter: { fieldName: "dateHour", inListFilter: { values: hours } } },
      ],
    },
  });

  // Στάδιο 1: ωριαία δεδομένα → βρες τις πιο πρόσφατες ώρες με δεδομένα.
  const [hourlyRes] = await client.runReport({
    property,
    dateRanges,
    dimensions: [{ name: "dateHour" }],
    metrics: [{ name: "screenPageViews" }, { name: "activeUsers" }],
    dimensionFilter: scope,
    orderBys: [{ dimension: { dimensionName: "dateHour" } }],
    limit: 1000,
  });
  const hourMap = new Map<string, { pv: number; users: number }>();
  for (const row of hourlyRes.rows ?? []) {
    hourMap.set(row.dimensionValues?.[0]?.value ?? "", {
      pv: num(row.metricValues?.[0]?.value),
      users: num(row.metricValues?.[1]?.value),
    });
  }
  const present = [...hourMap.keys()].sort();
  const latest = present[present.length - 1] ?? fmtHour(new Date());
  const all48 = hoursBack(latest, 48);
  const cur24 = all48.slice(0, 24);
  const prev24 = all48.slice(24, 48);
  const cur24Asc = [...cur24].reverse();
  const prev24Asc = [...prev24].reverse();

  // Χρονοσειρά: θέση-θέση, τρέχον vs προηγούμενο 24ωρο.
  const timeseries: TimePoint[] = cur24Asc.map((h, i) => {
    const c = hourMap.get(h);
    return {
      label: h.slice(8, 10) + ":00",
      pageViews: c?.pv ?? 0,
      users: c?.users ?? 0,
      prevPageViews: hourMap.get(prev24Asc[i])?.pv ?? 0,
    };
  });

  // Στάδιο 2: KPIs (τρέχον & προηγούμενο), top άρθρα, πηγές.
  const [kpiCur, kpiPrev, articlesRes, channelsRes] = await Promise.all([
    client.runReport({
      property,
      dateRanges,
      metrics: KPI_METRICS.map((name) => ({ name })),
      dimensionFilter: andHours(cur24),
    }),
    client.runReport({
      property,
      dateRanges,
      metrics: KPI_METRICS.map((name) => ({ name })),
      dimensionFilter: andHours(prev24),
    }),
    client.runReport({
      property,
      dateRanges,
      dimensions: [{ name: "pageTitle" }, { name: "pagePath" }],
      metrics: [{ name: "screenPageViews" }],
      dimensionFilter: andHours(cur24),
      orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
      limit: 10,
    }),
    client.runReport({
      property,
      dateRanges,
      dimensions: [{ name: "sessionDefaultChannelGroup" }],
      metrics: [{ name: "sessions" }],
      dimensionFilter: andHours(cur24),
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 8,
    }),
  ]);

  const cv = (r: typeof kpiCur, i: number) =>
    num(r[0].rows?.[0]?.metricValues?.[i]?.value);

  const topArticles: PageRow[] = (articlesRes[0].rows ?? []).map((row) => ({
    title: row.dimensionValues?.[0]?.value || "(χωρίς τίτλο)",
    path: row.dimensionValues?.[1]?.value || undefined,
    value: num(row.metricValues?.[0]?.value),
  }));
  const rawChannels = (channelsRes[0].rows ?? []).map((row) => ({
    channel: row.dimensionValues?.[0]?.value || "(άλλο)",
    sessions: num(row.metricValues?.[0]?.value),
  }));
  const chTotal = rawChannels.reduce((a, b) => a + b.sessions, 0) || 1;
  const channels: ChannelRow[] = rawChannels.map((c) => ({
    ...c,
    share: (c.sessions / chTotal) * 100,
  }));

  return {
    range,
    kpis: {
      pageViews: kpiVal(cv(kpiCur, 0), cv(kpiPrev, 0)),
      activeUsers: kpiVal(cv(kpiCur, 1), cv(kpiPrev, 1)),
      sessions: kpiVal(cv(kpiCur, 2), cv(kpiPrev, 2)),
      avgSessionDuration: kpiVal(cv(kpiCur, 3), cv(kpiPrev, 3)),
      engagementRate: kpiVal(cv(kpiCur, 4) * 100, cv(kpiPrev, 4) * 100),
    },
    timeseries,
    topArticles,
    channels,
    demo: false,
    generatedAt: new Date().toISOString(),
  };
}

export async function getHistorical(
  range: RangeKey,
  sectionKey?: string | null
): Promise<HistoricalData> {
  const section = findSection(sectionKey);
  if (!isConfigured()) return mockHistorical(range, sectionKey);
  const client = buildClient();
  if (!client) return mockHistorical(range, sectionKey);

  // Καθολικό scope: μία ενότητα → μόνο αυτή· αλλιώς ΟΛΕΣ οι ειδήσεις.
  // Έτσι το dashboard δεν μετράει ποτέ σειρές/live/ψυχαγωγία.
  const sectionFilter = scopeFilter(section);

  // Το 24ωρο είναι κυλιόμενο (τελευταίες 24 ώρες vs προηγούμενες 24).
  if (range === "24h") {
    try {
      return await rolling24h(client, sectionFilter);
    } catch (err) {
      console.error("[GA4] Σφάλμα κυλιόμενου 24ώρου, γυρνάω demo:", err);
      return mockHistorical(range, sectionKey);
    }
  }

  const dates = rangeDates(range);

  try {
    const [kpiRes, tsRes, tsPrevRes, articlesRes, channelsRes] =
      await Promise.all([
      // KPIs με σύγκριση δύο περιόδων
      client.runReport({
        property,
        dateRanges: [
          { ...dates.current, name: "current" },
          { ...dates.previous, name: "previous" },
        ],
        metrics: KPI_METRICS.map((name) => ({ name })),
        dimensionFilter: sectionFilter,
      }),
      // Χρονοσειρά (τάση) — τρέχουσα περίοδος
      client.runReport({
        property,
        dateRanges: [dates.current],
        dimensions: [{ name: dates.timeDimension }],
        metrics: [{ name: "screenPageViews" }, { name: "activeUsers" }],
        orderBys: [{ dimension: { dimensionName: dates.timeDimension } }],
        dimensionFilter: sectionFilter,
        limit: 1000,
      }),
      // Χρονοσειρά — ΠΡΟΗΓΟΥΜΕΝΗ περίοδος (για σύγκριση στο γράφημα)
      client.runReport({
        property,
        dateRanges: [dates.previous],
        dimensions: [{ name: dates.timeDimension }],
        metrics: [{ name: "screenPageViews" }],
        orderBys: [{ dimension: { dimensionName: dates.timeDimension } }],
        dimensionFilter: sectionFilter,
        limit: 1000,
      }),
      // Top άρθρα
      client.runReport({
        property,
        dateRanges: [dates.current],
        dimensions: [{ name: "pageTitle" }, { name: "pagePath" }],
        metrics: [{ name: "screenPageViews" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
        dimensionFilter: sectionFilter,
        limit: 10,
      }),
      // Πηγές επισκεψιμότητας
      client.runReport({
        property,
        dateRanges: [dates.current],
        dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        dimensionFilter: sectionFilter,
        limit: 8,
      }),
    ]);

    // --- KPIs: δύο γραμμές, μία ανά dateRange ---
    const cur = new Array(KPI_METRICS.length).fill(0);
    const prev = new Array(KPI_METRICS.length).fill(0);
    for (const row of kpiRes[0].rows ?? []) {
      // Με >1 dateRanges το API προσθέτει dimension "dateRange" με την τιμή
      // του ονόματος που δώσαμε ("current"/"previous").
      const drVal = row.dimensionValues?.[0]?.value ?? "";
      const target =
        drVal === "current" || drVal.endsWith("0") ? cur : prev;
      (row.metricValues ?? []).forEach((mv, i) => {
        target[i] = num(mv.value);
      });
    }

    // Προβολές προηγούμενης περιόδου, σε σειρά (αντιστοίχιση ανά θέση)
    const prevSeries = (tsPrevRes[0].rows ?? []).map((row) =>
      num(row.metricValues?.[0]?.value)
    );
    const timeseries: TimePoint[] = (tsRes[0].rows ?? []).map((row, i) => ({
      label: labelFor(range, row.dimensionValues?.[0]?.value ?? ""),
      pageViews: num(row.metricValues?.[0]?.value),
      users: num(row.metricValues?.[1]?.value),
      prevPageViews: prevSeries[i],
    }));

    const topArticles: PageRow[] = (articlesRes[0].rows ?? []).map((row) => ({
      title: row.dimensionValues?.[0]?.value || "(χωρίς τίτλο)",
      path: row.dimensionValues?.[1]?.value || undefined,
      value: num(row.metricValues?.[0]?.value),
    }));

    const rawChannels = (channelsRes[0].rows ?? []).map((row) => ({
      channel: row.dimensionValues?.[0]?.value || "(άλλο)",
      sessions: num(row.metricValues?.[0]?.value),
    }));
    const chTotal = rawChannels.reduce((a, b) => a + b.sessions, 0) || 1;
    const channels: ChannelRow[] = rawChannels.map((c) => ({
      ...c,
      share: (c.sessions / chTotal) * 100,
    }));

    return {
      range,
      kpis: {
        pageViews: kpiVal(cur[0], prev[0]),
        activeUsers: kpiVal(cur[1], prev[1]),
        sessions: kpiVal(cur[2], prev[2]),
        avgSessionDuration: kpiVal(cur[3], prev[3]),
        // engagementRate έρχεται ως αναλογία 0-1 → ποσοστό
        engagementRate: kpiVal(cur[4] * 100, prev[4] * 100),
      },
      timeseries,
      topArticles,
      channels,
      demo: false,
      generatedAt: new Date().toISOString(),
    };
  } catch (err) {
    console.error("[GA4] Σφάλμα historical, γυρνάω demo:", err);
    return mockHistorical(range, sectionKey);
  }
}

// ----------------------------- DEBUG -----------------------------
// Προσωρινό: δείχνει την ΠΡΑΓΜΑΤΙΚΗ δομή δεδομένων στο GA4, ΧΩΡΙΣ κανένα φίλτρο.
// Σκοπός: να βρούμε πώς ξεχωρίζουμε τα ειδησεογραφικά. Σβήνεται μετά.
export async function getDebugStructure() {
  if (!isConfigured()) return { error: "GA4 δεν είναι configured" };
  const client = buildClient();
  if (!client) return { error: "Δεν έγινε build ο client" };

  const dateRanges = [{ startDate: "7daysAgo", endDate: "today" }];

  const probe = async (dimNames: string[], limit = 25) => {
    try {
      const [res] = await client.runReport({
        property,
        dateRanges,
        dimensions: dimNames.map((name) => ({ name })),
        metrics: [{ name: "screenPageViews" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
        limit,
      });
      return (res.rows ?? []).map((r) => ({
        key: (r.dimensionValues ?? []).map((d) => d.value).join("  |  "),
        views: num(r.metricValues?.[0]?.value),
      }));
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { error: msg.slice(0, 200) };
    }
  };

  return {
    // 1) Τα κορυφαία paths ΟΛΟΥ του site (χωρίς φίλτρο) — η πραγματική δομή.
    topPaths: await probe(["pagePath"]),
    // 2) Υπάρχει contentGroup; Αν ναι, είναι ο σωστός τρόπος για news scope.
    contentGroups: await probe(["contentGroup"], 20),
    // 3) Πρώτο τμήμα του path (δείχνει τις "οικογένειες" URL).
    byHostname: await probe(["hostName"], 10),
    generatedAt: new Date().toISOString(),
  };
}

// --------------------- ΔΙΑΓΝΩΣΤΙΚΑ (προσωρινό) ---------------------
// Τρέχει την ίδια ερώτηση «χώρες» με διαφορετικές παραμέτρους, ώστε να
// φανεί ΠΟΙΑ παράμετρος ρίχνει τα νούμερα. Χρησιμοποιείται από /api/debug.
export async function debugCountries() {
  if (!isConfigured()) return { error: "Δεν υπάρχουν credentials GA4" };
  const client = buildClient();
  if (!client) return { error: "Απέτυχε η δημιουργία client" };

  const newsScope = scopeFilter(null);
  type Row = {
    dimensionValues?: ({ value?: string | null } | null)[] | null;
    metricValues?: ({ value?: string | null } | null)[] | null;
  };
  const rowsOf = (r: { rows?: Row[] | null }): Row[] => r.rows ?? [];
  const sum = (r: { rows?: Row[] | null }) =>
    rowsOf(r).reduce((a, row) => a + num(row.metricValues?.[0]?.value), 0);
  const list = (r: { rows?: Row[] | null }) =>
    rowsOf(r).map((row) => ({
      key: row.dimensionValues?.[0]?.value ?? "",
      users: num(row.metricValues?.[0]?.value),
    }));

  const countryQuery = (
    dateRanges: { startDate: string; endDate: string }[],
    dimensionFilter: unknown
  ) =>
    client.runReport({
      property,
      dateRanges,
      dimensions: [{ name: "country" }],
      metrics: [{ name: "activeUsers" }],
      dimensionFilter: dimensionFilter as never,
      orderBys: [{ metric: { metricName: "activeUsers" }, desc: true }],
      limit: 8,
    });

  const T = [{ startDate: "today", endDate: "today" }];
  const Y = [{ startDate: "yesterday", endDate: "yesterday" }];
  const W = [{ startDate: "7daysAgo", endDate: "today" }];

  const [
    todayScoped,
    todayAll,
    yesterdayScoped,
    yesterdayAll,
    weekScoped,
    hourly,
  ] = await Promise.all([
    countryQuery(T, newsScope),
    countryQuery(T, undefined),
    countryQuery(Y, newsScope),
    countryQuery(Y, undefined),
    countryQuery(W, newsScope),
    client.runReport({
      property,
      dateRanges: [{ startDate: "2daysAgo", endDate: "today" }],
      dimensions: [{ name: "dateHour" }],
      metrics: [{ name: "activeUsers" }],
      dimensionFilter: newsScope,
      orderBys: [{ dimension: { dimensionName: "dateHour" }, desc: true }],
      limit: 12,
    }),
  ]);

  return {
    // Αν το "σήμερα" είναι πολύ μικρότερο από το "χθες", φταίει η
    // καθυστέρηση επεξεργασίας / η ζώνη ώρας του property — όχι τα φίλτρα.
    today_newsScope: { total: sum(todayScoped[0]), rows: list(todayScoped[0]) },
    today_noFilter: { total: sum(todayAll[0]), rows: list(todayAll[0]) },
    yesterday_newsScope: {
      total: sum(yesterdayScoped[0]),
      rows: list(yesterdayScoped[0]),
    },
    yesterday_noFilter: {
      total: sum(yesterdayAll[0]),
      rows: list(yesterdayAll[0]),
    },
    last7d_newsScope: { total: sum(weekScoped[0]), rows: list(weekScoped[0]) },
    // Οι 12 πιο πρόσφατες ώρες με δεδομένα — δείχνει πού «κόβει» το GA4.
    latestHours: list(hourly[0]),
    serverTimeUtc: new Date().toISOString(),
  };
}

// ----------------------------- SEO TAGS -----------------------------
/**
 * Προβολές και τίτλος σελίδων tag (π.χ. /tag/...) τις τελευταίες 28 ημέρες.
 * Επιστρέφει null αν το GA4 δεν είναι ρυθμισμένο. Κλειδί = pagePath.
 * Ο τίτλος είναι ο πιο συχνός <title> της σελίδας (για ονόματα tags όταν
 * τα tags έρχονται από το sitemap, χωρίς όνομα).
 */
export async function getTagPageViews(
  tagBase: string
): Promise<Map<string, { views: number; title: string }> | null> {
  if (!isConfigured()) return null;
  const client = buildClient();
  if (!client) return null;
  const [res] = await client.runReport({
    property,
    dateRanges: [{ startDate: "28daysAgo", endDate: "yesterday" }],
    dimensions: [{ name: "pagePath" }, { name: "pageTitle" }],
    metrics: [{ name: "screenPageViews" }],
    dimensionFilter: beginsWith(tagBase),
    orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
    limit: 25000,
  });
  const out = new Map<string, { views: number; title: string; titleViews: number }>();
  for (const row of res.rows ?? []) {
    const path = row.dimensionValues?.[0]?.value ?? "";
    const title = row.dimensionValues?.[1]?.value ?? "";
    const v = num(row.metricValues?.[0]?.value);
    // Ενοποίηση /tag/x, /tag/x/, /tag/x/page/2/ και ?query
    const key = path
      .split("?")[0]
      .replace(/\/page\/\d+\/?$/, "/")
      .replace(/\/?$/, "/");
    const cur = out.get(key) ?? { views: 0, title: "", titleViews: -1 };
    cur.views += v;
    if (title && title !== "(not set)" && v > cur.titleViews) {
      cur.title = title;
      cur.titleViews = v;
    }
    out.set(key, cur);
  }
  return new Map([...out.entries()].map(([k, x]) => [k, { views: x.views, title: x.title }]));
}
