// Sello de copia controlada. Mismo código en Deno (Edge Function) y Node (prueba local).
import { PDFDocument, StandardFonts, rgb, degrees } from "pdf-lib";

const limpiar = (s) =>
  String(s ?? "").normalize("NFC").replace(/[^\x20-\x7E\xA0-\xFF–—]/g, "?");

const fechaPE = (d) => {
  const x = new Date(d);
  if (isNaN(x)) return String(d ?? "");
  return x.toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
};
const diaPE = (d) => {
  const [y, m, dd] = String(d).slice(0, 10).split("-");
  return dd && m && y ? `${dd}/${m}/${y}` : String(d ?? "");
};

const MORADO = rgb(0.4, 0, 0.4);
const GRIS = rgb(0.25, 0.25, 0.3);

export async function sellar(bytes, c) {
  const pdf = await PDFDocument.load(bytes, { ignoreEncryption: true });
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const receptor = limpiar(c.email + (c.invitado ? ` (${c.invitado}${c.empresa ? ", " + c.empresa : ""})` : ""));
  const linea1 = limpiar(`COPIA CONTROLADA N.º ${c.numero}  ·  ${c.codigo} v${c.version || "-"}  ·  Entregada a: `) + receptor;
  const linea2 = limpiar(`Emitida: ${fechaPE(c.emitida_en)}  ·  Válida hasta: ${diaPE(c.vence)}  ·  Prohibida su reproducción o distribución. Verifique la versión vigente en el SGC de Conkomerco S.A.C.`);
  const paginas = pdf.getPages();
  const total = paginas.length;

  paginas.forEach((page, i) => {
    const { width, height } = page.getSize();
    // Marca de agua diagonal
    const marca = "COPIA CONTROLADA";
    const tam = Math.min(width, height) / 9;
    const ancho = bold.widthOfTextAtSize(marca, tam);
    const ang = Math.atan2(height, width);
    page.drawText(marca, {
      x: width / 2 - (ancho / 2) * Math.cos(ang) + (tam / 3) * Math.sin(ang),
      y: height / 2 - (ancho / 2) * Math.sin(ang) - (tam / 3) * Math.cos(ang),
      size: tam, font: bold, color: MORADO, opacity: 0.1, rotate: degrees((ang * 180) / Math.PI)
    });
    // Etiqueta superior
    const tag = limpiar(`${c.numero}  ·  pág. ${i + 1}/${total}`);
    const tw = bold.widthOfTextAtSize(tag, 7);
    page.drawRectangle({ x: width - tw - 22, y: height - 20, width: tw + 14, height: 13, color: rgb(1, 1, 1), opacity: 0.85, borderColor: MORADO, borderWidth: 0.6 });
    page.drawText(tag, { x: width - tw - 15, y: height - 16, size: 7, font: bold, color: MORADO });
    // Banda inferior
    let s1 = 6.5;
    while (font.widthOfTextAtSize(linea1, s1) > width - 24 && s1 > 4) s1 -= 0.25;
    let s2 = 5.8;
    while (font.widthOfTextAtSize(linea2, s2) > width - 24 && s2 > 4) s2 -= 0.25;
    page.drawRectangle({ x: 0, y: 0, width, height: 24, color: rgb(1, 1, 1), opacity: 0.92 });
    page.drawLine({ start: { x: 12, y: 24 }, end: { x: width - 12, y: 24 }, thickness: 0.6, color: MORADO });
    page.drawText(linea1, { x: 12, y: 14, size: s1, font: bold, color: MORADO });
    page.drawText(linea2, { x: 12, y: 6, size: s2, font, color: GRIS });
  });

  // Hoja final: registro de entrega
  const [w0, h0] = total ? [paginas[0].getWidth(), paginas[0].getHeight()] : [595, 842];
  const reg = pdf.addPage([Math.min(w0, h0), Math.max(w0, h0)]);
  const { width, height } = reg.getSize();
  let y = height - 72;
  reg.drawText("Registro de entrega de copia controlada", { x: 56, y, size: 15, font: bold, color: MORADO });
  y -= 18;
  reg.drawText(limpiar("Conkomerco S.A.C. · Sistema de Gestión de Calidad"), { x: 56, y, size: 9, font, color: GRIS });
  y -= 30;
  const filas = [
    ["N.º de copia", c.numero],
    ["Documento", `${c.codigo} — ${c.nombre || ""}`],
    ["Versión", c.version || "-"],
    ["Entregada a", receptor],
    ["Motivo de la solicitud", c.motivo || "-"],
    ["Aprobada por", `${c.aprobado_por || "-"}${c.aprobado_en ? " · " + fechaPE(c.aprobado_en) : ""}`],
    ["Fecha de emisión", fechaPE(c.emitida_en)],
    ["Válida hasta", diaPE(c.vence)],
    ["Descargas permitidas", String(c.max_descargas ?? "-")],
    ["Páginas del documento", String(total)]
  ];
  const envolver = (txt, f, size, maxw) => {
    const palabras = limpiar(txt).split(" "); const out = []; let cur = "";
    for (const p of palabras) { const t = cur ? cur + " " + p : p; if (f.widthOfTextAtSize(t, size) > maxw && cur) { out.push(cur); cur = p; } else cur = t; }
    if (cur) out.push(cur); return out;
  };
  for (const [k, v] of filas) {
    const lineas = envolver(v, font, 10, width - 56 - 200);
    reg.drawText(limpiar(k), { x: 56, y, size: 10, font: bold, color: GRIS });
    lineas.forEach((l, j) => reg.drawText(l, { x: 200, y: y - j * 13, size: 10, font, color: rgb(0.1, 0.1, 0.12) }));
    y -= 13 * lineas.length + 9;
    reg.drawLine({ start: { x: 56, y: y + 11 }, end: { x: width - 56, y: y + 11 }, thickness: 0.4, color: rgb(0.85, 0.85, 0.9) });
  }
  y -= 18;
  const aviso = "Esta copia controlada se entrega para el uso indicado en el motivo de la solicitud. Su reproducción, modificación o distribución a terceros está prohibida sin autorización escrita de Conkomerco S.A.C. Al vencer la fecha de validez, la copia deja de ser un documento controlado: verifique la versión vigente en el Sistema de Gestión de Calidad antes de usarla.";
  envolver(aviso, font, 9, width - 112).forEach((l) => { reg.drawText(l, { x: 56, y, size: 9, font, color: GRIS }); y -= 12; });

  pdf.setTitle(limpiar(`${c.codigo} ${c.nombre || ""} - Copia controlada ${c.numero}`));
  pdf.setSubject(limpiar(`Copia controlada entregada a ${c.email}`));
  pdf.setKeywords(["copia controlada", c.numero, c.codigo, c.email].map(limpiar));
  pdf.setProducer("SGC Conkomerco");
  pdf.setCreator("SGC Conkomerco");
  pdf.setModificationDate(new Date());
  return await pdf.save();
}
