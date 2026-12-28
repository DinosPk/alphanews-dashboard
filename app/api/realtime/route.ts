import { cachedGA4, TTL } from "@/lib/gaCache";
import { cdnJson } from "@/lib/cdn";

// Το ga4 φορτώνεται μόνο όταν λείπει από το cache: είναι το βαρύ κομμάτι σε CPU.
export const dynamic = "force-dynamic";

export async function GET() {
  const data = await cachedGA4(["realtime"], TTL.realtime, async () => (await import("@/lib/ga4")).getRealtime());
  return cdnJson(data, 240, [[data, TTL.realtime]]);
}
