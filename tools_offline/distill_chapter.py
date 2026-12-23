"""Validate and summarize chapter question banks against syllabus_408.json.

Developer offline tool (zero third-party dependencies).
Checks schema integrity, unique q_ids, sub_point coverage, answer validity,
source purity (real_408 + textbook only), and textbook/concept anchor alignment.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(REPO_ROOT))
from scripts.config import CONCEPTS_DIR, QUESTIONS_DIR, SYLLABUS_FILE, read_json  # noqa: E402

ALLOWED_SOURCES = {"real_408", "textbook"}
ALLOWED_TYPES = {"single_choice", "subjective"}
ALLOWED_CHOICES = {"A", "B", "C", "D"}


def validate_chapter_file(q_path: Path) -> tuple[bool, dict]:
    syllabus = read_json(SYLLABUS_FILE, default={})
    chapters_by_id = {ch["id"]: ch for ch in syllabus.get("chapters", [])}
    manifest = read_json(CONCEPTS_DIR / "manifest.json", default={"concepts": []})
    valid_concepts = {c["id"] for c in manifest.get("concepts", [])}

    data = read_json(q_path, default={})
    ch_id = data.get("chapter_id", "")
    questions = data.get("questions", [])
    errors: list[str] = []
    warnings: list[str] = []

    if ch_id not in chapters_by_id:
        errors.append(f"Unknown chapter_id: {ch_id}")
        valid_sps = set()
    else:
        valid_sps = {sp["id"] for sp in chapters_by_id[ch_id].get("sub_points", [])}

    seen_ids = set()
    sp_counter = Counter()
    src_counter = Counter()
    year_counter = Counter()

    for idx, q in enumerate(questions, start=1):
        qid = q.get("q_id", f"<missing#{idx}>")
        if qid in seen_ids:
            errors.append(f"Duplicate q_id: {qid}")
        seen_ids.add(qid)

        src = q.get("source")
        if src not in ALLOWED_SOURCES:
            errors.append(f"{qid}: invalid source '{src}' (allowed: {sorted(ALLOWED_SOURCES)})")
        else:
            src_counter[src] += 1

        qtype = q.get("q_type")
        if qtype not in ALLOWED_TYPES:
            errors.append(f"{qid}: invalid q_type '{qtype}'")

        sp_id = q.get("sub_point_id")
        if valid_sps and sp_id not in valid_sps:
            errors.append(f"{qid}: sub_point_id '{sp_id}' not in chapter '{ch_id}'")
        else:
            sp_counter[sp_id] += 1

        if not (q.get("stem") or "").strip():
            errors.append(f"{qid}: empty stem")

        if qtype == "single_choice":
            opts = q.get("options") or []
            if len(opts) != 4:
                errors.append(f"{qid}: expected 4 options, got {len(opts)}")
            ans = (q.get("official_answer") or "").strip().upper()
            if ans not in ALLOWED_CHOICES:
                errors.append(f"{qid}: invalid official_answer '{ans}'")

        rubric = q.get("rubric_points") or []
        if not rubric:
            errors.append(f"{qid}: missing rubric_points")

        csec = (q.get("concept_section") or "").split("#")[0]
        if csec and csec not in valid_concepts:
            warnings.append(f"{qid}: concept_section base '{csec}' not found in concepts/manifest.json")

        yr = q.get("year")
        if yr:
            year_counter[str(yr)] += 1

    # Check every sub_point has coverage
    uncovered = sorted(valid_sps - set(sp_counter.keys()))
    if uncovered:
        warnings.append(f"Uncovered sub_points in {ch_id}: {uncovered}")

    summary = {
        "file": str(q_path),
        "chapter_id": ch_id,
        "total_questions": len(questions),
        "by_source": dict(src_counter),
        "by_sub_point": dict(sp_counter),
        "years_covered": sorted(year_counter.keys(), reverse=True),
        "errors": errors,
        "warnings": warnings,
        "passed": len(errors) == 0,
    }
    return len(errors) == 0, summary


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Validate 408 question bank JSON files")
    parser.add_argument("--chapter", default=None, help="Specific chapter_id (e.g. co_03_cache)")
    parser.add_argument("--validate", action="store_true", help="Run schema & coverage checks")
    args = parser.parse_args(argv)

    targets = [QUESTIONS_DIR / f"{args.chapter}.json"] if args.chapter else sorted(QUESTIONS_DIR.glob("*.json"))
    if not targets:
        print(json.dumps({"error": "No question bank files found"}, ensure_ascii=False))
        return 1

    all_ok = True
    reports = []
    for path in targets:
        ok, rep = validate_chapter_file(path)
        all_ok = all_ok and ok
        reports.append(rep)

    print(json.dumps({"all_passed": all_ok, "reports": reports}, ensure_ascii=False, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
