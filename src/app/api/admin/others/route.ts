import { NextRequest, NextResponse } from "next/server";
import { fetchSalesBoardSnapshot } from "@/lib/data-service";
import { verifyServerAdminSession } from "@/lib/supabase/server";
import { dateStringSchema } from "@/lib/validations";

export const dynamic = "force-dynamic";

/** "Otros vendedores" (mensuales y pasantes): solo para el panel admin; nunca sale en el endpoint público del tablero. */
export async function GET(request: NextRequest) {
  try {
    const session = await verifyServerAdminSession();
    if (!session.isAdmin) {
      return NextResponse.json({ error: "No autorizado. Se requiere rol de administrador." }, { status: 403 });
    }
    const parsedDate = dateStringSchema.safeParse(request.nextUrl.searchParams.get("date"));
    if (!parsedDate.success) {
      return NextResponse.json({ error: "Fecha inválida" }, { status: 400 });
    }
    const date = parsedDate.data;
    const [day, month] = await Promise.all([
      fetchSalesBoardSnapshot({ preset: "custom", customStart: date, customEnd: date }),
      fetchSalesBoardSnapshot({ preset: "thisMonth" }),
    ]);
    const monthPoints = new Map((month.otherSellers ?? []).map((item) => [item.seller.id, item.unitsSold]));
    const others = (day.otherSellers ?? []).map((item) => ({
      seller: item.seller,
      dayPoints: item.unitsSold,
      dayVersion: item.recordVersion,
      monthPoints: monthPoints.get(item.seller.id) ?? 0,
    }));
    return NextResponse.json({ date, monthLabel: month.dateFilter.label, others }, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "No se pudieron cargar los otros vendedores" }, { status: 500 });
  }
}
