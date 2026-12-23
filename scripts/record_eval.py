"""Skill evaluation recorder and structured high-value note card manager.

Zero third-party dependencies (Python 3.9+ stdlib only).
Used by SKILL.md (via CLI) and launch_ui.py (via import) to:
  1. Update mastery_state.json after closed-book Feynman / review / variant checks.
  2. Autonomously persist high-value short cards into private feynman_notes/<chapter>.md:
       - feynman_anchor    (白话锚点 — user's own vernacular anchor)
       - pitfall_refute    (错因驳斥 — concrete misconception/convention trap)
       - extension_insight (延伸拓展洞察 — zero penalty to mastery!)
  3. Support listing, editing, and deleting cards from the frontend UI.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import uuid
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.config import (  # noqa: E402
    DataPaths,
    SYLLABUS_FILE,
    default_mastery_state,
    default_pending_session,
    ensure_data_dir,
    now_iso,
    read_json,
    write_json_atomic,
)
from scripts.fsrs_engine import apply_feynman_evaluation  # noqa: E402

NOTE_TYPES = {
    "feynman_anchor": "一句话总结",
    "pitfall_refute": "易错避坑",
    "extension_insight": "拓展补充",
}

TITLE_PREFIX_RE = re.compile(r"^(?:\[[^\]]+\]\s*)+")


def strip_title_prefix(title: str) -> str:
    return TITLE_PREFIX_RE.sub("", (title or "").strip()).strip()

CARD_HEADER_RE = re.compile(
    r"^<!--\s*note_id:\s*([^|\s]+)\s*\|\s*type:\s*([^|\s]+)\s*\|\s*sub_point:\s*([^|]*)\|\s*source:\s*([^|\s]+)\s*\|\s*created:\s*([^>\s]+)\s*-->\s*$"
)


def _find_chapter_for_sub_point(sub_point_id: str) -> str:
    syllabus = read_json(SYLLABUS_FILE, default={"chapters": []})
    for ch in syllabus.get("chapters", []):
        for sp in ch.get("sub_points", []):
            if sp["id"] == sub_point_id:
                return ch["id"]
    return "general"


def parse_notes_file(md_path: Path) -> list[dict[str, Any]]:
    if not md_path.exists():
        return []
    chapter_id = md_path.stem
    lines = md_path.read_text(encoding="utf-8").replace("\r\n", "\n").splitlines()
    notes: list[dict[str, Any]] = []
    cur: dict[str, Any] | None = None
    body_lines: list[str] = []

    def flush() -> None:
        nonlocal cur, body_lines
        if cur is not None:
            text = "\n".join(body_lines).strip()
            title = cur.get("title", "")
            # Extract title from leading ### heading if present (strip legacy/current [label] prefix)
            if not title and text.startswith("### "):
                first, _, rest = text.partition("\n")
                title = strip_title_prefix(first[4:].strip())
                text = rest.strip()
            else:
                title = strip_title_prefix(title)
            cur["title"] = title
            cur["body"] = text
            notes.append(cur)
        cur = None
        body_lines = []

    for line in lines:
        m = CARD_HEADER_RE.match(line.strip())
        if m:
            flush()
            cur = {
                "note_id": m.group(1).strip(),
                "chapter_id": chapter_id,
                "type": m.group(2).strip(),
                "type_label": NOTE_TYPES.get(m.group(2).strip(), "笔记"),
                "sub_point_id": m.group(3).strip(),
                "source": m.group(4).strip(),
                "created_at": m.group(5).strip(),
                "title": "",
                "body": "",
            }
            continue
        if cur is not None:
            if line.strip() == "---":
                continue
            body_lines.append(line)

    flush()
    return notes


def serialize_notes_file(chapter_id: str, notes: list[dict[str, Any]]) -> str:
    blocks: list[str] = [f"# {chapter_id} · 个人费曼白话与高价值短卡", ""]
    for n in notes:
        ntype = n.get("type", "feynman_anchor")
        label = NOTE_TYPES.get(ntype, "笔记")
        clean_title = strip_title_prefix(n.get("title") or "")
        heading = f"### [{label}] {clean_title}" if clean_title else f"### [{label}] 个人记录"
        header = (
            f"<!-- note_id: {n['note_id']} | type: {ntype} | "
            f"sub_point: {n.get('sub_point_id', '')} | source: {n.get('source', 'user')} | "
            f"created: {n.get('created_at', now_iso())} -->"
        )
        blocks.append(header)
        blocks.append(heading)
        blocks.append((n.get("body") or "").strip())
        blocks.append("")
        blocks.append("---")
        blocks.append("")
    return "\n".join(blocks).rstrip() + "\n"


def _write_notes_file(md_path: Path, chapter_id: str, notes: list[dict[str, Any]]) -> None:
    md_path.parent.mkdir(parents=True, exist_ok=True)
    with md_path.open("w", encoding="utf-8", newline="\n") as fh:
        fh.write(serialize_notes_file(chapter_id, notes))


def list_notes(
    paths: DataPaths,
    chapter_id: str | None = None,
    note_type: str | None = None,
) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    if chapter_id:
        files = [paths.feynman_notes_dir / f"{chapter_id}.md"]
    else:
        files = sorted(paths.feynman_notes_dir.glob("*.md"))
    for f in files:
        for item in parse_notes_file(f):
            if note_type and item["type"] != note_type:
                continue
            results.append(item)
    results.sort(key=lambda x: x.get("created_at", ""), reverse=True)
    return results


def append_note(
    paths: DataPaths,
    chapter_id: str,
    note_type: str,
    title: str,
    body: str,
    sub_point_id: str = "",
    source: str = "skill_auto",
) -> dict[str, Any]:
    if note_type not in NOTE_TYPES:
        raise ValueError(f"Invalid note_type '{note_type}'. Must be one of {sorted(NOTE_TYPES)}")
    if not chapter_id and sub_point_id:
        chapter_id = _find_chapter_for_sub_point(sub_point_id)
    chapter_id = chapter_id or "general"

    md_path = paths.feynman_notes_dir / f"{chapter_id}.md"
    existing = parse_notes_file(md_path)
    note_id = f"n_{uuid.uuid4().hex[:10]}"
    clean_title = strip_title_prefix(title)
    label = NOTE_TYPES[note_type]

    item = {
        "note_id": note_id,
        "chapter_id": chapter_id,
        "type": note_type,
        "type_label": label,
        "sub_point_id": sub_point_id.strip(),
        "source": source.strip() or "skill_auto",
        "created_at": now_iso(),
        "title": clean_title or label,
        "body": body.strip(),
    }
    existing.append(item)
    _write_notes_file(md_path, chapter_id, existing)
    return item


def update_note(
    paths: DataPaths,
    note_id: str,
    title: str | None = None,
    body: str | None = None,
    note_type: str | None = None,
) -> dict[str, Any] | None:
    for md_path in sorted(paths.feynman_notes_dir.glob("*.md")):
        notes = parse_notes_file(md_path)
        for idx, item in enumerate(notes):
            if item["note_id"] == note_id:
                if note_type and note_type in NOTE_TYPES:
                    item["type"] = note_type
                    item["type_label"] = NOTE_TYPES[note_type]
                label = NOTE_TYPES.get(item["type"], "笔记")
                if title is not None:
                    item["title"] = strip_title_prefix(title) or label
                else:
                    item["title"] = strip_title_prefix(item.get("title") or "") or label
                if body is not None:
                    item["body"] = body.strip()
                notes[idx] = item
                _write_notes_file(md_path, md_path.stem, notes)
                return item
    return None


def delete_note(paths: DataPaths, note_id: str) -> bool:
    for md_path in sorted(paths.feynman_notes_dir.glob("*.md")):
        notes = parse_notes_file(md_path)
        new_notes = [n for n in notes if n["note_id"] != note_id]
        if len(new_notes) != len(notes):
            if new_notes:
                _write_notes_file(md_path, md_path.stem, new_notes)
            else:
                md_path.unlink(missing_ok=True)
            return True
    return False


def record_evaluation(
    paths: DataPaths,
    sub_point_id: str,
    result: str,
    mode: str = "feynman",
    resolve_session: bool = False,
) -> dict[str, Any]:
    mastery = read_json(paths.mastery_state, default=default_mastery_state())
    sp_map = mastery.setdefault("sub_points", {})
    prev = sp_map.get(sub_point_id)
    old_status = prev.get("status", "unlearned") if prev else "unlearned"
    updated = apply_feynman_evaluation(prev, sub_point_id, result)
    sp_map[sub_point_id] = updated
    mastery["updated_at"] = now_iso()
    write_json_atomic(paths.mastery_state, mastery)

    if resolve_session:
        pending = read_json(paths.pending_session, default=default_pending_session())
        if pending.get("status") == "pending":
            pending["status"] = "resolved"
            pending["updated_at"] = now_iso()
            write_json_atomic(paths.pending_session, pending)

    return {
        "sub_point_id": sub_point_id,
        "mode": mode,
        "old_status": old_status,
        "new_status": updated["status"],
        "next_review": updated["fsrs"]["next_review"],
        "stability": updated["fsrs"]["stability"],
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Record 408 Feynman evaluation and/or high-value note card")
    parser.add_argument("--data-dir", default=None)
    parser.add_argument("--eval", dest="do_eval", action="store_true", help="Update mastery_state.json")
    parser.add_argument("--sub-point", default="", help="Target sub_point_id")
    parser.add_argument("--result", choices=["pass", "yellow", "red"], default="pass")
    parser.add_argument("--mode", choices=["feynman", "review", "variant"], default="feynman")
    parser.add_argument("--resolve-session", action="store_true", help="Mark pending_session.json as resolved")

    parser.add_argument("--note", dest="do_note", action="store_true", help="Append structured note card")
    parser.add_argument("--chapter", default="", help="Chapter id (auto-resolved from --sub-point if omitted)")
    parser.add_argument("--type", dest="note_type", choices=sorted(NOTE_TYPES.keys()), default="feynman_anchor")
    parser.add_argument("--title", default="", help="Short card title")
    parser.add_argument("--body", default="", help="Concise 1-3 sentence card body")
    parser.add_argument("--source", default="skill_auto", help="auto_user_quote | skill_auto | user_manual")

    args = parser.parse_args(argv)
    paths = ensure_data_dir(args.data_dir)
    out: dict[str, Any] = {}
    receipt_parts: list[str] = []

    if args.do_eval:
        if not args.sub_point:
            print("Error: --eval requires --sub-point", file=sys.stderr)
            return 2
        ev = record_evaluation(
            paths,
            sub_point_id=args.sub_point,
            result=args.result,
            mode=args.mode,
            resolve_session=args.resolve_session,
        )
        out["evaluation"] = ev
        receipt_parts.append(
            f"节点 `{ev['sub_point_id']}`: {ev['old_status']} -> {ev['new_status']} (下次复习 {ev['next_review']})"
        )

    if args.do_note:
        if not args.body.strip():
            print("Error: --note requires non-empty --body", file=sys.stderr)
            return 2
        ch_id = args.chapter or (_find_chapter_for_sub_point(args.sub_point) if args.sub_point else "general")
        note = append_note(
            paths,
            chapter_id=ch_id,
            note_type=args.note_type,
            title=args.title or "个人提炼",
            body=args.body,
            sub_point_id=args.sub_point,
            source=args.source,
        )
        out["note"] = note
        receipt_parts.append(f"已存入 [{note['type_label']}] `{note['note_id']}` -> feynman_notes/{ch_id}.md")

    if not args.do_eval and not args.do_note:
        parser.print_help()
        return 1

    out["receipt"] = "[408回执] " + " | ".join(receipt_parts)
    print(json.dumps(out, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
