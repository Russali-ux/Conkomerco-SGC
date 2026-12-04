/*
 * SGC Conkomerco — sesión y datos desde Supabase (proyecto Conkosafe Lab).
 * La seguridad real está en las políticas RLS de las tablas sgc_*:
 *   - @conkomerco.com: ve todo, con enlaces.
 *   - Invitado activo (sgc_invitados): ve la lista, nunca el enlace de Drive. Con aprobación
 *     descarga una COPIA CONTROLADA sellada (Edge Function sgc-copias), con vigencia y descargas limitadas.
 *   - Cualquier otro correo: no recibe datos.
 * Esta página solo muestra lo que la base de datos le entrega.
 */
(function () {
  "use strict";

  var SUPABASE_URL = "https://ngfooohbehmgtzlkbkoa.supabase.co";
  var SUPABASE_KEY = "sb_publishable_flFcuGOw6z-xBYCA6IJV6g_94k4fbH_"; // clave pública (no secreta)
  var DOMINIO = "@conkomerco.com";
  var ADMIN_CONTACTO = "russbelt.aliaga@conkomerco.com";
  var REFRESCO_MS = 60 * 1000;   // relee la lista cada minuto

  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: "pkce" }
  });

  var yo = { email: "", interno: false, admin: false };
  var misSolicitudes = {};   // codigo -> estado más reciente
  var misCopias = {};        // codigo -> copia controlada más reciente
  var cargando = false, temporizador = null, registrado = false;

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;")
      .replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  };
  var fecha = function (iso) {
    if (!iso) return "—";
    var d = new Date(iso);
    return isNaN(d) ? esc(iso) : d.toLocaleString("es-PE", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
  };

  /* ─────────────── Ingreso ─────────────── */
  function mostrarLogin(msg, tipo) {
    document.body.classList.add("sgc-bloqueado");
    $("sgc-login").hidden = false;
    $("user-box").hidden = true;
    $("admin").hidden = true;
    loginMsg(msg || "", tipo);
  }
  function loginMsg(msg, tipo) {
    var m = $("login-msg");
    m.textContent = msg || "";
    m.className = "login-msg" + (tipo ? " " + tipo : "");
  }
  function ocultarLogin() {
    document.body.classList.remove("sgc-bloqueado");
    $("sgc-login").hidden = true;
  }
  var ADMIN_CONTACTO = "russbelt.aliaga@conkomerco.com";
  var destino = function () { return window.location.origin + window.location.pathname; };

  $("login-google").addEventListener("click", function () {
    sb.auth.signInWithOAuth({ provider: "google", options: { redirectTo: destino(), queryParams: { prompt: "select_account" } } })
      .then(function (r) { if (r.error) loginMsg("No se pudo iniciar con Google: " + r.error.message, "err"); });
  });
  $("login-mail").addEventListener("submit", function (e) {
    e.preventDefault();
    var email = $("login-email").value.trim().toLowerCase();
    if (!email) return;
    loginMsg("Verificando…");
    // Solo se envía el enlace a correos @conkomerco.com o invitados autorizados por el administrador.
    sb.rpc("sgc_puede_ingresar", { p_email: email }).then(function (v) {
      if (v.error) { loginMsg("No se pudo verificar el correo: " + v.error.message, "err"); return; }
      if (!v.data) {
        loginMsg("Este correo no está autorizado. Solicita el acceso al administrador del SGC: " + ADMIN_CONTACTO + ".", "err");
        return;
      }
      loginMsg("Enviando…");
      sb.auth.signInWithOtp({ email: email, options: { emailRedirectTo: destino() } }).then(function (r) {
        if (r.error) loginMsg("No se pudo enviar el enlace: " + r.error.message, "err");
        else loginMsg("Revisa tu correo y abre el enlace en este mismo navegador.", "ok");
      });
    });
  });
  $("user-out").addEventListener("click", function () {
    registrar("salida", "");
    sb.auth.signOut().then(function () { window.location.replace(destino()); });
  });

  function registrar(evento, detalle) {
    return sb.from("sgc_accesos").insert({ email: yo.email || "-", evento: evento, detalle: detalle || null })
      .then(function () {}, function () {});
  }

  /* ─────────────── Carga de datos ─────────────── */
  window.sgcCargar = function (manual) {
    if (cargando) return;
    cargando = true;
    window.SGC.setBadge("busy", "⟳ Sincronizando…");
    Promise.all([
      sb.from("sgc_documentos").select("*").order("codigo"),
      sb.from("sgc_enlaces").select("codigo,ruta,vivo"),
      sb.from("sgc_meta").select("clave,valor"),
      yo.interno ? Promise.resolve({ data: [] }) : sb.from("sgc_solicitudes").select("codigo,estado,creado_en").order("creado_en"),
      yo.interno ? Promise.resolve({ data: [] }) : sb.from("sgc_copias").select("codigo,numero,vence,descargas,max_descargas,storage_path,anulada,emitida_en").order("emitida_en")
    ]).then(function (res) {
      var err = res.find(function (r) { return r.error; });
      if (err) throw err.error;
      var docs = res[0].data || [];
      if (!docs.length) {
        sinAutorizacion();
        return;
      }
      var enlaces = {};
      (res[1].data || []).forEach(function (e) { enlaces[e.codigo] = e; });
      misSolicitudes = {};
      (res[3].data || []).forEach(function (s) { misSolicitudes[s.codigo] = s.estado; });
      misCopias = {};
      (res[4].data || []).forEach(function (c) { misCopias[c.codigo] = c; });
      window.SGC.setDocs(docs.map(function (d) {
        var e = enlaces[d.codigo] || {};
        return {
          tipo: d.tipo, sheet: d.categoria, codigo: d.codigo, departamento: d.departamento || "",
          nombre: d.nombre, version: d.version || "", estado: d.estado || "",
          fecha_aprobacion: d.fecha_aprobacion || "", fecha_expiracion: d.fecha_expiracion || "",
          tiene_enlace: d.tiene_enlace, tiene_vivo: d.tiene_vivo,
          ruta: yo.interno ? (e.ruta || "") : "", vivo: yo.interno ? (e.vivo || "") : ""
        };
      }));
      var meta = {};
      (res[2].data || []).forEach(function (m) { meta[m.clave] = m.valor; });
      var t = meta.ft01_actualizado ? new Date(meta.ft01_actualizado) : null;
      var cuando = t && !isNaN(t) ? t.toLocaleString("es-PE", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" }) : "";
      window.SGC.setBadge("live", "● FT-01 · " + cuando, "Lista Maestra FT-01 sincronizada el " + cuando + " (" + docs.length + " documentos)");
      if (yo.admin && manual !== "silencioso") cargarAdmin();
    }).catch(function (e) {
      window.SGC.setBadge("err", "● Sin conexión", "Detalle: " + (e && e.message ? e.message : e));
      if (manual) console.warn("SGC:", e);
    }).then(function () { cargando = false; });
  };

  function sinAutorizacion() {
    registrar("rechazado", "Sin autorización para ver el SGC");
    sb.auth.signOut();
    mostrarLogin("El correo " + yo.email + " no tiene acceso al SGC. Si necesitas acceso, escribe a " + ADMIN_CONTACTO + ".", "err");
  }

  /* ─────────────── Columna «Acceso» para invitados ─────────────── */
  window.SGC_ACCESO = function (d) {
    if (yo.interno) return null;                       // comportamiento normal: enlace de Drive
    if (!d.tiene_enlace) return '<span class="nolink">— sin enlace</span>';
    var est = misSolicitudes[d.codigo];
    var btn = '<button type="button" class="dreq" data-solicitar="' + esc(d.codigo) + '" data-nombre="' + esc(d.nombre) + '">🔒 Solicitar copia</button>';
    if (est === "pendiente") return '<span class="dwait">⏳ Solicitud enviada</span>';
    if (est === "aprobada") {
      var c = misCopias[d.codigo];
      if (!c || !c.storage_path) return '<span class="dwait">⏳ Preparando copia controlada</span>';
      var hoy = new Date().toISOString().slice(0, 10);
      if (c.anulada) return '<span class="dno">Copia anulada</span> ' + btn;
      if (c.vence < hoy) return '<span class="dno">Copia vencida</span> ' + btn;
      if (c.descargas >= c.max_descargas) return '<span class="dno">Descargas agotadas</span> ' + btn;
      return '<button type="button" class="dlink" data-descargar="' + esc(d.codigo) + '" title="Válida hasta ' + esc(c.vence) + '">⬇ Copia controlada</button>' +
        '<br><span style="font-size:9.5px;color:var(--text4);font-family:var(--mono)">' + esc(c.numero) + ' · ' + c.descargas + '/' + c.max_descargas + '</span>';
    }
    if (est === "rechazada" || est === "revocada") return '<span class="dno">' + (est === "rechazada" ? "Rechazada" : "Revocada") + '</span> ' + btn;
    return btn;
  };

  document.addEventListener("click", function (e) {
    var b = e.target.closest && e.target.closest("[data-solicitar]");
    if (b) { abrirModal(b.getAttribute("data-solicitar"), b.getAttribute("data-nombre")); return; }
    var dl = e.target.closest && e.target.closest("[data-descargar]");
    if (dl) descargarCopia(dl);
  });

  function descargarCopia(boton) {
    var codigo = boton.getAttribute("data-descargar");
    boton.disabled = true;
    boton.textContent = "⏳ Preparando…";
    sb.functions.invoke("sgc-copias", { body: { accion: "descargar", codigo: codigo } }).then(function (r) {
      if (r.error) {
        var ctx = r.error.context;
        return (ctx && ctx.json ? ctx.json() : Promise.resolve({})).then(function (j) {
          throw new Error((j && j.error) || r.error.message);
        });
      }
      window.location.href = r.data.url;
      window.sgcCargar("silencioso");
    }).catch(function (err) {
      window.alert("No se pudo descargar: " + (err && err.message ? err.message : err));
      window.sgcCargar("silencioso");
    });
  }

  var modalCodigo = null;
  function abrirModal(codigo, nombre) {
    modalCodigo = codigo;
    $("modal-doc").textContent = codigo + " · " + nombre;
    $("modal-motivo").value = "";
    $("modal-msg").textContent = "";
    $("sgc-modal").hidden = false;
    $("modal-motivo").focus();
  }
  $("modal-cancel").addEventListener("click", function () { $("sgc-modal").hidden = true; });
  $("modal-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var motivo = $("modal-motivo").value.trim();
    if (!motivo) return;
    $("modal-msg").textContent = "Enviando…";
    sb.from("sgc_solicitudes").insert({ codigo: modalCodigo, motivo: motivo, email: yo.email }).then(function (r) {
      if (r.error) {
        var dup = /duplicate|unique/i.test(r.error.message);
        $("modal-msg").textContent = dup ? "Ya tienes una solicitud pendiente para este documento." : "No se pudo enviar: " + r.error.message;
        $("modal-msg").className = "login-msg err";
        return;
      }
      $("sgc-modal").hidden = true;
      misSolicitudes[modalCodigo] = "pendiente";
      window.SGC.render();
    });
  });

  /* ─────────────── Administración ─────────────── */
  document.querySelectorAll(".adm-tab").forEach(function (t) {
    t.addEventListener("click", function () {
      document.querySelectorAll(".adm-tab").forEach(function (x) { x.classList.toggle("active", x === t); });
      ["sol", "inv", "acc"].forEach(function (k) { $("adm-" + k).hidden = k !== t.getAttribute("data-tab"); });
    });
  });

  function cargarAdmin() {
    Promise.all([
      sb.from("sgc_solicitudes").select("*, sgc_documentos(nombre), sgc_copias(numero,vence,descargas,max_descargas,anulada)").order("creado_en", { ascending: false }).limit(300),
      sb.from("sgc_invitados").select("*").order("creado_en", { ascending: false }),
      sb.from("sgc_accesos").select("*").order("en", { ascending: false }).limit(100)
    ]).then(function (res) {
      pintarSolicitudes(res[0].data || []);
      pintarInvitados(res[1].data || []);
      pintarAccesos(res[2].data || []);
    });
  }

  function pintarSolicitudes(rows) {
    var pend = rows.filter(function (r) { return r.estado === "pendiente"; }).length;
    $("adm-sol-n").textContent = pend ? "(" + pend + ")" : "";
    if (!rows.length) { $("adm-sol").innerHTML = '<div class="adm-empty">Sin solicitudes.</div>'; return; }
    rows.sort(function (a, b) { return (a.estado === "pendiente" ? 0 : 1) - (b.estado === "pendiente" ? 0 : 1); });
    $("adm-sol").innerHTML = '<div class="twrap"><table><thead><tr><th>Fecha</th><th>Invitado</th><th>Documento</th><th>Motivo</th><th>Estado</th><th>Copia controlada</th><th>Acción</th></tr></thead><tbody>' +
      rows.map(function (r) {
        var acc = r.estado === "pendiente"
          ? '<button class="adm-btn ok" data-res="aprobada" data-id="' + r.id + '">Aprobar</button> <button class="adm-btn no" data-res="rechazada" data-id="' + r.id + '">Rechazar</button>'
          : r.estado === "aprobada" ? '<button class="adm-btn no" data-res="revocada" data-id="' + r.id + '">Revocar</button>' : "";
        var resuelto = r.resuelto_por ? '<br><span style="font-size:10px;color:var(--text4)">' + esc(r.resuelto_por) + " · " + fecha(r.resuelto_en) + "</span>" : "";
        return "<tr><td style=\"font-family:var(--mono);font-size:10px\">" + fecha(r.creado_en) + "</td><td>" + esc(r.email) +
          '</td><td class="code">' + esc(r.codigo) + '<br><span style="font-size:10.5px;color:var(--text3)">' + esc(r.sgc_documentos && r.sgc_documentos.nombre) +
          "</span></td><td>" + esc(r.motivo) + '</td><td><span class="est est-' + esc(r.estado) + '">' + esc(r.estado) + "</span>" + resuelto +
          '</td><td style="font-size:10.5px">' + copiaTxt(r) + "</td><td>" + acc + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  function copiaTxt(r) {
    var c = r.sgc_copias && (Array.isArray(r.sgc_copias) ? r.sgc_copias[0] : r.sgc_copias);
    if (c) return '<span style="font-family:var(--mono)">' + esc(c.numero) + "</span><br>" + c.descargas + "/" + c.max_descargas +
      " descargas · vence " + esc(c.vence) + (c.anulada ? ' · <b style="color:var(--red)">anulada</b>' : "");
    if (r.drive_estado && /^error/.test(r.drive_estado)) return '<span style="color:var(--red)">' + esc(r.drive_estado) + "</span>";
    return r.estado === "aprobada" ? "en preparación" : "—";
  }

  $("adm-sol").addEventListener("click", function (e) {
    var b = e.target.closest("[data-res]");
    if (!b) return;
    b.disabled = true;
    sb.from("sgc_solicitudes").update({ estado: b.getAttribute("data-res") }).eq("id", Number(b.getAttribute("data-id")))
      .then(function (r) { if (r.error) window.alert("No se pudo guardar: " + r.error.message); cargarAdmin(); });
  });

  function pintarInvitados(rows) {
    if (!rows.length) { $("adm-inv-lista").innerHTML = '<div class="adm-empty">Aún no hay invitados.</div>'; return; }
    var hoy = new Date().toISOString().slice(0, 10);
    $("adm-inv-lista").innerHTML = '<div class="twrap"><table><thead><tr><th>Correo</th><th>Nombre</th><th>Empresa</th><th>Vence</th><th>Estado</th><th>Bienvenida</th><th>Invitado por</th><th></th></tr></thead><tbody>' +
      rows.map(function (r) {
        var vigente = r.activo && (!r.vence || r.vence >= hoy);
        return "<tr><td>" + esc(r.email) + "</td><td>" + esc(r.nombre) + "</td><td>" + esc(r.empresa) + "</td><td>" + esc(r.vence || "—") +
          '</td><td><span class="est ' + (vigente ? "est-aprobada" : "est-revocada") + '">' + (vigente ? "activo" : (r.activo ? "vencido" : "inactivo")) + "</span></td><td style=\"font-size:10.5px\">" +
          (r.bienvenida_en ? "✉ " + esc(new Date(r.bienvenida_en).toLocaleString("es-PE", { dateStyle: "short", timeStyle: "short" })) : (vigente ? "⏳ en cola (≈1 min)" : "—")) +
          "</td><td style=\"font-size:10.5px\">" +
          esc(r.creado_por) + '</td><td><button class="adm-btn ' + (r.activo ? "no" : "ok") + '" data-inv="' + esc(r.email) + '" data-activo="' + (!r.activo) + '">' +
          (r.activo ? "Desactivar" : "Activar") + "</button></td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  $("adm-inv-lista").addEventListener("click", function (e) {
    var b = e.target.closest("[data-inv]");
    if (!b) return;
    sb.from("sgc_invitados").update({ activo: b.getAttribute("data-activo") === "true" }).eq("email", b.getAttribute("data-inv"))
      .then(function (r) { if (r.error) window.alert("No se pudo guardar: " + r.error.message); cargarAdmin(); });
  });

  $("adm-inv-form").addEventListener("submit", function (e) {
    e.preventDefault();
    var f = e.target;
    var email = f.email.value.trim().toLowerCase();
    if (email.slice(-DOMINIO.length) === DOMINIO) { window.alert("Las cuentas " + DOMINIO + " ya tienen acceso."); return; }
    sb.from("sgc_invitados").insert({
      email: email, nombre: f.nombre.value.trim() || null, empresa: f.empresa.value.trim() || null, vence: f.vence.value || null
    }).then(function (r) {
      if (r.error) { window.alert("No se pudo invitar: " + r.error.message); return; }
      f.reset();
      cargarAdmin();
    });
  });

  function pintarAccesos(rows) {
    if (!rows.length) { $("adm-acc").innerHTML = '<div class="adm-empty">Sin registros.</div>'; return; }
    $("adm-acc").innerHTML = '<div class="twrap"><table><thead><tr><th>Fecha y hora</th><th>Correo</th><th>Evento</th><th>Detalle</th></tr></thead><tbody>' +
      rows.map(function (r) {
        return '<tr><td style="font-family:var(--mono);font-size:10px">' + fecha(r.en) + "</td><td>" + esc(r.email) + "</td><td>" + esc(r.evento) + "</td><td>" + esc(r.detalle) + "</td></tr>";
      }).join("") + "</tbody></table></div>";
  }

  /* ─────────────── Arranque ─────────────── */
  function conSesion(session) {
    var email = (session.user.email || "").toLowerCase();
    yo.email = email;
    yo.interno = email.slice(-DOMINIO.length) === DOMINIO;
    yo.admin = false;
    ocultarLogin();
    $("user-mail").textContent = email;
    $("user-rol").textContent = yo.interno ? "Conkomerco" : "Invitado";
    $("user-rol").className = "user-rol" + (yo.interno ? "" : " inv");
    $("user-box").hidden = false;
    var listo = yo.interno
      ? sb.from("sgc_admins").select("email").eq("email", email).then(function (r) { yo.admin = !!(r.data && r.data.length); })
      : Promise.resolve();
    listo.then(function () {
      $("user-admin").hidden = !yo.admin;
      $("admin").hidden = !yo.admin;
      if (!registrado) { registrado = true; registrar("ingreso", yo.interno ? "interno" : "invitado"); }
      window.sgcCargar(false);
      if (!temporizador) temporizador = setInterval(function () { window.sgcCargar("silencioso"); }, REFRESCO_MS);
    });
  }

  sb.auth.onAuthStateChange(function (evento, session) {
    if (evento === "SIGNED_OUT") { mostrarLogin(); return; }
    if (session && (evento === "SIGNED_IN" || evento === "INITIAL_SESSION") && session.user.email !== yo.email) {
      setTimeout(function () { conSesion(session); }, 0);
    }
  });
  sb.auth.getSession().then(function (r) {
    if (r.data && r.data.session) conSesion(r.data.session);
    else mostrarLogin();
  });
  var btnSync = $("btn-sync");
  if (btnSync) btnSync.onclick = function () { window.sgcCargar(true); };
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "visible" && yo.email) window.sgcCargar("silencioso");
  });
})();
