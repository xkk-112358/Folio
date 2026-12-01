import sys
import json
import subprocess
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mineru_convert import convert, toc_marks


class ConverterTests(unittest.TestCase):
    def test_pdf(self):
        result = convert([
            {'type': 'text', 'text': 'Any title', 'text_level': 1, 'page_idx': 0, 'bbox': [0, 0, 500, 100]},
            {'type': 'table', 'table_body': '<table><tr><td>A</td><td>B</td></tr></table>', 'table_caption': ['Table 1'], 'page_idx': 0, 'bbox': [0, 100, 1000, 500]},
            {'type': 'equation', 'text': '$$x^2$$', 'page_idx': 1, 'bbox': [0, 0, 500, 100]},
            {'type': 'list', 'sub_type': 'ref_text', 'list_items': ['[7] Full reference'], 'page_idx': 1, 'bbox': [0, 100, 500, 200]},
        ], {'pdf_info': [{'page_size': [600, 800]}, {'page_size': [600, 800]}]}, 'pdf')
        self.assertTrue(result['complete'])
        self.assertEqual(result['results']['1'][0]['rect'], [0, 0, 300, 80])
        self.assertEqual(result['results']['1'][0]['type'], 'heading')
        self.assertIn('A', result['results']['1'][2]['text'])
        self.assertEqual(result['results']['2'][0]['latex'], 'x^2')
        self.assertEqual(result['results']['2'][1]['number'], 7)

    def test_native_office_without_geometry(self):
        result = convert([{'type': 'text', 'text': '中英文'}, {'type': 'equation', 'text': '$$a=b$$'}, {'type': 'list', 'list_items': ['one', 'two']}], {'pdf_info': [{}]}, 'docx')
        self.assertEqual(result['pages'], [{'number': 1, 'logical': True}])
        self.assertEqual(len(result['results']['1']), 4)
        for block in result['results']['1']:
            self.assertNotIn('rect', block)
            self.assertNotIn('pageWidth', block)
            self.assertEqual(block['coordinatePrecision'], 'none')

    def test_toc_line_boundaries(self):
        result = convert([{'type': 'index', 'text': '目录<br>第一章 绪论 …… 1<br>第二章 研究方法 …… 12'}], {'pdf_info': [{}]}, 'docx')
        blocks = result['results']['1']
        self.assertEqual([b['text'] for b in blocks], ['目录', '第一章 绪论 …… 1', '第二章 研究方法 …… 12'])
        self.assertEqual(blocks[0]['type'], 'heading')
        self.assertEqual([b['page'] for b in blocks], [1, 1, 1])
        self.assertEqual(len({b['id'] for b in blocks}), 3)

    def test_toc_across_blocks_and_wrapped_entry(self):
        items = [{'type': 'text', 'text': text} for text in ['Contents', 'A long chapter title\ncontinued here 12', 'Methods 20', 'Normal prose ends here.\nStill the same paragraph.']]
        blocks = convert(items, {'pdf_info': [{}]}, 'docx')['results']['1']
        self.assertEqual(blocks[0]['type'], 'heading')
        self.assertEqual(blocks[1]['text'], 'A long chapter title continued here 12')
        self.assertEqual(blocks[2]['text'], 'Methods 20')
        self.assertEqual(blocks[3]['text'], items[3]['text'])

    def test_toc_marks_match_local_parser(self):
        cases = [
            ['目录', '绪论 1', '研究方法 12'],
            ['Table of contents', 'A long title', 'continued 12', 'Methods 20'],
            ['Introduction .... 1', 'Methods .... 12'],
            ['Introduction .... 1', 'Ordinary prose without directory evidence.'],
            ['We collected data in 2024', 'The experiment used 12 samples.'],
            ['Contents', 'First chapter 1', 'Normal prose ends here.', 'More prose.'],
        ]
        script = "import {tocMarks} from './paper-structure.mjs';console.log(JSON.stringify(" + json.dumps(cases) + ".map(tocMarks)))"
        actual = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script], cwd=Path(__file__).resolve().parents[1], text=True))
        expected = [toc_marks(lines) for lines in cases]
        self.assertEqual(actual, expected)
        self.assertEqual(expected[2], ['start', 'start'])
        self.assertEqual(expected[3], [None, None])
        self.assertEqual(expected[4], [None, None])

    def test_index_text_not_dropped(self):
        blocks = convert([{'type': 'index', 'text': 'A plain index without list_items'}], {'pdf_info': [{}]}, 'docx')['results']['1']
        self.assertEqual(blocks[0]['text'], 'A plain index without list_items')

    def test_invalid_output(self):
        with self.assertRaises(ValueError):
            convert([], {'pdf_info': []}, 'pdf')
        with self.assertRaises(ValueError):
            convert([{'page_idx': 4}], {'pdf_info': [{}]}, 'docx')
        with self.assertRaises(ValueError):
            convert([{'bbox': [-1, 0, 100, 100]}], {'pdf_info': [{'page_size': [600, 800]}]}, 'pdf')


if __name__ == '__main__':
    unittest.main()
