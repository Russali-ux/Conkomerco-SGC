/**
 * FT-01 Lista Maestra de Documentos → API JSON para el SGC de Conkomerco
 * ---------------------------------------------------------------------------
 * Pegar este archivo en Apps Script (desde la hoja FT-01 o en script.google.com).
 * Implementar como "Aplicación web":
 *   - Ejecutar como: Yo (russbelt.aliaga@conkomerco.com)
 *   - Quién tiene acceso: Cualquier usuario (o "Cualquier usuario con cuenta de Google")
 * La URL que termina en /exec se pega en index.html (constante SHEET_API).
 *
 * La hoja sigue siendo privada: la web solo recibe el JSON que este script
 * genera (código, nombre, área, versión, estado, fechas y enlaces).
 *
 * Diagnóstico: abrir  <URL>/exec?debug=1  para ver qué pestañas y columnas
 * detectó el script.
 */

var CACHE_SECONDS = 60;          // cada cuánto se vuelve a leer la hoja como máximo
var TZ = 'America/Lima';
var SHEET_ID = '1d8iDhSvxPDL_BVr5wq_9oJXdJ-ULNWlWYgziZMZv1NQ'; // FT-01 Lista Maestra

// Categorías del SGC (mismas claves que usa index.html)
var CATS = {
  'P':    'Planes',
  'M':    'Manuales',
  'PR-E': 'Procedimientos Estratégicos',
  'PR-O': 'Procedimientos Operativos',
  'PR-S': 'Procedimientos de Soporte',
  'INS':  'Instructivos',
  'FT':   'Formatos',
  'DI':   'Documentos Internos',
  'DE':   'Documentos Externos'
};

// Sinónimos de encabezados (se comparan sin tildes, en minúsculas)
var HEADERS = {
  codigo:           ['codigo', 'cod.', 'cod'],
  nombre:           ['nombre', 'titulo', 'documento', 'descripcion'],
  departamento:     ['departamento', 'area', 'proceso', 'responsable'],
  version:          ['version', 'ver.', 'ver', 'rev'],
  estado:           ['estado', 'situacion', 'status'],
  fecha_aprobacion: ['aprobacion', 'aprobado', 'fecha de emision', 'emision', 'vigente desde'],
  fecha_expiracion: ['expiracion', 'vencimiento', 'caducidad', 'revision', 'vigencia', 'vence'],
  ruta:             ['ruta', 'enlace', 'link', 'ubicacion', 'url', 'acceso'],
  vivo:             ['vivo', 'registro', 'carpeta']
};

function doGet(e) {
  var debug = e && e.parameter && e.parameter.debug;
  if (!debug) {
    var cached = CacheService.getScriptCache().get('ft01');
    if (cached) return json_(cached);
  }
  var result = build_(!!debug);
  var out = JSON.stringify(result);
  if (!debug && out.length < 95000) {
    CacheService.getScriptCache().put('ft01', out, CACHE_SECONDS);
  }
  return json_(out);
}

function json_(s) {
  return ContentService.createTextOutput(s).setMimeType(ContentService.MimeType.JSON);
}

function norm_(s) {
  return String(s == null ? '' : s)
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

function catFromCode_(code, sheetName) {
  var c = String(code || '').toUpperCase().replace(/\s+/g, '');
  var m = c.match(/^(PR-[EOS]|INS|FT|DI|DE|P|M)-?\d/);
  if (m) return m[1];
  var s = String(sheetName || '').toUpperCase().trim();
  return CATS[s] ? s : null;
}

function fmtDate_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, TZ, 'dd/MM/yyyy');
  return String(v == null ? '' : v).trim();
}

function fmtVersion_(v) {
  if (typeof v === 'number') return v % 1 === 0 ? v.toFixed(1) : String(v);
  return String(v == null ? '' : v).trim();
}

function findHeader_(values) {
  var limit = Math.min(values.length, 20);
  for (var r = 0; r < limit; r++) {
    var row = values[r].map(norm_);
    var hasCode = row.some(function (c) { return HEADERS.codigo.indexOf(c) !== -1 || c.indexOf('codigo') === 0; });
    var hasName = row.some(function (c) { return HEADERS.nombre.some(function (h) { return c.indexOf(h) !== -1; }); });
    if (hasCode && hasName) return r;
  }
  return -1;
}

function mapColumns_(headerRow) {
  var cols = {};
  var row = headerRow.map(norm_);
  Object.keys(HEADERS).forEach(function (field) {
    for (var i = 0; i < row.length; i++) {
      if (!row[i]) continue;
      var taken = Object.keys(cols).some(function (k) { return cols[k] === i; });
      if (taken) continue;
      var hit = HEADERS[field].some(function (h) {
        return field === 'codigo' ? (row[i] === h || row[i].indexOf('codigo') === 0)
                                  : row[i].indexOf(h) !== -1;
      });
      if (hit) { cols[field] = i; break; }
    }
  });
  return cols;
}

function linkOf_(rich, formula, value) {
  if (rich) {
    var url = rich.getLinkUrl();
    if (url) return url;
    var runs = rich.getRuns ? rich.getRuns() : [];
    for (var i = 0; i < runs.length; i++) {
      if (runs[i].getLinkUrl()) return runs[i].getLinkUrl();
    }
  }
  if (formula) {
    var m = String(formula).match(/HYPERLINK\(\s*"([^"]+)"/i);
    if (m) return m[1];
  }
  var v = String(value == null ? '' : value).trim();
  return v;
}

function build_(debug) {
  var ss = SpreadsheetApp.openById(SHEET_ID);
  var docs = [];
  var seen = {};
  var report = [];

  ss.getSheets().forEach(function (sh) {
    if (sh.isSheetHidden()) { report.push({ hoja: sh.getName(), omitida: 'oculta' }); return; }
    var range = sh.getDataRange();
    var values = range.getValues();
    var h = findHeader_(values);
    if (h === -1) { report.push({ hoja: sh.getName(), omitida: 'sin encabezado Código/Nombre' }); return; }

    var cols = mapColumns_(values[h]);
    var rich = range.getRichTextValues();
    var formulas = range.getFormulas();
    var count = 0;

    for (var r = h + 1; r < values.length; r++) {
      var row = values[r];
      var code = String(row[cols.codigo] || '').trim();
      if (!code) continue;
      var cat = catFromCode_(code, sh.getName());
      if (!cat) continue;

      var get = function (f) { return cols[f] == null ? '' : row[cols[f]]; };
      var ruta = cols.ruta != null ? linkOf_(rich[r][cols.ruta], formulas[r][cols.ruta], row[cols.ruta]) : '';
      if (!/^https?:/i.test(ruta)) {
        // enlace puesto sobre el nombre o el código
        var alt = linkOf_(rich[r][cols.nombre], formulas[r][cols.nombre], '') ||
                  linkOf_(rich[r][cols.codigo], formulas[r][cols.codigo], '');
        if (/^https?:/i.test(alt)) ruta = alt;
      }

      var d = {
        tipo: CATS[cat],
        sheet: cat,
        codigo: code,
        departamento: String(get('departamento')).trim(),
        nombre: String(get('nombre')).trim(),
        version: fmtVersion_(get('version')),
        estado: String(get('estado')).trim(),
        fecha_aprobacion: fmtDate_(get('fecha_aprobacion')),
        fecha_expiracion: fmtDate_(get('fecha_expiracion')),
        ruta: ruta
      };
      if (cols.vivo != null) {
        var vivo = linkOf_(rich[r][cols.vivo], formulas[r][cols.vivo], row[cols.vivo]);
        if (/^https?:/i.test(vivo)) d.vivo = vivo;
      }
      if (seen[code]) continue;      // evita duplicados entre pestañas
      seen[code] = true;
      docs.push(d);
      count++;
    }
    report.push({ hoja: sh.getName(), filaEncabezado: h + 1, columnas: cols, documentos: count });
  });

  var out = {
    ok: true,
    fuente: 'FT-01 Lista Maestra de Documentos',
    actualizado: Utilities.formatDate(new Date(), TZ, "yyyy-MM-dd'T'HH:mm:ssXXX"),
    total: docs.length,
    docs: docs
  };
  if (debug) out.diagnostico = report;
  return out;
}
