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
  it("no salen en el tablero, pero sí suman a la meta del Manager", () => {
    const { db, regular, other, sellers, sales } = setup();
    const snapshot = buildSalesBoardSnapshot({
      settings: db.settings, sellers, dailySales: sales, dailyGoals: [],
      dateFilter: { preset: "custom", startDate: "2026-10-27", endDate: "2026-10-27", label: "x" }, dataSource: "demo-local",
    });
    expect(snapshot.manager.totalUnitsSold).toBe(35);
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

describe("Reporte desde el último cierre", () => {
  it("no cuenta en el ciclo nuevo los puntos cerrados el día del cierre y cuadra con el total guardado", () => {
    const { regular, sellers } = setup();
    const mk = (date: string, units: number): DailySaleRecord => ({
      id: crypto.randomUUID(), seller_id: regular.id, sale_date: date, units_sold: units,
      individual_goal_snapshot: 0, version: 1, created_at: `${date}T12:00:00Z`, updated_at: `${date}T12:00:00Z`,
    });
    // Ciclo anterior: 10 el día 1 y 7 el día 5 (cerrado ese día, queda en 0). Ciclo nuevo: 3 el mismo día 5 y 4 el día 6.
    const sales = [mk("2026-12-01", 10), mk("2026-12-05", 3), mk("2026-12-06", 4)];
    const close = {
      id: crypto.randomUUID(), actor_id: null, actor_email: "a@b.c", action_type: "MONTH_CLOSED" as const, entity_type: "daily_sales" as const,
      entity_id: "2026-12-05", sale_date: "2026-12-05", created_at: "2026-12-05T20:00:00Z",
      previous_values: { period_start: "2026-12-01", period_end: "2026-12-05", total_points: 17, sellers: [{ seller_id: regular.id, month_points: 17, day_points_closed: 7 }] },
      new_values: null,
    };
    const base = { storeName: "T", sellers: [regular, ...sellers.slice(1)], sales, logs: [close] };
    // Justo después de cerrar (el día 5 quedó en 0 y aún no hay puntos nuevos), el ciclo anterior cuadra con el total guardado (17).
    const justClosed = [mk("2026-12-01", 10), mk("2026-12-05", 0)];
    expect(buildPointsReport({ ...base, sales: justClosed, startDate: "2026-12-01", endDate: "2026-12-05" }).total).toBe(17);
    // Ciclo nuevo: empieza el día del cierre, y esos 7 no cuentan (solo 3 + 4).
    const cycle = buildPointsReport({ ...base, startDate: "2026-12-05", endDate: "2026-12-06", fromCycleStart: true });
    expect(cycle.total).toBe(7);
    expect(cycle.closures).toEqual([]);
  });
  it("el reporte del ciclo nuevo no muestra movimientos anteriores al cierre del día de inicio", () => {
    const { regular } = setup();
    const log = (id: string, createdAt: string, units: number, before: number) => ({
      id, actor_id: null, actor_email: "a@b.c", action_type: "BATCH_DAILY_SALES_UPDATE" as const, entity_type: "daily_sales" as const,
      entity_id: "2026-12-05", sale_date: "2026-12-05", created_at: createdAt,
      previous_values: { sellers: [{ seller_id: regular.id, units_sold: before }] },
      new_values: { request: { mode: "add" }, sellers: [{ seller_id: regular.id, units_sold: units }] },
    });
    const close = {
      id: "close", actor_id: null, actor_email: "a@b.c", action_type: "MONTH_CLOSED" as const, entity_type: "daily_sales" as const,
      entity_id: "2026-12-05", sale_date: "2026-12-05", created_at: "2026-12-05T20:00:00Z",
      previous_values: { total_points: 7, sellers: [{ seller_id: regular.id, month_points: 7, day_points_closed: 7 }] }, new_values: null,
    };
    const logs = [log("a", "2026-12-05T15:00:00Z", 7, 0), close, log("b", "2026-12-05T21:00:00Z", 3, 0)];
    const base = { startDate: "2026-12-05", endDate: "2026-12-06", storeName: "T", sellers: [regular], sales: [], logs };
    expect(buildPointsReport({ ...base, fromCycleStart: true }).movements.map((m) => m.points)).toEqual([3]);
    expect(buildPointsReport(base).movements.map((m) => m.points)).toEqual([7, 3]);
  });
  it("la fila del manager usa el nombre configurado de la tienda", () => {
    const { db } = setup();
    const manager = db.sellers.find((s) => s.is_manager)!;
    const base = { startDate: "2026-10-27", endDate: "2026-10-27", storeName: "T", sellers: [manager], sales: [], logs: [] };
    expect(buildPointsReport({ ...base, managerName: "Daury" }).sellers[0]?.name).toBe("Daury");
    expect(buildPointsReport(base).sellers[0]?.name).toBe(manager.full_name);
  });
});
