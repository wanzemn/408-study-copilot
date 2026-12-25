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


def normalize_token_budget(budget: str | None) -> str:
    """Return 'deep' when explicitly requested, otherwise default to zero-loss 'saver' mode."""
    return "deep" if (budget or "").strip().lower() == "deep" else "saver"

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
    return any(tok in m for tok in ("reasoner", "o1", "o3", "o4", "deepseek-r1", "qwq", "thinking"))


def _extract_usage(protocol: str, parsed: dict[str, Any]) -> dict[str, int]:
    """Normalize prompt/completion/cached/thinking token counts across all 3 native wire protocols."""
    if not isinstance(parsed, dict):
        return {"prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0, "thinking_tokens": 0, "total_tokens": 0}

    if protocol == "openai":
        u = parsed.get("usage") or {}
        if not isinstance(u, dict):
            u = {}
        prompt_t = int(u.get("prompt_tokens") or 0)
        comp_t = int(u.get("completion_tokens") or 0)
        p_det = u.get("prompt_tokens_details") or {}
        c_det = u.get("completion_tokens_details") or {}
        cached_t = int(
            u.get("prompt_cache_hit_tokens")
            or (p_det.get("cached_tokens") if isinstance(p_det, dict) else 0)
            or 0
        )
        think_t = int((c_det.get("reasoning_tokens") if isinstance(c_det, dict) else 0) or 0)
        total_t = int(u.get("total_tokens") or (prompt_t + comp_t))
        return {
            "prompt_tokens": prompt_t,
            "completion_tokens": comp_t,
            "cached_tokens": cached_t,
            "thinking_tokens": think_t,
            "total_tokens": total_t,
        }

    if protocol == "anthropic":
        u = parsed.get("usage") or {}
        if not isinstance(u, dict):
            u = {}
        uncached_in = int(u.get("input_tokens") or 0)
        cache_read = int(u.get("cache_read_input_tokens") or 0)
        cache_create = int(u.get("cache_creation_input_tokens") or 0)
        prompt_t = uncached_in + cache_read + cache_create
        comp_t = int(u.get("output_tokens") or 0)
        return {
            "prompt_tokens": prompt_t,
            "completion_tokens": comp_t,
            "cached_tokens": cache_read,
            "thinking_tokens": 0,
            "total_tokens": prompt_t + comp_t,
        }

    if protocol == "gemini":
        u = parsed.get("usageMetadata") or {}
        if not isinstance(u, dict):
            u = {}
        prompt_t = int(u.get("promptTokenCount") or 0)
        comp_t = int(u.get("candidatesTokenCount") or 0)
        cached_t = int(u.get("cachedContentTokenCount") or 0)
        think_t = int(u.get("thoughtsTokenCount") or 0)
        total_t = int(u.get("totalTokenCount") or (prompt_t + comp_t + think_t))
        return {
            "prompt_tokens": prompt_t,
            "completion_tokens": comp_t,
            "cached_tokens": cached_t,
            "thinking_tokens": think_t,
            "total_tokens": total_t,
        }

    return {"prompt_tokens": 0, "completion_tokens": 0, "cached_tokens": 0, "thinking_tokens": 0, "total_tokens": 0}


def _build_anthropic_system_payload(
    system_prompt: str,
    static_prefix: str | None = None,
    dynamic_suffix: str = "",
) -> str | list[dict[str, Any]]:
    """Enable ephemeral prompt caching on Anthropic when the static prefix is large enough."""
    prefix = (static_prefix or "").strip()
    suffix = (dynamic_suffix or "").strip()
    if prefix and len(prefix) >= 900:
        blocks: list[dict[str, Any]] = [
            {"type": "text", "text": prefix, "cache_control": {"type": "ephemeral"}}
        ]
        if suffix:
            blocks.append({"type": "text", "text": suffix})
        return blocks
    return system_prompt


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


def call_llm_with_usage(
    protocol: str,
    base_url: str,
    api_key: str,
    model: str,
    system_prompt: str,
    messages: list[dict[str, Any]],
    proxy_url: str = "",
    timeout: int = 90,
    max_tokens: int | None = None,
    system_static_prefix: str | None = None,
    system_dynamic_suffix: str = "",
    token_budget: str = "saver",
) -> tuple[str, dict[str, int]]:
    """Invoke OpenAI-compatible, Anthropic Native, or Google Gemini Native API and return (text, usage)."""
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
        return content, _extract_usage("openai", parsed)

    if protocol == "anthropic":
        endpoint = normalize_endpoint("anthropic", base_url, model)
        sys_payload = _build_anthropic_system_payload(
            system_prompt,
            static_prefix=system_static_prefix,
            dynamic_suffix=system_dynamic_suffix,
        )
        body = {
            "model": model,
            "max_tokens": max_tokens or 2048,
            "system": sys_payload,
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
        try:
            parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
        except RuntimeError as exc:
            # Graceful fallback for non-standard Anthropic relays that don't accept structured cache_control blocks
            if isinstance(sys_payload, list) and "HTTP 400" in str(exc):
                body["system"] = system_prompt
                parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
            else:
                raise
        blocks = parsed.get("content") or []
        texts = [str(b.get("text") or "") for b in blocks if b.get("type") == "text"]
        out = "\n".join(t for t in texts if t).strip()
        if not out:
            raise RuntimeError("Anthropic 接口返回空文本")
        return out, _extract_usage("anthropic", parsed)

    if protocol == "gemini":
        endpoint = normalize_endpoint("gemini", base_url, model)
        contents = [_format_gemini_message(m) for m in messages]
        gen_cfg: dict[str, Any] = {"temperature": 0.35}
        if max_tokens is not None:
            gen_cfg["maxOutputTokens"] = max_tokens
        m_low = (model or "").lower()
        used_thinking_cfg = False
        if token_budget == "saver" and "2.5-flash" in m_low and (max_tokens is None or max_tokens >= 200):
            gen_cfg["thinkingConfig"] = {"thinkingBudget": 1024}
            used_thinking_cfg = True
        body = {
            "systemInstruction": {"parts": [{"text": system_prompt}]},
            "contents": contents,
            "generationConfig": gen_cfg,
        }
        headers = {"Content-Type": "application/json", "Accept": "application/json"}
        if api_key:
            headers["x-goog-api-key"] = api_key
        try:
            parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
        except RuntimeError as exc:
            if used_thinking_cfg and "HTTP 400" in str(exc):
                gen_cfg.pop("thinkingConfig", None)
                parsed = _http_json("POST", endpoint, headers, body, proxy_url=proxy_url, timeout=timeout)
            else:
                raise
        cands = parsed.get("candidates") or []
        if not cands:
            raise RuntimeError("Gemini 接口返回 candidates 为空")
        parts = (cands[0].get("content") or {}).get("parts") or []
        texts = [str(p.get("text") or "") for p in parts if not p.get("thought")]
        out = "\n".join(t for t in texts if t).strip()
        if not out:
            raise RuntimeError("Gemini 接口返回空文本")
        return out, _extract_usage("gemini", parsed)

    raise ValueError(f"Unsupported protocol: {protocol}")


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
    """Backward-compatible wrapper returning plain assistant text."""
    text, _ = call_llm_with_usage(
        protocol=protocol,
        base_url=base_url,
        api_key=api_key,
        model=model,
        system_prompt=system_prompt,
        messages=messages,
        proxy_url=proxy_url,
        timeout=timeout,
        max_tokens=max_tokens,
    )
    return text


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
    token_budget: str = "saver",
) -> str:
    """Build a compact snapshot of the learner's current mastery & saved short cards (placed at dynamic tail)."""
    mastery = read_json(paths.mastery_state, default=default_mastery_state())
    sp_states = mastery.get("sub_points", {})
    sp_name_map: dict[str, str] = {}
    for ch in ch_map.values():
        for sp in ch.get("sub_points", []):
            sp_name_map[sp["id"]] = sp["name"]

    is_deep = token_budget == "deep"
    lines: list[str] = []
    focus_sps = list(dict.fromkeys([sp for sp in target_sub_points if sp]))
    if focus_sps:
        for spid in focus_sps[: (6 if is_deep else 4)]:
            st = sp_states.get(spid) or {}
            status = STATUS_ZH.get(st.get("status", "unlearned"), "未学")
            wrong = int(st.get("wrong_count", 0))
            guessed = int(st.get("guessed_count", 0))
            lines.append(f"- {sp_name_map.get(spid, spid)}(`{spid}`): {status} 错{wrong}/蒙{guessed}")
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
                    f"- {sp['name']}(`{sp['id']}`): {STATUS_ZH[code]} 错{st.get('wrong_count', 0)}/蒙{st.get('guessed_count', 0)}"
                )
        lines.append(
            f"本章统计：红{counts['red']} 黄{counts['yellow']} 浅绿{counts['light_green']} 深绿{counts['dark_green']}/{len(ch_sps)}"
        )
        lines.extend(weak_lines[: (5 if is_deep else 3)])

    notes = list_notes(paths, chapter_id=chapter_id) if chapter_id else []
    if focus_sps and notes:
        focus_set = set(focus_sps)
        prioritized = [n for n in notes if n.get("sub_point_id") in focus_set] + [
            n for n in notes if n.get("sub_point_id") not in focus_set
        ]
    else:
        prioritized = notes
    if prioritized:
        lines.append("已记笔记（无需重复）：")
        for n in prioritized[: (3 if is_deep else 2)]:
            snippet = (n.get("body") or "").strip().replace("\n", " ")[: (100 if is_deep else 72)]
            clean_title = re.sub(r"^(?:\[[^\]]+\]\s*)+", "", str(n.get("title") or "")).strip()
            label = n.get("type_label", "笔记")
            lines.append(f"- [{label}] {clean_title or label}：{snippet}")

    return "\n".join(lines).strip()


def _is_slice_redundant(
    accepted: list[tuple[str, str, int, int]],
    source_mode: str,
    file_path: str,
    start_line: int,
    end_line: int,
) -> bool:
    """Reject exact duplicates, contained sub-ranges, or >=60% overlapping slices in the same file."""
    span = max(1, end_line - start_line + 1)
    for a_mode, a_file, a_start, a_end in accepted:
        if a_mode != source_mode or a_file != file_path:
            continue
        if a_start <= start_line and end_line <= a_end:
            return True
        overlap = max(0, min(end_line, a_end) - max(start_line, a_start) + 1)
        if overlap / span >= 0.6:
            return True
    return False


def _gather_context_parts(
    paths: DataPaths,
    chapter_id: str,
    target_sub_points: list[str],
    pinned_questions: list[dict[str, Any]],
    mode: str = "qa",
    token_budget: str = "saver",
    query_hint: str = "",
) -> tuple[str, str, list[dict[str, Any]]]:
    """Split context into (cacheable_static_context, volatile_dynamic_snapshot, slice_sources)."""
    is_deep = token_budget == "deep"
    syllabus = read_json(SYLLABUS_FILE, default={"chapters": []})
    ch_map = {c["id"]: c for c in syllabus.get("chapters", [])}
    sp_to_ch: dict[str, str] = {}
    for c in syllabus.get("chapters", []):
        for sp in c.get("sub_points", []):
            sp_to_ch[sp["id"]] = c["id"]

    # Expand latest 4 pinned questions in saver mode (6 in deep mode); transparently disclose omitted IDs
    max_pinned = 6 if is_deep else 4
    q_blocks: list[str] = []
    q_cache: dict[str, dict[str, Any]] = {}
    recent_pinned = pinned_questions[-max_pinned:]
    omitted_ids = [str(pq.get("q_id") or "") for pq in pinned_questions[:-max_pinned] if pq.get("q_id")]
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
            opts_list = full_q.get("options", [])
            opts_str = (
                " | ".join(opts_list)
                if sum(len(o) for o in opts_list) <= 95
                else "\n".join(opts_list)
            )
            rubric_str = "；".join(full_q.get("rubric_points", []))
            guessed_tag = " · 蒙" if pq.get("guessed") else ""
            q_blocks.append(
                f"### {qid}（{full_q['sub_point_id']}）\n"
                f"{full_q['stem']}\n{opts_str}\n"
                f"标答：{full_q['official_answer']} | 选：{pq.get('selected') or '未答'}{guessed_tag}\n"
                f"依据：{rubric_str}"
            )
    if omitted_ids:
        q_blocks.append(f"（另有 {len(omitted_ids)} 道较早挂入题目未展开全文：{', '.join(omitted_ids[:12])}）")

    # Tight, overlap-free textbook / concept slicing budgeted by context density
    slice_sources: list[dict[str, Any]] = []
    slice_blocks: list[str] = []
    accepted_ranges: list[tuple[str, str, int, int]] = []
    inferred_sps = [str(pq.get("sub_point_id") or "") for pq in recent_pinned if pq.get("sub_point_id")]
    refs = list(
        dict.fromkeys(
            [sp for sp in target_sub_points if sp]
            + inferred_sps
            + ([chapter_id] if not target_sub_points and not inferred_sps and chapter_id else [])
        )
    )
    has_q_rubrics = bool(q_blocks)
    if is_deep:
        max_slices, max_lines, per_slice_chars, total_slice_budget = 3, 60, 1800, 4500
    elif has_q_rubrics:
        max_slices, max_lines, per_slice_chars, total_slice_budget = 2, 36, 1100, 2000
    else:
        max_slices, max_lines, per_slice_chars, total_slice_budget = 2, 42, 1400, 2400

    used_slice_chars = 0
    for ref in refs:
        if len(slice_blocks) >= max_slices or used_slice_chars >= total_slice_budget:
            break
        sl = slice_knowledge(
            ref,
            data_dir=paths.root,
            max_lines=max_lines,
            query_hint=query_hint if not target_sub_points and not inferred_sps else "",
            mode=mode,
        )
        if not sl.get("found"):
            continue
        s_mode = str(sl["source_mode"])
        s_file = str(sl.get("file", ""))
        s_start = int(sl.get("start_line", 1))
        s_end = int(sl.get("end_line", 1))
        if _is_slice_redundant(accepted_ranges, s_mode, s_file, s_start, s_end):
            continue
        remaining = total_slice_budget - used_slice_chars
        if remaining < 240:
            break
        cap = min(per_slice_chars, remaining)
        content = str(sl["content"])[:cap].rstrip()
        if not content:
            continue
        accepted_ranges.append((s_mode, s_file, s_start, s_end))
        used_slice_chars += len(content)
        slice_sources.append(
            {
                "ref": ref,
                "source_mode": s_mode,
                "title": sl.get("title", ref),
                "lines": f"L{s_start}-L{s_end}",
            }
        )
        slice_blocks.append(
            f"### 内参[{s_mode}] {sl.get('title', ref)} (L{s_start}-L{s_end})\n{content}"
        )

    ch_info = ch_map.get(chapter_id)
    if ch_info:
        header = (
            f"章：{ch_info['title']} ({chapter_id}) | 原教材深挖：{ch_info['textbook_depth']}"
            if not is_deep
            else f"当前章节：{ch_info['title']} ({chapter_id})\n考纲基础范围：{ch_info['wangdao_scope']}\n原教材深挖重点：{ch_info['textbook_depth']}"
        )
    else:
        header = f"章：{chapter_id or '通用 408'}"

    # Order static -> dynamic so prefix cache survives note/mastery mutations across turns!
    static_sections = [header]
    if slice_blocks:
        static_sections.append("## 原教材/考官内参切片（仅作纠偏依据，禁整篇照搬）\n" + "\n\n".join(slice_blocks))
    if q_blocks:
        static_sections.append("## 挂入题目与官方答案（禁推翻确定答案）\n" + "\n\n".join(q_blocks))

    focus_sps = list(dict.fromkeys([sp for sp in target_sub_points if sp] + inferred_sps))
    snapshot = _build_learner_snapshot(paths, ch_map, chapter_id, focus_sps, token_budget=token_budget)
    dynamic_section = (
        "## 学者当前掌握度与已有短卡（仅作背景参考）\n" + snapshot
        if snapshot
        else ""
    )
    return "\n\n".join(static_sections), dynamic_section, slice_sources


def _gather_context(
    paths: DataPaths,
    chapter_id: str,
    target_sub_points: list[str],
    pinned_questions: list[dict[str, Any]],
    mode: str = "qa",
    token_budget: str = "saver",
    query_hint: str = "",
) -> tuple[str, list[dict[str, Any]]]:
    static_ctx, dynamic_ctx, sources = _gather_context_parts(
        paths,
        chapter_id,
        target_sub_points,
        pinned_questions,
        mode=mode,
        token_budget=token_budget,
        query_hint=query_hint,
    )
    combined = "\n\n".join(part for part in (static_ctx, dynamic_ctx) if part)
    return combined, sources


def build_system_prompt_parts(
    mode: str,
    static_context: str,
    dynamic_context: str = "",
    token_budget: str = "saver",
) -> tuple[str, str, str]:
    """Build (full_prompt, cacheable_static_prefix, volatile_dynamic_suffix)."""
    norm = normalize_chat_mode(mode)
    is_deep = token_budget == "deep"
    if norm == "feynman":
        mode_rule = (
            "【费曼检验】较真小白，学者未闭卷作答前禁剧透；变式抽查禁贴 ABCD，改写 1 个前置条件提问；"
            "拦截“硬件自动处理/内部机制/保存现场”黑话，最多追问 2~3 轮防疲劳。"
            f"{'追问轮控 100~220 字，直击黑话并抛 1 个精准追问；' if not is_deep else ''}"
            "仅确认讲透(pass)或明确断层(yellow/red)时在最末尾附标签（追问轮禁输出；禁自动塞笔记）：\n"
            '<copilot_actions>{"evals":[{"sub_point_id":"微考点ID","result":"pass|yellow|red"}]}</copilot_actions>'
        )
    else:
        depth_hint = (
            "允许详尽展开多步推导、跨科链路对比与原教材印证。"
            if is_deep
            else "首句直给结论/错因，再给底层因果（≤3条）与错选/易混干扰项排雷；常规 200~420 字（复杂推导不省关键步骤）。"
        )
        mode_rule = (
            f"【答疑复盘】直击挂入题卡点/干扰项或概念底层原理与 408 口径差异。{depth_hint}"
            "严禁输出 `<copilot_actions>`，禁改掌握度，禁自动塞笔记。"
        )

    static_prefix = (
        "你是 408 Study Copilot 精准考官与原教材原理解析助手（面向目标 115~135+ 考生）。\n"
        "红线：1) 禁寒暄铺垫、禁复述题干、禁生成万字笔记，可用 `$...$` 公式与简短代码；"
        "2) 严禁编造结论或推翻标答，严格依据下方切片与依据作答；"
        f"3) {mode_rule}\n\n---\n{static_context}"
    )
    dynamic_suffix = dynamic_context.strip()
    full_prompt = f"{static_prefix}\n\n{dynamic_suffix}" if dynamic_suffix else static_prefix
    return full_prompt, static_prefix, dynamic_suffix


def build_system_prompt(mode: str, context_text: str, token_budget: str = "saver") -> str:
    full_prompt, _, _ = build_system_prompt_parts(mode, context_text, "", token_budget=token_budget)
    return full_prompt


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


def _compact_history(raw_messages: list[dict[str, Any]], max_recent: int = 8) -> list[dict[str, Any]]:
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

    # Keep raw image binaries ONLY within the last 3 messages (current + immediate prior user turn)
    # so older images already analyzed in assistant text are never re-billed on turns 3..N!
    img_cutoff = max(0, len(clean) - 3)
    for i, m in enumerate(clean):
        if m.get("images") and i < img_cutoff:
            img_n = len(m["images"])
            m.pop("images", None)
            m["content"] = f"{m['content']}（此前附带 {img_n} 张图片，见上文分析）".strip()

    # For turns within max_recent, leave messages byte-identical to maximize provider prefix cache hits
    if len(clean) <= max_recent:
        return clean

    first_user_idx = next((i for i, m in enumerate(clean) if m["role"] == "user"), None)
    if first_user_idx is not None:
        tail_start = max(first_user_idx + 1, len(clean) - max(1, max_recent - 2))
        while tail_start < len(clean) and clean[tail_start]["role"] != "user":
            tail_start += 1
        tail = clean[tail_start:]
        if tail:
            # In long compacted sessions, trim older assistant essays outside the latest 4 messages
            trimmed_tail: list[dict[str, Any]] = []
            protect_from = max(0, len(tail) - 4)
            for idx, m in enumerate(tail):
                if idx < protect_from and m["role"] == "assistant" and len(m["content"]) > 600:
                    trimmed_tail.append({"role": "assistant", "content": m["content"][:520].rstrip() + "…[上文略]"})
                else:
                    trimmed_tail.append(m)

            first_user = clean[first_user_idx]
            first_raw = first_user["content"] or (
                f"（首轮附带 {len(first_user['images'])} 张图片）" if first_user.get("images") else "（首轮提问）"
            )
            first_content = first_raw if len(first_raw) <= 420 else first_raw[:400].rstrip() + "…"
            first_entry: dict[str, Any] = {"role": "user", "content": first_content}
            if first_user.get("images"):
                first_entry["images"] = first_user["images"]
            omitted = max(1, len(clean) - len(trimmed_tail) - 1)
            return [
                first_entry,
                {"role": "assistant", "content": f"（以上为本话题首轮前提，中间已折叠 {omitted} 条较早对话）"},
                *trimmed_tail,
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
    token_budget = normalize_token_budget(str(body.get("token_budget") or "saver"))
    chapter_id = str(body.get("chapter_id") or "co_03_cache").strip()
    target_sps = [str(x) for x in (body.get("target_sub_points") or []) if x]
    pinned_qs = list(body.get("pinned_questions") or [])
    user_messages = list(body.get("messages") or [])

    # Use first user message as stable query_hint so free-Q&A slices match the topic AND preserve prefix cache!
    first_user_msg = next(
        (str(m.get("content") or "").strip() for m in user_messages if m.get("role") == "user" and str(m.get("content") or "").strip()),
        "",
    )

    static_ctx, dynamic_ctx, slice_sources = _gather_context_parts(
        paths,
        chapter_id,
        target_sps,
        pinned_qs,
        mode=mode,
        token_budget=token_budget,
        query_hint=first_user_msg,
    )
    full_prompt, static_prefix, dynamic_suffix = build_system_prompt_parts(
        mode,
        static_ctx,
        dynamic_ctx,
        token_budget=token_budget,
    )
    clean_history = _compact_history(user_messages, max_recent=(14 if token_budget == "deep" else 8))

    # Smart output token guardrail (never chokes reasoning models!)
    if _is_reasoning_model(cfg["model"]):
        max_out = 4096 if cfg["protocol"] == "anthropic" else None
    elif token_budget == "deep":
        max_out = 1200 if mode == "feynman" else 2048
    else:
        max_out = 700 if mode == "feynman" else 1024

    raw_reply, usage = call_llm_with_usage(
        protocol=cfg["protocol"],
        base_url=cfg["base_url"],
        api_key=cfg["api_key"],
        model=cfg["model"],
        system_prompt=full_prompt,
        messages=clean_history,
        proxy_url=cfg["proxy_url"],
        max_tokens=max_out,
        system_static_prefix=static_prefix,
        system_dynamic_suffix=dynamic_suffix,
        token_budget=token_budget,
    )
    usage["budget_mode"] = token_budget  # type: ignore[assignment]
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
        "usage": usage,
    }
