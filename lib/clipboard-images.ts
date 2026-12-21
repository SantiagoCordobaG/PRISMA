// Extracción pura de fotos pegadas: sólo bytes expuestos como File de tipo imagen.
// No lee URLs, HTML ni texto; no toca el portapapeles del sistema.
export type ClipboardDataLike = {
  files?: ArrayLike<File> | null;
  items?: ArrayLike<{ kind: string; type: string; getAsFile(): File | null }> | null;
};

export function imageFilesFromClipboard(data: ClipboardDataLike | null | undefined): File[] {
  if (!data) return [];
  const files = data.files ? Array.from(data.files) : [];
  const fromFiles = files.filter((f): f is File => !!f && f.type.startsWith("image/"));
  // Si files ya trae imágenes, no se repiten leyendo items.
  if (fromFiles.length) return fromFiles;
  if (!data.items) return [];
  const result: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind !== "file") continue;
    const file = item.getAsFile();
    // Decide por el MIME real del File, no por el type declarado del ítem.
    if (file && file.type.startsWith("image/")) result.push(file);
  }
  return result;
}
