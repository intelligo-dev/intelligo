export const PREVIEW_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/**
 * The outer frame's policy: the page's own, and no frame from any
 * address. A `srcdoc` frame is held to the policy of the document
 * around it as well as its own, so what the page may do has to be
 * allowed here too; the inner frame, being `srcdoc`, is not a frame
 * loaded from an address and still renders.
 */
export const PREVIEW_FRAME_CSP = `${PREVIEW_CSP}; frame-src 'none'; child-src 'none'`;

/** Text as an attribute value between double quotes. */
function attribute(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * The `srcdoc` of the preview's sandboxed frame: an outer document
 * holding `content` in an inner sandboxed frame. The page asks for a
 * light canvas, so one written without a background reads as it would
 * on its own.
 */
export function previewDocument(content: string, title: string): string {
  const page = `<meta http-equiv="Content-Security-Policy" content="${PREVIEW_CSP}"><meta name="color-scheme" content="light">${content}`;
  return (
    `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PREVIEW_FRAME_CSP}">` +
    `<meta name="color-scheme" content="light">` +
    `<style>html,body{height:100%;margin:0}iframe{display:block;width:100%;height:100%;border:0}</style>` +
    `<iframe sandbox="allow-scripts" title="${attribute(title)}" srcdoc="${attribute(page)}"></iframe>`
  );
}
