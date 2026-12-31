import { describe, expect, it } from "vitest";
import { buildSalesBoardSnapshot } from "@/lib/calculations";
import { buildPointsReport } from "@/lib/points-report";
import { createSeedDemoDatabase } from "@/lib/demo-store";
import type { DailySaleRecord } from "@/types/salesboard";

function setup() {
  const db = createSeedDemoDatabase("daily_34_of_50");
  const regular = db.sellers.find((s) => !s.is_manager)!;
  const other = { ...db.sellers.find((s) => !s.is_manager && s.id !== regular.id)!, seller_kind: "intern" as const, show_on_board: false };
  const sellers = [regular, other];
  const sale = (sellerId: string, units: number): DailySaleRecord => ({
    id: crypto.randomUUID(), seller_id: sellerId, sale_date: "2026-10-27", units_sold: units,
    individual_goal_snapshot: 0, version: 1, created_at: "2026-10-27T12:00:00Z", updated_at: "2026-10-27T12:00:00Z",
  });
  return { db, regular, other, sellers, sales: [sale(regular.id, 10), sale(other.id, 25)] };
}

describe("Otros vendedores (mensuales y pasantes)", () => {
  it("no suman al tablero ni al Manager, pero quedan aparte para el reporte", () => {
    const { db, regular, other, sellers, sales } = setup();
    const snapshot = buildSalesBoardSnapshot({
      settings: db.settings, sellers, dailySales: sales, dailyGoals: [],
      dateFilter: { preset: "custom", startDate: "2026-10-27", endDate: "2026-10-27", label: "x" }, dataSource: "demo-local",
    });
    expect(snapshot.manager.totalUnitsSold).toBe(10);
    expect(snapshot.rankedSellers.map((r) => r.seller.id)).toEqual([regular.id]);
    expect(snapshot.allSellersAdminTable.map((r) => r.seller.id)).toEqual([regular.id]);
    expect(snapshot.otherSellers).toEqual([{ seller: other, unitsSold: 25, recordVersion: 1 }]);
  });
  it("salen en el reporte al final con su tipo", () => {
    const { regular, other, sellers, sales } = setup();
    const report = buildPointsReport({ startDate: "2026-10-27", endDate: "2026-10-27", storeName: "T", sellers: [other, regular], sales, logs: [] });
    expect(report.sellers.map((s) => s.name)).toEqual([regular.full_name, `${other.full_name} (Pasante)`]);
    expect(report.sellers[1]).toMatchObject({ kind: "intern", total: 25 });
    expect(report.total).toBe(35);
  });
});
