# Conexión FT-01 Lista Maestra → SGC web

Google Workspace de Conkomerco solo permite que la aplicación web la vean usuarios de Conkomerco,
así que la web pública no puede leer el script directamente. En su lugar:

1. El Apps Script (cuenta russbelt.aliaga@conkomerco.com) lee FT-01.
2. Cuando detecta una edición, en ≤ 1 minuto escribe `data/ft01.json` en este repo (solo si algo cambió).
3. GitHub Pages publica el archivo (~1 min) y `index.html` lo lee al abrir, cada 5 min y con **⟳ Actualizar**.
4. Si el archivo no responde, la web muestra la copia local incluida en el HTML.

Tiempo total desde que editas la hoja hasta que se ve en la web: unos 1–3 minutos.

## Configuración (una sola vez)

### A. Token de GitHub
1. GitHub → Settings → Developer settings → **Personal access tokens → Fine-grained tokens → Generate new token**.
2. Nombre `FT01 SGC`, caducidad la que prefieras (p. ej. 1 año).
3. Repository access: **Only select repositories → Russali-ux/Conkomerco-SGC**.
4. Permissions → Repository permissions → **Contents: Read and write**. Nada más.
5. Genera y copia el token (`github_pat_...`). No lo compartas en chats ni lo pegues en el código.

### B. Apps Script
1. Pega la versión completa de `FT01_API.gs` en el proyecto **API FT-01 SGC** y guarda.
2. ⚙️ **Configuración del proyecto → Propiedades del script → Agregar propiedad**:
   `GITHUB_TOKEN` = el token del paso A. Guarda.
3. En el selector de funciones elige **instalarActivadores** → **Ejecutar** → autoriza (pedirá permiso para servicios externos y activadores).
4. Elige **publicarEnGitHub** → **Ejecutar**. El registro debe decir `Publicado en GitHub: N documentos.`

## Comprobar

- Repo: aparece un commit "FT-01: actualización automática…" que modifica `data/ft01.json`.
- Web: la etiqueta verde junto a la lista muestra "● FT-01 · fecha hora" de la última publicación.
- Diagnóstico de columnas: con sesión de Conkomerco abre la URL `/exec?debug=1` de la implementación.

## Notas

- `publicarSiHayCambios` corre cada minuto pero solo trabaja si hubo una edición.
  `publicarEnGitHub` también corre cada hora como respaldo (cambios por fórmulas).
- Si el token caduca, el registro de ejecuciones mostrará "GitHub respondió 401": genera otro y reemplaza la propiedad.
- Columnas reconocidas: Código, Nombre, Departamento/Área, Versión, Estado, Fecha de aprobación,
  Fecha de expiración/vencimiento, Ruta/Enlace, Vivo/Registro. La categoría sale del prefijo del código.
