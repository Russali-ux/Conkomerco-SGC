# SGC Conkomerco — acceso seguro (Cloudflare + Supabase + Apps Script)

| Capa | Qué hace |
|---|---|
| **Cloudflare Pages + Access** | Publica la web y solo deja entrar a `@conkomerco.com` y a invitados. |
| **Supabase (Conkosafe Lab), RLS** | Guarda la lista FT-01 y decide qué ve cada correo. |
| **Apps Script (API FT-01 SGC)** | Sincroniza FT-01 → Supabase, avisa solicitudes y prepara el PDF de cada copia controlada. |
| **Edge Function `sgc-copias`** | Sella el PDF (copia controlada), lo guarda en un bucket privado y entrega descargas validadas. |
| **GitHub (repo privado)** | Solo el código y su historial de cambios. |

Reglas (RLS, en la base de datos):

- `@conkomerco.com`: ve todos los documentos con sus enlaces.
- Invitado activo (tabla `sgc_invitados`): ve toda la lista, **nunca** el enlace ni el archivo original de Drive.
  Si un administrador aprueba su solicitud, puede descargar una **copia controlada** en PDF.
- Cualquier otro correo: no recibe datos.
- Administradores (`sgc_admins`, hoy russbelt.aliaga@conkomerco.com): aprueban, rechazan y revocan solicitudes, gestionan invitados y ven el registro de accesos.

---

## 1. Apps Script

1. Supabase → proyecto **Conkosafe Lab** → **Database → Vault** (o *Integrations → Vault*) → secreto `sgc_sync_token` → mostrar y copiar.
2. Apps Script **API FT-01 SGC** → ⚙️ **Propiedades del script**: agregar `SGC_TOKEN` = ese valor. Borrar `GITHUB_TOKEN` si sigue ahí.
3. Editor: reemplazar todo `Código.gs` por `apps-script/Code.gs`. Guardar.
   **Servicios → + → Drive API** → Agregar (convierte Word/Excel/PowerPoint a PDF).
4. Elegir **instalar** → **Ejecutar** → autorizar (Drive, Gmail, servicios externos, activadores).
   El registro debe decir `Sincronizado con Supabase: N documentos.`
5. **Implementar → Gestionar implementaciones** → archivar la aplicación web antigua (ya no se usa).
6. GitHub → Settings → Developer settings → Fine-grained tokens → **FT01 SGC** → Delete.

### 1-bis. Registro automático en FT-02 (Lista de Distribución)

1. En el mismo proyecto: **Archivos → + → Secuencia de comandos** → nombre `FT02` → pegar `apps-script/FT02.gs`.
2. FT-02 está como .xlsx y Apps Script no escribe en Excel. Ejecutar **prepararFT02** una vez: crea la versión
   de Hojas de cálculo de Google en la misma carpeta (el registro muestra el enlace). Desde entonces esa es la
   FT-02 viva: actualizar su enlace «vivo» en FT-01 y dejar el .xlsx como respaldo.
   (Si ya la convertiste a mano: propiedad `FT02_ID` = su ID.)
3. Ejecutar **diagnosticoFT02** y revisar qué dato irá en cada columna. Si hay que ajustar, cambiar los
   sinónimos en `FT02_CAMPOS`. Para fijar la pestaña: propiedad `FT02_HOJA` = su nombre.
4. Listo: cada descarga de copia controlada agrega una fila en FT-02 (≤ 1 minuto), con el formato de la fila anterior:

   | ¿Entrada o Salida? | Fecha | Nombre del Documento | Receptor | Emisor | ¿Físico o Virtual? | Fecha de Expiración | N° de Copia | ¿Ha sido devuelto? |
   |---|---|---|---|---|---|---|---|---|
   | SALIDA | fecha de descarga | código + nombre (vN) | empresa — nombre (correo) | CONKOMERCO | VIRTUAL | vigencia de la copia | CC-AAAA-NNNN | NO |

   Las descargas siguientes de la misma copia añaden «(descarga n/m)» al N.º de copia. Si una fila falla, se reintenta.
   La fila de ejemplo (fila 9) puede borrarse cuando quieras.

### 1-ter. Invitados automáticos (Cloudflare Access + correo de bienvenida)

1. En Apps Script: **+ → Script**, nómbralo `Invitados` y pega `apps-script/Invitados.gs`. Reemplaza también `Code.gs` por la versión nueva.
2. En Cloudflare: **Mi perfil → API Tokens → Create Token → Create Custom Token**.
   - Nombre: `SGC Apps Script`.
   - Permisos: **Account → Access: Apps and Policies → Edit**.
   - Account Resources: **Include → Finanzas@conkomerco.com's Account**.
   - Crear y copiar el token (solo se muestra una vez).
3. En Apps Script: **Configuración del proyecto → Propiedades del script → Añadir** `CF_TOKEN` = el token. No lo pegues en el código ni en el chat.
4. Ejecuta `diagnosticoCloudflare`: el registro debe mostrar la regla con `conkomerco.com`.

Desde entonces, al pulsar **Invitar** en la web, en ≈1 minuto el correo queda en la regla
"SGC - Conkomerco e invitados" y el invitado recibe el correo de bienvenida. Si lo desactivas o vence, se retira de la regla.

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

- **Invitado:** entra, ve todo el SGC y pulsa **🔒 Solicitar copia** en un documento, con un motivo.
- **Administrador:** recibe un correo. En el SGC → **Administración → Solicitudes** → Aprobar / Rechazar.
- **Al aprobar**, en ≤ 1 minuto se emite la **copia controlada**:
  - N.º correlativo `CC-AAAA-NNNN`.
  - Marca de agua «COPIA CONTROLADA» y banda inferior en cada página con N.º, código y versión, receptor, fecha de emisión y vigencia.
  - Página final «Registro de entrega»: documento, versión, receptor, motivo, quién aprobó y cuándo, vigencia y descargas permitidas.
  - Se guarda en el bucket privado `sgc-copias`; el invitado recibe un correo y la descarga con **⬇ Copia controlada**.
- Cada descarga pasa por la función `sgc-copias`, que comprueba la sesión, que el invitado siga activo, que la solicitud
  siga aprobada, la vigencia y el límite de descargas; la registra y entrega un enlace temporal de 60 segundos.
- **Revocar** anula la copia: ya no se puede descargar.
- Parámetros (tabla `sgc_meta`): `copia_dias` = 30 (vigencia) y `copia_max_descargas` = 3.
- Todo queda registrado: quién pidió, quién aprobó, N.º de copia, cada descarga y cada ingreso
  (Administración → Solicitudes y Registro de accesos). La tabla `sgc_copias` es el registro de distribución.

## Notas

- Si la columna «Copia controlada» muestra `error: …`, no se pudo generar el PDF (p. ej. el enlace es una carpeta
  o un formato no convertible). Corrige el enlace en FT-01, revoca y pide al invitado que vuelva a solicitar.
- La copia controlada disuade y deja trazabilidad, pero un PDF descargado puede copiarse; la protección es el sello
  con el nombre del receptor, la vigencia y el registro de entrega.
- Para agregar otro administrador: Supabase → SQL → `insert into sgc_admins values ('correo@conkomerco.com');`
