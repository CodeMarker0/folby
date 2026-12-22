# Guía de escritura

Este cuaderno es tuyo. Puedes escribir en los ejemplos o empezar un documento con `Ctrl + N`. En Mac, usa ⌘ en lugar de Ctrl en la mayoría de los atajos. Para la apertura rápida, usa `⌃Q`. Para buscar y reemplazar, usa `⌥⌘F`.

## Prueba con una frase

Haz clic en **estas palabras** para ver los asteriscos que les dan formato. Empieza una línea con `#` y un espacio para crear un título. Con `Ctrl + /` puedes alternar entre el texto con formato y el código fuente.

Escribe `/` en una línea vacía para insertar una tabla, una fórmula o un diagrama. Para crear una tabla directamente, escribe `| Lugar | Notas |` en una línea nueva de la vista con formato y pulsa Enter. Pulsa Tab para pasar a la siguiente celda.

En un bloque de código, elige el lenguaje en la cabecera. Los números de línea se reinician en cada bloque. Con `Ctrl + Enter` puedes seguir escribiendo debajo.

## Organiza tu espacio

- [ ] Abre una carpeta con `Ctrl + Shift + O`.
- [ ] Guarda el documento con `Ctrl + S` y pega una captura de pantalla.
- [ ] En **Ajustes**, elige la fuente y el ancho del texto.

En **Esquema**, haz clic en un título para ir a esa sección. Haz clic derecho para copiarla o moverla junto con sus subtítulos.

## Encuentra un texto

Pulsa `Ctrl + P` (⌘P en Mac) para imprimir. Pulsa `Ctrl + Q` para abrir un archivo o `Ctrl + Shift + F` para buscar en los documentos guardados de la carpeta. Si recuerdas el nombre de una acción, búscala en la **Paleta de comandos** con `Ctrl + Shift + P`.

## De la idea a la publicación

```mermaid
flowchart LR
  A[Notas] --> B[Primer borrador]
  B --> C[Revisión]
  C --> D[Publicación]
```

Haz clic en el diagrama para editar su código y pulsa Esc para volver a la vista previa. Para compartir una copia de lectura, elige **Exportar HTML**. En Windows también tienes **Exportar PDF**. En los demás sistemas, busca la opción de guardar como PDF en el diálogo de impresión.

## Comparte el borrador con sus imágenes

Abre **Amanecer en el lago** y pulsa `Ctrl + Shift + J`. En **Revisión previa** puedes localizar imágenes que faltan y enlaces a títulos que ya no existen. Elige **Empaquetar con imágenes** y revisa la lista antes de guardar el ZIP.

El ZIP incluye una copia del texto y las imágenes locales que Folby puede leer. Las imágenes remotas, otros documentos y los archivos que faltan conservan sus enlaces. Para probar la copia, extrae el ZIP en otra carpeta y abre `article.md`.

## Decide qué imágenes salen de tu equipo

Las imágenes que pegas en un documento guardado se copian en la carpeta `assets`, junto al archivo. Haz clic derecho en una imagen para ampliarla, copiar su dirección o subirla al servicio que hayas configurado. Al subirla, el servicio recibe el original, que puede incluir datos de ubicación.

Al cargar imágenes remotas por HTTPS, el servidor puede ver tu dirección IP. Para evitar la carga automática, desactiva **Cargar imágenes remotas automáticamente** en **Ajustes → Imagen**.

## Recupera un solo párrafo

Modifica dos párrafos de un documento guardado y vuelve a guardarlo. Abre **Más acciones → Historial de versiones** y elige la versión anterior. Pulsa **Comparar**, marca el cambio que quieres recuperar y elige **Restaurar selección**. El otro párrafo conservará tus cambios.

Guarda el resultado cuando quieras o pulsa `Ctrl + Z` para deshacer la restauración. Los borradores y hasta 40 versiones por documento se conservan en este dispositivo sin cifrar.
