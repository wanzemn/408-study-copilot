import React from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  GitBranch,
  Layers,
  Play,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type { ChapterQuizPayload, MasteryStatus } from '../types';

interface BriefingViewProps {
  data: ChapterQuizPayload;
  onBack: () => void;
  onStartQuiz: (mode: 'all' | 'review') => void;
  onJumpChapter: (chapterId: string) => void;
  onPinSubPointId: (spId: string) => void;
}

const STATUS_DOT: Record<MasteryStatus, { cls: string; text: string }> = {
  unlearned: { cls: 'bg-[#9c9389]', text: '未学' },
  red: { cls: 'bg-[#c8373b] ring-2 ring-[#c8373b]/30', text: '红·盲区' },
  yellow: { cls: 'bg-[#c27803]', text: '黄·蒙对' },
  light_green: { cls: 'bg-[#2f8f63]', text: '浅绿·刷通' },
  dark_green: { cls: 'bg-[#0f6649] ring-2 ring-[#0f6649]/35', text: '深绿·已讲透' },
};

export const BriefingView: React.FC<BriefingViewProps> = ({
  data,
  onBack,
  onStartQuiz,
  onJumpChapter,
  onPinSubPointId,
}) => {
  const { chapter, questions, total_in_bank } = data;
  const realCount = questions.filter((q) => q.source === 'real_408').length;
  const tbCount = questions.filter((q) => q.source === 'textbook').length;
  const reviewCount = questions.filter((q) => q.history.blind_recommended).length;

  return (
    <div className="mx-auto max-w-4xl space-y-5 p-6">
      <div className="flex items-center justify-between">
        <button
          onClick={onBack}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-3 py-1.5 text-xs text-[#4f4740] hover:bg-[#ebe5dc]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          返回 3D 知识星图
        </button>
        <span className="rounded-full border border-[#d6bddf] bg-[#f3eaf6] px-3 py-1 text-xs font-medium text-[#6d3b7d]">
          ① 30 秒目标简报 · 严禁刷前看长总结
        </span>
      </div>

      {/* Header Card */}
      <div className="rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-6 shadow-xs">
        <div className="text-xs font-medium text-[#7e4b8e]">
          {chapter.subject} · {chapter.chapter}
        </div>
        <h1 className="mt-1 text-2xl font-bold text-[#2b2523]">{chapter.title}</h1>

        <div className="mt-5 grid gap-3 md:grid-cols-2">
          <div className="rounded-xl border border-[#e3ddd4] bg-[#f4f1ea] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2e6f9e]">
              <BookOpen className="h-4 w-4" />
              408 考纲一轮基础线（必守底线）
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#4f4740]">{chapter.wangdao_scope}</p>
          </div>
          <div className="rounded-xl border border-[#decce4] bg-[#f6f0f8] p-4">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#6d3b7d]">
              <Layers className="h-4 w-4" />
              原教材深挖重点（拉开 120+ 分差）
            </div>
            <p className="mt-2 text-xs leading-relaxed text-[#3f3734]">{chapter.textbook_depth}</p>
          </div>
        </div>

        {/* Cross-Subject Links */}
        {chapter.cross_link_details && chapter.cross_link_details.length > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-[#e6ceda] bg-[#f9f1f5] px-4 py-2.5">
            <span className="flex items-center gap-1 text-xs font-semibold text-[#9a4f70]">
              <GitBranch className="h-3.5 w-3.5" />
              跨科联动预警：
            </span>
            {chapter.cross_link_details.map((lnk) => (
              <button
                key={lnk.id}
                onClick={() => onJumpChapter(lnk.id)}
                className="rounded-lg border border-[#dfbfd0] bg-[#faf8f4] px-2.5 py-1 text-xs text-[#7c3957] hover:bg-[#f2e2eb] transition"
              >
                [{lnk.subject}] {lnk.title}
              </button>
            ))}
          </div>
        )}

        {/* Fine-Grained Sub-Points Strip */}
        <div className="mt-5">
          <div className="mb-2 flex items-center justify-between text-xs text-[#7a7067]">
            <span>本章细粒度微考点（共 {chapter.sub_points.length} 个 · 一票否决精准捕漏）</span>
            <span>点击微考点可直接送入右侧费曼舱</span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            {chapter.sub_points.map((sp) => {
              const dot = STATUS_DOT[sp.status];
              return (
                <button
                  key={sp.id}
                  onClick={() => onPinSubPointId(sp.id)}
                  className="flex items-center justify-between rounded-xl border border-[#e3ddd4] bg-[#f4f1ea] px-3.5 py-2.5 text-left hover:border-[#7e4b8e]/60 hover:bg-[#ede8df] transition"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span className={`h-2.5 w-2.5 shrink-0 rounded-full ${dot.cls}`} />
                    <span className="truncate text-xs font-medium text-[#2b2523]">{sp.name}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    {sp.feynman_worthy && (
                      <span className="rounded bg-[#e3f4ec] px-1.5 py-0.5 text-[10px] text-[#1d6444]">
                        可费曼升深绿
                      </span>
                    )}
                    <span className="text-[11px] text-[#7a7067]">{dot.text}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Quiz Launch CTA */}
        <div className="mt-6 flex flex-wrap items-center justify-between gap-4 border-t border-[#e5dfd6] pt-5">
          <div className="space-y-0.5 text-xs text-[#5c534b]">
            <div className="font-semibold text-[#2b2523]">
              高纯度题库就绪：{total_in_bank} 道单选题
            </div>
            <div className="text-[#7a7067]">
              含历年 408 真题 <strong className="text-[#2e6f9e]">{realCount}</strong> 题（近题优先、零套卷锁）+ 筛选原教材精选{' '}
              <strong className="text-[#7e4b8e]">{tbCount}</strong> 题
            </div>
          </div>

          {total_in_bank > 0 ? (
            <div className="flex flex-wrap items-center gap-2.5">
              {reviewCount > 0 && (
                <button
                  onClick={() => onStartQuiz('review')}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[#e6c88a] bg-[#fef3dc] px-4 py-2.5 text-xs font-semibold text-[#8c5300] hover:bg-[#fae9c5] transition"
                >
                  <RefreshCw className="h-4 w-4" />
                  隐选项盲刷错/蒙题 ({reviewCount} 题)
                </button>
              )}
              <button
                onClick={() => onStartQuiz('all')}
                className="inline-flex items-center gap-2 rounded-xl bg-[#7e4b8e] px-6 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-[#6a3d78] transition"
              >
                <Play className="h-4 w-4 fill-current" />
                开始饱和测验 ({total_in_bank} 题)
              </button>
            </div>
          ) : (
            <div className="inline-flex items-center gap-2 rounded-xl border border-[#e6c88a] bg-[#fef3dc] px-4 py-2 text-xs text-[#8c5300]">
              <AlertTriangle className="h-4 w-4" />
              本章题库暂未录入（已内置原教材考官补丁，可直接送右侧启动费曼）
              <Sparkles className="h-3.5 w-3.5" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
