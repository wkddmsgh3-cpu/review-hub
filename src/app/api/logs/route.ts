import { NextResponse, connection } from "next/server";
import { db } from "@/lib/db";

export async function GET() {
  await connection();
  return NextResponse.json({ logs: db().prepare("SELECT * FROM logs ORDER BY id DESC LIMIT 50").all() });
}
