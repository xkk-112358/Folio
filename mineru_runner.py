"""Local native PDF/DOCX parsing. Arguments: original, isolated work directory."""
import json
import os
from pathlib import Path
import shutil
import sys
import threading


def watch_parent():
    if sys.platform == 'win32':
        import ctypes
        from ctypes import wintypes
        kernel = ctypes.WinDLL('kernel32', use_last_error=True)
        kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
        kernel.OpenProcess.restype = wintypes.HANDLE
        kernel.WaitForSingleObject.argtypes = [wintypes.HANDLE, wintypes.DWORD]
        kernel.CloseHandle.argtypes = [wintypes.HANDLE]
        handle = kernel.OpenProcess(0x00100000, False, int(os.environ['FOLIO_MINERU_PARENT_PID']))
        if not handle:
            os._exit(1)
        kernel.WaitForSingleObject(handle, 0xFFFFFFFF)
        kernel.CloseHandle(handle)
    else:
        sys.stdin.buffer.read()
    os._exit(1)

from mineru_convert import convert


def emit_progress(stage, label):
    print('FOLIO_PROGRESS ' + json.dumps({'stage': stage, 'label': label}, ensure_ascii=False), flush=True)


def main():
    if os.environ.get('FOLIO_MINERU_PARENT_PID'):
        threading.Thread(target=watch_parent, daemon=True).start()
    emit_progress('initialization', '正在初始化 MinerU')
    source, work = map(Path, sys.argv[1:3])
    work.mkdir(parents=True, exist_ok=True)
    os.environ.setdefault('MINERU_MODEL_SOURCE', 'modelscope')
    # Copy the bundled FastText model to an ASCII path; no fixed user/title/id.
    import fast_langdetect.ft_detect.infer as language_model
    model_dir = Path(os.environ.get('FOLIO_MINERU_MODEL_DIR', str(Path(__file__).resolve().parent / '.mineru-models')))
    if not str(model_dir).isascii():
        raise ValueError('Set FOLIO_MINERU_MODEL_DIR to a writable ASCII path')
    model_dir.mkdir(parents=True, exist_ok=True)
    target = model_dir / 'lid.176.ftz'
    if not target.exists():
        temporary = target.with_suffix('.tmp')
        shutil.copyfile(language_model.LOCAL_SMALL_MODEL_PATH, temporary)
        temporary.replace(target)
    language_model.LOCAL_SMALL_MODEL_PATH = target
    import torch
    if not torch.cuda.is_available():
        raise RuntimeError('GPU 解析需要可用的 CUDA，请检查 NVIDIA 驱动及 PyTorch CUDA 环境')
    os.environ['MINERU_DEVICE_MODE'] = 'cuda'
    device_name = torch.cuda.get_device_name(0)
    emit_progress('initialization', f'正在初始化 GPU：{device_name}')
    from mineru.cli.common import do_parse
    emit_progress('parsing', f'正在使用 GPU 解析文档：{device_name}')
    do_parse(output_dir=str(work), pdf_file_names=['document'],
             pdf_bytes_list=[source.read_bytes()], p_lang_list=[os.environ.get('FOLIO_MINERU_LANGUAGE', 'ch')],
             backend='pipeline', parse_method='auto', formula_enable=True, table_enable=True,
             f_draw_layout_bbox=False, f_draw_span_bbox=False, f_dump_md=False,
             f_dump_orig_pdf=False, f_dump_model_output=False)
    emit_progress('conversion', '正在转换解析结果')
    directory = work / 'document' / ('office' if source.suffix.lower() == '.docx' else 'auto')
    items = json.loads((directory / 'document_content_list.json').read_text(encoding='utf-8'))
    meta = json.loads((directory / 'document_middle.json').read_text(encoding='utf-8'))
    cache = convert(items, meta, source.suffix.lower()[1:])
    (work / 'cache.json').write_text(json.dumps(cache, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    main()
