import React, { useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  BookOpen,
  Check,
  Copy,
  Edit3,
  Globe,
  ImagePlus,
  Loader2,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Plus,
  RefreshCw,
  Send,
  Settings,
  Sparkles,
  Terminal,
  Trash2,
  Wifi,
  X,
  Zap,
} from 'lucide-react';
import { api } from '../api';
import type {
  ChatImageAttachment,
  ChatMessageItem,
  ChatMode,
  LLMConfigPublic,
  LLMProtocol,
  LLMProviderGroup,
  LLMTestResult,
  NoteCard,
  NoteCardType,
  PendingSession,
  PinnedQuestion,
  RuntimeMode,
  SubPointItem,
  TokenBudgetMode,
} from '../types';
import { compressImageFile, extractClipboardImageFiles, MAX_NOTE_IMAGES } from '../utils/imageUtils';
import { MathMarkdown } from './MathMarkdown';

const CHAT_STORAGE_KEY = 'copilot408_chat_by_ch_v1';
const STYLE_STORAGE_KEY = 'copilot408_assistant_style_v1';
const BUDGET_STORAGE_KEY = 'copilot408_token_budget_v1';

type AssistantWorkStyle = 'builtin' | 'external';

function isLikelyTextOnlyModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  if (!m) return false;
  if (/(vision|vl|omni|4o|4\.1|gemini|claude|grok-2-vision|pixtral|llava|qvq)/i.test(m)) return false;
  return /(deepseek-chat|deepseek-reasoner|deepseek-v3|deepseek-r1|qwq|llama-3|ernie-4\.5-turbo|moonshot-v1-(8|32|128)k$)/i.test(m);
}

function normalizeUiMode(m: string | null | undefined): ChatMode {
  return m === 'feynman' || m === 'feynman_prep' || m === 'variant_drill' ? 'feynman' : 'qa';
}

function loadChapterMessages(chapterKey: string): ChatMessageItem[] {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (!raw) return [];
    const map = JSON.parse(raw) as Record<string, ChatMessageItem[]>;
    return Array.isArray(map[chapterKey]) ? map[chapterKey] : [];
  } catch {
    return [];
  }
}

function saveChapterMessages(chapterKey: string, list: ChatMessageItem[]): void {
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, ChatMessageItem[]>) : {};
    if (list.length === 0) {
      delete map[chapterKey];
    } else {
      // Strip raw base64 images before persisting to localStorage so quota is never exceeded
      map[chapterKey] = list.slice(-20).map((m) => {
        if (!m.images?.length) return m;
        const { images, ...rest } = m;
        const note = `[已附 ${images.length} 张图片]`;
        return {
          ...rest,
          content: rest.content.includes(note) ? rest.content : `${rest.content}\n${note}`.trim(),
        };
      });
    }
    const keys = Object.keys(map);
    if (keys.length > 48) {
      for (const k of keys.slice(0, keys.length - 48)) delete map[k];
    }
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

interface CopilotDockProps {
  pending: PendingSession;
  wakePrompt: string;
  notes: NoteCard[];
  activeChapterId: string;
  subPointNames?: Record<string, string>;
  runtimeMode?: RuntimeMode;
  onOpenHandbook?: () => void;
  onSyncIntent: (payload: {
    chapter_id?: string;
    trigger_mode?: ChatMode;
    target_sub_points?: string[];
    pinned_questions?: PinnedQuestion[];
    feynman_draft?: string;
  }) => Promise<{ pending_session: PendingSession; wake_prompt: string; full_prompt?: string } | void>;
  onDropItem: (item: { kind: 'question'; question: PinnedQuestion } | { kind: 'sub_point'; sub_point: SubPointItem }) => void;
  onCreateNote: (payload: {
    chapter_id: string;
    sub_point_id?: string;
    type: NoteCardType;
    title: string;
    body: string;
    images?: ChatImageAttachment[];
  }) => Promise<void>;
  onUpdateNote: (
    noteId: string,
    patch: string | { title?: string; body?: string; type?: NoteCardType; images?: ChatImageAttachment[] }
  ) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onStateMutated: () => Promise<void>;
}

function formatQuestionChip(q: PinnedQuestion, subPointNames?: Record<string, string>): {
  tag: string;
  snippet: string;
  tooltip: string;
} {
  const m = /^408_(\d{4})_(\d+)$/.exec(q.q_id || '');
  const tag = m ? `${m[1]}真题 #${m[2]}` : '教材经典题';
  const rawPreview = (q.stem_preview || '')
    .replace(/^【[^】]*】\s*/, '')
    .replace(/\$+/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const fallbackName = q.sub_point_name || subPointNames?.[q.sub_point_id] || '';
  const snippet = rawPreview
    ? rawPreview.length > 18
      ? `${rawPreview.slice(0, 18)}…`
      : rawPreview
    : fallbackName || q.q_id;
  const tooltip = rawPreview ? `${tag}（${fallbackName || q.q_id}）\n${rawPreview}` : `${tag} · ${q.q_id}`;
  return { tag, snippet, tooltip };
}

const NOTE_BADGE: Record<NoteCardType, { label: string; hint: string; cls: string }> = {
  feynman_anchor: {
    label: '一句话总结',
    hint: '用自己的大白话记下彻底悟懂的核心原理',
    cls: 'bg-[#e3f4ec] text-[#1d6444] border-[#aed9c5]',
  },
  pitfall_refute: {
    label: '易错避坑',
    hint: '记下做错的原因与下次一眼识破的陷阱',
    cls: 'bg-[#fce8e8] text-[#9f1d24] border-[#eab5b7]',
  },
  extension_insight: {
    label: '拓展补充',
    hint: '记下跨科联动或原教材延伸的底层细节',
    cls: 'bg-[#e7f0f7] text-[#2c597d] border-[#bdd3e6]',
  },
};

const MODE_LABELS: Record<ChatMode, string> = {
  qa: '答疑复盘',
  feynman: '费曼检验',
};

const PROVIDER_GROUPS: Array<{ id: LLMProviderGroup; label: string }> = [
  { id: 'domestic', label: '国内主流' },
  { id: 'global', label: '国际旗舰' },
  { id: 'local', label: '本地 / 中转' },
];

const PROTOCOL_OPTIONS: Array<{ id: LLMProtocol; label: string }> = [
  { id: 'openai', label: 'OpenAI 兼容' },
  { id: 'anthropic', label: 'Anthropic 原生' },
  { id: 'gemini', label: 'Gemini 原生' },
];

export const CopilotDock: React.FC<CopilotDockProps> = ({
  pending,
  wakePrompt,
  notes,
  activeChapterId,
  subPointNames,
  runtimeMode = 'local_server',
  onOpenHandbook,
  onSyncIntent,
  onDropItem,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onStateMutated,
}) => {
  const [tab, setTab] = useState<'chat' | 'notes'>('chat');
  const [showSettings, setShowSettings] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const hasPendingContext =
    pending.target_sub_points.length > 0 || pending.pinned_questions.length > 0;
  const effectiveChapterId =
    (hasPendingContext ? pending.chapter_id : '') ||
    activeChapterId ||
    pending.chapter_id ||
    '';
  const chatChapterKey = effectiveChapterId || '_global';
  const [workStyle, setWorkStyle] = useState<AssistantWorkStyle>(() => {
    try {
      const saved = localStorage.getItem(STYLE_STORAGE_KEY);
      if (saved === 'builtin' || saved === 'external') return saved;
    } catch {
      // ignore
    }
    return 'builtin';
  });
  const [tokenBudget, setTokenBudget] = useState<TokenBudgetMode>(() => {
    try {
      const saved = localStorage.getItem(BUDGET_STORAGE_KEY);
      if (saved === 'saver' || saved === 'deep') return saved;
    } catch {
      // ignore
    }
    return 'saver';
  });
  const [mode, setMode] = useState<ChatMode>(normalizeUiMode(pending.trigger_mode));
  const [messages, setMessages] = useState<ChatMessageItem[]>(() => loadChapterMessages(chatChapterKey));
  const [input, setInput] = useState('');
  const [pendingImages, setPendingImages] = useState<ChatImageAttachment[]>([]);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [copiedKind, setCopiedKind] = useState<'none' | 'wake' | 'full'>('none');
  const [chipsExpanded, setChipsExpanded] = useState(false);

  // Real browser Web Speech voice-to-text (no fake countdown)
  const [listening, setListening] = useState(false);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [imageNotice, setImageNotice] = useState<string | null>(null);
  const recognitionRef = useRef<any>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const stopVoiceInput = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setListening(false);
  };

  const switchWorkStyle = (next: AssistantWorkStyle) => {
    stopVoiceInput();
    setWorkStyle(next);
    try {
      localStorage.setItem(STYLE_STORAGE_KEY, next);
    } catch {
      // ignore
    }
    if (next === 'external') setShowSettings(false);
  };

  const toggleTokenBudget = () => {
    setTokenBudget((prev) => {
      const next: TokenBudgetMode = prev === 'saver' ? 'deep' : 'saver';
      try {
        localStorage.setItem(BUDGET_STORAGE_KEY, next);
      } catch {
        // ignore
      }
      return next;
    });
  };

  // LLM config state
  const [llmCfg, setLlmCfg] = useState<LLMConfigPublic | null>(null);
  const [cfgGroup, setCfgGroup] = useState<LLMProviderGroup>('domestic');
  const [cfgProvider, setCfgProvider] = useState('deepseek');
  const [cfgProtocol, setCfgProtocol] = useState<LLMProtocol>('openai');
  const [cfgBaseUrl, setCfgBaseUrl] = useState('https://api.deepseek.com/v1');
  const [cfgModel, setCfgModel] = useState('deepseek-chat');
  const [cfgApiKey, setCfgApiKey] = useState('');
  const [cfgProxyUrl, setCfgProxyUrl] = useState('');
  const [cfgSaving, setCfgSaving] = useState(false);
  const [testingConn, setTestingConn] = useState(false);
  const [testResult, setTestResult] = useState<LLMTestResult | null>(null);
  const [fetchingModels, setFetchingModels] = useState(false);
  const [discoveredModels, setDiscoveredModels] = useState<string[]>([]);
  const [discoverError, setDiscoverError] = useState<string | null>(null);

  // Notes tab state
  const [noteFilter, setNoteFilter] = useState<'ALL' | NoteCardType>('ALL');
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newType, setNewType] = useState<NoteCardType>('feynman_anchor');
  const [newNoteImages, setNewNoteImages] = useState<ChatImageAttachment[]>([]);
  const [newNoteImgNotice, setNewNoteImgNotice] = useState<string | null>(null);
  const [savingQuickNote, setSavingQuickNote] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editBody, setEditBody] = useState('');
  const [editNoteImages, setEditNoteImages] = useState<ChatImageAttachment[]>([]);
  const [editNoteImgNotice, setEditNoteImgNotice] = useState<string | null>(null);
  const [savingEditNote, setSavingEditNote] = useState(false);
  const newNoteImageInputRef = useRef<HTMLInputElement | null>(null);
  const editNoteImageInputRef = useRef<HTMLInputElement | null>(null);

  const bottomRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  useEffect(() => {
    api
      .getLLMConfig()
      .then((c) => {
        setLlmCfg(c);
        setCfgProvider(c.provider);
        setCfgProtocol(c.protocol || 'openai');
        setCfgBaseUrl(c.base_url);
        setCfgModel(c.model);
        setCfgProxyUrl(c.proxy_url || '');
        const grp = c.presets?.[c.provider]?.group;
        if (grp) setCfgGroup(grp);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    setMessages(loadChapterMessages(chatChapterKey));
  }, [chatChapterKey]);

  useEffect(() => {
    if (pending.trigger_mode) {
      setMode(normalizeUiMode(pending.trigger_mode));
    }
  }, [pending.trigger_mode]);

  const updateMessages = (updater: ChatMessageItem[] | ((prev: ChatMessageItem[]) => ChatMessageItem[])) => {
    setMessages((prev) => {
      const next = typeof updater === 'function' ? updater(prev) : updater;
      saveChapterMessages(chatChapterKey, next);
      return next;
    });
  };

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, sending]);

  useEffect(() => {
    stopVoiceInput();
  }, [tab, workStyle]);

  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
    };
  }, []);

  const addImageFiles = async (files: FileList | File[]) => {
    const imgFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    const room = Math.max(0, MAX_NOTE_IMAGES - pendingImages.length);
    if (room === 0) return;
    setImageNotice(null);
    try {
      // Chat API images use 1024px / 0.76 (~45-55% fewer vision tile tokens while keeping formulas razor-sharp)
      const compressed = await Promise.all(imgFiles.slice(0, room).map((f) => compressImageFile(f, 1024, 0.76)));
      setPendingImages((prev) => [...prev, ...compressed].slice(0, MAX_NOTE_IMAGES));
      setTab('chat');
      if (workStyle === 'external') switchWorkStyle('builtin');
    } catch (err: any) {
      const msg = `图片添加失败：${err?.message || '格式不受支持，请改用常见 JPG/PNG 截图'}`;
      setImageNotice(msg);
      window.setTimeout(() => setImageNotice((cur) => (cur === msg ? null : cur)), 4000);
    }
  };

  const addNoteImageFiles = async (
    files: FileList | File[],
    target: 'new' | 'edit'
  ) => {
    const imgFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    const curCount = target === 'new' ? newNoteImages.length : editNoteImages.length;
    const setImages = target === 'new' ? setNewNoteImages : setEditNoteImages;
    const setNotice = target === 'new' ? setNewNoteImgNotice : setEditNoteImgNotice;
    const room = Math.max(0, MAX_NOTE_IMAGES - curCount);
    if (room === 0) {
      const msg = `每条笔记最多附 ${MAX_NOTE_IMAGES} 张图片`;
      setNotice(msg);
      window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3000);
      return;
    }
    setNotice(null);
    try {
      const compressed = await Promise.all(imgFiles.slice(0, room).map((f) => compressImageFile(f)));
      setImages((prev) => [...prev, ...compressed].slice(0, MAX_NOTE_IMAGES));
    } catch (err: any) {
      const msg = `图片添加失败：${err?.message || '格式不受支持，请改用常见 JPG/PNG 截图'}`;
      setNotice(msg);
      window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 4000);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      addImageFiles(imgFiles);
    }
  };

  const handleNotePaste = (e: React.ClipboardEvent, target: 'new' | 'edit') => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      addNoteImageFiles(imgFiles, target);
    }
  };

  const toggleVoiceInput = () => {
    if (listening) {
      try {
        recognitionRef.current?.stop();
      } catch {
        // ignore
      }
      setListening(false);
      return;
    }
    const SpeechRec = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    if (!SpeechRec) {
      setVoiceNotice('当前浏览器暂不支持网页语音识别，可直接用 Win+H 或平板键盘麦克风输入');
      window.setTimeout(() => setVoiceNotice(null), 4000);
      return;
    }
    setVoiceNotice(null);
    const rec = new SpeechRec();
    rec.lang = 'zh-CN';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (evt: any) => {
      let chunk = '';
      for (let i = evt.resultIndex; i < evt.results.length; i++) {
        if (evt.results[i].isFinal) {
          chunk += evt.results[i][0]?.transcript || '';
        }
      }
      if (chunk.trim()) {
        setInput((prev) => (prev ? `${prev}${prev.endsWith('\n') ? '' : ' '}${chunk.trim()}` : chunk.trim()));
      }
    };
    rec.onerror = (evt: any) => {
      setListening(false);
      if (evt?.error === 'aborted') {
        return;
      }
      if (evt?.error === 'not-allowed') {
        setVoiceNotice('未授予麦克风权限，请在浏览器地址栏允许麦克风访问');
      } else if (evt?.error === 'no-speech') {
        setVoiceNotice('未检测到语音，可重试或使用系统语音输入');
      } else {
        setVoiceNotice('语音识别已暂停，可重试或使用系统语音输入');
      }
      window.setTimeout(() => setVoiceNotice(null), 3500);
    };
    rec.onend = () => setListening(false);
    recognitionRef.current = rec;
    try {
      rec.start();
      setListening(true);
    } catch {
      setListening(false);
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      const hasImg = Array.from(e.dataTransfer.files).some((f) => f.type.startsWith('image/'));
      if (hasImg) {
        if (tab === 'notes') {
          addNoteImageFiles(e.dataTransfer.files, editingId ? 'edit' : 'new');
        } else {
          addImageFiles(e.dataTransfer.files);
        }
        return;
      }
    }
    const raw = e.dataTransfer.getData('application/x-408-item');
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw);
      onDropItem(parsed);
      setTab('chat');
    } catch {
      // ignore
    }
  };

  const handleSaveConfig = async (clearKey = false) => {
    setCfgSaving(true);
    setTestResult(null);
    try {
      const saved = await api.saveLLMConfig({
        provider: cfgProvider,
        protocol: cfgProtocol,
        base_url: cfgBaseUrl,
        model: cfgModel,
        api_key: clearKey ? undefined : cfgApiKey || undefined,
        proxy_url: cfgProxyUrl,
        clear_key: clearKey || undefined,
      });
      setLlmCfg(saved);
      setCfgApiKey('');
      if (!clearKey) {
        setShowSettings(false);
      }
    } finally {
      setCfgSaving(false);
    }
  };

  const handleTestConnection = async () => {
    setTestingConn(true);
    setTestResult(null);
    setDiscoverError(null);
    try {
      const res = await api.testLLMConnection({
        protocol: cfgProtocol,
        base_url: cfgBaseUrl,
        model: cfgModel,
        api_key: cfgApiKey || undefined,
        proxy_url: cfgProxyUrl,
      });
      setTestResult(res);
    } catch (err: any) {
      setTestResult({ ok: false, error: err?.message || '测试请求异常' });
    } finally {
      setTestingConn(false);
    }
  };

  const handleFetchModels = async () => {
    setFetchingModels(true);
    setDiscoverError(null);
    try {
      const res = await api.fetchLLMModels({
        protocol: cfgProtocol,
        base_url: cfgBaseUrl,
        api_key: cfgApiKey || undefined,
        proxy_url: cfgProxyUrl,
      });
      if (res.ok && res.models.length > 0) {
        setDiscoveredModels(res.models);
        if (!cfgModel && res.models[0]) {
          setCfgModel(res.models[0]);
        }
      } else {
        setDiscoveredModels([]);
        setDiscoverError(res.error || '未返回可用模型列表，可手动输入模型 ID');
      }
    } catch (err: any) {
      setDiscoveredModels([]);
      setDiscoverError(err?.message || '拉取模型失败');
    } finally {
      setFetchingModels(false);
    }
  };

  const sendMessage = async (textOverride?: string, modeOverride?: ChatMode) => {
    const content = (textOverride ?? input).trim();
    const imgsToSend = pendingImages;
    if ((!content && imgsToSend.length === 0) || sending) return;
    const activeMode = modeOverride || mode;
    if (modeOverride) setMode(modeOverride);
    if (listening) {
      stopVoiceInput();
    }

    const userMsg: ChatMessageItem = {
      id: `u_${Date.now()}`,
      role: 'user',
      content: content || '请帮我看看这张图里的题目 / 推导过程。',
      ...(imgsToSend.length > 0 ? { images: imgsToSend } : {}),
    };
    const nextHistory = [...messages, userMsg];
    updateMessages(nextHistory);
    if (!textOverride) {
      setInput('');
    }
    if (imgsToSend.length > 0) {
      setPendingImages([]);
    }
    setSending(true);

    // Sync pending_session draft too so external Skill always has latest context
    onSyncIntent({
      chapter_id: effectiveChapterId || undefined,
      trigger_mode: activeMode,
      target_sub_points: pending.target_sub_points,
      pinned_questions: pending.pinned_questions,
      feynman_draft: activeMode === 'feynman' ? userMsg.content : '',
    }).catch(() => {});

    try {
      const res = await api.sendChat({
        chapter_id: effectiveChapterId || 'co_03_cache',
        trigger_mode: activeMode,
        target_sub_points: pending.target_sub_points,
        pinned_questions: pending.pinned_questions,
        token_budget: tokenBudget,
        messages: nextHistory.map((m) => ({
          role: m.role,
          content: m.content,
          ...(m.images?.length ? { images: m.images } : {}),
        })),
      });
      const aiMsg: ChatMessageItem = {
        id: `a_${Date.now()}`,
        role: 'assistant',
        content: res.reply,
        slice_sources: res.slice_sources,
        receipts: res.actions_applied?.receipts || [],
        usage: res.usage,
        needs_config: res.needs_config,
      };
      updateMessages((prev) => [...prev, aiMsg]);
      if (res.needs_config) {
        setShowSettings(true);
      }
      if ((res.actions_applied?.evals?.length || 0) > 0) {
        await onStateMutated();
      }
    } catch (err: any) {
      updateMessages((prev) => [
        ...prev,
        {
          id: `e_${Date.now()}`,
          role: 'assistant',
          content: `请求模型失败：${err.message}\n\n可点击右上角「⚙️」检查模型地址与 API Key（若发图报错请切换到支持识图的模型），或切到顶部「外部 Agent」免 Key 复制提问。`,
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleDraftCardFromReply = (replyText: string) => {
    const clean = replyText
      .replace(/```[\s\S]*?```/g, '')
      .replace(/[#>*`]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    setNewTitle('');
    setNewBody(clean.slice(0, 140));
    setNewNoteImages([]);
    setNewNoteImgNotice(null);
    setNewType(mode === 'feynman' ? 'feynman_anchor' : 'pitfall_refute');
    setTab('notes');
  };

  const copyTextToClipboard = async (text: string, kind: 'wake' | 'full') => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopiedKind(kind);
    window.setTimeout(() => setCopiedKind('none'), 2200);
  };

  const handleCopyPrompt = async (kind: 'wake' | 'full') => {
    const res = await onSyncIntent({
      chapter_id: effectiveChapterId || undefined,
      trigger_mode: mode,
      target_sub_points: pending.target_sub_points,
      pinned_questions: pending.pinned_questions,
      feynman_draft: input.trim(),
    });
    const fallbackWake =
      wakePrompt ||
      `读取 408-study-copilot 交接单，针对 ${
        pending.target_sub_points.map((s) => subPointNames?.[s] || s).join('、') || effectiveChapterId || '当前章节'
      }（${pending.pinned_questions.length} 道题）启动 ${MODE_LABELS[mode]}。`;
    const text =
      kind === 'full'
        ? res?.full_prompt || fallbackWake
        : res?.wake_prompt || fallbackWake;
    await copyTextToClipboard(text, kind);
  };

  const removeQuestion = (qId: string) => {
    onSyncIntent({ pinned_questions: pending.pinned_questions.filter((q) => q.q_id !== qId) });
  };

  const removeSubPoint = (spId: string) => {
    onSyncIntent({ target_sub_points: pending.target_sub_points.filter((id) => id !== spId) });
  };

  const clearAllAttachments = () => {
    setChipsExpanded(false);
    onSyncIntent({ target_sub_points: [], pinned_questions: [], feynman_draft: '' });
  };

  const filteredNotes = notes.filter((n) => noteFilter === 'ALL' || n.type === noteFilter);
  const attachCount = pending.pinned_questions.length + pending.target_sub_points.length;

  return (
    <aside
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={handleDrop}
      className={`flex h-full flex-col border-l transition-colors ${
        dragOver
          ? 'border-[#7e4b8e] bg-[#f0e6f3] ring-2 ring-inset ring-[#7e4b8e]/40'
          : 'border-[#ddd6cc] bg-[#ece7e1]'
      }`}
    >
      {/* Top Tab Header */}
      <div className="flex shrink-0 items-center gap-1 border-b border-[#ddd6cc] px-2.5 py-2">
        <button
          onClick={() => setTab('chat')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
            tab === 'chat'
              ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs border border-[#dad3c8]'
              : 'text-[#6f665e] hover:bg-[#e3dcd3] hover:text-[#2b2523]'
          }`}
        >
          <MessageSquare className="h-3.5 w-3.5 text-[#7e4b8e]" />
          外脑助手
          {attachCount > 0 && (
            <span className="rounded-full bg-[#efe3f3] px-1.5 text-[10px] font-semibold text-[#6d3b7d]">
              {attachCount}
            </span>
          )}
        </button>
        <button
          onClick={() => setTab('notes')}
          className={`flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-xs font-medium transition ${
            tab === 'notes'
              ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs border border-[#dad3c8]'
              : 'text-[#6f665e] hover:bg-[#e3dcd3] hover:text-[#2b2523]'
          }`}
        >
          <BookMarked className="h-3.5 w-3.5 text-[#2f8f63]" />
          我的笔记
          <span className="rounded-full bg-[#e2dbd1] px-1.5 text-[10px] text-[#5c534b]">{notes.length}</span>
        </button>
        <button
          onClick={() => setShowSettings((s) => !s)}
          className={`relative flex items-center justify-center rounded-lg p-1.5 text-xs transition ${
            showSettings
              ? 'bg-[#7e4b8e] text-white'
              : 'text-[#6f665e] hover:bg-[#e3dcd3] hover:text-[#2b2523]'
          }`}
          title="配置右侧对话框模型接口（20+ 平台 / OpenAI·Anthropic·Gemini 三协议 / 本地 Ollama）"
        >
          <Settings className="h-3.5 w-3.5" />
          <span
            className={`absolute right-1 top-1 h-1.5 w-1.5 rounded-full ${
              llmCfg?.configured ? 'bg-[#2f8f63]' : 'bg-[#c27803]'
            }`}
          />
        </button>
      </div>

      {/* Collapsible Inline LLM Settings Panel */}
      {showSettings && (
        <div className="max-h-[72vh] shrink-0 space-y-2.5 overflow-y-auto border-b border-[#d9d2c7] bg-[#f7f4ee] p-3 text-xs">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[#2b2523]">模型接口配置（仅存本地私有目录）</span>
            <button onClick={() => setShowSettings(false)} className="text-[#8d8379] hover:text-[#2b2523]">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* 3 Categorized Provider Groups */}
          <div className="space-y-1.5">
            <div className="grid grid-cols-3 gap-1 rounded-lg border border-[#ddd6cc] bg-[#ece6dd] p-0.5 text-[10.5px]">
              {PROVIDER_GROUPS.map((g) => {
                const count = llmCfg
                  ? Object.values(llmCfg.presets).filter((p) => p.group === g.id).length
                  : 0;
                return (
                  <button
                    key={g.id}
                    onClick={() => setCfgGroup(g.id)}
                    className={`rounded-md py-1 font-medium transition ${
                      cfgGroup === g.id
                        ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                        : 'text-[#6f665e] hover:text-[#2b2523]'
                    }`}
                  >
                    {g.label}
                    {count > 0 && <span className="ml-0.5 text-[9.5px] opacity-70">({count})</span>}
                  </button>
                );
              })}
            </div>

            <div className="flex flex-wrap gap-1">
              {llmCfg &&
                Object.entries(llmCfg.presets)
                  .filter(([, preset]) => preset.group === cfgGroup)
                  .map(([key, preset]) => (
                    <button
                      key={key}
                      onClick={() => {
                        setCfgProvider(key);
                        setCfgProtocol(preset.protocol || 'openai');
                        setCfgBaseUrl(preset.base_url);
                        setCfgModel(preset.default_model);
                        setDiscoveredModels([]);
                        setDiscoverError(null);
                        setTestResult(null);
                      }}
                      className={`rounded-md border px-2 py-0.5 text-[11px] transition ${
                        cfgProvider === key
                          ? 'border-[#7e4b8e] bg-[#f3eaf6] font-medium text-[#6d3b7d]'
                          : 'border-[#ddd6cc] bg-[#faf8f4] text-[#5c534b] hover:bg-[#ebe5dc]'
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
            </div>
          </div>

          {/* Native Wire Protocol Selector */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10.5px] text-[#7a7067]">
              <span>原生接口协议（中转站/自定义可自由切换）</span>
            </div>
            <div className="grid grid-cols-3 gap-1">
              {PROTOCOL_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => {
                    setCfgProtocol(opt.id);
                    setTestResult(null);
                  }}
                  className={`rounded-lg border py-1 text-[10.5px] font-medium transition ${
                    cfgProtocol === opt.id
                      ? 'border-[#7e4b8e] bg-[#f3eaf6] text-[#6d3b7d]'
                      : 'border-[#dad3c8] bg-[#faf8f4] text-[#5c534b] hover:bg-[#ebe5dc]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          {/* Base URL */}
          <div className="space-y-1">
            <input
              value={cfgBaseUrl}
              onChange={(e) => {
                setCfgBaseUrl(e.target.value);
                setTestResult(null);
              }}
              placeholder="Base URL（支持填域名、/v1、中转站或 Azure 完整地址）"
              className="w-full rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] text-[#2b2523] outline-none focus:border-[#7e4b8e]"
            />
          </div>

          {/* Model ID + Live Discovery Button */}
          <div className="space-y-1.5">
            <div className="flex gap-1.5">
              <input
                value={cfgModel}
                onChange={(e) => {
                  setCfgModel(e.target.value);
                  setTestResult(null);
                }}
                placeholder="模型 ID（如 deepseek-chat / gemini-2.5-flash）"
                className="min-w-0 flex-1 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] text-[#2b2523] outline-none focus:border-[#7e4b8e]"
              />
              <button
                onClick={handleFetchModels}
                disabled={fetchingModels || !cfgBaseUrl.trim()}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] px-2 py-1 text-[10.5px] font-medium text-[#4c443d] hover:bg-[#eae3d9] disabled:opacity-45"
                title="从当前接口实时拉取可用模型列表"
              >
                <RefreshCw className={`h-3 w-3 ${fetchingModels ? 'animate-spin' : ''}`} />
                拉取模型
              </button>
            </div>

            {/* Discovered Models Selector OR Preset Model Quick-Chips */}
            {discoveredModels.length > 0 ? (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#2f8f63]">
                  <span>✓ 已实时拉取 {discoveredModels.length} 个模型</span>
                  <button
                    onClick={() => setDiscoveredModels([])}
                    className="text-[#8d8379] hover:text-[#2b2523]"
                  >
                    收起
                  </button>
                </div>
                <select
                  value={discoveredModels.includes(cfgModel) ? cfgModel : ''}
                  onChange={(e) => {
                    if (e.target.value) setCfgModel(e.target.value);
                  }}
                  className="w-full rounded-lg border border-[#aed9c5] bg-[#f1f9f5] px-2 py-1 font-mono text-[11px] text-[#1d6444] outline-none"
                >
                  <option value="">-- 选择已拉取的模型 --</option>
                  {discoveredModels.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              (() => {
                const presetModels = llmCfg?.presets?.[cfgProvider]?.models || [];
                if (presetModels.length === 0) return null;
                return (
                  <div className="flex flex-wrap gap-1">
                    {presetModels.map((m) => (
                      <button
                        key={m}
                        onClick={() => setCfgModel(m)}
                        className={`rounded border px-1.5 py-0.5 font-mono text-[10px] transition ${
                          cfgModel === m
                            ? 'border-[#7e4b8e] bg-[#f3eaf6] text-[#6d3b7d]'
                            : 'border-[#e0d9cf] bg-[#faf8f4] text-[#6f665e] hover:bg-[#ebe5dc]'
                        }`}
                      >
                        {m}
                      </button>
                    ))}
                  </div>
                );
              })()
            )}
            {discoverError && (
              <div className="rounded-md border border-[#eab5b7] bg-[#fce8e8] px-2 py-1 text-[10.5px] text-[#9f1d24]">
                拉取失败：{discoverError}
              </div>
            )}
          </div>

          {/* API Key */}
          <div className="flex gap-1.5">
            <input
              type="password"
              value={cfgApiKey}
              onChange={(e) => {
                setCfgApiKey(e.target.value);
                setTestResult(null);
              }}
              placeholder={
                llmCfg?.has_api_key
                  ? `已存 ${llmCfg.api_key_preview}（留空保持原 Key）`
                  : 'API Key（本地 Ollama / LM Studio 可留空）'
              }
              className="min-w-0 flex-1 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] text-[#2b2523] outline-none focus:border-[#7e4b8e]"
            />
            {llmCfg?.has_api_key && (
              <button
                onClick={() => handleSaveConfig(true)}
                disabled={cfgSaving}
                className="shrink-0 rounded-lg border border-[#e3c2c4] bg-[#faf8f4] px-2 py-1 text-[10.5px] text-[#9f1d24] hover:bg-[#fce8e8]"
                title="清空已保存的本地 API Key"
              >
                清Key
              </button>
            )}
          </div>

          {/* Optional Proxy URL (local server mode) or CORS note (standalone PWA mode) */}
          {runtimeMode === 'standalone_pwa' ? (
            <div className="rounded-lg border border-[#e3ddd3] bg-[#f4f1ea] px-2.5 py-1.5 text-[10px] leading-snug text-[#6f665e]">
              平板免配置独立态：浏览器直连模型接口，优先推荐开放跨域的 DeepSeek / 硅基流动 / 智谱 / Gemini / OpenRouter / Anthropic。
            </div>
          ) : (
            <div className="flex items-center gap-1.5 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 focus-within:border-[#7e4b8e]">
              <Globe className="h-3 w-3 shrink-0 text-[#8d8379]" />
              <input
                value={cfgProxyUrl}
                onChange={(e) => {
                  setCfgProxyUrl(e.target.value);
                  setTestResult(null);
                }}
                placeholder="可选代理（留空自动跟随系统代理，如 http://127.0.0.1:7890）"
                className="min-w-0 flex-1 bg-transparent font-mono text-[10.5px] text-[#2b2523] placeholder-[#9c9288] outline-none"
              />
            </div>
          )}

          {/* Live Test Connection Result */}
          {testResult && (
            <div
              className={`rounded-lg border px-2.5 py-1.5 text-[10.5px] leading-snug ${
                testResult.ok
                  ? 'border-[#aed9c5] bg-[#e3f4ec] text-[#1d6444]'
                  : 'border-[#eab5b7] bg-[#fce8e8] text-[#9f1d24]'
              }`}
            >
              {testResult.ok ? (
                <span>
                  ✓ 连通成功 · {testResult.latency_ms} ms · {testResult.model} ({testResult.protocol})
                </span>
              ) : (
                <span className="break-all">✗ 连接失败：{testResult.error}</span>
              )}
            </div>
          )}

          {/* Action Row: Test + Save */}
          <div className="grid grid-cols-2 gap-1.5 pt-0.5">
            <button
              onClick={handleTestConnection}
              disabled={testingConn || !cfgBaseUrl.trim() || !cfgModel.trim()}
              className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-1.5 text-xs font-medium text-[#3b3330] hover:bg-[#eae3d9] disabled:opacity-50"
            >
              {testingConn ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Wifi className="h-3.5 w-3.5 text-[#2f8f63]" />}
              {testingConn ? '测速中...' : '测试连接'}
            </button>
            <button
              onClick={() => handleSaveConfig(false)}
              disabled={cfgSaving || !cfgBaseUrl.trim() || !cfgModel.trim()}
              className="rounded-lg bg-[#7e4b8e] py-1.5 text-xs font-semibold text-white hover:bg-[#6a3d78] disabled:opacity-50"
            >
              {cfgSaving ? '保存中...' : '保存并启用'}
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: REAL INTERACTIVE AI CHAT BOX */}
      {tab === 'chat' && (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Compact Context Attachment Strip (Drop Target) */}
          <div className="shrink-0 space-y-1.5 border-b border-[#ded7cd] bg-[#f1ece4]/80 px-3 py-2">
            {/* Workstyle Switcher: Built-in API vs External Agent (Codex / Antigravity / Claude Code / Doubao) */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="inline-flex rounded-lg border border-[#d9d2c7] bg-[#e6dfd7] p-0.5 text-[10px]">
                <button
                  onClick={() => switchWorkStyle('builtin')}
                  className={`rounded-md px-2 py-0.5 font-medium transition ${
                    workStyle === 'builtin'
                      ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                      : 'text-[#6f665e] hover:text-[#2b2523]'
                  }`}
                >
                  内置对话 (API)
                </button>
                <button
                  onClick={() => switchWorkStyle('external')}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 font-medium transition ${
                    workStyle === 'external'
                      ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                      : 'text-[#6f665e] hover:text-[#2b2523]'
                  }`}
                >
                  <Terminal className="h-2.5 w-2.5 text-[#7e4b8e]" />
                  外部 Agent / 免Key
                </button>
              </div>
              {workStyle === 'external' ? (
                <button
                  onClick={() => onStateMutated()}
                  className="inline-flex items-center gap-1 text-[10px] text-[#7a7067] hover:text-[#7e4b8e]"
                  title="同步外部 Agent 写入的掌握度更新"
                >
                  <RefreshCw className="h-2.5 w-2.5" />
                  刷新状态
                </button>
              ) : (
                <button
                  type="button"
                  onClick={toggleTokenBudget}
                  className={`inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] font-medium transition ${
                    tokenBudget === 'saver'
                      ? 'border-[#b9decb] bg-[#e9f5ef] text-[#1d6444] hover:bg-[#dceee4]'
                      : 'border-[#d6bddf] bg-[#f3eaf6] text-[#6d3b7d] hover:bg-[#eadbf0]'
                  }`}
                  title={
                    tokenBudget === 'saver'
                      ? '当前：省流均衡（前缀缓存+精准单节切片+旧图自动剥离+精炼输出，省 55%~80% Token 且不降质；点一下切换完整深挖）'
                      : '当前：完整深挖（展开更多切片、长历史与详尽多步推导；点一下切回省流均衡）'
                  }
                >
                  <Zap className="h-2.5 w-2.5" />
                  {tokenBudget === 'saver' ? '省流均衡' : '完整深挖'}
                </button>
              )}
            </div>

            {/* Streamlined 2-Mode Switcher */}
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-[#ddd6cc] bg-[#e6dfd7] p-0.5 text-[11px]">
              {(['qa', 'feynman'] as ChatMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => {
                    setMode(m);
                    onSyncIntent({ trigger_mode: m });
                  }}
                  className={`rounded-md py-1 font-medium transition ${
                    mode === m
                      ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs'
                      : 'text-[#6f665e] hover:text-[#2b2523]'
                  }`}
                >
                  {MODE_LABELS[m]}
                  <span className="ml-1 text-[9.5px] opacity-65">
                    {m === 'qa' ? '不改掌握度' : '冲深绿'}
                  </span>
                </button>
              ))}
            </div>

            {/* Pinned Questions & Sub-Points Chips (learner-chosen only; bounded height) */}
            {attachCount === 0 ? (
              <div
                className={`rounded-lg border border-dashed px-2.5 py-1.5 text-center text-[10.5px] transition ${
                  dragOver
                    ? 'border-[#7e4b8e] bg-[#efe3f3] text-[#6d3b7d]'
                    : 'border-[#d3cbc0] text-[#857b71]'
                }`}
              >
                {dragOver ? '松手挂入本次对话' : '直接提问，或点左侧「+ 问 AI」主动挂入具体题目'}
              </div>
            ) : (
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[10px] text-[#7a7067]">
                  <span>
                    已挂入 {pending.target_sub_points.length} 考点 · {pending.pinned_questions.length} 题
                  </span>
                  <div className="flex items-center gap-2">
                    {attachCount > 4 && (
                      <button
                        onClick={() => setChipsExpanded((v) => !v)}
                        className="font-medium text-[#7e4b8e] hover:underline"
                      >
                        {chipsExpanded ? '收起' : `展开全部 (${attachCount})`}
                      </button>
                    )}
                    <button
                      onClick={clearAllAttachments}
                      className="text-[#8d8379] hover:text-[#c8373b]"
                    >
                      清空
                    </button>
                  </div>
                </div>
                <div
                  className={`flex flex-wrap items-center gap-1 overflow-y-auto pr-0.5 ${
                    chipsExpanded ? 'max-h-40' : 'max-h-[68px]'
                  }`}
                >
                  {pending.target_sub_points.map((spId) => {
                    const label = subPointNames?.[spId] || spId;
                    return (
                      <span
                        key={spId}
                        title={`考点：${label} (${spId})`}
                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#d6bddf] bg-[#f3eaf6] px-1.5 py-0.5 text-[10.5px] font-medium text-[#6d3b7d]"
                      >
                        <span className="truncate max-w-[175px]">考点：{label}</span>
                        <button onClick={() => removeSubPoint(spId)} className="shrink-0 hover:text-[#2b2523]">
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    );
                  })}
                  {pending.pinned_questions.map((q) => {
                    const fmt = formatQuestionChip(q, subPointNames);
                    return (
                      <span
                        key={q.q_id}
                        title={fmt.tooltip}
                        className="inline-flex max-w-full items-center gap-1 rounded-md border border-[#d7cfc4] bg-[#faf8f4] px-2 py-0.5 text-[10.5px] text-[#2b2523]"
                      >
                        <span className="shrink-0 rounded bg-[#efe9e1] px-1 py-0.2 font-semibold text-[#5c534b]">
                          {fmt.tag}
                        </span>
                        <span className="truncate max-w-[155px] text-[#4c443d]">{fmt.snippet}</span>
                        {q.is_correct === false && <span className="shrink-0 font-semibold text-[#c8373b]">错</span>}
                        {q.is_correct && q.guessed && <span className="shrink-0 font-semibold text-[#c27803]">蒙</span>}
                        <button
                          onClick={() => removeQuestion(q.q_id)}
                          className="shrink-0 text-[#958b81] hover:text-[#c8373b]"
                        >
                          <X className="h-2.5 w-2.5" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              </div>
            )}
          </div>

          {/* EXTERNAL AGENT / ZERO-KEY HANDOFF VIEW */}
          {workStyle === 'external' ? (
            <div className="flex flex-1 flex-col justify-between gap-3 overflow-y-auto p-3">
              <div className="space-y-3">
                <div className="rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-3.5 text-xs leading-relaxed text-[#5c534b] space-y-1.5">
                  <div className="flex items-center gap-1.5 font-semibold text-[#2b2523]">
                    <Terminal className="h-3.5 w-3.5 text-[#7e4b8e]" />
                    {runtimeMode === 'local_server'
                      ? '配合 Codex / Antigravity / Claude Code（免配 Key）'
                      : '零配置配合任意 AI App（免配 Key）'}
                  </div>
                  <p className="text-[11.5px] text-[#6f665e]">
                    {runtimeMode === 'local_server'
                      ? '点左侧「+ 问 AI」把题目挂进来，一键复制唤醒口令贴进你的 Codex / Antigravity / Claude Code，外部 Agent 会自动读交接单与本地原教材切片。'
                      : '不用配 API Key！挂入题目后点下方按钮，一键复制完整题干、选项、解析与指令，直接粘贴到豆包 / DeepSeek / Kimi / ChatGPT App 就能问。'}
                  </p>
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px] text-[#7a7067]">
                    <span>补充你的提问或闭卷口述草稿（可选）</span>
                    <button
                      onClick={toggleVoiceInput}
                      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] transition ${
                        listening
                          ? 'bg-[#fce8e8] text-[#c8373b] font-medium'
                          : 'text-[#6f665e] hover:bg-[#e6dfd6]'
                      }`}
                    >
                      {listening ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3" />}
                      {listening ? '停止语音' : '语音输入'}
                    </button>
                  </div>
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    rows={4}
                    placeholder={
                      mode === 'feynman'
                        ? '写下或语音口述你的闭卷理解，复制时会自动带入...'
                        : '写下你具体卡在哪一步（留空也可以直接复制题目）...'
                    }
                    className="w-full resize-none rounded-xl border border-[#d6cfc5] bg-[#faf8f4] p-2.5 text-xs leading-relaxed text-[#2b2523] placeholder-[#9c9288] outline-none focus:border-[#7e4b8e]"
                  />
                  {imageNotice && <div className="text-[10.5px] text-[#c8373b]">{imageNotice}</div>}
                  {voiceNotice && <div className="text-[10.5px] text-[#c27803]">{voiceNotice}</div>}
                </div>
              </div>

              <div className="space-y-2">
                {runtimeMode === 'local_server' ? (
                  <>
                    <button
                      onClick={() => handleCopyPrompt('wake')}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#7e4b8e] py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[#6a3d78] transition"
                    >
                      {copiedKind === 'wake' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKind === 'wake'
                        ? '已写入交接单并复制唤醒口令！'
                        : '复制给 Codex / Antigravity / Claude Code'}
                    </button>
                    <button
                      onClick={() => handleCopyPrompt('full')}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] py-2 text-xs font-medium text-[#4c443d] hover:bg-[#eae3d9] transition"
                    >
                      {copiedKind === 'full' ? <Check className="h-3.5 w-3.5 text-[#2f8f63]" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedKind === 'full' ? '已复制完整题干与解析！' : '复制完整题干（贴给豆包 / DeepSeek / ChatGPT）'}
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => handleCopyPrompt('full')}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#7e4b8e] py-2.5 text-xs font-semibold text-white shadow-xs hover:bg-[#6a3d78] transition"
                  >
                    {copiedKind === 'full' ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                    {copiedKind === 'full'
                      ? '已复制完整题干与解析！'
                      : '一键复制完整题目（贴给豆包 / DeepSeek / ChatGPT）'}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Scrollable Message Stream (Built-in API Mode) */}
              <div className="flex-1 space-y-3 overflow-y-auto px-3 py-3">
            {messages.length === 0 ? (
              <div className="space-y-3 pt-2">
                <div className="rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-3.5 text-xs leading-relaxed text-[#5c534b]">
                  <div className="flex items-center gap-1.5 font-semibold text-[#2b2523]">
                    <Sparkles className="h-3.5 w-3.5 text-[#7e4b8e]" />
                    外脑助手
                  </div>
                  <p className="mt-1.5 text-[11.5px] text-[#6f665e]">
                    交卷只把错题归纳到左侧掌握度图谱，不会擅自塞题或改笔记。
                    <strong className="text-[#2b2523]">「答疑复盘」</strong>随时自由问或挂题拆解（永不误标红）；
                    想冲深绿再手动切<strong className="text-[#2b2523]">「费曼检验」</strong>。
                  </p>
                  {llmCfg?.configured ? (
                    <div className="mt-2 flex items-center justify-between rounded-lg border border-[#e3ddd3] bg-[#f4f1ea] px-2.5 py-1 text-[10.5px] text-[#5c534b]">
                      <span className="truncate font-mono">
                        ● {llmCfg.model} · {llmCfg.protocol}
                      </span>
                      <button
                        onClick={() => setShowSettings(true)}
                        className="shrink-0 text-[#7e4b8e] hover:underline"
                      >
                        切换
                      </button>
                    </div>
                  ) : (
                    <button
                      onClick={() => setShowSettings(true)}
                      className="mt-2 inline-flex items-center gap-1 rounded-lg border border-[#d6bddf] bg-[#f3eaf6] px-2.5 py-1 text-[11px] font-medium text-[#6d3b7d] hover:bg-[#eadbf0]"
                    >
                      <Settings className="h-3 w-3" />
                      配置模型接口（20+ 平台 / 三协议 / Ollama）
                    </button>
                  )}
                </div>

                {/* Quick Action Starters */}
                <div className="space-y-1.5">
                  <div className="text-[10.5px] font-medium text-[#8d8379]">按需发起：</div>
                  {mode === 'qa' ? (
                    <>
                      <button
                        onClick={() =>
                          sendMessage(
                            pending.pinned_questions.length > 0
                              ? '请结合原教材底层原理拆解我挂进来的题目，重点指出干扰项陷阱与关键判断依据。'
                              : '结合我本章目前的薄弱考点，帮我梳理一下最容易混淆的核心底层原理与 408 口径差异。',
                            'qa'
                          )
                        }
                        className="block w-full rounded-xl border border-[#ddd6cc] bg-[#faf8f4] px-3 py-2 text-left text-xs text-[#3b3330] hover:border-[#7e4b8e]/60 hover:bg-[#f6f1f8] transition"
                      >
                        🎯 {pending.pinned_questions.length > 0 ? '拆解我主动挂入的题目与干扰项' : '结合本章薄弱点做底层原理答疑'}
                      </button>
                      <button
                        onClick={() =>
                          sendMessage(
                            '请从跨科软硬件协同角度，帮我串联一下本章核心机制与其他科目最常联动考查的地方。',
                            'qa'
                          )
                        }
                        className="block w-full rounded-xl border border-[#ddd6cc] bg-[#faf8f4] px-3 py-2 text-left text-xs text-[#3b3330] hover:border-[#7e4b8e]/60 hover:bg-[#f6f1f8] transition"
                      >
                        🔭 跨科底层原理延伸答疑（不改掌握度）
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        onClick={() =>
                          sendMessage(
                            '请针对当前考点给我出一道直击底层因果的闭卷费曼提问，先不要剧透答案，等我口述后再挑刺。',
                            'feynman'
                          )
                        }
                        className="block w-full rounded-xl border border-[#ddd6cc] bg-[#faf8f4] px-3 py-2 text-left text-xs text-[#3b3330] hover:border-[#7e4b8e]/60 hover:bg-[#f6f1f8] transition"
                      >
                        🎙️ 出题考我 60 秒闭卷费曼（冲深绿）
                      </button>
                      <button
                        onClick={() =>
                          sendMessage(
                            '请针对当前微考点，隐去 ABCD 选项并改写一个前置条件（如路数/编址单位/策略），出 1 道变式题检验我。',
                            'feynman'
                          )
                        }
                        className="block w-full rounded-xl border border-[#ddd6cc] bg-[#faf8f4] px-3 py-2 text-left text-xs text-[#3b3330] hover:border-[#7e4b8e]/60 hover:bg-[#f6f1f8] transition"
                      >
                        🔀 隐选项 + 改条件变式检验
                      </button>
                    </>
                  )}
                </div>
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className={`flex flex-col ${m.role === 'user' ? 'items-end' : 'items-start'}`}
                >
                  <div
                    className={`max-w-[94%] rounded-2xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-[#efe4f2] text-[#2b2523] border border-[#dfc9e6]'
                        : 'bg-[#faf8f4] text-[#2b2523] border border-[#ddd6cc] shadow-2xs'
                    }`}
                  >
                    {m.images && m.images.length > 0 && (
                      <div className="mb-2 flex flex-wrap gap-1.5">
                        {m.images.map((im) => (
                          <button
                            key={im.id}
                            type="button"
                            onClick={() => setLightboxUrl(im.data_url)}
                            className="overflow-hidden rounded-lg border border-[#d6bddf] bg-white/80 hover:opacity-90"
                            title="点击查看大图"
                          >
                            <img src={im.data_url} alt={im.name || '附图'} className="h-20 w-20 object-cover" />
                          </button>
                        ))}
                      </div>
                    )}
                    <MathMarkdown text={m.content} />

                    {/* Grounded Textbook Slice Badges + Learner-Initiated Save-to-Card */}
                    {m.role === 'assistant' && !m.needs_config && (
                      <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 border-t border-[#ece6dc] pt-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {m.slice_sources?.map((s, i) => (
                            <span
                              key={i}
                              className="inline-flex items-center gap-1 rounded bg-[#f1ece4] px-1.5 py-0.5 text-[10px] text-[#7a7067]"
                            >
                              <BookOpen className="h-2.5 w-2.5 text-[#7e4b8e]" />
                              {s.source_mode === 'raw_textbook' ? '原书切片' : '内置补丁'} · {s.lines}
                            </span>
                          ))}
                          {m.usage && m.usage.total_tokens > 0 && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded bg-[#eef5f1] px-1.5 py-0.5 font-mono text-[9.5px] text-[#28684b]"
                              title={`本次消耗：输入 ${m.usage.prompt_tokens}（缓存命中 ${m.usage.cached_tokens}）· 输出 ${m.usage.completion_tokens}${
                                m.usage.thinking_tokens ? `（思考 ${m.usage.thinking_tokens}）` : ''
                              } · 共 ${m.usage.total_tokens} tokens`}
                            >
                              <Zap className="h-2.5 w-2.5" />
                              {m.usage.prompt_tokens}入
                              {m.usage.cached_tokens > 0 && m.usage.prompt_tokens > 0
                                ? `(${Math.round((m.usage.cached_tokens / m.usage.prompt_tokens) * 100)}%缓)`
                                : ''}
                              ·{m.usage.completion_tokens}出
                            </span>
                          )}
                        </div>
                        <button
                          onClick={() => handleDraftCardFromReply(m.content)}
                          className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-[#6f665e] hover:bg-[#efe9e0] hover:text-[#2f8f63] transition"
                          title="把这段精华改写成你自己的笔记保存"
                        >
                          <BookMarked className="h-2.5 w-2.5" />
                          记入笔记
                        </button>
                      </div>
                    )}

                    {/* Autonomous Action Receipts */}
                    {m.receipts && m.receipts.length > 0 && (
                      <div className="mt-2 space-y-1 rounded-lg border border-[#aed9c5] bg-[#e9f5ef] px-2.5 py-1.5 text-[10.5px] text-[#1d6444]">
                        {m.receipts.map((r, i) => (
                          <div key={i}>✓ {r}</div>
                        ))}
                      </div>
                    )}

                    {m.needs_config && (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        <button
                          onClick={() => setShowSettings(true)}
                          className="rounded-lg bg-[#7e4b8e] px-2.5 py-1 text-[11px] font-medium text-white hover:bg-[#6a3d78]"
                        >
                          配置模型 Key
                        </button>
                        <button
                          onClick={() => switchWorkStyle('external')}
                          className="rounded-lg border border-[#d6cfc5] bg-[#f4f1ea] px-2.5 py-1 text-[11px] text-[#4f4740] hover:bg-[#e6dfd6]"
                        >
                          切到「外部 Agent / 免Key」
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              ))
            )}

            {sending && (
              <div className="flex items-center gap-2 rounded-xl border border-[#ddd6cc] bg-[#faf8f4] px-3 py-2 text-xs text-[#6f665e]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#7e4b8e]" />
                外脑助手正在对照原教材切片...
              </div>
            )}
            <div ref={bottomRef} />
          </div>

              {/* Bottom Docked Multimodal Chat Composer (Image Upload/Paste + Real Voice-to-Text) */}
              <div className="shrink-0 space-y-1.5 border-t border-[#ddd6cc] bg-[#f4f1ea] p-2.5">
                <input
                  ref={imageInputRef}
                  type="file"
                  accept="image/*"
                  multiple
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files) addImageFiles(e.target.files);
                    e.target.value = '';
                  }}
                />

                {/* Pending Image Thumbnails */}
                {pendingImages.length > 0 && (
                  <div className="space-y-1">
                    <div className="flex flex-wrap gap-1.5">
                      {pendingImages.map((im) => (
                        <div
                          key={im.id}
                          className="group relative h-14 w-14 overflow-hidden rounded-lg border border-[#d6bddf] bg-white"
                        >
                          <img src={im.data_url} alt={im.name || '待发图片'} className="h-full w-full object-cover" />
                          <button
                            type="button"
                            onClick={() => setPendingImages((prev) => prev.filter((x) => x.id !== im.id))}
                            className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                            title="移除图片"
                          >
                            <X className="h-2.5 w-2.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                    {llmCfg?.model && isLikelyTextOnlyModel(llmCfg.model) && (
                      <div className="rounded-lg border border-[#ebd19a] bg-[#fef7e6] px-2 py-1 text-[10.5px] text-[#8c5300]">
                        提示：当前模型 <span className="font-mono">{llmCfg.model}</span> 可能是纯文本模型，识图建议点右上角「⚙️」切换 Gemini / Qwen-VL / GLM-4V / GPT-4.1 / Claude。
                      </div>
                    )}
                  </div>
                )}

                {imageNotice && <div className="text-[10.5px] text-[#c8373b]">{imageNotice}</div>}
                {voiceNotice && <div className="text-[10.5px] text-[#c27803]">{voiceNotice}</div>}

                <div className="flex items-center justify-between text-[11px]">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => imageInputRef.current?.click()}
                      disabled={pendingImages.length >= 4}
                      className="inline-flex items-center gap-1 rounded-md border border-[#d8d0c5] bg-[#faf8f4] px-2 py-0.5 text-[10.5px] text-[#5c534b] hover:bg-[#e6dfd6] disabled:opacity-45"
                      title="上传截图或拍照（也支持 Ctrl+V 粘贴 / 拖图进输入框，最多 4 张）"
                    >
                      <ImagePlus className="h-3 w-3 text-[#7e4b8e]" />
                      传图{pendingImages.length > 0 ? ` (${pendingImages.length}/4)` : ''}
                    </button>
                    <button
                      type="button"
                      onClick={toggleVoiceInput}
                      className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10.5px] transition ${
                        listening
                          ? 'border-[#eab5b7] bg-[#fce8e8] font-medium text-[#c8373b] animate-pulse'
                          : 'border-[#d8d0c5] bg-[#faf8f4] text-[#5c534b] hover:bg-[#e6dfd6]'
                      }`}
                      title="点击直接语音转文字输入（不限时）"
                    >
                      {listening ? <MicOff className="h-3 w-3" /> : <Mic className="h-3 w-3 text-[#2f8f63]" />}
                      {listening ? '录音中...' : '语音'}
                    </button>
                  </div>

                  <div className="flex items-center gap-1.5">
                    {messages.length > 0 && (
                      <button
                        onClick={() => updateMessages([])}
                        className="text-[10.5px] text-[#8d8379] hover:text-[#2b2523]"
                      >
                        清空对话
                      </button>
                    )}
                    <button
                      onClick={() => handleCopyPrompt(runtimeMode === 'local_server' ? 'wake' : 'full')}
                      className="inline-flex items-center gap-1 rounded-md border border-[#d8d0c5] bg-[#faf8f4] px-2 py-0.5 text-[10.5px] text-[#5c534b] hover:bg-[#e6dfd6]"
                      title={
                        runtimeMode === 'standalone_pwa'
                          ? '复制完整题干与解析，直接粘给豆包 / DeepSeek / ChatGPT App'
                          : '同步写入交接单并复制口令给 Codex / Antigravity / Claude Code'
                      }
                    >
                      {copiedKind !== 'none' ? (
                        <Check className="h-2.5 w-2.5 text-[#2f8f63]" />
                      ) : (
                        <Copy className="h-2.5 w-2.5" />
                      )}
                      {copiedKind !== 'none'
                        ? '已复制'
                        : runtimeMode === 'standalone_pwa'
                        ? '复制给其他AI'
                        : '复制给Agent'}
                    </button>
                  </div>
                </div>

                <div className="flex items-end gap-1.5 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] p-2 focus-within:border-[#7e4b8e]">
                  <textarea
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    onPaste={handlePaste}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && e.keyCode !== 229) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    rows={2}
                    placeholder={
                      mode === 'feynman'
                        ? '合上书本闭卷口述/输入底层因果，也支持粘贴图片（Enter 发送）'
                        : '输入问题，支持 Ctrl+V 贴截图或点「传图」（Enter 发送）'
                    }
                    className="flex-1 resize-none bg-transparent text-xs leading-relaxed text-[#2b2523] placeholder-[#9c9288] outline-none"
                  />
                  <button
                    onClick={() => sendMessage()}
                    disabled={(!input.trim() && pendingImages.length === 0) || sending}
                    className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#7e4b8e] text-white hover:bg-[#6a3d78] disabled:opacity-40 transition"
                    title="发送 (Enter)"
                  >
                    <Send className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* Fullscreen Image Lightbox Preview */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxUrl(null)}
            className="absolute right-4 top-4 rounded-full bg-black/55 p-2 text-white hover:bg-black/80"
            title="关闭预览 (Esc)"
          >
            <X className="h-5 w-5" />
          </button>
          <img
            src={lightboxUrl}
            alt="放大预览"
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[92vw] rounded-xl border border-white/20 bg-white shadow-2xl"
          />
        </div>
      )}

      {/* TAB 2: Quick Notes Sidebar + 1-Click Expand to Left Main Handbook */}
      {tab === 'notes' && (
        <div className="flex flex-1 flex-col gap-2.5 overflow-hidden p-3">
          {onOpenHandbook && (
            <button
              onClick={onOpenHandbook}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#aed9c5] bg-[#e9f5ef] py-2 text-xs font-semibold text-[#1d6444] hover:bg-[#dceee4] transition"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              在左侧主区展开完整笔记手册 ({notes.length})
            </button>
          )}
          <div className="flex flex-wrap gap-1">
            {(['ALL', 'feynman_anchor', 'pitfall_refute', 'extension_insight'] as const).map((f) => (
              <button
                key={f}
                onClick={() => setNoteFilter(f)}
                className={`rounded-lg px-2 py-1 text-[11px] font-medium transition ${
                  noteFilter === f
                    ? 'bg-[#faf8f4] text-[#2b2523] border border-[#d6cfc5] shadow-xs'
                    : 'text-[#6f665e] hover:bg-[#e3dcd3]'
                }`}
              >
                {f === 'ALL' ? '全部' : NOTE_BADGE[f].label}
              </button>
            ))}
          </div>

          <div className="rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-2.5 space-y-1.5">
            <input
              ref={newNoteImageInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files) addNoteImageFiles(e.target.files, 'new');
                e.target.value = '';
              }}
            />
            <div className="flex items-center justify-between gap-1">
              <input
                value={newTitle}
                onChange={(e) => setNewTitle(e.target.value)}
                onPaste={(e) => handleNotePaste(e, 'new')}
                placeholder="标题（如：读缺失也会写回脏块）"
                className="flex-1 bg-transparent text-xs text-[#2b2523] placeholder-[#9c9288] outline-none"
              />
              <select
                value={newType}
                onChange={(e) => setNewType(e.target.value as NoteCardType)}
                className="rounded border border-[#dcd5ca] bg-[#f4f1ea] px-1.5 py-0.5 text-[10px] text-[#4c443d] outline-none"
              >
                <option value="feynman_anchor">一句话总结</option>
                <option value="pitfall_refute">易错避坑</option>
                <option value="extension_insight">拓展补充</option>
              </select>
            </div>
            <div className="text-[10.5px] text-[#8a8076]">{NOTE_BADGE[newType].hint}</div>
            <textarea
              value={newBody}
              onChange={(e) => setNewBody(e.target.value)}
              onPaste={(e) => handleNotePaste(e, 'new')}
              rows={2}
              placeholder="用 1～2 句大白话记下要点（支持 Ctrl+V 贴截图或点传图）..."
              className="w-full resize-none rounded-lg border border-[#e2dbd1] bg-[#f4f1ea] p-2 text-xs text-[#2b2523] placeholder-[#9c9288] outline-none focus:border-[#2f8f63]"
            />
            {newNoteImages.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {newNoteImages.map((im) => (
                  <div
                    key={im.id}
                    className="relative h-12 w-12 overflow-hidden rounded-lg border border-[#aed9c5] bg-white"
                  >
                    <button
                      type="button"
                      onClick={() => setLightboxUrl(im.data_url)}
                      className="h-full w-full"
                      title="点击查看大图"
                    >
                      <img src={im.data_url} alt={im.name || '附图'} className="h-full w-full object-cover" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewNoteImages((prev) => prev.filter((x) => x.id !== im.id))}
                      className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                      title="移除图片"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {newNoteImgNotice && <div className="text-[10.5px] text-[#c8373b]">{newNoteImgNotice}</div>}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => newNoteImageInputRef.current?.click()}
                disabled={newNoteImages.length >= MAX_NOTE_IMAGES}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#d8d0c5] bg-[#f4f1ea] px-2 py-1.5 text-[11px] text-[#5c534b] hover:bg-[#e6dfd6] disabled:opacity-45 transition"
                title="上传截图或拍照（支持 Ctrl+V 贴图，最多 4 张）"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#7e4b8e]" />
                传图{newNoteImages.length > 0 ? ` (${newNoteImages.length}/${MAX_NOTE_IMAGES})` : ''}
              </button>
              <button
                disabled={(!newBody.trim() && newNoteImages.length === 0) || savingQuickNote}
                onClick={async () => {
                  if ((!newBody.trim() && newNoteImages.length === 0) || savingQuickNote) return;
                  setSavingQuickNote(true);
                  try {
                    await onCreateNote({
                      chapter_id: effectiveChapterId || 'general',
                      type: newType,
                      title: newTitle.trim() || NOTE_BADGE[newType].label,
                      body: newBody.trim(),
                      ...(newNoteImages.length > 0 ? { images: newNoteImages } : {}),
                    });
                    setNewTitle('');
                    setNewBody('');
                    setNewNoteImages([]);
                    setNewNoteImgNotice(null);
                  } finally {
                    setSavingQuickNote(false);
                  }
                }}
                className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-[#2f8f63] py-1.5 text-xs font-medium text-white hover:bg-[#247550] disabled:opacity-45 transition"
              >
                <Plus className="h-3.5 w-3.5" />
                {savingQuickNote ? '保存中...' : '保存笔记'}
              </button>
            </div>
          </div>

          <div className="flex-1 space-y-2 overflow-y-auto pr-0.5">
            {filteredNotes.length === 0 ? (
              <div className="rounded-xl border border-[#ddd6cc] bg-[#f4f1ea]/70 p-4 text-left text-xs leading-relaxed text-[#7a7067] space-y-1.5">
                <div className="font-semibold text-[#4c443d]">这里存什么？</div>
                <p>用来记考前 10 秒能看懂的浓缩笔记（不替你生成长篇废话），分三类方便筛选：</p>
                <ul className="space-y-0.5 pl-3 text-[11px] list-disc">
                  <li><strong className="text-[#1d6444]">一句话总结</strong>：用自己的大白话讲透核心原理</li>
                  <li><strong className="text-[#9f1d24]">易错避坑</strong>：做错题后记下避坑口诀与陷阱</li>
                  <li><strong className="text-[#2c597d]">拓展补充</strong>：跨科联动或原教材底层延伸</li>
                </ul>
              </div>
            ) : (
              filteredNotes.map((n) => (
                <div
                  key={n.note_id}
                  className="rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-2.5 text-xs space-y-1.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${
                          NOTE_BADGE[n.type]?.cls || 'bg-[#ebe6de] text-[#5c534b]'
                        }`}
                      >
                        {NOTE_BADGE[n.type]?.label || n.type_label}
                      </span>
                      <span className="font-semibold text-[#2b2523]">{n.title.replace(/^\[[^\]]+\]\s*/, '')}</span>
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        onClick={() => {
                          setEditingId(n.note_id);
                          setEditBody(n.body);
                          setEditNoteImages(n.images ? [...n.images] : []);
                          setEditNoteImgNotice(null);
                        }}
                        className="text-[#958b81] hover:text-[#4a7091]"
                        title="编辑笔记"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => onDeleteNote(n.note_id)}
                        className="text-[#958b81] hover:text-[#c8373b]"
                        title="删除笔记"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {editingId === n.note_id ? (
                    <div className="space-y-1.5">
                      <input
                        ref={editNoteImageInputRef}
                        type="file"
                        accept="image/*"
                        multiple
                        className="hidden"
                        onChange={(e) => {
                          if (e.target.files) addNoteImageFiles(e.target.files, 'edit');
                          e.target.value = '';
                        }}
                      />
                      <textarea
                        value={editBody}
                        onChange={(e) => setEditBody(e.target.value)}
                        onPaste={(e) => handleNotePaste(e, 'edit')}
                        rows={3}
                        placeholder="编辑内容（支持 Ctrl+V 贴图）..."
                        className="w-full rounded-lg border border-[#7e4b8e] bg-[#f4f1ea] p-2 text-xs text-[#2b2523] outline-none"
                      />
                      {editNoteImages.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {editNoteImages.map((im) => (
                            <div
                              key={im.id}
                              className="relative h-12 w-12 overflow-hidden rounded-lg border border-[#d6bddf] bg-white"
                            >
                              <button
                                type="button"
                                onClick={() => setLightboxUrl(im.data_url)}
                                className="h-full w-full"
                                title="点击查看大图"
                              >
                                <img src={im.data_url} alt={im.name || '附图'} className="h-full w-full object-cover" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditNoteImages((prev) => prev.filter((x) => x.id !== im.id))}
                                className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                                title="移除图片"
                              >
                                <X className="h-2.5 w-2.5" />
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                      {editNoteImgNotice && <div className="text-[10.5px] text-[#c8373b]">{editNoteImgNotice}</div>}
                      <div className="flex items-center justify-between gap-1.5">
                        <button
                          type="button"
                          onClick={() => editNoteImageInputRef.current?.click()}
                          disabled={editNoteImages.length >= MAX_NOTE_IMAGES}
                          className="inline-flex items-center gap-1 rounded border border-[#d8d0c5] bg-[#f4f1ea] px-1.5 py-0.5 text-[10.5px] text-[#5c534b] hover:bg-[#e6dfd6] disabled:opacity-45"
                          title="添加附图或拍照（支持 Ctrl+V 贴图，最多 4 张）"
                        >
                          <ImagePlus className="h-3 w-3 text-[#7e4b8e]" />
                          传图{editNoteImages.length > 0 ? ` (${editNoteImages.length}/${MAX_NOTE_IMAGES})` : ''}
                        </button>
                        <div className="flex justify-end gap-1.5">
                          <button
                            onClick={() => {
                              setEditingId(null);
                              setEditNoteImages([]);
                              setEditNoteImgNotice(null);
                            }}
                            className="rounded px-2 py-0.5 text-[11px] text-[#6f665e] hover:bg-[#ebe5dc]"
                          >
                            取消
                          </button>
                          <button
                            disabled={(!editBody.trim() && editNoteImages.length === 0) || savingEditNote}
                            onClick={async () => {
                              const trimmed = editBody.trim();
                              if ((!trimmed && editNoteImages.length === 0) || savingEditNote) return;
                              setSavingEditNote(true);
                              try {
                                await onUpdateNote(n.note_id, {
                                  body: trimmed,
                                  images: editNoteImages,
                                });
                                setEditingId(null);
                                setEditNoteImages([]);
                                setEditNoteImgNotice(null);
                              } finally {
                                setSavingEditNote(false);
                              }
                            }}
                            className="rounded bg-[#7e4b8e] px-2.5 py-0.5 text-[11px] text-white hover:bg-[#6a3d78] disabled:opacity-45"
                          >
                            {savingEditNote ? '保存中...' : '保存'}
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <>
                      {n.body?.trim() && (
                        <div className="leading-relaxed text-[#4f4740]">
                          <MathMarkdown text={n.body} />
                        </div>
                      )}
                      {n.images && n.images.length > 0 && (
                        <div className="flex flex-wrap gap-1.5 pt-0.5">
                          {n.images.map((im) => (
                            <button
                              key={im.id}
                              type="button"
                              onClick={() => setLightboxUrl(im.data_url)}
                              className="overflow-hidden rounded-lg border border-[#d6cfc5] bg-white hover:border-[#7e4b8e] transition"
                              title="点击查看大图"
                            >
                              <img
                                src={im.data_url}
                                alt={im.name || '笔记附图'}
                                loading="lazy"
                                className="h-16 w-16 object-cover"
                              />
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}

                  <div className="flex items-center justify-between text-[10px] text-[#958b81]">
                    <span className="truncate">{(n.sub_point_id && subPointNames?.[n.sub_point_id]) || n.chapter_id}</span>
                    <span>手动记录</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </aside>
  );
};
