# Conexión en tiempo real: FT-01 Lista Maestra → SGC web

La web (`index.html`) lee la hoja **FT-01 Lista Maestra de Documentos** cada vez que se abre,
cada 5 minutos y al pulsar **⟳ Actualizar**. Si la hoja no responde, muestra la copia local
incluida en el HTML (insignia roja "Sin conexión a FT-01").

## Puesta en marcha (una sola vez, ~5 min)

1. Abre la hoja FT-01 con la cuenta **russbelt.aliaga@conkomerco.com**.
2. Menú **Extensiones → Apps Script**.
3. Borra el contenido de `Código.gs` y pega todo `FT01_API.gs`. Guarda (💾).
4. **Implementar → Nueva implementación** → tipo **Aplicación web**:
   - Descripción: `API FT-01 SGC`
   - Ejecutar como: **Yo**
   - Quién tiene acceso: **Cualquier usuario**
5. Autoriza los permisos (solo lectura de la hoja) y copia la **URL de la aplicación web** (termina en `/exec`).
6. Comprueba: abre `URL/exec?debug=1` → debe listar las pestañas, la fila de encabezados y cuántos documentos detectó en cada una.
7. Pega la URL en `index.html`:
   ```js
   var SHEET_API = "https://script.google.com/macros/s/XXXX/exec";
   ```

## Qué lee el script

- Todas las pestañas visibles; en cada una busca la fila de encabezados con **Código** y **Nombre**.
- Columnas reconocidas (sin importar tildes/mayúsculas): Código, Nombre, Departamento/Área,
  Versión, Estado, Fecha de aprobación, Fecha de expiración/vencimiento, Ruta/Enlace, Vivo/Registro.
- La categoría sale del prefijo del código (P-, M-, PR-E-, PR-O-, PR-S-, INS-, FT-, DI-, DE-).
- Los enlaces pueden ser texto, hipervínculos insertados o `=HYPERLINK(...)`.

## Notas

- La hoja **no** se hace pública: solo se expone el JSON con los campos de la lista maestra.
- Los cambios en la hoja se ven en la web en ≤ 1 minuto (caché del script) al recargar o en la siguiente relectura.
- Si cambias el código del script: **Implementar → Gestionar implementaciones → Editar → Nueva versión** (la URL se mantiene).
- Si Google Workspace de Conkomerco no permite "Cualquier usuario", el administrador debe habilitar
  el uso compartido externo de Apps Script; con acceso "solo Conkomerco" la web pública no podrá leerla.
