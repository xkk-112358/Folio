// Pack measured fragments in source order. measure includes the block's margins.
// A non-fitting atomic unit remains accessible in a local scroll container.
export function paginateReaderBlocks(blocks, capacity, measure) {
  const frames = []; let frame = [], used = 0;
  const flush = () => { if (frame.length) frames.push(frame); frame = []; used = 0; };
  blocks.forEach((block, index) => {
    let start = 0; const length = Math.max(1, block.length);
    if (block.keepWithNext && frame.length) {
      const next = blocks[index + 1];
      if (used + measure(index, 0, length) + (next ? measure(index + 1, 0, Math.min(next.length, 12)) : 0) > capacity) flush();
    }
    while (start < length) {
      const whole = measure(index, start, length);
      if (whole <= capacity - used + .25) {
        frame.push({index, start, end:length}); used += whole; break;
      }
      // Move ordinary intact blocks to the next frame rather than creating tiny tails.
      if (frame.length && (whole <= capacity || !block.split)) { flush(); continue; }
      let end = start;
      if (block.split) {
        let low = start + 1, high = length;
        while (low <= high) {
          const mid = Math.floor((low + high) / 2);
          if (measure(index, start, mid) <= capacity - used + .25) { end = mid; low = mid + 1; }
          else high = mid - 1;
        }
      }
      if (end === start && frame.length) { flush(); continue; }
      const overflow = end === start;
      if (overflow) end = start + 1;
      frame.push({index, start, end, overflow}); start = end;
      flush();
    }
  });
  flush(); return frames;
}

// One-pixel tracks keep each source page whole, in its original alternating column.
export function pageGridPositions(heights, gap = 24) {
  const ends = [1, 1];
  return heights.map((height, index) => {
    const column = index % 2, start = ends[column], span = Math.max(1, Math.ceil(height));
    ends[column] += span + gap;
    return {column: column + 1, start, span};
  });
}

// Choose by visual position, not DOM order: later short pages can precede tall ones.
export function visibleReaderPage(pages, top, bottom, preferred) {
  const visible = pages.filter(p => p.bottom > top && p.top < bottom);
  const atLine = visible.filter(p => p.top <= top);
  const candidates = atLine.length ? atLine.sort((a,b) => b.top-a.top) : visible.sort((a,b) => a.top-b.top);
  if (!candidates.length) return null;
  const first = candidates[0];
  return candidates.find(p => p.page === preferred && Math.abs(p.top-first.top) < 1) || first;
}

export function cropDisplayGeometry(rect, rotation = 0) {
  const sideways = rotation === 90 || rotation === 270;
  return {width: rect[sideways ? 3 : 2], height: rect[sideways ? 2 : 3]};
}

const graphic = block => ['figure', 'table'].includes(block.type);

export function normalizeReferences(paper) {
  let inReferences = false;
  const blocks = paper.blocks.map(block => {
    if (['heading', 'title'].includes(block.type)) {
      inReferences = /^(?:\d+[.\s]+)?(?:references|bibliography|参考文献)\s*$/i.test(block.text.trim());
      return block;
    }
    if (!inReferences || block.type !== 'paragraph') return block;
    const match = block.text.match(/^\s*(?:\[\s*(\d+)\s*\]|(\d+)[.)])\s+\S/);
    return match ? {...block, type:'reference', number:Number(match[1] || match[2])} : block;
  });
  const references = new Map((paper.references || []).map(block => [block.id, block]));
  for (const block of blocks) if (block.type === 'reference') references.set(block.id, block);
  return {...paper, blocks, references:[...references.values()]};
}

// Keep the source sequence and coordinates; only explicit user placement moves blocks.
export function readerBlocks(paper, crops = {}) {
  const references = new Map((paper.references || []).map(b => [b.id, b]));
  const blocks = paper.blocks.filter(b => b.type !== 'footnote').map(b => {
    if (b.type === 'reference') {
      const entry = references.get(b.id);
      return entry?.text?.length > b.text.length ? {...b, text: entry.text} : {...b};
    }
    if (!graphic(b)) return {...b};
    const override = crops[b.id];
    const rect = override?.rect ?? b.rect;
    const width = b.pageWidth ?? paper.pages.find(p => p.number === b.page)?.width;
    return {...b, rect, rotation: override?.rotation ?? b.rotation ?? 0,
      spanning: !!b.spanning || !!(width && rect?.[2] > width * .55)};
  });
  for (const block of [...blocks]) {
    const beforeId = crops[block.id]?.beforeId;
    if (!beforeId || !graphic(block)) continue;
    const anchor = blocks.find(b => b.id === beforeId && b.page === block.page && b.id !== block.id);
    if (anchor) {
      blocks.splice(blocks.indexOf(block), 1);
      blocks.splice(blocks.indexOf(anchor), 0, block);
    }
  }
  for (const caption of blocks.filter(b => b.type === 'caption')) {
    const explicit = blocks.find(b => graphic(b) && b.page === caption.page && (b.captionId === caption.id || caption.captionId === b.id));
    const index = blocks.indexOf(caption);
    const adjacent = [blocks[index - 1], blocks[index + 1]].filter(b => {
      if (!b || !graphic(b) || b.page !== caption.page || b.captionId || !b.rect || !caption.rect) return false;
      const [x,y,w,h] = b.rect, [cx,cy,cw,ch] = caption.rect;
      const overlap = Math.min(x+w,cx+cw)-Math.max(x,cx);
      const gap = Math.max(0, y-(cy+ch), cy-(y+h));
      return overlap > Math.min(w,cw)*.25 && gap <= 60;
    }).sort((a,b) => Math.abs(a.rect[1]-caption.rect[1])-Math.abs(b.rect[1]-caption.rect[1]));
    const owner = explicit || adjacent[0];
    if (owner?.spanning) caption.spanning = true;
  }
  return blocks;
}

// Rotation is a clockwise correction of the displayed PDF crop, not its coordinates.
export function cropRenderGeometry(rect, rotation = 0, targetWidth) {
  const [x,y,w,h] = rect;
  const sideways = rotation === 90 || rotation === 270;
  const displayWidth = sideways ? h : w;
  const displayHeight = sideways ? w : h;
  const scale = Math.min(targetWidth/displayWidth, Math.sqrt(6000000/(w*h)), 8192/w, 8192/h);
  const sx=x*scale, sy=y*scale, sw=w*scale, sh=h*scale;
  const transform = rotation === 90 ? [0,1,-1,0,sy+sh,-sx]
    : rotation === 180 ? [-1,0,0,-1,sx+sw,sy+sh]
    : rotation === 270 ? [0,-1,1,0,-sy,sx+sw]
    : [1,0,0,1,-sx,-sy];
  return {scale, width:Math.max(1,Math.floor(displayWidth*scale)), height:Math.max(1,Math.floor(displayHeight*scale)), transform};
}
