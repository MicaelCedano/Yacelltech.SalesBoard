import { describe, expect, it } from "vitest";
import { buildClosureRows, createPointsClosurePdf, formatClosurePeriod, toWinAnsiCodes } from "@/lib/points-closure-pdf";
import type { PointsReport } from "@/types/points-report";

function report(sellers: PointsReport["sellers"]): PointsReport {
  return { startDate: "2026-12-01", endDate: "2026-12-31", storeName: "YacellTech", generatedAt: "2026-12-31T22:00:00Z", total: 0, sellers, days: [], movements: [] };
}

describe("PDF de cierre de mes para RRHH", () => {
  it("lista activos aunque tengan 0, e inactivos o Manager solo si tienen puntos, de mayor a menor", () => {
    const rows = buildClosureRows(report([
      { id: "a", name: "Ana", active: true, total: 10 },
      { id: "b", name: "Beto", active: true, total: 0 },
      { id: "c", name: "Ciro", active: false, total: 0 },
      { id: "d", name: "Dora", active: false, total: 25 },
      { id: "m", name: "Manuel", active: true, isManager: true, total: 0 },
    ]));
    expect(rows.map((row) => [row.name, row.points, row.note])).toEqual([["Dora", 25, "inactivo"], ["Ana", 10, null], ["Beto", 0, null]]);
  });
  it("escribe el período en español", () => {
    expect(formatClosurePeriod("2026-12-01", "2026-12-31")).toBe("1 al 31 de diciembre de 2026 (mes completo)");
    expect(formatClosurePeriod("2026-11-29", "2026-12-28")).toBe("29 de noviembre al 28 de diciembre de 2026");
  });
  it("codifica acentos y ñ en WinAnsi", () => {
    expect(toWinAnsiCodes("Peña ·")).toEqual([80, 101, 241, 97, 32, 183]);
  });
  it("genera un PDF válido con tabla de referencias correcta", () => {
    const pdf = createPointsClosurePdf(report([{ id: "a", name: "Núñez", active: true, total: 1234 }]));
    const text = Buffer.from(pdf).toString("latin1");
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text).toContain("(1,234)");
    expect(text).not.toMatch(/Firma|Premio|Devoluci/);
    const xref = Number(/startxref\n(\d+)/.exec(text)?.[1]);
    expect(text.slice(xref, xref + 4)).toBe("xref");
    const firstObj = Number(/0000000000 65535 f \n(\d{10})/.exec(text)?.[1]);
    expect(text.slice(firstObj, firstObj + 7)).toBe("1 0 obj");
  });
});
