"""Scan private raw_textbooks/*.md, run a 3-layer health audit, and build textbook_index.json.

Layer 1: Structure & OCR hygiene (heading jumps, suspected header/footer noise, garbled chars, math balance).
Layer 2: 408 Syllabus coverage audit against knowledge/syllabus_408.json.
Layer 3: Textbook edition & 408 convention cross-check reminders.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
from scripts.config import SYLLABUS_FILE, ensure_data_dir, now_iso, read_json, write_json_atomic  # noqa: E402

HEADING_RE = re.compile(r"^(#{1,4})\s+(.+?)(?:\s+\{#([a-zA-Z0-9_\-]+)\})?\s*$")
SUSPECT_HEADING_RE = re.compile(r"^(图\s*\d|表\s*\d|第\s*\d+\s*页|\d{1,3}$|计算机组成与系统结构|操作系统|数据结构|计算机网络$)")
GARBLE_RE = re.compile(r"[\ufffd\u25a1]")


def slugify_key(file_stem: str, title: str, idx: int) -> str:
    m = re.match(r"^(\d+(?:\.\d+)*)", title.strip())
    if m:
        sec = m.group(1).replace(".", "_")
        return f"{file_stem}_s{sec}"
    return f"{file_stem}_h{idx:03d}"


def scan_markdown_file(md_path: Path) -> tuple[dict, dict]:
    text = md_path.read_text(encoding="utf-8")
    lines = text.splitlines()
    raw_headings: list[dict] = []
    warnings: list[str] = []

    prev_level = 0
    for lineno, line in enumerate(lines, start=1):
        m = HEADING_RE.match(line)
        if not m:
            continue
        level = len(m.group(1))
        title = m.group(2).strip()
        explicit_key = m.group(3)
        if prev_level and level > prev_level + 1:
            warnings.append(f"L{lineno}: heading level jump H{prev_level}->H{level} ({title})")
        if SUSPECT_HEADING_RE.search(title):
            warnings.append(f"L{lineno}: suspected running header/figure caption as heading ({title})")
        prev_level = level
        raw_headings.append(
            {
                "line": lineno,
                "level": level,
                "title": title,
                "key": explicit_key or slugify_key(md_path.stem, title, len(raw_headings) + 1),
            }
        )

    garble_count = len(GARBLE_RE.findall(text))
    if garble_count:
        warnings.append(f"Found {garble_count} replacement/garbled characters")
    if text.count("$$") % 2 != 0:
        warnings.append("Unbalanced display math $$ delimiter")

    # Compute section [start_line, end_line] ranges (stopping at next heading of same or higher level)
    entries: dict[str, dict] = {}
    for i, h in enumerate(raw_headings):
        end_line = len(lines)
        for nxt in raw_headings[i + 1 :]:
            if nxt["level"] <= h["level"]:
                end_line = nxt["line"] - 1
                break
        key = h["key"]
        if key in entries:
            key = f"{key}_{h['line']}"
        entries[key] = {
            "file": md_path.name,
            "title": h["title"],
            "heading_level": h["level"],
            "start_line": h["line"],
            "end_line": max(h["line"], end_line),
            "line_count": max(1, end_line - h["line"] + 1),
        }

    file_report = {
        "file": md_path.name,
        "total_lines": len(lines),
        "total_chars": len(text),
        "headings_found": len(raw_headings),
        "headings_preview": [f"{'#' * h['level']} {h['title']} [L{h['line']}] -> {h['key']}" for h in raw_headings],
        "warnings": warnings,
    }
    return entries, file_report


def build_index(data_dir: str | None = None) -> dict:
    paths = ensure_data_dir(data_dir)
    md_files = sorted(paths.raw_textbooks_dir.glob("*.md"))

    all_entries: dict[str, dict] = {}
    file_reports: list[dict] = []
    for md_file in md_files:
        entries, rep = scan_markdown_file(md_file)
        all_entries.update(entries)
        file_reports.append(rep)

    # Layer 2: Reconcile against syllabus_408.json
    syllabus = read_json(SYLLABUS_FILE, default={"chapters": []})
    covered_chapters = []
    fallback_chapters = []
    for ch in syllabus.get("chapters", []):
        tref = ch.get("textbook_ref", "")
        sp_anchors = [sp.get("textbook_anchor", "") for sp in ch.get("sub_points", []) if sp.get("textbook_anchor")]
        matched = (tref in all_entries) or any(a in all_entries for a in sp_anchors)
        if matched:
            covered_chapters.append(ch["id"])
        else:
            fallback_chapters.append(ch["id"])

    index_payload = {
        "schema_version": "1.0.0",
        "generated_at": now_iso(),
        "raw_files_count": len(md_files),
        "entries_count": len(all_entries),
        "entries": all_entries,
    }
    write_json_atomic(paths.textbook_index, index_payload)

    report = {
        "layer1_structure_audit": {
            "files_scanned": len(md_files),
            "total_index_entries": len(all_entries),
            "files": file_reports,
        },
        "layer2_syllabus_coverage": {
            "raw_textbook_mapped_chapters": covered_chapters,
            "distilled_fallback_chapters_count": len(fallback_chapters),
            "note": "未挂载原书 Markdown 的章节在运行时自动无损降级为 knowledge/concepts/ 内置 62 份已验算补丁。",
        },
        "layer3_convention_reminders": [
            "袁春风第3版 vs 408真题：中断屏蔽字 0/1 极性相反；LRU 替换位宽按题干括号限定为准。",
            "严蔚敏第3版 vs 408真题：B+ 树严格按 c=k 口径；开放定址散列失败 ASL 分母锁死为 H(k) 值域 p。",
            "汤小丹第4版 vs 2022+大纲：互斥锁/条件变量、VFS/挂载、SSD磨损均衡均由内置 concepts 补丁显式标注增补。",
            "谢希仁第8版 vs 408真题：TCP Reno 3-ACK 快恢复默认 cwnd=ssthresh；802.11 地址1=RA、地址2=TA。",
        ],
        "index_written_to": str(paths.textbook_index),
    }
    return report


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Audit raw_textbooks Markdown and generate textbook_index.json")
    parser.add_argument("--data-dir", default=None)
    args = parser.parse_args(argv)
    report = build_index(args.data_dir)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
