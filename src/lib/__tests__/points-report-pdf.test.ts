import { describe, expect, it } from "vitest";
import { createPointsReportPdf } from "@/lib/points-report-pdf";
import type { PointsReport } from "@/types/points-report";

describe("PDF del reporte", () => {
  it("genera un PDF con vendedores, otros vendedores y caracteres no soportados", async () => {
    const sellers = Array.from({ length: 9 }, (_, i) => ({
      id: `s${i}`, name: i === 8 ? "Ñandú 😀 (Pasante)" : `Vendedor ${i}`, active: true, total: 10 + i,
      kind: (i === 8 ? "intern" : "regular") as "intern" | "regular",
    }));
    const days = ["2026-12-01", "2026-12-02"].map((date) => ({ date, points: Object.fromEntries(sellers.map((s) => [s.id, 5])), total: 45 }));
    const report: PointsReport = { startDate: "2026-12-01", endDate: "2026-12-02", storeName: "YACELLTECH 😀", generatedAt: new Date().toISOString(), total: 90, sellers, days, movements: [] };
    const bytes = await createPointsReportPdf(report);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(bytes.length).toBeGreaterThan(1500);
  });
});
