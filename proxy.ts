// Όλο το dashboard, μαζί με τα /api, ανοίγει μόνο με κωδικό (lib/gate.ts).
import { NextRequest, NextResponse } from "next/server";
import { passwordGate } from "@/lib/gate";

export async function proxy(req: NextRequest) {
  if (req.nextUrl.pathname === "/robots.txt") return NextResponse.next();
  return (await passwordGate(req)) ?? NextResponse.next();
}

export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
