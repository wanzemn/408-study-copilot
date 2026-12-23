import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clock,
  Cpu,
  Database,
  Download,
  FileText,
  HardDrive,
  PanelRightClose,
  PanelRightOpen,
  RefreshCw,
  Smartphone,
  Upload,
} from 'lucide-react';
import { api } from './api';
import { BriefingView } from './components/BriefingView';
import { CopilotDock } from './components/CopilotDock';
import { Galaxy3D } from './components/Galaxy3D';
import { QuizView } from './components/QuizView';
import { ResultWallView } from './components/ResultWallView';
import type {
  BackupPackage,
  ChapterQuizPayload,
  DashboardPayload,
  NoteCard,
  NoteCardType,
  PendingSession,
  PinnedQuestion,
  QuizSubmitResponse,
  RuntimeMode,
  SubPointItem,
} from './types';

type ActiveView = 'galaxy' | 'briefing' | 'quiz' | 'result';

export default function App() {
  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [notes, setNotes] = useState<NoteCard[]>([]);
  const [view, setView] = useState<ActiveView>('galaxy');
  const [chapterQuiz, setChapterQuiz] = useState<ChapterQuizPayload | null>(null);
  const [quizReviewMode, setQuizReviewMode] = useState(false);
  const [submitResult, setSubmitResult] = useState<QuizSubmitResponse | null>(null);
  const [wakePrompt, setWakePrompt] = useState('');
  const [dockOpen, setDockOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 1024 : true));
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('local_server');
  const [showBackupMenu, setShowBackupMenu] = useState(false);
  const [installPromptEvent, setInstallPromptEvent] = useState<any>(null);
  const [isStandalone, setIsStandalone] = useState(false);
  const [showInstallGuide, setShowInstallGuide] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const handleExportJson = async () => {
    try {
      const pkg = await api.exportBackup();
      const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
      triggerDownload(`408-progress-${stamp}.json`, JSON.stringify(pkg, null, 2), 'application/json');
      setShowBackupMenu(false);
      showToast('已导出本地进度备份包（支持电脑与平板互通）');
    } catch (err: any) {
      showToast(`导出失败：${err.message}`);
    }
  };

  const handleExportMarkdown = () => {
    const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const grouped = new Map<string, NoteCard[]>();
    notes.forEach((n) => {
      const list = grouped.get(n.chapter_id) || [];
      list.push(n);
      grouped.set(n.chapter_id, list);
    });
    const lines: string[] = [
      '# 408 Study Copilot · 个人考前冲刺短卡集',
      '',
      `> 导出日期：${new Date().toISOString().slice(0, 10)} · 共 ${notes.length} 张短卡`,
      '',
    ];
    if (notes.length === 0) {
      lines.push('暂无已沉淀的高价值短卡。');
    } else {
      for (const [chId, list] of grouped.entries()) {
        lines.push(`## ${chId}`, '');
        for (const n of list) {
          lines.push(`### [${n.type_label}] ${n.title}`);
          if (n.sub_point_id) lines.push(`- 微考点：\`${n.sub_point_id}\``);
          lines.push('', n.body, '');
        }
      }
    }
    triggerDownload(`408-feynman-notes-${stamp}.md`, lines.join('\n'), 'text/markdown;charset=utf-8');
    setShowBackupMenu(false);
    showToast('已导出 Obsidian 兼容 Markdown 短卡集');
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
      setShowBackupMenu(false);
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
    showToast(`判卷完成：错 ${res.summary.wrong} / 蒙 ${res.summary.guessed_correct}，已更新 3D 星图`);
  };

  const syncIntent = async (payload: {
    chapter_id?: string;
    trigger_mode?: 'quiz_review' | 'feynman_prep' | 'variant_drill' | 'free_qa';
    target_sub_points?: string[];
    pinned_questions?: PinnedQuestion[];
    feynman_draft?: string;
  }) => {
    const res = await api.postFeynmanIntent(payload);
    setWakePrompt(res.wake_prompt);
    setDashboard((prev) => (prev ? { ...prev, pending_session: res.pending_session } : prev));
  };

  const handlePinQuestion = async (q: PinnedQuestion) => {
    if (!dashboard) return;
    setDockOpen(true);
    const cur = dashboard.pending_session;
    const exists = cur.pinned_questions.some((x) => x.q_id === q.q_id);
    const nextQs = exists ? cur.pinned_questions : [...cur.pinned_questions, q];
    const nextSps = Array.from(new Set([...cur.target_sub_points, q.sub_point_id]));
    await syncIntent({
      chapter_id: chapterQuiz?.chapter.id || cur.chapter_id || 'co_03_cache',
      trigger_mode: cur.trigger_mode || 'quiz_review',
      target_sub_points: nextSps,
      pinned_questions: nextQs,
    });
    showToast(`已将 ${q.q_id} 加入右侧交接舱`);
  };

  const handlePinSubPoint = async (sp: SubPointItem) => {
    if (!dashboard) return;
    setDockOpen(true);
    const cur = dashboard.pending_session;
    const nextSps = Array.from(new Set([...cur.target_sub_points, sp.id]));
    await syncIntent({
      chapter_id: sp.chapter_id,
      trigger_mode: 'feynman_prep',
      target_sub_points: nextSps,
      pinned_questions: cur.pinned_questions,
    });
    showToast(`已将「${sp.name}」送入右侧费曼预备舱`);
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
    showToast(action === 'ignore_false_positive' ? '已忽略误判（恢复浅绿）' : '已手动标记为深绿攻克');
  };

  const handleTriggerFeynman = async (spIds: string[], qs: PinnedQuestion[]) => {
    setDockOpen(true);
    await syncIntent({
      chapter_id: submitResult?.chapter_id || chapterQuiz?.chapter.id || 'co_03_cache',
      trigger_mode: qs.length > 0 ? 'quiz_review' : 'feynman_prep',
      target_sub_points: spIds,
      pinned_questions: qs,
    });
    showToast('交接单已写入右侧费曼舱，可点击复制口令切回 Agent 对话框');
  };

  const handleSaveAnchor = async (spId: string, title: string, body: string) => {
    await api.patchNode(spId, {
      action: 'save_anchor',
      chapter_id: submitResult?.chapter_id || chapterQuiz?.chapter.id || 'co_03_cache',
      title,
      body,
      type: 'feynman_anchor',
    });
    await refreshAll();
    showToast('个人白话锚点已存入本地 feynman_notes/');
  };

  const handleCreateNote = async (payload: {
    chapter_id: string;
    sub_point_id?: string;
    type: NoteCardType;
    title: string;
    body: string;
  }) => {
    await api.createNote(payload);
    await refreshAll();
    showToast('高价值短卡已保存');
  };

  const handleUpdateNote = async (noteId: string, body: string) => {
    await api.updateNote(noteId, { body });
    await refreshAll();
    showToast('短卡已更新');
  };

  const handleDeleteNote = async (noteId: string) => {
    await api.deleteNote(noteId);
    await refreshAll();
    showToast('短卡已删除');
  };

  if (loading || !dashboard) {
    return (
      <div className="flex h-screen items-center justify-center bg-[#f4f1ea] text-sm text-[#7a7067]">
        正在载入 408 三维认知星图与本地 FSRS 状态...
      </div>
    );
  }

  const sc = dashboard.summary.status_counts;
  const activeChapterId = chapterQuiz?.chapter.id || submitResult?.chapter_id || 'co_03_cache';
  const pending: PendingSession = dashboard.pending_session;

  return (
    <div className="flex h-screen flex-col overflow-hidden bg-[#f4f1ea] text-[#2b2523]">
      {/* Top Quiet Obsidian Header */}
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[#ddd6cc] bg-[#ece7e1] px-4 py-2">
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

        {/* FSRS Due Queue Quick Strip */}
        <div className="flex items-center gap-2">
          {dashboard.due_queue.length > 0 ? (
            <div className="flex items-center gap-1.5 rounded-xl border border-[#eab5b7] bg-[#fce8e8] px-2.5 py-1 text-xs">
              <Clock className="h-3.5 w-3.5 text-[#c8373b]" />
              <span className="text-[#9f1d24] font-medium">
                FSRS 到期复盘 ({dashboard.due_queue.length})
              </span>
              <button
                onClick={() => {
                  const top = dashboard.due_queue[0];
                  startQuiz('review', top.chapter_id, top.sub_point_id);
                }}
                className="ml-1 rounded-lg bg-[#c8373b] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-[#ad2c30]"
              >
                盲刷：{dashboard.due_queue[0].sub_point_name}
              </button>
            </div>
          ) : (
            <div className="hidden items-center gap-1.5 rounded-xl border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1 text-[11px] text-[#6f665e] md:flex">
              <Database className="h-3 w-3 text-[#2f8f63]" />
              今日 FSRS 队列清空 · 随时进入章节刷题筛漏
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
              onClick={() => setShowBackupMenu((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1.5 text-xs transition ${
                showBackupMenu
                  ? 'border-[#7e4b8e] bg-[#f3eaf6] text-[#6d3b7d]'
                  : 'border-[#dad3c8] bg-[#faf8f4] text-[#4f4740] hover:bg-[#e4ddd4]'
              }`}
              title="本地进度备份与跨设备同步（电脑 / iPad / 安卓互通）"
            >
              <HardDrive className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">备份同步</span>
            </button>

            {showBackupMenu && (
              <>
                <div className="fixed inset-0 z-30" onClick={() => setShowBackupMenu(false)} />
                <div className="absolute right-0 top-10 z-40 w-60 space-y-1.5 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] p-2.5 text-xs shadow-lg">
                  <div className="px-1 text-[10.5px] font-semibold text-[#5c534b]">
                    本地数据主权 · 跨设备互通
                  </div>
                  <button
                    onClick={handleExportJson}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[#2b2523] hover:bg-[#ece6dd]"
                  >
                    <Download className="h-3.5 w-3.5 text-[#7e4b8e]" />
                    <span>导出进度包 (.json)</span>
                  </button>
                  <button
                    onClick={() => fileInputRef.current?.click()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[#2b2523] hover:bg-[#ece6dd]"
                  >
                    <Upload className="h-3.5 w-3.5 text-[#2f8f63]" />
                    <span>导入进度包 (.json)</span>
                  </button>
                  <button
                    onClick={handleExportMarkdown}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-[#2b2523] hover:bg-[#ece6dd]"
                  >
                    <FileText className="h-3.5 w-3.5 text-[#4a7091]" />
                    <span>导出短卡笔记 (.md)</span>
                  </button>
                  <div className="border-t border-[#e5dfd6] px-1 pt-1.5 text-[10px] leading-relaxed text-[#857b71]">
                    数据全部存在本设备本地，零云端账号。iPad / 安卓可点浏览器「添加到主屏幕」离线秒开。
                  </div>
                </div>
              </>
            )}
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
            onClick={() => setDockOpen((o) => !o)}
            className="inline-flex items-center gap-1 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#4f4740] hover:bg-[#e4ddd4]"
            title="切换右侧 AI 考官对话框"
          >
            {dockOpen ? <PanelRightClose className="h-3.5 w-3.5" /> : <PanelRightOpen className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">AI 考官</span>
          </button>
        </div>
      </header>

      {/* Main 3:1 Responsive Split Body */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left 3/4 Primary Workspace */}
        <main className="min-w-0 flex-[3] overflow-y-auto bg-[#f4f1ea]">
          {view === 'galaxy' && (
            <Galaxy3D
              subjects={dashboard.subjects}
              chapters={dashboard.chapters}
              crossEdges={dashboard.cross_edges}
              onOpenChapter={(chId) => openChapter(chId)}
              onPinSubPoint={handlePinSubPoint}
              onQuickOverride={handleQuickOverride}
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
              className="fixed inset-0 z-30 bg-[#2b2523]/25 backdrop-blur-[1px] lg:hidden"
              onClick={() => setDockOpen(false)}
            />
            <div className="fixed inset-y-0 right-0 z-40 w-[min(92vw,390px)] shadow-2xl lg:static lg:z-auto lg:w-[330px] lg:min-w-[310px] lg:max-w-[400px] lg:flex-[1] lg:shrink-0 lg:shadow-none">
              <CopilotDock
                pending={pending}
                wakePrompt={wakePrompt}
                notes={notes}
                activeChapterId={activeChapterId}
                runtimeMode={runtimeMode}
                onSyncIntent={syncIntent}
                onDropItem={handleDropItem}
                onCreateNote={handleCreateNote}
                onUpdateNote={handleUpdateNote}
                onDeleteNote={handleDeleteNote}
                onStateMutated={refreshAll}
              />
            </div>
          </>
        )}
      </div>

      {/* Quiet Obsidian Floating Toast */}
      {toast && (
        <div className="pointer-events-none fixed top-14 left-1/2 z-50 -translate-x-1/2 rounded-xl border border-[#d6bddf] bg-[#faf8f4] px-4 py-2 text-xs font-medium text-[#2b2523] shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}
