// Only native PDF Link annotations are interactive. Bound overlay work per page.
export const MAX_PDF_LINKS = 1000;
const clamp = value => Math.max(0, Math.min(1, value));
function viewportRectangle(viewport, rect) {
  // PDF.js 6 removed convertToViewportRectangle; transform both corners instead.
  return typeof viewport.convertToViewportRectangle === 'function'
    ? viewport.convertToViewportRectangle(rect)
    : [...viewport.convertToViewportPoint(rect[0],rect[1]), ...viewport.convertToViewportPoint(rect[2],rect[3])];
}
export function safePdfUrl(value) {
  if (typeof value !== 'string' || /[\u0000-\u001f\u007f]/.test(value)) return null;
  try { const url = new URL(value); return ['http:', 'https:', 'mailto:'].includes(url.protocol) ? url.href : null; } catch { return null; }
}
export function pdfLinkOverlays(annotations, viewport) {
  const links = [];
  for (const annotation of (Array.isArray(annotations) ? annotations : []).slice(0, MAX_PDF_LINKS)) {
    if (annotation.subtype !== 'Link' || annotation.noView || !Array.isArray(annotation.rect) || annotation.rect.length !== 4 || !annotation.rect.every(Number.isFinite)) continue;
    const href = safePdfUrl(annotation.url);
    const dest = annotation.dest;
    if (!href && !(typeof dest === 'string' || Array.isArray(dest))) continue;
    const rect = viewportRectangle(viewport, annotation.rect);
    if (!rect.every(Number.isFinite)) continue;
    const left = clamp(Math.min(rect[0], rect[2]) / viewport.width), top = clamp(Math.min(rect[1], rect[3]) / viewport.height);
    const right = clamp(Math.max(rect[0], rect[2]) / viewport.width), bottom = clamp(Math.max(rect[1], rect[3]) / viewport.height);
    if (right <= left || bottom <= top) continue;
    links.push({href, dest, style:{left:`${left*100}%`, top:`${top*100}%`, width:`${(right-left)*100}%`, height:`${(bottom-top)*100}%`}});
  }
  return links;
}
export async function resolvePdfDestination(doc, destination) {
  try {
    const dest = typeof destination === 'string' ? await doc.getDestination(destination) : destination;
    if (!Array.isArray(dest) || dest.length < 2) return null;
    const ref = dest[0];
    const index = Number.isInteger(ref) ? ref : ref && Number.isInteger(ref.num) && Number.isInteger(ref.gen) ? await doc.getPageIndex(ref) : -1;
    if (!Number.isInteger(index) || index < 0 || index >= doc.numPages) return null;
    const type = dest[1]?.name;
    if (!['XYZ','Fit','FitB','FitH','FitBH','FitV','FitBV','FitR'].includes(type)) return null;
    const page = index + 1;
    if (type === 'Fit' || type === 'FitB') return {page, offset:0};
    const target = await doc.getPage(page), viewport = target.getViewport({scale:1});
    const [left, , , top] = target.view;
    let x = left, y = top;
    if (type === 'XYZ') { x = Number.isFinite(dest[2]) ? dest[2] : left; y = Number.isFinite(dest[3]) ? dest[3] : top; }
    else if (type === 'FitH' || type === 'FitBH') y = Number.isFinite(dest[2]) ? dest[2] : top;
    else if (type === 'FitV' || type === 'FitBV') x = Number.isFinite(dest[2]) ? dest[2] : left;
    else {
      if (dest.length < 6 || !dest.slice(2,6).every(Number.isFinite)) return null;
      const rect = viewportRectangle(viewport, dest.slice(2,6));
      return {page, offset:clamp(Math.min(rect[1],rect[3])/viewport.height)};
    }
    const point = viewport.convertToViewportPoint(x,y);
    return Number.isFinite(point[1]) ? {page, offset:clamp(point[1]/viewport.height)} : null;
  } catch { return null; }
}

export function scrollToPdfDestination(area, destination) {
  if (!area || !Number.isInteger(destination?.page) || !Number.isFinite(destination.offset)) return false;
  const sheet = area.querySelector(`[data-page="${destination.page}"]`);
  const surface = sheet?.querySelector('[data-pdf-surface]');
  if (!surface) return false;
  const rect = surface.getBoundingClientRect();
  area.scrollTo({top:Math.max(0,area.scrollTop + rect.top - area.getBoundingClientRect().top - (area.clientTop || 0) + clamp(destination.offset)*rect.height - 16),behavior:'auto'});
  return true;
}
