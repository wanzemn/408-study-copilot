"""Dual-track textbook slicer: private raw_textbooks line-slicing -> built-in concepts fallback.

Zero third-party dependencies (Python 3.9+ stdlib only).
Strictly obeys the dual-track degradation model:
  Track 1 (Full Local Mode): slices exact [start_line, end_line] from private raw_textbooks/*.md.
  Track 2 (OOB Open-Source Mode): gracefully falls back to knowledge/concepts/*.md (examiner only).
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.config import CONCEPTS_DIR, SYLLABUS_FILE, get_data_paths, read_json  # noqa: E402


def _resolve_syllabus_refs(ref: str) -> dict[str, str]:
    """Resolve a chapter_id, sub_point_id, or raw key to textbook_ref + concept_ref."""
    syllabus = read_json(SYLLABUS_FILE, default={"chapters": []})
    for ch in syllabus.get("chapters", []):
        if ch["id"] == ref:
            return {
                "chapter_id": ch["id"],
                "title": ch["title"],
                "textbook_ref": ch.get("textbook_ref", ""),
                "concept_ref": ch.get("concept_ref", ""),
            }
        for sp in ch.get("sub_points", []):
            if sp["id"] == ref:
                return {
                    "chapter_id": ch["id"],
                    "sub_point_id": sp["id"],
                    "sub_point_name": sp["name"],
                    "title": f"{ch['title']} / {sp['name']}",
                    "textbook_ref": sp.get("textbook_anchor") or ch.get("textbook_ref", ""),
                    "concept_ref": ch.get("concept_ref", ""),
                }
    return {"textbook_ref": ref, "concept_ref": ref}


def _compress_slice_whitespace(text: str) -> str:
    """Losslessly compact excess blank lines, trailing spaces, and wide table dividers."""
    lines = [re.sub(r"[ \t]+$", "", ln) for ln in text.splitlines()]
    compact = "\n".join(lines)
    compact = re.sub(r"\n{3,}", "\n\n", compact)
    compact = re.sub(r"\|[\s:-]{6,}(?=\|)", "|---", compact)
    return compact.strip()


def _body_start_after_frontmatter(all_lines: list[str]) -> int:
    """Return 0-based line index immediately after optional YAML frontmatter."""
    if not all_lines or all_lines[0].strip() != "---":
        return 0
    limit = min(len(all_lines), 50)
    for idx in range(1, limit):
        if all_lines[idx].strip() == "---":
            pos = idx + 1
            while pos < len(all_lines) and not all_lines[pos].strip():
                pos += 1
            return pos
    return 0


def _extract_match_tokens(text: str) -> list[str]:
    """Extract informative Chinese/ASCII terms from a sub-point name or query for section matching."""
    if not text:
        return []

    stop = {
        "与", "和", "的", "及", "中", "在", "对", "按", "原理", "机制", "概念",
        "基本", "分析", "计算", "精算", "为什么", "什么", "怎么", "区别", "解释",
        "请问", "帮我", "一下", "这个", "这道", "题目", "考点",
    }
    raw_parts = re.split(r"[\s/·、，,。？?!！()（）\-:：+《》“”\"'`]+", text)
    tokens: list[str] = []
    for part in raw_parts:
        p = part.strip()
        if not p or p in stop:
            continue
        if len(p) >= 2:
            tokens.append(p.lower())
        # Add 2-char Chinese chunks for compound phrases like 写直达/写回策略
        if re.fullmatch(r"[\u4e00-\u9fff]{4,}", p):
            for i in range(0, len(p) - 1, 2):
                chunk = p[i : i + 2]
                if chunk not in stop:
                    tokens.append(chunk)
    return list(dict.fromkeys(tokens))[:24]


def _is_skipped_heading(heading_text: str, mode: str) -> bool:
    h = heading_text.lower()
    if "望远镜定位" in h or "高频根因" in h or "cluster_key" in h:
        return True
    if mode != "feynman" and ("五维输出" in h or "题库种子" in h):
        return True
    return False


def _slice_concept_by_subpoint(
    all_lines: list[str],
    sub_point_name: str,
    max_lines: int,
    query_hint: str = "",
    mode: str = "qa",
) -> tuple[int, int, bool]:
    """Locate the tightest relevant ##/### section in a concept doc (frontmatter-free, no blind spill)."""
    total = len(all_lines)
    if total == 0:
        return 1, 0, False

    body_start = _body_start_after_frontmatter(all_lines)

    # Parse ## / ### sections strictly after frontmatter
    headings: list[tuple[int, int, str]] = []  # (idx, level, text)
    for idx in range(body_start, total):
        stripped = all_lines[idx].lstrip()
        if stripped.startswith("## "):
            headings.append((idx, 2, stripped[3:].strip()))
        elif stripped.startswith("### "):
            headings.append((idx, 3, stripped[4:].strip()))

    if not headings:
        s_idx = body_start
        e_idx = min(total, s_idx + max_lines)
        return s_idx + 1, e_idx, e_idx < total

    # Compute effective content end (excluding trailing skipped metadata sections only, NOT leading 望远镜定位)
    effective_end = total
    for idx, level, htxt in headings:
        if level == 2 and _is_skipped_heading(htxt, mode) and "望远镜定位" not in htxt:
            effective_end = min(effective_end, idx)

    primary_tokens = _extract_match_tokens(sub_point_name)
    hint_tokens = [t for t in _extract_match_tokens(query_hint) if t not in primary_tokens]
    all_tokens = primary_tokens + hint_tokens

    if all_tokens:
        best_score = 0
        best_idx: int | None = None
        for i, (start_idx, level, heading_text) in enumerate(headings):
            if start_idx >= effective_end or _is_skipped_heading(heading_text, mode):
                continue
            end_idx = min(effective_end, headings[i + 1][0] if i + 1 < len(headings) else effective_end)
            h_low = heading_text.lower()
            body_low = "\n".join(all_lines[start_idx + 1 : min(end_idx, start_idx + 30)]).lower()
            score = 0
            for tok in primary_tokens:
                if tok in h_low:
                    score += 5
                elif tok in body_low:
                    score += 1
            for tok in hint_tokens:
                if tok in h_low:
                    score += 3
                elif tok in body_low:
                    score += 1
            if score > 0:
                if any(k in h_low for k in ("核心机制", "对比", "公式", "策略", "驳斥卡", "算法", "流程", "映射")):
                    score += 1
                if "望远镜定位" in h_low:
                    score = max(1, score - 2)
            if score > best_score:
                best_score = score
                best_idx = i

        if best_idx is not None and best_score > 0:
            s_idx, level, _ = headings[best_idx]
            e_idx = min(effective_end, headings[best_idx + 1][0] if best_idx + 1 < len(headings) else effective_end)

            # If a ## parent heading only has an intro before its first ### child, include its ### children up to max_lines
            if level == 2 and (e_idx - s_idx) < 8:
                next_h2 = effective_end
                for j in range(best_idx + 1, len(headings)):
                    if headings[j][1] == 2:
                        next_h2 = min(effective_end, headings[j][0])
                        break
                e_idx = min(next_h2, s_idx + max_lines)
            # If a ### child is very short (< 8 lines) and next sibling is a related ### (e.g. formula/refutation), include 1 sibling
            elif level == 3 and (e_idx - s_idx) < 8 and best_idx + 1 < len(headings) and headings[best_idx + 1][1] == 3:
                sib_end = min(effective_end, headings[best_idx + 2][0] if best_idx + 2 < len(headings) else effective_end)
                if (sib_end - s_idx) <= max_lines:
                    e_idx = sib_end

            truncated = (e_idx - s_idx) > max_lines
            if truncated:
                e_idx = s_idx + max_lines
            return s_idx + 1, e_idx, truncated

    # Fallback when no specific heading matches: jump straight to core mechanisms (## 三) instead of frontmatter/intro
    core_start = body_start
    for idx, level, htxt in headings:
        if idx >= effective_end:
            break
        if level == 2 and any(k in htxt for k in ("核心机制", "D2", "三、")):
            core_start = idx
            break
    e_idx = min(effective_end, core_start + max_lines)
    return core_start + 1, e_idx, e_idx < effective_end


def _find_concept_file(concept_id: str) -> Path | None:
    if not concept_id:
        return None
    base_id = concept_id.split("#")[0].strip()
    manifest = read_json(CONCEPTS_DIR / "manifest.json", default={"concepts": []})
    for item in manifest.get("concepts", []):
        if item["id"] == base_id:
            cand = CONCEPTS_DIR / item["file"]
            if cand.exists():
                return cand
    direct = CONCEPTS_DIR / f"{base_id}.md"
    if direct.exists():
        return direct
    ext = CONCEPTS_DIR / "extensions" / f"{base_id}.md"
    if ext.exists():
        return ext
    return None


def slice_knowledge(
    ref: str,
    data_dir: str | Path | None = None,
    max_lines: int = 180,
    prefer_fallback: bool = False,
    query_hint: str = "",
    mode: str = "qa",
) -> dict[str, Any]:
    """Fetch line-accurate raw textbook slice if available, otherwise built-in concept patch."""
    paths = get_data_paths(data_dir)
    resolved = _resolve_syllabus_refs(ref)
    tb_key = resolved.get("textbook_ref") or ref
    concept_id = resolved.get("concept_ref") or ref

    # Track 1: Local raw textbook line-number slicing
    if not prefer_fallback and paths.textbook_index.exists():
        tb_index = read_json(paths.textbook_index, default={})
        entries = tb_index.get("entries", {})
        entry = entries.get(ref) or entries.get(tb_key)
        if entry:
            raw_path = paths.raw_textbooks_dir / entry["file"]
            if raw_path.exists():
                all_lines = raw_path.read_text(encoding="utf-8").splitlines()
                start = max(1, int(entry["start_line"]))
                end = min(len(all_lines), int(entry["end_line"]))
                truncated = False
                if (end - start + 1) > max_lines:
                    end = start + max_lines - 1
                    truncated = True
                snippet = _compress_slice_whitespace("\n".join(all_lines[start - 1 : end]))
                return {
                    "found": True,
                    "query": ref,
                    "source_mode": "raw_textbook",
                    "examiner_only": True,
                    "node_key": ref if ref in entries else tb_key,
                    "title": entry.get("title", resolved.get("title", ref)),
                    "file": str(raw_path),
                    "start_line": start,
                    "end_line": end,
                    "truncated": truncated,
                    "content": snippet,
                }

    # Track 2: Graceful fallback to built-in distilled concept patch (frontmatter-free heading matched)
    cpath = _find_concept_file(concept_id)
    if cpath is not None:
        all_lines = cpath.read_text(encoding="utf-8").splitlines()
        start, end, truncated = _slice_concept_by_subpoint(
            all_lines,
            resolved.get("sub_point_name", ""),
            max_lines=max_lines,
            query_hint=query_hint,
            mode=mode,
        )
        return {
            "found": True,
            "query": ref,
            "source_mode": "distilled_patch",
            "examiner_only": True,
            "fallback_reason": "raw_textbook_not_mounted_or_unindexed",
            "node_key": concept_id,
            "title": resolved.get("title", cpath.stem),
            "file": str(cpath),
            "start_line": start,
            "end_line": end,
            "truncated": truncated,
            "content": _compress_slice_whitespace("\n".join(all_lines[start - 1 : end])),
        }

    return {
        "found": False,
        "query": ref,
        "source_mode": "not_found",
        "error": f"No raw textbook entry or built-in concept patch found for '{ref}'",
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Dual-track 408 textbook & concept patch slicer")
    parser.add_argument("ref", help="sub_point_id, chapter_id, textbook key, or concept_id")
    parser.add_argument("--data-dir", default=None, help="Override private data directory")
    parser.add_argument("--max-lines", type=int, default=160)
    parser.add_argument("--fallback", action="store_true", help="Force built-in distilled patch mode")
    args = parser.parse_args(argv)

    res = slice_knowledge(args.ref, data_dir=args.data_dir, max_lines=args.max_lines, prefer_fallback=args.fallback)
    print(json.dumps(res, ensure_ascii=False, indent=2))
    return 0 if res.get("found") else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
