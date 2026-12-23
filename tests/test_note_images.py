"""Focused end-to-end tests for Notes image attachments, asset serving, cleanup, and backup round-trip."""

from __future__ import annotations

import base64
import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from scripts.launch_ui import create_server  # noqa: E402
from scripts.record_eval import list_notes, parse_notes_file  # noqa: E402

SAMPLE_JPG_BYTES = b"\xff\xd8\xff\xe0\x00\x10JFIF\x00\x01\x01\x00\x00\x01\x00\x01\x00\x00\xff\xd9"
SAMPLE_PNG_BYTES = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xff\xff?"
    b"\x00\x05\xfe\x02\xfeA\x89\x18\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)
SAMPLE_WEBP_BYTES = b"RIFF\x14\x00\x00\x00WEBPVP8 \x08\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00\x00"


def _make_data_url(mime: str, raw: bytes) -> str:
    return f"data:{mime};base64,{base64.b64encode(raw).decode('ascii')}"


class TestNoteImagesEndToEnd(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.httpd, self.port, self.paths = create_server(host="127.0.0.1", port=18508, data_dir=self.tmp.name)
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.port}"

    def tearDown(self) -> None:
        self.httpd.shutdown()
        self.httpd.server_close()
        self.tmp.cleanup()

    def _req_json(self, method: str, path: str, body: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        headers = {"Content-Type": "application/json"} if body is not None else {}
        req = Request(self.base + path, data=data, headers=headers, method=method)
        with urlopen(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def _req_raw(self, path: str) -> tuple[int, str, bytes]:
        req = Request(self.base + path, method="GET")
        with urlopen(req, timeout=5) as resp:
            return resp.status, resp.headers.get("Content-Type", ""), resp.read()

    def test_note_image_lifecycle_and_backup_roundtrip(self) -> None:
        jpg_url = _make_data_url("image/jpeg", SAMPLE_JPG_BYTES)
        png_url = _make_data_url("image/png", SAMPLE_PNG_BYTES)
        webp_url = _make_data_url("image/webp", SAMPLE_WEBP_BYTES)

        # 1. Create note with 2 images (JPEG + PNG)
        status, created = self._req_json(
            "POST",
            "/api/notes",
            {
                "chapter_id": "co_03_cache",
                "sub_point_id": "co_03_cache_write",
                "type": "pitfall_refute",
                "title": "写回法读缺失也写回",
                "body": "替换脏块时无论读缺失还是写缺失都要先写回主存。",
                "images": [
                    {"id": "tmp_1", "data_url": jpg_url, "mime_type": "image/jpeg", "name": "cache.jpg"},
                    {"id": "tmp_2", "data_url": png_url, "mime_type": "image/png", "name": "diagram.png"},
                ],
            },
        )
        self.assertEqual(status, 201)
        note = created["note"]
        note_id = note["note_id"]
        self.assertEqual(len(note["images"]), 2)
        f0 = f"{note_id}_0.jpg"
        f1 = f"{note_id}_1.png"
        self.assertEqual(note["images"][0]["name"], f0)
        self.assertEqual(note["images"][0]["data_url"], f"./api/notes/assets/{f0}")
        self.assertEqual(note["images"][1]["name"], f1)
        self.assertEqual(note["images"][1]["data_url"], f"./api/notes/assets/{f1}")

        assets_dir = self.paths.feynman_notes_dir / "assets"
        self.assertEqual((assets_dir / f0).read_bytes(), SAMPLE_JPG_BYTES)
        self.assertEqual((assets_dir / f1).read_bytes(), SAMPLE_PNG_BYTES)

        # Verify Obsidian-compatible Markdown link on disk
        md_text = (self.paths.feynman_notes_dir / "co_03_cache.md").read_text(encoding="utf-8")
        self.assertIn(f"![附图](assets/{f0})", md_text)
        self.assertIn(f"![附图](assets/{f1})", md_text)

        # 2. List notes strips image lines from body & returns clean images[]
        _, listed = self._req_json("GET", "/api/notes?chapter=co_03_cache")
        self.assertEqual(len(listed["notes"]), 1)
        n_listed = listed["notes"][0]
        self.assertNotIn("![附图]", n_listed["body"])
        self.assertEqual(n_listed["body"], "替换脏块时无论读缺失还是写缺失都要先写回主存。")
        self.assertEqual(len(n_listed["images"]), 2)

        # 3. Serve image assets + strict path traversal rejection
        st_img, ctype_jpg, raw_jpg = self._req_raw(f"/api/notes/assets/{f0}")
        self.assertEqual(st_img, 200)
        self.assertEqual(ctype_jpg, "image/jpeg")
        self.assertEqual(raw_jpg, SAMPLE_JPG_BYTES)

        st_png, ctype_png, raw_png = self._req_raw(f"/api/notes/assets/{f1}")
        self.assertEqual(st_png, 200)
        self.assertEqual(ctype_png, "image/png")
        self.assertEqual(raw_png, SAMPLE_PNG_BYTES)

        for bad_path in (
            "/api/notes/assets/..%2Fmastery_state.json",
            "/api/notes/assets/..%5Cmastery_state.json",
            "/api/notes/assets/sub/file.jpg",
            "/api/notes/assets/..",
        ):
            with self.assertRaises(HTTPError) as ctx:
                self._req_raw(bad_path)
            self.assertEqual(ctx.exception.code, 403, f"Expected 403 for {bad_path}")

        with self.assertRaises(HTTPError) as ctx_404:
            self._req_raw("/api/notes/assets/does_not_exist.jpg")
        self.assertEqual(ctx_404.exception.code, 404)

        # 4. Legacy text-only PATCH preserves existing images untouched
        _, upd_text = self._req_json("PATCH", f"/api/notes/{note_id}", {"body": "修订后的文本内容"})
        self.assertEqual(upd_text["note"]["body"], "修订后的文本内容")
        self.assertEqual(len(upd_text["note"]["images"]), 2)
        self.assertTrue((assets_dir / f0).is_file())
        self.assertTrue((assets_dir / f1).is_file())

        # 5. Update images: keep f1, remove f0, add new WebP -> f0 deleted, new file gets _2.webp
        _, upd_imgs = self._req_json(
            "PATCH",
            f"/api/notes/{note_id}",
            {
                "body": "保留图2并新增图3",
                "images": [
                    upd_text["note"]["images"][1],
                    {"id": "tmp_3", "data_url": webp_url, "mime_type": "image/webp", "name": "new.webp"},
                ],
            },
        )
        f2 = f"{note_id}_2.webp"
        self.assertEqual([im["name"] for im in upd_imgs["note"]["images"]], [f1, f2])
        self.assertFalse((assets_dir / f0).exists(), "Removed asset must be deleted")
        self.assertTrue((assets_dir / f1).is_file(), "Kept asset must remain")
        self.assertEqual((assets_dir / f2).read_bytes(), SAMPLE_WEBP_BYTES)

        # 6. save_anchor image-only note + max-4 cap enforcement
        _, anchor_res = self._req_json(
            "PATCH",
            "/api/node/co_03_cache_map",
            {
                "action": "save_anchor",
                "chapter_id": "co_03_cache",
                "title": "纯图推导笔记",
                "body": "",
                "images": [
                    {"id": f"cap_{i}", "data_url": jpg_url, "mime_type": "image/jpeg", "name": f"p{i}.jpg"}
                    for i in range(6)
                ],
            },
        )
        self.assertTrue(anchor_res["ok"])
        anchor_note = anchor_res["note"]
        self.assertEqual(anchor_note["body"], "")
        self.assertEqual(len(anchor_note["images"]), 4)

        # 7. Export backup converts local assets -> base64 data_url, and Import into fresh dir restores files losslessly
        _, exported = self._req_json("GET", "/api/backup/export")
        exp_by_id = {n["note_id"]: n for n in exported["notes"]}
        self.assertIn(note_id, exp_by_id)
        exp_imgs = exp_by_id[note_id]["images"]
        self.assertEqual(len(exp_imgs), 2)
        self.assertEqual(exp_imgs[0]["data_url"], png_url)
        self.assertEqual(exp_imgs[1]["data_url"], webp_url)

        with tempfile.TemporaryDirectory() as tmp2:
            httpd2, port2, paths2 = create_server(host="127.0.0.1", port=18528, data_dir=tmp2)
            t2 = threading.Thread(target=httpd2.serve_forever, daemon=True)
            t2.start()
            base2 = f"http://127.0.0.1:{port2}"
            try:
                req_imp = Request(
                    base2 + "/api/backup/import",
                    data=json.dumps(exported).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urlopen(req_imp, timeout=5) as r_imp:
                    imp_payload = json.loads(r_imp.read().decode("utf-8"))
                self.assertTrue(imp_payload["ok"])
                self.assertEqual(imp_payload["imported_notes"], 2)

                restored_notes = {n["note_id"]: n for n in list_notes(paths2)}
                self.assertIn(note_id, restored_notes)
                r_imgs = restored_notes[note_id]["images"]
                self.assertEqual(len(r_imgs), 2)
                with urlopen(base2 + "/" + r_imgs[0]["data_url"].lstrip("./"), timeout=5) as r0:
                    self.assertEqual(r0.read(), SAMPLE_PNG_BYTES)
                with urlopen(base2 + "/" + r_imgs[1]["data_url"].lstrip("./"), timeout=5) as r1:
                    self.assertEqual(r1.read(), SAMPLE_WEBP_BYTES)

                # Idempotent re-import skips already-present note_ids
                req_imp2 = Request(
                    base2 + "/api/backup/import",
                    data=json.dumps(exported).encode("utf-8"),
                    headers={"Content-Type": "application/json"},
                    method="POST",
                )
                with urlopen(req_imp2, timeout=5) as r_imp2:
                    imp_payload2 = json.loads(r_imp2.read().decode("utf-8"))
                self.assertEqual(imp_payload2["imported_notes"], 0)
            finally:
                httpd2.shutdown()
                httpd2.server_close()

        # 8. Deleting note removes all its orphaned asset files from assets/
        _, del_res = self._req_json("DELETE", f"/api/notes/{note_id}")
        self.assertTrue(del_res["ok"])
        self.assertFalse((assets_dir / f1).exists())
        self.assertFalse((assets_dir / f2).exists())

        # Anchor note's 4 assets are still intact
        for im in anchor_note["images"]:
            self.assertTrue((assets_dir / im["name"]).is_file())

        # Deleting anchor note cleans up remaining assets and empty chapter md
        _, del_res2 = self._req_json("DELETE", f"/api/notes/{anchor_note['note_id']}")
        self.assertTrue(del_res2["ok"])
        self.assertEqual(list(assets_dir.glob("*")), [])
        self.assertFalse((self.paths.feynman_notes_dir / "co_03_cache.md").exists())

    def test_backward_compat_text_only_markdown(self) -> None:
        legacy_md = self.paths.feynman_notes_dir / "ds_02_list.md"
        legacy_md.write_text(
            "# ds_02_list · 个人费曼白话与高价值短卡\n\n"
            "<!-- note_id: n_legacy01 | type: feynman_anchor | sub_point: ds_02_seq | source: user | created: 2026-10-01T10:00:00+08:00 -->\n"
            "### [一句话总结] 顺序表随机存取\n"
            "按位序查找时间复杂度为 $O(1)$。\n\n"
            "---\n",
            encoding="utf-8",
        )
        parsed = parse_notes_file(legacy_md)
        self.assertEqual(len(parsed), 1)
        self.assertEqual(parsed[0]["note_id"], "n_legacy01")
        self.assertEqual(parsed[0]["body"], "按位序查找时间复杂度为 $O(1)$。")
        self.assertEqual(parsed[0]["images"], [])


if __name__ == "__main__":
    unittest.main()
