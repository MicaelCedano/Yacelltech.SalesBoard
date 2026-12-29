import type { PointsReport } from "@/types/points-report";

/**
 * PDF de cierre de mes de puntos para RRHH.
 * Solo lleva cada vendedor con sus puntos del período y el total: sin firmas, premios ni devoluciones.
 * Se genera sin dependencias (PDF 1.4 con Helvetica estándar y codificación WinAnsi).
 */

export interface ClosureRow {
  id: string;
  name: string;
  points: number;
  note: string | null;
}

/**
 * Filas del cierre: todos los vendedores activos (aunque tengan 0) y cualquier
 * inactivo o Manager que sí tenga puntos en el período, de mayor a menor.
 */
export function buildClosureRows(report: PointsReport): ClosureRow[] {
  return report.sellers
    .filter((seller) => seller.total > 0 || (seller.active && !seller.isManager))
    .map((seller) => ({
      id: seller.id,
      name: seller.name,
      points: seller.total,
      note: seller.isManager ? "Manager" : seller.active ? null : "inactivo",
    }))
    .sort((a, b) => b.points - a.points || a.name.localeCompare(b.name, "es"));
}

const MONTHS_ES = [
  "enero", "febrero", "marzo", "abril", "mayo", "junio",
  "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre",
];

function lastDayOfMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function formatClosurePeriod(startDate: string, endDate: string): string {
  const [sy, sm, sd] = startDate.split("-").map(Number) as [number, number, number];
  const [ey, em, ed] = endDate.split("-").map(Number) as [number, number, number];
  const sMonth = MONTHS_ES[sm - 1] ?? "";
  const eMonth = MONTHS_ES[em - 1] ?? "";
  if (sy === ey && sm === em) {
    if (sd === 1 && ed === lastDayOfMonth(ey, em)) return `${sd} al ${ed} de ${eMonth} de ${ey} (mes completo)`;
    if (sd === ed) return `${sd} de ${eMonth} de ${ey}`;
    return `${sd} al ${ed} de ${eMonth} de ${ey}`;
  }
  if (sy === ey) return `${sd} de ${sMonth} al ${ed} de ${eMonth} de ${ey}`;
  return `${sd} de ${sMonth} de ${sy} al ${ed} de ${eMonth} de ${ey}`;
}

// --- Texto WinAnsi ---------------------------------------------------------

const WIN_ANSI_EXTRA: Record<string, number> = {
  "€": 0x80, "‚": 0x82, "ƒ": 0x83, "„": 0x84, "…": 0x85, "†": 0x86, "‡": 0x87, "ˆ": 0x88, "‰": 0x89,
  "Š": 0x8a, "‹": 0x8b, "Œ": 0x8c, "Ž": 0x8e, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95,
  "–": 0x96, "—": 0x97, "˜": 0x98, "™": 0x99, "š": 0x9a, "›": 0x9b, "œ": 0x9c, "ž": 0x9e, "Ÿ": 0x9f,
};

/** Convierte texto a códigos WinAnsi; lo que no existe se aproxima sin acentos o con "?". */
export function toWinAnsiCodes(text: string): number[] {
  const codes: number[] = [];
  for (const char of text.replace(/[\u00A0\u2007\u202F]/g, " ")) {
    const cp = char.codePointAt(0) ?? 63;
    if (cp >= 32 && cp <= 126) codes.push(cp);
    else if (cp >= 0xa1 && cp <= 0xff) codes.push(cp);
    else if (WIN_ANSI_EXTRA[char] !== undefined) codes.push(WIN_ANSI_EXTRA[char]!);
    else {
      const base = char.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const baseCp = base.codePointAt(0) ?? 63;
      codes.push(base.length === 1 && baseCp >= 32 && baseCp <= 126 ? baseCp : 63);
    }
  }
  return codes;
}

// Anchos AFM (1/1000 em) de los códigos 32..255 en WinAnsi.
const HELVETICA = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,761,556,0,222,556,333,1000,556,556,333,1000,667,333,1000,0,611,0,0,222,222,333,333,350,556,1000,333,1000,500,333,944,0,500,667,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500];
const HELVETICA_BOLD = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,761,556,0,278,556,500,1000,556,556,333,1000,667,333,1000,0,611,0,0,278,278,500,500,350,556,1000,333,1000,556,333,944,0,500,667,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556];

type FontKey = "F1" | "F2";

function textWidth(text: string, font: FontKey, size: number): number {
  const table = font === "F2" ? HELVETICA_BOLD : HELVETICA;
  return toWinAnsiCodes(text).reduce((sum, code) => sum + (table[code - 32] || 556), 0) * size / 1000;
}

function fitText(text: string, font: FontKey, size: number, maxWidth: number): string {
  if (textWidth(text, font, size) <= maxWidth) return text;
  let cut = text;
  while (cut.length > 1 && textWidth(`${cut}...`, font, size) > maxWidth) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}...`;
}

function pdfString(text: string): string {
  let out = "(";
  for (const code of toWinAnsiCodes(text)) {
    if (code === 0x28 || code === 0x29 || code === 0x5c) out += `\\${String.fromCharCode(code)}`;
    else if (code < 32 || code > 126) out += `\\${code.toString(8).padStart(3, "0")}`;
    else out += String.fromCharCode(code);
  }
  return `${out})`;
}

type Rgb = [number, number, number];
const BLUE: Rgb = [0, 0.478, 1];
const BLACK: Rgb = [0.114, 0.114, 0.122];
const GRAY: Rgb = [0.4, 0.4, 0.42];
const LIGHT: Rgb = [0.949, 0.949, 0.969];
const LINE: Rgb = [0.82, 0.82, 0.84];
const WHITE: Rgb = [1, 1, 1];

const n = (value: number) => (Math.round(value * 100) / 100).toString();
const rgb = (c: Rgb) => c.map(n).join(" ");

class Page {
  ops: string[] = [];
  text(x: number, y: number, value: string, font: FontKey, size: number, color: Rgb) {
    this.ops.push(`BT /${font} ${n(size)} Tf ${rgb(color)} rg ${n(x)} ${n(y)} Td ${pdfString(value)} Tj ET`);
  }
  textRight(xRight: number, y: number, value: string, font: FontKey, size: number, color: Rgb) {
    this.text(xRight - textWidth(value, font, size), y, value, font, size, color);
  }
  rect(x: number, y: number, w: number, h: number, color: Rgb) {
    this.ops.push(`${rgb(color)} rg ${n(x)} ${n(y)} ${n(w)} ${n(h)} re f`);
  }
  line(x1: number, y1: number, x2: number, y2: number, color: Rgb, width = 0.6) {
    this.ops.push(`${rgb(color)} RG ${n(width)} w ${n(x1)} ${n(y1)} m ${n(x2)} ${n(y2)} l S`);
  }
}

const formatPoints = (value: number) => value.toLocaleString("en-US");

export function createPointsClosurePdf(report: PointsReport, now: Date = new Date(report.generatedAt)): Uint8Array {
  const rows = buildClosureRows(report);
  const total = rows.reduce((sum, row) => sum + row.points, 0);
  const W = 612, H = 792, M = 54;
  const tableX = M, tableW = W - 2 * M, rowH = 25;
  const pointsRight = tableX + tableW - 14;
  const generated = new Intl.DateTimeFormat("es-DO", {
    timeZone: "America/Santo_Domingo", dateStyle: "short", timeStyle: "short",
  }).format(now);
  const store = report.storeName || "YacellTech";

  const pages: Page[] = [];
  let page = new Page();
  let y = 0;

  const startPage = (first: boolean) => {
    page = new Page();
    pages.push(page);
    y = H - M - 18;
    page.text(M, y, store, "F2", 18, BLUE);
    page.text(M + textWidth(store, "F2", 18), y, " · Cierre de mes de puntos", "F2", 18, BLACK);
    y -= 18;
    page.text(M, y, `Puntos por vendedor para pago · Período: ${formatClosurePeriod(report.startDate, report.endDate)}`, "F1", 9.5, BLACK);
    y -= 13;
    page.text(M, y, `Generado desde SalesBoard el ${generated}${first ? "" : " · continuación"}`, "F1", 8, GRAY);
    y -= 24;
    page.rect(tableX, y - rowH, tableW, rowH, BLUE);
    page.text(tableX + 10, y - 16, "Vendedor", "F2", 9.5, WHITE);
    page.textRight(pointsRight, y - 16, "Puntos del mes", "F2", 9.5, WHITE);
    y -= rowH;
  };

  startPage(true);
  const bottomLimit = M + 40;
  rows.forEach((row, index) => {
    if (y - rowH < bottomLimit + (index === rows.length - 1 ? rowH : 0)) startPage(false);
    if (index % 2 === 1) page.rect(tableX, y - rowH, tableW, rowH, LIGHT);
    const label = fitText(row.name, "F1", 9.5, tableW * 0.6);
    page.text(tableX + 10, y - 16, label, "F1", 9.5, BLACK);
    if (row.note) page.text(tableX + 10 + textWidth(label, "F1", 9.5) + 5, y - 16, `(${row.note})`, "F1", 8, GRAY);
    page.textRight(pointsRight, y - 16, formatPoints(row.points), "F2", 10, BLACK);
    y -= rowH;
    page.line(tableX, y, tableX + tableW, y, LINE);
  });
  if (!rows.length) {
    page.text(tableX + 10, y - 16, "No hay puntos registrados en este período.", "F1", 9.5, GRAY);
    y -= rowH;
  }
  if (y - rowH < bottomLimit) startPage(false);
  page.line(tableX, y, tableX + tableW, y, BLACK, 1);
  page.text(tableX + 10, y - 16, "Total", "F2", 10, BLACK);
  page.textRight(pointsRight, y - 16, formatPoints(total), "F2", 10.5, BLACK);
  y -= rowH;
  page.line(tableX, y, tableX + tableW, y, LINE);

  pages.forEach((p, i) => {
    p.text(M, M - 20, `${store} SalesBoard · Cierre de mes · ${rows.length} vendedor${rows.length === 1 ? "" : "es"}`, "F1", 7, GRAY);
    if (pages.length > 1) p.textRight(W - M, M - 20, `Página ${i + 1} de ${pages.length}`, "F1", 7, GRAY);
  });

  // --- Ensamblar el archivo -------------------------------------------------
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const catalogId = add("");
  const pagesId = add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const pageIds: number[] = [];
  for (const p of pages) {
    const stream = p.ops.join("\n");
    const contentId = add(`<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`);
    pageIds.push(add(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${contentId} 0 R >>`));
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${pageIds.length} >>`;
  const infoId = add(`<< /Title ${pdfString(`${store} · Cierre de mes de puntos`)} /Producer (YacellTech SalesBoard) >>`);

  // Todo el contenido es ASCII (los acentos van como escapes octales), así que caracteres = bytes.
  // Cabecera "%PDF-1.4" más una línea binaria para que se trate como archivo binario.
  const header = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]);
  let out = "";
  const offsets: number[] = [];
  let length = header.length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(length);
    const chunk = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    out += chunk;
    length += chunk.length;
  }
  const xrefStart = length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) out += `${offset.toString().padStart(10, "0")} 00000 n \n`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R /Info ${infoId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;

  const body = new Uint8Array(out.length);
  for (let i = 0; i < out.length; i++) body[i] = out.charCodeAt(i) & 0x7f;
  const result = new Uint8Array(header.length + body.length);
  result.set(header, 0);
  result.set(body, header.length);
  return result;
}
