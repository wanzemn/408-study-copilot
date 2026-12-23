"""Migrate and sanitize verified 408-cs-core concepts into knowledge/concepts/.

Developer offline tool (zero third-party dependencies).
Fixes known draft self-talk defects, normalizes frontmatter with examiner-only
metadata, validates hygiene across all 62 files, and emits concepts/manifest.json.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_SOURCE = Path(os.environ.get("CONCEPTS_SOURCE_DIR", str(Path.home() / "408-cs-core")))
DEST_CONCEPTS = REPO_ROOT / "knowledge" / "concepts"

SELF_TALK_RE = re.compile(r"[?？]\s*(错|不对|等等)")
PLACEHOLDER_RE = re.compile(r"(TODO|TBD|待补|待核|syllabus_anchored|此处略|略去)")


def sanitize_content(filename: str, text: str) -> tuple[str, list[str]]:
    fixes: list[str] = []
    # Normalize line endings
    text = text.replace("\r\n", "\n")

    # Fix known draft self-talk defect in os-07-vm-replacement.md L60-61
    if filename == "os-07-vm-replacement.md":
        old_line_60 = (
            "   - **OPT**：缺页 **`9` 次**，置换 **`6` 次**"
            "（淘汰顺序：`7→1→2→0→3→4` 对应步骤：`2换7, 3换1, 4换2?` 严格验算见下方单步）："
        )
        new_line_60 = (
            "   - **OPT**：缺页 **`9` 次**，置换 **`6` 次**"
            "（淘汰顺序依次为 `7 → 1 → 0 → 4 → 3 → 2`，单步走查如下）："
        )
        old_line_61 = (
            "     - 装入 `7,0,1`（缺3，换0）→ 访`2` 换`7`（`[2,0,1]`）→ 访`0` 命中 → 访`3` 换`1`（`[2,0,3]`）→ 访`0` 命中 → "
            "访`4` 换`0`? 错！未来序列 `2,3,0,3,2,1` 中 `0` 第3个用到、`2` 第1个、`3` 第2个，**`0` 最晚用所以换 `0`（`[2,4,3]`）** → "
            "访`2,3` 命中 → 访`0` 换`4`（`[2,0,3]`）→ 访`3,2` 命中 → 访`1` 换`3`（`[2,0,1]`）→ 访`2,0,1` 命中 → 访`7` 换`2`（`[7,0,1]`）→ "
            "访`0,1` 命中！总计 **缺页 9 次、置换 6 次**（与汤小丹 书p.163 图 5-3 完全一致！）。"
        )
        new_line_61 = (
            "     - 装入 `7,0,1`（缺3，换0）→ 访 `2` 换 `7`（`[2,0,1]`）→ 访 `0` 命中 → 访 `3` 换 `1`（`[2,0,3]`）→ 访 `0` 命中 → "
            "访 `4` 换 `0`（未来序列 `2,3,0,3,2,1` 中 `2` 第1个用到、`3` 第2个、`0` 最晚用到，故换 `0` 得 `[2,4,3]`）→ "
            "访 `2,3` 命中 → 访 `0` 换 `4`（`[2,0,3]`）→ 访 `3,2` 命中 → 访 `1` 换 `3`（`[2,0,1]`）→ 访 `2,0,1` 命中 → 访 `7` 换 `2`（`[7,0,1]`）→ "
            "访 `0,1` 命中！总计 **缺页 9 次、置换 6 次**（与汤小丹 书p.163 图 5-3 完全一致）。"
        )
        if old_line_60 in text:
            text = text.replace(old_line_60, new_line_60, 1)
            fixes.append("fixed OPT summary draft line")
        if old_line_61 in text:
            text = text.replace(old_line_61, new_line_61, 1)
            fixes.append("fixed OPT trace self-talk line")

    # Inject examiner_only usage guard into frontmatter if YAML frontmatter exists
    if text.startswith("---\n") and "usage_policy:" not in text[:500]:
        end_idx = text.find("\n---\n", 4)
        if end_idx != -1:
            fm = text[:end_idx]
            rest = text[end_idx:]
            text = fm + "\nusage_policy: examiner_reference_only" + rest

    return text, fixes


def extract_frontmatter_field(text: str, key: str) -> str:
    m = re.search(rf"^{re.escape(key)}:\s*(.+)$", text, re.MULTILINE)
    return m.group(1).strip().strip('"').strip("'") if m else ""


def audit_hygiene(rel_path: str, text: str) -> list[str]:
    issues: list[str] = []
    if SELF_TALK_RE.search(text):
        issues.append("draft_self_talk")
    if PLACEHOLDER_RE.search(text):
        issues.append("placeholder_text")
    if text.count("$$") % 2 != 0:
        issues.append("unbalanced_display_math")
    return issues


def migrate(source_dir: Path, dest_dir: Path) -> dict:
    nodes_src = source_dir / "nodes"
    exts_src = source_dir / "extensions"
    if not nodes_src.exists():
        raise FileNotFoundError(f"Source nodes directory not found: {nodes_src}")

    dest_dir.mkdir(parents=True, exist_ok=True)
    dest_ext_dir = dest_dir / "extensions"
    dest_ext_dir.mkdir(parents=True, exist_ok=True)

    manifest_items = []
    all_issues = {}
    all_fixes = {}

    for md_path in sorted(nodes_src.glob("*.md")):
        raw = md_path.read_text(encoding="utf-8")
        cleaned, fixes = sanitize_content(md_path.name, raw)
        issues = audit_hygiene(md_path.name, cleaned)
        if fixes:
            all_fixes[md_path.name] = fixes
        if issues:
            all_issues[md_path.name] = issues
        out_path = dest_dir / md_path.name
        with out_path.open("w", encoding="utf-8", newline="\n") as fh:
            fh.write(cleaned)
        cid = extract_frontmatter_field(cleaned, "id") or md_path.stem
        manifest_items.append(
            {
                "id": cid,
                "layer": "L1",
                "title": extract_frontmatter_field(cleaned, "title") or cid,
                "subject": extract_frontmatter_field(cleaned, "subject"),
                "file": md_path.name,
                "lines": len(cleaned.splitlines()),
                "chars": len(cleaned),
            }
        )

    for md_path in sorted(exts_src.glob("*.md")):
        if md_path.name.lower() == "readme.md":
            continue
        raw = md_path.read_text(encoding="utf-8")
        cleaned, fixes = sanitize_content(md_path.name, raw)
        issues = audit_hygiene(f"extensions/{md_path.name}", cleaned)
        if fixes:
            all_fixes[f"extensions/{md_path.name}"] = fixes
        if issues:
            all_issues[f"extensions/{md_path.name}"] = issues
        out_path = dest_ext_dir / md_path.name
        with out_path.open("w", encoding="utf-8", newline="\n") as fh:
            fh.write(cleaned)
        cid = extract_frontmatter_field(cleaned, "id") or md_path.stem
        manifest_items.append(
            {
                "id": cid,
                "layer": "L2",
                "title": extract_frontmatter_field(cleaned, "title") or cid,
                "subject": extract_frontmatter_field(cleaned, "subject"),
                "parent_node": extract_frontmatter_field(cleaned, "parent_node"),
                "file": f"extensions/{md_path.name}",
                "lines": len(cleaned.splitlines()),
                "chars": len(cleaned),
            }
        )

    manifest = {
        "schema_version": "1.0.0",
        "usage_policy": "examiner_reference_only",
        "total_count": len(manifest_items),
        "l1_count": sum(1 for x in manifest_items if x["layer"] == "L1"),
        "l2_count": sum(1 for x in manifest_items if x["layer"] == "L2"),
        "fixes_applied": all_fixes,
        "hygiene_issues": all_issues,
        "concepts": manifest_items,
    }
    with (dest_dir / "manifest.json").open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(json.dumps(manifest, ensure_ascii=False, indent=2) + "\n")
    return manifest


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Migrate and sanitize 408-cs-core concept files")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--dest", type=Path, default=DEST_CONCEPTS)
    args = parser.parse_args(argv)
    manifest = migrate(args.source, args.dest)
    print(
        json.dumps(
            {
                "total": manifest["total_count"],
                "l1": manifest["l1_count"],
                "l2": manifest["l2_count"],
                "fixes_applied": manifest["fixes_applied"],
                "hygiene_issues": manifest["hygiene_issues"],
            },
            ensure_ascii=False,
            indent=2,
        )
    )
    return 0 if not manifest["hygiene_issues"] else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
