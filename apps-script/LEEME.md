# SGC Conkomerco — acceso seguro (Cloudflare + Supabase + Apps Script)

| Capa | Qué hace |
|---|---|
| **Cloudflare Pages + Access** | Publica la web y solo deja entrar a `@conkomerco.com` y a invitados. |
| **Supabase (Conkosafe Lab), RLS** | Guarda la lista FT-01 y decide qué ve cada correo. |
| **Apps Script (API FT-01 SGC)** | Sincroniza FT-01 → Supabase, avisa solicitudes y comparte/retira archivos de Drive. |
| **GitHub (repo privado)** | Solo el código y su historial de cambios. |

Reglas (RLS, en la base de datos):

- `@conkomerco.com`: ve todos los documentos con sus enlaces.
- Invitado activo (tabla `sgc_invitados`): ve toda la lista. El enlace de un documento aparece solo después de que un administrador aprueba su solicitud.
- Cualquier otro correo: no recibe datos.
- Administradores (`sgc_admins`, hoy russbelt.aliaga@conkomerco.com): aprueban, rechazan y revocan solicitudes, gestionan invitados y ven el registro de accesos.

---

## 1. Apps Script

1. Supabase → proyecto **Conkosafe Lab** → **Database → Vault** (o *Integrations → Vault*) → secreto `sgc_sync_token` → mostrar y copiar.
2. Apps Script **API FT-01 SGC** → ⚙️ **Propiedades del script**: agregar `SGC_TOKEN` = ese valor. Borrar `GITHUB_TOKEN` si sigue ahí.
3. Editor: reemplazar todo `Código.gs` por `apps-script/Code.gs`. Guardar.
4. Elegir **instalar** → **Ejecutar** → autorizar (Drive, Gmail, servicios externos, activadores).
   El registro debe decir `Sincronizado con Supabase: N documentos.`
5. **Implementar → Gestionar implementaciones** → archivar la aplicación web antigua (ya no se usa).
6. GitHub → Settings → Developer settings → Fine-grained tokens → **FT01 SGC** → Delete.

## 2. Supabase — inicio de sesión

1. **Authentication → URL Configuration**
   - Site URL: `https://sgc-conkomerco.pages.dev`
   - Redirect URLs: `https://sgc-conkomerco.pages.dev/**`
2. **Ingreso con Google** (cuentas Conkomerco y gmail de invitados):
   - Google Cloud Console (cuenta Conkomerco) → APIs y servicios → Pantalla de consentimiento OAuth → tipo **Externo**, publicada.
   - Credenciales → ID de cliente OAuth → Aplicación web → URI de redireccionamiento:
     `https://ngfooohbehmgtzlkbkoa.supabase.co/auth/v1/callback`
   - Supabase → **Authentication → Sign In / Providers → Google**: pegar Client ID y Client Secret, activar.
3. **Enlace por correo** (invitados sin cuenta Google): Supabase solo envía correos a miembros del equipo
   con su servidor por defecto. Configurar **Authentication → Emails → SMTP** (p. ej. una cuenta de
   Google Workspace con contraseña de aplicación, o Resend). Sin esto funciona solo «Ingresar con Google».

## 3. Cloudflare

1. Cloudflare → **Workers & Pages → Crear → Pages → Conectar a Git** → `Russali-ux/Conkomerco-SGC`.
   - Nombre del proyecto: `sgc-conkomerco` · Rama: `main` · Comando de compilación: *(vacío)* · Directorio de salida: `/`
2. **Zero Trust** (plan Free, hasta 50 usuarios) → **Settings → Authentication → Login methods**:
   dejar **One-time PIN** (código al correo, sirve para cualquier correo) y, si quieres, añadir Google.
3. **Access → Applications → Add → Self-hosted**:
   - Dominios: `sgc-conkomerco.pages.dev` y `*.sgc-conkomerco.pages.dev`
   - Política «Conkomerco» → Allow → Include → *Emails ending in* `@conkomerco.com`
   - Política «Invitados» → Allow → Include → *Access group* **SGC invitados** (crear el grupo con la lista de correos)
   - Duración de sesión: 24 h
4. Probar en incógnito: Cloudflare pide el correo → código → la web pide ingresar (Google o enlace) → se ve el SGC.

> Un invitado nuevo se agrega en **dos** lugares: el grupo «SGC invitados» de Cloudflare (para abrir la página)
> y la pestaña **Invitados** del panel de Administración del SGC (para ver datos).

## 4. GitHub

Cuando Cloudflare funcione:

1. Settings → Pages → desactivar GitHub Pages.
2. Settings → General → Danger Zone → **Change visibility → Private**.
   La lista antigua (`data/ft01.json` e `index.html` con datos) sigue en el historial de Git; con el repo
   privado deja de ser pública.

## Uso diario

- **Invitado:** entra, ve todo el SGC y pulsa **🔒 Solicitar acceso** en un documento con un motivo.
- **Administrador:** recibe un correo. En el SGC → **Administración → Solicitudes** → Aprobar / Rechazar.
  Al aprobar, en ≤ 1 minuto el Apps Script comparte el archivo de Drive con el invitado (lector) y le envía el enlace.
  **Revocar** quita el permiso de Drive.
- Todo queda registrado: quién pidió, quién resolvió, cuándo, y cada ingreso (Administración → Registro de accesos).

## Notas

- Si la columna «Drive» de una solicitud muestra `error: …`, el archivo no se pudo compartir (p. ej. está en una
  unidad compartida sin permiso para externos). Compártelo a mano en Drive.
- Revocar quita el permiso de lector del invitado aunque se lo hubieras dado antes por otra vía.
- Para agregar otro administrador: Supabase → SQL → `insert into sgc_admins values ('correo@conkomerco.com');`
