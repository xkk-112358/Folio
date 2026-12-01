import { readFile } from 'node:fs/promises';
import { getDocument, Util, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

const clean = text => text.normalize('NFKC').replace(/\u00ad/g, '').replace(/\s+/g, ' ').trim();
function joinText(a, b) {
  // Preserve explicit compound hyphens, but repair ordinary wrapped words.
  if (/[A-Za-z]{2,}-$/.test(a) && /^[a-z]/.test(b) && !/\b(?:end|state|out|in|well|real|large|stand|to|of)-$/.test(a)) return a.slice(0, -1) + b;
  return a + (a.endsWith('-') ? '' : ' ') + b;
}
function bounds(items, width, height) {
  const x = Math.max(0, Math.min(...items.map(i => i.x)) - 2);
  const y = Math.max(0, Math.min(...items.map(i => i.top)) - 2);
  const right = Math.min(width, Math.max(...items.map(i => i.x + i.w)) + 2);
  const bottom = Math.min(height, Math.max(...items.map(i => i.bottom)) + 2);
  return [x, y, Math.max(0, right - x), Math.max(0, bottom - y)];
}
function linesOf(items, bodySize) {
  const lines = [];
  // Establish normal baselines first; then attach scripts to the nearest line.
  for (const item of [...items].sort((a, b) => b.size - a.size || a.y - b.y || a.x - b.x)) {
    const tolerance = item.size < bodySize * .8 ? bodySize * .58 : 1.8;
    const line = lines.filter(l => Math.abs(l.y - item.y) <= tolerance).sort((a, b) => Math.abs(a.y - item.y) - Math.abs(b.y - item.y))[0];
    if (line) line.items.push(item);
    else lines.push({ y: item.y, items: [item] });
  }
  return lines.sort((a, b) => a.y - b.y).map(line => {
    line.items.sort((a, b) => a.x - b.x);
    line.size = Math.max(...line.items.map(i => i.size));
    line.x = Math.min(...line.items.map(i => i.x));
    line.right = Math.max(...line.items.map(i => i.x + i.w));
    line.text = clean(line.items.map((i, n, all) => (n && i.x - (all[n - 1].x + all[n - 1].w) > Math.min(i.size, all[n - 1].size) * .16 ? ' ' : '') + i.text).join(''));
    return line;
  });
}
// Conservative, page/column-local evidence. Printed page labels stay in text.
export function tocMarks(lines) {
  const title = /^(?:目\s*录|contents|table\s+of\s+contents)\s*[:：]?$/i;
  const complete = lines.map(s => /\S\s+(?:\d+|[ivxlcdm]+)\s*$/i.test(s) && /[A-Za-z\p{Script=Han}]/u.test(s.replace(/\s+\S+$/, '')));
  const strong = lines.map(s => /(?:(?:\.\s*){2,}|…{2,}|⋯{2,}|．{2,})\s*(?:\d+|[ivxlcdm]+)\s*$/i.test(s) && /[A-Za-z\p{Script=Han}]/u.test(s));
  const marks = lines.map(() => null);
  for (let i = 0; i < lines.length; i++) {
    if (strong[i] && (strong[i - 1] || strong[i + 1])) marks[i] = 'start';
    if (!title.test(lines[i])) continue;
    marks[i] = 'heading';
    let start = i + 1;
    while (start < lines.length) {
      let finish = start;
      while (finish < Math.min(start + 3, lines.length) && !complete[finish] && !strong[finish]) {
        if (title.test(lines[finish]) || /[。！？.!?;；]$/.test(lines[finish])) break;
        finish++;
      }
      if (finish >= Math.min(start + 3, lines.length) || !(complete[finish] || strong[finish])) break;
      marks[start] = 'start';
      for (let j = start + 1; j <= finish; j++) marks[j] = 'continue';
      start = finish + 1;
    }
  }
  return marks;
}

function heading(line, bodySize) {
  if (line.size < bodySize * 1.16 || line.text.length > 130 || !/[A-Za-z\p{Script=Han}]{3}/u.test(line.text)) return null;
  const numbered = line.text.match(/^(\d+(?:\.\d+)*|[A-Z])\.?\s+[A-Za-z\p{Script=Han}]/u);
  if (numbered) return numbered[1].split('.').length;
  if (/^[A-Z][A-Z\s&:–-]+$/.test(line.text) || /^(abstract|keywords|acknowledg\w*|references|bibliography|appendix)\b/i.test(line.text)) return 1;
  return null;
}
function mathLine(line, bodySize) {
  const words = line.text.match(/[A-Za-z]{3,}/g) || [];
  const symbols = (line.text.match(/[=∑∏∫√≤≥∈∂∞λΩφσθ{}]/g) || []).length;
  const prose = line.items.some(i => /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(i.text));
  return !prose && ((symbols > 0 && words.length <= 3) || (line.items.length >= 5 && words.length <= 1) || words.length === 0);
}
function blockRuns(lines, noteNumbers, bodySize) {
  const runs = [];
  for (const line of lines) {
    let previous;
    for (const item of line.items) {
      const gap = previous ? item.x - previous.x - previous.w : 0;
      const before = previous ? (gap > Math.min(item.size, previous.size) * .16 ? ' ' : '') : (runs.length ? '\n' : '');
      const number = Number(item.text);
      const proseBefore = previous && /[A-Za-z]{2,}|\]/.test(previous.text) && previous.size >= bodySize * .85;
      const marker = /^\d{1,2}$/.test(item.text) && noteNumbers.has(number) && item.size < bodySize * .8 && line.y - item.y > 2 && proseBefore && gap < bodySize;
      if (marker) runs.push({ text: item.text, noteNumber: number });
      else {
        const last = runs.at(-1);
        if (last && !last.noteNumber) last.text += before + item.text;
        else runs.push({ text: before + item.text });
      }
      previous = item;
    }
  }
  for (const run of runs) run.text = run.text.split('\n').reduce((a, b) => a ? joinText(a, b) : b, '').replace(/\s+/g, ' ').normalize('NFKC');
  return runs;
}

const captionStart = /^(Figure|Fig\.|Table|图|表)\s*(\d+)\s*[.:：]?/i;
const union = rs => [Math.min(...rs.map(r => r[0])), Math.min(...rs.map(r => r[1])), Math.max(...rs.map(r => r[2])), Math.max(...rs.map(r => r[3]))];
const overlapsX = (a, b) => Math.min(a[2], b[2]) - Math.max(a[0], b[0]);
const inside = (i, r) => i.x >= r[0] - 1 && i.x + i.w <= r[2] + 1 && i.top >= r[1] - 2 && i.bottom <= r[3] + 2;

// PDF.js 6 paths carry [paintOp, [packedPath], minMax]. Images occupy
// the unit square, regardless of their intrinsic pixel dimensions.
function graphicsOf(operators, viewport) {
  let ctm = [1, 0, 0, 1, 0, 0], clip = [0, 0, viewport.width, viewport.height];
  const stack = [], shapes = [];
  const transformBox = box => {
    const m = Util.transform(viewport.transform, ctm);
    const points = [[box[0], box[1]], [box[2], box[1]], [box[0], box[3]], [box[2], box[3]]].map(p => { Util.applyTransform(p, m); return p; });
    return [Math.min(...points.map(p => p[0])), Math.min(...points.map(p => p[1])), Math.max(...points.map(p => p[0])), Math.max(...points.map(p => p[1]))];
  };
  const add = (box, kind) => {
    if (!box || !Array.from(box).every(Number.isFinite)) return;
    const b = transformBox(box), r = [Math.max(b[0], clip[0]), Math.max(b[1], clip[1]), Math.min(b[2], clip[2]), Math.min(b[3], clip[3])];
    if (r[2] >= r[0] && r[3] >= r[1] && (r[2] - r[0] > 1 || r[3] - r[1] > 1)) shapes.push({r, kind});
  };
  for (let n = 0; n < operators.fnArray.length; n++) {
    const op = operators.fnArray[n], a = operators.argsArray[n];
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) {
      stack.push({ctm: [...ctm], clip: [...clip]});
      if (op === OPS.paintFormXObjectBegin) {
        if (a[0]) ctm = Util.transform(ctm, a[0]);
        if (a[1]) { const b = transformBox(a[1]); clip = [Math.max(clip[0], b[0]), Math.max(clip[1], b[1]), Math.min(clip[2], b[2]), Math.min(clip[3], b[3])]; }
      }
    } else if (op === OPS.restore || op === OPS.paintFormXObjectEnd) {
      const saved = stack.pop(); if (saved) ({ctm, clip} = saved);
    } else if (op === OPS.transform) ctm = Util.transform(ctm, a);
    else if (op === OPS.constructPath && a[0] !== OPS.endPath) add(a[2], 'path');
    else if ([OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].includes(op)) add([0, 0, 1, 1], 'image');
    else if (op === OPS.paintImageXObjectRepeat) {
      const saved = ctm;
      for (let j = 0; j < a[3].length; j += 2) { ctm = Util.transform(saved, [a[1], 0, 0, a[2], a[3][j], a[3][j + 1]]); add([0, 0, 1, 1], 'image'); }
      ctm = saved;
    }
  }
  return shapes;
}

function insertGraphics(result, pages, sources) {
  for (const page of pages) {
    const {number, width, height, items, bodySize, shapes, twoColumns} = page;
    const original = result.blocks.filter(b => b.page === number);
    const captions = items.filter(i => /^(Figure|Fig\.|Table|图|表)(?:\s|$)/i.test(i.text.trim())).map(i => {
      const owner = original.find(b => b.type === 'caption' && sources.get(b)?.includes(i));
      const peers = items.filter(j => Math.abs(j.y - i.y) < 1 && j.x >= i.x && j.x < i.x + 260).sort((a, b) => a.x - b.x);
      const match = clean(peers.map(j => j.text).join(' ')).match(captionStart);
      if (!owner || !match) return null;
      const full = i.w > width * .55 || /table|表/i.test(match[1]) && i.x > width * .2 && i.x < width / 2 && i.w > width * .35;
      const left = full || !twoColumns || i.x < width / 2;
      return {item: i, owner, label: match[0].replace(/[.:：]$/, ''), type: /table|表/i.test(match[1]) ? 'table' : 'figure', lane: full || !twoColumns ? [0, 0, width, height] : left ? [0, 0, width / 2, height] : [width / 2, 0, width, height]};
    }).filter(Boolean);
    const crops = [];
    for (const cap of [...captions].sort((a, b) => (a.type === 'table' ? 0 : 1) - (b.type === 'table' ? 0 : 1))) {
      const cy = cap.item.top;
      let candidates = shapes.filter(s => overlapsX(s.r, cap.lane) >= (s.r[2] - s.r[0]) * .85 && s.r[2] - s.r[0] < width * .94 && s.r[3] - s.r[1] < height * .65);
      if (cap.type === 'figure') {
        // The nearest caption in this lane owns the graphics above it.
        const prior = captions.filter(c => c !== cap && c.item.top < cy && overlapsX(c.lane, cap.lane) > 10);
        const floor = Math.max(0, ...prior.map(c => c.item.bottom));
        candidates = candidates.filter(s => s.r[3] <= cy + 4 && s.r[1] >= floor && cy - s.r[3] < 250);
        // Body text between an earlier drawing and this caption is a boundary.
        const barriers = items.filter(i => i.text.length > 65 && i.size >= bodySize * .9 && i.bottom < cy - 8 && overlapsX([i.x, i.top, i.x + i.w, i.bottom], cap.lane) > i.w * .85);
        const tableBottoms = crops.filter(c => c.type === 'table' && c.region[3] < cy && overlapsX(c.region, cap.lane) > 20).map(c => c.region[3]);
        const boundary = Math.max(floor, ...barriers.map(i => i.bottom), ...tableBottoms);
        candidates = candidates.filter(s => s.r[1] > boundary + (tableBottoms.length ? 2 : -2));
        const seed = candidates.filter(s => s.r[2] - s.r[0] > 25 || s.r[3] - s.r[1] > 25).sort((a, b) => b.r[3] - a.r[3])[0];
        if (!seed || cy - seed.r[3] > 65) continue;
        let region = seed.r, selected = [seed];
        for (let pass = 0; pass < 8; pass++) {
          const more = candidates.filter(s => !selected.includes(s) && s.r[0] <= region[2] + 16 && s.r[2] >= region[0] - 16 && s.r[1] <= region[3] + 16 && s.r[3] >= region[1] - 16);
          if (!more.length) break;
          selected.push(...more); region = union(selected.map(s => s.r));
        }
        // Include short axis/legend labels around the painted bounds, never prose.
        const labels = items.filter(i => i.text.length < 45 && i.x >= region[0] - 28 && i.x + i.w <= region[2] + 28 && i.top >= region[1] - 12 && i.bottom < cy && i.bottom <= region[3] + 18);
        if (labels.length) region = union([region, ...labels.map(i => [i.x, i.top, i.x + i.w, i.bottom])]);
        crops.push({...cap, region, evidence: selected.some(s => s.kind === 'image') ? 'image' : 'paths'});
      } else {
        // Require aligned horizontal rules and several text rows: a caption
        // alone is not evidence for a table rectangle.
        const rules = candidates.filter(s => s.kind === 'path' && s.r[2] - s.r[0] > 65 && s.r[3] - s.r[1] < 3 && s.r[1] > cap.item.bottom && s.r[1] < cy + 210).sort((a, b) => a.r[1] - b.r[1]);
        const first = rules[0];
        if (!first || first.r[1] - cap.item.bottom > 45) continue;
        const aligned = rules.filter(s => Math.abs(s.r[0] - first.r[0]) < 5 && Math.abs(s.r[2] - first.r[2]) < 5);
        if (aligned.length < 2) continue;
        const region = union(aligned.map(s => s.r));
        const cells = items.filter(i => inside(i, region));
        if (linesOf(cells, bodySize).length < 3 || cells.length < 6) continue;
        crops.push({...cap, region, evidence: 'table-rules'});
      }
    }
    const accepted = crops.filter(c => {
      const r = c.region;
      if (r[2] - r[0] < 40 || r[3] - r[1] < 20 || (r[2] - r[0]) * (r[3] - r[1]) > width * height * .45) return false;
      // Reject any figure region containing sustained body prose.
      return c.type === 'table' || !items.some(i => inside(i, r) && i.text.length > 85 && i.size >= bodySize * .9);
    });
    for (const c of accepted) {
      const r = c.region;
      c.rect = [Math.max(0, r[0] - 2), Math.max(0, r[1] - 2), Math.min(width, r[2] + 2) - Math.max(0, r[0] - 2), Math.min(height, r[3] + 2) - Math.max(0, r[1] - 2)];
    }
    const rebuilt = [];
    for (const b of original) {
      const source = sources.get(b);
      const remaining = source?.filter(i => !accepted.some(c => inside(i, c.region)));
      if (source && remaining.length !== source.length) {
        if (!remaining.length) continue;
        const lines = linesOf(remaining, bodySize);
        b.text = lines.map(l => l.text).reduce(joinText, '').trim();
        b.rect = bounds(remaining, width, height);
        if (b.runs) b.runs = blockRuns(lines, new Set(result.footnotes.filter(n => n.page === number).map(n => n.number)), bodySize);
      }
      const starts = captions.filter(c => c.owner === b).sort((a, z) => source.indexOf(a.item) - source.indexOf(z.item));
      if (starts.length > 1) {
        const kept = remaining || source;
        for (let n = 0; n < starts.length; n++) {
          const from = kept.indexOf(starts[n].item), to = n + 1 < starts.length ? kept.indexOf(starts[n + 1].item) : kept.length;
          const part = kept.slice(from, to);
          if (!part.length) continue;
          const split = {...b, id: n ? `${b.id}-caption-${n + 1}` : b.id, text: linesOf(part, bodySize).map(l => l.text).reduce(joinText, '').trim(), rect: bounds(part, width, height)};
          rebuilt.push(split);
          starts[n].owner = split;
        }
      } else rebuilt.push(b);
    }
    for (const c of accepted) {
      const matchingCaption = captions.find(cap => cap.item === c.item);
      c.owner = matchingCaption?.owner || c.owner;
      const block = {id: `p${number}-${c.type}-${c.label.match(/\d+/)?.[0]}`, type: c.type, text: c.label, captionId: c.owner?.id, page: number, rect: c.rect, pageWidth: width, pageHeight: height, evidence: c.evidence, spanning: c.rect[2] > width * .55};
      const index = rebuilt.findIndex(b => b.id === c.owner?.id);
      rebuilt.splice(index < 0 ? rebuilt.length : index + (c.type === 'table' ? 1 : 0), 0, block);
    }
    // Full-width material creates horizontal reading bands; within each band
    // keep the original column order and place crops beside their captions.
    const spans = accepted.filter(c => c.rect[2] > width * .55).sort((a, b) => a.rect[1] - b.rect[1]);
    for (const span of spans.reverse()) {
      const related = rebuilt.filter(b => b.id === span.owner?.id || b.type === span.type && b.text === span.label);
      for (const b of related) rebuilt.splice(rebuilt.indexOf(b), 1);
      const index = rebuilt.findIndex(b => b.rect[1] > span.rect[1]);
      rebuilt.splice(index < 0 ? rebuilt.length : index, 0, ...related);
    }
    const start = result.blocks.findIndex(b => b.page === number);
    result.blocks.splice(start, original.length, ...rebuilt);
  }
}

function insertAlgorithms(result, pages, sources) {
  const titlePattern = /^(?:Algorithm\s+|算法\s*)(\d+)(?=\s|[:：.]|$)/i;
  const boxOf = b => [b.rect[0], b.rect[1], b.rect[0] + b.rect[2], b.rect[1] + b.rect[3]];
  const intersects = (a, b) => overlapsX(a, b) > 0 && Math.min(a[3], b[3]) > Math.max(a[1], b[1]);
  for (const {number, width, height, items, bodySize, shapes, twoColumns} of pages) {
    const original = result.blocks.filter(b => b.page === number);
    const lanes = twoColumns ? [[0, width / 2], [width / 2, width]] : [[0, width]];
    const crops = [];
    for (const [left, right] of lanes) {
      const laneItems = items.filter(i => i.x >= left && i.x < right);
      const lines = linesOf(laneItems, bodySize);
      const rules = shapes.filter(s => s.kind === 'path' && s.r[0] >= left - 1 && s.r[2] <= right + 1 && s.r[2] - s.r[0] > bodySize * 8 && s.r[3] - s.r[1] < 3).sort((a, b) => a.r[1] - b.r[1]);
      for (const title of lines) {
        const match = title.text.match(titlePattern);
        if (!match) continue;
        const top = Math.min(...title.items.map(i => i.top)), bottom = Math.max(...title.items.map(i => i.bottom));
        const first = rules.filter(s => s.r[1] <= top && top - s.r[1] < bodySize && Math.abs(title.x - s.r[0]) < bodySize).at(-1);
        if (!first) continue;
        const aligned = rules.filter(s => s.r[1] > first.r[1] && Math.abs(s.r[0] - first.r[0]) < 3 && Math.abs(s.r[2] - first.r[2]) < 3);
        const divider = aligned[0], last = aligned[1];
        // A title between close rules, followed by a closed, populated body,
        // distinguishes an algorithm heading from a prose mention.
        if (!divider || !last || divider.r[1] < bottom - 1 || divider.r[1] - bottom > bodySize || last.r[1] - divider.r[1] < bodySize * 2) continue;
        const members = laneItems.filter(i => i.x >= first.r[0] - 1 && i.top >= first.r[1] - 1 && i.bottom <= last.r[3] + 1);
        const bodyLines = linesOf(members.filter(i => i.top > divider.r[3]), bodySize);
        if (bodyLines.length < 3 || bodyLines.some(l => titlePattern.test(l.text))) continue;
        // Include text overhanging a rule, while keeping the complete ruled frame.
        const region = union([first.r, last.r, ...members.map(i => [i.x, i.top, i.x + i.w, i.bottom])]);
        const rect = [Math.max(0, region[0] - 2), Math.max(0, region[1] - 2), Math.min(width, region[2] + 2) - Math.max(0, region[0] - 2), Math.min(height, region[3] + 2) - Math.max(0, region[1] - 2)];
        const block = {id: `p${number}-algorithm-${match[1]}`, type: 'figure', kind: 'algorithm', text: `Algorithm ${match[1]}`, page: number, rect, pageWidth: width, pageHeight: height, evidence: 'algorithm-rules'};
        if (original.some(b => ['figure', 'table'].includes(b.type) && intersects(boxOf(b), boxOf(block))) || crops.some(c => intersects(boxOf(c.block), boxOf(block)))) continue;
        if (!original.some(b => sources.get(b)?.some(i => members.includes(i)))) continue;
        crops.push({block, members: new Set(members)});
      }
    }
    if (!crops.length) continue;
    const rebuilt = [], inserted = new Set();
    for (const b of original) {
      const source = sources.get(b);
      const hit = crops.filter(c => source?.some(i => c.members.has(i)));
      if (!hit.length) { rebuilt.push(b); continue; }
      const remaining = source.filter(i => !hit.some(c => c.members.has(i)));
      // Insert at the original title position without renumbering outside blocks.
      const before = hit.filter(c => !inserted.has(c) && (!remaining.length || c.block.rect[1] <= Math.min(...remaining.map(i => i.top))));
      for (const c of before) { rebuilt.push(c.block); inserted.add(c); }
      if (remaining.length) {
        const lines = linesOf(remaining, bodySize);
        b.text = lines.map(l => l.text).reduce(joinText, '').trim();
        b.rect = bounds(remaining, width, height);
        if (b.runs) b.runs = blockRuns(lines, new Set(result.footnotes.filter(n => n.page === number).map(n => n.number)), bodySize);
        sources.set(b, remaining);
        rebuilt.push(b);
      }
      for (const c of hit) if (!inserted.has(c)) { rebuilt.push(c.block); inserted.add(c); }
    }
    const start = result.blocks.findIndex(b => b.page === number);
    result.blocks.splice(start, original.length, ...rebuilt);
  }
}

/** Text-layer heuristics, not OCR. Coordinates are scale-1 PDF.js viewport pixels. */
export async function parsePaper(filePath) {
  const task = getDocument({ data: new Uint8Array(await readFile(filePath)), isEvalSupported: false });
  const result = { blocks: [], outline: [], footnotes: [], references: [] };
  const pages = [], sources = new Map();
  let referenceMode = false;
  let lastReference;
  try {
    const pdf = await task.promise;
    for (let number = 1; number <= pdf.numPages; number++) {
      const page = await pdf.getPage(number);
      const viewport = page.getViewport({ scale: 1 });
      const { width, height } = viewport;
      const content = await page.getTextContent();
      const operators = await page.getOperatorList();
      const shapes = graphicsOf(operators, viewport);
      const items = content.items.filter(i => i.str?.trim() && Math.abs(i.transform[1]) < Math.abs(i.transform[0]) * .2).map(i => {
        const t = Util.transform(viewport.transform, i.transform);
        const size = Math.hypot(t[2], t[3]);
        const style = content.styles[i.fontName] || {};
        const ascent = style.ascent ?? .85, descent = style.descent ?? -.2;
        return { text: i.str, x: t[4], y: t[5], size, w: i.width, top: t[5] - size * ascent, bottom: t[5] - size * descent, font: i.fontName };
      });
      if (!items.length) { page.cleanup(); continue; }
      const sizes = new Map();
      for (const i of items) { const s = Math.round(i.size); sizes.set(s, (sizes.get(s) || 0) + i.text.length); }
      const bodySize = [...sizes].sort((a, b) => b[1] - a[1])[0][0] || 9;
      const mid = width / 2;
      const leftLong = items.filter(i => i.text.length > 35 && i.x < mid && i.x + i.w < mid + 5);
      const rightLong = items.filter(i => i.text.length > 35 && i.x > mid);
      const twoColumns = leftLong.length >= 4 && rightLong.length >= 4;
      pages.push({number, width, height, items, bodySize, shapes, twoColumns});
      let frontEnd = 0;
      if (number === 1) {
        const title = items.filter(i => i.size >= bodySize * 1.65 && i.y < height * .25);
        if (title.length) {
          const below = items.filter(i => i.y > Math.max(...title.map(t => t.y)) && i.y < height * .36).sort((a, b) => a.y - b.y);
          frontEnd = Math.max(...title.map(t => t.y)) + bodySize;
          for (const i of below) { if (i.y - frontEnd > bodySize * 3) break; frontEnd = Math.max(frontEnd, i.y); }
          // Names may be separated from the title by more than three body lines.
          const authorItems = below.filter(i => i.size >= bodySize * 1.05 && !heading({ ...i, text: clean(i.text) }, bodySize));
          if (authorItems.length) frontEnd = Math.max(frontEnd, ...authorItems.map(i => i.y));
        }
      }
      const front = items.filter(i => frontEnd && i.y <= frontEnd + 1);
      const rest = items.filter(i => !front.includes(i));
      const columns = twoColumns ? [rest.filter(i => i.x < mid), rest.filter(i => i.x >= mid)] : [rest];
      const groups = [front, ...columns].filter(g => g.length).map(g => linesOf(g, bodySize));
      const noteNumbers = new Set();
      for (const lines of groups) {
        const left = Math.min(...lines.filter(l => l.text.length > 20).map(l => l.x));
        for (const l of lines) {
          const first = l.items[0];
          if (l.y > height * .7 && Math.abs(first.x - left) < bodySize * .8 && /^\d{1,2}$/.test(first.text) && first.size < bodySize * .8 && l.y - first.y > 2 && l.items.some(i => i.text.length > 20 && i.size >= bodySize * .85)) {
            l.noteNumber = Number(first.text); noteNumbers.add(l.noteNumber);
          }
        }
      }
      function emit(type, lines, extra = {}) {
        const text = lines.map(l => l.text).reduce(joinText, ' ').trim();
        if (!text) return;
        const block = { id: `p${number}-b${result.blocks.length + 1}`, type, text, page: number, rect: bounds(lines.flatMap(l => l.items), width, height), pageWidth: width, pageHeight: height, ...extra };
        if (type === 'authors') {
          const first = lines[0].items.filter(i => i.text.trim());
          const centers = first.map(i => i.x + i.w / 2);
          block.authors = first.map(i => ({ name: clean(i.text), affiliations: [], email: '' }));
          for (const line of lines.slice(1)) for (const item of line.items) {
            const center = item.x + item.w / 2;
            const index = centers.reduce((best, c, j) => Math.abs(c - center) < Math.abs(centers[best] - center) ? j : best, 0);
            const author = block.authors[index];
            if (!author) continue;
            if (item.text.includes('@')) author.email = clean(item.text);
            else author.affiliations.push(clean(item.text));
          }
        }
        if (type === 'paragraph') {
          const runs = blockRuns(lines, noteNumbers, bodySize);
          if (runs.some(r => r.noteNumber)) { block.runs = runs; block.text = runs.map(r => r.text).join('').trim(); }
        }
        sources.set(block, lines.flatMap(l => l.items));
        result.blocks.push(block);
        if (type === 'heading' || type === 'title' || type === 'authors') result.outline.push({ id: block.id, text: block.text, type, level: block.level ?? 0, page: number });
        if (type === 'footnote') {
          block.text = block.text.replace(/^\d+\s*/, '');
          result.footnotes.push({ id: block.id, number: block.number, text: block.text, page: number });
        }
        if (type === 'reference') {
          block.text = block.text.replace(/^\[\d+\]\s*/, '');
          lastReference = { id: block.id, number: block.number, text: block.text, page: number };
          result.references.push(lastReference);
        }
        return block;
      }
      for (const lines of groups) {
        const directory = tocMarks(lines.map(l => l.text));
        let pending = [], type = 'paragraph', extra = {};
        const columnLeft = Math.min(...lines.filter(l => l.text.length > 30).map(l => l.x));
        const flush = () => { if (pending.length) emit(type, pending, extra); pending = []; extra = {}; };
        for (let index = 0; index < lines.length; index++) {
          const line = lines[index], prev = pending.at(-1);
          const level = heading(line, bodySize);
          const ref = line.text.match(/^\[(\d+)\]\s*/);
          let nextType = 'paragraph', nextExtra = {};
          if (directory[index] === 'heading') { nextType = 'heading'; nextExtra.level = 1; }
          else if (directory[index]) nextType = 'paragraph';
          else if (front.length && line.items.every(i => front.includes(i))) nextType = line.size >= bodySize * 1.65 ? 'title' : 'authors';
          else if (line.noteNumber) { nextType = 'footnote'; nextExtra.number = line.noteNumber; }
          else if (level) { nextType = 'heading'; nextExtra.level = level; }
          else if (referenceMode && ref) { nextType = 'reference'; nextExtra.number = Number(ref[1]); }
          else if (referenceMode && (type === 'reference' || lastReference)) nextType = 'reference';
          else if (/^(?:Figure|Fig\.|Table)\s+\d+[.:]/i.test(line.text)) nextType = 'caption';
          else if (prev && ['footnote', 'caption'].includes(type) && line.y - prev.y < bodySize * 1.5 && Math.abs(line.size - prev.size) < 1) nextType = type;
          else if (mathLine(line, bodySize)) nextType = 'equation';
          const gap = prev ? line.y - prev.y : 0;
          const indented = line.x > columnLeft + bodySize * .65 && line.x < columnLeft + bodySize * 2 && prev && prev.x < line.x - bodySize * .5;
          const split = directory[index] === 'start' || directory[index] === 'heading' || (directory[index - 1] && !directory[index]) || (directory[index] !== 'continue' && (nextType !== type || line.noteNumber || (referenceMode && ref) || (nextType === 'heading' && (nextExtra.level !== extra.level || /^\d/.test(line.text))) || (nextType === 'paragraph' && (gap > bodySize * 1.65 || indented)) || (nextType === 'equation' && gap > bodySize * 3)));
          if (split) flush();
          if (!pending.length) { type = nextType; extra = nextExtra; }
          if (nextType === 'heading') {
            referenceMode = /\b(references|bibliography)\b/i.test(line.text);
          }
          // Continue an entry across a column/page without inventing another number.
          if (nextType === 'reference' && !ref && !pending.length && lastReference) {
            lastReference.text = joinText(lastReference.text, line.text);
            const source = result.blocks.find(b => b.id === lastReference.id);
            source.text = lastReference.text;
            continue;
          }
          pending.push(line);
        }
        flush();
      }
      page.cleanup();
    }
    insertGraphics(result, pages, sources);
    insertAlgorithms(result, pages, sources);
    result.pages = pages.map(({number, width, height}) => ({number, width, height}));
    return result;
  } finally {
    await task.destroy();
  }
}
