<div align="center">

# 408 Study Copilot

**以「408 统考大纲」为骨架 · 以「四本经典原教材底层原理」为深度 · 本地优先（Local-First）408 认知诊断与伴学工具**

一套代码，三端自适应：支持 **iPad / 安卓平板 / 浏览器免配置离线 PWA 直开**，也支持 **电脑本地 Skill 满血原书切片模式**

[![在线立即体验](https://img.shields.io/badge/在线离线版-立即打开_PWA-7e4b8e?style=for-the-badge)](https://wanzemn.github.io/408-study-copilot/)
[![题库规模](https://img.shields.io/badge/全量盲审题库-48章_·_1453题-2f8f63?style=for-the-badge)](#核心家底与特性)
[![零依赖](https://img.shields.io/badge/Python_运行时-零第三方依赖-4a7091?style=for-the-badge)](#方式二电脑本地-skill-满血模式零-pip-install)
[![非商业开源](https://img.shields.io/badge/License-非商业开源_·_严禁商用-c8373b?style=for-the-badge)](#版权声明禁止商用与侵权下架通道)

[在线直开 (iPad / 浏览器)](https://wanzemn.github.io/408-study-copilot/) · [30 秒 Gitee 防丢同步](#破解平板-pwa-本地缓存限制四层防丢与-gitee-免费私有仓库同步) · [完整图文教程](https://whyknow.cn/posts/2026-12-25-408-study-copilot-guide/) · [勘误 / 侵权反馈](https://github.com/wanzemn/408-study-copilot/issues)

</div>

<br />

<p align="center">
  <img src="./docs/screenshots/workspace-overview.webp" alt="408 Study Copilot 主界面：2D 知识星图与右侧外脑助手分屏" width="49%" />
  <img src="./docs/screenshots/quiz-and-copilot.webp" alt="408 Study Copilot 刷题工作台与右侧外脑助手省流联动" width="49%" />
</p>

> **⚠️ 非商业公益开源声明**：本项目**免费开源，仅限个人学习与非商业研究交流，严禁任何个人或机构用于商业售卖、付费套壳、培训班打包或任何营利用途**（详见 [`LICENSE`](./LICENSE) 与文末 [版权声明与侵权下架通道](#版权声明禁止商用与侵权下架通道)）。

---

## 核心家底与特性

| 模块 | 核心规格 | 解决的真实痛点 |
| :--- | :--- | :--- |
| **全景三视角导航** | **48 章 · 131 微考点 · 22 条跨科边**，支持 `2D 星图` / `3D 视角` / `考纲表格` 一键切换 | 灰(未学) / 红(错题一票否决) / 黄(蒙对) / 浅绿(刷通封顶) / 深绿(费曼讲透) 实时显性化 |
| **高纯度盲审题库** | **1,453 道单选题**（`451` 历年真题 + `1,002` 筛选原教材习题与命题变式） | DS 402 · CO 379 · OS 339 · CN 253 · 跨科 80；剔除低质模拟题，经 8 路独立盲审修复 115 处勘误 |
| **原教材深度内参** | **62 份原教材蒸馏补丁**（严蔚敏、袁春风、汤小丹、谢希仁口径） | 仅作 AI 考官后端纠偏依据防幻觉，绝不考前剧透或代写万字笔记 |
| **主动权 100% 归学者** | 交卷只归纳左侧掌握度，右侧收敛为 **`答疑复盘`（不改掌握度）** + **`费曼检验`（冲深绿）** | 绝不强行把错题塞进对话框、绝不背着你写笔记，彻底消除热力图误污染焦虑 |
| **省流均衡 API 引擎** | 默认开启单节精准切片 + 前缀缓存重排 + 旧图自动剥离 + 实时 Token 徽章 | 实测省 **55%～80%** API 费用且不降质；内置 20+ 平台 / 三协议，也支持**免 Key 一键复制给外部 AI** |
| **个人冲刺笔记手册** | 支持**选图 / `Ctrl+V` 贴图 / 平板拍照**（最多 4 张），左侧全屏整理 + 打印 PDF | 一键导出 Obsidian 兼容 Markdown 或排版打印 PDF，考前 10 秒唤醒个人避坑记忆 |

---

## 两种极简用法（任选其一，数据 100% 互通）

### 方式一：iPad / 安卓平板 / 浏览器 30 秒直开（免配置、离线可用）

无需装 Python、无需命令行、无需注册账号：

1. **打开在线链接**：https://wanzemn.github.io/408-study-copilot/
2. **添加到主屏幕变身离线 App**：
   - **iPad / iPhone**：Safari 点「分享 → 添加到主屏幕」
   - **安卓 / 鸿蒙**：Chrome / Edge 点「安装应用 / 添加到主屏幕」
   - 安装后全量题库与算法缓存在本机，**断网也能秒开**。
3. **可选开启右侧「外脑助手」**（二选一）：
   - **免配 API Key**：切顶部 **`外部 Agent / 免Key`**，挂入题目后一键复制完整题干与解析，粘给豆包 / DeepSeek / Kimi / ChatGPT App。
   - **内置 API 直连**：点右上角 **`⚙️`** 选择平台（内置 20+ 预设，原生支持 OpenAI 兼容 / Anthropic / Gemini 三协议，平板推荐开放 CORS 的 DeepSeek / 硅基流动 / 智谱 / Gemini / OpenRouter / Anthropic），支持识图传图与语音转文字。

### 方式二：电脑本地 Skill 满血模式（零 `pip install`）

适合配合 **Codex / Antigravity / Claude Code** 或挂载本地原教材 Markdown 行号切片使用：

```bash
git clone https://github.com/wanzemn/408-study-copilot.git
cd 408-study-copilot

# 启动本地零依赖 Python 工作台（首次运行自动初始化 ~/408-my-progress/ 私有目录）
python scripts/launch_ui.py

# 同局域网 Wi-Fi 下给平板访问电脑后端：
python scripts/launch_ui.py --lan
```

> 可通过环境变量 `COPILOT_408_DATA_DIR` 自定义私有数据目录；将本仓库软链或复制到 Agent Skills 目录（如 `~/.gemini/config/skills/408-study-copilot`）即可在对话中直接唤醒。若将个人合法拥有的原教材 Markdown 放入私有目录 `raw_textbooks/` 并运行 `python tools_offline/index_textbooks.py`，将自动启用精准行号切片；未挂载原书时无缝降级使用仓库内置 62 份蒸馏补丁。

---

## 破解平板 PWA 本地缓存限制：四层防丢与 Gitee 免费私有仓库同步

针对 iPad / 安卓浏览器 PWA 长期闲置或清理缓存可能回收本地 IndexedDB 的痛点，内置 **四层持久化防线**（点击顶部 **`备份同步`** 打开）：

1. **第 1 层（本机持久化锁）**：自动申请 `navigator.storage.persist()` 系统持久化存储 + IndexedDB 与 `localStorage` 双写镜像。
2. **第 2 层（强烈推荐 · Gitee 码云 / GitHub 免费私有仓库自动云同步）**：
   - **为什么首选 Gitee 码云**：国内无需代理直连、免费创建私有仓库、零服务器成本；每次交卷 / 费曼升级 / 记笔记后静默同步 `408-progress-sync.json`（完整进度+错题+图文笔记）与 `408-feynman-notes.md`（Obsidian 短卡），实现 **iPad ↔ 安卓 ↔ 电脑三端无缝防丢**。
   - **30 秒配置 Gitee 同步**：
     1. 登录 [gitee.com](https://gitee.com) 免费新建一个**「私有仓库」**（如 `408-my-progress`，勾选初始化 README）；
     2. 进入 **个人设置 → 安全设置 → 私人令牌 → 生成新令牌**，勾选 **`projects`** 权限并复制令牌；
     3. 在本应用顶部点 **`备份同步`** → 选 **`Gitee 码云（国内免梯直连）`** → 填入你的 Gitee 用户名、仓库名、分支（`master`）与私人令牌 → 点 **`测试并启用`** 即可。
   - 习惯用 GitHub 的同学也可一键切换 **`GitHub 私有仓库`**（生成 Fine-grained token 仅授予该私有库 `Contents: Read & Write`）。
3. **第 3 层（电脑浏览器直连硬盘目录）**：桌面端 Chrome / Edge 支持直接点击 **`选择文件夹`** 绑定本机硬盘目录（如 Obsidian 笔记库），免跑 Python 实时自动落盘 JSON + `.md`。
4. **第 4 层（离线手动导入导出兜底）**：随时一键导出/导入 `.json` 进度包与 `.md` 冲刺笔记；未开云同步时新增进度 ≥3 次或超 7 天自动温和提醒。

---

## 目录结构

```text
408-study-copilot/
├── LICENSE                           # 非商业开源协议（PolyForm Noncommercial + CC BY-NC-SA 4.0）
├── SKILL.md                          # Agent 行为协议
├── docs/screenshots/                 # 主界面与刷题工作台实拍图
├── .github/workflows/deploy-pages.yml # 自动发布离线 PWA 到 GitHub Pages
├── knowledge/
│   ├── syllabus_408.json             # 408 四科 48 章 131 微考点 + 22 条跨科边
│   ├── concepts/                     # 62 份原教材深度蒸馏原理补丁（考官内参）
│   └── questions/                    # 48 章 1,453 道全量盲审单选题 JSON
├── scripts/                          # 零第三方依赖 Python 3.9+ 运行时
│   ├── config.py                     # 双目录隔离与原子读写
│   ├── fsrs_engine.py                # FSRS-4.5 调度 + 单题一票否决聚合
│   ├── slice_textbook.py             # 双轨精准单节切片（去 frontmatter 与重叠）
│   ├── record_eval.py                # 掌握度更新与图文笔记 CRUD（assets/ 落盘）
│   ├── chat_bridge.py                # 三协议 20 预设桥接 + 前缀缓存 + Token 统计
│   └── launch_ui.py                  # 本地 HTTP 服务 + 备份同步 + 局域网模式
├── tools_offline/                    # 开发者离线加工脚本（build_static_bundle.py 等）
├── web_src/                          # React + TS + Tailwind + 2D/3D/考纲表格 + 离线引擎
└── assets/ui/                        # 预编译静态产物（含 PWA manifest / SW / static_knowledge.json）
```

---

## 版权声明、禁止商用与侵权下架通道

1. **开源许可与严禁商用**：
   - 本仓库源代码依据 **PolyForm Noncommercial License 1.0.0** 开源，原创蒸馏文档与说明依据 **CC BY-NC-SA 4.0** 许可开源（完整条款见 [`LICENSE`](./LICENSE)）。
   - **仅限个人免费学习、学术研究与非商业交流使用。严禁任何个人、工作室或商业机构将本项目用于售卖、付费套壳、付费培训班/社群打包、代部署收费或任何直接/间接营利行为。**
2. **第三方版权与非隶属说明**：
   - 本项目为独立公益开源学习工具，与教育部教育考试院及任何高校教材作者、出版社或商业教辅机构无任何官方关联或授权关系。
   - 涉及的 408 统考大纲目录、原教材书目与作者名称（严蔚敏、袁春风、唐朔飞、汤小丹、谢希仁等）仅作考点参考指引，其商标与原著版权归原权利人所有。本仓库**绝不分发任何原版教材扫描件或全文**，请大家支持正版纸质教材。
3. **侵权快速下架通道（Notice & Takedown）**：
   - 如任何权利人认为本仓库中的个别题干、解析或内容涉及版权争议，请通过 [GitHub Issues](https://github.com/wanzemn/408-study-copilot/issues) 提交权属说明与具体题号/路径，作者核实后将在 **48 小时内**予以删除或替换。
