import { NextRequest } from "next/server";
import { cachedGA4, TTL } from "@/lib/gaCache";
import { cdnJson } from "@/lib/cdn";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const section = req.nextUrl.searchParams.get("section");
  const data = await cachedGA4(
    ["monthly", section ?? "all"],
    TTL.monthly,
    async () => (await import("@/lib/ga4")).getMonthly(section)
  );
  return cdnJson(data, 1800, [[data, TTL.monthly]]);
}
