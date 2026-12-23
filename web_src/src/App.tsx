import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BookMarked,
  Clock,
  Cloud,
  Cpu,
  HardDrive,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Smartphone,
} from 'lucide-react';
import { api } from './api';
import { BriefingView } from './components/BriefingView';
import { CopilotDock } from './components/CopilotDock';
import { Galaxy3D } from './components/Galaxy3D';
import { NotesHandbookView } from './components/NotesHandbookView';
import { QuizView } from './components/QuizView';
import { ResultWallView } from './components/ResultWallView';
import { SyncModal } from './components/SyncModal';
import {
  type BackupMeta,
  buildNotesMarkdown,
  checkRemoteNewer,
  clearLocalDirectory,
  loadBackupMeta,
  loadCloudSyncConfig,
  markBackupFresh,
  needsBackupReminder,
  pickLocalDirectory,
  pullBackupFromCloud,
  pushBackupToCloud,
  recordProgressMutation,
  requestPersistentStorage,
  restoreSavedDirHandle,
  saveCloudSyncConfig,
  writeBackupToLocalDirectory,
} from './syncEngine';
import type {
  BackupPackage,
  ChapterQuizPayload,
  ChatImageAttachment,
  CloudSyncConfig,
  DashboardPayload,
  NoteCard,
  NoteCardType,
  PendingSession,
  PinnedQuestion,
  QuizSubmitResponse,
  RuntimeMode,
  SubPointItem,
} from './types';

type ActiveView = 'galaxy' | 'briefing' | 'quiz' | 'result' | 'notes';

export default function App() {
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [notes, setNotes] = useState<NoteCard[]>([]);
  const [view, setView] = useState<ActiveView>('galaxy');
  const [notesFocusChapter, setNotesFocusChapter] = useState<string>('');
  const [chapterQuiz, setChapterQuiz] = useState<ChapterQuizPayload | null>(null);
  const [quizReviewMode, setQuizReviewMode] = useState(false);
  const [submitResult, setSubmitResult] = useState<QuizSubmitResponse | null>(null);
  const [wakePrompt, setWakePrompt] = useState('');
  const [dockOpen, setDockOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('local_server');
  const [showSyncModal, setShowSyncModal] = useState(false);
  const [storagePersisted, setStoragePersisted] = useState(false);
  const [syncCfg, setSyncCfg] = useState<CloudSyncConfig>(() => loadCloudSyncConfig());
  const [backupMeta, setBackupMeta] = useState<BackupMeta>(() => loadBackupMeta());
  const [syncing, setSyncing] = useState(false);
  const [remoteNewerAt, setRemoteNewerAt] = useState<string | null>(null);
  const [boundDirName, setBoundDirName] = useState<string | null>(null);
  const [installPromptEvent, setInstallPromptEvent] = useState<any>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoSyncTimerRef = useRef<number | null>(null);

  useEffect(() => {
    // Layer 1: request OS-level persistent storage lock + restore desktop dir handle + check cloud updates
    requestPersistentStorage().then((r) => setStoragePersisted(r.persisted));
    restoreSavedDirHandle().then((name) => {
      if (name) setBoundDirName(name);
    });
    const curSync = loadCloudSyncConfig();
    if (curSync.enabled) {
      checkRemoteNewer(curSync).then((ts) => {
        if (ts) setRemoteNewerAt(ts);
      });
    }
  }, []);

  useEffect(() => {
    const standalone =
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true;
    setIsStandalone(standalone);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const onInstalled = () => {
      setIsStandalone(true);
      setInstallPromptEvent(null);
      showToast('已安装到主屏幕！以后点桌面图标即可离线全屏启动');
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallApp = async () => {
    if (installPromptEvent) {
      installPromptEvent.prompt();
      const res = await installPromptEvent.userChoice.catch(() => null);
      if (res?.outcome === 'accepted') {
        setInstallPromptEvent(null);
      }
    } else {
      setShowInstallGuide((v) => !v);
    }
  };

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 2600);
  };

  const refreshAll = useCallback(async () => {
    const mode = await api.getRuntimeMode();
    setRuntimeMode(mode);
    const [d, n] = await Promise.all([api.getDashboard(), api.getNotes()]);
    setDashboard(d);
    setNotes(n.notes);
    setLoading(false);
  }, []);

  const triggerDownload = (filename: string, text: string, mime: string) => {
    const blob = new Blob([text], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const scheduleAutoSync = useCallback(() => {
    const nextMeta = recordProgressMutation();
    setBackupMeta(nextMeta);
    if (autoSyncTimerRef.current) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(async () => {
      try {
        const pkg = await api.exportBackup();
        // Layer 3: Desktop local folder silent write (if bound & already permitted)
        const wroteLocal = await writeBackupToLocalDirectory(pkg, false);
        if (wroteLocal) {
          setBackupMeta(loadBackupMeta());
        }
        // Layer 2: Cloud private repo silent push (if enabled & auto_push on)
        const cfg = loadCloudSyncConfig();
        if (cfg.enabled && cfg.auto_push && cfg.owner && cfg.repo && cfg.token) {
          setSyncing(true);
          try {
            await pushBackupToCloud(cfg, pkg);
            setSyncCfg(loadCloudSyncConfig());
            setBackupMeta(loadBackupMeta());
            setRemoteNewerAt(null);
          } catch (err: any) {
            const failed: CloudSyncConfig = { ...cfg, last_error: err?.message || '网络异常' };
            saveCloudSyncConfig(failed);
            setSyncCfg(failed);
          } finally {
            setSyncing(false);
          }
        }
      } catch {
        // ignore silent background sync errors
      }
    }, 2000);
  }, []);

  const handleSaveSyncConfig = (next: CloudSyncConfig) => {
    saveCloudSyncConfig(next);
    setSyncCfg(next);
    if (next.enabled) {
      showToast(`已启用 ${next.provider === 'gitee' ? 'Gitee' : 'GitHub'} 私有仓库自动同步`);
    }
  };

  const handlePushCloud = async (cfgOverride: CloudSyncConfig) => {
    setSyncing(true);
    try {
      const pkg = await api.exportBackup();
      await pushBackupToCloud(cfgOverride, pkg);
      setSyncCfg(loadCloudSyncConfig());
      setBackupMeta(loadBackupMeta());
      setRemoteNewerAt(null);
      showToast(`已成功推送到 ${cfgOverride.provider === 'gitee' ? 'Gitee' : 'GitHub'} 私有仓库`);
    } catch (err: any) {
      const failed: CloudSyncConfig = { ...cfgOverride, last_error: err?.message || '推送失败' };
      saveCloudSyncConfig(failed);
      setSyncCfg(failed);
      showToast(`推送失败：${err.message}`);
    } finally {
      setSyncing(false);
    }
  };

  const handlePullCloud = async (cfgOverride: CloudSyncConfig) => {
    setSyncing(true);
    try {
      const pkg = await pullBackupFromCloud(cfgOverride);
      const res = await api.importBackup(pkg);
      await refreshAll();
      setSyncCfg(loadCloudSyncConfig());
      setBackupMeta(loadBackupMeta());
      setRemoteNewerAt(null);
      showToast(`已从云端恢复 ${res.imported_sub_points} 个节点进度与 ${res.imported_notes} 张短卡`);
    } catch (err: any) {
      showToast(`拉取失败：${err.message}`);
    } finally {
      setSyncing(false);
    }
  };

  const handleBindLocalDir = async () => {
    try {
      const name = await pickLocalDirectory();
      setBoundDirName(name);
      const pkg = await api.exportBackup();
      const ok = await writeBackupToLocalDirectory(pkg, true);
      if (ok) {
        setBackupMeta(loadBackupMeta());
        showToast(`已绑定本机目录「${name}」并完成首次写入`);
      }
    } catch (err: any) {
      if (err?.name !== 'AbortError') showToast(`绑定失败：${err.message}`);
    }
  };

  const handleWriteLocalDirNow = async () => {
    try {
      const pkg = await api.exportBackup();
      const ok = await writeBackupToLocalDirectory(pkg, true);
      if (ok) {
        setBackupMeta(loadBackupMeta());
        showToast('已将最新进度与短卡写入本机目录');
      } else {
        showToast('未获得目录写入权限，请重新绑定');
      }
    } catch (err: any) {
      showToast(`写入失败：${err.message}`);
    }
  };

  const handleClearLocalDir = async () => {
    await clearLocalDirectory();
    setBoundDirName(null);
    showToast('已解绑本机目录');
  };

  const handleExportJson = async () => {
    try {
      const pkg = await api.exportBackup();
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      triggerDownload(`408-progress-${stamp}.json`, JSON.stringify(pkg, null, 2), 'application/json');
      setBackupMeta(markBackupFresh());
      setShowSyncModal(false);
      showToast('已导出本地进度备份包（支持电脑与平板互通）');
    } catch (err: any) {
      showToast(`导出失败：${err.message}`);
    }
  };

  const handleExportMarkdown = async () => {
    try {
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      let exportNotes = notes;
      if (runtimeMode === 'local_server' && notes.some((n) => n.images && n.images.length > 0)) {
        try {
          const pkg = await api.exportBackup();
          if (Array.isArray(pkg.notes)) exportNotes = pkg.notes;
        } catch {
          // fall back to current notes state
        }
      }
      triggerDownload(`408-feynman-notes-${stamp}.md`, buildNotesMarkdown(exportNotes), 'text/markdown;charset=utf-8');
      setShowSyncModal(false);
      showToast('已导出 Obsidian 兼容 Markdown 短卡集');
    } catch (err: any) {
      showToast(`导出失败：${err?.message || '未知错误'}`);
    }
  };

  const handleImportJsonFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      const pkg = JSON.parse(text) as BackupPackage;
      const res = await api.importBackup(pkg);
      await refreshAll();
      setBackupMeta(markBackupFresh());
      setShowSyncModal(false);
      showToast(`已导入 ${res.imported_sub_points} 个节点进度与 ${res.imported_notes} 张短卡`);
    } catch (err: any) {
      showToast(`导入失败：${err.message}`);
    }
  };

  useEffect(() => {
    refreshAll().catch((err) => {
      console.error(err);
      setLoading(false);
      showToast(`加载失败：${err.message}`);
    });
  }, [refreshAll]);

  const openChapter = async (chapterId: string) => {
    try {
      const payload = await api.getChapterQuiz(chapterId, 'all');
      setChapterQuiz(payload);
      setView('briefing');
    } catch (err: any) {
      showToast(`打开章节失败：${err.message}`);
    }
  };

  const startQuiz = async (mode: 'all' | 'review', chapterIdOverride?: string, subPointFilter = '') => {
    const targetCh = chapterIdOverride || chapterQuiz?.chapter.id || 'co_03_cache';
    try {
      const payload = await api.getChapterQuiz(targetCh, mode, subPointFilter);
      if (payload.questions.length === 0 && mode === 'review') {
        const fallback = await api.getChapterQuiz(targetCh, 'all', subPointFilter);
        setChapterQuiz(fallback);
        setQuizReviewMode(true);
      } else {
        setChapterQuiz(payload);
        setQuizReviewMode(mode === 'review');
      }
      setView('quiz');
    } catch (err: any) {
      showToast(`加载题库失败：${err.message}`);
    }
  };

  const handleSubmitQuiz = async (
    answers: Array<{ q_id: string; selected: string; guessed: boolean }>
  ) => {
    if (!chapterQuiz) return;
    const res = await api.submitQuiz(chapterQuiz.chapter.id, answers);
    setSubmitResult(res);
    setView('result');
    await refreshAll();
    scheduleAutoSync();
    showToast(`判卷完成：错 ${res.summary.wrong} / 蒙 ${res.summary.guessed_correct}，已更新认知图谱`);
  };

  const syncIntent = async (payload: {
    chapter_id?: string;
    trigger_mode?: 'qa' | 'feynman';
    target_sub_points?: string[];
    pinned_questions?: PinnedQuestion[];
    feynman_draft?: string;
  }) => {
    const res = await api.postFeynmanIntent(payload);
    setWakePrompt(res.wake_prompt);
    setDashboard((prev) => (prev ? { ...prev, pending_session: res.pending_session } : prev));
    return res;
  };

  const handlePinQuestion = async (q: PinnedQuestion) => {
    if (!dashboard) return;
    setDockOpen(true);
    const cur = dashboard.pending_session;
    const exists = cur.pinned_questions.some((x) => x.q_id === q.q_id);
    const nextQs = exists ? cur.pinned_questions : [...cur.pinned_questions, q];
    const nextSps = Array.from(new Set([...cur.target_sub_points, q.sub_point_id]));
    await syncIntent({
      chapter_id:
        (view === 'result' ? submitResult?.chapter_id : chapterQuiz?.chapter.id) ||
        cur.chapter_id ||
        'co_03_cache',
      trigger_mode: 'qa',
      target_sub_points: nextSps,
      pinned_questions: nextQs,
      feynman_draft: '',
    });
    showToast('已挂入右侧「答疑复盘」');
  };

  const handlePinSubPoint = async (sp: SubPointItem) => {
    if (!dashboard) return;
    setDockOpen(true);
    await syncIntent({
      chapter_id: sp.chapter_id,
      trigger_mode: 'feynman',
      target_sub_points: [sp.id],
      pinned_questions: [],
      feynman_draft: '',
    });
    showToast(`已选中「${sp.name}」进入「费曼检验」`);
  };

  const handlePinSubPointById = async (spId: string) => {
    if (!dashboard) return;
    for (const ch of dashboard.chapters) {
      const sp = ch.sub_points.find((s) => s.id === spId);
      if (sp) {
        await handlePinSubPoint(sp);
        return;
      }
    }
  };

  const handleDropItem = (
    item: { kind: 'question'; question: PinnedQuestion } | { kind: 'sub_point'; sub_point: SubPointItem }
  ) => {
    if (item.kind === 'question') handlePinQuestion(item.question);
    else if (item.kind === 'sub_point') handlePinSubPoint(item.sub_point);
  };

  const handleQuickOverride = async (
    spId: string,
    action: 'ignore_false_positive' | 'mark_mastered'
  ) => {
    await api.patchNode(spId, { action });
    await refreshAll();
    scheduleAutoSync();
    showToast(action === 'ignore_false_positive' ? '已忽略误判（恢复浅绿）' : '已手动标记为深绿攻克');
  };

  const handleTriggerFeynman = async (spId: string) => {
    setDockOpen(true);
    await syncIntent({
      chapter_id: submitResult?.chapter_id || chapterQuiz?.chapter.id || dashboard?.pending_session?.chapter_id || 'co_03_cache',
      trigger_mode: 'feynman',
      target_sub_points: [spId],
      pinned_questions: [],
      feynman_draft: '',
    });
    showToast('已就绪「费曼检验」，可随时开始 60 秒闭卷口述');
  };

  const handleSaveAnchor = async (
    spId: string,
    title: string,
    body: string,
    images?: ChatImageAttachment[]
  ) => {
    await api.patchNode(spId, {
      action: 'save_anchor',
      chapter_id: submitResult?.chapter_id || chapterQuiz?.chapter.id || 'co_03_cache',
      title,
      body,
      type: 'feynman_anchor',
      ...(images && images.length > 0 ? { images } : {}),
    });
    await refreshAll();
    scheduleAutoSync();
    showToast('笔记已保存');
  };

  const handleCreateNote = async (payload: {
    chapter_id: string;
    sub_point_id?: string;
    type: NoteCardType;
    title: string;
    body: string;
    images?: ChatImageAttachment[];
  }) => {
    await api.createNote(payload);
    await refreshAll();
    scheduleAutoSync();
    showToast('笔记已保存');
  };

  const handleOpenNotesHandbook = (chapterId = '') => {
    setNotesFocusChapter(chapterId);
    setView('notes');
  };

  const handleUpdateNote = async (
    noteId: string,
    patch: string | { title?: string; body?: string; type?: NoteCardType; images?: ChatImageAttachment[] }
  ) => {
    await api.updateNote(noteId, typeof patch === 'string' ? { body: patch } : patch);
    await refreshAll();
    scheduleAutoSync();
    showToast('笔记已更新');
  };

  const handleDeleteNote = async (noteId: string) => {
    await api.deleteNote(noteId);
    await refreshAll();
    scheduleAutoSync();
    showToast('笔记已删除');
  };

  if (loading || !dashboard) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#f4f1ea] text-sm text-[#7a7067]">
        正在载入 408 三维认知星图与本地 FSRS 状态...
      </div>
    );
  }

  const sc = dashboard.summary.status_counts;
  const pending: PendingSession = dashboard.pending_session;
  const activeChapterId =
    view === 'result'
      ? submitResult?.chapter_id || chapterQuiz?.chapter.id || pending.chapter_id || ''
      : view === 'briefing' || view === 'quiz'
      ? chapterQuiz?.chapter.id || pending.chapter_id || ''
      : pending.chapter_id || (view === 'notes' ? notesFocusChapter : '') || '';
  const backupReminder = needsBackupReminder(syncCfg, backupMeta);
  const subPointNames: Record<string, string> = {};
  for (const ch of dashboard.chapters) {
    for (const sp of ch.sub_points) {
      subPointNames[sp.id] = sp.name;
    }
  }

  return (
    <div className="print-unclip flex h-screen flex-col overflow-hidden bg-[#f4f1ea] text-[#2b2523] print:block print:h-auto print:overflow-visible print:bg-white">
      {/* Top Quiet Obsidian Header */}
      <header className="no-print flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#ddd6cc] bg-[#ece7e1] px-4 py-2">
        <div className="flex items-center gap-3">
          <button
            onClick={() => setView('galaxy')}
            className="flex items-center gap-2 text-left hover:opacity-85"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#7e4b8e] text-white shadow-xs">
              <Cpu className="h-4 w-4" />
            </div>
            <div>
              <div className="text-xs font-bold tracking-wide text-[#2b2523]">408 STUDY COPILOT</div>
              <div className="text-[10px] text-[#7a7067]">
                Local-First 认知图谱 ·{' '}
                {runtimeMode === 'standalone_pwa'
                  ? '离线独立态（免配置）'
                  : dashboard.summary.raw_textbook_ready
                  ? '满血本地原书态'
                  : '开箱内置补丁态'}
              </div>
            </div>
          </button>

          {/* Compact Five-State Pills */}
          <div className="hidden items-center gap-1.5 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1 text-[11px] lg:flex">
            <span className="text-[#c8373b] font-semibold">红 {sc.red}</span>
            <span className="text-[#d6cfc5]">·</span>
            <span className="text-[#c27803] font-semibold">黄 {sc.yellow}</span>
            <span className="text-[#d6cfc5]">·</span>
            <span className="text-[#2f8f63] font-semibold">浅绿 {sc.light_green}</span>
            <span className="text-[#d6cfc5]">·</span>
            <span className="text-[#0f6649] font-semibold">深绿 {sc.dark_green}</span>
            <span className="text-[#d6cfc5]">/</span>
            <span className="text-[#7a7067]">{dashboard.summary.total_sub_points} 微考点</span>
          </div>
        </div>

        {/* Plain-Chinese Spaced Repetition Reminder Strip */}
        <div className="flex items-center gap-2">
          {dashboard.due_queue.length > 0 ? (
            <div
              className="flex items-center gap-1.5 rounded-xl border border-[#eab5b7] bg-[#fce8e8] px-2.5 py-1 text-xs"
              title="按遗忘曲线自动到期提醒的错题与薄弱考点"
            >
              <Clock className="h-3.5 w-3.5 text-[#c8373b]" />
              <span className="text-[#9f1d24] font-medium">
                今日待复习 ({dashboard.due_queue.length})
              </span>
              <button
                onClick={() => {
                  const top = dashboard.due_queue[0];
                  startQuiz('review', top.chapter_id, top.sub_point_id);
                }}
                className="ml-1 rounded-lg bg-[#c8373b] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#ad2c30]"
              >
                去复习：{dashboard.due_queue[0].sub_point_name}
              </button>
            </div>
          ) : (
            <div
              className="hidden items-center gap-1.5 rounded-xl border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1 text-[11px] text-[#6f665e] md:flex"
              title="系统会根据遗忘曲线自动排入错题复习，当前没有到期任务"
            >
              <Clock className="h-3 w-3 text-[#2f8f63]" />
              今日暂无待复习 · 可选章节刷题
            </div>
          )}

          {!isStandalone && runtimeMode === 'standalone_pwa' && (
            <div className="relative">
              <button
                onClick={handleInstallApp}
                className="inline-flex items-center gap-1 rounded-lg border border-[#caa9d6] bg-[#f3eaf6] px-2.5 py-1.5 text-xs font-medium text-[#6d3b7d] hover:bg-[#eadbf0] transition"
                title="安装到平板主屏幕，变身独立全屏离线 App"
              >
                <Smartphone className="h-3.5 w-3.5" />
                <span>安装到桌面</span>
              </button>
              {showInstallGuide && (
                <>
                  <div className="fixed inset-0 z-30" onClick={() => setShowInstallGuide(false)} />
                  <div className="absolute right-0 top-10 z-40 w-72 space-y-2 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] p-3 text-xs leading-relaxed text-[#4c443d] shadow-lg">
                    <div className="font-semibold text-[#2b2523]">添加到平板桌面（3 秒变身离线 App）</div>
                    <div>
                      <strong className="text-[#6d3b7d]">安卓 Edge / Chrome：</strong>
                      点右上角「<strong>≡</strong>」或「<strong>⋮</strong>」菜单 → 选「<strong>添加到手机 / 安装应用</strong>」即可。（小米/华为若桌面上没出现图标，请到系统设置给浏览器开启「桌面快捷方式」权限）
                    </div>
                    <div>
                      <strong className="text-[#6d3b7d]">iPad Safari：</strong>
                      点右上角「<strong>分享图标 ↑</strong>」→ 向下滑选「<strong>添加到主屏幕</strong>」。
                    </div>
                  </div>
                </>
              )}
            </div>
          )}

          <div className="relative">
            <button
              onClick={() => setShowSyncModal(true)}
              className={`relative inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition ${
                showSyncModal
                  ? 'border-[#7e4b8e] bg-[#f3eaf6] text-[#6d3b7d]'
                  : syncCfg.enabled && !syncCfg.last_error
                  ? 'border-[#aed9c5] bg-[#eef8f3] text-[#1d6444] hover:bg-[#e1f3ea]'
                  : 'border-[#dad3c8] bg-[#faf8f4] text-[#4f4740] hover:bg-[#e4ddd4]'
              }`}
              title="长周期防丢与多端同步（Gitee / GitHub 私有仓库 + 本地目录 + JSON/MD 备份）"
            >
              {syncCfg.enabled ? <Cloud className="h-3.5 w-3.5" /> : <HardDrive className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">
                {syncing ? '同步中...' : syncCfg.enabled ? '云同步' : '备份同步'}
              </span>
              {(backupReminder.needed || remoteNewerAt || syncCfg.last_error) && (
                <span
                  className={`absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-[#ece7e1] ${
                    syncCfg.last_error ? 'bg-[#c8373b]' : remoteNewerAt ? 'bg-[#7e4b8e]' : 'bg-[#c27803]'
                  }`}
                />
              )}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              onChange={handleImportJsonFile}
              className="hidden"
            />
          </div>

          <button
            onClick={() => refreshAll().then(() => showToast('已刷新本地进度状态'))}
            className="rounded-lg border border-[#dad3c8] bg-[#faf8f4] p-1.5 text-[#5c534b] hover:bg-[#e4ddd4]"
            title="从本地存储刷新最新状态"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>

          <button
            onClick={() => handleOpenNotesHandbook('')}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              view === 'notes'
                ? 'border-[#aed9c5] bg-[#e3f4ec] text-[#1d6444]'
                : 'border-[#dad3c8] bg-[#faf8f4] text-[#4f4740] hover:bg-[#e4ddd4]'
            }`}
            title="在左侧主展示区展开完整《408 冲刺笔记手册》"
          >
            <BookMarked className="h-3.5 w-3.5 text-[#2f8f63]" />
            <span className="hidden sm:inline">笔记手册</span>
            <span className="rounded-full bg-[#e6dfd6] px-1.5 text-[10px] text-[#5c534b]">{notes.length}</span>
          </button>

          <button
            onClick={() => setDockOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#4f4740] hover:bg-[#e4ddd4]"
            title="切换右侧外脑助手"
          >
            {dockOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">外脑助手</span>
          </button>
        </div>
      </header>

      {/* Main 3:1 Responsive Split Body */}
      <div className="print-unclip flex min-h-0 flex-1 overflow-hidden print:block print:h-auto print:overflow-visible">
        {/* Left 3/4 Primary Workspace */}
        <main className="min-w-0 flex-[3] overflow-y-auto bg-[#f4f1ea] print:h-auto print:overflow-visible print:bg-white">
          {view === 'galaxy' && (
            <Galaxy3D
              subjects={dashboard.subjects}
              chapters={dashboard.chapters}
              crossEdges={dashboard.cross_edges}
              onOpenChapter={(chId) => openChapter(chId)}
              onOpenNotes={(chId) => handleOpenNotesHandbook(chId || '')}
              onPinSubPoint={handlePinSubPoint}
              onQuickOverride={handleQuickOverride}
            />
          )}

          {view === 'notes' && (
            <NotesHandbookView
              key={notesFocusChapter || '_all'}
              subjects={dashboard.subjects}
              chapters={dashboard.chapters}
              notes={notes}
              initialChapterId={notesFocusChapter}
              onBack={() => setView('galaxy')}
              onOpenChapter={(chId) => openChapter(chId)}
              onCreateNote={handleCreateNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
              onExportMarkdown={handleExportMarkdown}
            />
          )}

          {view === 'briefing' && chapterQuiz && (
            <BriefingView
              data={chapterQuiz}
              onBack={() => setView('galaxy')}
              onStartQuiz={(mode) => startQuiz(mode)}
              onJumpChapter={(cid) => openChapter(cid)}
              onPinSubPointId={handlePinSubPointById}
            />
          )}

          {view === 'quiz' && chapterQuiz && (
            <QuizView
              data={chapterQuiz}
              reviewMode={quizReviewMode}
              onExit={() => setView('briefing')}
              onSubmit={handleSubmitQuiz}
              onPinQuestion={handlePinQuestion}
            />
          )}

          {view === 'result' && submitResult && (
            <ResultWallView
              result={submitResult}
              onBackToGalaxy={() => setView('galaxy')}
              onRetryBlind={() => startQuiz('review', submitResult.chapter_id)}
              onTriggerFeynman={handleTriggerFeynman}
              onPinQuestion={handlePinQuestion}
              onSaveAnchor={handleSaveAnchor}
            />
          )}
        </main>

        {/* Right 1/4 Copilot Handoff & 60s Feynman Dock (slide-over drawer on portrait tablet <1024px) */}
        {dockOpen && (
          <>
            <div
              className="no-print fixed inset-0 z-30 bg-[#2b2523]/25 backdrop-blur-[1px] lg:hidden"
              onClick={() => setDockOpen(false)}
            />
            <div className="no-print fixed inset-y-0 right-0 z-40 w-[min(92vw,390px)] shadow-2xl lg:static lg:z-auto lg:w-[330px] lg:min-w-[310px] lg:max-w-[400px] lg:flex-[1] lg:shrink-0 lg:shadow-none">
              <CopilotDock
                pending={pending}
                wakePrompt={wakePrompt}
                notes={notes}
                activeChapterId={activeChapterId}
                subPointNames={subPointNames}
                runtimeMode={runtimeMode}
                onOpenHandbook={() => handleOpenNotesHandbook('')}
                onSyncIntent={syncIntent}
                onDropItem={handleDropItem}
                onCreateNote={handleCreateNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onStateMutated={async () => {
                  await refreshAll();
                  scheduleAutoSync();
                }}
              />
            </div>
          </>
        )}
      </div>

      {/* 4-Layer Durability & Cloud Sync Modal */}
      <SyncModal
        open={showSyncModal}
        onClose={() => setShowSyncModal(false)}
        storagePersisted={storagePersisted}
        syncCfg={syncCfg}
        backupMeta={backupMeta}
        syncing={syncing}
        remoteNewerAt={remoteNewerAt}
        boundDirName={boundDirName}
        onSaveSyncConfig={handleSaveSyncConfig}
        onPushCloud={handlePushCloud}
        onPullCloud={handlePullCloud}
        onExportJson={handleExportJson}
        onImportJsonClick={() => fileInputRef.current?.click()}
        onExportMarkdown={handleExportMarkdown}
        onBindLocalDir={handleBindLocalDir}
        onWriteLocalDirNow={handleWriteLocalDirNow}
        onClearLocalDir={handleClearLocalDir}
      />

      {/* Quiet Obsidian Floating Toast */}
      {toast && (
        <div className="no-print pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[#d6bddf] bg-[#faf8f4] px-4 py-2 text-xs font-medium text-[#2b2523] shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
