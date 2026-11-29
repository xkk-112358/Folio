import { createReadStream, createWriteStream } from 'node:fs';
import { chmod, copyFile, lstat, mkdir, mkdtemp, readFile, readdir, rename, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { pipeline } from 'node:stream/promises';
import JSZip from 'jszip';

const root = fileURLToPath(new URL('../', import.meta.url));
const whitelist = [
  'server.mjs', 'ai-inputs.mjs', 'mineru.mjs', 'mineru_runner.py',
  'mineru_convert.py', 'paper-structure.mjs', 'vision.mjs', 'translation-engine.mjs',
  'package.json', 'package-lock.json', 'dist', 'launch.mjs',
  '启动Folio.cmd', '使用说明.txt',
];
const forbidden = new Set(['data', 'settings', 'library', '.mineru-models', 'mineru-trial', 'trial', 'tests', '.git', '.env']);

async function copyPublic(source, target) {
  const info = await lstat(source);
  if (info.isSymbolicLink()) throw new Error(`拒绝复制符号链接：${source}`);
  if (info.isDirectory()) {
    await mkdir(target);
    for (const entry of await readdir(source)) {
      if (forbidden.has(entry.toLowerCase()) || entry.startsWith('.env.')) {
        throw new Error(`发布资源中发现禁止分发的路径：${path.join(source, entry)}`);
      }
      await copyPublic(path.join(source, entry), path.join(target, entry));
    }
  } else if (info.isFile()) {
    await copyFile(source, target);
  } else {
    throw new Error(`不支持的发布文件类型：${source}`);
  }
}

async function nodeLicense() {
  if (process.env.FOLIO_NODE_LICENSE) {
    const text = await readFile(process.env.FOLIO_NODE_LICENSE, 'utf8');
    if (!/Node\.js/.test(text) || !/Permission is hereby granted/.test(text)) throw new Error('Node 许可证内容无效');
    return text;
  }
  for (const name of ['LICENSE', 'LICENSE.txt']) {
    try {
      const text = await readFile(path.join(path.dirname(process.execPath), name), 'utf8');
      if (/Node\.js/.test(text) && /Permission is hereby granted/.test(text)) return text;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  // Match the executable actually bundled, not the version of another Node installation.
  const url = `https://raw.githubusercontent.com/nodejs/node/${process.version}/LICENSE`;
  console.log(`获取 Node ${process.version} 官方许可证：${url}`);
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  if (!response.ok) throw new Error(`获取 Node 许可证失败：HTTP ${response.status}`);
  const text = await response.text();
  if (!/Node\.js/.test(text) || !/Permission is hereby granted/.test(text)) {
    throw new Error('Node 许可证内容校验失败；停止发布。');
  }
  return text;
}

function installProduction(cwd) {
  return new Promise((resolve, reject) => {
    // Only fixed arguments enter cmd.exe; user-controlled paths go through cwd/env.
    const command = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'cmd.exe');
    const child = spawn(command, ['/d', '/s', '/c', 'npm ci --omit=dev --ignore-scripts'], {
      cwd,
      env: { ...process.env, PATH: `${path.dirname(process.execPath)};${process.env.PATH || ''}` },
      stdio: 'inherit',
      windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (code, signal) => {
      if (code === 0) resolve();
      else reject(new Error(`生产依赖安装失败：${signal || code}`));
    });
  });
}

async function collectFiles(directory, relative = '') {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    const name = relative ? `${relative}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) throw new Error(`发布目录含符号链接：${absolute}`);
    if (entry.isDirectory()) files.push(...await collectFiles(absolute, name));
    else if (entry.isFile()) files.push({ absolute, name, info: await stat(absolute) });
    else throw new Error(`不支持的发布文件类型：${absolute}`);
  }
  return files;
}

const mib = bytes => `${(bytes / 1024 / 1024).toFixed(1)} MiB`;

async function main() {
  if (process.platform !== 'win32' || process.arch !== 'x64') {
    throw new Error('请在 Windows x64 上使用 x64 Node 运行此脚本。');
  }
  // Validate launcher/build inputs before creating a release or downloading anything.
  for (const name of whitelist) {
    const info = await lstat(path.join(root, name));
    if (info.isSymbolicLink() || (name === 'dist' ? !info.isDirectory() : !info.isFile())) {
      throw new Error(`发布输入类型不正确：${name}`);
    }
  }
  await stat(path.join(root, 'dist', 'index.html'));
  const lock = JSON.parse(await readFile(path.join(root, 'package-lock.json'), 'utf8'));
  const scripted = Object.entries(lock.packages || {})
    .filter(([name, entry]) => name && !entry.dev && entry.hasInstallScript)
    .map(([name]) => name);
  if (scripted.length) {
    throw new Error(`生产依赖出现安装脚本，请先确认是否可禁用：${scripted.join(', ')}`);
  }
  const license = await nodeLicense();
  const releases = path.join(root, 'releases');
  await mkdir(releases, { recursive: true });
  const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
  const staging = await mkdtemp(path.join(releases, `Folio-Windows-x64-${timestamp}-`));
  const portable = path.join(staging, 'Folio');
  await mkdir(portable);
  console.log(`全新发布目录：${portable}`);
  for (const name of whitelist) await copyPublic(path.join(root, name), path.join(portable, name));
  const runtime = path.join(portable, 'runtime');
  await mkdir(runtime);
  await copyFile(process.execPath, path.join(runtime, 'node.exe'));
  await chmod(path.join(runtime, 'node.exe'), 0o755);
  await writeFile(path.join(runtime, 'LICENSE'), license, 'utf8');
  await installProduction(portable);

  // npm packages (including their license/notice files) are kept intact.
  const files = await collectFiles(portable);
  const dependencyFiles = files.filter(file => file.name.startsWith('node_modules/'));
  console.log(`生产依赖：${dependencyFiles.length} 个文件，${mib(dependencyFiles.reduce((sum, file) => sum + file.info.size, 0))}`);
  console.log(`便携目录：${mib(files.reduce((sum, file) => sum + file.info.size, 0))}`);
  const zip = new JSZip();
  for (const file of files) {
    // Lazy streams avoid holding the large dependency tree in RAM or opening all files at once.
    async function* contents() { yield* createReadStream(file.absolute); }
    const { Readable } = await import('node:stream');
    zip.file(`Folio/${file.name}`, Readable.from(contents()), {
      date: file.info.mtime,
      unixPermissions: file.name === 'runtime/node.exe' ? 0o100755 : 0o100644,
    });
  }
  const output = `${staging}.zip`;
  const partial = `${output}.partial`;
  await pipeline(zip.generateNodeStream({
    type: 'nodebuffer', streamFiles: true, platform: 'UNIX',
    compression: 'DEFLATE', compressionOptions: { level: 1 },
  }), createWriteStream(partial, { flags: 'wx' }));
  await rename(partial, output);
  console.log(`发布完成：${output}（${mib((await stat(output)).size)}）`);
  console.log('请只分享这个新生成的 ZIP，不要分享使用后含个人 data 的目录。');
}

main().catch(error => {
  console.error(`打包失败：${error.message}`);
  console.error('若已创建暂存目录，将保留用于排查；失败的 .partial 文件不是可分发的发布包。');
  process.exitCode = 1;
});
