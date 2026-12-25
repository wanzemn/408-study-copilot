/**
 * Browser-Native Offline Local Engine for 408 Study Copilot (Zero-Config Tablet / PWA Mode).
 *
 * Mirrors the deterministic Python runtime 1:1 inside the browser:
 *  - Loads bundled static_knowledge.json (syllabus + screened questions + distilled concepts)
 *  - Persists user mastery_state, wrong_questions, pending_session, notes & llm_config in IndexedDB
 *  - Runs exact FSRS-4.5 + strict single-veto coloring locally (works 100% offline)
 *  - Calls OpenAI-compat / Anthropic Native / Gemini Native APIs directly from the browser
 *  - Exports / imports portable JSON progress packages 100% compatible with PC 408-my-progress/
 */

import type {
  BackupPackage,
  ChapterItem,
  ChapterQuizPayload,
  ChatImageAttachment,
  DashboardPayload,
  DueQueueItem,
  FSRSState,
  GradedQuestion,
  LLMConfigPublic,
  LLMModelsResult,
  LLMProtocol,
  LLMProviderPreset,
  LLMTestResult,
  MasteryStatus,
  NoteCard,
  NoteCardType,
  PendingSession,
  PinnedQuestion,
  QuizQuestion,
  QuizSubmitResponse,
  SubPointItem,
  SubPointSubmitResult,
  TokenBudgetMode,
  TokenUsageInfo,
} from './types';

// ---------- Provider Presets (exact mirror of scripts/chat_bridge.py) ----------
export const PROVIDER_PRESETS: Record<string, LLMProviderPreset> = {
  deepseek: {
    group: 'domestic',
    label: 'DeepSeek',
    protocol: 'openai',
    base_url: 'https://api.deepseek.com/v1',
    default_model: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
  },
  dashscope: {
    group: 'domestic',
    label: '阿里云百炼 (Qwen)',
    protocol: 'openai',
    base_url: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    default_model: 'qwen-plus',
    models: ['qwen-plus', 'qwen-max', 'qwen-vl-max', 'qwen-vl-plus', 'qwq-plus'],
  },
  zhipu: {
    group: 'domestic',
    label: '智谱 GLM',
    protocol: 'openai',
    base_url: 'https://open.bigmodel.cn/api/paas/v4',
    default_model: 'glm-4-plus',
    models: ['glm-4-plus', 'glm-4v-plus', 'glm-4-air', 'glm-4-flash'],
  },
  moonshot: {
    group: 'domestic',
    label: 'Kimi (月之暗面)',
    protocol: 'openai',
    base_url: 'https://api.moonshot.cn/v1',
    default_model: 'kimi-k2-0711-preview',
    models: ['kimi-k2-0711-preview', 'moonshot-v1-8k-vision-preview', 'moonshot-v1-32k'],
  },
  ark: {
    group: 'domestic',
    label: '火山方舟 (豆包)',
    protocol: 'openai',
    base_url: 'https://ark.cn-beijing.volces.com/api/v3',
    default_model: 'doubao-1-5-pro-32k-250115',
    models: ['doubao-1-5-pro-32k-250115', 'doubao-1-5-vision-pro-32k-250115', 'doubao-1-5-thinking-pro-250415'],
  },
  siliconflow: {
    group: 'domestic',
    label: '硅基流动 (SiliconFlow)',
    protocol: 'openai',
    base_url: 'https://api.siliconflow.cn/v1',
    default_model: 'deepseek-ai/DeepSeek-V3',
    models: [
      'deepseek-ai/DeepSeek-V3',
      'deepseek-ai/DeepSeek-R1',
      'Qwen/Qwen2.5-VL-72B-Instruct',
      'Qwen/Qwen2.5-72B-Instruct',
    ],
  },
  hunyuan: {
    group: 'domestic',
    label: '腾讯混元',
    protocol: 'openai',
    base_url: 'https://api.hunyuan.cloud.tencent.com/v1',
    default_model: 'hunyuan-turbo',
    models: ['hunyuan-turbo', 'hunyuan-pro', 'hunyuan-lite'],
  },
  minimax: {
    group: 'domestic',
    label: 'MiniMax',
    protocol: 'openai',
    base_url: 'https://api.minimaxi.com/v1',
    default_model: 'MiniMax-M1',
    models: ['MiniMax-M1', 'MiniMax-Text-01'],
  },
  modelscope: {
    group: 'domestic',
    label: '魔搭 ModelScope',
    protocol: 'openai',
    base_url: 'https://api-inference.modelscope.cn/v1',
    default_model: 'deepseek-ai/DeepSeek-V3',
    models: ['deepseek-ai/DeepSeek-V3', 'deepseek-ai/DeepSeek-R1', 'Qwen/Qwen2.5-72B-Instruct'],
  },
  qianfan: {
    group: 'domestic',
    label: '百度千帆 (v2)',
    protocol: 'openai',
    base_url: 'https://qianfan.baidubce.com/v2',
    default_model: 'deepseek-v3',
    models: ['deepseek-v3', 'deepseek-r1', 'ernie-4.5-turbo-128k'],
  },
  gemini: {
    group: 'global',
    label: 'Google Gemini (原生)',
    protocol: 'gemini',
    base_url: 'https://generativelanguage.googleapis.com/v1beta',
    default_model: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
  },
  openai: {
    group: 'global',
    label: 'OpenAI',
    protocol: 'openai',
    base_url: 'https://api.openai.com/v1',
    default_model: 'gpt-4.1-mini',
    models: ['gpt-4.1-mini', 'gpt-4.1', 'gpt-4o', 'o4-mini'],
  },
  anthropic: {
    group: 'global',
    label: 'Anthropic Claude (原生)',
    protocol: 'anthropic',
    base_url: 'https://api.anthropic.com',
    default_model: 'claude-sonnet-4-20250514',
    models: ['claude-sonnet-4-20250514', 'claude-3-7-sonnet-latest', 'claude-3-5-haiku-latest'],
  },
  openrouter: {
    group: 'global',
    label: 'OpenRouter (百款模型)',
    protocol: 'openai',
    base_url: 'https://openrouter.ai/api/v1',
    default_model: 'google/gemini-2.5-flash',
    models: ['google/gemini-2.5-flash', 'anthropic/claude-sonnet-4', 'deepseek/deepseek-chat-v3-0324'],
  },
  xai: {
    group: 'global',
    label: 'xAI Grok',
    protocol: 'openai',
    base_url: 'https://api.x.ai/v1',
    default_model: 'grok-3-mini',
    models: ['grok-3-mini', 'grok-3'],
  },
  groq: {
    group: 'global',
    label: 'Groq (极速)',
    protocol: 'openai',
    base_url: 'https://api.groq.com/openai/v1',
    default_model: 'llama-3.3-70b-versatile',
    models: ['llama-3.3-70b-versatile', 'qwen-qwq-32b', 'deepseek-r1-distill-llama-70b'],
  },
  ollama: {
    group: 'local',
    label: '本地 Ollama (免Key)',
    protocol: 'openai',
    base_url: 'http://127.0.0.1:11434/v1',
    default_model: 'qwen2.5:14b',
    models: ['qwen2.5:14b', 'qwen2.5:7b', 'deepseek-r1:14b'],
  },
  lmstudio: {
    group: 'local',
    label: 'LM Studio (免Key)',
    protocol: 'openai',
    base_url: 'http://127.0.0.1:1234/v1',
    default_model: 'local-model',
    models: ['local-model'],
  },
  oneapi: {
    group: 'local',
    label: 'One-API / 中转站',
    protocol: 'openai',
    base_url: 'https://your-relay-domain.com/v1',
    default_model: 'deepseek-chat',
    models: ['deepseek-chat', 'gpt-4.1-mini', 'claude-sonnet-4-20250514', 'gemini-2.5-flash'],
  },
  custom: {
    group: 'local',
    label: '完全自定义',
    protocol: 'openai',
    base_url: '',
    default_model: '',
    models: [],
  },
};

const NOTE_TYPE_LABELS: Record<NoteCardType, string> = {
  feynman_anchor: '一句话总结',
  pitfall_refute: '易错避坑',
  extension_insight: '拓展补充',
};

function stripNoteTitlePrefix(title: string): string {
  return (title || '').replace(/^(?:\[[^\]]+\]\s*)+/, '').trim();
}

const INIT_STABILITY: Record<number, number> = { 1: 0.5, 2: 1.5, 3: 3.5, 4: 8.0 };
const STATUS_PRIORITY: Record<string, number> = {
  red: 0,
  yellow: 1,
  light_green: 2,
  dark_green: 3,
  unlearned: 4,
};

interface StaticKnowledgeBundle {
  schema_version: string;
  syllabus: {
    subjects: DashboardPayload['subjects'];
    chapters: Array<
      Omit<ChapterItem, 'question_count' | 'note_count' | 'sub_points'> & {
        sub_points: Array<{
          id: string;
          name: string;
          feynman_worthy?: boolean;
          textbook_anchor?: string;
        }>;
      }
    >;
    cross_edges: DashboardPayload['cross_edges'];
  };
  questions_by_chapter: Record<
    string,
    {
      chapter_id: string;
      questions: Array<Omit<QuizQuestion, 'history'>>;
    }
  >;
  concepts: Record<string, { id: string; title: string; file: string; content: string }>;
}

interface SubPointMasteryRecord {
  sub_point_id: string;
  status: MasteryStatus;
  total_attempts: number;
  correct_count: number;
  wrong_count: number;
  guessed_count: number;
  last_quiz_total: number;
  last_quiz_wrong: number;
  last_quiz_guessed: number;
  feynman_passed: boolean;
  feynman_count: number;
  manual_override: string | null;
  fsrs: FSRSState;
  updated_at: string;
}

interface MasteryStateStore {
  schema_version: string;
  updated_at: string;
  sub_points: Record<string, SubPointMasteryRecord>;
}

interface WrongQuestionRecord {
  q_id: string;
  chapter_id: string;
  sub_point_id: string;
  attempts: number;
  wrong_count: number;
  guessed_count: number;
  status: 'active' | 'cleared';
  last_user_answer?: string;
  last_result?: string;
  history: Array<{ at: string; selected: string; guessed: boolean; correct: boolean }>;
}

interface WrongQuestionsStore {
  schema_version: string;
  updated_at: string;
  questions: Record<string, WrongQuestionRecord>;
  recent_sessions: Array<{ at: string; chapter_id: string; total: number; wrong: number; guessed: number }>;
}

interface LLMConfigStored {
  provider: string;
  protocol: LLMProtocol;
  base_url: string;
  model: string;
  api_key: string;
  proxy_url: string;
  updated_at: string | null;
}

// ---------- IndexedDB Key-Value Store (with localStorage fallback) ----------
const IDB_NAME = 'copilot_408_local_v1';
const IDB_STORE = 'kv';
const LS_PREFIX = 'copilot408_v1_';

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDB(): Promise<IDBDatabase | null> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve) => {
    try {
      if (typeof indexedDB === 'undefined') {
        resolve(null);
        return;
      }
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return dbPromise;
}

async function kvGet<T>(key: string, fallback: T): Promise<T> {
  const db = await openDB();
  if (db) {
    try {
      const val = await new Promise<T | undefined>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result as T | undefined);
        req.onerror = () => reject(req.error);
      });
      if (val !== undefined && val !== null) return val;
    } catch {
      // fall through to localStorage
    }
  }
  try {
    const raw = localStorage.getItem(LS_PREFIX + key);
    if (raw) return JSON.parse(raw) as T;
  } catch {
    // ignore
  }
  return fallback;
}

async function kvSet<T>(key: string, val: T): Promise<void> {
  // Always mirror critical state to localStorage as Layer-1 shadow backup
  try {
    if (key === 'mastery_state' || key === 'wrong_questions' || key === 'llm_config') {
      localStorage.setItem(LS_PREFIX + key, JSON.stringify(val));
    } else if (key === 'notes') {
      // Strip heavy base64 data_url from note images in the localStorage Layer-1 shadow mirror
      // so photos never exceed the 5MB localStorage quota (full images stay intact in IndexedDB).
      const shadowNotes = Array.isArray(val)
        ? val.map((item: any) => {
            if (!item || !Array.isArray(item.images) || item.images.length === 0) return item;
            return {
              ...item,
              images: item.images.map((im: any) => {
                if (!im || typeof im !== 'object') return im;
                const { data_url: _omitted, ...meta } = im;
                return meta;
              }),
            };
          })
        : val;
      localStorage.setItem(LS_PREFIX + key, JSON.stringify(shadowNotes));
    }
  } catch {
    // ignore quota error
  }
  const db = await openDB();
  if (db) {
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      return;
    } catch {
      // shadow mirror already written above
    }
  }
}

// ---------- Static Knowledge Loader ----------
let bundlePromise: Promise<StaticKnowledgeBundle> | null = null;

async function getKnowledgeBundle(): Promise<StaticKnowledgeBundle> {
  if (!bundlePromise) {
    bundlePromise = fetch('./static_knowledge.json')
      .then((res) => {
        if (!res.ok) throw new Error(`无法加载离线知识包 (HTTP ${res.status})`);
        return res.json() as Promise<StaticKnowledgeBundle>;
      })
      .catch((err) => {
        bundlePromise = null;
        throw err;
      });
  }
  return bundlePromise;
}

// ---------- Date & FSRS-4.5 Math (1:1 parity with scripts/fsrs_engine.py) ----------
function nowIso(): string {
  return new Date().toISOString();
}

function todayStr(): string {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseIsoDate(val: string | null | undefined): Date | null {
  if (!val) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(val);
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(base: Date, days: number): string {
  const d = new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffDays(a: Date, b: Date): number {
  const ms =
    Date.UTC(a.getFullYear(), a.getMonth(), a.getDate()) -
    Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round(ms / 86400000);
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function defaultSubPointRecord(spId: string): SubPointMasteryRecord {
  return {
    sub_point_id: spId,
    status: 'unlearned',
    total_attempts: 0,
    correct_count: 0,
    wrong_count: 0,
    guessed_count: 0,
    last_quiz_total: 0,
    last_quiz_wrong: 0,
    last_quiz_guessed: 0,
    feynman_passed: false,
    feynman_count: 0,
    manual_override: null,
    fsrs: {
      stability: 0,
      difficulty: 5.0,
      reps: 0,
      lapses: 0,
      last_rating: null,
      last_review: null,
      next_review: null,
    },
    updated_at: nowIso(),
  };
}

function updateFsrs(prevFsrs: FSRSState | null | undefined, rating: 1 | 2 | 3 | 4): FSRSState {
  const today = parseIsoDate(todayStr())!;
  const s = Number(prevFsrs?.stability || 0);
  const d = Number(prevFsrs?.difficulty || 5.0);
  const reps = Number(prevFsrs?.reps || 0);
  const lapses = Number(prevFsrs?.lapses || 0);
  const lastDt = parseIsoDate(prevFsrs?.last_review);

  let newS: number;
  let newD: number;
  let newReps: number;
  let newLapses: number;

  if (reps === 0 || s <= 0) {
    newS = INIT_STABILITY[rating];
    newD = clamp(5.0 - 1.15 * (rating - 3), 1.0, 10.0);
    newReps = 1;
    newLapses = lapses + (rating === 1 ? 1 : 0);
  } else {
    const elapsed = lastDt ? Math.max(0, diffDays(today, lastDt)) : 1;
    const retrievability = Math.pow(1.0 + elapsed / Math.max(0.5, 9.0 * s), -1.0);
    const dDelta = -0.65 * (rating - 3);
    newD = clamp(0.9 * (d + dDelta) + 0.1 * 5.0, 1.0, 10.0);

    if (rating === 1) {
      newS = Math.max(0.5, Math.min(1.5, 0.28 * s));
      newLapses = lapses + 1;
      newReps = reps + 1;
    } else {
      const hardPenalty = rating === 2 ? 0.72 : 1.0;
      const easyBonus = rating === 4 ? 1.45 : 1.0;
      let growth =
        Math.exp(0.55) *
        (11.0 - newD) *
        Math.pow(Math.max(s, 0.5), -0.18) *
        (Math.exp(0.95 * (1.0 - retrievability)) - 0.15) *
        hardPenalty *
        easyBonus;
      growth = Math.max(rating === 2 ? 0.25 : 0.55, growth);
      newS = Math.min(365.0, s * (1.0 + growth));
      newReps = reps + 1;
      newLapses = lapses;
    }
  }

  let intervalDays: number;
  if (rating === 1) intervalDays = 1;
  else if (rating === 2) intervalDays = Math.max(1, Math.min(7, Math.round(newS)));
  else if (rating === 3) intervalDays = Math.max(2, Math.round(newS));
  else intervalDays = Math.max(4, Math.round(newS));

  return {
    stability: Math.round(newS * 1000) / 1000,
    difficulty: Math.round(newD * 1000) / 1000,
    reps: newReps,
    lapses: newLapses,
    last_rating: rating,
    last_review: todayStr(),
    next_review: addDays(today, intervalDays),
  };
}

function applyQuizOutcome(
  prev: SubPointMasteryRecord | undefined,
  spId: string,
  total: number,
  wrong: number,
  guessed: number
): SubPointMasteryRecord {
  const rec: SubPointMasteryRecord = prev ? { ...prev, fsrs: { ...prev.fsrs } } : defaultSubPointRecord(spId);
  const correct = Math.max(0, total - wrong);
  rec.total_attempts += total;
  rec.correct_count += correct;
  rec.wrong_count += wrong;
  rec.guessed_count += guessed;
  rec.last_quiz_total = total;
  rec.last_quiz_wrong = wrong;
  rec.last_quiz_guessed = guessed;
  rec.manual_override = null;

  const wasDarkGreen = rec.status === 'dark_green' && Boolean(rec.feynman_passed);
  let rating: 1 | 2 | 3 | 4;
  if (wrong >= 1) {
    rec.status = 'red';
    rec.feynman_passed = false;
    rating = 1;
  } else if (guessed >= 1) {
    rec.status = 'yellow';
    rec.feynman_passed = false;
    rating = 2;
  } else if (wasDarkGreen) {
    rec.status = 'dark_green';
    rating = 4;
  } else {
    rec.status = 'light_green';
    rating = 3;
  }

  rec.fsrs = updateFsrs(rec.fsrs, rating);
  rec.updated_at = nowIso();
  return rec;
}

function applyFeynmanEval(
  prev: SubPointMasteryRecord | undefined,
  spId: string,
  result: 'pass' | 'yellow' | 'red'
): SubPointMasteryRecord {
  const rec: SubPointMasteryRecord = prev ? { ...prev, fsrs: { ...prev.fsrs } } : defaultSubPointRecord(spId);
  rec.manual_override = null;
  let rating: 1 | 2 | 3 | 4;
  if (result === 'pass') {
    rec.status = 'dark_green';
    rec.feynman_passed = true;
    rec.feynman_count += 1;
    rating = 4;
  } else if (result === 'yellow') {
    rec.status = 'yellow';
    rec.feynman_passed = false;
    rating = 2;
  } else {
    rec.status = 'red';
    rec.feynman_passed = false;
    rating = 1;
  }
  rec.fsrs = updateFsrs(rec.fsrs, rating);
  rec.updated_at = nowIso();
  return rec;
}

function applyManualOverride(
  prev: SubPointMasteryRecord | undefined,
  spId: string,
  action: 'ignore_false_positive' | 'mark_mastered' | 'reset'
): SubPointMasteryRecord {
  if (action === 'reset') return defaultSubPointRecord(spId);
  const rec: SubPointMasteryRecord = prev ? { ...prev, fsrs: { ...prev.fsrs } } : defaultSubPointRecord(spId);
  if (action === 'ignore_false_positive') {
    rec.manual_override = 'ignored_false_positive';
    if (rec.status === 'red' || rec.status === 'yellow') rec.status = 'light_green';
    rec.fsrs = updateFsrs(rec.fsrs, 3);
  } else if (action === 'mark_mastered') {
    rec.manual_override = 'mastered';
    rec.status = 'dark_green';
    rec.feynman_passed = true;
    rec.fsrs = updateFsrs(rec.fsrs, 4);
  }
  rec.updated_at = nowIso();
  return rec;
}

function defaultMasteryStore(): MasteryStateStore {
  return { schema_version: '1.0.0', updated_at: nowIso(), sub_points: {} };
}

function defaultWrongStore(): WrongQuestionsStore {
  return { schema_version: '1.0.0', updated_at: nowIso(), questions: {}, recent_sessions: [] };
}

function defaultPending(): PendingSession {
  return {
    session_id: null,
    status: 'idle',
    trigger_mode: null,
    chapter_id: null,
    target_sub_points: [],
    pinned_questions: [],
    feynman_draft: '',
    created_at: null,
    updated_at: nowIso(),
  };
}

function defaultLLMConfig(): LLMConfigStored {
  return {
    provider: 'deepseek',
    protocol: 'openai',
    base_url: 'https://api.deepseek.com/v1',
    model: 'deepseek-chat',
    api_key: '',
    proxy_url: '',
    updated_at: null,
  };
}

function isLocalUrl(url: string): boolean {
  const u = (url || '').toLowerCase();
  return u.includes('127.0.0.1') || u.includes('localhost') || u.includes('://192.168.') || u.includes('://10.');
}

function isReasoningModel(model: string): boolean {
  const m = (model || '').toLowerCase();
  return ['reasoner', 'o1', 'o3', 'o4', 'deepseek-r1', 'qwq', 'thinking'].some((tok) => m.includes(tok));
}

function normalizeTokenBudget(budget?: string | null): TokenBudgetMode {
  return String(budget || '').trim().toLowerCase() === 'deep' ? 'deep' : 'saver';
}

function extractUsage(protocol: LLMProtocol, data: any): TokenUsageInfo {
  if (!data || typeof data !== 'object') {
    return { prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, thinking_tokens: 0, total_tokens: 0 };
  }
  if (protocol === 'openai') {
    const u = data.usage || {};
    const promptTokens = Number(u.prompt_tokens || 0);
    const compTokens = Number(u.completion_tokens || 0);
    const cachedTokens = Number(u.prompt_cache_hit_tokens || u.prompt_tokens_details?.cached_tokens || 0);
    const thinkingTokens = Number(u.completion_tokens_details?.reasoning_tokens || 0);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: compTokens,
      cached_tokens: cachedTokens,
      thinking_tokens: thinkingTokens,
      total_tokens: Number(u.total_tokens || promptTokens + compTokens),
    };
  }
  if (protocol === 'anthropic') {
    const u = data.usage || {};
    const uncached = Number(u.input_tokens || 0);
    const cacheRead = Number(u.cache_read_input_tokens || 0);
    const cacheCreate = Number(u.cache_creation_input_tokens || 0);
    const promptTokens = uncached + cacheRead + cacheCreate;
    const compTokens = Number(u.output_tokens || 0);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: compTokens,
      cached_tokens: cacheRead,
      thinking_tokens: 0,
      total_tokens: promptTokens + compTokens,
    };
  }
  if (protocol === 'gemini') {
    const u = data.usageMetadata || {};
    const promptTokens = Number(u.promptTokenCount || 0);
    const compTokens = Number(u.candidatesTokenCount || 0);
    const cachedTokens = Number(u.cachedContentTokenCount || 0);
    const thinkingTokens = Number(u.thoughtsTokenCount || 0);
    return {
      prompt_tokens: promptTokens,
      completion_tokens: compTokens,
      cached_tokens: cachedTokens,
      thinking_tokens: thinkingTokens,
      total_tokens: Number(u.totalTokenCount || promptTokens + compTokens + thinkingTokens),
    };
  }
  return { prompt_tokens: 0, completion_tokens: 0, cached_tokens: 0, thinking_tokens: 0, total_tokens: 0 };
}

function buildAnthropicSystemPayload(
  systemPrompt: string,
  staticPrefix?: string,
  dynamicSuffix?: string
): string | Array<Record<string, unknown>> {
  const prefix = (staticPrefix || '').trim();
  const suffix = (dynamicSuffix || '').trim();
  if (prefix && prefix.length >= 900) {
    const blocks: Array<Record<string, unknown>> = [
      { type: 'text', text: prefix, cache_control: { type: 'ephemeral' } },
    ];
    if (suffix) blocks.push({ type: 'text', text: suffix });
    return blocks;
  }
  return systemPrompt;
}

function normalizeEndpoint(protocol: LLMProtocol, baseUrl: string, model = ''): string {
  let url = (baseUrl || '').trim().replace(/\/+$/, '');
  if (protocol === 'openai') {
    if (url.includes('/chat/completions')) return url;
    try {
      const u = new URL(url);
      if (!u.pathname || u.pathname === '/') return `${url}/v1/chat/completions`;
    } catch {
      // ignore
    }
    return `${url}/chat/completions`;
  }
  if (protocol === 'anthropic') {
    if (url.endsWith('/v1/messages') || url.endsWith('/messages')) return url;
    if (url.endsWith('/v1')) return `${url}/messages`;
    return `${url}/v1/messages`;
  }
  if (protocol === 'gemini') {
    if (url.includes(':generateContent')) return url;
    if (!url.endsWith('/v1beta') && !url.endsWith('/v1')) {
      try {
        const u = new URL(url);
        if (!u.pathname || u.pathname === '/') url = `${url}/v1beta`;
      } catch {
        // ignore
      }
    }
    const cleanModel = model.startsWith('models/') ? model.slice(7) : model;
    return `${url}/models/${encodeURIComponent(cleanModel)}:generateContent`;
  }
  return url;
}

function formatFetchError(err: unknown, url: string): string {
  const msg = err instanceof Error ? err.message : String(err);
  if (/failed to fetch|load failed|networkerror|cors/i.test(msg)) {
    return `浏览器直连 ${url} 失败（网络不可达或该接口未开放浏览器跨域 CORS）。平板离线独立模式下建议优先使用支持浏览器直连的接口（DeepSeek / 硅基流动 / 智谱 GLM / Google Gemini / OpenRouter / Anthropic），或填写支持 CORS 的中转地址。`;
  }
  return msg;
}

async function fetchJsonDirect(
  method: 'GET' | 'POST',
  url: string,
  headers: Record<string, string>,
  body?: unknown,
  timeoutMs = 75000
): Promise<any> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    const text = await res.text();
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}: ${text.slice(0, 280)}`);
    }
    return JSON.parse(text);
  } catch (err) {
    throw new Error(formatFetchError(err, url));
  } finally {
    window.clearTimeout(timer);
  }
}

interface WireChatMessage {
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImageAttachment[];
}

function parseDataUrl(dataUrl: string, fallbackMime = 'image/jpeg'): { mime: string; data: string } | null {
  const m = /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s.exec((dataUrl || '').trim());
  if (!m) return null;
  const data = m[2].replace(/\s+/g, '');
  if (!data) return null;
  return { mime: m[1].toLowerCase() || fallbackMime, data };
}

function formatOpenAiMsg(m: WireChatMessage): Record<string, unknown> {
  const imgs = (m.images || []).filter((im) => im?.data_url?.startsWith('data:image/')).slice(0, 4);
  if (imgs.length === 0) return { role: m.role, content: m.content };
  return {
    role: m.role,
    content: [
      { type: 'text', text: m.content || '请结合图片帮我分析这道 408 题目或推导过程。' },
      ...imgs.map((im) => ({ type: 'image_url', image_url: { url: im.data_url } })),
    ],
  };
}

function formatAnthropicMsg(m: WireChatMessage): Record<string, unknown> {
  const imgs = (m.images || []).slice(0, 4);
  if (imgs.length === 0) return { role: m.role, content: m.content };
  const blocks: Array<Record<string, unknown>> = [];
  for (const im of imgs) {
    const p = parseDataUrl(im.data_url, im.mime_type);
    if (p) {
      blocks.push({ type: 'image', source: { type: 'base64', media_type: p.mime, data: p.data } });
    }
  }
  blocks.push({ type: 'text', text: m.content || '请结合图片帮我分析这道 408 题目或推导过程。' });
  return { role: m.role, content: blocks };
}

function formatGeminiMsg(m: WireChatMessage): Record<string, unknown> {
  const imgs = (m.images || []).slice(0, 4);
  const parts: Array<Record<string, unknown>> = [];
  for (const im of imgs) {
    const p = parseDataUrl(im.data_url, im.mime_type);
    if (p) {
      parts.push({ inlineData: { mimeType: p.mime, data: p.data } });
    }
  }
  parts.push({ text: m.content || '请结合图片帮我分析这道 408 题目或推导过程。' });
  return {
    role: m.role === 'assistant' ? 'model' : 'user',
    parts,
  };
}

async function callLLMDirectWithUsage(params: {
  protocol: LLMProtocol;
  base_url: string;
  api_key: string;
  model: string;
  system_prompt: string;
  messages: WireChatMessage[];
  max_tokens?: number;
  timeoutMs?: number;
  system_static_prefix?: string;
  system_dynamic_suffix?: string;
  token_budget?: TokenBudgetMode;
}): Promise<{ text: string; usage: TokenUsageInfo }> {
  const {
    protocol,
    base_url,
    api_key,
    model,
    system_prompt,
    messages,
    max_tokens,
    timeoutMs,
    system_static_prefix,
    system_dynamic_suffix,
    token_budget = 'saver',
  } = params;

  if (protocol === 'openai') {
    const endpoint = normalizeEndpoint('openai', base_url, model);
    const body: Record<string, unknown> = {
      model,
      messages: [{ role: 'system', content: system_prompt }, ...messages.map(formatOpenAiMsg)],
      stream: false,
    };
    if (!isReasoningModel(model)) body.temperature = 0.35;
    if (max_tokens !== undefined) {
      const low = model.toLowerCase();
      if (low.startsWith('o1') || low.startsWith('o3') || low.startsWith('o4')) {
        body.max_completion_tokens = Math.max(max_tokens, 128);
      } else {
        body.max_tokens = max_tokens;
      }
    }
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (api_key) {
      headers.Authorization = `Bearer ${api_key}`;
      if (endpoint.toLowerCase().includes('.openai.azure.com') || endpoint.toLowerCase().includes('.cognitiveservices.azure.com')) {
        headers['api-key'] = api_key;
      }
    }
    const data = await fetchJsonDirect('POST', endpoint, headers, body, timeoutMs);
    const msg = data?.choices?.[0]?.message;
    const content = String(msg?.content || msg?.reasoning_content || '').trim();
    if (!content) throw new Error('模型返回为空（choices 为空）');
    return { text: content, usage: extractUsage('openai', data) };
  }

  if (protocol === 'anthropic') {
    const endpoint = normalizeEndpoint('anthropic', base_url, model);
    const sysPayload = buildAnthropicSystemPayload(system_prompt, system_static_prefix, system_dynamic_suffix);
    const body: Record<string, unknown> = {
      model,
      max_tokens: max_tokens || 2048,
      system: sysPayload,
      messages: messages.map(formatAnthropicMsg),
    };
    if (!isReasoningModel(model)) body.temperature = 0.35;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (api_key) headers['x-api-key'] = api_key;
    let data: any;
    try {
      data = await fetchJsonDirect('POST', endpoint, headers, body, timeoutMs);
    } catch (err: any) {
      if (Array.isArray(sysPayload) && String(err?.message || '').includes('HTTP 400')) {
        body.system = system_prompt;
        data = await fetchJsonDirect('POST', endpoint, headers, body, timeoutMs);
      } else {
        throw err;
      }
    }
    const blocks = Array.isArray(data?.content) ? data.content : [];
    const out = blocks
      .filter((b: any) => b?.type === 'text')
      .map((b: any) => String(b.text || ''))
      .join('\n')
      .trim();
    if (!out) throw new Error('Anthropic 接口返回空文本');
    return { text: out, usage: extractUsage('anthropic', data) };
  }

  if (protocol === 'gemini') {
    const endpoint = normalizeEndpoint('gemini', base_url, model);
    const genCfg: Record<string, any> = { temperature: 0.35 };
    if (max_tokens !== undefined) genCfg.maxOutputTokens = max_tokens;
    const mLow = (model || '').toLowerCase();
    let usedThinkingCfg = false;
    if (token_budget === 'saver' && mLow.includes('2.5-flash') && (max_tokens === undefined || max_tokens >= 200)) {
      genCfg.thinkingConfig = { thinkingBudget: 1024 };
      usedThinkingCfg = true;
    }
    const body: Record<string, any> = {
      systemInstruction: { parts: [{ text: system_prompt }] },
      contents: messages.map(formatGeminiMsg),
      generationConfig: genCfg,
    };
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (api_key) headers['x-goog-api-key'] = api_key;
    let data: any;
    try {
      data = await fetchJsonDirect('POST', endpoint, headers, body, timeoutMs);
    } catch (err: any) {
      if (usedThinkingCfg && String(err?.message || '').includes('HTTP 400')) {
        delete genCfg.thinkingConfig;
        data = await fetchJsonDirect('POST', endpoint, headers, body, timeoutMs);
      } else {
        throw err;
      }
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const out = parts
      .filter((p: any) => !p?.thought)
      .map((p: any) => String(p?.text || ''))
      .join('\n')
      .trim();
    if (!out) throw new Error('Gemini 接口返回空文本');
    return { text: out, usage: extractUsage('gemini', data) };
  }

  throw new Error(`不支持的协议: ${protocol}`);
}

async function callLLMDirect(params: {
  protocol: LLMProtocol;
  base_url: string;
  api_key: string;
  model: string;
  system_prompt: string;
  messages: WireChatMessage[];
  max_tokens?: number;
  timeoutMs?: number;
}): Promise<string> {
  const res = await callLLMDirectWithUsage(params);
  return res.text;
}

const STATUS_ZH: Record<MasteryStatus, string> = {
  unlearned: '未学',
  red: '红(盲区)',
  yellow: '黄(蒙对)',
  light_green: '浅绿(刷通待费曼)',
  dark_green: '深绿(已讲透)',
};

function normalizeChatMode(mode: string | null | undefined): 'qa' | 'feynman' {
  const m = String(mode || 'qa').trim().toLowerCase();
  return m === 'feynman' || m === 'feynman_prep' || m === 'variant_drill' ? 'feynman' : 'qa';
}

function compressSliceWhitespace(text: string): string {
  return text
    .split(/\r?\n/)
    .map((ln) => ln.replace(/[ \t]+$/, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\|[\s:-]{6,}(?=\|)/g, '|---')
    .trim();
}

function bodyStartAfterFrontmatter(allLines: string[]): number {
  if (allLines.length === 0 || allLines[0].trim() !== '---') return 0;
  const limit = Math.min(allLines.length, 50);
  for (let i = 1; i < limit; i++) {
    if (allLines[i].trim() === '---') {
      let pos = i + 1;
      while (pos < allLines.length && !allLines[pos].trim()) pos += 1;
      return pos;
    }
  }
  return 0;
}

function isSkippedHeading(headingText: string, mode: 'qa' | 'feynman'): boolean {
  const h = headingText.toLowerCase();
  if (h.includes('望远镜定位') || h.includes('高频根因') || h.includes('cluster_key')) return true;
  if (mode !== 'feynman' && (h.includes('五维输出') || h.includes('题库种子'))) return true;
  return false;
}

function extractMatchTokens(text: string): string[] {
  if (!text) return [];
  const stop = new Set([
    '与', '和', '的', '及', '中', '在', '对', '按', '原理', '机制', '概念',
    '基本', '分析', '计算', '精算', '为什么', '什么', '怎么', '区别', '解释',
    '请问', '帮我', '一下', '这个', '这道', '题目', '考点',
  ]);
  const parts = text.split(/[\s/·、，,。？?!！()（）\-:：+《》“”"'`]+/);
  const out: string[] = [];
  for (const raw of parts) {
    const p = raw.trim();
    if (!p || stop.has(p)) continue;
    if (p.length >= 2) out.push(p.toLowerCase());
    if (/^[\u4e00-\u9fff]{4,}$/.test(p)) {
      for (let i = 0; i < p.length - 1; i += 2) {
        const chunk = p.slice(i, i + 2);
        if (!stop.has(chunk)) out.push(chunk);
      }
    }
  }
  return Array.from(new Set(out)).slice(0, 24);
}

function sliceConceptBySubPoint(
  allLines: string[],
  subPointName: string,
  maxLines: number,
  queryHint = '',
  mode: 'qa' | 'feynman' = 'qa'
): { startLine: number; endLine: number; content: string } {
  const total = allLines.length;
  if (total === 0) return { startLine: 1, endLine: 0, content: '' };

  const bodyStart = bodyStartAfterFrontmatter(allLines);
  const headings: Array<{ idx: number; level: number; text: string }> = [];
  for (let i = bodyStart; i < total; i++) {
    const s = allLines[i].trimStart();
    if (s.startsWith('## ')) {
      headings.push({ idx: i, level: 2, text: s.slice(3).trim() });
    } else if (s.startsWith('### ')) {
      headings.push({ idx: i, level: 3, text: s.slice(4).trim() });
    }
  }

  if (headings.length === 0) {
    const end = Math.min(total, bodyStart + maxLines);
    return {
      startLine: bodyStart + 1,
      endLine: end,
      content: compressSliceWhitespace(allLines.slice(bodyStart, end).join('\n')),
    };
  }

  let effectiveEnd = total;
  for (const h of headings) {
    if (h.level === 2 && isSkippedHeading(h.text, mode) && !h.text.includes('望远镜定位')) {
      effectiveEnd = Math.min(effectiveEnd, h.idx);
    }
  }

  const primaryTokens = extractMatchTokens(subPointName);
  const hintTokens = extractMatchTokens(queryHint).filter((t) => !primaryTokens.includes(t));
  const allTokens = [...primaryTokens, ...hintTokens];

  if (allTokens.length > 0) {
    let bestScore = 0;
    let bestIdx = -1;
    for (let i = 0; i < headings.length; i++) {
      const h = headings[i];
      if (h.idx >= effectiveEnd || isSkippedHeading(h.text, mode)) continue;
      const eIdx = Math.min(effectiveEnd, i + 1 < headings.length ? headings[i + 1].idx : effectiveEnd);
      const hLow = h.text.toLowerCase();
      const bLow = allLines.slice(h.idx + 1, Math.min(eIdx, h.idx + 30)).join('\n').toLowerCase();
      let score = 0;
      for (const tok of primaryTokens) {
        if (hLow.includes(tok)) score += 5;
        else if (bLow.includes(tok)) score += 1;
      }
      for (const tok of hintTokens) {
        if (hLow.includes(tok)) score += 3;
        else if (bLow.includes(tok)) score += 1;
      }
      if (score > 0 && /(核心机制|对比|公式|策略|驳斥卡|算法|流程|映射)/.test(hLow)) {
        score += 1;
      }
      if (score > bestScore) {
        bestScore = score;
        bestIdx = i;
      }
    }

    if (bestIdx >= 0 && bestScore > 0) {
      const sIdx = headings[bestIdx].idx;
      const level = headings[bestIdx].level;
      let eIdx = Math.min(effectiveEnd, bestIdx + 1 < headings.length ? headings[bestIdx + 1].idx : effectiveEnd);

      if (level === 2 && eIdx - sIdx < 8) {
        let nextH2 = effectiveEnd;
        for (let j = bestIdx + 1; j < headings.length; j++) {
          if (headings[j].level === 2) {
            nextH2 = Math.min(effectiveEnd, headings[j].idx);
            break;
          }
        }
        eIdx = Math.min(nextH2, sIdx + maxLines);
      } else if (level === 3 && eIdx - sIdx < 8 && bestIdx + 1 < headings.length && headings[bestIdx + 1].level === 3) {
        const sibEnd = Math.min(effectiveEnd, bestIdx + 2 < headings.length ? headings[bestIdx + 2].idx : effectiveEnd);
        if (sibEnd - sIdx <= maxLines) eIdx = sibEnd;
      }

      if (eIdx - sIdx > maxLines) eIdx = sIdx + maxLines;
      return {
        startLine: sIdx + 1,
        endLine: eIdx,
        content: compressSliceWhitespace(allLines.slice(sIdx, eIdx).join('\n')),
      };
    }
  }

  let coreStart = bodyStart;
  for (const h of headings) {
    if (h.idx >= effectiveEnd) break;
    if (h.level === 2 && /(核心机制|D2|三、)/.test(h.text)) {
      coreStart = h.idx;
      break;
    }
  }
  const end = Math.min(effectiveEnd, coreStart + maxLines);
  return {
    startLine: coreStart + 1,
    endLine: end,
    content: compressSliceWhitespace(allLines.slice(coreStart, end).join('\n')),
  };
}

function isSliceRedundant(
  accepted: Array<{ cid: string; startLine: number; endLine: number }>,
  cid: string,
  startLine: number,
  endLine: number
): boolean {
  const span = Math.max(1, endLine - startLine + 1);
  for (const a of accepted) {
    if (a.cid !== cid) continue;
    if (a.startLine <= startLine && endLine <= a.endLine) return true;
    const overlap = Math.max(0, Math.min(endLine, a.endLine) - Math.max(startLine, a.startLine) + 1);
    if (overlap / span >= 0.6) return true;
  }
  return false;
}

function compactChatHistory(messages: WireChatMessage[], maxRecent = 8): WireChatMessage[] {
  const clean: WireChatMessage[] = [];
  for (const m of messages) {
    const content = String(m.content || '').trim();
    const imgs = (m.images || []).filter((im) => im?.data_url?.startsWith('data:image/')).slice(0, 4);
    if ((m.role === 'user' || m.role === 'assistant') && (content || imgs.length > 0)) {
      clean.push({ role: m.role, content, ...(m.role === 'user' && imgs.length > 0 ? { images: imgs } : {}) });
    }
  }
  // Keep raw image binaries ONLY within the last 3 messages so analyzed images aren't re-billed on turns 3..N
  const imgCutoff = Math.max(0, clean.length - 3);
  for (let i = 0; i < clean.length; i++) {
    if (clean[i].images?.length && i < imgCutoff) {
      const n = clean[i].images!.length;
      delete clean[i].images;
      clean[i].content = `${clean[i].content}（此前附带 ${n} 张图片，见上文分析）`.trim();
    }
  }
  if (clean.length <= maxRecent) return clean;
  const firstUserIdx = clean.findIndex((m) => m.role === 'user');
  if (firstUserIdx >= 0) {
    let tailStart = Math.max(firstUserIdx + 1, clean.length - Math.max(1, maxRecent - 2));
    while (tailStart < clean.length && clean[tailStart].role !== 'user') {
      tailStart += 1;
    }
    const rawTail = clean.slice(tailStart);
    if (rawTail.length > 0) {
      const protectFrom = Math.max(0, rawTail.length - 4);
      const tail = rawTail.map((m, idx) =>
        idx < protectFrom && m.role === 'assistant' && m.content.length > 600
          ? { role: 'assistant' as const, content: `${m.content.slice(0, 520).trimEnd()}…[上文略]` }
          : m
      );
      const firstUser = clean[firstUserIdx];
      const firstRaw =
        firstUser.content ||
        (firstUser.images?.length ? `（首轮附带 ${firstUser.images.length} 张图片）` : '（首轮提问）');
      const firstContent = firstRaw.length <= 420 ? firstRaw : `${firstRaw.slice(0, 400).trimEnd()}…`;
      const firstEntry: WireChatMessage = {
        role: 'user',
        content: firstContent,
        ...(firstUser.images?.length ? { images: firstUser.images } : {}),
      };
      const omitted = Math.max(1, clean.length - tail.length - 1);
      return [
        firstEntry,
        { role: 'assistant', content: `（以上为本话题首轮前提，中间已折叠 ${omitted} 条较早对话）` },
        ...tail,
      ];
    }
  }
  const fallback = clean.slice(-maxRecent);
  const fbUserIdx = fallback.findIndex((m) => m.role === 'user');
  return fbUserIdx >= 0 ? fallback.slice(fbUserIdx) : fallback;
}

async function buildFullSelfContainedPrompt(
  pending: PendingSession,
  bundleArg?: StaticKnowledgeBundle
): Promise<string> {
  const bundle = bundleArg || (await getKnowledgeBundle());
  const chMap = new Map(bundle.syllabus.chapters.map((c) => [c.id, c]));
  const spNameMap = new Map<string, string>();
  const spToCh = new Map<string, string>();
  for (const c of bundle.syllabus.chapters) {
    for (const sp of c.sub_points) {
      spNameMap.set(sp.id, sp.name);
      spToCh.set(sp.id, c.id);
    }
  }
  const norm = normalizeChatMode(pending.trigger_mode);
  const chId = pending.chapter_id || 'co_03_cache';
  const chTitle = chMap.get(chId)?.title || chId;
  const spNames = pending.target_sub_points.map((id) => spNameMap.get(id) || id);
  const spText = spNames.join('、') || chTitle;

  const blocks = [
    '我正在备考计算机考研 408（目标 120+），请用严谨的原教材底层原理风格解答（不要输出长篇废话总结）。',
    `- 章节：${chTitle}`,
    `- 考点：${spText}`,
  ];
  if (norm === 'feynman') {
    blocks.push('- 模式：闭卷费曼检验（先别直接剧透答案，拦截模糊黑话，最多追问 2～3 轮）');
  }
  if (pending.feynman_draft?.trim()) {
    blocks.push(`\n【我的提问 / 口述草稿】\n${pending.feynman_draft.trim()}`);
  }
  for (const pq of pending.pinned_questions.slice(-6)) {
    const cid = spToCh.get(pq.sub_point_id) || chId;
    const fq = bundle.questions_by_chapter[cid]?.questions.find((q) => q.q_id === pq.q_id);
    if (fq) {
      blocks.push(
        `\n---\n### 题目 ${pq.q_id}\n${fq.stem}\n${fq.options.join('\n')}\n` +
          `参考答案：${fq.official_answer} | 我的作答：${pq.selected || '未选'} | 蒙的：${pq.guessed ? '是' : '否'}\n` +
          `解析要点：${fq.rubric_points.join('；')}`
      );
    }
  }
  return blocks.join('\n').trim();
}

function buildWakePrompt(pending: PendingSession, bundle: StaticKnowledgeBundle): string {
  const chTitleMap = new Map<string, string>();
  const spNameMap = new Map<string, string>();
  for (const c of bundle.syllabus.chapters) {
    chTitleMap.set(c.id, c.title);
    for (const sp of c.sub_points) {
      spNameMap.set(sp.id, sp.name);
    }
  }
  const norm = normalizeChatMode(pending.trigger_mode);
  const chId = pending.chapter_id || 'co_03_cache';
  const spNames = pending.target_sub_points.map((id) => spNameMap.get(id) || id);
  const spText = spNames.join('、') || chTitleMap.get(chId) || chId;
  const qCount = pending.pinned_questions.length;
  if (norm === 'feynman') {
    if (pending.feynman_draft?.trim()) {
      return `读取 408-study-copilot 交接单，针对「${spText}」审查我的闭卷费曼口述草稿并反黑话追问。`;
    }
    return `读取 408-study-copilot 交接单，对微考点「${spText}」启动闭卷费曼检验（或隐选项变式追问）。`;
  }
  if (qCount > 0) {
    return `读取 408-study-copilot 交接单，拆解我主动挂入的 ${qCount} 道题（考点：${spText}），聚焦底层原理与干扰项陷阱（不改动掌握度）。`;
  }
  return `读取 408-study-copilot 交接单，针对「${spText}」进行 408 底层原理答疑（不改动掌握度）。`;
}

function toPublicLLMConfig(cfg: LLMConfigStored): LLMConfigPublic {
  const key = cfg.api_key || '';
  const masked = key ? (key.length > 10 ? `${key.slice(0, 4)}****${key.slice(-4)}` : '****') : '';
  return {
    configured: Boolean(cfg.base_url && cfg.model && (key || isLocalUrl(cfg.base_url))),
    provider: cfg.provider,
    protocol: cfg.protocol,
    base_url: cfg.base_url,
    model: cfg.model,
    proxy_url: cfg.proxy_url || '',
    has_api_key: Boolean(key),
    api_key_preview: masked,
    presets: PROVIDER_PRESETS,
  };
}

function computeDueQueue(
  bundle: StaticKnowledgeBundle,
  mastery: MasteryStateStore,
  wrongQ: WrongQuestionsStore
): DueQueueItem[] {
  const todayDt = parseIsoDate(todayStr())!;
  const spWrongQids: Record<string, string[]> = {};
  for (const [qid, qrec] of Object.entries(wrongQ.questions)) {
    if (qrec.status === 'active' && (qrec.wrong_count > 0 || qrec.guessed_count > 0) && qrec.sub_point_id) {
      (spWrongQids[qrec.sub_point_id] ||= []).push(qid);
    }
  }

  const queue: DueQueueItem[] = [];
  for (const ch of bundle.syllabus.chapters) {
    for (const sp of ch.sub_points) {
      const st = mastery.sub_points[sp.id];
      if (!st || st.status === 'unlearned' || st.manual_override === 'ignored_false_positive') continue;
      const nextDt = parseIsoDate(st.fsrs?.next_review);
      const isOverdue = nextDt !== null && diffDays(todayDt, nextDt) >= 0;
      const wrongIds = spWrongQids[sp.id] || [];
      const needsImmediate = (st.status === 'red' || st.status === 'yellow') && (isOverdue || wrongIds.length > 0);
      if (isOverdue || needsImmediate) {
        queue.push({
          sub_point_id: sp.id,
          sub_point_name: sp.name,
          chapter_id: ch.id,
          chapter_title: ch.title,
          subject: ch.subject,
          status: st.status,
          feynman_worthy: sp.feynman_worthy !== false,
          next_review: st.fsrs?.next_review || null,
          overdue_days: nextDt ? diffDays(todayDt, nextDt) : 0,
          stability: st.fsrs?.stability || 0,
          wrong_q_ids: wrongIds,
          reason:
            st.status === 'red'
              ? '盲区红点待修复'
              : st.status === 'yellow'
              ? '蒙题黄点待加固'
              : 'FSRS 遗忘临界点到期',
        });
      }
    }
  }
  queue.sort((a, b) => {
    const pa = STATUS_PRIORITY[a.status] ?? 9;
    const pb = STATUS_PRIORITY[b.status] ?? 9;
    if (pa !== pb) return pa - pb;
    if (b.overdue_days !== a.overdue_days) return b.overdue_days - a.overdue_days;
    if (b.wrong_q_ids.length !== a.wrong_q_ids.length) return b.wrong_q_ids.length - a.wrong_q_ids.length;
    return a.sub_point_id.localeCompare(b.sub_point_id);
  });
  return queue;
}

// ---------- Public Local Engine Methods (1:1 parity with api.ts) ----------
export const localEngine = {
  async getDashboard(): Promise<DashboardPayload> {
    const [bundle, mastery, wrongQ, pending, notes] = await Promise.all([
      getKnowledgeBundle(),
      kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore()),
      kvGet<WrongQuestionsStore>('wrong_questions', defaultWrongStore()),
      kvGet<PendingSession>('pending_session', defaultPending()),
      kvGet<NoteCard[]>('notes', []),
    ]);

    const statusTotals: Record<MasteryStatus, number> = {
      unlearned: 0,
      red: 0,
      yellow: 0,
      light_green: 0,
      dark_green: 0,
    };

    const noteCountByCh: Record<string, number> = {};
    for (const n of notes) {
      noteCountByCh[n.chapter_id] = (noteCountByCh[n.chapter_id] || 0) + 1;
    }

    const enrichedChapters: ChapterItem[] = bundle.syllabus.chapters.map((ch) => {
      const qBank = bundle.questions_by_chapter[ch.id];
      const qCount = qBank?.questions?.length || 0;
      const subPoints: SubPointItem[] = ch.sub_points.map((sp) => {
        const st = mastery.sub_points[sp.id] || defaultSubPointRecord(sp.id);
        const status = (st.status || 'unlearned') as MasteryStatus;
        statusTotals[status] = (statusTotals[status] || 0) + 1;
        return {
          id: sp.id,
          name: sp.name,
          feynman_worthy: sp.feynman_worthy !== false,
          textbook_anchor: sp.textbook_anchor,
          chapter_id: ch.id,
          chapter_title: ch.title,
          subject: ch.subject,
          status,
          total_attempts: st.total_attempts,
          correct_count: st.correct_count,
          wrong_count: st.wrong_count,
          guessed_count: st.guessed_count,
          feynman_passed: Boolean(st.feynman_passed),
          manual_override: st.manual_override,
          fsrs: st.fsrs,
          has_questions: qCount > 0,
        };
      });
      return {
        ...ch,
        question_count: qCount,
        note_count: noteCountByCh[ch.id] || 0,
        sub_points: subPoints,
      };
    });

    const dueQueue = computeDueQueue(bundle, mastery, wrongQ);
    return {
      subjects: bundle.syllabus.subjects,
      chapters: enrichedChapters,
      cross_edges: bundle.syllabus.cross_edges,
      due_queue: dueQueue,
      summary: {
        total_chapters: enrichedChapters.length,
        ready_quiz_chapters: enrichedChapters.filter((c) => c.question_count > 0).length,
        total_sub_points: Object.values(statusTotals).reduce((a, b) => a + b, 0),
        status_counts: statusTotals,
        due_count: dueQueue.length,
        total_notes: notes.length,
        raw_textbook_ready: false,
      },
      pending_session: pending,
      data_dir: '平板/浏览器本地 IndexedDB（离线独立态）',
    };
  },

  async getChapterQuiz(chapterId: string, mode: 'all' | 'review' = 'all', subPoint = ''): Promise<ChapterQuizPayload> {
    const [bundle, mastery, wrongQ] = await Promise.all([
      getKnowledgeBundle(),
      kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore()),
      kvGet<WrongQuestionsStore>('wrong_questions', defaultWrongStore()),
    ]);
    const ch = bundle.syllabus.chapters.find((c) => c.id === chapterId);
    if (!ch) throw new Error(`未找到章节: ${chapterId}`);

    const rawQs = bundle.questions_by_chapter[chapterId]?.questions || [];
    const sorted = [...rawQs].sort((a, b) => {
      const ra = a.source === 'real_408' ? 0 : 1;
      const rb = b.source === 'real_408' ? 0 : 1;
      if (ra !== rb) return ra - rb;
      const ya = -(a.year || 0);
      const yb = -(b.year || 0);
      if (ya !== yb) return ya - yb;
      return a.q_id.localeCompare(b.q_id);
    });

    const enrichedQs: QuizQuestion[] = [];
    for (const q of sorted) {
      if (subPoint && q.sub_point_id !== subPoint) continue;
      const hist = wrongQ.questions[q.q_id];
      const wasWrongOrGuessed = Boolean(
        hist && hist.status === 'active' && (hist.wrong_count > 0 || hist.guessed_count > 0)
      );
      if (mode === 'review' && !wasWrongOrGuessed) continue;
      enrichedQs.push({
        ...q,
        history: {
          attempts: hist?.attempts || 0,
          wrong_count: hist?.wrong_count || 0,
          guessed_count: hist?.guessed_count || 0,
          last_result: hist?.last_result || null,
          blind_recommended: wasWrongOrGuessed,
        },
      });
    }

    const chById = new Map(bundle.syllabus.chapters.map((c) => [c.id, c]));
    const spList: SubPointItem[] = ch.sub_points.map((sp) => {
      const st = mastery.sub_points[sp.id] || defaultSubPointRecord(sp.id);
      return {
        id: sp.id,
        name: sp.name,
        feynman_worthy: sp.feynman_worthy !== false,
        textbook_anchor: sp.textbook_anchor,
        chapter_id: ch.id,
        chapter_title: ch.title,
        subject: ch.subject,
        status: st.status,
        total_attempts: st.total_attempts,
        correct_count: st.correct_count,
        wrong_count: st.wrong_count,
        guessed_count: st.guessed_count,
        feynman_passed: Boolean(st.feynman_passed),
        manual_override: st.manual_override,
        fsrs: st.fsrs,
        has_questions: rawQs.length > 0,
      };
    });

    return {
      chapter: {
        ...ch,
        question_count: rawQs.length,
        note_count: 0,
        sub_points: spList,
        cross_link_details: ch.cross_links
          .map((cid) => chById.get(cid))
          .filter(Boolean)
          .map((c) => ({ id: c!.id, title: c!.title, subject: c!.subject })),
      },
      mode,
      total_in_bank: rawQs.length,
      questions: enrichedQs,
    };
  },

  async submitQuiz(
    chapterId: string,
    answers: Array<{ q_id: string; selected: string; guessed: boolean }>
  ): Promise<QuizSubmitResponse> {
    const [bundle, mastery, wrongQ] = await Promise.all([
      getKnowledgeBundle(),
      kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore()),
      kvGet<WrongQuestionsStore>('wrong_questions', defaultWrongStore()),
    ]);
    const qbank = bundle.questions_by_chapter[chapterId];
    if (!qbank) throw new Error(`该章节暂无题库: ${chapterId}`);

    const ch = bundle.syllabus.chapters.find((c) => c.id === chapterId);
    const spNameMap = new Map((ch?.sub_points || []).map((s) => [s.id, s.name]));
    const spFeynmanMap = new Map((ch?.sub_points || []).map((s) => [s.id, s.feynman_worthy !== false]));
    const qById = new Map(qbank.questions.map((q) => [q.q_id, q]));

    const gradedItems: GradedQuestion[] = [];
    const problemWall: GradedQuestion[] = [];
    const spTally: Record<string, { total: number; wrong: number; guessed: number }> = {};

    for (const ans of answers) {
      const q = qById.get(ans.q_id);
      if (!q) continue;
      const selected = (ans.selected || '').trim().toUpperCase();
      const official = (q.official_answer || '').trim().toUpperCase();
      const isCorrect = selected === official;
      const guessed = Boolean(ans.guessed);
      const spid = q.sub_point_id;

      const bucket = (spTally[spid] ||= { total: 0, wrong: 0, guessed: 0 });
      bucket.total += 1;
      if (!isCorrect) bucket.wrong += 1;
      else if (guessed) bucket.guessed += 1;

      const qrec: WrongQuestionRecord = wrongQ.questions[q.q_id] || {
        q_id: q.q_id,
        chapter_id: chapterId,
        sub_point_id: spid,
        attempts: 0,
        wrong_count: 0,
        guessed_count: 0,
        status: 'cleared',
        history: [],
      };
      qrec.attempts += 1;
      qrec.last_user_answer = selected;
      qrec.last_result = !isCorrect ? 'wrong' : guessed ? 'guessed_correct' : 'correct';
      if (!isCorrect) {
        qrec.wrong_count += 1;
        qrec.status = 'active';
      } else if (guessed) {
        qrec.guessed_count += 1;
        qrec.status = 'active';
      } else {
        qrec.status = 'cleared';
      }
      qrec.history = [...qrec.history, { at: nowIso(), selected, guessed, correct: isCorrect }].slice(-15);
      wrongQ.questions[q.q_id] = qrec;

      const graded: GradedQuestion = {
        q_id: q.q_id,
        sub_point_id: spid,
        sub_point_name: spNameMap.get(spid) || spid,
        source: q.source,
        year: q.year,
        stem: q.stem,
        options: q.options,
        selected,
        official_answer: official,
        is_correct: isCorrect,
        guessed,
        rubric_points: q.rubric_points,
        textbook_ref: q.textbook_ref || '',
      };
      gradedItems.push(graded);
      if (!isCorrect || guessed) problemWall.push(graded);
    }

    const subPointResults: SubPointSubmitResult[] = [];
    const targetSps: string[] = [];
    for (const [spid, counts] of Object.entries(spTally)) {
      const prev = mastery.sub_points[spid];
      const oldStatus: MasteryStatus = prev?.status || 'unlearned';
      const updated = applyQuizOutcome(prev, spid, counts.total, counts.wrong, counts.guessed);
      mastery.sub_points[spid] = updated;
      if (
        updated.status === 'red' ||
        updated.status === 'yellow' ||
        (updated.status === 'light_green' && spFeynmanMap.get(spid) !== false)
      ) {
        targetSps.push(spid);
      }
      subPointResults.push({
        sub_point_id: spid,
        sub_point_name: spNameMap.get(spid) || spid,
        feynman_worthy: spFeynmanMap.get(spid) !== false,
        total: counts.total,
        wrong: counts.wrong,
        guessed: counts.guessed,
        accuracy: Math.round(((counts.total - counts.wrong) / Math.max(1, counts.total)) * 10000) / 10000,
        old_status: oldStatus,
        new_status: updated.status,
        next_review: updated.fsrs.next_review || todayStr(),
      });
    }

    subPointResults.sort((a, b) => b.wrong - a.wrong || b.guessed - a.guessed || a.sub_point_id.localeCompare(b.sub_point_id));

    const wrongN = gradedItems.filter((g) => !g.is_correct).length;
    const guessedN = gradedItems.filter((g) => g.is_correct && g.guessed).length;
    mastery.updated_at = nowIso();
    wrongQ.updated_at = nowIso();
    wrongQ.recent_sessions = [
      ...wrongQ.recent_sessions,
      { at: nowIso(), chapter_id: chapterId, total: gradedItems.length, wrong: wrongN, guessed: guessedN },
    ].slice(-30);

    // Learner sovereignty: NEVER auto-stuff wrong questions into the AI chat dock on quiz submit.
    const sessionId = `sess_${Math.random().toString(16).slice(2, 12)}`;
    const pendingPayload: PendingSession = {
      session_id: sessionId,
      status: 'idle',
      trigger_mode: 'qa',
      chapter_id: chapterId,
      target_sub_points: [],
      pinned_questions: [],
      feynman_draft: '',
      created_at: nowIso(),
      updated_at: nowIso(),
    };

    await Promise.all([
      kvSet('mastery_state', mastery),
      kvSet('wrong_questions', wrongQ),
      kvSet('pending_session', pendingPayload),
    ]);

    return {
      session_id: sessionId,
      chapter_id: chapterId,
      summary: {
        total: gradedItems.length,
        correct: gradedItems.length - wrongN,
        wrong: wrongN,
        guessed_correct: guessedN,
        accuracy: Math.round(((gradedItems.length - wrongN) / Math.max(1, gradedItems.length)) * 10000) / 10000,
      },
      sub_point_results: subPointResults,
      problem_wall: problemWall,
      graded_items: gradedItems,
      pending_session: pendingPayload,
    };
  },

  async postFeynmanIntent(payload: {
    chapter_id?: string;
    trigger_mode?: 'qa' | 'feynman' | 'quiz_review' | 'feynman_prep' | 'variant_drill' | 'free_qa';
    target_sub_points?: string[];
    pinned_questions?: PinnedQuestion[];
    feynman_draft?: string;
  }): Promise<{ pending_session: PendingSession; wake_prompt: string; full_prompt: string }> {
    const [prev, bundle] = await Promise.all([
      kvGet<PendingSession>('pending_session', defaultPending()),
      getKnowledgeBundle(),
    ]);
    const targetSps = Array.from(new Set(payload.target_sub_points ?? prev.target_sub_points ?? []));
    const pinnedQs = payload.pinned_questions ?? prev.pinned_questions ?? [];
    const draft = (payload.feynman_draft ?? prev.feynman_draft ?? '').trim();
    const isActive = targetSps.length > 0 || pinnedQs.length > 0 || Boolean(draft);
    const next: PendingSession = {
      session_id: prev.session_id || `sess_${Math.random().toString(16).slice(2, 12)}`,
      status: isActive ? 'pending' : 'idle',
      trigger_mode: normalizeChatMode(payload.trigger_mode ?? prev.trigger_mode ?? 'qa'),
      chapter_id: payload.chapter_id || prev.chapter_id || 'co_03_cache',
      target_sub_points: targetSps,
      pinned_questions: pinnedQs,
      feynman_draft: draft,
      created_at: prev.created_at || nowIso(),
      updated_at: nowIso(),
    };
    await kvSet('pending_session', next);
    const fullPrompt = await buildFullSelfContainedPrompt(next, bundle);
    return { pending_session: next, wake_prompt: buildWakePrompt(next, bundle), full_prompt: fullPrompt };
  },

  async getLLMConfig(): Promise<LLMConfigPublic> {
    const cfg = await kvGet<LLMConfigStored>('llm_config', defaultLLMConfig());
    return toPublicLLMConfig(cfg);
  },

  async saveLLMConfig(payload: {
    provider?: string;
    protocol?: LLMProtocol;
    base_url?: string;
    model?: string;
    api_key?: string;
    proxy_url?: string;
    clear_key?: boolean;
  }): Promise<LLMConfigPublic> {
    const prev = await kvGet<LLMConfigStored>('llm_config', defaultLLMConfig());
    const next: LLMConfigStored = {
      provider: payload.provider ?? prev.provider,
      protocol: payload.protocol ?? prev.protocol ?? 'openai',
      base_url: (payload.base_url ?? prev.base_url).trim().replace(/\/+$/, ''),
      model: (payload.model ?? prev.model).trim(),
      api_key: payload.clear_key
        ? ''
        : payload.api_key && payload.api_key.trim()
        ? payload.api_key.trim()
        : prev.api_key,
      proxy_url: (payload.proxy_url ?? prev.proxy_url ?? '').trim(),
      updated_at: nowIso(),
    };
    await kvSet('llm_config', next);
    return toPublicLLMConfig(next);
  },

  async testLLMConnection(payload: {
    protocol?: LLMProtocol;
    base_url?: string;
    model?: string;
    api_key?: string;
    proxy_url?: string;
  }): Promise<LLMTestResult> {
    const prev = await kvGet<LLMConfigStored>('llm_config', defaultLLMConfig());
    const protocol = payload.protocol || prev.protocol || 'openai';
    const base_url = (payload.base_url || prev.base_url || '').trim().replace(/\/+$/, '');
    const model = (payload.model || prev.model || '').trim();
    const api_key = (payload.api_key || '').trim() || prev.api_key;

    if (!base_url || !model) return { ok: false, error: '请先填写 Base URL 与模型名称' };
    if (!api_key && !isLocalUrl(base_url)) return { ok: false, error: '云端接口需要填写 API Key（本地 Ollama 可留空）' };

    const t0 = performance.now();
    try {
      const reply = await callLLMDirect({
        protocol,
        base_url,
        api_key,
        model,
        system_prompt: '你是测试助手，只需简短回复 OK。',
        messages: [{ role: 'user', content: 'ping' }],
        max_tokens: 16,
        timeoutMs: 25000,
      });
      return {
        ok: true,
        latency_ms: Math.round(performance.now() - t0),
        model,
        protocol,
        preview: reply.slice(0, 40),
      };
    } catch (err: any) {
      return {
        ok: false,
        latency_ms: Math.round(performance.now() - t0),
        error: err?.message || '连接失败',
      };
    }
  },

  async fetchLLMModels(payload: {
    protocol?: LLMProtocol;
    base_url?: string;
    api_key?: string;
    proxy_url?: string;
  }): Promise<LLMModelsResult> {
    const prev = await kvGet<LLMConfigStored>('llm_config', defaultLLMConfig());
    const protocol = payload.protocol || prev.protocol || 'openai';
    const base_url = (payload.base_url || prev.base_url || '').trim().replace(/\/+$/, '');
    const api_key = (payload.api_key || '').trim() || prev.api_key;
    if (!base_url) return { ok: false, models: [], error: '请先填写 Base URL' };

    try {
      if (protocol === 'gemini') {
        const root = base_url.endsWith('/v1beta') || base_url.endsWith('/v1') ? base_url : `${base_url}/v1beta`;
        const headers: Record<string, string> = { Accept: 'application/json' };
        if (api_key) headers['x-goog-api-key'] = api_key;
        const data = await fetchJsonDirect('GET', `${root}/models`, headers, undefined, 15000);
        const models = (data?.models || [])
          .filter((m: any) => Array.isArray(m?.supportedGenerationMethods) && m.supportedGenerationMethods.includes('generateContent'))
          .map((m: any) => String(m?.name || '').replace(/^models\//, ''))
          .filter(Boolean)
          .sort()
          .slice(0, 80);
        return { ok: true, models };
      }

      if (protocol === 'anthropic') {
        const root = base_url.endsWith('/v1') ? base_url : `${base_url}/v1`;
        const headers: Record<string, string> = {
          Accept: 'application/json',
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true',
        };
        if (api_key) headers['x-api-key'] = api_key;
        const data = await fetchJsonDirect('GET', `${root}/models`, headers, undefined, 15000);
        const models = (data?.data || []).map((m: any) => String(m?.id || '')).filter(Boolean).slice(0, 80);
        return { ok: true, models };
      }

      const cleanBase = base_url.endsWith('/chat/completions')
        ? base_url.slice(0, -'/chat/completions'.length)
        : base_url;
      let modelsUrl = `${cleanBase}/models`;
      try {
        const u = new URL(cleanBase);
        if (!u.pathname || u.pathname === '/') modelsUrl = `${cleanBase}/v1/models`;
      } catch {
        // ignore
      }
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (api_key) headers.Authorization = `Bearer ${api_key}`;
      const data = await fetchJsonDirect('GET', modelsUrl, headers, undefined, 15000);
      const models = (data?.data || []).map((m: any) => String(m?.id || '')).filter(Boolean).sort().slice(0, 120);
      return { ok: true, models };
    } catch (err: any) {
      return { ok: false, models: [], error: err?.message || '拉取失败' };
    }
  },

  async sendChat(payload: {
    chapter_id: string;
    trigger_mode: 'qa' | 'feynman' | 'quiz_review' | 'feynman_prep' | 'variant_drill' | 'free_qa';
    target_sub_points: string[];
    pinned_questions: PinnedQuestion[];
    messages: WireChatMessage[];
    token_budget?: TokenBudgetMode;
  }): Promise<{
    needs_config: boolean;
    reply: string;
    model?: string;
    slice_sources: Array<{ ref: string; source_mode: string; title: string; lines: string }>;
    actions_applied: { evals: any[]; notes: NoteCard[]; receipts: string[] };
    usage?: TokenUsageInfo;
  }> {
    const cfg = await kvGet<LLMConfigStored>('llm_config', defaultLLMConfig());
    if (!cfg.base_url || !cfg.model || (!cfg.api_key && !isLocalUrl(cfg.base_url))) {
      return {
        needs_config: true,
        reply:
          '尚未配置右侧对话框的模型接口。请点击右上角「⚙️」选一个平台（平板离线推荐 DeepSeek / 硅基流动 / 智谱 / Gemini / OpenRouter）填入 API Key，10 秒即可开聊。',
        slice_sources: [],
        actions_applied: { evals: [], notes: [], receipts: [] },
      };
    }

    const normMode = normalizeChatMode(payload.trigger_mode);
    const tokenBudget = normalizeTokenBudget(payload.token_budget);
    const isDeep = tokenBudget === 'deep';
    const [bundle, masteryStore, allNotes] = await Promise.all([
      getKnowledgeBundle(),
      kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore()),
      kvGet<NoteCard[]>('notes', []),
    ]);
    const chMap = new Map(bundle.syllabus.chapters.map((c) => [c.id, c]));
    const spToCh = new Map<string, string>();
    const spNameMap = new Map<string, string>();
    for (const c of bundle.syllabus.chapters) {
      for (const sp of c.sub_points) {
        spToCh.set(sp.id, c.id);
        spNameMap.set(sp.id, sp.name);
      }
    }

    // Expand latest 4 pinned questions in saver mode (6 in deep mode) with compact labels
    const maxPinned = isDeep ? 6 : 4;
    const qBlocks: string[] = [];
    const recentPinned = payload.pinned_questions.slice(-maxPinned);
    const omittedIds = payload.pinned_questions.slice(0, -maxPinned).map((q) => q.q_id).filter(Boolean);
    for (const pq of recentPinned) {
      const cid = spToCh.get(pq.sub_point_id) || payload.chapter_id;
      const fullQ = bundle.questions_by_chapter[cid]?.questions.find((q) => q.q_id === pq.q_id);
      if (fullQ) {
        const optsLen = fullQ.options.reduce((acc, o) => acc + o.length, 0);
        const optsStr = optsLen <= 95 ? fullQ.options.join(' | ') : fullQ.options.join('\n');
        const guessedTag = pq.guessed ? ' · 蒙' : '';
        qBlocks.push(
          `### ${pq.q_id}（${fullQ.sub_point_id}）\n` +
            `${fullQ.stem}\n${optsStr}\n` +
            `标答：${fullQ.official_answer} | 选：${pq.selected || '未答'}${guessedTag}\n` +
            `依据：${fullQ.rubric_points.join('；')}`
        );
      }
    }
    if (omittedIds.length > 0) {
      qBlocks.push(`（另有 ${omittedIds.length} 道较早挂入题目未展开全文：${omittedIds.slice(0, 12).join(', ')}）`);
    }

    // Tight, overlap-free, frontmatter-free concept slicing + stable first-turn query hint for free Q&A
    const firstUserMsg =
      payload.messages.find((m) => m.role === 'user' && String(m.content || '').trim())?.content?.trim() || '';
    const sliceSources: Array<{ ref: string; source_mode: string; title: string; lines: string }> = [];
    const sliceBlocks: string[] = [];
    const acceptedSlices: Array<{ cid: string; startLine: number; endLine: number }> = [];
    const inferredSps = recentPinned.map((q) => q.sub_point_id).filter(Boolean);
    const refs = Array.from(
      new Set([
        ...payload.target_sub_points.filter(Boolean),
        ...inferredSps,
        ...(payload.target_sub_points.length === 0 && inferredSps.length === 0 && payload.chapter_id
          ? [payload.chapter_id]
          : []),
      ])
    );

    const hasQRubrics = qBlocks.length > 0;
    const maxSlices = isDeep ? 3 : 2;
    const maxLines = isDeep ? 60 : hasQRubrics ? 36 : 42;
    const perSliceChars = isDeep ? 1800 : hasQRubrics ? 1100 : 1400;
    const totalSliceBudget = isDeep ? 4500 : hasQRubrics ? 2000 : 2400;
    const useQueryHint = payload.target_sub_points.length === 0 && inferredSps.length === 0 ? firstUserMsg : '';

    let usedSliceChars = 0;
    for (const ref of refs) {
      if (sliceBlocks.length >= maxSlices || usedSliceChars >= totalSliceBudget) break;
      const ch = chMap.get(ref) || chMap.get(spToCh.get(ref) || '');
      const cid = (ch?.concept_ref || '').split('#')[0].trim();
      const doc = cid ? bundle.concepts[cid] : undefined;
      if (doc) {
        const lines = doc.content.split(/\r?\n/);
        const subName = spNameMap.get(ref) || '';
        const sliced = sliceConceptBySubPoint(lines, subName, maxLines, useQueryHint, normMode);
        if (isSliceRedundant(acceptedSlices, cid, sliced.startLine, sliced.endLine)) continue;
        const remaining = totalSliceBudget - usedSliceChars;
        if (remaining < 240) break;
        const content = sliced.content.slice(0, Math.min(perSliceChars, remaining)).trimEnd();
        if (!content) continue;
        acceptedSlices.push({ cid, startLine: sliced.startLine, endLine: sliced.endLine });
        usedSliceChars += content.length;
        const title = subName ? `${ch?.title || doc.title} / ${subName}` : doc.title;
        sliceSources.push({
          ref,
          source_mode: 'distilled_patch',
          title,
          lines: `L${sliced.startLine}-L${sliced.endLine}`,
        });
        sliceBlocks.push(
          `### 内参[distilled_patch] ${title} (L${sliced.startLine}-L${sliced.endLine})\n${content}`
        );
      }
    }

    // Compact volatile learner snapshot placed at the dynamic tail so static prefix cache stays hot!
    const snapshotLines: string[] = [];
    const focusSps = Array.from(new Set([...payload.target_sub_points.filter(Boolean), ...inferredSps]));
    if (focusSps.length > 0) {
      for (const spid of focusSps.slice(0, isDeep ? 6 : 4)) {
        const st = masteryStore.sub_points[spid];
        const statusZh = STATUS_ZH[st?.status || 'unlearned'];
        snapshotLines.push(
          `- ${spNameMap.get(spid) || spid}(\`${spid}\`): ${statusZh} 错${st?.wrong_count || 0}/蒙${st?.guessed_count || 0}`
        );
      }
    } else if (payload.chapter_id && chMap.has(payload.chapter_id)) {
      const chSps = chMap.get(payload.chapter_id)!.sub_points;
      const cnt = { red: 0, yellow: 0, light_green: 0, dark_green: 0 };
      const weakLines: string[] = [];
      for (const sp of chSps) {
        const st = masteryStore.sub_points[sp.id];
        const code = st?.status || 'unlearned';
        if (code in cnt) cnt[code as keyof typeof cnt] += 1;
        if (code === 'red' || code === 'yellow') {
          weakLines.push(
            `- ${sp.name}(\`${sp.id}\`): ${STATUS_ZH[code]} 错${st?.wrong_count || 0}/蒙${st?.guessed_count || 0}`
          );
        }
      }
      snapshotLines.push(
        `本章统计：红${cnt.red} 黄${cnt.yellow} 浅绿${cnt.light_green} 深绿${cnt.dark_green}/${chSps.length}`
      );
      snapshotLines.push(...weakLines.slice(0, isDeep ? 5 : 3));
    }

    const chNotes = allNotes.filter((n) => !payload.chapter_id || n.chapter_id === payload.chapter_id);
    const focusSet = new Set(focusSps);
    const prioritizedNotes =
      focusSps.length > 0
        ? [
            ...chNotes.filter((n) => n.sub_point_id && focusSet.has(n.sub_point_id)),
            ...chNotes.filter((n) => !n.sub_point_id || !focusSet.has(n.sub_point_id)),
          ]
        : chNotes;
    if (prioritizedNotes.length > 0) {
      snapshotLines.push('已记笔记（无需重复）：');
      for (const n of prioritizedNotes.slice(0, isDeep ? 3 : 2)) {
        const label = NOTE_TYPE_LABELS[n.type] || n.type_label || '笔记';
        const cleanTitle = stripNoteTitlePrefix(n.title) || label;
        const bodySnippet = (n.body || (n.images?.length ? `[含 ${n.images.length} 张附图]` : ''))
          .replace(/\s+/g, ' ')
          .slice(0, isDeep ? 100 : 72);
        snapshotLines.push(`- [${label}] ${cleanTitle}：${bodySnippet}`);
      }
    }

    const chInfo = chMap.get(payload.chapter_id);
    const header = chInfo
      ? isDeep
        ? `当前章节：${chInfo.title} (${payload.chapter_id})\n考纲基础范围：${chInfo.wangdao_scope}\n原教材深挖重点：${chInfo.textbook_depth}`
        : `章：${chInfo.title} (${payload.chapter_id}) | 原教材深挖：${chInfo.textbook_depth}`
      : `章：${payload.chapter_id || '通用 408'}`;

    const staticSections = [header];
    if (sliceBlocks.length) {
      staticSections.push(`## 原教材/考官内参切片（仅作纠偏依据，禁整篇照搬）\n${sliceBlocks.join('\n\n')}`);
    }
    if (qBlocks.length) {
      staticSections.push(`## 挂入题目与官方答案（禁推翻确定答案）\n${qBlocks.join('\n\n')}`);
    }
    const dynamicSuffix = snapshotLines.length
      ? `## 学者当前掌握度与已有短卡（仅作背景参考）\n${snapshotLines.join('\n')}`
      : '';

    const modeRule =
      normMode === 'feynman'
        ? `【费曼检验】较真小白，学者未闭卷作答前禁剧透；变式抽查禁贴 ABCD，改写 1 个前置条件提问；拦截“硬件自动处理/内部机制/保存现场”黑话，最多追问 2~3 轮防疲劳。${
            isDeep ? '' : '追问轮控 100~220 字，直击黑话并抛 1 个精准追问；'
          }仅确认讲透(pass)或明确断层(yellow/red)时在最末尾附标签（追问轮禁输出；禁自动塞笔记）：\n<copilot_actions>{"evals":[{"sub_point_id":"微考点ID","result":"pass|yellow|red"}]}</copilot_actions>`
        : `【答疑复盘】直击挂入题卡点/干扰项或概念底层原理与 408 口径差异。${
            isDeep
              ? '允许详尽展开多步推导、跨科链路对比与原教材印证。'
              : '首句直给结论/错因，再给底层因果（≤3条）与错选/易混干扰项排雷；常规 200~420 字（复杂推导不省关键步骤）。'
          }严禁输出 <copilot_actions>，禁改掌握度，禁自动塞笔记。`;

    const staticPrefix = `你是 408 Study Copilot 精准考官与原教材原理解析助手（面向目标 115~135+ 考生）。\n红线：1) 禁寒暄铺垫、禁复述题干、禁生成万字笔记，可用 $...$ 公式与简短代码；2) 严禁编造结论或推翻标答，严格依据下方切片与依据作答；3) ${modeRule}\n\n---\n${staticSections.join('\n\n')}`;
    const systemPrompt = dynamicSuffix ? `${staticPrefix}\n\n${dynamicSuffix}` : staticPrefix;

    let maxOut: number | undefined;
    if (isReasoningModel(cfg.model)) {
      maxOut = cfg.protocol === 'anthropic' ? 4096 : undefined;
    } else if (isDeep) {
      maxOut = normMode === 'feynman' ? 1200 : 2048;
    } else {
      maxOut = normMode === 'feynman' ? 700 : 1024;
    }

    const { text: rawReply, usage } = await callLLMDirectWithUsage({
      protocol: cfg.protocol,
      base_url: cfg.base_url,
      api_key: cfg.api_key,
      model: cfg.model,
      system_prompt: systemPrompt,
      messages: compactChatHistory(payload.messages, isDeep ? 14 : 8),
      max_tokens: maxOut,
      system_static_prefix: staticPrefix,
      system_dynamic_suffix: dynamicSuffix,
      token_budget: tokenBudget,
    });
    usage.budget_mode = tokenBudget;

    const actionsRe = /<copilot_actions>\s*([\s\S]*?)\s*<\/copilot_actions>/gi;
    const matches = Array.from(rawReply.matchAll(actionsRe));
    const cleanReply = rawReply.replace(actionsRe, '').trim();
    const appliedEvals: any[] = [];
    const receipts: string[] = [];

    if (matches.length > 0 && normMode === 'feynman') {
      const parsedEvals: Array<{ sub_point_id: string; result: 'pass' | 'yellow' | 'red' }> = [];
      for (const match of matches) {
        try {
          const parsed = JSON.parse(match[1]);
          if (Array.isArray(parsed?.evals)) {
            for (const ev of parsed.evals) {
              const spid = String(ev?.sub_point_id || '').trim();
              const res = String(ev?.result || '').trim();
              if (spid && (res === 'pass' || res === 'yellow' || res === 'red')) {
                parsedEvals.push({ sub_point_id: spid, result: res });
              }
            }
          }
        } catch {
          // ignore malformed action json
        }
      }
      if (parsedEvals.length > 0) {
        const mastery = await kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore());
        let shouldResolve = false;
        for (const ev of parsedEvals) {
          const oldStatus = mastery.sub_points[ev.sub_point_id]?.status || 'unlearned';
          const updated = applyFeynmanEval(mastery.sub_points[ev.sub_point_id], ev.sub_point_id, ev.result);
          mastery.sub_points[ev.sub_point_id] = updated;
          appliedEvals.push({
            sub_point_id: ev.sub_point_id,
            old_status: oldStatus,
            new_status: updated.status,
          });
          receipts.push(
            `节点 \`${ev.sub_point_id}\`: ${oldStatus} → ${updated.status} (FSRS ${updated.fsrs.next_review})`
          );
          if (ev.result === 'pass') shouldResolve = true;
        }
        mastery.updated_at = nowIso();
        await kvSet('mastery_state', mastery);
        if (shouldResolve) {
          const curPending = await kvGet<PendingSession>('pending_session', defaultPending());
          if (curPending.status === 'pending') {
            await kvSet('pending_session', {
              ...curPending,
              status: 'resolved',
              updated_at: nowIso(),
            });
          }
        }
      }
    }

    return {
      needs_config: false,
      reply: cleanReply,
      model: cfg.model,
      slice_sources: sliceSources,
      actions_applied: { evals: appliedEvals, notes: [], receipts },
      usage,
    };
  },

  async patchNode(
    subPointId: string,
    payload: {
      action: 'ignore_false_positive' | 'mark_mastered' | 'reset' | 'save_anchor';
      chapter_id?: string;
      title?: string;
      body?: string;
      type?: NoteCardType;
      images?: ChatImageAttachment[];
    }
  ): Promise<{ ok: boolean; note?: NoteCard }> {
    if (payload.action === 'save_anchor') {
      const created = await localEngine.createNote({
        chapter_id: payload.chapter_id || 'co_03_cache',
        sub_point_id: subPointId,
        type: payload.type || 'feynman_anchor',
        title: payload.title || NOTE_TYPE_LABELS[payload.type || 'feynman_anchor'],
        body: payload.body || '',
        source: 'user_manual',
        images: payload.images,
      });
      return { ok: true, note: created.note };
    }
    const mastery = await kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore());
    mastery.sub_points[subPointId] = applyManualOverride(mastery.sub_points[subPointId], subPointId, payload.action);
    mastery.updated_at = nowIso();
    await kvSet('mastery_state', mastery);
    return { ok: true };
  },

  async getNotes(chapter = '', type = ''): Promise<{ notes: NoteCard[] }> {
    const all = await kvGet<NoteCard[]>('notes', []);
    const filtered = all
      .filter((n) => (!chapter || n.chapter_id === chapter) && (!type || n.type === type))
      .map((n) => {
        const validImages = Array.isArray(n.images)
          ? n.images.filter((im) => Boolean(im && typeof im.data_url === 'string' && im.data_url.trim())).slice(0, 4)
          : [];
        return {
          ...n,
          type_label: NOTE_TYPE_LABELS[n.type] || n.type_label || '笔记',
          title: stripNoteTitlePrefix(n.title) || NOTE_TYPE_LABELS[n.type] || n.type_label || '笔记',
          images: validImages,
        };
      });
    filtered.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    return { notes: filtered };
  },

  async createNote(payload: {
    chapter_id: string;
    sub_point_id?: string;
    type: NoteCardType;
    title: string;
    body: string;
    source?: string;
    images?: ChatImageAttachment[];
  }): Promise<{ ok: boolean; note: NoteCard }> {
    const all = await kvGet<NoteCard[]>('notes', []);
    const label = NOTE_TYPE_LABELS[payload.type] || '一句话总结';
    const cleanImages = Array.isArray(payload.images)
      ? payload.images.filter((im) => Boolean(im && typeof im.data_url === 'string' && im.data_url.trim())).slice(0, 4)
      : [];
    const note: NoteCard = {
      note_id: `note_${Math.random().toString(16).slice(2, 10)}`,
      chapter_id: payload.chapter_id || 'general',
      type: payload.type,
      type_label: label,
      sub_point_id: payload.sub_point_id || '',
      source: payload.source || 'user_manual',
      created_at: nowIso(),
      title: stripNoteTitlePrefix(payload.title) || label,
      body: (payload.body || '').trim(),
      ...(cleanImages.length > 0 ? { images: cleanImages } : {}),
    };
    await kvSet('notes', [note, ...all]);
    return { ok: true, note };
  },

  async updateNote(
    noteId: string,
    payload: { title?: string; body?: string; type?: NoteCardType; images?: ChatImageAttachment[] }
  ): Promise<{ ok: boolean; note: NoteCard }> {
    const all = await kvGet<NoteCard[]>('notes', []);
    let updated: NoteCard | null = null;
    const next = all.map((n) => {
      if (n.note_id !== noteId) return n;
      const ntype = payload.type || n.type;
      const label = NOTE_TYPE_LABELS[ntype] || n.type_label || '笔记';
      const nextTitle =
        payload.title !== undefined
          ? stripNoteTitlePrefix(payload.title) || label
          : stripNoteTitlePrefix(n.title) || label;
      const nextImages =
        payload.images !== undefined
          ? payload.images.filter((im) => Boolean(im && typeof im.data_url === 'string' && im.data_url.trim())).slice(0, 4)
          : n.images;
      updated = {
        ...n,
        title: nextTitle,
        body: payload.body !== undefined ? payload.body.trim() : n.body,
        type: ntype,
        type_label: label,
        ...(nextImages && nextImages.length > 0 ? { images: nextImages } : { images: [] }),
      };
      return updated;
    });
    if (!updated) throw new Error(`未找到短卡: ${noteId}`);
    await kvSet('notes', next);
    return { ok: true, note: updated };
  },

  async deleteNote(noteId: string): Promise<{ ok: boolean; deleted: string }> {
    const all = await kvGet<NoteCard[]>('notes', []);
    await kvSet(
      'notes',
      all.filter((n) => n.note_id !== noteId)
    );
    return { ok: true, deleted: noteId };
  },

  async exportBackup(): Promise<BackupPackage> {
    const [mastery, wrongQ, notes] = await Promise.all([
      kvGet<MasteryStateStore>('mastery_state', defaultMasteryStore()),
      kvGet<WrongQuestionsStore>('wrong_questions', defaultWrongStore()),
      kvGet<NoteCard[]>('notes', []),
    ]);
    return {
      schema_version: '1.0.0',
      exported_at: nowIso(),
      source: 'standalone_pwa',
      mastery_state: mastery,
      wrong_questions: wrongQ,
      notes,
    };
  },

  async importBackup(pkg: BackupPackage): Promise<{ ok: boolean; imported_sub_points: number; imported_notes: number }> {
    if (!pkg || typeof pkg !== 'object') throw new Error('无效的备份 JSON 文件');
    let spCount = 0;
    let noteCount = 0;
    if (pkg.mastery_state && typeof pkg.mastery_state === 'object') {
      await kvSet('mastery_state', pkg.mastery_state);
      spCount = Object.keys(pkg.mastery_state.sub_points || {}).length;
    }
    if (pkg.wrong_questions && typeof pkg.wrong_questions === 'object') {
      await kvSet('wrong_questions', pkg.wrong_questions);
    }
    if (Array.isArray(pkg.notes)) {
      await kvSet('notes', pkg.notes);
      noteCount = pkg.notes.length;
    }
    return { ok: true, imported_sub_points: spCount, imported_notes: noteCount };
  },
};
