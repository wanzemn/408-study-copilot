"""Export selected chapters from local books_index SQLite DBs into private raw_textbooks/*.md.

Developer offline tool (zero third-party dependencies, stdlib sqlite3 only).
Cleans running headers/footers and injects normalized Markdown headings (#/##/###)
so index_textbooks.py and slice_textbook.py can perform line-accurate slicing.
"""

from __future__ import annotations

import argparse
import os
import re
import sqlite3
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
from scripts.config import ensure_data_dir  # noqa: E402

DEFAULT_BOOKS_INDEX = Path(os.environ.get("BOOKS_INDEX_DIR", str(Path.home() / "408-books-index")))

RUNNING_HEADER_PATTERNS = [
    re.compile(r"^计算机组成与系统结构（第3版）\s*$"),
    re.compile(r"^存储器层次结构\s*(第\s*7\s*章?)?\s*$"),
    re.compile(r"^第\s*7\s*章\s*$"),
    re.compile(r"^\d{1,3}\s*$"),
]

# Section title normalization matching Yuan Chunfeng 3rd Ed. actual numbering:
# 7.5.1 局部性 | 7.5.2 基本工作原理 | 7.5.3 地址映射 | 7.5.4 替换算法 | 7.5.5 一致性与写策略 | 7.5.6 性能分析
YUAN_CACHE_HEADINGS = [
    (re.compile(r"^\s*7\.5\.1\s*(.*)$"), "### 7.5.1 程序访问的局部性原理 {#co_yuan_ch07_5_1}"),
    (re.compile(r"^\s*7\.5\.2\s*(.*)$"), "### 7.5.2 cache 的基本工作原理 {#co_yuan_ch07_5_2}"),
    (re.compile(r"^\s*7\.5\.3\s*(.*)$"), "### 7.5.3 cache 行与主存块的映射方式 {#co_yuan_ch07_5_3}"),
    (re.compile(r"^\s*7\.5\.4\s*(.*)$"), "### 7.5.4 cache 的替换算法（FIFO / LRU / 随机） {#co_yuan_ch07_5_4}"),
    (re.compile(r"^\s*7\.5\.5\s*(.*)$"), "### 7.5.5 cache 的一致性问题与写策略（全写 / 回写 / 脏位） {#co_yuan_ch07_5_5}"),
    (re.compile(r"^\s*7\.5\.6\s*(.*)$"), "### 7.5.6 cache 性能分析 {#co_yuan_ch07_5_6}"),
    (re.compile(r"^\s*7\.5\.7\s*(.*)$"), "### 7.5.7 主存与 cache 带宽连接 {#co_yuan_ch07_5_7}"),
]


def clean_page_lines(raw_text: str) -> list[str]:
    out: list[str] = []
    for line in raw_text.replace("\r\n", "\n").splitlines():
        s = line.strip()
        if not s:
            continue
        if any(pat.match(s) for pat in RUNNING_HEADER_PATTERNS):
            continue
        # Strip inline running header fragments at start of line
        s = re.sub(r"^计算机组成与系统结构（第3版）\s*", "", s)
        s = re.sub(r"^存储器层次结构\s*(第\s*7\s*章?)?\s*", "", s)
        if not s or re.match(r"^\d{1,3}$", s):
            continue
        out.append(s)
    return out


def export_yuan_cache(books_index_dir: Path, output_md: Path) -> dict:
    db_path = books_index_dir / "tb-co-yuan.db"
    if not db_path.exists():
        raise FileNotFoundError(f"SQLite book index not found: {db_path}")

    conn = sqlite3.connect(str(db_path))
    rows = conn.execute(
        "SELECT page_num, content FROM pages WHERE page_num BETWEEN 248 AND 266 ORDER BY page_num"
    ).fetchall()
    conn.close()

    md_lines: list[str] = [
        "# 袁春风《计算机组成与系统结构（第3版）》第7章 节选 {#co_yuan_ch07}",
        "",
        "## 7.5 高速缓冲存储器（Cache） {#co_yuan_ch07_5}",
        "",
        "### 7.5.1 程序访问的局部性原理 {#co_yuan_ch07_5_1}",
        "",
    ]

    inserted = {"7.5.1"}
    nonempty_pages = 0

    for pg, content in rows:
        if not content or not content.strip():
            continue
        nonempty_pages += 1
        md_lines.append(f"<!-- pdf_page: {pg} -->")
        lines = clean_page_lines(content)

        # Page-anchored structural breaks only if heading was not OCR-detected earlier
        if pg == 251 and "7.5.2" not in inserted:
            md_lines.extend(["", "### 7.5.2 cache 的基本工作原理 {#co_yuan_ch07_5_2}", ""])
            inserted.add("7.5.2")
        elif pg == 253 and "7.5.3" not in inserted:
            md_lines.extend(["", "### 7.5.3 cache 行与主存块的映射方式 {#co_yuan_ch07_5_3}", ""])
            inserted.add("7.5.3")
        elif pg == 264 and "7.5.6" not in inserted:
            md_lines.extend(["", "### 7.5.6 cache 性能分析与主存连接带宽 {#co_yuan_ch07_5_6}", ""])
            inserted.add("7.5.6")

        for ln in lines:
            matched_heading = False
            for pat, repl in YUAN_CACHE_HEADINGS:
                if pat.match(ln):
                    sec_num = repl.split()[1]
                    if sec_num not in inserted:
                        md_lines.extend(["", repl, ""])
                        inserted.add(sec_num)
                    matched_heading = True
                    break
            if not matched_heading:
                md_lines.append(ln)
        md_lines.append("")

    output_md.parent.mkdir(parents=True, exist_ok=True)
    with output_md.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write("\n".join(md_lines).rstrip() + "\n")

    return {
        "output_file": str(output_md),
        "pages_exported": nonempty_pages,
        "total_lines": len(md_lines),
        "sections_tagged": sorted(inserted),
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Export local textbook SQLite pages to raw_textbooks Markdown")
    parser.add_argument("--books-index", type=Path, default=DEFAULT_BOOKS_INDEX)
    parser.add_argument("--data-dir", default=None)
    args = parser.parse_args(argv)
    paths = ensure_data_dir(args.data_dir)
    out_md = paths.raw_textbooks_dir / "co_yuan_ch07_cache.md"
    result = export_yuan_cache(args.books_index, out_md)
    import json
    print(json.dumps(result, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
