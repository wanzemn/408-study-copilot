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
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from scripts.config import (
    DataPaths,
    QUESTIONS_DIR,
    SYLLABUS_FILE,
    default_mastery_state,
    now_iso,
    read_json,
    write_json_atomic,
)
from scripts.record_eval import list_notes, record_evaluation
from scripts.slice_textbook import slice_knowledge

ACTIONS_RE = re.compile(r"<copilot_actions>\s*([\s\S]*?)\s*</copilot_actions>", re.IGNORECASE)

STATUS_ZH = {
    "unlearned": "未学",
    "red": "红(盲区)",
    "yellow": "黄(蒙对)",
    "light_green": "浅绿(刷通待费曼)",
    "dark_green": "深绿(已讲透)",
}


def normalize_chat_mode(mode: str | None) -> str:
    """Collapse legacy 4-mode names cleanly into the streamlined 2-mode contract: qa | feynman."""
    m = (mode or "qa").strip().lower()
    if m in ("feynman", "feynman_prep", "variant_drill"):
        return "feynman"
    return "qa"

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
        "models": ["qwen-plus", "qwen-max", "qwen-vl-max", "qwen-vl-plus", "qwq-plus"],
    },
    "zhipu": {
        "group": "domestic",
        "label": "智谱 GLM",
        "protocol": "openai",
        "base_url": "https://open.bigmodel.cn/api/paas/v4",
        "default_model": "glm-4-plus",
        "models": ["glm-4-plus", "glm-4v-plus", "glm-4-air", "glm-4-flash"],
    },
    "moonshot": {
        "group": "domestic",
        "label": "Kimi (月之暗面)",
        "protocol": "openai",
        "base_url": "https://api.moonshot.cn/v1",
        "default_model": "kimi-k2-0711-preview",
        "models": ["kimi-k2-0711-preview", "moonshot-v1-8k-vision-preview", "moonshot-v1-32k"],
    },
    "ark": {
        "group": "domestic",
        "label": "火山方舟 (豆包)",
        "protocol": "openai",
        "base_url": "https://ark.cn-beijing.volces.com/api/v3",
        "default_model": "doubao-1-5-pro-32k-250115",
        "models": ["doubao-1-5-pro-32k-250115", "doubao-1-5-vision-pro-32k-250115", "doubao-1-5-thinking-pro-250415"],
    },
    "siliconflow": {
        "group": "domestic",
        "label": "硅基流动 (SiliconFlow)",
        "protocol": "openai",
        "base_url": "https://api.siliconflow.cn/v1",
        "default_model": "deepseek-ai/DeepSeek-V3",
        "models": [
            "deepseek-ai/DeepSeek-V3",
            "deepseek-ai/DeepSeek-R1",
            "Qwen/Qwen2.5-VL-72B-Instruct",
            "Qwen/Qwen2.5-72B-Instruct",
        ],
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


DATA_URL_RE = re.compile(r"^data:(image/[a-zA-Z0-9.+-]+);base64,(.+)$", re.DOTALL)


def _parse_data_url(data_url: str, fallback_mime: str = "image/jpeg") -> tuple[str, str] | None:
    m = DATA_URL_RE.match((data_url or "").strip())
    if not m:
        return None
    mime = m.group(1).lower() or fallback_mime
    b64 = re.sub(r"\s+", "", m.group(2))
    if not b64:
        return None
    return mime, b64


def _format_openai_message(msg: dict[str, Any]) -> dict[str, Any]:
    imgs = msg.get("images") or []
    text = str(msg.get("content") or "").strip()
    if not imgs:
        return {"role": msg["role"], "content": text}
    parts: list[dict[str, Any]] = []
    if text:
        parts.append({"type": "text", "text": text})
    else:
        parts.append({"type": "text", "text": "请结合图片帮我分析这道 408 题目或推导过程。"})
    for img in imgs[:4]:
        durl = str(img.get("data_url") or "").strip()
        if durl.startswith("data:image/"):
            parts.append({"type": "image_url", "image_url": {"url": durl}})
    return {"role": msg["role"], "content": parts}


def _format_anthropic_message(msg: dict[str, Any]) -> dict[str, Any]:
    imgs = msg.get("images") or []
    text = str(msg.get("content") or "").strip()
    if not imgs:
        return {"role": msg["role"], "content": text}
    blocks: list[dict[str, Any]] = []
    for img in imgs[:4]:
        parsed = _parse_data_url(str(img.get("data_url") or ""), str(img.get("mime_type") or "image/jpeg"))
        if parsed:
            mime, b64 = parsed
            blocks.append({"type": "image", "source": {"type": "base64", "media_type": mime, "data": b64}})
    blocks.append({"type": "text", "text": text or "请结合图片帮我分析这道 408 题目或推导过程。"})
    return {"role": msg["role"], "content": blocks}


def _format_gemini_message(msg: dict[str, Any]) -> dict[str, Any]:
    imgs = msg.get("images") or []
    text = str(msg.get("content") or "").strip()
    parts: list[dict[str, Any]] = []
    for img in imgs[:4]:
        parsed = _parse_data_url(str(img.get("data_url") or ""), str(img.get("mime_type") or "image/jpeg"))
        if parsed:
            mime, b64 = parsed
            parts.append({"inlineData": {"mimeType": mime, "data": b64}})
    parts.append({"text": text or "请结合图片帮我分析这道 408 题目或推导过程。"})
    return {
        "role": "model" if msg["role"] == "assistant" else "user",
        "parts": parts,
    }


def call_llm(
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    proxy_url: str = "",
    timeout: int = 90,
    max_tokens: int | None = None,
) -> str:
    """Invoke OpenAI-compatible, Anthropic Native, or Google Gemini Native API (text + multimodal images)."""
    if protocol == "openai":
        endpoint = normalize_endpoint("openai", base_url, model)
        api_msgs = [{"role": "system", "content": system_prompt}] + [_format_openai_message(m) for m in messages]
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
            "messages": [_format_anthropic_message(m) for m in messages],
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
        contents = [_format_gemini_message(m) for m in messages]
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


def _build_learner_snapshot(
    paths: DataPaths,
    ch_map: dict[str, dict[str, Any]],
    chapter_id: str,
    target_sub_points: list[str],
) -> str:
    """Build a compact snapshot of the learner's current mastery & saved short cards (read-only context)."""
    mastery = read_json(paths.mastery_state, default=default_mastery_state())
    sp_states = mastery.get("sub_points", {})
    sp_name_map: dict[str, str] = {}
    for ch in ch_map.values():
        for sp in ch.get("sub_points", []):
            sp_name_map[sp["id"]] = sp["name"]

    lines: list[str] = []
    focus_sps = list(dict.fromkeys([sp for sp in target_sub_points if sp]))
    if focus_sps:
        for spid in focus_sps[:6]:
            st = sp_states.get(spid) or {}
            status = STATUS_ZH.get(st.get("status", "unlearned"), "未学")
            wrong = int(st.get("wrong_count", 0))
            guessed = int(st.get("guessed_count", 0))
            next_rev = (st.get("fsrs") or {}).get("next_review") or "-"
            lines.append(
                f"- {sp_name_map.get(spid, spid)} (`{spid}`): {status} | 累计错 {wrong} · 蒙 {guessed} · 下次复习 {next_rev}"
            )
    elif chapter_id in ch_map:
        ch_sps = ch_map[chapter_id].get("sub_points", [])
        weak_lines = []
        counts = {"red": 0, "yellow": 0, "light_green": 0, "dark_green": 0}
        for sp in ch_sps:
            st = sp_states.get(sp["id"]) or {}
            code = st.get("status", "unlearned")
            if code in counts:
                counts[code] += 1
            if code in ("red", "yellow"):
                weak_lines.append(
                    f"- {sp['name']} (`{sp['id']}`): {STATUS_ZH[code]}（错 {st.get('wrong_count', 0)} / 蒙 {st.get('guessed_count', 0)}）"
                )
        lines.append(
            f"本章掌握度统计：红 {counts['red']} · 黄 {counts['yellow']} · 浅绿 {counts['light_green']} · 深绿 {counts['dark_green']} / 共 {len(ch_sps)} 考点"
        )
        lines.extend(weak_lines[:5])

    notes = list_notes(paths, chapter_id=chapter_id) if chapter_id else []
    if focus_sps and notes:
        focus_set = set(focus_sps)
        prioritized = [n for n in notes if n.get("sub_point_id") in focus_set] + [
            n for n in notes if n.get("sub_point_id") not in focus_set
        ]
    else:
        prioritized = notes
    if prioritized:
        lines.append("学者已记录短卡（已内化要点，无需重复灌输）：")
        for n in prioritized[:3]:
            snippet = (n.get("body") or "").strip().replace("\n", " ")[:100]
            clean_title = re.sub(r"^(?:\[[^\]]+\]\s*)+", "", str(n.get("title") or "")).strip()
            label = n.get("type_label", "短卡")
            lines.append(f"- [{label}] {clean_title or label}：{snippet}")

    return "\n".join(lines).strip()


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

    # Always include the most recently pinned 6 questions in full detail; disclose any earlier omitted IDs
    q_blocks: list[str] = []
    q_cache: dict[str, dict[str, Any]] = {}
    recent_pinned = pinned_questions[-6:]
    omitted_ids = [str(pq.get("q_id") or "") for pq in pinned_questions[:-6] if pq.get("q_id")]
    for pq in recent_pinned:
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
    if omitted_ids:
        q_blocks.append(f"（另有 {len(omitted_ids)} 道较早挂入题目未展开全文：{', '.join(omitted_ids[:12])}）")

    # Slice relevant textbook / concept patches with strict deduplication
    slice_sources: list[dict[str, Any]] = []
    slice_blocks: list[str] = []
    seen_slices: set[tuple[str, str, int, int]] = set()
    inferred_sps = [str(pq.get("sub_point_id") or "") for pq in recent_pinned if pq.get("sub_point_id")]
    refs = list(
        dict.fromkeys(
            [sp for sp in target_sub_points if sp]
            + inferred_sps
            + ([chapter_id] if not target_sub_points and not inferred_sps and chapter_id else [])
        )
    )
    for ref in refs[:3]:
        sl = slice_knowledge(ref, data_dir=paths.root, max_lines=75)
        if sl.get("found"):
            dedup_key = (
                str(sl["source_mode"]),
                str(sl.get("file", "")),
                int(sl.get("start_line", 1)),
                int(sl.get("end_line", 1)),
            )
            if dedup_key in seen_slices:
                continue
            seen_slices.add(dedup_key)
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
    focus_sps = list(dict.fromkeys([sp for sp in target_sub_points if sp] + inferred_sps))
    snapshot = _build_learner_snapshot(paths, ch_map, chapter_id, focus_sps)

    sections = [header]
    if snapshot:
        sections.append("## 学者当前掌握度与已有短卡（仅作背景参考）\n" + snapshot)
    if q_blocks:
        sections.append("## 学者主动挂入的题目与确定性官方答案（严禁编造或推翻确定答案）\n" + "\n\n".join(q_blocks))
    if slice_blocks:
        sections.append("## 原教材/考官内参切片（仅作纠偏依据，绝不整篇照搬甩给用户）\n" + "\n\n".join(slice_blocks))
    return "\n\n".join(sections), slice_sources


def build_system_prompt(mode: str, context_text: str) -> str:
    norm = normalize_chat_mode(mode)
    if norm == "feynman":
        mode_rule = (
            "当前处于【费曼检验模式】（学者主动发起的闭卷自测 / 变式抽查）：\n"
            "- 化身较真小白，学者未先闭卷口述或作答前绝不剧透完整机制；若做变式抽查，严禁贴出原题 ABCD 选项，改为隐选项提问或改写 1 个前置条件（如路数/编址单位/写策略）。\n"
            "- 严厉拦截“硬件自动处理/内部机制/保存现场”类黑话，最多追问 2~3 轮防疲劳熔断。\n"
            "- 仅当确认学者真正讲透（pass）或暴露明确因果断层（yellow/red）时，在回复**最末尾**附加掌握度更新标签（系统会自动解析并从正文隐藏；不要自动塞笔记，短卡由学者自己决定是否保存）：\n"
            '<copilot_actions>\n{"evals": [{"sub_point_id": "微考点ID", "result": "pass|yellow|red"}]}\n</copilot_actions>\n'
            "- 若本轮还在追问中、尚未结案，**不要**输出 `<copilot_actions>`。"
        )
    else:
        mode_rule = (
            "当前处于【答疑复盘模式】（自由提问与主动错题拆解合一）：\n"
            "- 直接响应学者的提问：若学者主动挂入了某道题，聚焦拆解其卡点、干扰项陷阱与软硬件底层因果；若是自由概念/跨科提问，精准剖析原理与 408 口径差异。\n"
            "- 主动权完全归学者：**严禁输出任何 `<copilot_actions>` 标签**，绝不擅自改动掌握度热力图，也绝不替学者自动塞短卡。"
        )

    return f"""你是 408 Study Copilot 的精准考官与底层原理解析助手，服务于目标 115~135+ 的计算机考研 408 考生。

核心红线：
1. 绝不生成“本章完美总结 / 万字笔记”，回复保持精准克制、直击软硬件底层因果，可用 LaTeX 公式（$...$）和简短代码块。
2. 严禁编造教材结论或推翻确定性官方答案，严格依据下方原教材切片与采分点作答。
3. {mode_rule}

---
{context_text}
"""


def parse_and_apply_actions(
    paths: DataPaths,
    raw_reply: str,
    mode: str,
    default_chapter: str,
    state_lock: Any | None = None,
) -> tuple[str, dict[str, Any]]:
    applied_evals: list[dict[str, Any]] = []
    receipts: list[str] = []

    matches = list(ACTIONS_RE.finditer(raw_reply))
    clean_reply = ACTIONS_RE.sub("", raw_reply).strip()
    if not matches:
        return clean_reply, {"evals": [], "notes": [], "receipts": []}

    parsed_evals: list[tuple[str, str]] = []
    for m in matches:
        try:
            data = json.loads(m.group(1))
        except json.JSONDecodeError:
            continue
        if isinstance(data, dict):
            for ev in data.get("evals") or []:
                if not isinstance(ev, dict):
                    continue
                spid = str(ev.get("sub_point_id") or "").strip()
                res = str(ev.get("result") or "").strip()
                if spid and res in ("pass", "yellow", "red"):
                    parsed_evals.append((spid, res))

    # Strictly honor learner sovereignty:
    # 1. Only explicit 'feynman' self-check mode can mutate mastery_state.json.
    # 2. Never auto-insert notes behind the learner's back (UI provides 1-click "存为短卡").
    if normalize_chat_mode(mode) == "feynman" and parsed_evals:
        lock_ctx = state_lock if state_lock is not None else nullcontext()
        with lock_ctx:
            for spid, res in parsed_evals:
                rec = record_evaluation(
                    paths,
                    sub_point_id=spid,
                    result=res,
                    mode="feynman",
                    resolve_session=(res == "pass"),
                )
                applied_evals.append(rec)
                receipts.append(f"节点 `{spid}`: {rec['old_status']} → {rec['new_status']} (FSRS {rec['next_review']})")

    return clean_reply, {
        "evals": applied_evals,
        "notes": [],
        "receipts": receipts,
    }


def _compact_history(raw_messages: list[dict[str, Any]], max_recent: int = 14) -> list[dict[str, Any]]:
    clean: list[dict[str, Any]] = []
    for m in raw_messages:
        role = m.get("role")
        content = str(m.get("content") or "").strip()
        raw_imgs = m.get("images") or []
        valid_imgs = [
            {"data_url": str(im.get("data_url") or ""), "mime_type": str(im.get("mime_type") or "image/jpeg")}
            for im in raw_imgs
            if isinstance(im, dict) and str(im.get("data_url") or "").startswith("data:image/")
        ][:4]
        if role in ("user", "assistant") and (content or valid_imgs):
            entry: dict[str, Any] = {"role": role, "content": content}
            if valid_imgs and role == "user":
                entry["images"] = valid_imgs
            clean.append(entry)
    # Keep images only on the most recent 2 user turns to avoid token bloat in long sessions
    user_indices = [i for i, m in enumerate(clean) if m["role"] == "user" and m.get("images")]
    keep_img_set = set(user_indices[-2:])
    for i, m in enumerate(clean):
        if m.get("images") and i not in keep_img_set:
            img_n = len(m["images"])
            m.pop("images", None)
            m["content"] = f"{m['content']}（此前附带 {img_n} 张图片）".strip()
    if len(clean) <= max_recent:
        return clean
    first_user_idx = next((i for i, m in enumerate(clean) if m["role"] == "user"), None)
    if first_user_idx is not None:
        tail_start = max(first_user_idx + 1, len(clean) - max(1, max_recent - 2))
        while tail_start < len(clean) and clean[tail_start]["role"] != "user":
            tail_start += 1
        tail = clean[tail_start:]
        if tail:
            first_user = clean[first_user_idx]
            first_content = first_user["content"] or (
                f"（首轮附带 {len(first_user['images'])} 张图片）" if first_user.get("images") else "（首轮提问）"
            )
            first_entry: dict[str, Any] = {"role": "user", "content": first_content}
            if first_user.get("images"):
                first_entry["images"] = first_user["images"]
            omitted = max(1, len(clean) - len(tail) - 1)
            return [
                first_entry,
                {"role": "assistant", "content": f"（以上为本话题首轮前提，中间已折叠 {omitted} 条较早对话）"},
                *tail,
            ]
    fallback = clean[-max_recent:]
    fb_user_idx = next((i for i, m in enumerate(fallback) if m["role"] == "user"), None)
    return fallback[fb_user_idx:] if fb_user_idx is not None else fallback


def handle_chat_turn(
    paths: DataPaths,
    body: dict[str, Any],
    state_lock: Any | None = None,
) -> dict[str, Any]:
    cfg = load_llm_config(paths)
    if not cfg["base_url"] or not cfg["model"] or (not cfg["api_key"] and not _is_local_url(cfg["base_url"])):
        return {
            "needs_config": True,
            "reply": "尚未配置右侧对话框的模型接口。请点击右上角「⚙️」选择任意协议（OpenAI 兼容 / Anthropic Claude 原生 / Google Gemini 原生 / 本地 Ollama / 中转站）填入配置，或点下方「转外部Agent」切回本对话框免费继续。",
            "slice_sources": [],
            "actions_applied": {"evals": [], "notes": [], "receipts": []},
        }

    mode = normalize_chat_mode(str(body.get("trigger_mode") or "qa"))
    chapter_id = str(body.get("chapter_id") or "co_03_cache").strip()
    target_sps = [str(x) for x in (body.get("target_sub_points") or []) if x]
    pinned_qs = list(body.get("pinned_questions") or [])
    user_messages = list(body.get("messages") or [])

    context_text, slice_sources = _gather_context(paths, chapter_id, target_sps, pinned_qs)
    sys_prompt = build_system_prompt(mode, context_text)
    clean_history = _compact_history(user_messages, max_recent=14)

    raw_reply = call_llm(
        protocol=cfg["protocol"],
        base_url=cfg["base_url"],
        api_key=cfg["api_key"],
        model=cfg["model"],
        system_prompt=sys_prompt,
        messages=clean_history,
        proxy_url=cfg["proxy_url"],
    )
    clean_reply, applied = parse_and_apply_actions(
        paths,
        raw_reply,
        mode=mode,
        default_chapter=chapter_id,
        state_lock=state_lock,
    )
    return {
        "needs_config": False,
        "reply": clean_reply,
        "slice_sources": slice_sources,
        "actions_applied": applied,
        "model": cfg["model"],
        "protocol": cfg["protocol"],
    }
