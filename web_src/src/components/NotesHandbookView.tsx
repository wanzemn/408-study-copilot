import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookMarked,
  Download,
  Edit3,
  ImagePlus,
  Play,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ChapterItem,
  ChatImageAttachment,
  NoteCard,
  NoteCardType,
  SubjectCode,
  SubjectInfo,
} from '../types';
import { compressImageFile, extractClipboardImageFiles, MAX_NOTE_IMAGES } from '../utils/imageUtils';
import { MathMarkdown } from './MathMarkdown';

interface NotesHandbookViewProps {
  subjects: SubjectInfo[];
  chapters: ChapterItem[];
  notes: NoteCard[];
  initialChapterId?: string;
  onBack: () => void;
  onOpenChapter: (chapterId: string) => void;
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
    patch: { title?: string; body?: string; type?: NoteCardType; images?: ChatImageAttachment[] }
  ) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
  onExportMarkdown: () => void;
}

const SUBJECT_COLOR: Record<SubjectCode, string> = {
  DS: '#4a7091',
  CO: '#7e4b8e',
  OS: '#a8643e',
  CN: '#3b7c74',
  CROSS: '#9a4f70',
};

const TYPE_META: Record<
  NoteCardType,
  { label: string; hint: string; badge: string; accentBorder: string }
> = {
  feynman_anchor: {
    label: '一句话总结',
    hint: '用自己的大白话讲透核心原理',
    badge: 'bg-[#e3f4ec] text-[#1d6444] border-[#aed9c5]',
    accentBorder: 'border-l-[#2f8f63]',
  },
  pitfall_refute: {
    label: '易错避坑',
    hint: '记下做错原因与避坑口诀',
    badge: 'bg-[#fce8e8] text-[#9f1d24] border-[#eab5b7]',
    accentBorder: 'border-l-[#c8373b]',
  },
  extension_insight: {
    label: '拓展补充',
    hint: '跨科联动或原教材底层细节',
    badge: 'bg-[#e7f0f7] text-[#2c597d] border-[#bdd3e6]',
    accentBorder: 'border-l-[#4a7091]',
  },
};

export const NotesHandbookView: React.FC<NotesHandbookViewProps> = ({
  subjects,
  chapters,
  notes,
  initialChapterId = '',
  onBack,
  onOpenChapter,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
  onExportMarkdown,
}) => {
  const [subjectFilter, setSubjectFilter] = useState<SubjectCode | 'ALL' | '_OTHER'>('ALL');
  const [chapterFilter, setChapterFilter] = useState<string>(initialChapterId);
  const [typeFilter, setTypeFilter] = useState<NoteCardType | 'ALL'>('ALL');
  const [query, setQuery] = useState('');

  // Wide inline note composer
  const [showComposer, setShowComposer] = useState(false);
  const [newChapterId, setNewChapterId] = useState(initialChapterId || chapters[0]?.id || 'co_03_cache');
  const [newSubPointId, setNewSubPointId] = useState('');
  const [newType, setNewType] = useState<NoteCardType>('feynman_anchor');
  const [newTitle, setNewTitle] = useState('');
  const [newBody, setNewBody] = useState('');
  const [newImages, setNewImages] = useState<ChatImageAttachment[]>([]);
  const [newImageNotice, setNewImageNotice] = useState<string | null>(null);
  const [savingNew, setSavingNew] = useState(false);
  const newFileInputRef = useRef<HTMLInputElement | null>(null);

  // Inline note editing
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editType, setEditType] = useState<NoteCardType>('feynman_anchor');
  const [editBody, setEditBody] = useState('');
  const [editImages, setEditImages] = useState<ChatImageAttachment[]>([]);
  const [editImageNotice, setEditImageNotice] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);
  const editFileInputRef = useRef<HTMLInputElement | null>(null);

  // Fullscreen image lightbox
  const [lightboxUrl, setLightboxUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!lightboxUrl) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightboxUrl(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [lightboxUrl]);

  const addImagesToList = async (
    files: FileList | File[],
    currentCount: number,
    setter: React.Dispatch<React.SetStateAction<ChatImageAttachment[]>>,
    setNotice: React.Dispatch<React.SetStateAction<string | null>>
  ) => {
    const imgFiles = Array.from(files).filter((f) => f.type.startsWith('image/'));
    if (imgFiles.length === 0) return;
    const room = Math.max(0, MAX_NOTE_IMAGES - currentCount);
    if (room === 0) {
      const msg = `每条笔记最多附 ${MAX_NOTE_IMAGES} 张图片`;
      setNotice(msg);
      window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 3000);
      return;
    }
    setNotice(null);
    try {
      const compressed = await Promise.all(imgFiles.slice(0, room).map((f) => compressImageFile(f)));
      setter((prev) => [...prev, ...compressed].slice(0, MAX_NOTE_IMAGES));
    } catch (err: any) {
      const msg = `图片添加失败：${err?.message || '请改用常见 JPG/PNG 截图'}`;
      setNotice(msg);
      window.setTimeout(() => setNotice((cur) => (cur === msg ? null : cur)), 4000);
    }
  };

  const handleNewPaste = (e: React.ClipboardEvent) => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      addImagesToList(imgFiles, newImages.length, setNewImages, setNewImageNotice);
    }
  };

  const handleEditPaste = (e: React.ClipboardEvent) => {
    const imgFiles = extractClipboardImageFiles(e);
    if (imgFiles.length > 0) {
      e.preventDefault();
      addImagesToList(imgFiles, editImages.length, setEditImages, setEditImageNotice);
    }
  };

  const chapterMap = useMemo(() => {
    const m = new Map<string, ChapterItem>();
    chapters.forEach((c) => m.set(c.id, c));
    return m;
  }, [chapters]);

  const spNameMap = useMemo(() => {
    const m = new Map<string, string>();
    for (const ch of chapters) {
      for (const sp of ch.sub_points) m.set(sp.id, sp.name);
    }
    return m;
  }, [chapters]);

  const subjectNoteCounts = useMemo(() => {
    const cnt: Record<string, number> = { ALL: notes.length, _OTHER: 0 };
    for (const s of subjects) cnt[s.id] = 0;
    for (const n of notes) {
      const sub = chapterMap.get(n.chapter_id)?.subject;
      if (sub) cnt[sub] = (cnt[sub] || 0) + 1;
      else cnt._OTHER += 1;
    }
    return cnt;
  }, [notes, subjects, chapterMap]);

  const filteredNotes = useMemo(() => {
    const q = query.trim().toLowerCase();
    return notes.filter((n) => {
      const ch = chapterMap.get(n.chapter_id);
      if (subjectFilter === '_OTHER') {
        if (ch) return false;
      } else if (subjectFilter !== 'ALL' && ch?.subject !== subjectFilter) {
        return false;
      }
      if (chapterFilter && n.chapter_id !== chapterFilter) return false;
      if (typeFilter !== 'ALL' && n.type !== typeFilter) return false;
      if (q) {
        const spName = n.sub_point_id ? spNameMap.get(n.sub_point_id) || '' : '';
        const hay = `${n.title} ${n.body} ${ch?.title || ''} ${ch?.chapter || ''} ${spName}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [notes, subjectFilter, chapterFilter, typeFilter, query, chapterMap, spNameMap]);

  const groupedBySubject = useMemo(() => {
    const byChapter = new Map<string, NoteCard[]>();
    for (const n of filteredNotes) {
      const cid = n.chapter_id || '_other';
      const arr = byChapter.get(cid) || [];
      arr.push(n);
      byChapter.set(cid, arr);
    }

    const groups: Array<{
      groupKey: string;
      subject: { id: string; name: string; color: string };
      chapters: Array<{ chapter: ChapterItem; notes: NoteCard[] }>;
      totalNotes: number;
    }> = [];

    for (const sub of subjects) {
      const subChs: Array<{ chapter: ChapterItem; notes: NoteCard[] }> = [];
      for (const ch of chapters) {
        if (ch.subject !== sub.id) continue;
        const chNotes = byChapter.get(ch.id);
        if (chNotes && chNotes.length > 0) {
          subChs.push({ chapter: ch, notes: chNotes });
        }
      }
      if (subChs.length > 0) {
        groups.push({
          groupKey: sub.id,
          subject: sub,
          chapters: subChs,
          totalNotes: subChs.reduce((acc, x) => acc + x.notes.length, 0),
        });
      }
    }

    // Any unmapped chapter notes
    const mappedIds = new Set(chapters.map((c) => c.id));
    const orphanNotes = filteredNotes.filter((n) => !mappedIds.has(n.chapter_id));
    if (orphanNotes.length > 0) {
      groups.push({
        groupKey: '_other',
        subject: { id: '_other', name: '其他综合笔记', color: '#7e4b8e' },
        chapters: [
          {
            chapter: {
              id: '_other',
              subject: 'CROSS',
              chapter: '综合',
              title: '未归类笔记',
              wangdao_scope: '',
              textbook_depth: '',
              concept_ref: '',
              cross_links: [],
              question_count: 0,
              note_count: orphanNotes.length,
              sub_points: [],
            },
            notes: orphanNotes,
          },
        ],
        totalNotes: orphanNotes.length,
      });
    }
    return groups;
  }, [filteredNotes, subjects, chapters]);

  const coveredChaptersCount = useMemo(
    () => new Set(notes.map((n) => n.chapter_id).filter(Boolean)).size,
    [notes]
  );

  const selectedComposerChapter = chapterMap.get(newChapterId);

  const handleSaveNew = async () => {
    if ((!newBody.trim() && newImages.length === 0) || savingNew) return;
    setSavingNew(true);
    try {
      await onCreateNote({
        chapter_id: newChapterId || 'co_03_cache',
        sub_point_id: newSubPointId || undefined,
        type: newType,
        title: newTitle.trim() || TYPE_META[newType].label,
        body: newBody.trim(),
        ...(newImages.length > 0 ? { images: newImages } : {}),
      });
      setNewTitle('');
      setNewBody('');
      setNewSubPointId('');
      setNewImages([]);
      setNewImageNotice(null);
      setShowComposer(false);
    } finally {
      setSavingNew(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-5 p-5 sm:p-6">
      {/* Top Action Header */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-3 py-1.5 text-xs text-[#4f4740] hover:bg-[#ebe5dc]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            返回图谱 / 考纲
          </button>
          <div>
            <h1 className="flex items-center gap-2 text-base font-bold text-[#2b2523]">
              <BookMarked className="h-4 w-4 text-[#2f8f63]" />
              408 个人冲刺笔记手册
            </h1>
            <div className="text-[11px] text-[#7a7067]">
              共 {notes.length} 条浓缩笔记 · 覆盖 {coveredChaptersCount} 个章节 · 按考纲章节自动归类
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowComposer((v) => !v)}
            className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f8f63] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#247550] transition"
          >
            <Plus className="h-3.5 w-3.5" />
            新建笔记
          </button>
          <button
            onClick={onExportMarkdown}
            disabled={notes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-[#4c443d] hover:bg-[#ebe5dc] disabled:opacity-45 transition"
            title="导出为 Obsidian 兼容 Markdown 文件"
          >
            <Download className="h-3.5 w-3.5 text-[#7e4b8e]" />
            导出 Markdown
          </button>
          <button
            onClick={() => window.print()}
            disabled={filteredNotes.length === 0}
            className="inline-flex items-center gap-1.5 rounded-xl border border-[#d6cfc5] bg-[#faf8f4] px-3 py-1.5 text-xs font-medium text-[#4c443d] hover:bg-[#ebe5dc] disabled:opacity-45 transition"
            title="打印或另存为 PDF 考前速览薄册子"
          >
            <Printer className="h-3.5 w-3.5 text-[#4a7091]" />
            打印 / 存 PDF
          </button>
        </div>
      </div>

      {/* Print-only clean booklet title */}
      <div className="hidden print:block border-b border-[#ccc] pb-3 mb-4">
        <h1 className="text-xl font-bold text-black">408 个人冲刺笔记手册</h1>
        <p className="text-xs text-[#555] mt-1">
          共 {filteredNotes.length} 条 · 导出日期 {new Date().toISOString().slice(0, 10)}
        </p>
      </div>

      {/* Wide Inline Note Composer */}
      {showComposer && (
        <div className="no-print rounded-2xl border border-[#aed9c5] bg-[#f2f8f5] p-4 space-y-3 shadow-xs">
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-[#1d6444]">新建浓缩笔记（支持 $LaTeX$ 公式与 Markdown）</span>
            <button
              onClick={() => setShowComposer(false)}
              className="text-[#7a7067] hover:text-[#2b2523]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            <select
              value={newChapterId}
              onChange={(e) => {
                setNewChapterId(e.target.value);
                setNewSubPointId('');
              }}
              className="rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#2b2523] outline-none"
            >
              {subjects.map((sub) => (
                <optgroup key={sub.id} label={sub.name}>
                  {chapters
                    .filter((c) => c.subject === sub.id)
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.chapter} · {c.title}
                      </option>
                    ))}
                </optgroup>
              ))}
            </select>
            <select
              value={newSubPointId}
              onChange={(e) => setNewSubPointId(e.target.value)}
              className="rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#2b2523] outline-none"
            >
              <option value="">关联微考点（可选）</option>
              {(selectedComposerChapter?.sub_points || []).map((sp) => (
                <option key={sp.id} value={sp.id}>
                  {sp.name}
                </option>
              ))}
            </select>
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as NoteCardType)}
              className="rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-2.5 py-1.5 text-xs text-[#2b2523] outline-none"
            >
              <option value="feynman_anchor">一句话总结（核心原理）</option>
              <option value="pitfall_refute">易错避坑（错题陷阱）</option>
              <option value="extension_insight">拓展补充（跨科延伸）</option>
            </select>
          </div>
          <input
            value={newTitle}
            onChange={(e) => setNewTitle(e.target.value)}
            onPaste={handleNewPaste}
            placeholder="标题（如：读缺失换出脏块同样必须写回主存）"
            className="w-full rounded-lg border border-[#cfe0d7] bg-[#faf8f4] px-3 py-2 text-xs text-[#2b2523] placeholder-[#9a9288] outline-none focus:border-[#2f8f63]"
          />
          <textarea
            value={newBody}
            onChange={(e) => setNewBody(e.target.value)}
            onPaste={handleNewPaste}
            rows={3}
            placeholder="用 1～3 句大白话写清关键因果或避坑判断条件（支持 Ctrl+V 贴截图或下方传图/拍照）..."
            className="w-full resize-y rounded-lg border border-[#cfe0d7] bg-[#faf8f4] p-3 text-xs leading-relaxed text-[#2b2523] placeholder-[#9a9288] outline-none focus:border-[#2f8f63]"
          />
          <input
            ref={newFileInputRef}
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files) {
                addImagesToList(e.target.files, newImages.length, setNewImages, setNewImageNotice);
              }
              e.target.value = '';
            }}
          />
          {newImages.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {newImages.map((im) => (
                <div
                  key={im.id}
                  className="group relative h-16 w-16 overflow-hidden rounded-lg border border-[#aed9c5] bg-white"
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
                    onClick={() => setNewImages((prev) => prev.filter((x) => x.id !== im.id))}
                    className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                    title="移除图片"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
          {newImageNotice && <div className="text-[11px] text-[#c8373b]">{newImageNotice}</div>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => newFileInputRef.current?.click()}
                disabled={newImages.length >= MAX_NOTE_IMAGES}
                className="inline-flex items-center gap-1 rounded-lg border border-[#b9d9c8] bg-[#faf8f4] px-2.5 py-1.5 text-xs font-medium text-[#1d6444] hover:bg-[#e5f2eb] disabled:opacity-45 transition"
                title="上传图片或拍照（支持 Ctrl+V 粘贴截图，最多 4 张）"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                传图{newImages.length > 0 ? ` (${newImages.length}/${MAX_NOTE_IMAGES})` : ''}
              </button>
              <span className="text-[11px] text-[#6d7d74]">支持 Ctrl+V 贴图 / 拍照（最多 4 张）</span>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => {
                  setShowComposer(false);
                  setNewImageNotice(null);
                }}
                className="rounded-lg px-3 py-1.5 text-xs text-[#6f665e] hover:bg-[#e5eee9]"
              >
                取消
              </button>
              <button
                onClick={handleSaveNew}
                disabled={(!newBody.trim() && newImages.length === 0) || savingNew}
                className="rounded-lg bg-[#2f8f63] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#247550] disabled:opacity-45"
              >
                {savingNew ? '保存中...' : '保存笔记'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Filter & Search Bar */}
      <div className="no-print space-y-2.5 rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-3.5 shadow-2xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Subject Filter */}
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#e3ddd3] bg-[#f1ece4] p-0.5">
            <button
              onClick={() => {
                setSubjectFilter('ALL');
                setChapterFilter('');
              }}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                subjectFilter === 'ALL'
                  ? 'bg-[#7e4b8e] text-white'
                  : 'text-[#5c534b] hover:bg-[#e6dfd6]'
              }`}
            >
              全部四科 ({subjectNoteCounts.ALL || 0})
            </button>
            {subjects.map((s) => (
              <button
                key={s.id}
                onClick={() => {
                  setSubjectFilter(s.id);
                  setChapterFilter('');
                }}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  subjectFilter === s.id
                    ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                    : 'text-[#5c534b] hover:bg-[#e6dfd6]'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SUBJECT_COLOR[s.id] }} />
                {s.id === 'CROSS' ? '跨科桥' : s.id}
                <span className="text-[10.5px] opacity-65">({subjectNoteCounts[s.id] || 0})</span>
              </button>
            ))}
            {subjectNoteCounts._OTHER > 0 && (
              <button
                onClick={() => {
                  setSubjectFilter('_OTHER');
                  setChapterFilter('');
                }}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  subjectFilter === '_OTHER'
                    ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                    : 'text-[#5c534b] hover:bg-[#e6dfd6]'
                }`}
              >
                <span className="h-2 w-2 rounded-full bg-[#7e4b8e]" />
                其他
                <span className="text-[10.5px] opacity-65">({subjectNoteCounts._OTHER})</span>
              </button>
            )}
          </div>

          {/* Search */}
          <div className="flex w-full items-center rounded-xl border border-[#ddd6cc] bg-[#f4f1ea] px-3 py-1.5 focus-within:border-[#7e4b8e] sm:w-64">
            <Search className="mr-2 h-3.5 w-3.5 text-[#8c8177]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜笔记标题、正文或考点..."
              className="w-full bg-transparent text-xs text-[#2b2523] placeholder-[#9b9085] outline-none"
            />
            {query && (
              <button onClick={() => setQuery('')} className="text-[#8c8177] hover:text-[#2b2523]">
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Type Filter + Active Chapter Filter Chip */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['ALL', 'feynman_anchor', 'pitfall_refute', 'extension_insight'] as const).map((t) => (
              <button
                key={t}
                onClick={() => setTypeFilter(t)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  typeFilter === t
                    ? 'border-[#7e4b8e] bg-[#f3eaf6] text-[#6d3b7d]'
                    : 'border-[#e3ddd3] bg-[#f4f1ea] text-[#6f665e] hover:bg-[#eae3d9]'
                }`}
              >
                {t === 'ALL' ? '全部分类' : TYPE_META[t].label}
              </button>
            ))}
          </div>

          {chapterFilter && (
            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[#d6bddf] bg-[#f3eaf6] px-2.5 py-1 text-[11px] font-medium text-[#6d3b7d]">
              仅看章节：{chapterMap.get(chapterFilter)?.title || chapterFilter}
              <button onClick={() => setChapterFilter('')} className="hover:text-[#2b2523]">
                <X className="h-3 w-3" />
              </button>
            </span>
          )}
        </div>
      </div>

      {/* Main Structured Handbook Content */}
      {groupedBySubject.length === 0 ? (
        <div className="rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-10 text-center space-y-3">
          <BookMarked className="mx-auto h-9 w-9 text-[#9b9187]" />
          <div className="text-sm font-semibold text-[#2b2523]">
            {notes.length === 0 ? '还没有记下任何浓缩笔记' : '当前筛选条件下没有匹配的笔记'}
          </div>
          <p className="mx-auto max-w-md text-xs leading-relaxed text-[#7a7067]">
            {notes.length === 0
              ? '刷完题悟出一个底层规律、踩坑总结出一句避坑口诀，或在右侧外脑助手聊出精华时，随手记 1～2 句。这里会自动按四科与考纲章节帮你整理成考前 10 分钟速览手册，并支持导出 Markdown 和打印 PDF。'
              : '可以清空搜索词或切换回「全部四科 / 全部分类」查看全部笔记。'}
          </p>
          {notes.length === 0 && (
            <button
              onClick={() => setShowComposer(true)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#2f8f63] px-4 py-2 text-xs font-semibold text-white hover:bg-[#247550] transition"
            >
              <Plus className="h-3.5 w-3.5" />
              写下第一条笔记
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-6 pb-8">
          {groupedBySubject.map((group) => (
            <section key={group.groupKey} className="space-y-3">
              {/* Subject Header */}
              <div className="flex items-center justify-between border-b border-[#ddd6cc] pb-1.5">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full"
                    style={{ backgroundColor: SUBJECT_COLOR[group.subject.id as SubjectCode] || group.subject.color }}
                  />
                  <h2 className="text-sm font-bold text-[#2b2523]">{group.subject.name}</h2>
                  <span className="text-xs text-[#7a7067]">
                    {group.chapters.length} 章 · {group.totalNotes} 条
                  </span>
                </div>
              </div>

              {/* Chapters inside Subject */}
              <div className="space-y-4">
                {group.chapters.map(({ chapter, notes: chNotes }) => (
                  <div
                    key={chapter.id}
                    className="rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] overflow-hidden print:overflow-visible shadow-2xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#ebe5dc] bg-[#f2ede5]/80 px-4 py-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[11px] font-medium text-[#7a7067]">{chapter.chapter}</span>
                        <span className="text-xs font-bold text-[#2b2523]">{chapter.title}</span>
                        <span className="rounded-full bg-[#e6dfd6] px-2 py-0.5 text-[10px] text-[#5c534b]">
                          {chNotes.length} 条
                        </span>
                      </div>
                      {chapter.question_count > 0 && (
                        <button
                          onClick={() => onOpenChapter(chapter.id)}
                          className="no-print inline-flex items-center gap-1 rounded-lg border border-[#d6bddf] bg-[#f3eaf6] px-2.5 py-1 text-[11px] font-medium text-[#6d3b7d] hover:bg-[#e8d7ef] transition"
                        >
                          <Play className="h-3 w-3 fill-current" />
                          去刷本章 ({chapter.question_count}题)
                        </button>
                      )}
                    </div>

                    <div className="divide-y divide-[#eee8df]">
                      {chNotes.map((n) => {
                        const meta = TYPE_META[n.type] || TYPE_META.feynman_anchor;
                        const spLabel = n.sub_point_id ? spNameMap.get(n.sub_point_id) || n.sub_point_id : '';
                        const isEditing = editingId === n.note_id;
                        return (
                          <article
                            key={n.note_id}
                            className={`border-l-[3px] ${meta.accentBorder} px-4 py-3.5 space-y-2`}
                          >
                            {isEditing ? (
                              <div className="no-print space-y-2">
                                <div className="flex flex-wrap gap-2">
                                  <input
                                    value={editTitle}
                                    onChange={(e) => setEditTitle(e.target.value)}
                                    onPaste={handleEditPaste}
                                    className="min-w-0 flex-1 rounded-lg border border-[#7e4b8e] bg-[#f4f1ea] px-2.5 py-1.5 text-xs font-semibold text-[#2b2523] outline-none"
                                  />
                                  <select
                                    value={editType}
                                    onChange={(e) => setEditType(e.target.value as NoteCardType)}
                                    className="rounded-lg border border-[#d6cfc5] bg-[#f4f1ea] px-2 py-1 text-xs text-[#4c443d] outline-none"
                                  >
                                    <option value="feynman_anchor">一句话总结</option>
                                    <option value="pitfall_refute">易错避坑</option>
                                    <option value="extension_insight">拓展补充</option>
                                  </select>
                                </div>
                                <textarea
                                  value={editBody}
                                  onChange={(e) => setEditBody(e.target.value)}
                                  onPaste={handleEditPaste}
                                  rows={3}
                                  placeholder="编辑正文，支持 Ctrl+V 粘贴图片..."
                                  className="w-full rounded-lg border border-[#7e4b8e] bg-[#f4f1ea] p-2.5 text-xs leading-relaxed text-[#2b2523] outline-none"
                                />
                                <input
                                  ref={editFileInputRef}
                                  type="file"
                                  accept="image/*"
                                  multiple
                                  className="hidden"
                                  onChange={(e) => {
                                    if (e.target.files) {
                                      addImagesToList(e.target.files, editImages.length, setEditImages, setEditImageNotice);
                                    }
                                    e.target.value = '';
                                  }}
                                />
                                {editImages.length > 0 && (
                                  <div className="flex flex-wrap gap-2">
                                    {editImages.map((im) => (
                                      <div
                                        key={im.id}
                                        className="group relative h-16 w-16 overflow-hidden rounded-lg border border-[#d6bddf] bg-white"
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
                                          onClick={() => setEditImages((prev) => prev.filter((x) => x.id !== im.id))}
                                          className="absolute right-0.5 top-0.5 rounded-full bg-[#2b2523]/75 p-0.5 text-white hover:bg-[#c8373b]"
                                          title="移除图片"
                                        >
                                          <X className="h-2.5 w-2.5" />
                                        </button>
                                      </div>
                                    ))}
                                  </div>
                                )}
                                {editImageNotice && <div className="text-[11px] text-[#c8373b]">{editImageNotice}</div>}
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => editFileInputRef.current?.click()}
                                    disabled={editImages.length >= MAX_NOTE_IMAGES}
                                    className="inline-flex items-center gap-1 rounded-lg border border-[#d6cfc5] bg-[#f4f1ea] px-2.5 py-1 text-xs font-medium text-[#5c534b] hover:bg-[#eae3d9] disabled:opacity-45 transition"
                                    title="添加附图或拍照（支持 Ctrl+V 贴图，最多 4 张）"
                                  >
                                    <ImagePlus className="h-3.5 w-3.5 text-[#7e4b8e]" />
                                    传图{editImages.length > 0 ? ` (${editImages.length}/${MAX_NOTE_IMAGES})` : ''}
                                  </button>
                                  <div className="flex justify-end gap-2">
                                    <button
                                      onClick={() => {
                                        setEditingId(null);
                                        setEditImages([]);
                                        setEditImageNotice(null);
                                      }}
                                      className="rounded-lg px-3 py-1 text-xs text-[#6f665e] hover:bg-[#ebe5dc]"
                                    >
                                      取消
                                    </button>
                                    <button
                                      disabled={(!editBody.trim() && editImages.length === 0) || savingEdit}
                                      onClick={async () => {
                                        const trimmedBody = editBody.trim();
                                        if ((!trimmedBody && editImages.length === 0) || savingEdit) return;
                                        setSavingEdit(true);
                                        try {
                                          await onUpdateNote(n.note_id, {
                                            title: editTitle.trim() || TYPE_META[editType].label,
                                            type: editType,
                                            body: trimmedBody,
                                            images: editImages,
                                          });
                                          setEditingId(null);
                                          setEditImages([]);
                                          setEditImageNotice(null);
                                        } finally {
                                          setSavingEdit(false);
                                        }
                                      }}
                                      className="rounded-lg bg-[#7e4b8e] px-3.5 py-1 text-xs font-semibold text-white hover:bg-[#6a3d78] disabled:opacity-45"
                                    >
                                      {savingEdit ? '保存中...' : '保存修改'}
                                    </button>
                                  </div>
                                </div>
                              </div>
                            ) : (
                              <>
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                  <div className="flex flex-wrap items-center gap-2">
                                    <span
                                      className={`rounded border px-1.5 py-0.5 text-[10.5px] font-medium ${meta.badge}`}
                                    >
                                      {meta.label}
                                    </span>
                                    <h3 className="text-[13px] font-semibold text-[#2b2523]">
                                      {n.title.replace(/^\[[^\]]+\]\s*/, '')}
                                    </h3>
                                    {spLabel && (
                                      <span className="rounded bg-[#f1ece4] px-2 py-0.5 text-[10.5px] text-[#6f665e]">
                                        {spLabel}
                                      </span>
                                    )}
                                  </div>

                                  <div className="no-print flex items-center gap-2">
                                    <span className="font-mono text-[10px] text-[#9b9187]">
                                      {(n.created_at || '').slice(0, 10)}
                                    </span>
                                    <button
                                      onClick={() => {
                                        setEditingId(n.note_id);
                                        setEditTitle(n.title.replace(/^\[[^\]]+\]\s*/, ''));
                                        setEditType(n.type);
                                        setEditBody(n.body);
                                        setEditImages(n.images ? [...n.images] : []);
                                        setEditImageNotice(null);
                                      }}
                                      className="rounded p-1 text-[#8d8379] hover:bg-[#ece6dd] hover:text-[#4a7091]"
                                      title="编辑笔记"
                                    >
                                      <Edit3 className="h-3.5 w-3.5" />
                                    </button>
                                    <button
                                      onClick={() => onDeleteNote(n.note_id)}
                                      className="rounded p-1 text-[#8d8379] hover:bg-[#fce8e8] hover:text-[#c8373b]"
                                      title="删除笔记"
                                    >
                                      <Trash2 className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                </div>

                                {n.body?.trim() && (
                                  <div className="text-[13px] leading-relaxed text-[#3e3633]">
                                    <MathMarkdown text={n.body} />
                                  </div>
                                )}

                                {n.images && n.images.length > 0 && (
                                  <div className="mt-2 flex flex-wrap gap-2 print:mt-2 print:gap-3">
                                    {n.images.map((im) => (
                                      <button
                                        key={im.id}
                                        type="button"
                                        onClick={() => setLightboxUrl(im.data_url)}
                                        className="group overflow-hidden rounded-xl border border-[#ddd6cc] bg-white p-0.5 shadow-2xs transition hover:border-[#7e4b8e] print:rounded-none print:border-[#ccc] print:p-0 print:shadow-none"
                                        title="点击放大查看原图"
                                      >
                                        <img
                                          src={im.data_url}
                                          alt={im.name || '笔记附图'}
                                          loading="lazy"
                                          className="note-print-img h-24 w-24 rounded-[10px] object-cover transition group-hover:scale-[1.03] print:h-auto print:w-auto print:max-h-72 print:max-w-full print:rounded-none print:object-contain"
                                        />
                                      </button>
                                    ))}
                                  </div>
                                )}
                              </>
                            )}
                          </article>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ))}
        </div>
      )}

      {/* Fullscreen Image Lightbox Preview */}
      {lightboxUrl && (
        <div
          onClick={() => setLightboxUrl(null)}
          className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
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
