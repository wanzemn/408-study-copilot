# 408 Study Copilot

> 以「王道考纲」为骨架、以「四本原教材底层原理」为深度、以「大题量高纯度刷题 + 微费曼反黑话输出 + FSRS 防遗忘」为引擎的 **Local-First 408 认知诊断与伴学工具**。
> **一套代码，三端自适应**：支持 **iPad / 安卓平板免配置离线 PWA 独立运行**，也支持 **电脑本地 Skill 满血原书切片模式**。

## 两种极简用法（任选其一，数据 100% 互通）

### 方式一：iPad / 安卓平板 / 浏览器 3 步直开（免配置、免备案、免服务器）

适合所有 408 考生零门槛直接上手，无需装 Python、无需命令行、无需注册账号：

1. **打开在线静态链接**（将本仓库开启 GitHub Pages 或绑定 Cloudflare Pages 即可自动托管 `assets/ui/`，已内置 `.github/workflows/deploy-pages.yml`）。
2. **添加到主屏幕变身离线 App**：
   - **iPad**：Safari 点「分享 → 添加到主屏幕」
   - **安卓 / 鸿蒙**：Chrome / Edge 点「安装应用 / 添加到主屏幕」
   - 之后**断网也能秒开**，2D/3D 图谱（支持双指缩放）、章节全量刷题、FSRS 到期调度、本地判卷、问题墙与短卡全部在设备本地 IndexedDB 运行，**绝不被杀后台**。
3. **可选开启右侧 AI 考官**：
   - 点右侧「⚙️」选择任意平台（平板直连推荐 DeepSeek / 硅基流动 / 智谱 GLM / Google Gemini / OpenRouter / Anthropic，支持 OpenAI、Anthropic、Gemini 三套原生协议）填入 API Key；
   - 如果不想配 API Key，点底部「**复制口令**」即可把带题干与考点的提问一键粘贴到豆包 / DeepSeek / ChatGPT App 中继续复盘。

### 方式二：电脑本地 Skill 满血模式（零 `pip install`）

适合配合 Antigravity / Claude Code / 本地原教材 Markdown 切片使用：

1. 将本仓库软链或复制到 Agent Skills 目录（如 `~/.gemini/config/skills/408-study-copilot`）。
2. 启动本地零依赖 Python 工作台（首次运行自动初始化 `~/408-my-progress/` 私有目录）：

```bash
python scripts/launch_ui.py
# 同 Wi-Fi 给平板局域网访问：
python scripts/launch_ui.py --lan
```

### 跨设备进度互通（电脑 ↔ iPad ↔ 安卓）

点击顶部「**备份同步**」：
- **导出进度包 (`.json`) / 导入进度包 (`.json`)**：一键在电脑本地进度目录与平板 IndexedDB 之间无损同步 FSRS 掌握度、错题本和高价值短卡。
- **导出短卡笔记 (`.md`)**：一键导出 Obsidian 兼容 Markdown 考前冲刺底稿。

## 架构特点

- **双目录与数据主权隔离**：本仓库仅含开源静态知识（考纲、62 份蒸馏补丁、筛选公开题库、预编译前端）；所有个人进度、错题、API Key、费曼笔记与本地原书均严格留在用户本地设备，不上传任何第三方服务器。
- **双引擎自动探测**：前端自动探测是否存在本地 Python `/api/` 服务——有则走满血原书切片模式，无则自动无缝切入浏览器内置 `localEngine.ts` 离线引擎。
- **多协议 20+ 模型预设**：覆盖国内主流 10 家、国际旗舰 6 家、本地 Ollama / LM Studio / One-API 中转站 4 类，支持实时「拉取模型」与一键「测试连接」。

## 目录结构

```text
408-study-copilot/
├── SKILL.md                          # Agent 行为协议
├── .github/workflows/deploy-pages.yml # 一键发布离线 PWA 到 GitHub Pages
├── knowledge/
│   ├── syllabus_408.json             # 王道四科 48 章 131 微考点 + 22 条跨科边
│   ├── concepts/                     # 62 份原教材深度蒸馏原理补丁（考官内参）
│   └── questions/                    # 历年 408 真题 + 筛选原教材习题 JSON
├── scripts/                          # 零第三方依赖 Python 3.9+ 运行时
│   ├── config.py                     # 双目录隔离与原子读写
│   ├── fsrs_engine.py                # FSRS-4.5 调度 + 单题一票否决聚合
│   ├── slice_textbook.py             # 双轨切片（本地原书行号 -> 内置补丁）
│   ├── record_eval.py                # 掌握度更新与三类高价值短卡 CRUD
│   ├── chat_bridge.py                # 三协议 20 预设模型桥接 + 防污染守卫
│   └── launch_ui.py                  # 本地 HTTP 服务 + 备份同步 + 局域网模式
├── tools_offline/                    # 开发者离线加工脚本（build_static_bundle.py 等）
├── web_src/                          # React + TS + Tailwind + Obsidian 2D/3D 图谱 + 离线引擎
└── assets/ui/                        # 预编译静态产物（含 PWA manifest / SW / static_knowledge.json）
```
