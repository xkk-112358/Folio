"""Convert native MinerU content lists to the reader cache (no inference imports)."""
import html
import math
import re


def clean(value):
    return html.unescape(re.sub(r'<[^>]+>', ' ', str(value or ''))).strip()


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
        elif typ in ('list', 'index'):
            for n, text in enumerate(item.get('list_items', [])):
                number = re.match(r'^\[(\d+)\]', text)
                block = {**base, 'id': base['id'] + f'-item{n}', 'type': 'reference' if item.get('sub_type') == 'ref_text' and number else 'paragraph', 'text': clean(text)}
                if number:
                    block['number'] = int(number[1])
                blocks.append(block)
        elif typ == 'equation':
            text = item.get('text', '')
            blocks.append({**base, 'type': 'equation', 'text': text, 'latex': re.sub(r'^\s*\$\$|\$\$\s*$', '', text).strip()})
        else:
            block = {**base, 'type': 'paragraph', 'text': clean(item.get('text', ''))}
            if item.get('text_level'):
                block.update(type='heading', level=item['text_level'])
            blocks.append(block)
    return {'source': 'mineru', 'complete': True, 'pages': pages, 'results': results}
