import { NextRequest } from "next/server";
import { cachedGA4, TTL } from "@/lib/gaCache";
import { cdnJson } from "@/lib/cdn";
import type { RangeKey } from "@/lib/types";

export const dynamic = "force-dynamic";

const VALID: RangeKey[] = ["24h", "7d", "30d"];

export async function GET(req: NextRequest) {
  const param = req.nextUrl.searchParams.get("range") as RangeKey | null;
  const range: RangeKey = param && VALID.includes(param) ? param : "24h";
  const section = req.nextUrl.searchParams.get("section");
  const ttl = range === "24h" ? TTL.rolling24h : TTL.historical;
  const data = await cachedGA4(
    ["historical", range, section ?? "all"],
    ttl,
    async () => (await import("@/lib/ga4")).getHistorical(range, section)
  );
  return cdnJson(data, range === "24h" ? 600 : 1800, [[data, ttl]]);
}
