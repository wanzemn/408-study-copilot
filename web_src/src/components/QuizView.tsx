import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Flag,
  GripVertical,
  HelpCircle,
  Plus,
  Send,
} from 'lucide-react';
import type { ChapterQuizPayload, PinnedQuestion, QuizQuestion } from '../types';
import { MathMarkdown } from './MathMarkdown';

interface QuizViewProps {
  data: ChapterQuizPayload;
  reviewMode: boolean;
  onExit: () => void;
  onSubmit: (answers: Array<{ q_id: string; selected: string; guessed: boolean }>) => Promise<void>;
  onPinQuestion: (q: PinnedQuestion) => void;
}

const CHOICE_KEYS = ['A', 'B', 'C', 'D'] as const;

export const QuizView: React.FC<QuizViewProps> = ({
  data,
  reviewMode,
  onExit,
  onSubmit,
  onPinQuestion,
}) => {
  const { chapter, questions } = data;
  const [idx, setIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, { selected: string; guessed: boolean }>>({});
  const [blindEnabled, setBlindEnabled] = useState(reviewMode);
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [submitting, setSubmitting] = useState(false);

  const spNameMap = useMemo(() => {
    const m: Record<string, string> = {};
    chapter.sub_points.forEach((sp) => (m[sp.id] = sp.name));
    return m;
  }, [chapter.sub_points]);

  const current: QuizQuestion | undefined = questions[idx];
  const curAns = current ? answers[current.q_id] || { selected: '', guessed: false } : { selected: '', guessed: false };

  const shouldHideOptions = Boolean(
    current &&
      (blindEnabled || (reviewMode && current.history.blind_recommended)) &&
      !revealedIds[current.q_id] &&
      !curAns.selected
  );

  const answeredCount = Object.values(answers).filter((a) => a.selected).length;
  const guessedCount = Object.values(answers).filter((a) => a.selected && a.guessed).length;

  const selectChoice = (choice: string) => {
    if (!current) return;
    setAnswers((prev) => ({
      ...prev,
      [current.q_id]: { selected: choice, guessed: prev[current.q_id]?.guessed || false },
    }));
  };

  const toggleGuessed = () => {
    if (!current) return;
    setAnswers((prev) => {
      const cur = prev[current.q_id] || { selected: '', guessed: false };
      return { ...prev, [current.q_id]: { ...cur, guessed: !cur.guessed } };
    });
  };

  const revealCurrent = () => {
    if (!current) return;
    setRevealedIds((prev) => ({ ...prev, [current.q_id]: true }));
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (!current) return;

      const k = e.key.toUpperCase();
      if (k === ' ' && shouldHideOptions) {
        e.preventDefault();
        revealCurrent();
        return;
      }
      if (!shouldHideOptions) {
        if (['A', 'B', 'C', 'D'].includes(k)) {
          e.preventDefault();
          selectChoice(k);
          return;
        }
        if (['1', '2', '3', '4'].includes(k)) {
          e.preventDefault();
          selectChoice(CHOICE_KEYS[Number(k) - 1]);
          return;
        }
      }
      if (k === 'G') {
        e.preventDefault();
        toggleGuessed();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        if (idx < questions.length - 1) {
          e.preventDefault();
          setIdx((i) => Math.min(questions.length - 1, i + 1));
        }
      } else if (e.key === 'ArrowLeft') {
        if (idx > 0) {
          e.preventDefault();
          setIdx((i) => Math.max(0, i - 1));
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [current, idx, questions.length, shouldHideOptions]);

  if (!current) {
    return (
      <div className="p-8 text-center text-sm text-[#7a7067]">
        当前模式无题目。
        <button onClick={onExit} className="ml-3 text-[#7e4b8e] underline">
          返回
        </button>
      </div>
    );
  }

  const handleFinish = async () => {
    const payload = questions
      .filter((q) => answers[q.q_id]?.selected)
      .map((q) => ({
        q_id: q.q_id,
        selected: answers[q.q_id].selected,
        guessed: Boolean(answers[q.q_id].guessed),
      }));
    if (payload.length === 0) return;
    setSubmitting(true);
    try {
      await onSubmit(payload);
    } finally {
      setSubmitting(false);
    }
  };

  const pinCurrentPayload = (): PinnedQuestion => ({
    q_id: current.q_id,
    sub_point_id: current.sub_point_id,
    sub_point_name: spNameMap[current.sub_point_id] || current.sub_point_id,
    stem_preview: current.stem.slice(0, 60),
    selected: curAns.selected || undefined,
    official_answer: current.official_answer,
    guessed: curAns.guessed,
    textbook_ref: current.textbook_ref,
  });

  return (
    <div className="mx-auto flex h-full max-w-4xl flex-col p-5">
      {/* Top Quiz Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-3">
        <div className="flex items-center gap-2">
          <button
            onClick={onExit}
            className="inline-flex items-center gap-1 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#4f4740] hover:bg-[#ebe5dc]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            简报
          </button>
          <span className="text-xs font-semibold text-[#2b2523]">{chapter.title}</span>
          <span className="rounded-md bg-[#e8e2d9] px-2 py-0.5 font-mono text-[11px] text-[#5c534b]">
            {idx + 1} / {questions.length}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setBlindEnabled((v) => !v)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs transition ${
              blindEnabled
                ? 'border-[#e6c88a] bg-[#fef3dc] text-[#8c5300]'
                : 'border-[#ddd6cc] bg-[#faf8f4] text-[#5c534b] hover:bg-[#ebe5dc]'
            }`}
            title="开启盲刷防背答案：先心算再按空格展开选项"
          >
            {blindEnabled ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {blindEnabled ? '盲刷隐选项中' : '盲刷模式'}
          </button>

          <button
            onClick={handleFinish}
            disabled={answeredCount === 0 || submitting}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f8f63] px-4 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-[#247550] disabled:opacity-40 transition"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? '确定性判卷中...' : `交卷诊断 (${answeredCount}/${questions.length})`}
          </button>
        </div>
      </div>

      {/* Progress Pills */}
      <div className="mb-4 flex flex-wrap gap-1">
        {questions.map((q, i) => {
          const a = answers[q.q_id];
          const isCur = i === idx;
          return (
            <button
              key={q.q_id}
              onClick={() => setIdx(i)}
              className={`h-6 min-w-6 rounded-md px-1.5 font-mono text-[11px] transition ${
                isCur
                  ? 'bg-[#7e4b8e] text-white ring-2 ring-[#7e4b8e]/30'
                  : a?.selected
                  ? a.guessed
                    ? 'bg-[#fef3dc] text-[#8c5300] border border-[#e6c88a]'
                    : 'bg-[#e3f4ec] text-[#1d6444] border border-[#aed9c5]'
                  : 'bg-[#faf8f4] text-[#7a7067] border border-[#dfd8ce] hover:bg-[#ebe5dc]'
              }`}
            >
              {i + 1}
            </button>
          );
        })}
      </div>

      {/* Question Card */}
      <div
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(
            'application/x-408-item',
            JSON.stringify({ kind: 'question', question: pinCurrentPayload() })
          );
        }}
        className="flex-1 overflow-y-auto rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-6 shadow-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-[#e8e2d8]">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="cursor-grab text-[#9c9288]" title="可拖入右侧交接舱">
              <GripVertical className="h-4 w-4" />
            </span>
            <span
              className={`rounded-md px-2 py-0.5 font-semibold border ${
                current.source === 'real_408'
                  ? 'bg-[#e7f0f7] text-[#2c597d] border-[#bdd3e6]'
                  : 'bg-[#f3eaf6] text-[#6d3b7d] border-[#d6bddf]'
              }`}
            >
              {current.source === 'real_408' ? `408 真题 · ${current.year}` : '原教材精选'}
            </span>
            <span className="rounded-md bg-[#eee9e1] px-2 py-0.5 text-[#5c534b]">
              {spNameMap[current.sub_point_id] || current.sub_point_id}
            </span>
            {current.history.blind_recommended && (
              <span className="rounded-md bg-[#fce8e8] border border-[#eab5b7] px-2 py-0.5 text-[#9f1d24]">
                历史错/蒙题（防背答案）
              </span>
            )}
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={toggleGuessed}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition ${
                curAns.guessed
                  ? 'border-[#e0ba6c] bg-[#fef3dc] text-[#8c5300]'
                  : 'border-[#dad3c8] bg-[#f4f1ea] text-[#5c534b] hover:border-[#d5b574]'
              }`}
              title="快捷键 G：标记这道题是蒙的或不确定"
            >
              <Flag className="h-3.5 w-3.5" />
              {curAns.guessed ? '已标：蒙的/不确定' : '蒙的 / 不确定 (G)'}
            </button>

            <button
              onClick={() => onPinQuestion(pinCurrentPayload())}
              className="inline-flex items-center gap-1 rounded-lg border border-[#d6bddf] bg-[#f3eaf6] px-2.5 py-1 text-xs font-medium text-[#6d3b7d] hover:bg-[#e9d8ef] transition"
              title="有疑问？手动挂入右侧对话框"
            >
              <Plus className="h-3.5 w-3.5" />
              问 AI
            </button>
          </div>
        </div>

        {/* Stem */}
        <div className="mt-5 text-[15.5px] text-[#2b2523]">
          <MathMarkdown text={current.stem} />
        </div>

        {/* Options OR Blind Curtain */}
        <div className="mt-6">
          {shouldHideOptions ? (
            <div className="rounded-xl border border-dashed border-[#dec082] bg-[#fdf7e9] p-6 text-center">
              <HelpCircle className="mx-auto h-7 w-7 text-[#c27803]" />
              <div className="mt-2 text-sm font-semibold text-[#8c5300]">
                防背答案模式：先在草稿纸/大脑中独立算出答案或结论
              </div>
              <p className="mt-1 text-xs text-[#7a7067]">
                想清楚后再按 <kbd className="rounded border border-[#dcd5ca] bg-[#faf8f4] px-1.5 py-0.5 text-[#2b2523]">Space</kbd> 或点击下方按钮展开 ABCD 选项
              </p>
              <button
                onClick={revealCurrent}
                className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#c27803] px-5 py-2 text-xs font-semibold text-white hover:bg-[#a66602] transition"
              >
                <Eye className="h-4 w-4" />
                我已心算完毕，展开选项
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {current.options.map((opt, oi) => {
                const letter = CHOICE_KEYS[oi];
                const isSelected = curAns.selected === letter;
                return (
                  <button
                    key={letter}
                    onClick={() => selectChoice(letter)}
                    className={`flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left text-sm transition ${
                      isSelected
                        ? 'border-[#7e4b8e] bg-[#f4ebf7] text-[#2b2523] shadow-xs'
                        : 'border-[#e3ddd4] bg-[#f4f1ea]/65 text-[#38312e] hover:border-[#cbc3b7] hover:bg-[#ede8df]'
                    }`}
                  >
                    <span
                      className={`mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg font-mono text-xs font-bold ${
                        isSelected ? 'bg-[#7e4b8e] text-white' : 'bg-[#e6dfd6] text-[#5c534b]'
                      }`}
                    >
                      {letter}
                    </span>
                    <div className="flex-1">
                      <MathMarkdown text={opt.replace(/^[A-D]\.\s*/, '')} />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Footer Nav */}
      <div className="mt-3 flex items-center justify-between text-xs text-[#7a7067]">
        <div>
          已答 <strong className="text-[#2b2523]">{answeredCount}</strong> · 标“蒙的”{' '}
          <strong className="text-[#c27803]">{guessedCount}</strong> · 快捷键：
          <span className="ml-1 font-mono text-[#958b81]">A-D/1-4 选 · G 蒙 · ←/→ 切题</span>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => setIdx((i) => Math.max(0, i - 1))}
            disabled={idx === 0}
            className="inline-flex items-center gap-1 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-3 py-1.5 text-[#4f4740] hover:bg-[#ebe5dc] disabled:opacity-35"
          >
            <ChevronLeft className="h-4 w-4" />
            上一题
          </button>
          {idx < questions.length - 1 ? (
            <button
              onClick={() => setIdx((i) => Math.min(questions.length - 1, i + 1))}
              className="inline-flex items-center gap-1 rounded-lg bg-[#7e4b8e] px-3.5 py-1.5 font-medium text-white hover:bg-[#6a3d78]"
            >
              下一题
              <ChevronRight className="h-4 w-4" />
            </button>
          ) : (
            <button
              onClick={handleFinish}
              disabled={answeredCount === 0 || submitting}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#2f8f63] px-4 py-1.5 font-semibold text-white hover:bg-[#247550] disabled:opacity-40"
            >
              <Send className="h-3.5 w-3.5" />
              提交全卷
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
