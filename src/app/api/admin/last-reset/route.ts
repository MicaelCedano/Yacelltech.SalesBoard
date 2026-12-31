import { NextResponse } from "next/server";
import { fetchLastResetAt } from "@/lib/data-service";
import { verifyServerAdminSession } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const session = await verifyServerAdminSession();
    if (!session.isAdmin) {
      return NextResponse.json({ error: "No autorizado." }, { status: 403 });
    }
    return NextResponse.json({ lastResetAt: await fetchLastResetAt() }, { status: 200 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Error al consultar el último reinicio";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
