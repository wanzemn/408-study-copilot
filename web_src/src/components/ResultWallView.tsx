import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Flame,
  GripVertical,
  ImagePlus,
  Plus,
  Save,
  Sparkles,
  X,
  XCircle,
} from 'lucide-react';
import type { ChatImageAttachment, MasteryStatus, PinnedQuestion, QuizSubmitResponse } from '../types';
import { compressImageFile, extractClipboardImageFiles, MAX_NOTE_IMAGES } from '../utils/imageUtils';
import { MathMarkdown } from './MathMarkdown';

interface ResultWallViewProps {
  result: QuizSubmitResponse;
  onBackToGalaxy: () => void;
  onRetryBlind: () => void;
  onTriggerFeynman: (spId: string) => void;
  onPinQuestion: (q: PinnedQuestion) => void;
  onSaveAnchor: (spId: string, title: string, body: string, images?: ChatImageAttachment[]) => Promise<void>;
}

const STATUS_STYLE: Record<MasteryStatus, { label: string; badge: string; bar: string }> = {
  unlearned: { label: '未学', badge: 'bg-[#ebe6de] text-[#6f665e]', bar: 'bg-[#a69e94]' },
  red: { label: '红 · 一票否决盲区', badge: 'bg-[#fce8e8] text-[#9f1d24] border border-[#eab5b7]', bar: 'bg-[#c8373b]' },
  yellow: { label: '黄 · 蒙对待加固', badge: 'bg-[#fef3dc] text-[#8c5300] border border-[#ebd19a]', bar: 'bg-[#c27803]' },
  light_green: { label: '浅绿 · 刷通(待费曼升深绿)', badge: 'bg-[#e3f4ec] text-[#1d6444] border border-[#aed9c5]', bar: 'bg-[#2f8f63]' },
  dark_green: { label: '深绿 · 已讲透', badge: 'bg-[#d1ede2] text-[#0a4d36] border border-[#7fc4aa]', bar: 'bg-[#0f6649]' },
};

export const ResultWallView: React.FC<ResultWallViewProps> = ({
  result,
  onBackToGalaxy,
  onRetryBlind,
  onTriggerFeynman,
  onPinQuestion,
  onSaveAnchor,
}) => {
  const { summary, sub_point_results, problem_wall } = result;
  const [anchorSp, setAnchorSp] = useState(sub_point_results[0]?.sub_point_id || '');
  const [anchorTitle, setAnchorTitle] = useState('');
  const [anchorBody, setAnchorBody] = useState('');
  const [anchorImages, setAnchorImages] = useState<ChatImageAttachment[]>([]);
  const [anchorImgNotice, setAnchorImgNotice] = useState<string | null>(null);
  const [savingAnchor, setSavingAnchor] = useState(false);
  const [savedOk, setSavedOk] = useState(false);
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);
  const anchorFileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  const addAnchorImageFiles = async (files: FileList | File[]) => {
    const imgFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    const room = Math.max(0, MAX_NOTE_IMAGES - anchorImages.length);
    if (room === 0) {
      const msg = `每条笔记最多附 ${MAX_NOTE_IMAGES} 张图片`;
      setAnchorImgNotice(msg);
      window.setTimeout(() => setAnchorImgNotice((cur) => (cur === msg ? null : cur)), 3000);
      return;
    }
    setAnchorImgNotice(null);
    try {
      const compressed = await Promise.all(imgFiles.slice(0, room).map((f) => compressImageFile(f)));
      setAnchorImages((prev) => [...prev, ...compressed].slice(0, MAX_NOTE_IMAGES));
    } catch (err: any) {
      const msg = `图片添加失败：${err?.message || '请改用常见 JPG/PNG 截图'}`;
      setAnchorImgNotice(msg);
      window.setTimeout(() => setAnchorImgNotice((cur) => (cur === msg ? null : cur)), 4000);
    }
  };

  const handleAnchorPaste = (e: React.ClipboardEvent) => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      addAnchorImageFiles(imgFiles);
    }
  };

  const handleSave = async () => {
    if ((!anchorBody.trim() && anchorImages.length === 0) || !anchorSp || savingAnchor) return;
    setSavingAnchor(true);
    try {
      await onSaveAnchor(
        anchorSp,
        anchorTitle.trim() || '本章避坑白话锚点',
        anchorBody.trim(),
        anchorImages.length > 0 ? anchorImages : undefined
      );
      setAnchorTitle('');
      setAnchorBody('');
      setAnchorImages([]);
      setAnchorImgNotice(null);
      setSavedOk(true);
      window.setTimeout(() => setSavedOk(false), 2000);
    } finally {
      setSavingAnchor(false);
    }
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6 p-6">
      {/* Header Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button
          onClick={onBackToGalaxy}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-3 py-1.5 text-xs text-[#4f4740] hover:bg-[#ebe5dc]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          回到 3D 知识星图（已实时刷新星色）
        </button>
        <div className="flex items-center gap-2">
          {problem_wall.length > 0 && (
            <button
              onClick={onRetryBlind}
              className="rounded-xl border border-[#e6c88a] bg-[#fef3dc] px-3.5 py-1.5 text-xs font-medium text-[#8c5300] hover:bg-[#fae8c2]"
            >
              盲刷这 {problem_wall.length} 道问题题
            </button>
          )}
        </div>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-4">
          <div className="text-xs text-[#7a7067]">本次实测题量</div>
          <div className="mt-1 text-2xl font-bold text-[#2b2523]">{summary.total}</div>
        </div>
        <div className="rounded-xl border border-[#c3dfd2] bg-[#f2f8f5] p-4">
          <div className="text-xs text-[#2f8f63]">确定性正确率</div>
          <div className="mt-1 text-2xl font-bold text-[#1d6444]">
            {Math.round(summary.accuracy * 100)}%
          </div>
        </div>
        <div className="rounded-xl border border-[#eab5b7] bg-[#fcf0f0] p-4">
          <div className="text-xs text-[#9f1d24]">暴露硬错题</div>
          <div className="mt-1 text-2xl font-bold text-[#c8373b]">{summary.wrong}</div>
        </div>
        <div className="rounded-xl border border-[#ebd19a] bg-[#fef7e6] p-4">
          <div className="text-xs text-[#8c5300]">蒙对挤水分</div>
          <div className="mt-1 text-2xl font-bold text-[#c27803]">{summary.guessed_correct}</div>
        </div>
      </div>

      {/* Sub-Point Density Bar Chart + Feynman Trigger */}
      <div className="rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#2b2523]">
            <Flame className="h-4 w-4 text-[#c8373b]" />
            ③ 错题已归纳至微考点掌握度（刷题封顶浅绿，主动费曼方升深绿）
          </h2>
          <span className="text-[11px] text-[#8d8379]">已自动更新图谱掌握度与复习计划（不打扰右侧对话框）</span>
        </div>

        <div className="space-y-3">
          {sub_point_results.map((r) => {
            const st = STATUS_STYLE[r.new_status];
            const issueRatio = Math.round(((r.wrong + r.guessed) / Math.max(1, r.total)) * 100);
            const showFeynmanBtn =
              r.new_status === 'red' ||
              r.new_status === 'yellow' ||
              (r.new_status === 'light_green' && r.feynman_worthy);
            return (
              <div
                key={r.sub_point_id}
                className="rounded-xl border border-[#e3ddd4] bg-[#f4f1ea] p-3.5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#2b2523]">{r.sub_point_name}</span>
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${st.badge}`}>
                      {st.label}
                    </span>
                    <span className="text-[11px] text-[#7a7067]">
                      错 {r.wrong} / 蒙 {r.guessed} / 共 {r.total} · 下次复习: {r.next_review}
                    </span>
                  </div>
                  {showFeynmanBtn && (
                    <button
                      onClick={() => onTriggerFeynman(r.sub_point_id)}
                      className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                        r.new_status === 'red'
                          ? 'bg-[#c8373b] text-white hover:bg-[#ae2b2f]'
                          : r.new_status === 'yellow'
                          ? 'bg-[#c27803] text-white hover:bg-[#a66602]'
                          : 'border border-[#aed9c5] bg-[#e3f4ec] text-[#1d6444] hover:bg-[#d2ecdf]'
                      }`}
                    >
                      <Sparkles className="h-3 w-3" />
                      {r.new_status === 'light_green' ? '费曼冲深绿' : '闭卷费曼检验'}
                    </button>
                  )}
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-[#e4ddd3]">
                  <div
                    className={`h-full rounded-full transition-all ${st.bar}`}
                    style={{ width: `${Math.max(8, issueRatio > 0 ? issueRatio : 100)}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Problem Wall */}
      <div className="space-y-3">
        <h2 className="flex items-center gap-1.5 text-sm font-semibold text-[#2b2523]">
          <XCircle className="h-4 w-4 text-[#c8373b]" />
          ④ 本章错题与蒙题解析（看解析懂了即可略过；仍不解再点「+ 问 AI」）
        </h2>

        {problem_wall.length === 0 ? (
          <div className="rounded-2xl border border-[#aed9c5] bg-[#eef7f2] p-6 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-[#2f8f63]" />
            <div className="mt-2 text-sm font-semibold text-[#1d6444]">
              本轮零错题、零蒙题！微考点已达浅绿上限。
            </div>
            <p className="mt-1 text-xs text-[#5e6e66]">
              下一步：点击上方任一核心机制微考点的「启动费曼冲深绿」，用 60 秒闭卷口述验证真理解。
            </p>
          </div>
        ) : (
          problem_wall.map((q) => {
            const pinItem: PinnedQuestion = {
              q_id: q.q_id,
              sub_point_id: q.sub_point_id,
              sub_point_name: q.sub_point_name,
              stem_preview: q.stem.slice(0, 60),
              selected: q.selected,
              official_answer: q.official_answer,
              guessed: q.guessed,
              is_correct: q.is_correct,
              textbook_ref: q.textbook_ref,
            };
            return (
              <div
                key={q.q_id}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    'application/x-408-item',
                    JSON.stringify({ kind: 'question', question: pinItem })
                  );
                }}
                className="rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <GripVertical className="h-4 w-4 cursor-grab text-[#9c9288]" />
                    <span className="font-mono font-semibold text-[#2b2523]">{q.q_id}</span>
                    <span className="rounded bg-[#eee9e1] px-2 py-0.5 text-[#5c534b]">{q.sub_point_name}</span>
                    {!q.is_correct ? (
                      <span className="rounded bg-[#fce8e8] border border-[#eab5b7] px-2 py-0.5 text-[#9f1d24] font-medium">
                        错选 {q.selected} · 正解 {q.official_answer}
                      </span>
                    ) : (
                      <span className="rounded bg-[#fef3dc] border border-[#ebd19a] px-2 py-0.5 text-[#8c5300] font-medium">
                        蒙对 ({q.official_answer}) · 需夯实原理
                      </span>
                    )}
                  </div>
                  <button
                    onClick={() => onPinQuestion(pinItem)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[#d6bddf] bg-[#f3eaf6] px-2.5 py-1 text-xs text-[#6d3b7d] hover:bg-[#e9d8ef]"
                    title="看解析仍有疑问？手动挂入右侧对话框追问"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    问 AI
                  </button>
                </div>

                <div className="text-sm text-[#2b2523]">
                  <MathMarkdown text={q.stem} />
                </div>

                <div className="grid gap-1.5 sm:grid-cols-2 text-xs">
                  {q.options.map((opt, idx) => {
                    const letter = ['A', 'B', 'C', 'D'][idx];
                    const isRight = letter === q.official_answer;
                    const isWrongSel = !q.is_correct && letter === q.selected;
                    return (
                      <div
                        key={letter}
                        className={`rounded-lg border px-3 py-1.5 ${
                          isRight
                            ? 'border-[#aed9c5] bg-[#e3f4ec] text-[#1d6444]'
                            : isWrongSel
                            ? 'border-[#eab5b7] bg-[#fce8e8] text-[#9f1d24]'
                            : 'border-[#e5dfd6] bg-[#f4f1ea]/70 text-[#6f665e]'
                        }`}
                      >
                        <MathMarkdown text={opt} />
                      </div>
                    );
                  })}
                </div>

                <div className="rounded-xl border border-[#e3ddd4] bg-[#f4f1ea] p-3.5 space-y-1.5 text-xs">
                  <div className="font-semibold text-[#2e6f9e]">官方采分点与排错依据：</div>
                  {q.rubric_points.map((pt, i) => (
                    <div key={i} className="flex gap-2 text-[#423a36]">
                      <span className="text-[#7e4b8e]">•</span>
                      <div className="flex-1">
                        <MathMarkdown text={pt} />
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Step 5: Personal Vernacular Anchor Box */}
      <div className="rounded-2xl border border-[#c3dfd2] bg-[#f2f8f5] p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="text-sm font-semibold text-[#1d6444]">
            ⑤ 记一句自己的避坑笔记（可选）
          </div>
          <span className="text-[11px] text-[#5e6e66]">考前 10 秒速览，随时可编辑导出</span>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <select
            value={anchorSp}
            onChange={(e) => setAnchorSp(e.target.value)}
            className="rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-3 py-2 text-xs text-[#2b2523] outline-none"
          >
            {sub_point_results.map((r) => (
              <option key={r.sub_point_id} value={r.sub_point_id}>
                绑定微考点：{r.sub_point_name}
              </option>
            ))}
          </select>
          <input
            value={anchorTitle}
            onChange={(e) => setAnchorTitle(e.target.value)}
            onPaste={handleAnchorPaste}
            placeholder="一句话标题（如：a[k]=a[k]+32 每元素访存 2 次！）"
            className="rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-3 py-2 text-xs text-[#2b2523] placeholder-[#9a9288] outline-none focus:border-[#2f8f63]"
          />
        </div>
        <textarea
          value={anchorBody}
          onChange={(e) => setAnchorBody(e.target.value)}
          onPaste={handleAnchorPaste}
          rows={2}
          placeholder="用最狠的大白话写清你刚才为什么踩坑、下次怎么一眼避开（支持 Ctrl+V 贴图或点传图）..."
          className="w-full resize-none rounded-lg border border-[#cfe0d7] bg-[#faf8f4] p-3 text-xs text-[#2b2523] placeholder-[#9a9288] outline-none focus:border-[#2f8f63]"
        />
        <input
          ref={anchorFileInputRef}
          type="file"
          accept="image/*"
          multiple
          className="hidden"
          onChange={(e) => {
            if (e.target.files) addAnchorImageFiles(e.target.files);
            e.target.value = '';
          }}
        />
        {anchorImages.length > 0 && (
          <div className="flex flex-wrap gap-2">
            {anchorImages.map((im) => (
              <div
                key={im.id}
                className="relative h-14 w-14 overflow-hidden rounded-lg border border-[#aed9c5] bg-white"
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
                  onClick={() => setAnchorImages((prev) => prev.filter((x) => x.id !== im.id))}
                  className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                  title="移除图片"
                >
                  <X className="h-2.5 w-2.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        {anchorImgNotice && <div className="text-[11px] text-[#c8373b]">{anchorImgNotice}</div>}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => anchorFileInputRef.current?.click()}
              disabled={anchorImages.length >= MAX_NOTE_IMAGES}
              className="inline-flex items-center gap-1 rounded-lg border border-[#b9d9c8] bg-[#faf8f4] px-2.5 py-1.5 text-xs font-medium text-[#1d6444] hover:bg-[#e5f2eb] disabled:opacity-45 transition"
              title="上传截图或拍照（支持 Ctrl+V 贴图，最多 4 张）"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              传图{anchorImages.length > 0 ? ` (${anchorImages.length}/${MAX_NOTE_IMAGES})` : ''}
            </button>
            <span className="text-[11px] text-[#5e6e66]">支持 Ctrl+V 贴图 / 拍照（最多 4 张）</span>
          </div>
          <button
            onClick={handleSave}
            disabled={(!anchorBody.trim() && anchorImages.length === 0) || !anchorSp || savingAnchor}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f8f63] px-4 py-2 text-xs font-semibold text-white hover:bg-[#247550] disabled:opacity-45 transition"
          >
            <Save className="h-3.5 w-3.5" />
            {savingAnchor ? '保存中...' : savedOk ? '已保存到「我的笔记」！' : '保存到我的笔记'}
          </button>
        </div>
      </div>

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
    </div>
  );
};
