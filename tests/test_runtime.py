"""Comprehensive stdlib unittest suite for 408-study-copilot runtime (Stage 2 gate)."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from datetime import date
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.config import ensure_data_dir, get_data_paths, read_json  # noqa: E402
from scripts.fsrs_engine import (  # noqa: E402
    apply_feynman_evaluation,
    apply_quiz_outcome,
    update_fsrs,
)
from scripts.launch_ui import create_server  # noqa: E402
from scripts.record_eval import append_note, delete_note, list_notes, record_evaluation, update_note  # noqa: E402
from scripts.slice_textbook import slice_knowledge  # noqa: E402


class TestFSRSEngine(unittest.TestCase):
    def test_fsrs_monotonic_intervals(self) -> None:
        d0 = date(2026, 12, 23)
        r1 = update_fsrs(None, 1, review_date=d0)
        r2 = update_fsrs(None, 2, review_date=d0)
        r3 = update_fsrs(None, 3, review_date=d0)
        r4 = update_fsrs(None, 4, review_date=d0)
        self.assertLess(r1["stability"], r2["stability"])
        self.assertLess(r2["stability"], r3["stability"])
        self.assertLess(r3["stability"], r4["stability"])
        self.assertLessEqual(r1["next_review"], r2["next_review"])
        self.assertLess(r2["next_review"], r3["next_review"])
        self.assertLess(r3["next_review"], r4["next_review"])

    def test_strict_single_veto_and_green_cap(self) -> None:
        # 5 questions, 1 wrong -> immediate RED (single veto)
        st = apply_quiz_outcome(None, "co_03_cache_write", total_count=5, wrong_count=1, guessed_count=0)
        self.assertEqual(st["status"], "red")
        self.assertFalse(st["feynman_passed"])

        # 5 questions, 0 wrong, 1 guessed -> YELLOW
        st2 = apply_quiz_outcome(st, "co_03_cache_write", total_count=5, wrong_count=0, guessed_count=1)
        self.assertEqual(st2["status"], "yellow")

        # 5 questions, 0 wrong, 0 guessed -> capped at LIGHT_GREEN (never dark_green directly)
        st3 = apply_quiz_outcome(st2, "co_03_cache_write", total_count=5, wrong_count=0, guessed_count=0)
        self.assertEqual(st3["status"], "light_green")
        self.assertFalse(st3["feynman_passed"])

        # Pass Feynman -> DARK_GREEN
        st4 = apply_feynman_evaluation(st3, "co_03_cache_write", "pass")
        self.assertEqual(st4["status"], "dark_green")
        self.assertTrue(st4["feynman_passed"])

        # Clean retest preserves DARK_GREEN
        st5 = apply_quiz_outcome(st4, "co_03_cache_write", total_count=3, wrong_count=0, guessed_count=0)
        self.assertEqual(st5["status"], "dark_green")

        # Wrong retest demotes DARK_GREEN -> RED
        st6 = apply_quiz_outcome(st5, "co_03_cache_write", total_count=3, wrong_count=1, guessed_count=0)
        self.assertEqual(st6["status"], "red")
        self.assertFalse(st6["feynman_passed"])


class TestDualTrackSlicer(unittest.TestCase):
    def test_fallback_when_no_raw_textbooks(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            ensure_data_dir(tmp)
            res = slice_knowledge("co_03_cache_write", data_dir=tmp)
            self.assertTrue(res["found"])
            self.assertEqual(res["source_mode"], "distilled_patch")
            self.assertIn("写", res["content"])

            res_map = slice_knowledge("co_03_cache_map", data_dir=tmp)
            self.assertTrue(res_map["found"])
            # Sub-point heading matcher should locate distinct sections rather than duplicating L1-75
            self.assertNotEqual(
                (res["start_line"], res["end_line"]),
                (res_map["start_line"], res_map["end_line"]),
            )

    def test_context_dedup_snapshot_and_history_compaction(self) -> None:
        from scripts.chat_bridge import _compact_history, _gather_context

        with tempfile.TemporaryDirectory() as tmp:
            paths = ensure_data_dir(tmp)
            record_evaluation(paths, "co_03_cache_write", "red", mode="feynman")
            append_note(
                paths,
                chapter_id="co_03_cache",
                note_type="pitfall_refute",
                title="读缺失也写回",
                body="替换脏块时无论读写缺失都必须写回主存。",
                sub_point_id="co_03_cache_write",
                source="user_manual",
            )
            # Duplicate refs + 8 pinned questions -> deduplicated slices & transparent >6 notice
            pinned = [
                {"q_id": f"q_{i}", "sub_point_id": "co_03_cache_write"}
                for i in range(8)
            ]
            ctx, sources = _gather_context(
                paths,
                "co_03_cache",
                ["co_03_cache_write", "co_03_cache_write"],
                pinned,
            )
            self.assertEqual(len(sources), 1)
            self.assertIn("学者当前掌握度与已有短卡", ctx)
            self.assertIn("读缺失也写回", ctx)
            self.assertIn("较早挂入题目未展开全文", ctx)

            # Long history >14 preserves 1st user premise + recent 12 turns
            msgs = [{"role": "user" if i % 2 == 0 else "assistant", "content": f"turn-{i}"} for i in range(20)]
            compacted = _compact_history(msgs, max_recent=14)
            self.assertEqual(len(compacted), 14)
            self.assertEqual(compacted[0]["content"], "turn-0")
            self.assertIn("已折叠", compacted[1]["content"])
            self.assertEqual(compacted[-1]["content"], "turn-19")

            # Multimodal encoding across all 3 native protocols
            from scripts.chat_bridge import (
                _format_anthropic_message,
                _format_gemini_message,
                _format_openai_message,
            )

            sample_img = {"data_url": "data:image/jpeg;base64,/9j/4AAQ", "mime_type": "image/jpeg"}
            mm_msg = {"role": "user", "content": "看下这道题", "images": [sample_img]}
            oa = _format_openai_message(mm_msg)
            self.assertIsInstance(oa["content"], list)
            self.assertEqual(oa["content"][1]["type"], "image_url")
            an = _format_anthropic_message(mm_msg)
            self.assertEqual(an["content"][0]["source"]["media_type"], "image/jpeg")
            gm = _format_gemini_message(mm_msg)
            self.assertEqual(gm["parts"][0]["inlineData"]["data"], "/9j/4AAQ")

    def test_raw_textbook_hit_on_local_private_dir(self) -> None:
        local_priv = get_data_paths().root
        if (local_priv / "raw_textbooks" / "textbook_index.json").exists():
            res = slice_knowledge("co_03_cache_write", data_dir=local_priv)
            self.assertTrue(res["found"])
            self.assertEqual(res["source_mode"], "raw_textbook")
            self.assertGreater(res["end_line"], res["start_line"])

    def test_token_savings_invariants(self) -> None:
        from scripts.chat_bridge import (
            _build_anthropic_system_payload,
            _compact_history,
            _extract_usage,
            _gather_context_parts,
            build_system_prompt_parts,
        )

        with tempfile.TemporaryDirectory() as tmp:
            paths = ensure_data_dir(tmp)
            # 1. Zero YAML frontmatter leakage & query-aware matching on free Q&A
            s0, d0, src0 = _gather_context_parts(
                paths,
                "co_03_cache",
                [],
                [],
                mode="qa",
                token_budget="saver",
                query_hint="写分配和非写分配的区别以及脏块写回时机",
            )
            self.assertNotIn("usage_policy:", s0)
            self.assertNotIn("textbook_anchors:", s0)
            self.assertIn("写直达", s0)
            self.assertLess(len(s0), 1800)

            # 2. Prefix cache stability: saving a new note mutates dynamic tail ONLY, keeping static prefix byte-identical!
            full_before, static_before, dyn_before = build_system_prompt_parts("qa", s0, d0, token_budget="saver")
            append_note(
                paths,
                chapter_id="co_03_cache",
                note_type="feynman_anchor",
                title="写回时机",
                body="读缺失换出脏块也要写回主存。",
                sub_point_id="co_03_cache_write",
                source="user_manual",
            )
            s1, d1, _ = _gather_context_parts(
                paths,
                "co_03_cache",
                [],
                [],
                mode="qa",
                token_budget="saver",
                query_hint="写分配和非写分配的区别以及脏块写回时机",
            )
            full_after, static_after, dyn_after = build_system_prompt_parts("qa", s1, d1, token_budget="saver")
            self.assertEqual(static_before, static_after)
            self.assertNotEqual(dyn_before, dyn_after)
            self.assertIn("写回时机", dyn_after)
            self.assertTrue(full_after.startswith(static_before))

            # 3. Anthropic cache_control block structure on static prefix >= 900 chars
            anth_sys = _build_anthropic_system_payload(full_after, static_prefix=static_after, dynamic_suffix=dyn_after)
            self.assertIsInstance(anth_sys, list)
            self.assertEqual(anth_sys[0]["cache_control"], {"type": "ephemeral"})
            self.assertEqual(anth_sys[1]["text"], dyn_after)

            # 4. Vision image recency pruning: image on turn 1 is stripped once turn 3 arrives (even if no other images!)
            img = {"data_url": "data:image/jpeg;base64,/9j/4AAQ", "mime_type": "image/jpeg"}
            turns = [
                {"role": "user", "content": "看这道题", "images": [img]},
                {"role": "assistant", "content": "解析A"},
                {"role": "user", "content": "第2步为什么"},
                {"role": "assistant", "content": "因为B"},
                {"role": "user", "content": "明白了，那变式呢"},
            ]
            comp = _compact_history(turns, max_recent=8)
            self.assertNotIn("images", comp[0])
            self.assertIn("此前附带 1 张图片", comp[0]["content"])

            # 5. Usage normalization across OpenAI/DeepSeek, Anthropic, and Gemini
            u_ds = _extract_usage(
                "openai",
                {"usage": {"prompt_tokens": 1200, "completion_tokens": 300, "prompt_cache_hit_tokens": 960, "total_tokens": 1500}},
            )
            self.assertEqual(u_ds["cached_tokens"], 960)
            u_an = _extract_usage(
                "anthropic",
                {"usage": {"input_tokens": 200, "cache_read_input_tokens": 1000, "output_tokens": 250}},
            )
            self.assertEqual(u_an["prompt_tokens"], 1200)
            self.assertEqual(u_an["cached_tokens"], 1000)
            u_gm = _extract_usage(
                "gemini",
                {"usageMetadata": {"promptTokenCount": 1100, "candidatesTokenCount": 240, "cachedContentTokenCount": 800, "thoughtsTokenCount": 400}},
            )
            self.assertEqual(u_gm["cached_tokens"], 800)
            self.assertEqual(u_gm["thinking_tokens"], 400)


class TestLocalAPIEndToEnd(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.httpd, self.port, self.paths = create_server(host="127.0.0.1", port=18408, data_dir=self.tmp.name)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.port}"

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def _req(self, method: str, path: str, body: dict | None = None) -> dict:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        req = Request(self.base + path, data=data, headers=headers, method=method)
        with urlopen(req, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8"))

    def test_full_quiz_handoff_feynman_and_notes_cycle(self) -> None:
        # 1. Dashboard loads full 4-subject galaxy
        dash = self._req("GET", "/api/dashboard")
        self.assertEqual(dash["summary"]["total_chapters"], 48)
        self.assertEqual(dash["summary"]["ready_quiz_chapters"], 48)
        self.assertEqual(dash["summary"]["total_sub_points"], 131)
        self.assertGreaterEqual(len(dash["cross_edges"]), 20)

        # 2. Fetch co_03_cache quiz (recent real 408 first)
        quiz = self._req("GET", "/api/chapter/co_03_cache/quiz")
        self.assertGreaterEqual(len(quiz["questions"]), 30)
        self.assertEqual(quiz["questions"][0]["source"], "real_408")
        self.assertGreaterEqual(quiz["questions"][0]["year"], 2024)
        real_years = [q["year"] for q in quiz["questions"] if q["source"] == "real_408"]
        self.assertEqual(real_years, sorted(real_years, reverse=True))

        # 3. Submit mixed batch: 1 wrong on write, 1 guessed on map, 1 clean on locality
        sub = self._req(
            "POST",
            "/api/quiz/submit",
            {
                "chapter_id": "co_03_cache",
                "answers": [
                    {"q_id": "408_2015_16", "selected": "A", "guessed": False},  # wrong (B) -> co_03_cache_write RED
                    {"q_id": "408_2022_14", "selected": "A", "guessed": True},   # guessed right -> co_03_cache_map YELLOW
                    {"q_id": "408_2024_16", "selected": "D", "guessed": False},  # clean right -> co_03_cache_locality LIGHT_GREEN
                ],
            },
        )
        sp_res = {r["sub_point_id"]: r["new_status"] for r in sub["sub_point_results"]}
        self.assertEqual(sp_res["co_03_cache_write"], "red")
        self.assertEqual(sp_res["co_03_cache_map"], "yellow")
        self.assertEqual(sp_res["co_03_cache_locality"], "light_green")
        self.assertEqual(len(sub["problem_wall"]), 2)
        # Learner sovereignty: quiz submit must NOT auto-stuff wrong questions into pending_session
        self.assertEqual(sub["pending_session"]["pinned_questions"], [])
        self.assertEqual(sub["pending_session"]["target_sub_points"], [])
        self.assertEqual(sub["pending_session"]["status"], "idle")

        # 4. Blind retest recommendation surfaces on previously wrong/guessed questions
        rev_quiz = self._req("GET", "/api/chapter/co_03_cache/quiz?mode=review")
        self.assertEqual(len(rev_quiz["questions"]), 2)
        self.assertTrue(all(q["history"]["blind_recommended"] for q in rev_quiz["questions"]))

        # 5. Drag/pin to right dock + 60s Feynman draft
        intent = self._req(
            "POST",
            "/api/feynman/intent",
            {
                "chapter_id": "co_03_cache",
                "trigger_mode": "feynman_prep",
                "target_sub_points": ["co_03_cache_write"],
                "pinned_questions": [{"q_id": "408_2015_16", "sub_point_id": "co_03_cache_write"}],
                "feynman_draft": "回写策略下只要发生替换且脏位为1，读缺失也会触发写回主存。",
            },
        )
        self.assertIn("闭卷费曼", intent["wake_prompt"])
        self.assertIn("408_2015_16", intent["full_prompt"])
        pending_disk = read_json(self.paths.pending_session)
        self.assertEqual(pending_disk["status"], "pending")

        # 6. Skill upgrades sub_point to dark_green and autonomously appends high-value cards
        ev = record_evaluation(self.paths, "co_03_cache_write", "pass", resolve_session=True)
        self.assertEqual(ev["new_status"], "dark_green")
        n1 = append_note(
            self.paths,
            chapter_id="co_03_cache",
            note_type="feynman_anchor",
            title="读缺失也会写回脏块",
            body="不是写缺失才写回主存，只要换出牺牲行 Valid=1 && Dirty=1 就必先写回。",
            sub_point_id="co_03_cache_write",
            source="auto_user_quote",
        )
        # Exploratory note does NOT alter mastery
        n2 = append_note(
            self.paths,
            chapter_id="co_03_cache",
            note_type="extension_insight",
            title="MESI 多核嗅探补充",
            body="多核下直写并不能自动作废其他核私有 Cache，需 MESI 总线嗅探。",
            sub_point_id="co_03_cache_write",
            source="skill_auto",
        )
        notes = self._req("GET", "/api/notes?chapter=co_03_cache")["notes"]
        self.assertEqual(len(notes), 2)

        # 7. Frontend edits & deletes note, and tests manual ignore false positive on yellow node
        upd = self._req("PATCH", f"/api/notes/{n1['note_id']}", {"body": "更新后的个人白话锚点"})
        self.assertEqual(upd["note"]["body"], "更新后的个人白话锚点")
        self._req("DELETE", f"/api/notes/{n2['note_id']}")
        self.assertEqual(len(list_notes(self.paths, chapter_id="co_03_cache")), 1)

        patched = self._req("PATCH", "/api/node/co_03_cache_map", {"action": "ignore_false_positive"})
        self.assertEqual(patched["sub_point"]["status"], "light_green")

        # 8. Dashboard reflects updated dark_green + light_green counts
        dash2 = self._req("GET", "/api/dashboard")
        self.assertEqual(dash2["summary"]["status_counts"]["dark_green"], 1)
        self.assertEqual(dash2["summary"]["status_counts"]["light_green"], 2)

        # 9. Multi-protocol LLM config, URL normalization & chat_bridge action parsing
        from scripts.chat_bridge import normalize_endpoint, parse_and_apply_actions
        self.assertEqual(
            normalize_endpoint("openai", "https://api.deepseek.com", "deepseek-chat"),
            "https://api.deepseek.com/v1/chat/completions",
        )
        self.assertEqual(
            normalize_endpoint("openai", "https://open.bigmodel.cn/api/paas/v4", "glm-4-plus"),
            "https://open.bigmodel.cn/api/paas/v4/chat/completions",
        )
        self.assertEqual(
            normalize_endpoint("anthropic", "https://api.anthropic.com", "claude-sonnet-4-20250514"),
            "https://api.anthropic.com/v1/messages",
        )
        self.assertEqual(
            normalize_endpoint("gemini", "https://generativelanguage.googleapis.com/v1beta", "gemini-2.5-flash"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
        )
        self.assertEqual(
            normalize_endpoint(
                "openai",
                "https://demo.openai.azure.com/openai/deployments/gpt4o/chat/completions?api-version=2024-10-21",
                "gpt4o",
            ),
            "https://demo.openai.azure.com/openai/deployments/gpt4o/chat/completions?api-version=2024-10-21",
        )
        cfg_before = self._req("GET", "/api/llm/config")
        self.assertFalse(cfg_before["configured"])
        self.assertGreaterEqual(len(cfg_before["presets"]), 20)
        cfg_after = self._req(
            "POST",
            "/api/llm/config",
            {
                "provider": "gemini",
                "protocol": "gemini",
                "base_url": "https://generativelanguage.googleapis.com/v1beta",
                "model": "gemini-2.5-flash",
                "api_key": "test-key-123456",
                "proxy_url": "http://127.0.0.1:7890",
            },
        )
        self.assertTrue(cfg_after["configured"])
        self.assertEqual(cfg_after["protocol"], "gemini")
        self.assertEqual(cfg_after["proxy_url"], "http://127.0.0.1:7890")

        # qa / legacy free_qa MUST ignore evals and NEVER auto-insert notes behind learner's back
        sample_reply = (
            '很好的延伸问题！\n<copilot_actions>{"evals":[{"sub_point_id":"co_03_cache_locality","result":"red"}],'
            '"notes":[{"chapter_id":"co_03_cache","sub_point_id":"co_03_cache_locality","type":"extension_insight",'
            '"title":"VIPT并行索引条件","body":"仅当Cache Index+Offset<=页内偏移时可与TLB并行。","source":"skill_auto"}]}</copilot_actions>'
        )
        cleaned, applied = parse_and_apply_actions(self.paths, sample_reply, mode="qa", default_chapter="co_03_cache")
        self.assertEqual(cleaned, "很好的延伸问题！")
        self.assertEqual(len(applied["evals"]), 0)
        self.assertEqual(len(applied["notes"]), 0)

        # feynman (and legacy feynman_prep) DOES apply evals and upgrades mastery to dark_green
        feynman_reply = (
            '讲透了！\n<copilot_actions>{"evals":[{"sub_point_id":"co_03_cache_locality","result":"pass"}],"notes":[]}</copilot_actions>'
        )
        cleaned2, applied2 = parse_and_apply_actions(self.paths, feynman_reply, mode="feynman", default_chapter="co_03_cache")
        self.assertEqual(cleaned2, "讲透了！")
        self.assertEqual(applied2["evals"][0]["new_status"], "dark_green")

        # 10. Portable Backup Export / Import round-trip (PC <-> iPad / Android PWA sync)
        exported = self._req("GET", "/api/backup/export")
        self.assertIn("mastery_state", exported)
        self.assertIn("wrong_questions", exported)
        self.assertGreaterEqual(len(exported["notes"]), 1)
        imported = self._req("POST", "/api/backup/import", exported)
        self.assertTrue(imported["ok"])
        self.assertGreaterEqual(imported["imported_sub_points"], 3)


if __name__ == "__main__":
    unittest.main()
