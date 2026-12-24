// Είσοδος με έναν κοινό κωδικό για όλο το dashboard (σελίδα και API).
// Στο Vercel (production) υπάρχουν μόνο PAGE_PASSWORD_HASH = salt:scrypt και SESSION_SECRET.
// Αν λείπουν στο production, το site μένει κλειστό. Τοπικά και σε preview δεν ζητά κωδικό
// (τα preview τα κλειδώνει ήδη το Vercel Authentication).
import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";

const DAYS = 30;
const COOKIE = "__Host-dashboard";

const same = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
const sign = (exp: string, secret: string) => createHmac("sha256", secret).update(exp).digest("hex");

export function validSession(token: string | undefined, secret: string, now = Date.now()): boolean {
  const [exp, mac, extra] = (token ?? "").split(".");
  if (!exp || !mac || extra !== undefined || !/^\d+$/.test(exp) || Number(exp) <= now) return false;
  return same(Buffer.from(mac), Buffer.from(sign(exp, secret)));
}

export function validPassword(pw: unknown, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (typeof pw !== "string" || !pw || pw.length > 200 || !salt || !hash) return false;
  return same(scryptSync(pw, salt, 32), Buffer.from(hash, "hex"));
}

const page = (message: string) => `<!DOCTYPE html><html lang="el"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>Σύνδεση</title>
<style>:root{color-scheme:dark}*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:#0a0e1a;color:#eef2fb;font:16px/1.5 system-ui,sans-serif;padding:16px}form{width:100%;max-width:340px}label{display:block;font-weight:600;margin-bottom:8px}input,button{width:100%;font:inherit;padding:12px;border-radius:8px;border:1px solid #6b7795}input{background:#161d30;color:#eef2fb}button{margin-top:12px;background:#e4002b;border-color:#e4002b;color:#fff;font-weight:600;cursor:pointer}:focus-visible{outline:2px solid #ffb020;outline-offset:2px}p{color:#ffb020}</style></head>
<body><form method="post" action="/"><label for="p">Κωδικός</label><input id="p" name="password" type="password" autocomplete="current-password" required autofocus>${message ? `<p role="alert">${message}</p>` : ""}<button>Είσοδος</button></form></body></html>`;

const headers = { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Frame-Options": "DENY" };

/** null = περνά. Αλλιώς η φόρμα κωδικού ή η άρνηση. */
export async function passwordGate(req: NextRequest): Promise<NextResponse | null> {
  const { PAGE_PASSWORD_HASH: stored, SESSION_SECRET: secret } = process.env;
  if (!stored || !secret) {
    return process.env.VERCEL_ENV === "production" ? new NextResponse("Δεν έχει οριστεί κωδικός.", { status: 503, headers }) : null;
  }
  if (validSession(req.cookies.get(COOKIE)?.value, secret)) return null;
  const path = req.nextUrl.pathname;
  if (path.startsWith("/api/")) return NextResponse.json({ error: "login" }, { status: 401, headers: { "Cache-Control": "no-store" } });
  if (req.method === "POST" && path === "/") {
    const pw = await req.formData().then((f) => f.get("password"), () => null);
    if (validPassword(pw, stored)) {
      const exp = String(Date.now() + DAYS * 86_400_000);
      const res = NextResponse.redirect(new URL("/", req.url), { status: 303, headers: { "Cache-Control": "no-store" } });
      res.cookies.set(COOKIE, `${exp}.${sign(exp, secret)}`, { httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: DAYS * 86_400 });
      return res;
    }
    await new Promise((r) => setTimeout(r, 1000)); // φρένο στις δοκιμές
    return new NextResponse(page("Λάθος κωδικός."), { status: 401, headers });
  }
  return new NextResponse(page(""), { status: 401, headers });
}
