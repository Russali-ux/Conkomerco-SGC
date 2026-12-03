// SGC Conkomerco — copias controladas
//  POST {accion:"emitir", solicitud_id, pdf_base64}   cabecera x-sgc-token  (lo llama el Apps Script)
//  POST {accion:"descargar", codigo}                  Authorization: Bearer <sesión del invitado>
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.120.0";
import { sellar } from "./sello.js";

const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const ORIGENES = [/^https:\/\/([a-z0-9-]+\.)?sgc-conkomerco\.pages\.dev$/, /^http:\/\/localhost(:\d+)?$/];

function cors(req: Request): Record<string, string> {
  const o = req.headers.get("origin") || "";
  const ok = ORIGENES.some((r) => r.test(o));
  return {
    "Access-Control-Allow-Origin": ok ? o : "https://sgc-conkomerco.pages.dev",
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-sgc-token",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
  };
}
const json = (req: Request, status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), "Content-Type": "application/json" } });

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function emitir(req: Request, body: any) {
  const token = req.headers.get("x-sgc-token") || "";
  const v = await admin.rpc("sgc_token_valido", { p_token: token });
  if (v.error || v.data !== true) return json(req, 401, { error: "Token inválido" });
  const id = Number(body.solicitud_id);
  if (!id || !body.pdf_base64) return json(req, 400, { error: "Faltan datos" });

  const c = await admin.rpc("sgc_crear_copia", { p_solicitud: id });
  if (c.error) return json(req, 409, { error: c.error.message });
  const copia = c.data;

  let sellado: Uint8Array;
  try {
    sellado = await sellar(b64ToBytes(body.pdf_base64), copia);
  } catch (e) {
    return json(req, 422, { error: "No se pudo sellar el PDF: " + String((e as Error).message || e) });
  }
  const path = `${copia.numero}_${copia.codigo}.pdf`;
  const up = await admin.storage.from("sgc-copias").upload(path, sellado, { contentType: "application/pdf", upsert: true });
  if (up.error) return json(req, 500, { error: "Almacenamiento: " + up.error.message });
  const g = await admin.rpc("sgc_copia_guardada", { p_copia: copia.id, p_path: path });
  if (g.error) return json(req, 500, { error: g.error.message });
  return json(req, 200, { ok: true, numero: copia.numero, vence: copia.vence, max_descargas: copia.max_descargas });
}

async function descargar(req: Request, body: any) {
  const jwt = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const u = await admin.auth.getUser(jwt);
  const user = u.data?.user;
  if (u.error || !user || !user.email || !user.email_confirmed_at || user.is_anonymous) {
    return json(req, 401, { error: "Sesión no válida" });
  }
  const email = user.email.toLowerCase();
  const codigo = String(body.codigo || "");
  const r = await admin.rpc("sgc_registrar_descarga", { p_email: email, p_codigo: codigo });
  if (r.error) return json(req, 403, { error: r.error.message });
  const s = await admin.storage.from("sgc-copias").createSignedUrl(r.data.path, 60, {
    download: `${r.data.numero}_${codigo}.pdf`,
  });
  if (s.error) return json(req, 500, { error: s.error.message });
  return json(req, 200, { url: s.data.signedUrl, numero: r.data.numero, restantes: r.data.restantes });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors(req) });
  if (req.method !== "POST") return json(req, 405, { error: "Método no permitido" });
  let body: any;
  try { body = await req.json(); } catch { return json(req, 400, { error: "JSON inválido" }); }
  try {
    if (body.accion === "emitir") return await emitir(req, body);
    if (body.accion === "descargar") return await descargar(req, body);
    return json(req, 400, { error: "Acción no válida" });
  } catch (e) {
    console.error(e);
    return json(req, 500, { error: "Error interno" });
  }
});
