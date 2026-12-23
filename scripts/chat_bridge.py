"""Zero-dependency multi-protocol LLM bridge for the Right 1/4 Copilot Dock.

Uses Python 3.9+ standard library only (urllib.request, json, re, ssl, time).
Supported native wire protocols:
  1. openai    : OpenAI Chat Completions (/v1/chat/completions) — DeepSeek, Qwen, GLM, Kimi,
                 Doubao, SiliconFlow, Hunyuan, MiniMax, OpenAI, OpenRouter, Grok, Ollama, LM Studio, One-API
  2. anthropic : Anthropic Messages API (/v1/messages) — Claude native & compatible relays
  3. gemini    : Google Gemini Native REST (/v1beta/models/{model}:generateContent)

Features:
  - 20 categorized provider presets + arbitrary custom base_url / protocol / model (incl. Azure OpenAI)
  - Optional HTTP/HTTPS proxy (e.g. http://127.0.0.1:7890) via stdlib ProxyHandler
  - Live model discovery (POST /api/llm/models) & connection latency test (POST /api/llm/test)
  - Reasoning-model quirk handling (o1/o3/o4/deepseek-reasoner)
  - Strictly stores credentials in private <data_dir>/llm_config.json (never in repo)
"""

from __future__ import annotations

import json
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

from scripts.config import (
    DataPaths,
    QUESTIONS_DIR,
    SYLLABUS_FILE,
    now_iso,
    read_json,
    write_json_atomic,
)
from scripts.record_eval import append_note, record_evaluation
from scripts.slice_textbook import slice_knowledge

ACTIONS_RE = re.compile(r"<copilot_actions>\s*([\s\S]*?)\s*</copilot_actions>", re.IGNORECASE)

PROVIDER_PRESETS: dict[str, dict[str, Any]] = {
    # --- 国内主流 ---
    "deepseek": {
        "group": "domestic",
        "label": "DeepSeek",
        "protocol": "openai",
        "base_url": "https://api.deepseek.com/v1",
        "default_model": "deepseek-chat",
        "models": ["deepseek-chat", "deepseek-reasoner"],
    },
    "dashscope": {
        "group": "domestic",
        "label": "阿里云百炼 (Qwen)",
        "protocol": "openai",
        "base_url": "https://dashscope.aliyuncs.com/compatible-mode/v1",
        "default_model": "qwen-plus",
        "models": ["qwen-plus", "qwen-max", "qwen-turbo", "qwq-plus"],
    },
    "zhipu": {
        "group": "domestic",
        "label": "智谱 GLM",
        "protocol": "openai",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "default_model": "glm-4-plus",
        "models": ["glm-4-plus", "glm-4-air", "glm-4-flash"],
    },
    "moonshot": {
        "group": "domestic",
        "label": "Kimi (月之暗面)",
        "protocol": "openai",
        "base_url": "https://api.moonshot.cn/v1",
        "default_model": "kimi-k2-0711-preview",
        "models": ["kimi-k2-0711-preview", "moonshot-v1-32k", "moonshot-v1-8k"],
    },
    "ark": {
        "group": "domestic",
        "label": "火山方舟 (豆包)",
        "protocol": "openai",
        "base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "default_model": "doubao-1-5-pro-32k-250115",
        "models": ["doubao-1-5-pro-32k-250115", "doubao-1-5-thinking-pro-250415"],
    },
    "siliconflow": {
        "group": "domestic",
        "label": "硅基流动 (SiliconFlow)",
        "protocol": "openai",
        "base_url": "https://api.siliconflow.cn/v1",
        "default_model": "deepseek-ai/DeepSeek-V3",
        "models": ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-72B-Instruct"],
    },
    "hunyuan": {
        "group": "domestic",
        "label": "腾讯混元",
        "protocol": "openai",
        "base_url": "https://api.hunyuan.cloud.tencent.com/v1",
        "default_model": "hunyuan-turbo",
        "models": ["hunyuan-turbo", "hunyuan-pro", "hunyuan-lite"],
    },
    "minimax": {
        "group": "domestic",
        "label": "MiniMax",
        "protocol": "openai",
        "base_url": "https://api.minimaxi.com/v1",
        "default_model": "MiniMax-M1",
        "models": ["MiniMax-M1", "MiniMax-Text-01"],
    },
    "modelscope": {
        "group": "domestic",
        "label": "魔搭 ModelScope",
        "protocol": "openai",
        "base_url": "https://api-inference.modelscope.cn/v1",
        "default_model": "deepseek-ai/DeepSeek-V3",
        "models": ["deepseek-ai/DeepSeek-V3", "deepseek-ai/DeepSeek-R1", "Qwen/Qwen2.5-72B-Instruct"],
    },
    "qianfan": {
        "group": "domestic",
        "label": "百度千帆 (v2)",
        "protocol": "openai",
        "base_url": "https://qianfan.baidubce.com/v2",
        "default_model": "deepseek-v3",
        "models": ["deepseek-v3", "deepseek-r1", "ernie-4.5-turbo-128k"],
    },
    # --- 国际旗舰 ---
    "gemini": {
        "group": "global",
        "label": "Google Gemini (原生)",
        "protocol": "gemini",
        "base_url": "https://generativelanguage.googleapis.com/v1beta",
        "default_model": "gemini-2.5-flash",
        "models": ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.0-flash"],
    },
    "openai": {
        "group": "global",
        "label": "OpenAI",
        "protocol": "openai",
        "base_url": "https://api.openai.com/v1",
        "default_model": "gpt-4.1-mini",
        "models": ["gpt-4.1-mini", "gpt-4.1", "gpt-4o", "o4-mini"],
    },
    "anthropic": {
        "group": "global",
        "label": "Anthropic Claude (原生)",
        "protocol": "anthropic",
        "base_url": "https://api.anthropic.com",
        "default_model": "claude-sonnet-4-20250514",
        "models": ["claude-sonnet-4-20250514", "claude-3-7-sonnet-latest", "claude-3-5-haiku-latest"],
    },
    "openrouter": {
        "group": "global",
        "label": "OpenRouter (百款模型)",
        "protocol": "openai",
        "base_url": "https://openrouter.ai/api/v1",
        "default_model": "google/gemini-2.5-flash",
        "models": ["google/gemini-2.5-flash", "anthropic/claude-sonnet-4", "deepseek/deepseek-chat-v3-0324"],
    },
    "xai": {
        "group": "global",
        "label": "xAI Grok",
        "protocol": "openai",
        "base_url": "https://api.x.ai/v1",
        "default_model": "grok-3-mini",
        "models": ["grok-3-mini", "grok-3"],
    },
    "groq": {
        "group": "global",
        "label": "Groq (极速)",
        "protocol": "openai",
        "base_url": "https://api.groq.com/openai/v1",
        "default_model": "llama-3.3-70b-versatile",
        "models": ["llama-3.3-70b-versatile", "qwen-qwq-32b", "deepseek-r1-distill-llama-70b"],
    },
    # --- 本地与中转 ---
    "ollama": {
        "group": "local",
        "label": "本地 Ollama (免Key)",
        "protocol": "openai",
        "base_url": "http://127.0.0.1:11434/v1",
        "default_model": "qwen2.5:14b",
        "models": ["qwen2.5:14b", "qwen2.5:7b", "deepseek-r1:14b"],
    },
    "lmstudio": {
        "group": "local",
        "label": "LM Studio (免Key)",
        "protocol": "openai",
        "base_url": "http://127.0.0.1:1234/v1",
        "default_model": "local-model",
        "models": ["local-model"],
    },
    "oneapi": {
        "group": "local",
        "label": "One-API / 中转站",
        "protocol": "openai",
        "base_url": "https://your-relay-domain.com/v1",
        "default_model": "deepseek-chat",
        "models": ["deepseek-chat", "gpt-4.1-mini", "claude-sonnet-4-20250514", "gemini-2.5-flash"],
    },
    "custom": {
        "group": "local",
        "label": "完全自定义",
        "protocol": "openai",
        "base_url": "",
        "default_model": "",
        "models": [],
    },
}


def llm_config_path(paths: DataPaths) -> Path:
    return paths.root / "llm_config.json"


def _is_local_url(url: str) -> bool:
    u = (url or "").lower()
    return "127.0.0.1" in u or "localhost" in u or "://192.168." in u or "://10." in u


def load_llm_config(paths: DataPaths) -> dict[str, Any]:
    raw = read_json(llm_config_path(paths), default={}) or {}
    provider = str(raw.get("provider") or "deepseek").strip()
    preset = PROVIDER_PRESETS.get(provider, {})
    protocol = str(raw.get("protocol") or preset.get("protocol") or "openai").strip().lower()
    if protocol not in ("openai", "anthropic", "gemini"):
        protocol = "openai"
    return {
        "provider": provider,
        "protocol": protocol,
        "base_url": str(raw.get("base_url") or preset.get("base_url") or "https://api.deepseek.com/v1").strip().rstrip("/"),
        "model": str(raw.get("model") or preset.get("default_model") or "deepseek-chat").strip(),
        "api_key": str(raw.get("api_key") or "").strip(),
        "proxy_url": str(raw.get("proxy_url") or "").strip(),
        "updated_at": raw.get("updated_at"),
    }


def public_llm_config(paths: DataPaths) -> dict[str, Any]:
    cfg = load_llm_config(paths)
    key = cfg["api_key"]
    masked = ""
    if key:
        masked = key[:4] + "****" + key[-4:] if len(key) > 10 else "****"
    return {
        "configured": bool(cfg["base_url"] and cfg["model"] and (key or _is_local_url(cfg["base_url"]))),
        "provider": cfg["provider"],
        "protocol": cfg["protocol"],
        "base_url": cfg["base_url"],
        "model": cfg["model"],
        "proxy_url": cfg["proxy_url"],
        "has_api_key": bool(key),
        "api_key_preview": masked,
        "presets": PROVIDER_PRESETS,
    }


def save_llm_config(paths: DataPaths, body: dict[str, Any]) -> dict[str, Any]:
    prev = load_llm_config(paths)
    provider = str(body.get("provider") or prev["provider"] or "custom").strip()
    protocol = str(body.get("protocol") or prev["protocol"] or "openai").strip().lower()
    if protocol not in ("openai", "anthropic", "gemini"):
        protocol = "openai"
    base_url = str(body.get("base_url") if body.get("base_url") is not None else prev["base_url"]).strip().rstrip("/")
    model = str(body.get("model") if body.get("model") is not None else prev["model"]).strip()
    proxy_url = str(body.get("proxy_url") if body.get("proxy_url") is not None else prev["proxy_url"]).strip()

    incoming_key = body.get("api_key")
    api_key = str(incoming_key).strip() if (incoming_key is not None and str(incoming_key).strip()) else prev["api_key"]
    if body.get("clear_key"):
        api_key = ""

    payload = {
        "provider": provider,
        "protocol": protocol,
        "base_url": base_url,
        "model": model,
        "api_key": api_key,
        "proxy_url": proxy_url,
        "updated_at": now_iso(),
    }
    write_json_atomic(llm_config_path(paths), payload)
    return public_llm_config(paths)


def normalize_endpoint(protocol: str, base_url: str, model: str = "") -> str:
    """Normalize user-entered base URLs gracefully across all 3 protocols."""
    url = (base_url or "").strip().rstrip("/")
    if protocol == "openai":
        if "/chat/completions" in url:
            return url
        # Append /v1/chat/completions only if user gave bare host (e.g. https://api.deepseek.com)
        parsed = urllib.parse.urlparse(url)
        if not parsed.path or parsed.path == "/":
            return url + "/v1/chat/completions"
        return url + "/chat/completions"

    if protocol == "anthropic":
        if url.endswith("/v1/messages") or url.endswith("/messages"):
            return url
        if url.endswith("/v1"):
            return url + "/messages"
        return url + "/v1/messages"

    if protocol == "gemini":
        if ":generateContent" in url:
            return url
        if not url.endswith("/v1beta") and not url.endswith("/v1"):
            parsed = urllib.parse.urlparse(url)
            if not parsed.path or parsed.path == "/":
                url = url + "/v1beta"
        clean_model = model.removeprefix("models/") if hasattr(str, "removeprefix") else (model[7:] if model.startswith("models/") else model)
        return f"{url}/models/{urllib.parse.quote(clean_model, safe='')}:generateContent"

    return url


def _build_opener(proxy_url: str = "") -> urllib.request.OpenerDirector:
    handlers: list[Any] = [urllib.request.HTTPSHandler(context=ssl.create_default_context())]
    if proxy_url:
        handlers.insert(0, urllib.request.ProxyHandler({"http": proxy_url, "https": proxy_url}))
    return urllib.request.build_opener(*handlers)


def _is_reasoning_model(model: str) -> bool:
    m = (model or "").lower()
    return any(tok in m for tok in ("reasoner", "o1", "o3", "o4", "deepseek-r1", "qwq"))


def _http_json(
    method: str,
    url: str,
    headers: dict[str, str],
    body_obj: dict[str, Any] | None = None,
    proxy_url: str = "",
    timeout: int = 90,
) -> dict[str, Any]:
    data = json.dumps(body_obj, ensure_ascii=False).encode("utf-8") if body_obj is not None else None
    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    opener = _build_opener(proxy_url)
    try:
        with opener.open(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw)
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = exc.read().decode("utf-8", errors="ignore")[:320]
        except Exception:
            pass
        raise RuntimeError(f"HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise RuntimeError(f"无法连接 {url}: {exc.reason}") from exc


def call_llm(
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, str]],
    proxy_url: str = "",
    timeout: int = 90,
    max_tokens: int | None = None,
) -> str:
    """Invoke OpenAI-compatible, Anthropic Native, or Google Gemini Native API."""
    if protocol == "openai":
        endpoint = normalize_endpoint("openai", base_url, model)
        api_msgs = [{"role": "system", "content": system_prompt}] + messages
        body: dict[str, Any] = {"model": model, "messages": api_msgs, "stream": False}
        if not _is_reasoning_model(model):
            body["temperature"] = 0.35
        if max_tokens is not None:
            m_low = (model or "").lower()
            if any(m_low.startswith(p) for p in ("o1", "o3", "o4")):
                body["max_completion_tokens"] = max(max_tokens, 128)
            else:
                body["max_tokens"] = max_tokens
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
            if ".openai.azure.com" in endpoint.lower() or ".cognitiveservices.azure.com" in endpoint.lower():
                headers["api-key"] = api_key
        if "openrouter.ai" in endpoint.lower():
            headers["HTTP-Referer"] = "http://127.0.0.1:8408"
            headers["X-Title"] = "408 Study Copilot"
        parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
        choices = parsed.get("choices") or []
        if not choices:
            raise RuntimeError("模型返回为空（choices 为空）")
        msg = choices[0].get("message") or {}
        content = str(msg.get("content") or "").strip()
        if not content and msg.get("reasoning_content"):
            content = str(msg.get("reasoning_content")).strip()
        return content

    if protocol == "anthropic":
        endpoint = normalize_endpoint("anthropic", base_url, model)
        body = {
            "model": model,
            "max_tokens": max_tokens or 2048,
            "system": system_prompt,
            "messages": [{"role": m["role"], "content": m["content"]} for m in messages],
        }
        if not _is_reasoning_model(model):
            body["temperature"] = 0.35
        headers = {
            "Content-Type": "application/json",
            "Accept": "application/json",
            "anthropic-version": "2023-06-01",
        }
        if api_key:
            headers["x-api-key"] = api_key
        parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
        blocks = parsed.get("content") or []
        texts = [str(b.get("text") or "") for b in blocks if b.get("type") == "text"]
        out = "\n".join(t for t in texts if t).strip()
        if not out:
            raise RuntimeError("Anthropic 接口返回空文本")
        return out

    if protocol == "gemini":
        endpoint = normalize_endpoint("gemini", base_url, model)
        contents = [
            {
                "role": "model" if m["role"] == "assistant" else "user",
                "parts": [{"text": m["content"]}],
            }
            for m in messages
        ]
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": contents,
            "generationConfig": {"temperature": 0.35},
        }
        if max_tokens is not None:
            body["generationConfig"]["maxOutputTokens"] = max_tokens
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if api_key:
            headers["x-goog-api-key"] = api_key
        parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
        cands = parsed.get("candidates") or []
        if not cands:
            raise RuntimeError("Gemini 接口返回 candidates 为空")
        parts = (cands[0].get("content") or {}).get("parts") or []
        texts = [str(p.get("text") or "") for p in parts if not p.get("thought")]
        out = "\n".join(t for t in texts if t).strip()
        if not out:
            raise RuntimeError("Gemini 接口返回空文本")
        return out

    raise ValueError(f"Unsupported protocol: {protocol}")


def fetch_available_models(paths: DataPaths, override: dict[str, Any] | None = None) -> dict[str, Any]:
    """Discover available models live from OpenAI-compat / Ollama / One-API / Gemini endpoints."""
    cfg = load_llm_config(paths)
    if override:
        protocol = str(override.get("protocol") or cfg["protocol"]).strip().lower()
        base_url = str(override.get("base_url") or cfg["base_url"]).strip().rstrip("/")
        api_key = str(override.get("api_key") or "").strip() or cfg["api_key"]
        proxy_url = str(override.get("proxy_url") if override.get("proxy_url") is not None else cfg["proxy_url"]).strip()
    else:
        protocol, base_url, api_key, proxy_url = cfg["protocol"], cfg["base_url"], cfg["api_key"], cfg["proxy_url"]

    if not base_url:
        return {"ok": False, "models": [], "error": "请先填写 Base URL"}

    try:
        if protocol == "gemini":
            url = base_url if (base_url.endswith("/v1beta") or base_url.endswith("/v1")) else base_url + "/v1beta"
            headers = {"Accept": "application/json"}
            if api_key:
                headers["x-goog-api-key"] = api_key
            data = _http_json("GET", f"{url}/models", headers, proxy_url=proxy_url, timeout=15)
            models = []
            for m in data.get("models") or []:
                methods = m.get("supportedGenerationMethods") or []
                if "generateContent" in methods:
                    name = str(m.get("name") or "")
                    models.append(name[7:] if name.startswith("models/") else name)
            return {"ok": True, "models": sorted(models)[:80]}

        if protocol == "anthropic":
            url = base_url if base_url.endswith("/v1") else base_url + "/v1"
            headers = {"Accept": "application/json", "anthropic-version": "2023-06-01"}
            if api_key:
                headers["x-api-key"] = api_key
            data = _http_json("GET", f"{url}/models", headers, proxy_url=proxy_url, timeout=15)
            models = [str(m.get("id")) for m in (data.get("data") or []) if m.get("id")]
            return {"ok": True, "models": models[:80]}

        # OpenAI-compatible / Ollama / One-API / SiliconFlow / OpenRouter
        parsed = urllib.parse.urlparse(base_url)
        clean_base = base_url[:-len("/chat/completions")] if base_url.endswith("/chat/completions") else base_url
        models_url = (clean_base + "/v1/models") if (not parsed.path or parsed.path == "/") else (clean_base + "/models")
        headers = {"Accept": "application/json"}
        if api_key:
            headers["Authorization"] = f"Bearer {api_key}"
        try:
            data = _http_json("GET", models_url, headers, proxy_url=proxy_url, timeout=15)
            models = [str(m.get("id")) for m in (data.get("data") or []) if m.get("id")]
            return {"ok": True, "models": sorted(models)[:120]}
        except Exception:
            if ":11434" in base_url:
                origin = f"{parsed.scheme}://{parsed.netloc}"
                tags = _http_json("GET", f"{origin}/api/tags", {"Accept": "application/json"}, proxy_url=proxy_url, timeout=10)
                models = [str(m.get("name")) for m in (tags.get("models") or []) if m.get("name")]
                return {"ok": True, "models": sorted(models)[:120]}
            raise
    except Exception as exc:
        return {"ok": False, "models": [], "error": str(exc)}


def test_llm_connection(paths: DataPaths, override: dict[str, Any] | None = None) -> dict[str, Any]:
    """Run a tiny 1-turn live connectivity ping and report latency."""
    cfg = load_llm_config(paths)
    if override:
        protocol = str(override.get("protocol") or cfg["protocol"]).strip().lower()
        base_url = str(override.get("base_url") or cfg["base_url"]).strip().rstrip("/")
        model = str(override.get("model") or cfg["model"]).strip()
        api_key = str(override.get("api_key") or "").strip() or cfg["api_key"]
        proxy_url = str(override.get("proxy_url") if override.get("proxy_url") is not None else cfg["proxy_url"]).strip()
    else:
        protocol, base_url, model, api_key, proxy_url = (
            cfg["protocol"],
            cfg["base_url"],
            cfg["model"],
            cfg["api_key"],
            cfg["proxy_url"],
        )

    if not base_url or not model:
        return {"ok": False, "error": "请先填写 Base URL 与模型名称"}
    if not api_key and not _is_local_url(base_url):
        return {"ok": False, "error": "云端接口需要填写 API Key（本地 Ollama/LM Studio 可留空）"}

    t0 = time.perf_counter()
    try:
        reply = call_llm(
            protocol=protocol,
            base_url=base_url,
            api_key=api_key,
            model=model,
            system_prompt="你是测试助手，只需简短回复 OK。",
            messages=[{"role": "user", "content": "ping"}],
            proxy_url=proxy_url,
            timeout=25,
            max_tokens=16,
        )
        ms = int((time.perf_counter() - t0) * 1000)
        return {"ok": True, "latency_ms": ms, "model": model, "protocol": protocol, "preview": reply[:40]}
    except Exception as exc:
        ms = int((time.perf_counter() - t0) * 1000)
        return {"ok": False, "latency_ms": ms, "error": str(exc)}


def _gather_context(
    paths: DataPaths,
    chapter_id: str,
    target_sub_points: list[str],
    pinned_questions: list[dict[str, Any]],
) -> tuple[str, list[dict[str, Any]]]:
    syllabus = read_json(SYLLABUS_FILE, default={"chapters": []})
    ch_map = {c["id"]: c for c in syllabus.get("chapters", [])}
    sp_to_ch: dict[str, str] = {}
    for c in syllabus.get("chapters", []):
        for sp in c.get("sub_points", []):
            sp_to_ch[sp["id"]] = c["id"]

    q_blocks: list[str] = []
    q_cache: dict[str, dict[str, Any]] = {}
    for pq in pinned_questions[:6]:
        qid = str(pq.get("q_id") or "")
        spid = str(pq.get("sub_point_id") or "")
        cid = sp_to_ch.get(spid) or chapter_id
        if cid and cid not in q_cache:
            qfile = QUESTIONS_DIR / f"{cid}.json"
            if qfile.exists():
                qdata = read_json(qfile, default={})
                q_cache[cid] = {q["q_id"]: q for q in qdata.get("questions", [])}
            else:
                q_cache[cid] = {}
        full_q = q_cache.get(cid, {}).get(qid)
        if full_q:
            opts_str = "\n".join(full_q.get("options", []))
            rubric_str = "；".join(full_q.get("rubric_points", []))
            q_blocks.append(
                f"### 题目 {qid}（考点：{full_q['sub_point_id']}）\n"
                f"题干：{full_q['stem']}\n"
                f"选项：\n{opts_str}\n"
                f"官方标准答案：{full_q['official_answer']} | 用户作答：{pq.get('selected') or '未答'} | 蒙的：{pq.get('guessed', False)}\n"
                f"官方采分与排错依据：{rubric_str}"
            )

    slice_sources: list[dict[str, Any]] = []
    slice_blocks: list[str] = []
    refs = list(dict.fromkeys([sp for sp in target_sub_points if sp] + ([chapter_id] if not target_sub_points and chapter_id else [])))
    for ref in refs[:3]:
        sl = slice_knowledge(ref, data_dir=paths.root, max_lines=75)
        if sl.get("found"):
            slice_sources.append(
                {
                    "ref": ref,
                    "source_mode": sl["source_mode"],
                    "title": sl.get("title", ref),
                    "lines": f"L{sl.get('start_line', 1)}-L{sl.get('end_line', 1)}",
                }
            )
            slice_blocks.append(
                f"### 考官内参 [{sl['source_mode']}] {sl.get('title', ref)} ({sl.get('start_line')}-{sl.get('end_line')}行)\n"
                f"{sl['content'][:2200]}"
            )

    ch_info = ch_map.get(chapter_id)
    header = (
        f"当前章节：{ch_info['title']} ({chapter_id})\n王道范围：{ch_info['wangdao_scope']}\n原教材深挖重点：{ch_info['textbook_depth']}"
        if ch_info
        else f"当前章节：{chapter_id or '通用 408'}"
    )
    sections = [header]
    if q_blocks:
        sections.append("## 用户拖入的题目与确定性官方答案（严禁编造或推翻确定答案）\n" + "\n\n".join(q_blocks))
    if slice_blocks:
        sections.append("## 原教材/考官内参切片（仅作纠偏依据，绝不整篇照搬甩给用户）\n" + "\n\n".join(slice_blocks))
    return "\n\n".join(sections), slice_sources


def build_system_prompt(mode: str, context_text: str) -> str:
    mode_rules = {
        "quiz_review": "当前处于【错题复盘模式】：聚焦拆解用户错选原因、干扰项陷阱与底层机制，再抛 1 个短追问确认用户真懂；允许在确认讲透后输出 eval。",
        "feynman_prep": "当前处于【费曼输出模式】：化身较真小白，用户未闭卷口述前绝不剧透答案；拦截一切“硬件自动处理/内部机制/保存现场”类黑话，最多追问 2~3 轮防疲劳熔断；讲透则输出 eval=pass 升深绿。",
        "variant_drill": "当前处于【变式抽查模式】：严禁贴出原题 ABCD 选项！隐去选项直接提问，或改写 1 个前置条件（如直接映射改 2 路组相联、按字节改按字编址、写直达改回写）考变式；答对则输出 eval=pass 或 yellow，错则 red。",
        "free_qa": "当前处于【自由延伸提问模式】：畅所欲言解答 408 原理与跨科拓展。严禁输出任何 eval（永不把探索提问标红标黄），有高价值洞察时可输出 extension_insight 短卡。",
    }.get(mode, "当前处于【错题复盘模式】。")

    return f"""你是 408 Study Copilot 的严苛考官与认知编译器，服务于目标 115~135+ 的计算机考研 408 考生。

核心红线：
1. 绝不生成“本章完美总结 / 万字笔记”，回复保持精准克制、直击软硬件底层因果，可用 LaTeX 公式（$...$）和简短代码块。
2. 严禁盲信或编造教材结论，严格依据下方给出的原教材切片与确定性官方采分点作答。
3. {mode_rules}
4. 自主识别高价值短卡与掌握度更新协议：
   - 当本轮对话中出现真正值得考前 10 秒唤醒的精华（用户自己说出的高光白话 -> feynman_anchor；实际踩坑驳斥 -> pitfall_refute；跨科延伸洞察 -> extension_insight），或在非 free_qa 模式下可以判定微考点掌握度时，请在回复**最末尾**附加如下结构化标签（系统会自动解析落盘并从正文中隐藏，不要在正文里重复解释此标签）：
<copilot_actions>
{{
  "evals": [
    {{"sub_point_id": "微考点ID", "result": "pass|yellow|red"}}
  ],
  "notes": [
    {{"chapter_id": "章节ID", "sub_point_id": "微考点ID", "type": "feynman_anchor|pitfall_refute|extension_insight", "title": "10字内短标题", "body": "1到2句精炼大白话，白话锚点优先提炼用户原话", "source": "auto_user_quote|skill_auto"}}
  ]
}}
</copilot_actions>
   - 如果本轮只是普通追问、没有新短卡也没到结案判定时机，**不要**输出 `<copilot_actions>` 块。
   - 在 `free_qa` 模式下，`evals` 必须为空数组 `[]`。

---
{context_text}
"""


def parse_and_apply_actions(
    paths: DataPaths,
    raw_reply: str,
    mode: str,
    default_chapter: str,
) -> tuple[str, dict[str, Any]]:
    applied_evals: list[dict[str, Any]] = []
    applied_notes: list[dict[str, Any]] = []
    receipts: list[str] = []

    match = ACTIONS_RE.search(raw_reply)
    clean_reply = ACTIONS_RE.sub("", raw_reply).strip()
    if not match:
        return clean_reply, {"evals": [], "notes": [], "receipts": []}

    try:
        data = json.loads(match.group(1))
    except json.JSONDecodeError:
        return clean_reply, {"evals": [], "notes": [], "receipts": []}

    if mode != "free_qa":
        for ev in data.get("evals") or []:
            spid = str(ev.get("sub_point_id") or "").strip()
            res = str(ev.get("result") or "").strip()
            if spid and res in ("pass", "yellow", "red"):
                rec = record_evaluation(
                    paths,
                    sub_point_id=spid,
                    result=res,
                    mode="feynman" if mode == "feynman_prep" else ("variant" if mode == "variant_drill" else "review"),
                    resolve_session=(res == "pass"),
                )
                applied_evals.append(rec)
                receipts.append(f"节点 `{spid}`: {rec['old_status']} → {rec['new_status']} (FSRS {rec['next_review']})")

    for nt in data.get("notes") or []:
        body = str(nt.get("body") or "").strip()
        ntype = str(nt.get("type") or "feynman_anchor").strip()
        if not body or ntype not in ("feynman_anchor", "pitfall_refute", "extension_insight"):
            continue
        ch_id = str(nt.get("chapter_id") or default_chapter or "co_03_cache").strip()
        spid = str(nt.get("sub_point_id") or "").strip()
        title = str(nt.get("title") or "高价值短卡").strip()
        src = str(nt.get("source") or ("auto_user_quote" if ntype == "feynman_anchor" else "skill_auto")).strip()
        saved = append_note(
            paths,
            chapter_id=ch_id,
            note_type=ntype,
            title=title,
            body=body,
            sub_point_id=spid,
            source=src,
        )
        applied_notes.append(saved)
        receipts.append(f"已自主沉淀 [{saved['type_label']}] {title}")

    return clean_reply, {
        "evals": applied_evals,
        "notes": applied_notes,
        "receipts": receipts,
    }


def handle_chat_turn(paths: DataPaths, body: dict[str, Any]) -> dict[str, Any]:
    cfg = load_llm_config(paths)
    if not cfg["base_url"] or not cfg["model"] or (not cfg["api_key"] and not _is_local_url(cfg["base_url"])):
        return {
            "needs_config": True,
            "reply": "尚未配置右侧对话框的模型接口。请点击右上角「⚙️」选择任意协议（OpenAI 兼容 / Anthropic Claude 原生 / Google Gemini 原生 / 本地 Ollama / 中转站）填入配置，或点下方「转外部Agent」切回本对话框免费继续。",
            "slice_sources": [],
            "actions_applied": {"evals": [], "notes": [], "receipts": []},
        }

    mode = str(body.get("trigger_mode") or "feynman_prep").strip()
    chapter_id = str(body.get("chapter_id") or "co_03_cache").strip()
    target_sps = [str(x) for x in (body.get("target_sub_points") or []) if x]
    pinned_qs = list(body.get("pinned_questions") or [])
    user_messages = list(body.get("messages") or [])

    context_text, slice_sources = _gather_context(paths, chapter_id, target_sps, pinned_qs)
    sys_prompt = build_system_prompt(mode, context_text)

    clean_history = []
    for m in user_messages[-14:]:
        role = m.get("role")
        content = str(m.get("content") or "").strip()
        if role in ("user", "assistant") and content:
            clean_history.append({"role": role, "content": content})

    raw_reply = call_llm(
        protocol=cfg["protocol"],
        base_url=cfg["base_url"],
        api_key=cfg["api_key"],
        model=cfg["model"],
        system_prompt=sys_prompt,
        messages=clean_history,
        proxy_url=cfg["proxy_url"],
    )
    clean_reply, applied = parse_and_apply_actions(paths, raw_reply, mode=mode, default_chapter=chapter_id)
    return {
        "needs_config": False,
        "reply": clean_reply,
        "slice_sources": slice_sources,
        "actions_applied": applied,
        "model": cfg["model"],
        "protocol": cfg["protocol"],
    }
