import { localEngine } from './localEngine';
import type {
  BackupPackage,
  ChapterQuizPayload,
  ChatImageAttachment,
  DashboardPayload,
  LegacyChatMode,
  LLMConfigPublic,
  LLMModelsResult,
  LLMProtocol,
  LLMTestResult,
  NoteCard,
  NoteCardType,
  PendingSession,
  PinnedQuestion,
  QuizSubmitResponse,
  RuntimeMode,
  TokenBudgetMode,
  TokenUsageInfo,
} from './types';

let detectedMode: RuntimeMode | null = null;
let detectPromise: Promise<RuntimeMode> | null = null;

async function detectRuntimeMode(): Promise<RuntimeMode> {
  if (detectedMode) return detectedMode;
  if (!detectPromise) {
    detectPromise = (async () => {
      const ctrl = new AbortController();
      const timer = window.setTimeout(() => ctrl.abort(), 1200);
      try {
        const res = await fetch('./api/llm/config', {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: ctrl.signal,
        });
        const ct = res.headers.get('content-type') || '';
        if (res.ok && ct.includes('application/json')) {
          detectedMode = 'local_server';
          return 'local_server';
        }
      } catch {
        // Static hosting (GitHub Pages / Cloudflare Pages) or offline PWA
      } finally {
        window.clearTimeout(timer);
      }
      detectedMode = 'standalone_pwa';
      return 'standalone_pwa';
    })();
  }
  return detectPromise;
}

async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
    ...init,
  });
  if (!res.ok) {
    let msg = `HTTP ${res.status}`;
    try {
      const err = await res.json();
      if (err?.error) msg = err.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  return res.json() as Promise<T>;
}

export const api = {
  async getRuntimeMode(): Promise<RuntimeMode> {
    return detectRuntimeMode();
  },

  async getDashboard(): Promise<DashboardPayload> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.getDashboard();
    }
    return apiFetch('./api/dashboard');
  },

  async getChapterQuiz(chapterId: string, mode: 'all' | 'review' = 'all', subPoint = ''): Promise<ChapterQuizPayload> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.getChapterQuiz(chapterId, mode, subPoint);
    }
    const params = new URLSearchParams({ mode });
    if (subPoint) params.set('sub_point', subPoint);
    return apiFetch(`./api/chapter/${encodeURIComponent(chapterId)}/quiz?${params.toString()}`);
  },

  async submitQuiz(
    chapterId: string,
    answers: Array<{ q_id: string; selected: string; guessed: boolean }>
  ): Promise<QuizSubmitResponse> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.submitQuiz(chapterId, answers);
    }
    return apiFetch('./api/quiz/submit', {
      method: 'POST',
      body: JSON.stringify({ chapter_id: chapterId, answers }),
    });
  },

  async postFeynmanIntent(payload: {
    chapter_id?: string;
    trigger_mode?: LegacyChatMode;
    target_sub_points?: string[];
    pinned_questions?: PinnedQuestion[];
    feynman_draft?: string;
  }): Promise<{ pending_session: PendingSession; wake_prompt: string; full_prompt?: string }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.postFeynmanIntent(payload);
    }
    return apiFetch('./api/feynman/intent', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async getLLMConfig(): Promise<LLMConfigPublic> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.getLLMConfig();
    }
    return apiFetch('./api/llm/config');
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
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.saveLLMConfig(payload);
    }
    return apiFetch('./api/llm/config', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async testLLMConnection(payload: {
    protocol?: LLMProtocol;
    base_url?: string;
    model?: string;
    api_key?: string;
    proxy_url?: string;
  }): Promise<LLMTestResult> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.testLLMConnection(payload);
    }
    return apiFetch('./api/llm/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async fetchLLMModels(payload: {
    protocol?: LLMProtocol;
    base_url?: string;
    api_key?: string;
    proxy_url?: string;
  }): Promise<LLMModelsResult> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.fetchLLMModels(payload);
    }
    return apiFetch('./api/llm/models', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async sendChat(payload: {
    chapter_id: string;
    trigger_mode: LegacyChatMode;
    target_sub_points: string[];
    pinned_questions: PinnedQuestion[];
    messages: Array<{ role: 'user' | 'assistant'; content: string; images?: ChatImageAttachment[] }>;
    token_budget?: TokenBudgetMode;
  }): Promise<{
    needs_config: boolean;
    reply: string;
    model?: string;
    slice_sources: Array<{ ref: string; source_mode: string; title: string; lines: string }>;
    actions_applied: { evals: any[]; notes: NoteCard[]; receipts: string[] };
    usage?: TokenUsageInfo;
  }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.sendChat(payload);
    }
    return apiFetch('./api/chat', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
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
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.patchNode(subPointId, payload);
    }
    return apiFetch(`./api/node/${encodeURIComponent(subPointId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async getNotes(chapter = '', type = ''): Promise<{ notes: NoteCard[] }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.getNotes(chapter, type);
    }
    const params = new URLSearchParams();
    if (chapter) params.set('chapter', chapter);
    if (type) params.set('type', type);
    const qs = params.toString();
    return apiFetch(`./api/notes${qs ? `?${qs}` : ''}`);
  },

  async createNote(payload: {
    chapter_id: string;
    sub_point_id?: string;
    type: NoteCardType;
    title: string;
    body: string;
    images?: ChatImageAttachment[];
  }): Promise<{ ok: boolean; note: NoteCard }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.createNote(payload);
    }
    return apiFetch('./api/notes', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async updateNote(
    noteId: string,
    payload: { title?: string; body?: string; type?: NoteCardType; images?: ChatImageAttachment[] }
  ): Promise<{ ok: boolean; note: NoteCard }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.updateNote(noteId, payload);
    }
    return apiFetch(`./api/notes/${encodeURIComponent(noteId)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    });
  },

  async deleteNote(noteId: string): Promise<{ ok: boolean; deleted: string }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.deleteNote(noteId);
    }
    return apiFetch(`./api/notes/${encodeURIComponent(noteId)}`, {
      method: 'DELETE',
    });
  },

  async exportBackup(): Promise<BackupPackage> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.exportBackup();
    }
    return apiFetch('./api/backup/export');
  },

  async importBackup(pkg: BackupPackage): Promise<{ ok: boolean; imported_sub_points: number; imported_notes: number }> {
    if ((await detectRuntimeMode()) === 'standalone_pwa') {
      return localEngine.importBackup(pkg);
    }
    return apiFetch('./api/backup/import', {
      method: 'POST',
      body: JSON.stringify(pkg),
    });
  },
};
