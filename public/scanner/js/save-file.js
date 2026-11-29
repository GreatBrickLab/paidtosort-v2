// The one place the scanner hands a file to the browser's downloads: an export file fetched from the server
// (api.js downloadFile), never a photo or a crop. The object URL lives only until the browser has taken the file.

/** Saves blob as a download named name. */
export function saveBlob(blob, name) {
  const url = URL.createObjectURL(blob); const a = document.createElement('a');
  a.href = url; a.download = name; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
