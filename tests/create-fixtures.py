from pathlib import Path
from zipfile import ZipFile
root = Path(__file__).parent / 'fixtures'
with ZipFile(root / '双语阅读测试.docx', 'w') as z:
    z.writestr('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>')
    z.writestr('_rels/.rels', '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    z.writestr('word/document.xml', '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>双语文献解析测试</w:t></w:r></w:p><w:p><w:r><w:t>Transformer models use attention mechanisms. 本文测试中英文提取与笔记持久化。</w:t></w:r></w:p><w:p><w:r><w:t>研究方法：对比实验。主要结论：这只是测试资料，不是真实研究。</w:t></w:r></w:p></w:body></w:document>')
stream = b'BT /F1 24 Tf 60 740 Td (Folio PDF Reading Test) Tj 0 -50 Td /F1 12 Tf (Attention mechanisms connect research ideas.) Tj 0 -30 Td (This is a test fixture, not a research publication.) Tj ET'
objects = [b'<< /Type /Catalog /Pages 2 0 R >>', b'<< /Type /Pages /Kids [3 0 R] /Count 1 >>', b'<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>', b'<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>', b'<< /Length '+str(len(stream)).encode()+b' >>\nstream\n'+stream+b'\nendstream']
pdf = b'%PDF-1.4\n'; offsets = [0]
for i, obj in enumerate(objects, 1):
    offsets.append(len(pdf)); pdf += str(i).encode()+b' 0 obj\n'+obj+b'\nendobj\n'
xref=len(pdf); pdf+=b'xref\n0 6\n0000000000 65535 f \n'
for off in offsets[1:]: pdf+=f'{off:010d} 00000 n \n'.encode()
pdf+=b'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+str(xref).encode()+b'\n%%EOF'
(root/'reading-test.pdf').write_bytes(pdf)
(root/'invalid.pdf').write_text('not a valid PDF',encoding='utf-8')
print('Created PDF, DOCX and invalid-file fixtures')
