"""Convert native MinerU content lists to the reader cache (no inference imports)."""
import html
import math
import re


def clean(value):
    # Keep native line boundaries until directory entries have been extracted.
    text = re.sub(r'<\s*br\b[^>]*>|</?\s*li\b[^>]*>', '\n', str(value or ''), flags=re.I)
    return html.unescape(re.sub(r'<[^>]+>', ' ', text)).strip()


def toc_marks(lines):
    title = re.compile(r'^(?:目\s*录|contents|table\s+of\s+contents)\s*[:：]?$', re.I)
    end = re.compile(r'\S\s+(?:\d+|[ivxlcdm]+)\s*$', re.I)
    leader = re.compile(r'(?:(?:\.\s*){2,}|…{2,}|⋯{2,}|．{2,})\s*(?:\d+|[ivxlcdm]+)\s*$', re.I)
    # Page labels remain text: they are never interpreted as PDF destinations.
    complete = [bool(end.search(s) and re.search(r'[A-Za-z\u3400-\u9fff]', s.rsplit(' ', 1)[0])) for s in lines]
    strong = [bool(leader.search(s) and re.search(r'[A-Za-z\u3400-\u9fff]', s)) for s in lines]
    complete = [a or b for a, b in zip(complete, strong)]
    marks = [None] * len(lines)
    for i in range(len(lines)):
        if strong[i] and ((i and strong[i - 1]) or (i + 1 < len(lines) and strong[i + 1])):
            marks[i] = 'start'
        if not title.fullmatch(lines[i]):
            continue
        marks[i] = 'heading'
        start = i + 1
        while start < len(lines):
            finish = start
            while finish < min(start + 3, len(lines)) and not complete[finish]:
                if title.fullmatch(lines[finish]) or re.search(r'[。！？.!?;；]$', lines[finish]):
                    break
                finish += 1
            if finish >= min(start + 3, len(lines)) or not complete[finish]:
                break
            marks[start] = 'start'
            for j in range(start + 1, finish + 1):
                marks[j] = 'continue'
            start = finish + 1
    return marks


def text_parts(lines, marks):
    parts = []
    for line, mark in zip(lines, marks):
        if mark in ('heading', 'start') or not parts or parts[-1][1] == 'heading':
            parts.append([line, mark])
        elif mark == 'continue':
            parts[-1][0] += ' ' + line
        elif parts[-1][1] == 'start':
            parts.append([line, None])
        else:
            parts[-1][0] += '\n' + line
    return parts


def convert(items, meta, kind):
    if not isinstance(items, list) or not isinstance(meta.get('pdf_info'), list):
        raise ValueError('Invalid MinerU output')
    office = kind == 'docx'
    pages = []
    for i, info in enumerate(meta['pdf_info']):
        page = {'number': i + 1}
        if office:
            page['logical'] = True
        else:
            size = info.get('page_size', [])
            if len(size) != 2 or not all(isinstance(n, (int, float)) and math.isfinite(n) and n > 0 for n in size):
                raise ValueError('Invalid PDF page size')
            page.update(width=size[0], height=size[1])
        pages.append(page)
    if not pages:
        raise ValueError('MinerU returned no pages')
    results = {str(p['number']): [] for p in pages}
    text_lines = {}
    page_lines = {}
    for index, item in enumerate(items):
        if item.get('type') in ('text', 'index', 'list', None) and not item.get('list_items'):
            lines = [s.strip() for s in clean(item.get('text', '')).splitlines() if s.strip()]
            text_lines[index] = lines
            page_lines.setdefault(item.get('page_idx', 0), []).extend((index, line) for line in lines)
    marked = {}
    for entries in page_lines.values():
        for (index, _), mark in zip(entries, toc_marks([line for _, line in entries])):
            marked.setdefault(index, []).append(mark)
    for index, item in enumerate(items):
        page_idx = item.get('page_idx', 0)
        if not isinstance(page_idx, int) or not 0 <= page_idx < len(pages):
            raise ValueError('Invalid MinerU page index')
        page = pages[page_idx]
        base = {'id': f'm-p{page["number"]}-b{index}', 'page': page['number'], 'coordinatePrecision': 'none'}
        bbox = item.get('bbox')
        if not office and bbox is not None:
            if len(bbox) != 4 or not all(isinstance(n, (int, float)) and math.isfinite(n) for n in bbox):
                raise ValueError('Invalid MinerU bbox')
            x0, y0, x1, y1 = bbox
            if not (0 <= x0 < x1 <= 1000 and 0 <= y0 < y1 <= 1000):
                raise ValueError('Invalid MinerU bbox bounds')
            rect = [x0 * page['width'] / 1000, y0 * page['height'] / 1000, (x1-x0) * page['width'] / 1000, (y1-y0) * page['height'] / 1000]
            base.update(rect=rect, pageWidth=page['width'], pageHeight=page['height'], spanning=rect[2] > page['width'] * .55, coordinatePrecision='region')
        blocks = results[str(page['number'])]
        typ = item.get('type')
        if typ in ('image', 'table', 'chart'):
            caption = clean('\n'.join(item.get(typ + '_caption', [])))
            graphic = {**base, 'type': 'table' if typ == 'table' else 'figure', 'text': clean(item.get('table_body', item.get('content', '')))}
            if caption:
                graphic['captionId'] = base['id'] + '-caption'
                caption_block = {**base, 'id': graphic['captionId'], 'type': 'caption', 'text': caption, 'captionId': graphic['id']}
                if typ == 'table':
                    blocks.append(caption_block)
            blocks.append(graphic)
            if caption and typ != 'table':
                blocks.append(caption_block)
            for n, note in enumerate(item.get(typ + '_footnote', [])):
                blocks.append({**base, 'id': base['id'] + f'-note{n}', 'type': 'paragraph', 'text': clean(note)})
        elif typ in ('list', 'index') and item.get('list_items'):
            for n, text in enumerate(item['list_items']):
                number = re.match(r'^\[(\d+)\]', text)
                block = {**base, 'id': base['id'] + f'-item{n}', 'type': 'reference' if item.get('sub_type') == 'ref_text' and number else 'paragraph', 'text': clean(text)}
                if number:
                    block['number'] = int(number[1])
                if block['type'] == 'paragraph':
                    lines = [s.strip() for s in block['text'].splitlines() if s.strip()]
                    parts = text_parts(lines, toc_marks(lines))
                    for part, (content, mark) in enumerate(parts):
                        blocks.append({**block, 'id': block['id'] + (f'-part{part}' if part else ''), 'text': content, **({'type': 'heading', 'level': 1} if mark == 'heading' else {})})
                else:
                    blocks.append(block)
        elif typ == 'equation':
            text = item.get('text', '')
            blocks.append({**base, 'type': 'equation', 'text': text, 'latex': re.sub(r'^\s*\$\$|\$\$\s*$', '', text).strip()})
        else:
            block = {**base, 'type': 'paragraph', 'text': clean(item.get('text', ''))}
            if item.get('text_level'):
                block.update(type='heading', level=item['text_level'])
            lines = text_lines.get(index, [block['text']])
            parts = text_parts(lines, marked.get(index, [None] * len(lines)))
            for part, (content, mark) in enumerate(parts):
                blocks.append({**block, 'id': block['id'] + (f'-part{part}' if part else ''), 'text': content, **({'type': 'heading', 'level': 1} if mark == 'heading' else {})})
    return {'source': 'mineru', 'complete': True, 'pages': pages, 'results': results}
