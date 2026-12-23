"""Build compact static_knowledge.json for zero-config offline PWA mode (iPad / Android / GitHub Pages).

Packs ONLY shared open-source static knowledge (never private user data or raw textbooks):
  - knowledge/syllabus_408.json
  - knowledge/questions/*.json
  - knowledge/concepts/*.md (via manifest.json)
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parent.parent
KNOWLEDGE_DIR = REPO_ROOT / "knowledge"
OUTPUT_PATH = REPO_ROOT / "web_src" / "public" / "static_knowledge.json"


def build_bundle() -> dict[str, Any]:
    syllabus_path = KNOWLEDGE_DIR / "syllabus_408.json"
    syllabus = json.loads(syllabus_path.read_text(encoding="utf-8"))

    questions_by_chapter: dict[str, Any] = {}
    q_dir = KNOWLEDGE_DIR / "questions"
    if q_dir.exists():
        for qfile in sorted(q_dir.glob("*.json")):
            data = json.loads(qfile.read_text(encoding="utf-8"))
            ch_id = str(data.get("chapter_id") or qfile.stem)
            questions_by_chapter[ch_id] = data

    concepts: dict[str, dict[str, str]] = {}
    c_dir = KNOWLEDGE_DIR / "concepts"
    manifest_path = c_dir / "manifest.json"
    if manifest_path.exists():
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        for item in manifest.get("concepts", []):
            cid = str(item.get("id") or "").strip()
            rel = str(item.get("file") or "").strip()
            if not cid or not rel:
                continue
            fpath = c_dir / rel
            if fpath.exists():
                concepts[cid] = {
                    "id": cid,
                    "title": str(item.get("title") or cid),
                    "file": rel,
                    "content": fpath.read_text(encoding="utf-8"),
                }
    # Also sweep any standalone .md not in manifest
    if c_dir.exists():
        for md in sorted(c_dir.rglob("*.md")):
            cid = md.stem
            if cid not in concepts:
                concepts[cid] = {
                    "id": cid,
                    "title": cid,
                    "file": md.relative_to(c_dir).as_posix(),
                    "content": md.read_text(encoding="utf-8"),
                }

    bundle = {
        "schema_version": "1.0.0",
        "syllabus": syllabus,
        "questions_by_chapter": questions_by_chapter,
        "concepts": concepts,
    }
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    with OUTPUT_PATH.open("w", encoding="utf-8", newline="\n") as fh:
        json.dump(bundle, fh, ensure_ascii=False, separators=(",", ":"))
    return {
        "output": str(OUTPUT_PATH),
        "size_kb": round(OUTPUT_PATH.stat().st_size / 1024.0, 1),
        "chapters": len(syllabus.get("chapters", [])),
        "question_banks": len(questions_by_chapter),
        "concepts": len(concepts),
    }


def main() -> int:
    stats = build_bundle()
    print(json.dumps(stats, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
