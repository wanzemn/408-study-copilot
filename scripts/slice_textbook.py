"""Dual-track textbook slicer: private raw_textbooks line-slicing -> built-in concepts fallback.

Zero third-party dependencies (Python 3.9+ stdlib only).
Strictly obeys the dual-track degradation model:
  Track 1 (Full Local Mode): slices exact [start_line, end_line] from private raw_textbooks/*.md.
  Track 2 (OOB Open-Source Mode): gracefully falls back to knowledge/concepts/*.md (examiner only).
"""

from __future__ import annotations

import argparse
import json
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
                    "title": f"{ch['title']} / {sp['name']}",
                    "textbook_ref": sp.get("textbook_anchor") or ch.get("textbook_ref", ""),
                    "concept_ref": ch.get("concept_ref", ""),
                }
    return {"textbook_ref": ref, "concept_ref": ref}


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
                snippet = "\n".join(all_lines[start - 1 : end])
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

    # Track 2: Graceful fallback to built-in distilled concept patch
    cpath = _find_concept_file(concept_id)
    if cpath is not None:
        all_lines = cpath.read_text(encoding="utf-8").splitlines()
        total = len(all_lines)
        end = min(total, max_lines)
        return {
            "found": True,
            "query": ref,
            "source_mode": "distilled_patch",
            "examiner_only": True,
            "fallback_reason": "raw_textbook_not_mounted_or_unindexed",
            "node_key": concept_id,
            "title": resolved.get("title", cpath.stem),
            "file": str(cpath),
            "start_line": 1,
            "end_line": end,
            "truncated": end < total,
            "content": "\n".join(all_lines[:end]),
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
