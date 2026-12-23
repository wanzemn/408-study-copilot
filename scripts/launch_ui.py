"""Zero-dependency local HTTP server hosting assets/ui/ and deterministic 408 APIs.

Python 3.9+ standard library only (http.server, socket, json, urllib, pathlib).
Default listens on 127.0.0.1:8408 (auto-increments if busy); pass --lan for 0.0.0.0
to access from an iPad in 3:1 landscape split-screen mode on the same Wi-Fi.
"""

from __future__ import annotations

import argparse
import base64
import json
import mimetypes
import socket
import sys
import threading
import uuid
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any
from urllib.parse import parse_qs, unquote, urlparse

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.config import (  # noqa: E402
    ASSETS_UI_DIR,
    DataPaths,
    QUESTIONS_DIR,
    SYLLABUS_FILE,
    default_mastery_state,
    default_pending_session,
    default_wrong_questions,
    ensure_data_dir,
    now_iso,
    read_json,
    write_json_atomic,
)
from scripts.fsrs_engine import (  # noqa: E402
    apply_manual_override,
    apply_quiz_outcome,
    compute_due_queue,
    default_sub_point_record,
)
from scripts.record_eval import (  # noqa: E402
    append_note,
    delete_note,
    list_notes,
    update_note,
)
from scripts.slice_textbook import slice_knowledge  # noqa: E402
from scripts.chat_bridge import (  # noqa: E402
    fetch_available_models,
    handle_chat_turn,
    public_llm_config,
    save_llm_config,
    test_llm_connection,
)

STATE_LOCK = threading.Lock()

EXTRA_MIME_TYPES = {
    ".js": "application/javascript; charset=utf-8",
    ".mjs": "application/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".html": "text/html; charset=utf-8",
    ".json": "application/json; charset=utf-8",
    ".webmanifest": "application/manifest+json; charset=utf-8",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".woff": "font/woff",
    ".ttf": "font/ttf",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".gif": "image/gif",
    ".bmp": "image/bmp",
    ".ico": "image/x-icon",
}


def _load_syllabus() -> dict[str, Any]:
    return read_json(SYLLABUS_FILE, default={"subjects": [], "chapters": [], "cross_edges": []})


def _load_chapter_questions(chapter_id: str) -> dict[str, Any] | None:
    qpath = QUESTIONS_DIR / f"{chapter_id}.json"
    if not qpath.exists():
        return None
    return read_json(qpath, default=None)


def _available_question_counts() -> dict[str, int]:
    counts: dict[str, int] = {}
    if QUESTIONS_DIR.exists():
        for qpath in QUESTIONS_DIR.glob("*.json"):
            data = read_json(qpath, default={})
            cid = data.get("chapter_id") or qpath.stem
            counts[cid] = len(data.get("questions", []))
    return counts


def build_dashboard_payload(paths: DataPaths) -> dict[str, Any]:
    syllabus = _load_syllabus()
    mastery = read_json(paths.mastery_state, default=default_mastery_state())
    wrong_q = read_json(paths.wrong_questions, default=default_wrong_questions())
    pending = read_json(paths.pending_session, default=default_pending_session())
    q_counts = _available_question_counts()
    all_notes = list_notes(paths)

    notes_by_chapter: dict[str, int] = {}
    for n in all_notes:
        cid = n["chapter_id"]
        notes_by_chapter[cid] = notes_by_chapter.get(cid, 0) + 1

    sp_states = mastery.get("sub_points", {})
    status_totals = {"unlearned": 0, "red": 0, "yellow": 0, "light_green": 0, "dark_green": 0}
    enriched_chapters = []

    for ch in syllabus.get("chapters", []):
        cid = ch["id"]
        sps_out = []
        for sp in ch.get("sub_points", []):
            spid = sp["id"]
            st = sp_states.get(spid) or default_sub_point_record(spid)
            status = st.get("status", "unlearned")
            status_totals[status] = status_totals.get(status, 0) + 1
            sps_out.append(
                {
                    **sp,
                    "chapter_id": cid,
                    "chapter_title": ch["title"],
                    "subject": ch["subject"],
                    "status": status,
                    "total_attempts": st.get("total_attempts", 0),
                    "correct_count": st.get("correct_count", 0),
                    "wrong_count": st.get("wrong_count", 0),
                    "guessed_count": st.get("guessed_count", 0),
                    "feynman_passed": bool(st.get("feynman_passed", False)),
                    "manual_override": st.get("manual_override"),
                    "fsrs": st.get("fsrs", {}),
                    "has_questions": q_counts.get(cid, 0) > 0,
                }
            )
        enriched_chapters.append(
            {
                **ch,
                "question_count": q_counts.get(cid, 0),
                "note_count": notes_by_chapter.get(cid, 0),
                "sub_points": sps_out,
            }
        )

    due_queue = compute_due_queue(syllabus, mastery, wrong_q)
    return {
        "subjects": syllabus.get("subjects", []),
        "chapters": enriched_chapters,
        "cross_edges": syllabus.get("cross_edges", []),
        "due_queue": due_queue,
        "summary": {
            "total_chapters": len(enriched_chapters),
            "ready_quiz_chapters": sum(1 for c in enriched_chapters if c["question_count"] > 0),
            "total_sub_points": sum(status_totals.values()),
            "status_counts": status_totals,
            "due_count": len(due_queue),
            "total_notes": len(all_notes),
            "raw_textbook_ready": paths.textbook_index.exists(),
        },
        "pending_session": pending,
        "data_dir": str(paths.root),
    }


def build_chapter_quiz_payload(paths: DataPaths, chapter_id: str, mode: str = "all", sub_point_filter: str = "") -> dict[str, Any] | None:
    syllabus = _load_syllabus()
    ch = next((c for c in syllabus.get("chapters", []) if c["id"] == chapter_id), None)
    if ch is None:
        return None

    qbank = _load_chapter_questions(chapter_id)
    mastery = read_json(paths.mastery_state, default=default_mastery_state())
    wrong_q = read_json(paths.wrong_questions, default=default_wrong_questions())
    wq_map = wrong_q.get("questions", {})
    sp_states = mastery.get("sub_points", {})

    raw_qs = (qbank or {}).get("questions", [])
    # Sort: real_408 recent years first, then textbook classics
    def sort_key(q: dict[str, Any]) -> tuple[int, int, str]:
        is_real = 0 if q.get("source") == "real_408" else 1
        yr = -(int(q["year"]) if q.get("year") else 0)
        return (is_real, yr, q.get("q_id", ""))

    enriched_qs = []
    for q in sorted(raw_qs, key=sort_key):
        if sub_point_filter and q.get("sub_point_id") != sub_point_filter:
            continue
        hist = wq_map.get(q["q_id"]) or {}
        was_wrong_or_guessed = (hist.get("wrong_count", 0) > 0 or hist.get("guessed_count", 0) > 0) and hist.get("status") == "active"
        if mode in ("review", "wrong") and not was_wrong_or_guessed:
            continue
        enriched_qs.append(
            {
                **q,
                "history": {
                    "attempts": hist.get("attempts", 0),
                    "wrong_count": hist.get("wrong_count", 0),
                    "guessed_count": hist.get("guessed_count", 0),
                    "last_result": hist.get("last_result"),
                    "blind_recommended": bool(was_wrong_or_guessed),
                },
            }
        )

    sp_list = []
    for sp in ch.get("sub_points", []):
        st = sp_states.get(sp["id"]) or default_sub_point_record(sp["id"])
        sp_list.append({**sp, "status": st.get("status", "unlearned"), "feynman_passed": bool(st.get("feynman_passed"))})

    # Resolve cross-linked chapter titles
    ch_by_id = {c["id"]: c for c in syllabus.get("chapters", [])}
    cross_details = [
        {"id": cid, "title": ch_by_id[cid]["title"], "subject": ch_by_id[cid]["subject"]}
        for cid in ch.get("cross_links", [])
        if cid in ch_by_id
    ]

    return {
        "chapter": {**ch, "sub_points": sp_list, "cross_link_details": cross_details},
        "mode": mode,
        "total_in_bank": len(raw_qs),
        "questions": enriched_qs,
    }


def handle_quiz_submit(paths: DataPaths, body: dict[str, Any]) -> dict[str, Any]:
    chapter_id = str(body.get("chapter_id") or "").strip()
    answers = body.get("answers") or []
    qbank = _load_chapter_questions(chapter_id)
    if not qbank:
        raise ValueError(f"Question bank not found for chapter '{chapter_id}'")

    q_by_id = {q["q_id"]: q for q in qbank.get("questions", [])}
    syllabus = _load_syllabus()
    ch = next((c for c in syllabus.get("chapters", []) if c["id"] == chapter_id), None)
    sp_name_map = {sp["id"]: sp["name"] for sp in (ch or {}).get("sub_points", [])}
    sp_feynman_map = {sp["id"]: bool(sp.get("feynman_worthy", True)) for sp in (ch or {}).get("sub_points", [])}

    with STATE_LOCK:
        mastery = read_json(paths.mastery_state, default=default_mastery_state())
        wrong_q = read_json(paths.wrong_questions, default=default_wrong_questions())
        sp_map = mastery.setdefault("sub_points", {})
        wq_map = wrong_q.setdefault("questions", {})

        graded_items = []
        sp_tally: dict[str, dict[str, int]] = {}
        problem_wall = []

        for ans in answers:
            qid = str(ans.get("q_id") or "")
            q = q_by_id.get(qid)
            if not q:
                continue
            selected = str(ans.get("selected") or "").strip().upper()
            guessed = bool(ans.get("guessed", False))
            official = str(q.get("official_answer") or "").strip().upper()
            is_correct = (selected == official)
            spid = q["sub_point_id"]

            bucket = sp_tally.setdefault(spid, {"total": 0, "wrong": 0, "guessed": 0})
            bucket["total"] += 1
            if not is_correct:
                bucket["wrong"] += 1
            elif guessed:
                bucket["guessed"] += 1

            # Update wrong_questions.json
            qrec = wq_map.get(qid) or {
                "q_id": qid,
                "chapter_id": chapter_id,
                "sub_point_id": spid,
                "attempts": 0,
                "wrong_count": 0,
                "guessed_count": 0,
                "status": "cleared",
                "history": [],
            }
            qrec["attempts"] += 1
            qrec["last_user_answer"] = selected
            qrec["last_result"] = "wrong" if not is_correct else ("guessed_correct" if guessed else "correct")
            if not is_correct:
                qrec["wrong_count"] += 1
                qrec["status"] = "active"
            elif guessed:
                qrec["guessed_count"] += 1
                qrec["status"] = "active"
            else:
                qrec["status"] = "cleared"
            qrec["history"] = (qrec.get("history", []) + [{"at": now_iso(), "selected": selected, "guessed": guessed, "correct": is_correct}])[-15:]
            wq_map[qid] = qrec

            graded = {
                "q_id": qid,
                "sub_point_id": spid,
                "sub_point_name": sp_name_map.get(spid, spid),
                "source": q.get("source"),
                "year": q.get("year"),
                "stem": q.get("stem"),
                "options": q.get("options"),
                "selected": selected,
                "official_answer": official,
                "is_correct": is_correct,
                "guessed": guessed,
                "rubric_points": q.get("rubric_points", []),
                "textbook_ref": q.get("textbook_ref", ""),
            }
            graded_items.append(graded)
            if (not is_correct) or guessed:
                problem_wall.append(graded)

        # Apply strict single-veto aggregation per sub_point_id
        sub_point_results = []
        target_sps = []
        for spid, counts in sp_tally.items():
            prev = sp_map.get(spid)
            old_status = prev.get("status", "unlearned") if prev else "unlearned"
            updated = apply_quiz_outcome(
                prev,
                sub_point_id=spid,
                total_count=counts["total"],
                wrong_count=counts["wrong"],
                guessed_count=counts["guessed"],
            )
            sp_map[spid] = updated
            if updated["status"] in ("red", "yellow") or (updated["status"] == "light_green" and sp_feynman_map.get(spid, True)):
                target_sps.append(spid)
            sub_point_results.append(
                {
                    "sub_point_id": spid,
                    "sub_point_name": sp_name_map.get(spid, spid),
                    "feynman_worthy": sp_feynman_map.get(spid, True),
                    "total": counts["total"],
                    "wrong": counts["wrong"],
                    "guessed": counts["guessed"],
                    "accuracy": round((counts["total"] - counts["wrong"]) / max(1, counts["total"]), 4),
                    "old_status": old_status,
                    "new_status": updated["status"],
                    "next_review": updated["fsrs"]["next_review"],
                }
            )

        sub_point_results.sort(key=lambda x: (-x["wrong"], -x["guessed"], x["sub_point_id"]))
        mastery["updated_at"] = now_iso()
        wrong_q["updated_at"] = now_iso()
        wrong_q["recent_sessions"] = (
            wrong_q.get("recent_sessions", [])
            + [
                {
                    "at": now_iso(),
                    "chapter_id": chapter_id,
                    "total": len(graded_items),
                    "wrong": sum(1 for g in graded_items if not g["is_correct"]),
                    "guessed": sum(1 for g in graded_items if g["is_correct"] and g["guessed"]),
                }
            ]
        )[-30:]

        write_json_atomic(paths.mastery_state, mastery)
        write_json_atomic(paths.wrong_questions, wrong_q)

        # Learner-controlled handoff: NEVER auto-stuff wrong questions into the AI chat dock.
        # Submitting a quiz strictly updates sub-point mastery & FSRS; the learner decides what to ask.
        session_id = f"sess_{uuid.uuid4().hex[:10]}"
        pending_payload = {
            "schema_version": "1.0.0",
            "session_id": session_id,
            "status": "idle",
            "trigger_mode": "qa",
            "chapter_id": chapter_id,
            "target_sub_points": [],
            "pinned_questions": [],
            "feynman_draft": "",
            "created_at": now_iso(),
            "updated_at": now_iso(),
        }
        write_json_atomic(paths.pending_session, pending_payload)

    total_n = len(graded_items)
    wrong_n = sum(1 for g in graded_items if not g["is_correct"])
    guessed_n = sum(1 for g in graded_items if g["is_correct"] and g["guessed"])
    return {
        "session_id": session_id,
        "chapter_id": chapter_id,
        "summary": {
            "total": total_n,
            "correct": total_n - wrong_n,
            "wrong": wrong_n,
            "guessed_correct": guessed_n,
            "accuracy": round((total_n - wrong_n) / max(1, total_n), 4),
        },
        "sub_point_results": sub_point_results,
        "problem_wall": problem_wall,
        "graded_items": graded_items,
        "pending_session": pending_payload,
    }


def handle_feynman_intent(paths: DataPaths, body: dict[str, Any]) -> dict[str, Any]:
    with STATE_LOCK:
        prev = read_json(paths.pending_session, default=default_pending_session())
        chapter_id = body.get("chapter_id") or prev.get("chapter_id") or "co_03_cache"
        raw_mode = str(body.get("trigger_mode") or prev.get("trigger_mode") or "qa").strip().lower()
        trigger_mode = "feynman" if raw_mode in ("feynman", "feynman_prep", "variant_drill") else "qa"
        target_sps = body.get("target_sub_points")
        if target_sps is None:
            target_sps = prev.get("target_sub_points", [])
        pinned_qs = body.get("pinned_questions")
        if pinned_qs is None:
            pinned_qs = prev.get("pinned_questions", [])
        draft = body.get("feynman_draft")
        if draft is None:
            draft = prev.get("feynman_draft", "")

        session_id = prev.get("session_id") or f"sess_{uuid.uuid4().hex[:10]}"
        is_active = bool(target_sps or pinned_qs or str(draft).strip())
        payload = {
            "schema_version": "1.0.0",
            "session_id": session_id,
            "status": "pending" if is_active else "idle",
            "trigger_mode": trigger_mode,
            "chapter_id": chapter_id,
            "target_sub_points": list(dict.fromkeys(target_sps)),
            "pinned_questions": pinned_qs,
            "feynman_draft": str(draft).strip(),
            "created_at": prev.get("created_at") or now_iso(),
            "updated_at": now_iso(),
        }
        write_json_atomic(paths.pending_session, payload)

    # Compose crisp wake prompt for external Skill Agents (Codex / Antigravity / Claude Code)
    syllabus = _load_syllabus()
    sp_name_map: dict[str, str] = {}
    sp_to_ch: dict[str, str] = {}
    ch_title_map: dict[str, str] = {}
    for c in syllabus.get("chapters", []):
        ch_title_map[c["id"]] = c["title"]
        for sp in c.get("sub_points", []):
            sp_name_map[sp["id"]] = sp["name"]
            sp_to_ch[sp["id"]] = c["id"]

    sp_names = [sp_name_map.get(s, s) for s in payload["target_sub_points"]]
    sp_text = "、".join(sp_names) if sp_names else ch_title_map.get(chapter_id, chapter_id)
    q_count = len(payload["pinned_questions"])
    if trigger_mode == "feynman":
        if payload["feynman_draft"]:
            wake_cmd = f"读取 408-study-copilot 交接单，针对「{sp_text}」审查我的闭卷费曼口述草稿并反黑话追问。"
        else:
            wake_cmd = f"读取 408-study-copilot 交接单，对微考点「{sp_text}」启动闭卷费曼检验（或隐选项变式追问）。"
    elif q_count > 0:
        wake_cmd = f"读取 408-study-copilot 交接单，拆解我主动挂入的 {q_count} 道题（考点：{sp_text}），聚焦底层原理与干扰项陷阱（不改动掌握度）。"
    else:
        wake_cmd = f"读取 408-study-copilot 交接单，针对「{sp_text}」进行 408 底层原理答疑（不改动掌握度）。"

    # Also compose self-contained full Markdown prompt for zero-Key pasting into any AI App (豆包/DeepSeek/ChatGPT)
    full_blocks = [
        f"我正在备考计算机考研 408（目标 120+），请帮我用严谨的原教材底层原理风格解答（不要输出长篇废话总结）。",
        f"- 章节：{ch_title_map.get(chapter_id, chapter_id)}",
        f"- 考点：{sp_text}",
    ]
    if trigger_mode == "feynman":
        full_blocks.append("- 模式：闭卷费曼检验（先别直接剧透答案，拦截模糊黑话，最多追问 2～3 轮）")
    if payload["feynman_draft"]:
        full_blocks.append(f"\n【我的提问 / 口述草稿】\n{payload['feynman_draft']}")
    q_cache: dict[str, dict[str, Any]] = {}
    for pq in payload["pinned_questions"][-6:]:
        qid = str(pq.get("q_id") or "")
        cid = sp_to_ch.get(str(pq.get("sub_point_id") or "")) or chapter_id
        if cid not in q_cache:
            qb = _load_chapter_questions(cid)
            q_cache[cid] = {q["q_id"]: q for q in (qb or {}).get("questions", [])}
        fq = q_cache.get(cid, {}).get(qid)
        if fq:
            opts = "\n".join(fq.get("options") or [])
            rubric = "；".join(fq.get("rubric_points") or [])
            full_blocks.append(
                f"\n---\n### 题目 {qid}\n{fq['stem']}\n{opts}\n"
                f"参考答案：{fq['official_answer']} | 我的作答：{pq.get('selected') or '未选'} | 蒙的：{'是' if pq.get('guessed') else '否'}\n"
                f"解析要点：{rubric}"
            )
    full_prompt = "\n".join(full_blocks).strip()

    return {"pending_session": payload, "wake_prompt": wake_cmd, "full_prompt": full_prompt}


def handle_node_patch(paths: DataPaths, sub_point_id: str, body: dict[str, Any]) -> dict[str, Any]:
    action = str(body.get("action") or "").strip()
    if action == "save_anchor":
        note_body = str(body.get("body") or "").strip()
        images = body.get("images") if isinstance(body.get("images"), list) else None
        if not note_body and not images:
            raise ValueError("Anchor note body or images cannot both be empty")
        chapter_id = str(body.get("chapter_id") or "").strip()
        title = str(body.get("title") or "一句话总结").strip()
        note_type = str(body.get("type") or "feynman_anchor").strip()
        with STATE_LOCK:
            note = append_note(
                paths,
                chapter_id=chapter_id,
                note_type=note_type,
                title=title,
                body=note_body,
                sub_point_id=sub_point_id,
                source="user_manual",
                images=images,
            )
        return {"ok": True, "note": note}

    with STATE_LOCK:
        mastery = read_json(paths.mastery_state, default=default_mastery_state())
        sp_map = mastery.setdefault("sub_points", {})
        updated = apply_manual_override(sp_map.get(sub_point_id), sub_point_id, action)
        sp_map[sub_point_id] = updated
        mastery["updated_at"] = now_iso()
        write_json_atomic(paths.mastery_state, mastery)
    return {"ok": True, "sub_point": updated}


def handle_backup_export(paths: DataPaths) -> dict[str, Any]:
    assets_dir = (paths.feynman_notes_dir / "assets").resolve()
    exported_notes: list[dict[str, Any]] = []
    for n in list_notes(paths):
        note_copy = dict(n)
        out_images: list[dict[str, Any]] = []
        for im in n.get("images") or []:
            if not isinstance(im, dict):
                continue
            im_copy = dict(im)
            url = str(im_copy.get("data_url") or "").strip()
            if url.startswith(("./api/notes/assets/", "/api/notes/assets/", "assets/")):
                fname = url.rsplit("/", 1)[-1]
                if fname and Path(fname).name == fname and "/" not in fname and "\\" not in fname:
                    target = (assets_dir / fname).resolve()
                    try:
                        target.relative_to(assets_dir)
                        if target.is_file():
                            raw_bytes = target.read_bytes()
                            mime = (
                                str(im_copy.get("mime_type") or "").strip()
                                or EXTRA_MIME_TYPES.get(target.suffix.lower())
                                or mimetypes.guess_type(str(target))[0]
                                or "image/jpeg"
                            )
                            b64 = base64.b64encode(raw_bytes).decode("ascii")
                            im_copy["data_url"] = f"data:{mime};base64,{b64}"
                            im_copy["mime_type"] = mime
                            out_images.append(im_copy)
                            continue
                    except ValueError:
                        continue
            elif url.startswith("data:image/"):
                out_images.append(im_copy)
        note_copy["images"] = out_images
        exported_notes.append(note_copy)

    return {
        "schema_version": "1.0.0",
        "exported_at": now_iso(),
        "source": "local_server",
        "mastery_state": read_json(paths.mastery_state, default=default_mastery_state()),
        "wrong_questions": read_json(paths.wrong_questions, default=default_wrong_questions()),
        "notes": exported_notes,
    }


def handle_backup_import(paths: DataPaths, body: dict[str, Any]) -> dict[str, Any]:
    with STATE_LOCK:
        sp_count = 0
        note_count = 0
        if isinstance(body.get("mastery_state"), dict):
            write_json_atomic(paths.mastery_state, body["mastery_state"])
            sp_count = len((body["mastery_state"].get("sub_points") or {}))
        if isinstance(body.get("wrong_questions"), dict):
            write_json_atomic(paths.wrong_questions, body["wrong_questions"])
        if isinstance(body.get("notes"), list):
            existing_ids = {n["note_id"] for n in list_notes(paths)}
            for nt in body["notes"]:
                if not isinstance(nt, dict):
                    continue
                raw_id = str(nt.get("note_id") or "").strip()
                if raw_id and raw_id in existing_ids:
                    continue
                body_txt = str(nt.get("body") or "").strip()
                nt_images = nt.get("images") if isinstance(nt.get("images"), list) else None
                if not body_txt and not nt_images:
                    continue
                created = append_note(
                    paths,
                    chapter_id=str(nt.get("chapter_id") or "co_03_cache"),
                    note_type=str(nt.get("type") or "feynman_anchor"),
                    title=str(nt.get("title") or "导入短卡"),
                    body=body_txt,
                    sub_point_id=str(nt.get("sub_point_id") or ""),
                    source=str(nt.get("source") or "backup_import"),
                    images=nt_images,
                    note_id=raw_id or None,
                    created_at=str(nt.get("created_at") or "").strip() or None,
                )
                existing_ids.add(created["note_id"])
                note_count += 1
    return {"ok": True, "imported_sub_points": sp_count, "imported_notes": note_count}


def make_handler(paths: DataPaths, ui_dir: Path):
    class CopilotHandler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def log_message(self, format: str, *args: Any) -> None:
            # Keep terminal quiet unless error
            return

        def _send_json(self, payload: Any, status: int = HTTPStatus.OK) -> None:
            raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(raw)))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.end_headers()
            self.wfile.write(raw)

        def _read_json_body(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length)
            return json.loads(raw.decode("utf-8"))

        def _serve_static(self, req_path: str) -> None:
            rel = req_path.lstrip("/") or "index.html"
            target = (ui_dir / rel).resolve()
            try:
                target.relative_to(ui_dir.resolve())
            except ValueError:
                self._send_json({"error": "Forbidden"}, HTTPStatus.FORBIDDEN)
                return

            if not target.exists() or target.is_dir():
                target = ui_dir / "index.html"
            if not target.exists():
                msg = (
                    "<h1>408 Study Copilot API Running</h1>"
                    "<p>Static frontend assets/ui/index.html is not built yet. Run npm run build in web_src/.</p>"
                ).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "text/html; charset=utf-8")
                self.send_header("Content-Length", str(len(msg)))
                self.end_headers()
                self.wfile.write(msg)
                return

            data = target.read_bytes()
            ctype = EXTRA_MIME_TYPES.get(target.suffix.lower()) or mimetypes.guess_type(str(target))[0] or "application/octet-stream"
            self.send_response(HTTPStatus.OK)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-cache" if target.suffix in (".html", ".webmanifest") or target.name == "sw.js" else "public, max-age=3600")
            self.end_headers()
            self.wfile.write(data)

        def do_OPTIONS(self) -> None:
            self.send_response(HTTPStatus.NO_CONTENT)
            self.send_header("Access-Control-Allow-Origin", "*")
            self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")
            self.send_header("Content-Length", "0")
            self.end_headers()

        def do_GET(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            qs = parse_qs(parsed.query)

            try:
                if path == "/api/health":
                    self._send_json({"ok": True, "data_dir": str(paths.root), "ui_built": (ui_dir / "index.html").exists()})
                    return
                if path == "/api/dashboard":
                    self._send_json(build_dashboard_payload(paths))
                    return
                if path.startswith("/api/chapter/") and path.endswith("/quiz"):
                    parts = path.strip("/").split("/")
                    if len(parts) == 4:
                        ch_id = parts[2]
                        mode = (qs.get("mode") or ["all"])[0]
                        sp_filter = (qs.get("sub_point") or [""])[0]
                        res = build_chapter_quiz_payload(paths, ch_id, mode=mode, sub_point_filter=sp_filter)
                        if res is None:
                            self._send_json({"error": f"Chapter not found: {ch_id}"}, HTTPStatus.NOT_FOUND)
                        else:
                            self._send_json(res)
                        return
                if path.startswith("/api/notes/assets/"):
                    raw_name = unquote(path[len("/api/notes/assets/") :])
                    if (
                        not raw_name
                        or "/" in raw_name
                        or "\\" in raw_name
                        or raw_name in (".", "..")
                        or Path(raw_name).name != raw_name
                    ):
                        self._send_json({"error": "Forbidden"}, HTTPStatus.FORBIDDEN)
                        return
                    assets_dir = (paths.feynman_notes_dir / "assets").resolve()
                    target = (assets_dir / raw_name).resolve()
                    try:
                        target.relative_to(assets_dir)
                    except ValueError:
                        self._send_json({"error": "Forbidden"}, HTTPStatus.FORBIDDEN)
                        return
                    if not target.is_file():
                        self._send_json({"error": f"Asset not found: {raw_name}"}, HTTPStatus.NOT_FOUND)
                        return
                    data = target.read_bytes()
                    ctype = (
                        EXTRA_MIME_TYPES.get(target.suffix.lower())
                        or mimetypes.guess_type(str(target))[0]
                        or "application/octet-stream"
                    )
                    self.send_response(HTTPStatus.OK)
                    self.send_header("Content-Type", ctype)
                    self.send_header("Content-Length", str(len(data)))
                    self.send_header("Cache-Control", "private, max-age=3600")
                    self.send_header("Access-Control-Allow-Origin", "*")
                    self.end_headers()
                    self.wfile.write(data)
                    return
                if path == "/api/notes":
                    ch_id = (qs.get("chapter") or [""])[0] or None
                    ntype = (qs.get("type") or [""])[0] or None
                    self._send_json({"notes": list_notes(paths, chapter_id=ch_id, note_type=ntype)})
                    return
                if path == "/api/llm/config":
                    self._send_json(public_llm_config(paths))
                    return
                if path == "/api/backup/export":
                    self._send_json(handle_backup_export(paths))
                    return
                if path == "/api/slice":
                    ref = (qs.get("ref") or [""])[0]
                    if not ref:
                        self._send_json({"error": "Missing ref query parameter"}, HTTPStatus.BAD_REQUEST)
                        return
                    self._send_json(slice_knowledge(ref, data_dir=paths.root))
                    return
                if path.startswith("/api/"):
                    self._send_json({"error": f"Unknown API endpoint: {path}"}, HTTPStatus.NOT_FOUND)
                    return
                self._serve_static(path)
            except Exception as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)

        def do_POST(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                if path == "/api/quiz/submit":
                    self._send_json(handle_quiz_submit(paths, body))
                    return
                if path == "/api/feynman/intent":
                    self._send_json(handle_feynman_intent(paths, body))
                    return
                if path == "/api/llm/config":
                    self._send_json(save_llm_config(paths, body))
                    return
                if path == "/api/llm/test":
                    self._send_json(test_llm_connection(paths, body))
                    return
                if path == "/api/llm/models":
                    self._send_json(fetch_available_models(paths, body))
                    return
                if path == "/api/chat":
                    self._send_json(handle_chat_turn(paths, body, state_lock=STATE_LOCK))
                    return
                if path == "/api/backup/import":
                    self._send_json(handle_backup_import(paths, body))
                    return
                if path == "/api/notes":
                    images = body.get("images") if isinstance(body.get("images"), list) else None
                    with STATE_LOCK:
                        note = append_note(
                            paths,
                            chapter_id=str(body.get("chapter_id") or ""),
                            note_type=str(body.get("type") or "feynman_anchor"),
                            title=str(body.get("title") or "一句话总结"),
                            body=str(body.get("body") or ""),
                            sub_point_id=str(body.get("sub_point_id") or ""),
                            source=str(body.get("source") or "user_manual"),
                            images=images,
                        )
                    self._send_json({"ok": True, "note": note}, HTTPStatus.CREATED)
                    return
                self._send_json({"error": f"Unknown POST endpoint: {path}"}, HTTPStatus.NOT_FOUND)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)

        def do_PATCH(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json_body()
                if path.startswith("/api/node/"):
                    sp_id = path[len("/api/node/") :].strip("/")
                    self._send_json(handle_node_patch(paths, sp_id, body))
                    return
                if path.startswith("/api/notes/") and not path.startswith("/api/notes/assets/"):
                    note_id = path[len("/api/notes/") :].strip("/")
                    images = (
                        body.get("images")
                        if ("images" in body and isinstance(body.get("images"), list))
                        else None
                    )
                    with STATE_LOCK:
                        updated = update_note(
                            paths,
                            note_id=note_id,
                            title=body.get("title"),
                            body=body.get("body"),
                            note_type=body.get("type"),
                            images=images,
                        )
                    if updated is None:
                        self._send_json({"error": f"Note not found: {note_id}"}, HTTPStatus.NOT_FOUND)
                    else:
                        self._send_json({"ok": True, "note": updated})
                    return
                self._send_json({"error": f"Unknown PATCH endpoint: {path}"}, HTTPStatus.NOT_FOUND)
            except ValueError as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.BAD_REQUEST)
            except Exception as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)

        def do_DELETE(self) -> None:
            parsed = urlparse(self.path)
            path = parsed.path
            try:
                if path.startswith("/api/notes/") and not path.startswith("/api/notes/assets/"):
                    note_id = path[len("/api/notes/") :].strip("/")
                    with STATE_LOCK:
                        ok = delete_note(paths, note_id)
                    if not ok:
                        self._send_json({"error": f"Note not found: {note_id}"}, HTTPStatus.NOT_FOUND)
                    else:
                        self._send_json({"ok": True, "deleted": note_id})
                    return
                self._send_json({"error": f"Unknown DELETE endpoint: {path}"}, HTTPStatus.NOT_FOUND)
            except Exception as exc:
                self._send_json({"error": str(exc)}, HTTPStatus.INTERNAL_SERVER_ERROR)

    return CopilotHandler


def find_available_port(host: str, start_port: int, max_tries: int = 20) -> int:
    for p in range(start_port, start_port + max_tries):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                s.bind((host, p))
                return p
            except OSError:
                continue
    raise RuntimeError(f"No available port found in range {start_port}..{start_port + max_tries - 1}")


def _guess_lan_ip() -> str:
    """Prefer real physical LAN IPv4 (192.168.* / 10.*) over virtual TUN (198.18.*) or Hyper-V adapters."""
    candidates: list[str] = []
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith(("127.", "169.254.", "198.18.", "198.19.")):
                candidates.append(ip)
    except OSError:
        pass
    for prefix in ("192.168.", "10."):
        for ip in candidates:
            if ip.startswith(prefix):
                return ip
    if candidates:
        return candidates[0]
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            ip = s.getsockname()[0]
            if not ip.startswith(("198.18.", "198.19.")):
                return ip
    except OSError:
        pass
    return "127.0.0.1"


def create_server(host: str = "127.0.0.1", port: int = 8408, data_dir: str | Path | None = None, ui_dir: Path | None = None) -> tuple[ThreadingHTTPServer, int, DataPaths]:
    paths = ensure_data_dir(data_dir)
    actual_port = find_available_port(host, port)
    handler = make_handler(paths, ui_dir or ASSETS_UI_DIR)
    httpd = ThreadingHTTPServer((host, actual_port), handler)
    return httpd, actual_port, paths


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Launch 408 Study Copilot local server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--lan", action="store_true", help="Bind 0.0.0.0 for iPad / LAN access")
    parser.add_argument("--port", type=int, default=8408)
    parser.add_argument("--data-dir", default=None)
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args(argv)

    host = "0.0.0.0" if args.lan else args.host
    httpd, actual_port, paths = create_server(host=host, port=args.port, data_dir=args.data_dir)
    local_url = f"http://127.0.0.1:{actual_port}"
    print(f"[408-study-copilot] Local URL : {local_url}", flush=True)
    if args.lan:
        print(f"[408-study-copilot] iPad/LAN  : http://{_guess_lan_ip()}:{actual_port}", flush=True)
    print(f"[408-study-copilot] Data Dir  : {paths.root}", flush=True)

    if not args.no_browser:
        threading.Timer(0.6, lambda: webbrowser.open(local_url)).start()

    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
