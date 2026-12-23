"""Deterministic FSRS-4.5 scheduler and strict single-veto mastery state machine.

Zero third-party dependencies (Python 3.9+ stdlib only).
Color levels:
  - unlearned   (gray):  never tested
  - red         (red):   any wrong answer >= 1 in latest quiz or severe dialogue gap -> FSRS Again (1)
  - yellow      (amber): 0 wrong but >= 1 guessed, or minor dialogue stall -> FSRS Hard (2)
  - light_green (mint):  100% correct & 0 guessed (quiz cap; never directly dark_green) -> FSRS Good (3)
  - dark_green  (jade):  passed closed-book anti-jargon Feynman check -> FSRS Easy (4)
"""

from __future__ import annotations

import math
from datetime import date, datetime, timedelta
from typing import Any

from scripts.config import now_iso, today_str

# Simplified deterministic FSRS-4.5 calibrated parameters (days)
INIT_STABILITY = {1: 0.5, 2: 1.5, 3: 3.5, 4: 8.0}
STATUS_PRIORITY = {"red": 0, "yellow": 1, "light_green": 2, "dark_green": 3, "unlearned": 4}


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _parse_date(val: str | None) -> date | None:
    if not val:
        return None
    try:
        return date.fromisoformat(val[:10])
    except ValueError:
        return None


def default_sub_point_record(sub_point_id: str) -> dict[str, Any]:
    return {
        "sub_point_id": sub_point_id,
        "status": "unlearned",
        "total_attempts": 0,
        "correct_count": 0,
        "wrong_count": 0,
        "guessed_count": 0,
        "last_quiz_total": 0,
        "last_quiz_wrong": 0,
        "last_quiz_guessed": 0,
        "feynman_passed": False,
        "feynman_count": 0,
        "manual_override": None,
        "fsrs": {
            "stability": 0.0,
            "difficulty": 5.0,
            "reps": 0,
            "lapses": 0,
            "last_rating": None,
            "last_review": None,
            "next_review": None,
        },
        "updated_at": now_iso(),
    }


def update_fsrs(fsrs_state: dict[str, Any] | None, rating: int, review_date: date | None = None) -> dict[str, Any]:
    """Deterministically compute next FSRS stability, difficulty, and next_review date.

    rating: 1=Again, 2=Hard, 3=Good, 4=Easy
    """
    if rating not in (1, 2, 3, 4):
        raise ValueError(f"Invalid FSRS rating: {rating}")

    today = review_date or date.today()
    prev = dict(fsrs_state or {})
    s = float(prev.get("stability") or 0.0)
    d = float(prev.get("difficulty") or 5.0)
    reps = int(prev.get("reps") or 0)
    lapses = int(prev.get("lapses") or 0)
    last_dt = _parse_date(prev.get("last_review"))

    if reps == 0 or s <= 0.0:
        new_s = INIT_STABILITY[rating]
        new_d = _clamp(5.0 - 1.15 * (rating - 3), 1.0, 10.0)
        new_reps = 1
        new_lapses = lapses + (1 if rating == 1 else 0)
    else:
        elapsed = max(0, (today - last_dt).days) if last_dt else 1
        retrievability = math.pow(1.0 + elapsed / max(0.5, 9.0 * s), -1.0)
        # Difficulty mean reversion toward 5.0
        d_delta = -0.65 * (rating - 3)
        new_d = _clamp(0.9 * (d + d_delta) + 0.1 * 5.0, 1.0, 10.0)

        if rating == 1:
            # Lapse: sharp stability drop so weak points resurface next day
            new_s = max(0.5, min(1.5, 0.28 * s))
            new_lapses = lapses + 1
            new_reps = reps + 1
        else:
            # Successful recall growth factor modulated by difficulty and retrievability
            hard_penalty = 0.72 if rating == 2 else 1.0
            easy_bonus = 1.45 if rating == 4 else 1.0
            growth = (
                math.exp(0.55)
                * (11.0 - new_d)
                * math.pow(max(s, 0.5), -0.18)
                * (math.exp(0.95 * (1.0 - retrievability)) - 0.15)
                * hard_penalty
                * easy_bonus
            )
            growth = max(0.25 if rating == 2 else 0.55, growth)
            new_s = min(365.0, s * (1.0 + growth))
            new_reps = reps + 1
            new_lapses = lapses

    if rating == 1:
        interval_days = 1
    elif rating == 2:
        interval_days = max(1, min(7, int(round(new_s))))
    elif rating == 3:
        interval_days = max(2, int(round(new_s)))
    else:
        interval_days = max(4, int(round(new_s)))

    next_dt = today + timedelta(days=interval_days)
    return {
        "stability": round(new_s, 3),
        "difficulty": round(new_d, 3),
        "reps": new_reps,
        "lapses": new_lapses,
        "last_rating": rating,
        "last_review": today.isoformat(),
        "next_review": next_dt.isoformat(),
    }


def apply_quiz_outcome(
    prev_record: dict[str, Any] | None,
    sub_point_id: str,
    total_count: int,
    wrong_count: int,
    guessed_count: int,
    review_date: date | None = None,
) -> dict[str, Any]:
    """Apply strict single-veto aggregation rule for a sub_point after quiz submission.

    - wrong_count >= 1 -> red (Again=1), clears feynman_passed
    - wrong_count == 0 and guessed_count >= 1 -> yellow (Hard=2), clears feynman_passed
    - wrong_count == 0 and guessed_count == 0 -> light_green (Good=3) cap;
      if already dark_green & feynman_passed, preserve dark_green (Easy=4)
    """
    rec = dict(prev_record) if prev_record else default_sub_point_record(sub_point_id)
    correct = max(0, total_count - wrong_count)
    rec["total_attempts"] = int(rec.get("total_attempts", 0)) + total_count
    rec["correct_count"] = int(rec.get("correct_count", 0)) + correct
    rec["wrong_count"] = int(rec.get("wrong_count", 0)) + wrong_count
    rec["guessed_count"] = int(rec.get("guessed_count", 0)) + guessed_count
    rec["last_quiz_total"] = total_count
    rec["last_quiz_wrong"] = wrong_count
    rec["last_quiz_guessed"] = guessed_count
    rec["manual_override"] = None

    was_dark_green = rec.get("status") == "dark_green" and bool(rec.get("feynman_passed"))

    if wrong_count >= 1:
        new_status = "red"
        rating = 1
        rec["feynman_passed"] = False
    elif guessed_count >= 1:
        new_status = "yellow"
        rating = 2
        rec["feynman_passed"] = False
    else:
        if was_dark_green:
            new_status = "dark_green"
            rating = 4
        else:
            new_status = "light_green"
            rating = 3

    rec["status"] = new_status
    rec["fsrs"] = update_fsrs(rec.get("fsrs"), rating, review_date=review_date)
    rec["updated_at"] = now_iso()
    return rec


def apply_feynman_evaluation(
    prev_record: dict[str, Any] | None,
    sub_point_id: str,
    result: str,
    review_date: date | None = None,
) -> dict[str, Any]:
    """Update mastery from Skill's closed-book Feynman / review / variant evaluation.

    result: 'pass' | 'yellow' | 'red'
    """
    rec = dict(prev_record) if prev_record else default_sub_point_record(sub_point_id)
    rec["manual_override"] = None

    if result == "pass":
        rec["status"] = "dark_green"
        rec["feynman_passed"] = True
        rec["feynman_count"] = int(rec.get("feynman_count", 0)) + 1
        rating = 4
    elif result == "yellow":
        rec["status"] = "yellow"
        rec["feynman_passed"] = False
        rating = 2
    elif result == "red":
        rec["status"] = "red"
        rec["feynman_passed"] = False
        rating = 1
    else:
        raise ValueError(f"Unsupported evaluation result: {result}")

    rec["fsrs"] = update_fsrs(rec.get("fsrs"), rating, review_date=review_date)
    rec["updated_at"] = now_iso()
    return rec


def apply_manual_override(
    prev_record: dict[str, Any] | None,
    sub_point_id: str,
    action: str,
    review_date: date | None = None,
) -> dict[str, Any]:
    """Manual high-SNR override from frontend ('ignore_false_positive' | 'mark_mastered' | 'reset')."""
    rec = dict(prev_record) if prev_record else default_sub_point_record(sub_point_id)
    if action == "ignore_false_positive":
        rec["manual_override"] = "ignored_false_positive"
        if rec.get("status") in ("red", "yellow"):
            rec["status"] = "light_green"
        rec["fsrs"] = update_fsrs(rec.get("fsrs"), 3, review_date=review_date)
    elif action == "mark_mastered":
        rec["manual_override"] = "mastered"
        rec["status"] = "dark_green"
        rec["feynman_passed"] = True
        rec["fsrs"] = update_fsrs(rec.get("fsrs"), 4, review_date=review_date)
    elif action == "reset":
        rec = default_sub_point_record(sub_point_id)
    else:
        raise ValueError(f"Unknown manual action: {action}")
    rec["updated_at"] = now_iso()
    return rec


def compute_due_queue(
    syllabus: dict[str, Any],
    mastery_state: dict[str, Any],
    wrong_questions: dict[str, Any],
    as_of: str | None = None,
) -> list[dict[str, Any]]:
    """Build prioritized FSRS due review queue across all 4 subjects."""
    today_dt = _parse_date(as_of) or _parse_date(today_str()) or date.today()
    sp_states = mastery_state.get("sub_points", {})
    wq_map = wrong_questions.get("questions", {})

    # Map sub_point_id -> active wrong/guessed question IDs
    sp_wrong_qids: dict[str, list[str]] = {}
    for qid, qrec in wq_map.items():
        if qrec.get("status") == "active" and (qrec.get("wrong_count", 0) > 0 or qrec.get("guessed_count", 0) > 0):
            spid = qrec.get("sub_point_id", "")
            if spid:
                sp_wrong_qids.setdefault(spid, []).append(qid)

    queue: list[dict[str, Any]] = []
    for ch in syllabus.get("chapters", []):
        for sp in ch.get("sub_points", []):
            spid = sp["id"]
            st = sp_states.get(spid)
            if not st or st.get("status") == "unlearned":
                continue
            if st.get("manual_override") == "ignored_false_positive":
                continue
            fsrs = st.get("fsrs") or {}
            next_dt = _parse_date(fsrs.get("next_review"))
            status = st.get("status", "unlearned")
            is_overdue = (next_dt is not None and next_dt <= today_dt)
            # Red/yellow items with active wrong questions always surface immediately as priority review
            needs_immediate = status in ("red", "yellow") and (is_overdue or bool(sp_wrong_qids.get(spid)))
            if is_overdue or needs_immediate:
                overdue_days = (today_dt - next_dt).days if next_dt else 0
                queue.append(
                    {
                        "sub_point_id": spid,
                        "sub_point_name": sp["name"],
                        "chapter_id": ch["id"],
                        "chapter_title": ch["title"],
                        "subject": ch["subject"],
                        "status": status,
                        "feynman_worthy": bool(sp.get("feynman_worthy", True)),
                        "next_review": fsrs.get("next_review"),
                        "overdue_days": overdue_days,
                        "stability": fsrs.get("stability", 0.0),
                        "wrong_q_ids": sp_wrong_qids.get(spid, []),
                        "reason": "盲区红点待修复" if status == "red" else ("蒙题黄点待加固" if status == "yellow" else "FSRS 遗忘临界点到期"),
                    }
                )

    queue.sort(
        key=lambda item: (
            STATUS_PRIORITY.get(item["status"], 9),
            -item["overdue_days"],
            -len(item["wrong_q_ids"]),
            item["sub_point_id"],
        )
    )
    return queue
