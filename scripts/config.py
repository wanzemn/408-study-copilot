"""Path resolution, dual-directory isolation, and atomic JSON helpers.

Runtime strictly uses Python standard library only (zero third-party dependencies).
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import tempfile
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

ENV_DATA_DIR = "COPILOT_408_DATA_DIR"
DEFAULT_DATA_DIR_NAME = "408-my-progress"

REPO_ROOT = Path(__file__).resolve().parent.parent
KNOWLEDGE_DIR = REPO_ROOT / "knowledge"
CONCEPTS_DIR = KNOWLEDGE_DIR / "concepts"
QUESTIONS_DIR = KNOWLEDGE_DIR / "questions"
SYLLABUS_FILE = KNOWLEDGE_DIR / "syllabus_408.json"
ASSETS_UI_DIR = REPO_ROOT / "assets" / "ui"


@dataclass(frozen=True)
class DataPaths:
    root: Path
    mastery_state: Path
    wrong_questions: Path
    pending_session: Path
    feynman_notes_dir: Path
    raw_textbooks_dir: Path
    textbook_index: Path


def now_iso() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def today_str() -> str:
    return datetime.now().astimezone().date().isoformat()


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def resolve_data_dir(override: str | Path | None = None) -> Path:
    if override is not None and str(override).strip():
        return Path(os.path.expanduser(str(override).strip())).resolve()
    env_val = os.environ.get(ENV_DATA_DIR, "").strip()
    if env_val:
        return Path(os.path.expanduser(env_val)).resolve()
    return (Path.home() / DEFAULT_DATA_DIR_NAME).resolve()


def get_data_paths(override: str | Path | None = None) -> DataPaths:
    root = resolve_data_dir(override)
    return DataPaths(
        root=root,
        mastery_state=root / "mastery_state.json",
        wrong_questions=root / "wrong_questions.json",
        pending_session=root / "pending_session.json",
        feynman_notes_dir=root / "feynman_notes",
        raw_textbooks_dir=root / "raw_textbooks",
        textbook_index=root / "raw_textbooks" / "textbook_index.json",
    )


def default_mastery_state() -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "updated_at": now_iso(),
        "sub_points": {},
    }


def default_wrong_questions() -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "updated_at": now_iso(),
        "questions": {},
        "recent_sessions": [],
    }


def default_pending_session() -> dict[str, Any]:
    return {
        "schema_version": "1.0.0",
        "session_id": None,
        "status": "idle",
        "trigger_mode": None,
        "chapter_id": None,
        "target_sub_points": [],
        "pinned_questions": [],
        "feynman_draft": "",
        "created_at": None,
        "updated_at": now_iso(),
    }


def read_json(path: Path, default: Any = None) -> Any:
    if not path.exists():
        return default
    with path.open("r", encoding="utf-8") as fh:
        return json.load(fh)


def write_json_atomic(path: Path, payload: Any) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp_name = tempfile.mkstemp(prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent))
    tmp_path = Path(tmp_name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8", newline="\n") as fh:
            json.dump(payload, fh, ensure_ascii=False, indent=2)
            fh.write("\n")
        os.replace(tmp_path, path)
    except Exception:
        if tmp_path.exists():
            try:
                tmp_path.unlink()
            except OSError:
                pass
        raise


def ensure_data_dir(override: str | Path | None = None) -> DataPaths:
    paths = get_data_paths(override)
    paths.root.mkdir(parents=True, exist_ok=True)
    paths.feynman_notes_dir.mkdir(parents=True, exist_ok=True)
    paths.raw_textbooks_dir.mkdir(parents=True, exist_ok=True)

    if not paths.mastery_state.exists():
        write_json_atomic(paths.mastery_state, default_mastery_state())
    if not paths.wrong_questions.exists():
        write_json_atomic(paths.wrong_questions, default_wrong_questions())
    if not paths.pending_session.exists():
        write_json_atomic(paths.pending_session, default_pending_session())

    return paths


def check_config(override: str | Path | None = None) -> dict[str, Any]:
    paths = ensure_data_dir(override)
    repo_resolved = REPO_ROOT.resolve()
    try:
        paths.root.relative_to(repo_resolved)
        isolated = False
    except ValueError:
        isolated = True
    return {
        "repo_root": str(repo_resolved),
        "data_dir": str(paths.root),
        "env_var_set": bool(os.environ.get(ENV_DATA_DIR, "").strip()),
        "env_var_value": os.environ.get(ENV_DATA_DIR, ""),
        "physically_isolated": isolated,
        "syllabus_exists": SYLLABUS_FILE.exists(),
        "concepts_dir_exists": CONCEPTS_DIR.exists(),
        "questions_dir_exists": QUESTIONS_DIR.exists(),
        "ui_built": (ASSETS_UI_DIR / "index.html").exists(),
        "textbook_index_exists": paths.textbook_index.exists(),
        "files_initialized": {
            "mastery_state": paths.mastery_state.exists(),
            "wrong_questions": paths.wrong_questions.exists(),
            "pending_session": paths.pending_session.exists(),
        },
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="408 Study Copilot configuration check")
    parser.add_argument("--check", action="store_true", help="Initialize and print resolved paths")
    parser.add_argument("--data-dir", default=None, help="Optional override for private data dir")
    args = parser.parse_args(argv)
    info = check_config(args.data_dir)
    print(json.dumps(info, ensure_ascii=False, indent=2))
    return 0 if info["physically_isolated"] else 2


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
