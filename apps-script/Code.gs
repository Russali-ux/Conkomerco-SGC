/**
 * SGC Conkomerco — motor de sincronización y permisos (Google Apps Script)
 * ---------------------------------------------------------------------------
 * La web ya no se sirve desde aquí. Este script:
 *   1. Lee la hoja FT-01 y la publica en Supabase (Conkosafe Lab) con sgc_sync.
 *   2. Avisa por correo a los administradores cuando un invitado pide un documento.
 *   2-bis. Invitados (Invitados.gs): los agrega a Cloudflare Access y les envía el correo de bienvenida.
 *   3. Al aprobar una solicitud, genera una COPIA CONTROLADA: convierte el documento a PDF y la
 *      Edge Function sgc-copias lo sella (N.º, receptor, vigencia) y lo guarda en un bucket privado.
 *      El invitado nunca recibe el archivo original de Drive.
 *
 * Configuración (una vez) — ver apps-script/LEEME.md:
 *   Propiedades del script → SGC_TOKEN = valor del secreto "sgc_sync_token" de Supabase Vault.
 *   Servicios → + → Drive API (para convertir Word/Excel/PowerPoint a PDF).
 *   Ejecutar  instalar  y autorizar.
 */

var TZ = 'America/Lima';
var SHEET_ID = '1d8iDhSvxPDL_BVr5wq_9oJXdJ-ULNWlWYgziZMZv1NQ'; // FT-01 Lista Maestra
var SUPABASE_URL = 'https://ngfooohbehmgtzlkbkoa.supabase.co';
var SUPABASE_KEY = 'sb_publishable_flFcuGOw6z-xBYCA6IJV6g_94k4fbH_'; // clave pública
var SGC_URL = 'https://sgc-conkomerco.pages.dev';  // dirección de Cloudflare Pages (cambiar si usas un dominio propio)

/* ============================ Instalación ================================ */

/** Ejecutar una vez: borra lo antiguo (GitHub) y crea los activadores nuevos. */
function instalar() {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SGC_TOKEN')) throw new Error('Falta la propiedad SGC_TOKEN (ver LEEME.md).');
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  props.deleteProperty('GITHUB_TOKEN');
  props.deleteProperty('FT01_HUELLA');
  ScriptApp.newTrigger('marcarCambio').forSpreadsheet(SHEET_ID).onEdit().create();
  ScriptApp.newTrigger('marcarCambio').forSpreadsheet(SHEET_ID).onChange().create();
  ScriptApp.newTrigger('cadaMinuto').timeBased().everyMinutes(1).create();
  ScriptApp.newTrigger('sincronizarForzado').timeBased().everyHours(1).create();
  sincronizarForzado();
  procesarTareas();
  Logger.log('Listo: activadores instalados, token de GitHub eliminado y primera sincronización hecha.');
}

/* ============================ Activadores ================================ */

function marcarCambio() {
  PropertiesService.getScriptProperties().setProperty('FT01_PENDIENTE', String(Date.now()));
}

function cadaMinuto() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('FT01_PENDIENTE')) {
    props.deleteProperty('FT01_PENDIENTE');
    sincronizar_(false);
  }
  procesarTareas();
  try { registrarDescargasFT02(); } catch (e) { console.warn('FT-02: ' + e); }
}

function sincronizarForzado() {
  sincronizar_(true);
  PropertiesService.getScriptProperties().deleteProperty('CF_HUELLA'); // revisa la regla de Cloudflare cada hora
}

/* ============================ Supabase =================================== */

function rpc_(fn, args) {
  var token = PropertiesService.getScriptProperties().getProperty('SGC_TOKEN');
  if (!token) throw new Error('Falta la propiedad SGC_TOKEN.');
  args.p_token = token;
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY },
    payload: JSON.stringify(args)
  });
  var code = res.getResponseCode(), body = res.getContentText();
  if (code >= 300) throw new Error('Supabase ' + fn + ' respondió ' + code + ': ' + body.slice(0, 300));
  return body ? JSON.parse(body) : null;
}

function sincronizar_(forzar) {
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(20000)) return;
  try {
    var data = build_(false);
    if (!data.docs.length) throw new Error('No se detectaron documentos en FT-01; no se sincroniza.');
    var props = PropertiesService.getScriptProperties();
    var huella = Utilities.base64Encode(Utilities.computeDigest(
      Utilities.DigestAlgorithm.SHA_256, JSON.stringify(data.docs), Utilities.Charset.UTF_8));
    if (!forzar && huella === props.getProperty('FT01_HUELLA_SB')) return;
    var r = rpc_('sgc_sync', { p_docs: data.docs, p_actualizado: data.actualizado });
    props.setProperty('FT01_HUELLA_SB', huella);
    Logger.log('Sincronizado con Supabase: ' + r.total + ' documentos.');
  } finally {
    lock.releaseLock();
  }
}

/* ===================== Solicitudes de invitados ========================= */

function driveId_(url) {
  var m = String(url || '').match(/\/(?:d|folders)\/([A-Za-z0-9_-]{20,})/) || String(url || '').match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  return m ? m[1] : null;
}

/** Devuelve el documento como PDF (PDF original, Google Docs/Sheets/Slides u Office convertido). */
function pdfDe_(id) {
  var f = DriveApp.getFileById(id);
  var mt = f.getMimeType();
  if (mt === MimeType.PDF) return f.getBlob();
  if (mt.indexOf('application/vnd.google-apps.') === 0) return f.getAs(MimeType.PDF);
  var destino = /word|msword|opendocument\.text|rtf/.test(mt) ? 'application/vnd.google-apps.document'
    : /sheet|excel|opendocument\.spreadsheet|csv/.test(mt) ? 'application/vnd.google-apps.spreadsheet'
    : /presentation|powerpoint|opendocument\.presentation/.test(mt) ? 'application/vnd.google-apps.presentation' : null;
  if (!destino) throw new Error('Formato no convertible a PDF: ' + mt);
  // Requiere el servicio avanzado "Drive API" (Servicios → + → Drive API).
  var tmp = Drive.Files.copy({ name: 'tmp-sgc-' + id, mimeType: destino }, id);
  try { return DriveApp.getFileById(tmp.id).getAs(MimeType.PDF); }
  finally { DriveApp.getFileById(tmp.id).setTrashed(true); }
}

function emitirCopia_(s) {
  var id = driveId_(s.ruta);
  if (!id || /\/folders\//.test(s.ruta)) throw new Error('El enlace del documento no es un archivo de Drive');
  var pdf = pdfDe_(id);
  var res = UrlFetchApp.fetch(SUPABASE_URL + '/functions/v1/sgc-copias', {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY,
               'x-sgc-token': PropertiesService.getScriptProperties().getProperty('SGC_TOKEN') },
    payload: JSON.stringify({ accion: 'emitir', solicitud_id: s.id, pdf_base64: Utilities.base64Encode(pdf.getBytes()) })
  });
  var r = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() >= 300) throw new Error(r.error || ('HTTP ' + res.getResponseCode()));
  return r;
}

function procesarTareas() {
  var t = rpc_('sgc_tareas', {});
  var admins = (t.admins || []).join(',');
  try { procesarInvitados_(t); } catch (e) { console.warn('Invitados: ' + e); } // Invitados.gs

  (t.avisar || []).forEach(function (s) {
    try {
      MailApp.sendEmail({
        to: admins,
        subject: 'SGC: ' + s.email + ' solicita ' + s.codigo,
        htmlBody: '<p><b>' + s.email + '</b>' + (s.invitado ? ' (' + s.invitado + (s.empresa ? ', ' + s.empresa : '') + ')' : '') +
          ' solicita una copia controlada de <b>' + s.codigo + ' — ' + s.nombre + '</b>.</p><p>Motivo: ' + (s.motivo || '—') + '</p>' +
          '<p><a href="' + SGC_URL + '/#admin">Aprobar o rechazar en el SGC</a></p>'
      });
      rpc_('sgc_marcar', { p_id: s.id, p_accion: 'notificado' });
    } catch (e) { console.warn('Aviso ' + s.id + ': ' + e); }
  });

  (t.emitir || []).forEach(function (s) {
    try {
      var r = emitirCopia_(s);
      MailApp.sendEmail({
        to: s.email,
        subject: 'Copia controlada ' + r.numero + ': ' + s.codigo + ' — ' + s.nombre,
        htmlBody: '<p>Tu solicitud fue aprobada. La copia controlada <b>' + r.numero + '</b> de <b>' + s.codigo + ' — ' + s.nombre +
          '</b> está disponible en el SGC con el botón «Descargar copia controlada».</p>' +
          '<p>Válida hasta: ' + r.vence + ' · Descargas permitidas: ' + r.max_descargas + '.</p>' +
          '<p><a href="' + SGC_URL + '">Ingresar al SGC</a></p><p>Conkomerco S.A.C. — Sistema de Gestión de Calidad</p>'
      });
    } catch (e) {
      rpc_('sgc_marcar', { p_id: s.id, p_accion: 'error', p_detalle: String(e.message || e) });
    }
  });
}

/** Diagnóstico: muestra qué pestañas y columnas detecta en FT-01. */
function diagnostico() {
  Logger.log(JSON.stringify(build_(true).diagnostico, null, 1));
}

/* ===================== Lectura de FT-01 (sin cambios) ==================== */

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


