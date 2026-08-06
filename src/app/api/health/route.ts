import { NextResponse } from "next/server";

export async function GET() {
  return NextResponse.json({
    ok: true,
    product: "Time & Tokens Law AI Ops",
    mode: "local-by-default demo",
  });
}
