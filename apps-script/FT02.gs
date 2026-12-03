/**
 * FT-02 Lista de Distribución de Documentos — registro automático de copias controladas
 * ---------------------------------------------------------------------------
 * Cada vez que un invitado descarga una copia controlada, Supabase guarda la descarga
 * (tabla sgc_descargas). Cada minuto este script la escribe como una fila nueva en FT-02
 * y la marca como registrada. Si falla, lo reintenta en el siguiente minuto.
 *
 * FT-02 está hoy como archivo Excel (.xlsx) en Drive. Apps Script no puede escribir en un .xlsx:
 *   - Ejecutar  prepararFT02  una vez: crea la versión de Hojas de cálculo de Google en la misma
 *     carpeta y la deja configurada (propiedad FT02_ID). Desde entonces, esa es la FT-02 viva
 *     (actualizar su enlace «vivo» en FT-01).
 *   - O, si ya la convertiste a mano, guardar su ID en la propiedad FT02_ID.
 * Opcional: propiedad FT02_HOJA = nombre de la pestaña donde registrar.
 *
 * Las columnas se reconocen por su encabezado (FT-02 v02ES). Ejecutar  diagnosticoFT02  para ver
 * qué columna se llenará con qué dato. Cada descarga es una fila SALIDA · VIRTUAL; la primera descarga
 * lleva el N.º de copia y las siguientes «(descarga n/m)».
 */

var FT02_XLSX_ID = '1em0KlBpNwkcEgHT8XK3UfyNAOhWYXxG7';

// Columnas de FT-02 v02ES (fila de encabezados con «Receptor» y «Emisor»):
// ¿Entrada o Salida? · Fecha · Nombre del Documento (incluye código) · Receptor · Emisor ·
// ¿Físico o Virtual? · Fecha de Expiración · N° de Copia · ¿Ha sido devuelto?
var FT02_CAMPOS = [
  ['movimiento', function (h) { return h.indexOf('entrada') !== -1 && h.indexOf('salida') !== -1; }],
  ['vence',      function (h) { return h.indexOf('expiracion') !== -1 || h.indexOf('vencimiento') !== -1; }],
  ['fecha',      function (h) { return h === 'fecha' || h.indexOf('fecha de entrega') === 0; }],
  ['documento',  function (h) { return h.indexOf('nombre del doc') === 0 || h.indexOf('documento') !== -1; }],
  ['receptor',   function (h) { return h.indexOf('receptor') === 0; }],
  ['emisor',     function (h) { return h.indexOf('emisor') === 0; }],
  ['medio',      function (h) { return h.indexOf('fisico') !== -1 || h.indexOf('virtual') !== -1; }],
  ['copia',      function (h) { return h.indexOf('copia') !== -1; }],
  ['devuelto',   function (h) { return h.indexOf('devuelto') !== -1; }]
];

function valorFT02_(campo, d) {
  var f = function (iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd-MM-yyyy') : ''; };
  switch (campo) {
    case 'movimiento': return 'SALIDA';
    case 'fecha': return f(d.en);
    case 'documento': return d.codigo + ' ' + (d.nombre || '') + (d.version ? ' (v' + d.version + ')' : '');
    case 'receptor':
      return (d.empresa ? d.empresa + ' — ' : '') + (d.invitado ? d.invitado + ' ' : '') + '(' + d.email + ')';
    case 'emisor': return 'CONKOMERCO';
    case 'medio': return 'VIRTUAL';
    case 'vence': return d.vence ? String(d.vence).slice(8, 10) + '-' + String(d.vence).slice(5, 7) + '-' + String(d.vence).slice(0, 4) : '';
    case 'copia': return d.numero + (d.n_descarga > 1 ? ' (descarga ' + d.n_descarga + '/' + d.max_descargas + ')' : '');
    case 'devuelto': return 'NO';
  }
  return '';
}

/** Ejecutar una vez: crea la FT-02 en formato Hojas de cálculo de Google (el .xlsx queda como respaldo). */
function prepararFT02() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty('FT02_ID')) { Logger.log('Ya configurada: https://docs.google.com/spreadsheets/d/' + props.getProperty('FT02_ID')); return; }
  var xlsx = DriveApp.getFileById(FT02_XLSX_ID);
  var padre = xlsx.getParents().hasNext() ? xlsx.getParents().next().getId() : null;
  var meta = { name: xlsx.getName().replace(/\.xlsx?$/i, ''), mimeType: 'application/vnd.google-apps.spreadsheet' };
  if (padre) meta.parents = [padre];
  var copia = Drive.Files.copy(meta, FT02_XLSX_ID, { supportsAllDrives: true });   // requiere el servicio avanzado Drive API
  props.setProperty('FT02_ID', copia.id);
  Logger.log('FT-02 en Hojas de cálculo de Google: https://docs.google.com/spreadsheets/d/' + copia.id +
    '\nActualiza el enlace «vivo» de FT-02 en FT-01 y deja el .xlsx como respaldo.');
}

function hojaFT02_() {
  var props = PropertiesService.getScriptProperties();
  var id = props.getProperty('FT02_ID');
  if (!id) throw new Error('FT-02 no configurada: ejecuta prepararFT02 o guarda la propiedad FT02_ID.');
  var ss = SpreadsheetApp.openById(id);
  var nombre = props.getProperty('FT02_HOJA');
  var hojas = nombre ? [ss.getSheetByName(nombre)] : ss.getSheets();
  for (var i = 0; i < hojas.length; i++) {
    var sh = hojas[i];
    if (!sh) continue;
    var values = sh.getRange(1, 1, Math.min(sh.getMaxRows(), 30), sh.getLastColumn() || 1).getValues();
    for (var r = 0; r < values.length; r++) {
      var fila = values[r].map(norm_);
      var tieneRec = fila.some(function (c) { return c.indexOf('receptor') === 0; });
      var tieneEmi = fila.some(function (c) { return c.indexOf('emisor') === 0; });
      if (tieneRec && tieneEmi) return { sh: sh, filaEnc: r + 1, cols: columnasFT02_(values[r]) };
    }
  }
  throw new Error('No encontré en FT-02 la fila de encabezados con «Receptor» y «Emisor».');
}

function columnasFT02_(encabezado) {
  var enc = encabezado.map(function (c) { return norm_(c).replace(/[¿?°º]/g, '').replace(/\s+/g, ' ').trim(); });
  var cols = {}, usadas = {};
  FT02_CAMPOS.forEach(function (par) {
    for (var i = 0; i < enc.length; i++) {
      if (usadas[i] || !enc[i]) continue;
      if (par[1](enc[i])) { cols[par[0]] = i; usadas[i] = true; break; }
    }
  });
  return cols;
}

/** Diagnóstico: muestra la pestaña, la fila de encabezados y qué dato irá en cada columna. */
function diagnosticoFT02() {
  var t = hojaFT02_();
  var enc = t.sh.getRange(t.filaEnc, 1, 1, t.sh.getLastColumn()).getValues()[0];
  var lineas = ['Pestaña: ' + t.sh.getName() + ' · encabezados en la fila ' + t.filaEnc];
  enc.forEach(function (h, i) {
    var campo = Object.keys(t.cols).filter(function (k) { return t.cols[k] === i; })[0];
    lineas.push(String.fromCharCode(65 + (i % 26)) + ' «' + h + '» → ' + (campo || '(se deja en blanco)'));
  });
  Logger.log(lineas.join('\n'));
}

/** Escribe en FT-02 las descargas pendientes (lo llama cadaMinuto). */
function registrarDescargasFT02() {
  if (!PropertiesService.getScriptProperties().getProperty('FT02_ID')) return;
  var pend = rpc_('sgc_descargas_pendientes', {});
  if (!pend || !pend.length) return;
  var t = hojaFT02_();
  var sh = t.sh, ncol = sh.getLastColumn();
  var colRef = t.cols.documento != null ? t.cols.documento : (t.cols.receptor != null ? t.cols.receptor : 0);
  // última fila con datos en la columna de referencia
  var datos = sh.getRange(t.filaEnc + 1, colRef + 1, Math.max(sh.getMaxRows() - t.filaEnc, 1), 1).getValues();
  var ultima = t.filaEnc;
  for (var i = datos.length - 1; i >= 0; i--) { if (String(datos[i][0]).trim() !== '') { ultima = t.filaEnc + 1 + i; break; } }

  pend.forEach(function (d) {
    try {
      var fila = ultima + 1;
      if (fila > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 1);
      if (ultima > t.filaEnc) sh.getRange(ultima, 1, 1, ncol).copyTo(sh.getRange(fila, 1, 1, ncol), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      var valores = sh.getRange(fila, 1, 1, ncol).getValues()[0];
      Object.keys(t.cols).forEach(function (campo) { valores[t.cols[campo]] = valorFT02_(campo, d); });
      sh.getRange(fila, 1, 1, ncol).setValues([valores]);
      SpreadsheetApp.flush();
      rpc_('sgc_descarga_registrada', { p_id: d.id });
      ultima = fila;
    } catch (e) {
      rpc_('sgc_descarga_registrada', { p_id: d.id, p_error: String(e.message || e) });
    }
  });
}
