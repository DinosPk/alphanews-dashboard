// Απαντήσεις που κρατάει το CDN του Vercel. Όσο ισχύουν, η επόμενη κλήση
// απαντιέται από το CDN: δεν τρέχει function και δεν καίγεται CPU.
import { NextResponse } from "next/server";
import { ageSeconds } from "./gaCache";

/**
 * @param sources τα αποτελέσματα του cache μαζί με το TTL τους. Αν κάποιο είναι
 * παλιό (το Next δίνει το παλιό και ανανεώνει στο παρασκήνιο) ή demo, μένει στο
 * CDN μόνο 20", ώστε να μην «παγώσουν» παλιά νούμερα.
 */
export function cdnJson(body: unknown, maxAge: number, sources: [object, number][] = []): NextResponse {
  const fresh = sources.every(([d, ttl]) => !(d as { demo?: boolean }).demo && ageSeconds(d) <= ttl);
  return NextResponse.json(body, {
    headers: {
      "Cache-Control": "public, max-age=0, must-revalidate",
      "Vercel-CDN-Cache-Control": `max-age=${fresh ? maxAge : 20}`,
    },
  });
}
