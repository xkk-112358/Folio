import sys
import unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from mineru_convert import convert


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

    def test_invalid_output(self):
        with self.assertRaises(ValueError):
            convert([], {'pdf_info': []}, 'pdf')
        with self.assertRaises(ValueError):
            convert([{'page_idx': 4}], {'pdf_info': [{}]}, 'docx')
        with self.assertRaises(ValueError):
            convert([{'bbox': [-1, 0, 100, 100]}], {'pdf_info': [{'page_size': [600, 800]}]}, 'pdf')


if __name__ == '__main__':
    unittest.main()
