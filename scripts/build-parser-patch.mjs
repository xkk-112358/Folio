import {mkdir,readFile,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import JSZip from 'jszip';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..');
const existingPython=process.argv.includes('--existing-python');
const out=path.join(root,'releases',existingPython?'Folio-Parser-Patch-5060-Python313':'Folio-Parser-Patch-NVIDIA');
await mkdir(out,{recursive:true});
const runner=(await readFile(path.join(root,'mineru_runner.py'),'utf8')).replace("    if not torch.cuda.is_available():\n        raise RuntimeError('GPU 解析需要可用的 CUDA，请检查 NVIDIA 驱动及 PyTorch CUDA 环境')\n    os.environ['MINERU_DEVICE_MODE'] = 'cuda'\n    device_name = torch.cuda.get_device_name(0)","    os.environ['MINERU_DEVICE_MODE'] = 'cpu'\n    device_name = 'CPU'").replace("正在初始化 GPU：","正在初始化解析环境：").replace("正在使用 GPU 解析文档：","正在解析文档：");
if(runner.includes("os.environ['MINERU_DEVICE_MODE'] = 'cuda'"))throw Error('CPU runner conversion failed');
const adaptiveRunner=runner.replace('from mineru_convert import convert', "sys.path.insert(0, str(Path(__file__).resolve().parent))\nfrom mineru_convert import convert").replace("    os.environ['MINERU_DEVICE_MODE'] = 'cpu'\n    device_name = 'CPU'",`    mode = 'cpu'
    device_name = 'CPU'
    if os.environ.get('FOLIO_PARSER_CPU') != '1':
        try:
            if torch.cuda.is_available():
                probe = torch.ones((32, 32), device='cuda')
                (probe @ probe).sum().item()
                torch.cuda.synchronize()
                free, total = torch.cuda.mem_get_info()
                del probe
                torch.cuda.empty_cache()
                if free >= 2 * 1024**3:
                    mode = 'cuda'
                    device_name = torch.cuda.get_device_name(0)
                    os.environ.setdefault('MINERU_PROCESSING_WINDOW_SIZE', '1' if free < 6 * 1024**3 else '4' if free < 10 * 1024**3 else '8')
        except Exception as error:
            print('GPU check failed; using CPU: ' + str(error), flush=True)
    os.environ['MINERU_DEVICE_MODE'] = mode
    os.environ.setdefault('MINERU_PROCESSING_WINDOW_SIZE', '1')`);
const supervisor=String.raw`import os
from pathlib import Path
import subprocess
import sys

base = Path(__file__).resolve().parent
sys.path.insert(0, str(base))
env = os.environ.copy()
env['FOLIO_MINERU_PARENT_PID'] = str(os.getpid())
command = [sys.executable, str(base / 'parser_worker.py'), *sys.argv[1:]]

def run(environment):
    child = subprocess.Popen(command, env=environment)
    try:
        return child.wait()
    except BaseException:
        child.terminate()
        child.wait()
        raise

if os.environ.get('FOLIO_MINERU_PARENT_PID'):
    import threading
    from parser_worker import watch_parent
    threading.Thread(target=watch_parent, daemon=True).start()

code = run(env)
if code and env.get('FOLIO_PARSER_CPU') != '1':
    print('FOLIO_PROGRESS {"stage":"initialization","label":"加速解析未完成，正在以 CPU 重试"}', flush=True)
    env['FOLIO_PARSER_CPU'] = '1'
    code = run(env)
sys.exit(code)
`;
const gpuCheck=String.raw`import json
import torch
import torchvision
try:
    if not torch.cuda.is_available():
        raise RuntimeError('CUDA unavailable')
    x = torch.ones((32, 32), device='cuda')
    (x @ x).sum().item()
    torchvision.ops.nms(torch.tensor([[0., 0., 8., 8.]], device='cuda'), torch.ones(1, device='cuda'), 0.5)
    torch.cuda.synchronize()
    print(json.dumps({'gpu': torch.cuda.get_device_name(0), 'capability': torch.cuda.get_device_capability(0), 'torch': torch.__version__, 'cuda': torch.version.cuda, 'architectures': torch.cuda.get_arch_list()}))
except Exception as error:
    print('GPU validation failed: ' + str(error))
    raise SystemExit(1)
`;
const existingSetup=String.raw`    if (-not (Test-Path $python)) {
        $detected = $null
        $probe = 'import sys,struct; print(sys.executable if sys.version_info[:2]==(3,13) and struct.calcsize(chr(80))==8 else str())'
        $launcher = Get-Command py.exe -ErrorAction SilentlyContinue
        if ($launcher) {
            $result = @(& $launcher.Source -3.13 -I -X utf8 -c $probe 2>$null)
            if ($LASTEXITCODE -eq 0 -and $result.Count) { $detected = $result[-1] }
        }
        if (-not $detected) {
            $candidates = @()
            $command = Get-Command python.exe -ErrorAction SilentlyContinue
            if ($command) { $candidates += $command.Source }
            foreach ($key in @('HKCU:\Software\Python\PythonCore\3.13\InstallPath','HKLM:\Software\Python\PythonCore\3.13\InstallPath')) {
                if (Test-Path $key) { $candidates += Join-Path ((Get-Item $key).GetValue('')) 'python.exe' }
            }
            $candidates += Join-Path $env:LOCALAPPDATA 'Programs\Python\Python313\python.exe'
            foreach ($candidate in $candidates) {
                if (-not (Test-Path $candidate -PathType Leaf)) { continue }
                $result = @(& $candidate -I -X utf8 -c $probe 2>$null)
                if ($LASTEXITCODE -eq 0 -and $result.Count -and $result[-1]) { $detected = $result[-1]; break }
            }
        }
        if (-not $detected) { throw '64-bit Python 3.13 not found. Finish installing Python 3.13, then run this patch again.' }
        Write-Host ('Using installed Python: ' + $detected)
        & $detected -I -m venv (Join-Path $base 'venv')
        if ($LASTEXITCODE -ne 0) { throw 'Could not create isolated parser environment.' }
    }
`;
let setup=String.raw`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
$env:PYTHONUTF8 = '1'
$env:PYTHONNOUSERSITE = '1'
$base = Join-Path $env:LOCALAPPDATA 'FolioParserPatch'
New-Item -ItemType Directory -Force -Path $base | Out-Null
Start-Transcript -Path (Join-Path $base 'setup.log') -Append
try {
    if (Get-Process Folio -ErrorAction SilentlyContinue) { throw 'Close Folio before installing this patch.' }
    $python = Join-Path $base 'python\python.exe'
    if (-not (Test-Path $python)) {
        $installer = Join-Path $base 'python-3.13.0-amd64.exe'
        Write-Host 'Downloading Python from python.org...'
        Invoke-WebRequest -UseBasicParsing -Uri 'https://www.python.org/ftp/python/3.13.0/python-3.13.0-amd64.exe' -OutFile $installer
        $signature = Get-AuthenticodeSignature $installer
        if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch 'Python Software Foundation') { throw 'Python installer signature verification failed.' }
        $target = Join-Path $base 'python'
        $arguments = '/quiet InstallAllUsers=0 Include_launcher=0 Include_test=0 PrependPath=0 TargetDir="' + $target + '"'
        $process = Start-Process -FilePath $installer -ArgumentList $arguments -Wait -PassThru
        if ($process.ExitCode -notin @(0,3010)) { throw ('Python installation failed: ' + $process.ExitCode) }
    }
    if (-not (Test-Path $python)) { throw 'Python runtime missing after installation.' }
    Copy-Item (Join-Path $PSScriptRoot 'check_gpu.py') $base -Force
    $gpuReady = $false
    $smi = Get-Command nvidia-smi.exe -ErrorAction SilentlyContinue
    $profiles = @()
    if ($smi) {
        $report = (& $smi.Source 2>&1 | Out-String)
        Write-Host $report
        if ($report -match 'CUDA(?: UMD)? Version:\s*(\d+)\.(\d+)') {
            $cuda = [version]($Matches[1] + '.' + $Matches[2])
            if ($cuda -ge [version]'12.8') { $profiles += @{ Torch='2.7.1'; Vision='0.22.1'; Index='https://download.pytorch.org/whl/cu128' } }
            if ($cuda -ge [version]'12.4') { $profiles += @{ Torch='2.6.0'; Vision='0.21.0'; Index='https://download.pytorch.org/whl/cu124' } }
        }
    }
    foreach ($profile in $profiles) {
        Write-Host ('Trying GPU runtime: ' + $profile.Index)
        & $python -m pip install --upgrade --force-reinstall ('torch==' + $profile.Torch) ('torchvision==' + $profile.Vision) --index-url $profile.Index
        if ($LASTEXITCODE -ne 0) { continue }
        & $python (Join-Path $base 'check_gpu.py')
        if ($LASTEXITCODE -eq 0) { $gpuReady = $true; break }
    }
    if (-not $gpuReady) {
        Write-Host 'GPU runtime unavailable; installing CPU mode.'
        & $python -m pip install --upgrade --force-reinstall 'torch==2.11.0' 'torchvision==0.26.0' --index-url https://download.pytorch.org/whl/cpu
        if ($LASTEXITCODE -ne 0) { throw 'CPU PyTorch installation failed. See setup.log.' }
    }
    & $python -m pip install 'mineru[pipeline]==3.4.5' 'fast-langdetect==0.2.5'
    if ($LASTEXITCODE -ne 0) { throw 'MinerU installation failed. See setup.log.' }
    Copy-Item (Join-Path $PSScriptRoot 'mineru_runner.py') $base -Force
    Copy-Item (Join-Path $PSScriptRoot 'parser_worker.py') $base -Force
    Copy-Item (Join-Path $PSScriptRoot 'mineru_convert.py') $base -Force
    Copy-Item (Join-Path $PSScriptRoot 'Launch-Folio.ps1') $base -Force
    & $python -c 'import torch, torchvision, fast_langdetect; from mineru.cli.common import do_parse; print(torch.__version__)'
    if ($LASTEXITCODE -ne 0) { throw 'Parser dependency check failed.' }
    $shell = New-Object -ComObject WScript.Shell
    $shortcut = $shell.CreateShortcut((Join-Path ([Environment]::GetFolderPath('Desktop')) 'Folio - Parser Patch.lnk'))
    $shortcut.TargetPath = Join-Path $env:SystemRoot 'System32\WindowsPowerShell\v1.0\powershell.exe'
    $shortcut.Arguments = '-NoProfile -File "' + (Join-Path $base 'Launch-Folio.ps1') + '"'
    $shortcut.WorkingDirectory = $base
    $shortcut.Save()
    if ($gpuReady) {
        & $python (Join-Path $base 'check_gpu.py')
        if ($LASTEXITCODE -ne 0) { throw 'GPU validation changed after dependency install. See setup.log.' }
    }
    Write-Host 'Patch installed. Use Folio - Parser Patch shortcut. GPU is validated when available; parsing retries on CPU if acceleration fails. Models download on first use.'
} catch { Write-Host $_ -ForegroundColor Red; exit 1 } finally { Stop-Transcript }
`;
if(existingPython){
 const start=setup.indexOf('    if (-not (Test-Path $python)) {');
 const end=setup.indexOf("    if (-not (Test-Path $python)) { throw 'Python runtime missing after installation.' }");
 if(start<0||end<0)throw Error('Python setup conversion failed');
 setup=(setup.slice(0,start)+existingSetup+setup.slice(end)).replaceAll("'FolioParserPatch'","'FolioParserPatch5060'").replaceAll("'python\\python.exe'","'venv\\Scripts\\python.exe'").replace("    Copy-Item (Join-Path $PSScriptRoot 'check_gpu.py')", "    $env:PYTHONNOUSERSITE = '1'\n    $env:PYTHONUTF8 = '1'\n    Copy-Item (Join-Path $PSScriptRoot 'check_gpu.py')").replace("            if ($cuda -ge [version]'12.4')", "            if ($cuda -ge [version]'12.4' -and $cuda -lt [version]'12.8' -and $report -notmatch '5060')").replace("'mineru[pipeline]==3.4.5' 'fast-langdetect==0.2.5'", "'mineru[pipeline]==3.4.5' 'fast-langdetect==0.2.5' 'numpy>=1.24,<2.4' 'pandas>=1.3' 'py-cpuinfo' $(if ($gpuReady) { 'torch==2.7.1+cu128'; 'torchvision==0.22.1+cu128' } else { 'torch==2.11.0'; 'torchvision==0.26.0' })");
}
let launch=String.raw`$ErrorActionPreference = 'Stop'
try {
    if (Get-Process Folio -ErrorAction SilentlyContinue) { throw 'Close all Folio windows, then run this shortcut again.' }
    $base = $PSScriptRoot
    $env:FOLIO_MINERU_PYTHON = Join-Path $base 'python\python.exe'
    $env:FOLIO_MINERU_RUNNER = Join-Path $base 'mineru_runner.py'
    $env:MINERU_MODEL_SOURCE = 'modelscope'
    $candidates = @((Join-Path $env:LOCALAPPDATA 'Programs\Folio\Folio.exe'))
    foreach ($key in @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*','HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')) {
        Get-ItemProperty $key -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -eq 'Folio' -and $_.InstallLocation } | ForEach-Object { $candidates += Join-Path $_.InstallLocation 'Folio.exe' }
    }
    $exe = $candidates | Where-Object { Test-Path $_ -PathType Leaf } | Select-Object -First 1
    if (-not $exe) {
        Add-Type -AssemblyName System.Windows.Forms
        $picker = New-Object System.Windows.Forms.OpenFileDialog
        $picker.Title = 'Select installed Folio.exe'
        $picker.Filter = 'Folio.exe|Folio.exe'
        if ($picker.ShowDialog() -ne 'OK') { exit }
        $exe = $picker.FileName
    }
    Start-Process -FilePath $exe
} catch { Write-Host $_ -ForegroundColor Red; Read-Host 'Press Enter to close'; exit 1 }
`;
if(existingPython)launch=launch.replaceAll("'python\\python.exe'","'venv\\Scripts\\python.exe'");
let instructions=`Folio 解析环境修复补丁（Windows x64）\r\n\r\n1. 解压整个 ZIP，完全退出 Folio。\r\n2. 双击 Install-Patch.cmd，按提示联网安装；不需要卸载 Folio。\r\n3. 安装成功后，始终通过桌面 Folio - Parser Patch 快捷方式启动。\r\n4. 回到失败的论文，点击“重试 MinerU”。首次解析将下载模型。\r\n\r\n本补丁安装独立 Python 3.13、PyTorch 和 MinerU，不修改原文献、笔记或 API 设置。\r\n自动检测 NVIDIA 驱动支持的 CUDA 版本，尝试 CUDA 12.8 / 12.4，并运行实际 GPU 运算验证；失败则安装 CPU 环境。\r\n无法保证所有老显卡支持 CUDA 加速；旧驱动、无显卡或空闲显存不足 2 GB 时使用 CPU。\r\n解析失败会在独立进程中以 CPU 重试一次，减少显存不足导致的失败；模型下载或文件损坏仍可能失败。\r\n按空闲显存限制处理窗口，但不保证所有论文均不会爆显存。\r\n依赖和模型下载需预留至少 15 GB 磁盘空间；尝试多套环境会增加下载量，保持网络畅通。\r\n普通 Folio 快捷方式不带补丁环境，请使用新快捷方式。\r\n若系统禁止 PowerShell 脚本，请记录报错交给开发者；补丁不会自动修改系统执行策略。\r\n安装失败日志：%LOCALAPPDATA%\\FolioParserPatch\\setup.log。\r\n环境可重复安装；移除补丁可删除该目录和新增快捷方式，原 Folio 数据仍保留。\r\n已完成脚本和打包检查；尚未在无 Python 的全新 Windows 上完成实际安装及解析验收。\r\n`;
if(existingPython)instructions=instructions.replace('本补丁安装独立 Python 3.13、PyTorch 和 MinerU','本补丁复用已安装的 64 位 Python 3.13，通过独立 venv 安装 PyTorch 和 MinerU，不再下载 Python').replace('尝试 CUDA 12.8 / 12.4','RTX 5060 使用 CUDA 12.8（驱动不支持时回退 CPU，请更新 NVIDIA 驱动以启用加速）').replaceAll('FolioParserPatch','FolioParserPatch5060');
const files={'Install-Patch.ps1':'\ufeff'+setup,'Launch-Folio.ps1':'\ufeff'+launch,'Install-Patch.cmd':'@echo off\r\npowershell.exe -NoProfile -File "%~dp0Install-Patch.ps1"\r\nif errorlevel 1 echo Patch installation failed. Please save the error text.\r\npause\r\n','mineru_runner.py':supervisor,'parser_worker.py':adaptiveRunner,'check_gpu.py':gpuCheck,'mineru_convert.py':await readFile(path.join(root,'mineru_convert.py'),'utf8'),'使用说明.txt':'\ufeff'+instructions};
const zip=new JSZip();
for(const [name,content] of Object.entries(files)){await writeFile(path.join(out,name),content);zip.file('Folio-Parser-Patch/'+name,content)}
const archive=out+'.zip';await writeFile(archive,await zip.generateAsync({type:'nodebuffer',compression:'DEFLATE'}));console.log(JSON.stringify({archive,out,files:Object.keys(files)}));
