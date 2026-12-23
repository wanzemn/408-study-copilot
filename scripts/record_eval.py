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
import base64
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

MAX_NOTE_IMAGES = 4

MIME_TO_EXT = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/bmp": ".bmp",
}

EXT_TO_MIME = {
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".png": "image/png",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
}

TITLE_PREFIX_RE = re.compile(r"^(?:\[[^\]]+\]\s*)+")
NOTE_IMAGE_LINE_RE = re.compile(r"^!\[[^\]]*\]\(assets/([^/\s\\)]+)\)\s*$")
LOCAL_ASSET_URL_RE = re.compile(r"^(?:\.?/api/notes/assets/|assets/)([^/\s\\?#]+)$")
DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)
SAFE_NOTE_ID_RE = re.compile(r"[^a-zA-Z0-9_-]")


def strip_title_prefix(title: str) -> str:
    return TITLE_PREFIX_RE.sub("", (title or "").strip()).strip()


def _is_safe_asset_name(name: str) -> bool:
    if not name or "/" in name or "\\" in name or name in (".", ".."):
        return False
    return Path(name).name == name


def _mime_for_filename(filename: str) -> str:
    return EXT_TO_MIME.get(Path(filename).suffix.lower(), "image/jpeg")


def _asset_record(filename: str) -> dict[str, str]:
    return {
        "id": f"asset_{filename}",
        "data_url": f"./api/notes/assets/{filename}",
        "mime_type": _mime_for_filename(filename),
        "name": filename,
    }


def _extract_local_asset_name(img: dict[str, Any]) -> str | None:
    if not isinstance(img, dict):
        return None
    url = str(img.get("data_url") or "").strip()
    m = LOCAL_ASSET_URL_RE.match(url)
    if m:
        fname = m.group(1).strip()
        if _is_safe_asset_name(fname):
            return fname
    return None


def _get_notes_assets_dir(paths: DataPaths) -> Path:
    return paths.feynman_notes_dir / "assets"


def _persist_note_images(
    paths: DataPaths,
    note_id: str,
    images: list[dict[str, Any]] | None,
    existing_images: list[dict[str, Any]] | None = None,
) -> list[dict[str, str]]:
    if not images:
        return []
    assets_dir = _get_notes_assets_dir(paths)
    assets_dir_resolved = assets_dir.resolve()
    safe_id = SAFE_NOTE_ID_RE.sub("", note_id) or f"n_{uuid.uuid4().hex[:10]}"

    # Determine next monotonically increasing slot index so replaced images never collide with cached filenames
    idx_re = re.compile(rf"^{re.escape(safe_id)}_(\d+)\.")
    next_idx = 0
    for old_im in existing_images or []:
        old_name = str(old_im.get("name") or "") or (_extract_local_asset_name(old_im) or "")
        m_idx = idx_re.match(old_name)
        if m_idx:
            next_idx = max(next_idx, int(m_idx.group(1)) + 1)

    saved: list[dict[str, str]] = []
    used_names: set[str] = set()

    for raw in images[:MAX_NOTE_IMAGES]:
        if not isinstance(raw, dict):
            continue
        url = str(raw.get("data_url") or "").strip()
        if not url:
            continue

        # Case 1: Keep an existing local asset reference
        local_name = _extract_local_asset_name(raw)
        if local_name:
            target = (assets_dir / local_name).resolve()
            try:
                target.relative_to(assets_dir_resolved)
            except ValueError:
                continue
            if target.is_file() and local_name not in used_names:
                used_names.add(local_name)
                saved.append(_asset_record(local_name))
            continue

        # Case 2: Decode and persist a base64 data URL image
        m_data = DATA_URL_RE.match(url)
        if not m_data:
            continue
        mime = m_data.group(1).lower()
        b64_payload = re.sub(r"\s+", "", m_data.group(2))
        if not b64_payload:
            continue
        try:
            raw_bytes = base64.b64decode(b64_payload, validate=True)
        except Exception:
            try:
                raw_bytes = base64.b64decode(b64_payload)
            except Exception:
                continue
        if not raw_bytes:
            continue

        ext = MIME_TO_EXT.get(mime, ".jpg")
        assets_dir.mkdir(parents=True, exist_ok=True)
        while True:
            fname = f"{safe_id}_{next_idx}{ext}"
            next_idx += 1
            if fname not in used_names:
                break
        target = (assets_dir / fname).resolve()
        try:
            target.relative_to(assets_dir_resolved)
        except ValueError:
            continue
        target.write_bytes(raw_bytes)
        used_names.add(fname)
        saved.append(_asset_record(fname))

    return saved


def _cleanup_orphan_assets(paths: DataPaths, candidate_filenames: set[str]) -> None:
    if not candidate_filenames:
        return
    assets_dir = _get_notes_assets_dir(paths)
    if not assets_dir.exists():
        return
    assets_dir_resolved = assets_dir.resolve()

    # Collect all asset filenames still referenced by any note across all chapters
    still_referenced: set[str] = set()
    for md_path in paths.feynman_notes_dir.glob("*.md"):
        for item in parse_notes_file(md_path):
            for im in item.get("images") or []:
                fname = str(im.get("name") or "") or (_extract_local_asset_name(im) or "")
                if fname:
                    still_referenced.add(fname)

    for fname in candidate_filenames - still_referenced:
        if not _is_safe_asset_name(fname):
            continue
        target = (assets_dir / fname).resolve()
        try:
            target.relative_to(assets_dir_resolved)
        except ValueError:
            continue
        target.unlink(missing_ok=True)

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

            # Extract Obsidian-compatible local asset links ![...](assets/<filename>) into images[]
            images: list[dict[str, str]] = []
            clean_lines: list[str] = []
            for raw_line in text.splitlines():
                m_img = NOTE_IMAGE_LINE_RE.match(raw_line.strip())
                if m_img and _is_safe_asset_name(m_img.group(1)):
                    images.append(_asset_record(m_img.group(1)))
                else:
                    clean_lines.append(raw_line)

            cur["title"] = title
            cur["body"] = "\n".join(clean_lines).strip()
            cur["images"] = images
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
                "images": [],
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
        body_text = (n.get("body") or "").strip()
        if body_text:
            blocks.append(body_text)
        img_lines: list[str] = []
        for im in n.get("images") or []:
            fname = _extract_local_asset_name(im) or str(im.get("name") or "").strip()
            if _is_safe_asset_name(fname):
                img_lines.append(f"![附图](assets/{fname})")
        if img_lines:
            if body_text:
                blocks.append("")
            blocks.extend(img_lines)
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
    images: list[dict[str, Any]] | None = None,
    note_id: str | None = None,
    created_at: str | None = None,
) -> dict[str, Any]:
    if note_type not in NOTE_TYPES:
        raise ValueError(f"Invalid note_type '{note_type}'. Must be one of {sorted(NOTE_TYPES)}")
    if not chapter_id and sub_point_id:
        chapter_id = _find_chapter_for_sub_point(sub_point_id)
    chapter_id = chapter_id or "general"

    md_path = paths.feynman_notes_dir / f"{chapter_id}.md"
    existing = parse_notes_file(md_path)
    clean_note_id = SAFE_NOTE_ID_RE.sub("", (note_id or "").strip())
    final_note_id = clean_note_id or f"n_{uuid.uuid4().hex[:10]}"
    clean_title = strip_title_prefix(title)
    label = NOTE_TYPES[note_type]
    saved_images = _persist_note_images(paths, final_note_id, images)

    item = {
        "note_id": final_note_id,
        "chapter_id": chapter_id,
        "type": note_type,
        "type_label": label,
        "sub_point_id": sub_point_id.strip(),
        "source": source.strip() or "skill_auto",
        "created_at": (created_at or "").strip() or now_iso(),
        "title": clean_title or label,
        "body": body.strip(),
        "images": saved_images,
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
    images: list[dict[str, Any]] | None = None,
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
                removed_assets: set[str] = set()
                if images is not None:
                    old_images = item.get("images") or []
                    old_names = {
                        str(im.get("name") or "") or (_extract_local_asset_name(im) or "")
                        for im in old_images
                    }
                    old_names.discard("")
                    saved_images = _persist_note_images(paths, note_id, images, existing_images=old_images)
                    new_names = {im["name"] for im in saved_images if im.get("name")}
                    item["images"] = saved_images
                    removed_assets = old_names - new_names
                notes[idx] = item
                _write_notes_file(md_path, md_path.stem, notes)
                if removed_assets:
                    _cleanup_orphan_assets(paths, removed_assets)
                return item
    return None


def delete_note(paths: DataPaths, note_id: str) -> bool:
    for md_path in sorted(paths.feynman_notes_dir.glob("*.md")):
        notes = parse_notes_file(md_path)
        removed_notes = [n for n in notes if n["note_id"] == note_id]
        if removed_notes:
            new_notes = [n for n in notes if n["note_id"] != note_id]
            orphan_candidates: set[str] = set()
            for rn in removed_notes:
                for im in rn.get("images") or []:
                    fname = str(im.get("name") or "") or (_extract_local_asset_name(im) or "")
                    if fname:
                        orphan_candidates.add(fname)
            if new_notes:
                _write_notes_file(md_path, md_path.stem, new_notes)
            else:
                md_path.unlink(missing_ok=True)
            if orphan_candidates:
                _cleanup_orphan_assets(paths, orphan_candidates)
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
