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
 * Las columnas se reconocen por su encabezado (sin tildes ni mayúsculas). Ejecutar
 * diagnosticoFT02  para ver qué columna se llenará con qué dato.
 */

var FT02_XLSX_ID = '1em0KlBpNwkcEgHT8XK3UfyNAOhWYXxG7';

// campo → sinónimos del encabezado. El orden importa: se asigna la primera columna libre que coincida.
var FT02_CAMPOS = [
  ['copia',        ['n de copia', 'no de copia', 'numero de copia', 'nro de copia', 'copia n', 'cod. copia', 'codigo de copia']],
  ['tipo_copia',   ['tipo de copia', 'tipo copia', 'controlada', 'clase de copia']],
  ['item',         ['n', 'no', 'nro', 'n.', 'item', '#', 'correlativo']],
  ['fecha',        ['fecha de entrega', 'fecha de distribucion', 'fecha de recepcion', 'fecha']],
  ['codigo',       ['codigo del documento', 'codigo']],
  ['documento',    ['nombre del documento', 'titulo', 'documento', 'nombre']],
  ['version',      ['version', 'rev']],
  ['destinatario', ['destinatario', 'entregado a', 'receptor', 'recibido por', 'usuario', 'responsable de recepcion', 'distribuido a']],
  ['empresa',      ['empresa', 'entidad', 'institucion', 'organizacion', 'area', 'cargo']],
  ['correo',       ['correo', 'e-mail', 'email']],
  ['motivo',       ['motivo', 'proposito', 'uso', 'finalidad']],
  ['autorizado',   ['autorizado por', 'aprobado por', 'entregado por', 'distribuido por', 'responsable']],
  ['medio',        ['medio', 'soporte', 'formato de entrega', 'modalidad']],
  ['vigencia',     ['vigencia', 'valida hasta', 'vence', 'fecha de vencimiento']],
  ['firma',        ['firma', 'conformidad', 'recepcion', 'v.b.']],
  ['observaciones',['observaciones', 'observacion', 'comentarios', 'notas']]
];

function valorFT02_(campo, d, item) {
  var fecha = function (iso) { return iso ? Utilities.formatDate(new Date(iso), TZ, 'dd/MM/yyyy') : ''; };
  var vence = d.vence ? String(d.vence).slice(8, 10) + '/' + String(d.vence).slice(5, 7) + '/' + String(d.vence).slice(0, 4) : '';
  switch (campo) {
    case 'item': return item;
    case 'fecha': return fecha(d.en);
    case 'codigo': return d.codigo;
    case 'documento': return d.nombre;
    case 'version': return d.version;
    case 'copia': return d.numero;
    case 'tipo_copia': return 'Copia controlada';
    case 'destinatario': return d.invitado ? d.invitado + ' (' + d.email + ')' : d.email;
    case 'empresa': return d.empresa || 'Externo';
    case 'correo': return d.email;
    case 'motivo': return d.motivo || '';
    case 'autorizado': return (d.aprobado_por || '') + (d.aprobado_en ? ' · ' + fecha(d.aprobado_en) : '');
    case 'medio': return 'Digital (PDF sellado, descarga desde el SGC)';
    case 'vigencia': return vence;
    case 'firma': return 'Recepción electrónica: sesión verificada ' + Utilities.formatDate(new Date(d.en), TZ, 'dd/MM/yyyy HH:mm');
    case 'observaciones': return 'Descarga ' + d.n_descarga + ' de ' + d.max_descargas + ' · emitida ' + fecha(d.emitida_en);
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
  var copia = Drive.Files.copy(meta, FT02_XLSX_ID);   // requiere el servicio avanzado Drive API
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
      var tieneCodigo = fila.some(function (c) { return c.indexOf('codigo') === 0; });
      var tieneDoc = fila.some(function (c) { return /documento|nombre|titulo/.test(c); });
      if (tieneCodigo && tieneDoc) return { sh: sh, filaEnc: r + 1, cols: columnasFT02_(values[r]) };
    }
  }
  throw new Error('No encontré en FT-02 una fila de encabezados con «Código» y «Documento».');
}

function columnasFT02_(encabezado) {
  var enc = encabezado.map(function (c) { return norm_(c).replace(/[°º]/g, '').replace(/\s+/g, ' ').trim(); });
  var cols = {}, usadas = {};
  FT02_CAMPOS.forEach(function (par) {
    var campo = par[0], sins = par[1];
    for (var i = 0; i < enc.length; i++) {
      if (usadas[i] || !enc[i]) continue;
      var h = enc[i];
      var hit = sins.some(function (s) {
        return (s.length <= 3) ? (h === s || h === s + '.') : (h === s || h.indexOf(s) === 0 || (s.length > 6 && h.indexOf(s) !== -1));
      });
      if (hit) { cols[campo] = i; usadas[i] = true; break; }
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
  var colRef = t.cols.codigo != null ? t.cols.codigo : (t.cols.copia != null ? t.cols.copia : 0);
  // última fila con datos en la columna de referencia
  var datos = sh.getRange(t.filaEnc + 1, colRef + 1, Math.max(sh.getMaxRows() - t.filaEnc, 1), 1).getValues();
  var ultima = t.filaEnc;
  for (var i = datos.length - 1; i >= 0; i--) { if (String(datos[i][0]).trim() !== '') { ultima = t.filaEnc + 1 + i; break; } }
  var item = ultima - t.filaEnc;

  pend.forEach(function (d) {
    try {
      var fila = ultima + 1;
      if (fila > sh.getMaxRows()) sh.insertRowsAfter(sh.getMaxRows(), 1);
      if (ultima > t.filaEnc) sh.getRange(ultima, 1, 1, ncol).copyTo(sh.getRange(fila, 1, 1, ncol), SpreadsheetApp.CopyPasteType.PASTE_FORMAT, false);
      item++;
      var valores = sh.getRange(fila, 1, 1, ncol).getValues()[0];
      Object.keys(t.cols).forEach(function (campo) { valores[t.cols[campo]] = valorFT02_(campo, d, item); });
      sh.getRange(fila, 1, 1, ncol).setValues([valores]);
      SpreadsheetApp.flush();
      rpc_('sgc_descarga_registrada', { p_id: d.id });
      ultima = fila;
    } catch (e) {
      rpc_('sgc_descarga_registrada', { p_id: d.id, p_error: String(e.message || e) });
    }
  });
}
