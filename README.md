# Folio

本地优先的文献阅读与研究工作台，将论文阅读、笔记、翻译、AI 问答和文献矩阵集中在一个空间。

基于 React、Vite、Express 与 Electron，支持浏览器运行和 Windows 桌面封装。

## 功能

- **文献管理**：导入 PDF / DOCX，管理阅读状态、标签、收藏和全文检索。
- **沉浸阅读**：原文与结构化文本切换，连续滚动、单页 / 双页、独立阅读栏、缩放与页码跳转。
- **结构化解析**：本地 MinerU 提取正文、公式、图表和参考文献；KaTeX 渲染数学公式。
- **笔记与翻译**：选中文本右键添加笔记或翻译，区分高亮颜色，支持完全相同文本的全局高亮和悬浮释义。
- **AI 研究助手**：文献侧栏分析、资料库问答、附件与可选联网搜索，回答支持 Markdown 和 LaTeX。
- **文献矩阵**：按自定义字段比较研究问题、方法与结论，支持编辑与 CSV 导出。
- **Windows 桌面版**：独立窗口、专用图标、安装快捷方式与带确认的完整卸载入口；支持拖拽 PDF 到应用图标，以及通过“打开方式”启动。文件保存到文献库后立即打开原文，相同内容复用记录，MinerU 在后台解析，不自动修改默认阅读器。

## 从源码运行

需要 Node.js 22.13 或更高版本及 npm；建议使用当前受支持的 Node.js LTS。

```bash
git clone https://github.com/xkk-112358/Folio.git
cd Folio
npm ci
npm run dev
```

打开终端中 Vite 输出的本地地址。开发模式会同时启动前端与后端。

生产模式：

```bash
npm run build
npm start
```

也可以在完成依赖安装和前端构建后，双击 Windows 下的 `启动Folio.cmd`：启动器检查环境、选择可用端口并打开浏览器。停止服务请关闭启动控制台。

## 配置 AI 与搜索

在“模型与设置”中填写 OpenAI 兼容服务地址、模型名称与自己的 API Key。联网搜索使用可选的 Brave Search API Key；开启联网后，系统根据问题生成搜索请求。

Enter 发送问题，Shift + Enter 换行。右键翻译会直接请求已配置模型，译文保存需要用户操作。AI、翻译、连接测试和搜索可能产生外部服务费用。

## MinerU 与 GPU

启动应用、使用演示空间不要求安装 Python。新导入文献的结构化解析需要另外配置 MinerU；当前解析脚本使用 **Python 3.13、MinerU pipeline 和 NVIDIA CUDA / PyTorch**，没有 CPU 回退路径。

请按 MinerU 和 PyTorch 的安装要求准备匹配驱动的环境与模型，然后通过环境变量指定解释器。PowerShell 示例：

```powershell
$env:FOLIO_MINERU_PYTHON = 'C:\path\to\python.exe'
$env:FOLIO_MINERU_MODEL_DIR = 'D:\folio-models'
npm run dev
```

模型目录应使用可写的 ASCII 路径。未配置解析环境时，导入后会显示解析错误；已保存的原文件仍保留，PDF 原文可阅读。模型尚未缓存时，MinerU 初始化可能需要下载模型并耗费较长时间。

预解析发行包可以携带已有 MinerU 结果，从而免去展示时的 Python 安装与重新解析。本源码仓库不附带私人论文、解析缓存或模型权重。

## 数据与隐私

- 源码运行默认将数据保存在 `data/`，可通过 `FOLIO_DATA_DIR` 指定目录；`FOLIO_PORT` 可指定后端端口。
- 桌面版数据保存在 Electron 当前用户应用数据目录下，与安装目录分离。
- API 密钥保存在本机配置中，尚未使用系统密钥链加密。备份和分享时应将整个数据目录视为敏感内容。
- 使用 AI、翻译或视觉 OCR 时，相关内容会发送给用户配置的外部服务；本地优先不代表所有功能离线运行。
- 完全卸载会清理当前用户的 Folio 应用数据，包括文献副本、笔记、翻译、密钥和缓存。请先备份；导入前的原始文件不受影响。
- 项目为本机研究工具，未提供面向公网的用户认证与多租户隔离，不应直接暴露到公网。

## 测试

```bash
npm test
node --test tests/translation-api.mjs tests/desktop-uninstall.cjs
```

其他集成测试及浏览器验证辅助脚本位于 `tests/`。部分测试需要 Python、特定测试夹具或独立服务，应先阅读相应脚本。

## 打包与分发

```bash
npm run build
node scripts/package-release.mjs
```

便携版打包脚本提供 Windows 启动器和 Node.js 运行时，并执行干净的生产依赖安装。Node.js 许可文件必须可用，可用 `FOLIO_NODE_LICENSE` 指定许可文件位置。

Electron 安装版：

```bash
node scripts/build-desktop.mjs
```

**当前桌面构建脚本针对本地预解析演示包配置**：它引用 `releases/` 下的指定便携版数据目录，并要求 8 篇论文、空笔记和空矩阵。首次克隆后不能直接执行成功，需要先自行准备有权分发的预解析数据，并调整 `scripts/build-desktop.mjs` 中的 `portable` 路径及种子数据校验。

安装产物输出到 `releases/desktop/`。应用通过 ASAR 封装，核心后端 JavaScript 经混淆；这些措施不构成防逆向保障。安装包当前未配置代码签名证书。

## 项目结构

| 路径 | 用途 |
| --- | --- |
| `src/` | React 界面、阅读器、AI 与笔记交互 |
| `server.mjs` | 本地 API、文献存储、AI 服务接入 |
| `ai-inputs.mjs` | AI 附件与检索输入处理 |
| `mineru.mjs` | 本地解析任务调度 |
| `mineru_runner.py` / `mineru_convert.py` | MinerU 调用与结构转换 |
| `paper-structure.mjs` / `vision.mjs` | 文档结构与视觉解析 |
| `desktop/` | Electron 主进程、受限桥接与图标 |
| `scripts/` | 便携版与桌面版打包 |
| `tests/` | 单元、集成测试与验证辅助脚本 |

## 许可与使用范围

本仓库暂未指定开源许可证；公开源码不自动授予任意复制、修改或再分发权限。第三方依赖遵循各自许可证，分发时应保留对应声明。论文及其解析内容的使用和再分发须遵守各自版权与授权要求。
