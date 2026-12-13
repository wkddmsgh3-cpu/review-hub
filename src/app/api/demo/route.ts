import { NextResponse } from "next/server";
import { clearDemo, seedDemo } from "@/lib/demo";

export async function POST() {
  seedDemo();
  return NextResponse.json({ ok: true });
}
export async function DELETE() {
  clearDemo();
  return NextResponse.json({ ok: true });
}
