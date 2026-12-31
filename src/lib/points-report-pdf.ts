import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import type { PointsReport } from "@/types/points-report";

const PAGE: [number, number] = [842, 595]; // A4 horizontal
const MARGIN = 36;
const ROW_H = 18;
const COLS_PER_CHUNK = 7;
const INK = rgb(0.1, 0.1, 0.12);
const MUTED = rgb(0.4, 0.4, 0.45);
const LINE = rgb(0.85, 0.85, 0.88);
const HEAD_BG = rgb(0.94, 0.95, 0.97);

function fmt(n: number | null | undefined) {
  return n === null || n === undefined ? "-" : n.toLocaleString("es-DO");
}

function formatDate(date: string) {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

const kindLabel = (kind: string | undefined) => (kind === "monthly" ? "Solo mensual" : kind === "intern" ? "Pasante" : "Vendedor");

/** PDF del reporte de puntos: resumen por vendedor (con "Otros vendedores" aparte) y detalle día a día. */
export async function createPointsReportPdf(report: PointsReport): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);

  // Las fuentes estándar solo cubren WinAnsi: cualquier otro carácter (emojis, etc.) se cambia por "?".
  const safe = (text: string, f: PDFFont) =>
    Array.from(text).map((ch) => { try { f.encodeText(ch); return ch; } catch { return "?"; } }).join("");
  const fit = (text: string, f: PDFFont, size: number, width: number) => {
    let out = safe(text, f);
    while (out.length > 1 && f.widthOfTextAtSize(out, size) > width) out = out.slice(0, -2) + (out.length > 2 ? "." : "");
    return out;
  };

  let page: PDFPage = pdf.addPage(PAGE);
  let y = PAGE[1] - MARGIN;
  const width = PAGE[0] - MARGIN * 2;

  const newPage = () => { page = pdf.addPage(PAGE); y = PAGE[1] - MARGIN; };
  const ensure = (h: number) => { if (y - h < MARGIN + 14) newPage(); };
  const text = (value: string, x: number, size: number, f = font, color = INK, maxWidth?: number) =>
    page.drawText(maxWidth ? fit(value, f, size, maxWidth) : safe(value, f), { x, y, size, font: f, color });
  const textRight = (value: string, xRight: number, size: number, f = font, color = INK) => {
    const s = safe(value, f);
    page.drawText(s, { x: xRight - f.widthOfTextAtSize(s, size), y, size, font: f, color });
  };
  const hline = (at: number) => page.drawLine({ start: { x: MARGIN, y: at }, end: { x: MARGIN + width, y: at }, thickness: 0.5, color: LINE });

  // Encabezado
  y -= 14;
  text(`${report.storeName} · Reporte de puntos`, MARGIN, 18, bold);
  y -= 18;
  text(`Del ${formatDate(report.startDate)} al ${formatDate(report.endDate)}`, MARGIN, 11, font, MUTED);
  y -= 13;
  text(`Generado: ${new Date(report.generatedAt).toLocaleString("es-DO", { timeZone: "America/Santo_Domingo" })}`, MARGIN, 9, font, MUTED);
  y -= 26;

  // Resumen por vendedor
  const regular = report.sellers.filter((s) => (s.kind ?? "regular") === "regular");
  const others = report.sellers.filter((s) => (s.kind ?? "regular") !== "regular");
  const sum = (list: typeof report.sellers) => list.reduce((acc, s) => acc + s.total, 0);
  const totalX = MARGIN + width;
  const typeX = MARGIN + 330;

  const summaryHead = (title: string) => {
    ensure(ROW_H * 2);
    page.drawRectangle({ x: MARGIN, y: y - 5, width, height: ROW_H, color: HEAD_BG });
    text(title, MARGIN + 6, 10, bold);
    text("Tipo", typeX, 10, bold);
    textRight("Puntos", totalX - 6, 10, bold);
    y -= ROW_H;
  };
  const summaryRow = (s: (typeof report.sellers)[number]) => {
    ensure(ROW_H);
    const base = s.name.replace(/ \((Pasante|Mensual)\)$/, "");
    text(base + (s.active ? "" : " (inactivo)"), MARGIN + 6, 10, font, INK, 300);
    text(kindLabel(s.kind), typeX, 10, font, MUTED);
    textRight(fmt(s.total), totalX - 6, 10);
    hline(y - 5);
    y -= ROW_H;
  };
  const subtotalRow = (label: string, value: number) => {
    ensure(ROW_H);
    text(label, MARGIN + 6, 10, bold);
    textRight(fmt(value), totalX - 6, 10, bold);
    y -= ROW_H + 6;
  };

  summaryHead("Vendedores");
  regular.forEach(summaryRow);
  subtotalRow("Subtotal vendedores", sum(regular));
  if (others.length > 0) {
    summaryHead("Otros vendedores (no salen en la TV)");
    others.forEach(summaryRow);
    subtotalRow("Subtotal otros vendedores", sum(others));
  }
  ensure(ROW_H + 8);
  page.drawRectangle({ x: MARGIN, y: y - 5, width, height: ROW_H + 2, color: HEAD_BG });
  text("TOTAL GENERAL", MARGIN + 6, 11, bold);
  textRight(fmt(report.total), totalX - 6, 11, bold);
  y -= ROW_H + 14;

  // Cierres de mes del período
  if (report.closures && report.closures.length > 0) {
    ensure(ROW_H * 2);
    text("Cierres de mes en el período", MARGIN, 11, bold);
    y -= ROW_H;
    for (const closure of report.closures) {
      ensure(ROW_H);
      text(`${formatDate(closure.closedDate)} · ciclo ${formatDate(closure.periodStart)} a ${formatDate(closure.periodEnd)}`, MARGIN + 6, 9, font, INK, 520);
      textRight(`${fmt(closure.totalPoints)} pts`, totalX - 6, 9);
      y -= ROW_H - 4;
    }
  }

  // Detalle día a día, por bloques de columnas
  const activeDays = report.days.filter((day) => day.total > 0);
  const chunks: (typeof report.sellers)[] = [];
  for (let i = 0; i < report.sellers.length; i += COLS_PER_CHUNK) chunks.push(report.sellers.slice(i, i + COLS_PER_CHUNK));

  chunks.forEach((chunk, index) => {
    newPage();
    text(`Detalle día a día${chunks.length > 1 ? ` (parte ${index + 1} de ${chunks.length})` : ""}`, MARGIN, 13, bold);
    y -= 15;
    text("Solo se muestran los días con puntos.", MARGIN, 8, font, MUTED);
    y -= 20;

    const dateW = 70;
    const totalW = 70;
    const colW = (width - dateW - totalW) / COLS_PER_CHUNK;
    const header = () => {
      page.drawRectangle({ x: MARGIN, y: y - 5, width, height: ROW_H, color: HEAD_BG });
      text("Fecha", MARGIN + 4, 8, bold);
      chunk.forEach((s, i) => text(s.name, MARGIN + dateW + i * colW + 2, 7, bold, INK, colW - 6));
      textRight("Total día", MARGIN + width - 4, 8, bold);
      y -= ROW_H;
    };
    header();
    for (const day of activeDays) {
      if (y - ROW_H < MARGIN + 14) { newPage(); header(); }
      text(formatDate(day.date), MARGIN + 4, 9);
      chunk.forEach((s, i) => textRight(fmt(day.points[s.id]), MARGIN + dateW + (i + 1) * colW - 6, 9));
      textRight(fmt(day.total), MARGIN + width - 4, 9, bold);
      hline(y - 5);
      y -= ROW_H;
    }
    if (activeDays.length === 0) text("No hay puntos en este período.", MARGIN + 4, 9, font, MUTED);
    else {
      if (y - ROW_H < MARGIN + 14) { newPage(); header(); }
      text("Total", MARGIN + 4, 9, bold);
      chunk.forEach((s, i) => textRight(fmt(s.total), MARGIN + dateW + (i + 1) * colW - 6, 9, bold));
      textRight(fmt(report.total), MARGIN + width - 4, 9, bold);
    }
  });

  // Pie con número de página
  const pages = pdf.getPages();
  pages.forEach((p, i) => {
    p.drawText(safe(`${report.storeName} · Página ${i + 1} de ${pages.length}`, font), { x: MARGIN, y: 18, size: 8, font, color: MUTED });
  });
  return pdf.save();
}
