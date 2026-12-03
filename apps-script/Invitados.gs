/**
 * SGC Conkomerco — invitados: Cloudflare Access + correo de bienvenida
 * ---------------------------------------------------------------------------
 * Cuando un administrador pulsa «Invitar» en la web (Administración → Invitados):
 *   1. Este script agrega el correo a la regla de Cloudflare Access "SGC - Conkomerco e invitados"
 *      (así Cloudflare le enviará el código de acceso).
 *   2. Le envía un correo de bienvenida con el enlace y los pasos para ingresar.
 * Si el invitado se desactiva o vence, se retira de la regla automáticamente.
 * Las cuentas @conkomerco.com siempre se mantienen en la regla.
 *
 * Configuración (una vez):
 *   Propiedades del script → CF_TOKEN = token de API de Cloudflare con permiso
 *   «Access: Apps and Policies — Edit» (ver LEEME.md, sección 1-ter).
 * Se ejecuta solo, cada minuto, desde cadaMinuto().
 */

var CF_ACCOUNT = '556d82da093a149320b82eb5f1217899';
var CF_POLITICA = 'SGC - Conkomerco e invitados';
var CF_DOMINIO = 'conkomerco.com';

/** Llamado desde cadaMinuto() con el resultado de sgc_tareas. */
function procesarInvitados_(t) {
  var cfOk = sincronizarCloudflare_(t.invitados || []);
  if (cfOk === false) return; // si Cloudflare falló, no se envía bienvenida: el código aún no funcionaría
  (t.bienvenida || []).forEach(function (i) {
    try {
      enviarBienvenida_(i);
      rpc_('sgc_marcar', { p_id: 0, p_accion: 'bienvenida', p_detalle: i.email });
    } catch (e) { console.warn('Bienvenida ' + i.email + ': ' + e); }
  });
}

/* ============================ Cloudflare ================================= */

function cf_(metodo, ruta, cuerpo) {
  var token = String(PropertiesService.getScriptProperties().getProperty('CF_TOKEN') || '')
    .replace(/^\s*(Bearer\s+)?["']?|["']?\s*$/g, '');  // quita espacios, comillas o "Bearer" pegados por error
  var opt = { method: metodo, muteHttpExceptions: true, contentType: 'application/json',
              headers: { Authorization: 'Bearer ' + token } };
  if (cuerpo) opt.payload = JSON.stringify(cuerpo);
  var res = UrlFetchApp.fetch('https://api.cloudflare.com/client/v4/accounts/' + CF_ACCOUNT + ruta, opt);
  var r = JSON.parse(res.getContentText() || '{}');
  if (!r.success) throw new Error('Cloudflare ' + metodo + ' ' + ruta + ': ' + JSON.stringify(r.errors || res.getResponseCode()));
  return r.result;
}

/**
 * Deja la regla con: @conkomerco.com + los correos de los invitados vigentes.
 * Devuelve true (aplicado o sin cambios), false (error) o null (CF_TOKEN no configurado).
 */
function sincronizarCloudflare_(invitados) {
  var props = PropertiesService.getScriptProperties();
  if (!props.getProperty('CF_TOKEN')) return null;
  var deseados = invitados.map(function (e) { return String(e).toLowerCase().trim(); })
    .filter(function (e) { return e && e.slice(-CF_DOMINIO.length - 1) !== '@' + CF_DOMINIO; })
    .sort();
  var huella = deseados.join(',');
  if (props.getProperty('CF_HUELLA') === huella) return true;
  try {
    var pol = (cf_('get', '/access/policies?per_page=100') || []).filter(function (p) { return p.name === CF_POLITICA; })[0];
    if (!pol) throw new Error('No existe la regla "' + CF_POLITICA + '" en Cloudflare Access');
    // Se conservan las reglas que no son correos sueltos (dominio, grupos…) y se rehacen los correos.
    var include = (pol.include || []).filter(function (r) { return !r.email; });
    var tieneDominio = include.some(function (r) { return r.email_domain && r.email_domain.domain === CF_DOMINIO; });
    if (!tieneDominio) include.unshift({ email_domain: { domain: CF_DOMINIO } });
    deseados.forEach(function (e) { include.push({ email: { email: e } }); });
    var cuerpo = { name: pol.name, decision: pol.decision, include: include,
                   exclude: pol.exclude || [], require: pol.require || [] };
    if (pol.session_duration) cuerpo.session_duration = pol.session_duration;
    cf_('put', '/access/policies/' + pol.id, cuerpo);
    props.setProperty('CF_HUELLA', huella);
    console.log('Cloudflare Access actualizado: ' + deseados.length + ' invitado(s).');
    return true;
  } catch (e) {
    console.warn(String(e));
    return false;
  }
}

/** Ejecutar a mano para probar el token y ver la regla actual. */
function diagnosticoCloudflare() {
  var t = String(PropertiesService.getScriptProperties().getProperty('CF_TOKEN') || '').trim();
  Logger.log('CF_TOKEN: ' + (t ? t.length + ' caracteres' : 'NO CONFIGURADO'));
  var v = UrlFetchApp.fetch('https://api.cloudflare.com/client/v4/user/tokens/verify',
    { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + t.replace(/^Bearer\s+/, '') } });
  Logger.log('Verificación del token: ' + v.getContentText());
  var pol = (cf_('get', '/access/policies?per_page=100') || []).filter(function (p) { return p.name === CF_POLITICA; })[0];
  Logger.log(pol ? JSON.stringify(pol.include) : 'No se encontró la regla "' + CF_POLITICA + '"');
  PropertiesService.getScriptProperties().deleteProperty('CF_HUELLA'); // fuerza revisión en el próximo minuto
}

/* ============================ Bienvenida ================================= */

function enviarBienvenida_(i) {
  var hola = i.nombre ? 'Estimado(a) ' + i.nombre : 'Estimado(a)';
  var vence = i.vence ? Utilities.formatDate(new Date(i.vence + 'T12:00:00'), TZ, 'dd/MM/yyyy') : null;
  MailApp.sendEmail({
    to: i.email,
    name: 'Conkomerco — Sistema de Gestión de Calidad',
    subject: 'Invitación al Sistema de Gestión de Calidad de Conkomerco',
    htmlBody:
      '<p>' + hola + ':</p>' +
      '<p>Conkomerco S.A.C. le ha dado acceso como <b>invitado</b> a su Sistema de Gestión de Calidad' +
      (i.empresa ? ' (' + i.empresa + ')' : '') + (vence ? ', vigente hasta el <b>' + vence + '</b>' : '') + '.</p>' +
      '<p><a href="' + SGC_URL + '" style="background:#0b5cad;color:#fff;padding:9px 16px;border-radius:6px;text-decoration:none">Ingresar al SGC</a></p>' +
      '<p><b>Cómo ingresar</b></p><ol>' +
      '<li>Abra <a href="' + SGC_URL + '">' + SGC_URL + '</a> y escriba este correo: <b>' + i.email + '</b>.</li>' +
      '<li>Recibirá un <b>código de 6 dígitos</b> (remitente Cloudflare). Escríbalo en la página.</li>' +
      '<li>Inicie sesión en el SGC con <b>Google</b> o con <b>enlace por correo</b>, usando el mismo correo.</li></ol>' +
      '<p><b>Documentos:</b> puede consultar la lista maestra completa. Para obtener un documento, pulse ' +
      '«🔒 Solicitar copia»; al ser aprobada, podrá descargar una <b>copia controlada</b> en PDF, numerada y con vigencia limitada.</p>' +
      '<p>Este acceso es personal e intransferible. Si no esperaba esta invitación, puede ignorar este correo.</p>' +
      '<p>Conkomerco S.A.C. — Sistema de Gestión de Calidad</p>'
  });
}
