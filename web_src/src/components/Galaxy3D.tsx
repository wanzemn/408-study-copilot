import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  Compass,
  Eye,
  Flame,
  ListTree,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Sparkles,
  Table2,
  X,
} from 'lucide-react';
import type {
  ChapterItem,
  CrossEdge,
  MasteryStatus,
  SubjectCode,
  SubjectInfo,
  SubPointItem,
} from '../types';

interface Galaxy3DProps {
  subjects: SubjectInfo[];
  chapters: ChapterItem[];
  crossEdges: CrossEdge[];
  onOpenChapter: (chapterId: string, focusSubPoint?: string) => void;
  onOpenNotes?: (chapterId?: string) => void;
  onPinSubPoint: (sp: SubPointItem) => void;
  onQuickOverride: (spId: string, action: 'ignore_false_positive' | 'mark_mastered') => void;
}

interface GraphNode {
  sp: SubPointItem;
  // 2D Obsidian planar coordinates (primary default)
  x2: number;
  y2: number;
  // 3D spatial coordinates (optional 3D mode)
  x3: number;
  y3: number;
  z3: number;
  baseRadius: number;
  isChapterLead: boolean;
}

interface ScreenNode {
  idx: number;
  node: GraphNode;
  sx: number;
  sy: number;
  r: number;
  depth: number;
  scale: number;
  dimmed: boolean;
}

const SUBJECT_CENTERS_2D: Record<SubjectCode, [number, number]> = {
  DS: [-330, -175],
  CO: [330, -175],
  OS: [310, 195],
  CN: [-310, 195],
  CROSS: [0, 8],
};

const SUBJECT_CENTERS_3D: Record<SubjectCode, [number, number, number]> = {
  DS: [-235, -110, 95],
  CO: [235, -95, -80],
  OS: [215, 130, 115],
  CN: [-215, 125, -105],
  CROSS: [0, 0, 0],
};

const SUBJECT_COLOR: Record<SubjectCode, string> = {
  DS: '#4a7091',
  CO: '#7e4b8e',
  OS: '#a8643e',
  CN: '#3b7c74',
  CROSS: '#9a4f70',
};

const STATUS_META: Record<
  MasteryStatus,
  { color: string; label: string; badgeClass: string }
> = {
  unlearned: {
    color: '#5b5e66',
    label: '未学',
    badgeClass: 'bg-[#ebe6de] text-[#6f665e] border-[#d7cfc4]',
  },
  red: {
    color: '#c8373b',
    label: '红 · 盲区',
    badgeClass: 'bg-[#fce8e8] text-[#9f1d24] border-[#eab5b7]',
  },
  yellow: {
    color: '#c27803',
    label: '黄 · 蒙对/波动',
    badgeClass: 'bg-[#fef3dc] text-[#8c5300] border-[#ebd19a]',
  },
  light_green: {
    color: '#2f8f63',
    label: '浅绿 · 刷通',
    badgeClass: 'bg-[#e3f4ec] text-[#1d6444] border-[#aed9c5]',
  },
  dark_green: {
    color: '#0f6649',
    label: '深绿 · 已讲透',
    badgeClass: 'bg-[#d1ede2] text-[#0a4d36] border-[#7fc4aa]',
  },
};

function seededRandom(seedStr: string): () => number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return () => {
    h += 0x6d2b79f5;
    let t = Math.imul(h ^ (h >>> 15), 1 | h);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function buildGraphLayout(chapters: ChapterItem[], crossEdges: CrossEdge[]): {
  nodes: GraphNode[];
  edges: Array<{ a: number; b: number; cross: boolean; label?: string }>;
} {
  const nodes: GraphNode[] = [];
  const idxById = new Map<string, number>();

  // Group chapters by subject to arrange cleanly in radial arcs in 2D
  const bySubject: Record<SubjectCode, ChapterItem[]> = { DS: [], CO: [], OS: [], CN: [], CROSS: [] };
  chapters.forEach((ch) => bySubject[ch.subject].push(ch));

  const chPos2D = new Map<string, [number, number]>();
  (Object.keys(bySubject) as SubjectCode[]).forEach((subj) => {
    const list = bySubject[subj];
    const [scx, scy] = SUBJECT_CENTERS_2D[subj];
    list.forEach((ch, i) => {
      if (subj === 'CROSS') {
        const ang = (i / Math.max(1, list.length)) * Math.PI * 2 - Math.PI / 4;
        chPos2D.set(ch.id, [scx + Math.cos(ang) * 78, scy + Math.sin(ang) * 58]);
      } else {
        const ring = i < 5 ? 0 : 1;
        const idxInRing = ring === 0 ? i : i - 5;
        const countInRing = ring === 0 ? Math.min(5, list.length) : Math.max(1, list.length - 5);
        const rad = ring === 0 ? 78 : 158;
        const ang = (idxInRing / countInRing) * Math.PI * 2 + (ring * 0.45);
        chPos2D.set(ch.id, [scx + Math.cos(ang) * rad * 1.15, scy + Math.sin(ang) * rad * 0.88]);
      }
    });
  });

  chapters.forEach((ch, chIdx) => {
    const [cx2, cy2] = chPos2D.get(ch.id) || [0, 0];
    const center3 = SUBJECT_CENTERS_3D[ch.subject] || [0, 0, 0];
    const rand3 = seededRandom(ch.id);
    const phi = rand3() * Math.PI * 2;
    const costheta = rand3() * 2 - 1;
    const u = Math.cbrt(rand3());
    const spread3 = ch.subject === 'CROSS' ? 66 : 122;
    const cx3 = center3[0] + spread3 * u * Math.sin(Math.acos(costheta)) * Math.cos(phi);
    const cy3 = center3[1] + spread3 * u * Math.sin(Math.acos(costheta)) * Math.sin(phi);
    const cz3 = center3[2] + spread3 * u * costheta;

    ch.sub_points.forEach((sp, spIdx) => {
      const r2 = seededRandom(`${ch.id}_${sp.id}_${chIdx}_${spIdx}`);
      const a = (spIdx / Math.max(1, ch.sub_points.length)) * Math.PI * 2 + r2() * 0.35;
      let x2 = cx2 + Math.cos(a) * 34;
      let y2 = cy2 + Math.sin(a) * 28;
      let x3 = cx3 + Math.cos(a) * 36;
      let y3 = cy3 + Math.sin(a) * 36;
      let z3 = cz3 + (r2() - 0.5) * 44;

      // Red weak points drift gently toward center for immediate salience
      if (sp.status === 'red') {
        x2 *= 0.56;
        y2 *= 0.56;
        x3 *= 0.46;
        y3 *= 0.46;
        z3 *= 0.46;
      } else if (sp.status === 'yellow') {
        x2 *= 0.78;
        y2 *= 0.78;
        x3 *= 0.72;
        y3 *= 0.72;
        z3 *= 0.72;
      }

      const baseRadius =
        sp.status === 'red'
          ? 8.5
          : sp.status === 'yellow'
          ? 7.2
          : sp.status === 'dark_green'
          ? 7.2
          : sp.has_questions
          ? 6.4
          : 4.8;

      idxById.set(sp.id, nodes.length);
      nodes.push({
        sp,
        x2,
        y2,
        x3,
        y3,
        z3,
        baseRadius,
        isChapterLead: spIdx === 0,
      });
    });
  });

  const edges: Array<{ a: number; b: number; cross: boolean; label?: string }> = [];
  chapters.forEach((ch) => {
    for (let i = 0; i < ch.sub_points.length - 1; i++) {
      const a = idxById.get(ch.sub_points[i].id);
      const b = idxById.get(ch.sub_points[i + 1].id);
      if (a !== undefined && b !== undefined) edges.push({ a, b, cross: false });
    }
  });
  crossEdges.forEach((ce) => {
    const a = idxById.get(ce.from);
    const b = idxById.get(ce.to);
    if (a !== undefined && b !== undefined) edges.push({ a, b, cross: true, label: ce.label });
  });

  // Run crisp 2D Obsidian force-directed relaxation with collision separation (ZERO overlapping dots!)
  const n = nodes.length;
  const vx2 = new Float64Array(n);
  const vy2 = new Float64Array(n);
  for (let iter = 0; iter < 95; iter++) {
    const alpha = 1 - iter / 110;
    for (let i = 0; i < n; i++) {
      const ni = nodes[i];
      for (let j = i + 1; j < n; j++) {
        const nj = nodes[j];
        let dx = ni.x2 - nj.x2;
        let dy = ni.y2 - nj.y2;
        const d2 = dx * dx + dy * dy + 1;
        const dist = Math.sqrt(d2);
        // Hard collision cushion (min 34px spacing between node centers)
        if (dist < 38) {
          const push = ((38 - dist) * 0.42) / dist;
          vx2[i] += dx * push;
          vy2[i] += dy * push;
          vx2[j] -= dx * push;
          vy2[j] -= dy * push;
        }
        if (d2 < 36000) {
          const rep = (780 / d2) * alpha;
          vx2[i] += (dx / dist) * rep;
          vy2[i] += (dy / dist) * rep;
          vx2[j] -= (dx / dist) * rep;
          vy2[j] -= (dy / dist) * rep;
        }
      }
    }
    for (const e of edges) {
      const na = nodes[e.a];
      const nb = nodes[e.b];
      const dx = nb.x2 - na.x2;
      const dy = nb.y2 - na.y2;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const target = e.cross ? 220 : 54;
      const k = e.cross ? 0.008 : 0.055;
      const f = (dist - target) * k * alpha;
      vx2[e.a] += (dx / dist) * f;
      vy2[e.a] += (dy / dist) * f;
      vx2[e.b] -= (dx / dist) * f;
      vy2[e.b] -= (dy / dist) * f;
    }
    for (let i = 0; i < n; i++) {
      const nd = nodes[i];
      const [tcx, tcy] =
        nd.sp.status === 'red'
          ? [0, 0]
          : SUBJECT_CENTERS_2D[nd.sp.subject];
      const g = nd.sp.status === 'red' ? 0.032 : 0.018;
      vx2[i] += (tcx - nd.x2) * g * alpha;
      vy2[i] += (tcy - nd.y2) * g * alpha;
      vx2[i] *= 0.76;
      vy2[i] *= 0.76;
      nd.x2 += vx2[i];
      nd.y2 += vy2[i];
    }
  }

  return { nodes, edges };
}

export const Galaxy3D: React.FC<Galaxy3DProps> = ({
  subjects,
  chapters,
  crossEdges,
  onOpenChapter,
  onOpenNotes,
  onPinSubPoint,
  onQuickOverride,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [viewDim, setViewDim] = useState<'2D' | '3D' | 'TABLE'>('2D');
  const [subjectFilter, setSubjectFilter] = useState<SubjectCode | 'ALL'>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'WEAK' | 'READY'>('ALL');
  const [searchQuery, setSearchQuery] = useState('');
  const [autoOrbit, setAutoOrbit] = useState(true);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [showCatalog, setShowCatalog] = useState(false);
  const [catalogSubject, setCatalogSubject] = useState<SubjectCode>('DS');

  const totalQuestions = useMemo(
    () => chapters.reduce((acc, c) => acc + (c.question_count || 0), 0),
    [chapters]
  );

  // 2D Obsidian camera (pan + cursor-centered zoom)
  const cam2DRef = useRef({
    panX: 0,
    panY: 0,
    zoom: 0.88,
    targetPanX: 0,
    targetPanY: 0,
    targetZoom: 0.88,
  });

  // 3D optional orbit camera
  const cam3DRef = useRef({
    yaw: 0.42,
    pitch: 0.22,
    zoom: 1.0,
    targetYaw: 0.42,
    targetPitch: 0.22,
    targetZoom: 1.0,
  });

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    nodeIdx: number | null;
    lastX: number;
    lastY: number;
  }>({ active: false, moved: false, nodeIdx: null, lastX: 0, lastY: 0 });

  // Multi-touch pinch-to-zoom state for iPad / Android tablets
  const pointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchDistRef = useRef<number | null>(null);

  const screenNodesRef = useRef<ScreenNode[]>([]);

  const { nodes, edges } = useMemo(
    () => buildGraphLayout(chapters, crossEdges),
    [chapters, crossEdges]
  );

  // Keep mutable positions so user can drag individual nodes in 2D Obsidian style!
  const nodesRef = useRef<GraphNode[]>(nodes);
  useEffect(() => {
    nodesRef.current = nodes.map((n) => ({ ...n }));
  }, [nodes]);

  const chapterById = useMemo(() => {
    const m = new Map<string, ChapterItem>();
    chapters.forEach((c) => m.set(c.id, c));
    return m;
  }, [chapters]);

  const searchMatches = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return nodes
      .filter(
        (n) =>
          n.sp.name.toLowerCase().includes(q) ||
          n.sp.chapter_title.toLowerCase().includes(q) ||
          n.sp.id.toLowerCase().includes(q)
      )
      .slice(0, 8);
  }, [nodes, searchQuery]);

  const selectedNode = useMemo(() => {
    if (!selectedId) return null;
    return nodes.find((n) => n.sp.id === selectedId) || null;
  }, [nodes, selectedId]);
  const selectedChapter = selectedNode ? chapterById.get(selectedNode.sp.chapter_id) || null : null;

  const filteredSyllabusGroups = useMemo(() => {
    const qLower = searchQuery.trim().toLowerCase();
    return subjects
      .filter((s) => subjectFilter === 'ALL' || s.id === subjectFilter)
      .map((sub) => {
        const subChapters = chapters
          .filter((c) => c.subject === sub.id)
          .map((ch) => {
            const matchedSps = ch.sub_points.filter((sp) => {
              const matchStat =
                statusFilter === 'ALL' ||
                (statusFilter === 'WEAK' && (sp.status === 'red' || sp.status === 'yellow')) ||
                (statusFilter === 'READY' && sp.has_questions);
              const matchSearch =
                !qLower ||
                sp.name.toLowerCase().includes(qLower) ||
                sp.id.toLowerCase().includes(qLower) ||
                ch.title.toLowerCase().includes(qLower) ||
                ch.chapter.toLowerCase().includes(qLower);
              return matchStat && matchSearch;
            });
            return { chapter: ch, subPoints: matchedSps };
          })
          .filter((item) => item.subPoints.length > 0);

        const allSps = subChapters.flatMap((x) => x.subPoints);
        return {
          subject: sub,
          chapters: subChapters,
          totalSp: allSps.length,
          redCount: allSps.filter((sp) => sp.status === 'red').length,
          yellowCount: allSps.filter((sp) => sp.status === 'yellow').length,
          greenCount: allSps.filter((sp) => sp.status === 'light_green' || sp.status === 'dark_green').length,
        };
      })
      .filter((g) => g.chapters.length > 0);
  }, [subjects, chapters, subjectFilter, statusFilter, searchQuery]);

  useEffect(() => {
    if (!selectedId) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedId(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectedId]);

  const focusNode = (spId: string) => {
    const nd = nodesRef.current.find((n) => n.sp.id === spId);
    if (nd) {
      if (subjectFilter !== 'ALL' && nd.sp.subject !== subjectFilter) {
        setSubjectFilter('ALL');
      }
      if (
        (statusFilter === 'WEAK' && nd.sp.status !== 'red' && nd.sp.status !== 'yellow') ||
        (statusFilter === 'READY' && !nd.sp.has_questions)
      ) {
        setStatusFilter('ALL');
      }
    }
    setSelectedId(spId);
    if (viewDim === 'TABLE') {
      window.setTimeout(() => {
        document.getElementById(`sp-row-${spId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 60);
      return;
    }
    if (!nd) return;
    if (viewDim === '2D') {
      cam2DRef.current.targetZoom = 1.45;
      cam2DRef.current.targetPanX = -nd.x2 * 1.45;
      cam2DRef.current.targetPanY = -nd.y2 * 1.45;
    } else {
      setAutoOrbit(false);
      cam3DRef.current.targetYaw = Math.atan2(-nd.x3, nd.z3 || 1);
      const horiz = Math.sqrt(nd.x3 * nd.x3 + nd.z3 * nd.z3) || 1;
      cam3DRef.current.targetPitch = Math.max(-1.1, Math.min(1.1, Math.atan2(nd.y3, horiz) * 0.6));
      cam3DRef.current.targetZoom = Math.max(cam3DRef.current.targetZoom, 1.25);
    }
  };

  useEffect(() => {
    if (viewDim === 'TABLE') return;
    let rafId = 0;

    const render = (timeMs: number) => {
      const canvas = canvasRef.current;
      const container = containerRef.current;
      if (!canvas || !container) {
        rafId = requestAnimationFrame(render);
        return;
      }

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = container.getBoundingClientRect();
      const width = Math.max(300, Math.floor(rect.width));
      const height = Math.max(300, Math.floor(rect.height));

      if (canvas.width !== Math.floor(width * dpr) || canvas.height !== Math.floor(height * dpr)) {
        canvas.width = Math.floor(width * dpr);
        canvas.height = Math.floor(height * dpr);
      }

      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.save();
      ctx.scale(dpr, dpr);

      // Authentic pure Obsidian warm paper backdrop (#F4F1EA)
      ctx.fillStyle = '#f4f1ea';
      ctx.fillRect(0, 0, width, height);

      const curNodes = nodesRef.current;
      const qLower = searchQuery.trim().toLowerCase();
      const activeId = hoveredId || selectedId;
      const connectedToActive = new Set<string>();
      if (activeId) {
        connectedToActive.add(activeId);
        for (const e of edges) {
          const idA = curNodes[e.a]?.sp.id;
          const idB = curNodes[e.b]?.sp.id;
          if (idA === activeId && idB) connectedToActive.add(idB);
          if (idB === activeId && idA) connectedToActive.add(idA);
        }
      }

      const cx = width * 0.5;
      const cy = height * 0.52;

      let screenNodes: ScreenNode[] = [];
      let currentZoom = 1;

      if (viewDim === '2D') {
        const c2 = cam2DRef.current;
        c2.panX += (c2.targetPanX - c2.panX) * 0.16;
        c2.panY += (c2.targetPanY - c2.panY) * 0.16;
        c2.zoom += (c2.targetZoom - c2.zoom) * 0.16;
        currentZoom = c2.zoom;

        screenNodes = curNodes.map((node, idx) => {
          const matchSub = subjectFilter === 'ALL' || node.sp.subject === subjectFilter;
          const matchStat =
            statusFilter === 'ALL' ||
            (statusFilter === 'WEAK' && (node.sp.status === 'red' || node.sp.status === 'yellow')) ||
            (statusFilter === 'READY' && node.sp.has_questions);
          const matchSearch =
            !qLower ||
            node.sp.name.toLowerCase().includes(qLower) ||
            node.sp.id.toLowerCase().includes(qLower) ||
            node.sp.chapter_title.toLowerCase().includes(qLower);
          const dimmed = !(matchSub && matchStat && matchSearch);
          return {
            idx,
            node,
            sx: cx + c2.panX + node.x2 * c2.zoom,
            sy: cy + c2.panY + node.y2 * c2.zoom,
            r: Math.max(3.5, node.baseRadius * Math.pow(c2.zoom, 0.55)),
            depth: 0,
            scale: c2.zoom,
            dimmed,
          };
        });
      } else {
        const c3 = cam3DRef.current;
        if (autoOrbit && !dragRef.current.active) c3.targetYaw += 0.0012;
        c3.yaw += (c3.targetYaw - c3.yaw) * 0.1;
        c3.pitch += (c3.targetPitch - c3.pitch) * 0.1;
        c3.zoom += (c3.targetZoom - c3.zoom) * 0.12;
        currentZoom = c3.zoom;

        const cosY = Math.cos(c3.yaw);
        const sinY = Math.sin(c3.yaw);
        const cosP = Math.cos(c3.pitch);
        const sinP = Math.sin(c3.pitch);
        const fov = 760 * c3.zoom;
        const camDist = 780;

        screenNodes = curNodes.map((node, idx) => {
          const x1 = node.x3 * cosY - node.z3 * sinY;
          const z1 = node.x3 * sinY + node.z3 * cosY;
          const y2 = node.y3 * cosP - z1 * sinP;
          const z2 = node.y3 * sinP + z1 * cosP;
          const depth = camDist + z2;
          const scale = fov / Math.max(120, depth);
          const matchSub = subjectFilter === 'ALL' || node.sp.subject === subjectFilter;
          const matchStat =
            statusFilter === 'ALL' ||
            (statusFilter === 'WEAK' && (node.sp.status === 'red' || node.sp.status === 'yellow')) ||
            (statusFilter === 'READY' && node.sp.has_questions);
          const matchSearch =
            !qLower ||
            node.sp.name.toLowerCase().includes(qLower) ||
            node.sp.id.toLowerCase().includes(qLower) ||
            node.sp.chapter_title.toLowerCase().includes(qLower);
          return {
            idx,
            node,
            sx: cx + x1 * scale,
            sy: cy + y2 * scale,
            r: Math.max(3.2, node.baseRadius * scale),
            depth,
            scale,
            dimmed: !(matchSub && matchStat && matchSearch),
          };
        });
      }

      // Draw ultra-clean Obsidian hairline edges
      for (const e of edges) {
        const pa = screenNodes[e.a];
        const pb = screenNodes[e.b];
        if (!pa || !pb) continue;
        const idA = pa.node.sp.id;
        const idB = pb.node.sp.id;
        const isHighlighted = Boolean(activeId && (idA === activeId || idB === activeId));
        if (pa.dimmed && pb.dimmed && !isHighlighted) continue;

        ctx.beginPath();
        ctx.moveTo(pa.sx, pa.sy);
        ctx.lineTo(pb.sx, pb.sy);
        if (isHighlighted) {
          ctx.strokeStyle = e.cross ? 'rgba(126, 75, 142, 0.85)' : 'rgba(91, 94, 102, 0.72)';
          ctx.lineWidth = e.cross ? 1.5 : 1.25;
        } else if (activeId) {
          ctx.strokeStyle = 'rgba(175, 169, 159, 0.12)';
          ctx.lineWidth = 0.75;
        } else if (e.cross) {
          ctx.strokeStyle = pa.dimmed || pb.dimmed ? 'rgba(170, 160, 152, 0.08)' : 'rgba(154, 79, 112, 0.26)';
          ctx.lineWidth = 0.95;
        } else {
          ctx.strokeStyle = pa.dimmed || pb.dimmed ? 'rgba(170, 160, 152, 0.06)' : 'rgba(176, 170, 160, 0.44)';
          ctx.lineWidth = 0.85;
        }
        ctx.stroke();
      }

      // Subtle subject cluster headers in 2D
      if (viewDim === '2D') {
        const c2 = cam2DRef.current;
        for (const subj of subjects) {
          const [scx, scy] = SUBJECT_CENTERS_2D[subj.id];
          const sx = cx + c2.panX + scx * c2.zoom;
          const sy = cy + c2.panY + (scy - (subj.id === 'CROSS' ? 88 : 202)) * c2.zoom;
          ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';
          ctx.fillStyle = SUBJECT_COLOR[subj.id];
          ctx.globalAlpha = subjectFilter === 'ALL' || subjectFilter === subj.id ? 0.72 : 0.15;
          ctx.textAlign = 'center';
          ctx.fillText(subj.name, sx, sy);
          ctx.globalAlpha = 1;
        }
      }

      const drawOrder = viewDim === '3D' ? [...screenNodes].sort((a, b) => b.depth - a.depth) : screenNodes;
      screenNodesRef.current = drawOrder;

      const pulse = 0.5 + 0.5 * Math.sin(timeMs * 0.0045);

      for (const pn of drawOrder) {
        const { sp } = pn.node;
        const meta = STATUS_META[sp.status];
        const isSelected = sp.id === selectedId;
        const isHovered = sp.id === hoveredId;
        const isNeighbor = activeId ? connectedToActive.has(sp.id) : false;

        let alpha = pn.dimmed ? 0.14 : 1;
        if (activeId && !isNeighbor && !isSelected) {
          alpha *= 0.22;
        }
        if (isSelected || isHovered || sp.status === 'red') alpha = 1;

        ctx.save();
        ctx.globalAlpha = alpha;

        if (sp.status === 'red' && !pn.dimmed) {
          ctx.strokeStyle = `rgba(200, 55, 59, ${0.24 + pulse * 0.28})`;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pn.sx, pn.sy, pn.r + 3.5 + pulse * 3, 0, Math.PI * 2);
          ctx.stroke();
        } else if (sp.status === 'dark_green' && !pn.dimmed) {
          ctx.strokeStyle = 'rgba(15, 102, 73, 0.78)';
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(pn.sx, pn.sy, pn.r + 3.2, 0, Math.PI * 2);
          ctx.stroke();
        } else if (sp.has_questions && sp.status === 'unlearned' && !pn.dimmed) {
          ctx.strokeStyle = 'rgba(126, 75, 142, 0.62)';
          ctx.lineWidth = 1.4;
          ctx.beginPath();
          ctx.arc(pn.sx, pn.sy, pn.r + 2.8, 0, Math.PI * 2);
          ctx.stroke();
        }

        let fill = meta.color;
        if (sp.status === 'unlearned') {
          fill = isSelected || isHovered ? '#7e4b8e' : subjectFilter !== 'ALL' ? SUBJECT_COLOR[sp.subject] : '#5b5e66';
        }
        ctx.fillStyle = fill;
        ctx.beginPath();
        ctx.arc(pn.sx, pn.sy, pn.r, 0, Math.PI * 2);
        ctx.fill();

        if (isSelected || isHovered) {
          ctx.strokeStyle = '#7e4b8e';
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.arc(pn.sx, pn.sy, pn.r + 3.5, 0, Math.PI * 2);
          ctx.stroke();
        }

        ctx.restore();
      }

      // Authentic Obsidian zero-overlap bare centered labels directly underneath dots
      // Zoom-aware: shows high-salience & non-colliding chapter leads at overview zoom, reveals all as you zoom in!
      const labelCandidates = [...drawOrder]
        .filter((pn) => {
          if (pn.dimmed) return false;
          const sp = pn.node.sp;
          if (sp.id === selectedId || sp.id === hoveredId) return true;
          if (activeId && connectedToActive.has(sp.id)) return true;
          if (sp.status === 'red' || sp.status === 'yellow' || sp.status === 'dark_green') return true;
          if (sp.has_questions) return true;
          if (subjectFilter !== 'ALL' || qLower.length > 0 || currentZoom >= 1.15) return true;
          return pn.node.isChapterLead;
        })
        .sort((a, b) => {
          const score = (p: ScreenNode) => {
            const s = p.node.sp;
            if (s.id === hoveredId) return 1000;
            if (s.id === selectedId) return 950;
            if (activeId && connectedToActive.has(s.id)) return 880;
            if (s.status === 'red') return 820;
            if (s.status === 'yellow') return 760;
            if (s.has_questions) return 700;
            if (s.status === 'dark_green') return 650;
            return p.node.isChapterLead ? 300 : 100;
          };
          return score(b) - score(a);
        });

      const placedBoxes: Array<{ x1: number; y1: number; x2: number; y2: number }> = [];
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';

      for (const pn of labelCandidates) {
        const sp = pn.node.sp;
        const maxLen = currentZoom >= 1.25 ? 18 : 11;
        const text = sp.name.length > maxLen ? sp.name.slice(0, maxLen - 1) + '…' : sp.name;

        const isPriority = sp.id === hoveredId || sp.id === selectedId;
        ctx.font =
          sp.status === 'red' || isPriority
            ? '600 12px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif'
            : '400 11px -apple-system, BlinkMacSystemFont, "PingFang SC", sans-serif';

        const tw = ctx.measureText(text).width + 14;
        const th = 19;
        const lx = pn.sx;
        const ly = pn.sy + pn.r + 5;
        const box = { x1: lx - tw / 2, y1: ly - 2, x2: lx + tw / 2, y2: ly + th };

        if (!isPriority) {
          const collidesLabel = placedBoxes.some(
            (b) => !(box.x2 < b.x1 || box.x1 > b.x2 || box.y2 < b.y1 || box.y1 > b.y2)
          );
          if (collidesLabel) continue;
        }
        if (box.x1 < 8 || box.x2 > width - 8 || box.y1 < 56 || box.y2 > height - 48) continue;

        placedBoxes.push(box);

        if (sp.status === 'red') {
          ctx.fillStyle = '#a82227';
        } else if (sp.status === 'yellow') {
          ctx.fillStyle = '#8c5300';
        } else if (sp.status === 'dark_green') {
          ctx.fillStyle = '#0f6649';
        } else if (isPriority) {
          ctx.fillStyle = '#2b2523';
        } else if (sp.has_questions) {
          ctx.fillStyle = '#53355e';
        } else {
          ctx.fillStyle = activeId && !connectedToActive.has(sp.id) ? 'rgba(130, 124, 116, 0.25)' : '#7b746c';
        }

        ctx.fillText(text, lx, ly);
      }

      ctx.restore();
      rafId = requestAnimationFrame(render);
    };

    rafId = requestAnimationFrame(render);
    return () => cancelAnimationFrame(rafId);
  }, [edges, subjects, viewDim, autoOrbit, subjectFilter, statusFilter, searchQuery, selectedId, hoveredId]);

  const hitTest = (clientX: number, clientY: number): ScreenNode | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    const list = screenNodesRef.current;
    for (let i = list.length - 1; i >= 0; i--) {
      const pn = list[i];
      if (pn.dimmed) continue;
      const dx = x - pn.sx;
      const dy = y - pn.sy;
      const hitR = Math.max(14, pn.r + 8);
      if (dx * dx + dy * dy <= hitR * hitR) return pn;
    }
    return null;
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      pinchDistRef.current = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      dragRef.current.active = false;
      dragRef.current.moved = true;
      dragRef.current.nodeIdx = null;
      return;
    }

    const hit = hitTest(e.clientX, e.clientY);
    dragRef.current = {
      active: true,
      moved: false,
      nodeIdx: viewDim === '2D' && hit ? hit.idx : null,
      lastX: e.clientX,
      lastY: e.clientY,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (pointersRef.current.has(e.pointerId)) {
      pointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    }

    if (pointersRef.current.size === 2) {
      const pts = Array.from(pointersRef.current.values());
      const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
      const prev = pinchDistRef.current;
      if (prev && prev > 10 && dist > 10) {
        const factor = dist / prev;
        if (viewDim === '2D') {
          const c2 = cam2DRef.current;
          const nextZoom = Math.max(0.42, Math.min(2.8, c2.targetZoom * factor));
          const canvas = canvasRef.current;
          if (canvas) {
            const rect = canvas.getBoundingClientRect();
            const midX = (pts[0].x + pts[1].x) * 0.5 - rect.left - rect.width * 0.5;
            const midY = (pts[0].y + pts[1].y) * 0.5 - rect.top - rect.height * 0.52;
            const ratio = nextZoom / c2.targetZoom;
            c2.targetPanX = midX - (midX - c2.targetPanX) * ratio;
            c2.targetPanY = midY - (midY - c2.targetPanY) * ratio;
            c2.panX = c2.targetPanX;
            c2.panY = c2.targetPanY;
          }
          c2.targetZoom = nextZoom;
          c2.zoom = nextZoom;
        } else {
          cam3DRef.current.targetZoom = Math.max(0.55, Math.min(2.4, cam3DRef.current.targetZoom * factor));
        }
      }
      pinchDistRef.current = dist;
      return;
    }

    const dr = dragRef.current;
    if (dr.active) {
      const dx = e.clientX - dr.lastX;
      const dy = e.clientY - dr.lastY;
      if (Math.abs(dx) + Math.abs(dy) > 3) dr.moved = true;

      if (viewDim === '2D') {
        if (dr.nodeIdx !== null) {
          // Real Obsidian interaction: drag individual node directly!
          const z = cam2DRef.current.zoom || 1;
          nodesRef.current[dr.nodeIdx].x2 += dx / z;
          nodesRef.current[dr.nodeIdx].y2 += dy / z;
        } else {
          cam2DRef.current.targetPanX += dx;
          cam2DRef.current.targetPanY += dy;
          cam2DRef.current.panX += dx;
          cam2DRef.current.panY += dy;
        }
      } else {
        if (dr.moved) setAutoOrbit(false);
        cam3DRef.current.targetYaw += dx * 0.007;
        cam3DRef.current.targetPitch = Math.max(-1.35, Math.min(1.35, cam3DRef.current.targetPitch + dy * 0.007));
      }
      dr.lastX = e.clientX;
      dr.lastY = e.clientY;
    } else {
      const hit = hitTest(e.clientX, e.clientY);
      setHoveredId(hit ? hit.node.sp.id : null);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    pointersRef.current.delete(e.pointerId);
    if (pointersRef.current.size < 2) {
      pinchDistRef.current = null;
    }
    const dr = dragRef.current;
    const wasMoved = dr.moved;
    const wasActive = dr.active;
    dr.active = false;
    dr.nodeIdx = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (wasActive && !wasMoved && pointersRef.current.size === 0) {
      const hit = hitTest(e.clientX, e.clientY);
      setSelectedId(hit ? hit.node.sp.id : null);
    }
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 0.89;
    if (viewDim === '2D') {
      const c2 = cam2DRef.current;
      const canvas = canvasRef.current;
      const nextZoom = Math.max(0.42, Math.min(2.8, c2.targetZoom * factor));
      if (canvas) {
        const rect = canvas.getBoundingClientRect();
        const mx = e.clientX - rect.left - rect.width * 0.5;
        const my = e.clientY - rect.top - rect.height * 0.52;
        const ratio = nextZoom / c2.targetZoom;
        c2.targetPanX = mx - (mx - c2.targetPanX) * ratio;
        c2.targetPanY = my - (my - c2.targetPanY) * ratio;
      }
      c2.targetZoom = nextZoom;
    } else {
      cam3DRef.current.targetZoom = Math.max(0.55, Math.min(2.4, cam3DRef.current.targetZoom * factor));
    }
  };

  const resetCamera = () => {
    cam2DRef.current.targetPanX = 0;
    cam2DRef.current.targetPanY = 0;
    cam2DRef.current.targetZoom = 0.88;
    cam3DRef.current.targetYaw = 0.42;
    cam3DRef.current.targetPitch = 0.22;
    cam3DRef.current.targetZoom = 1.0;
    nodesRef.current = nodes.map((n) => ({ ...n }));
    setSelectedId(null);
    setSubjectFilter('ALL');
    setStatusFilter('ALL');
    setSearchQuery('');
    setAutoOrbit(true);
  };

  const isTable = viewDim === 'TABLE';

  return (
    <div
      ref={containerRef}
      className={`relative h-full w-full overflow-hidden bg-[#f4f1ea] ${
        isTable ? 'flex flex-col' : 'select-none'
      }`}
    >
      {!isTable && (
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className="block h-full w-full cursor-grab active:cursor-grabbing touch-none"
        />
      )}

      {/* Top Filter & Quick Search HUD (floats over graph, docks cleanly as header in Table mode) */}
      <div
        className={
          isTable
            ? 'z-20 flex shrink-0 flex-wrap items-start justify-between gap-3 border-b border-[#e2dbd1] bg-[#f4f1ea]/98 px-4 py-3'
            : 'pointer-events-none absolute left-4 top-4 right-4 flex flex-wrap items-start justify-between gap-3'
        }
      >
        <div className="pointer-events-auto flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#ddd6cc] bg-[#faf8f4]/92 p-1 shadow-xs backdrop-blur-md">
            <button
              onClick={() => setSubjectFilter('ALL')}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                subjectFilter === 'ALL'
                  ? 'bg-[#7e4b8e] text-white'
                  : 'text-[#5c534b] hover:bg-[#ebe5dc]'
              }`}
            >
              全部四科
            </button>
            {subjects.map((s) => (
              <button
                key={s.id}
                onClick={() => setSubjectFilter(s.id)}
                className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                  subjectFilter === s.id
                    ? 'bg-[#e6dfd6] text-[#2b2523] font-semibold'
                    : 'text-[#5c534b] hover:bg-[#ebe5dc]'
                }`}
              >
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: SUBJECT_COLOR[s.id] }} />
                {s.id === 'CROSS' ? '跨科桥' : s.id}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setStatusFilter(statusFilter === 'WEAK' ? 'ALL' : 'WEAK')}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium shadow-xs backdrop-blur-md transition ${
                statusFilter === 'WEAK'
                  ? 'border-[#e0a2a5] bg-[#fce8e8] text-[#9f1d24]'
                  : 'border-[#ddd6cc] bg-[#faf8f4]/92 text-[#5c534b] hover:bg-[#ebe5dc]'
              }`}
            >
              <Flame className="h-3.5 w-3.5 text-[#c8373b]" />
              仅看红黄盲区
            </button>
            <button
              onClick={() => setStatusFilter(statusFilter === 'READY' ? 'ALL' : 'READY')}
              className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium shadow-xs backdrop-blur-md transition ${
                statusFilter === 'READY'
                  ? 'border-[#caa9d6] bg-[#f3eaf6] text-[#6d3b7d]'
                  : 'border-[#ddd6cc] bg-[#faf8f4]/92 text-[#5c534b] hover:bg-[#ebe5dc]'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5 text-[#7e4b8e]" />
              已配题库章节
            </button>
            <button
              onClick={() => setShowCatalog((v) => !v)}
              className="flex items-center gap-1.5 rounded-lg border border-[#7e4b8e] bg-[#7e4b8e] px-3 py-1 text-xs font-semibold text-white shadow-xs hover:bg-[#6d3e7c] transition"
            >
              <ListTree className="h-3.5 w-3.5" />
              全科目录（{chapters.length}章 · {totalQuestions}题）
            </button>
          </div>
        </div>

        {/* Quick Search Box */}
        <div className="pointer-events-auto relative w-64">
          <div className="flex items-center rounded-xl border border-[#ddd6cc] bg-[#faf8f4]/95 px-3 py-1.5 shadow-xs backdrop-blur-md focus-within:border-[#7e4b8e]">
            <Search className="mr-2 h-3.5 w-3.5 text-[#8c8177]" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜微考点 / 章节 (如 Cache)"
              className="w-full bg-transparent text-xs text-[#2b2523] placeholder-[#9b9085] outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="ml-1 text-[#8c8177] hover:text-[#2b2523]"
                title="清空搜索"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          {searchMatches.length > 0 && (
            <div className="absolute right-0 left-0 top-full z-30 mt-1.5 max-h-60 overflow-y-auto rounded-xl border border-[#ddd6cc] bg-[#faf8f4] p-1 shadow-lg">
              {searchMatches.map((m) => (
                <button
                  key={m.sp.id}
                  onClick={() => {
                    focusNode(m.sp.id);
                    setSearchQuery('');
                  }}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-xs hover:bg-[#ede7df]"
                >
                  <div className="truncate pr-2">
                    <div className="font-medium text-[#2b2523] truncate">{m.sp.name}</div>
                    <div className="text-[10px] text-[#7a7067] truncate">{m.sp.chapter_title}</div>
                  </div>
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: STATUS_META[m.sp.status].color }}
                  />
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Syllabus Table View (408 考纲表格视图) */}
      {isTable && (
        <div className="flex-1 overflow-y-auto px-4 pt-3 pb-28">
          {filteredSyllabusGroups.length === 0 ? (
            <div className="mx-auto mt-10 max-w-md rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] p-8 text-center">
              <Table2 className="mx-auto h-7 w-7 text-[#958b81]" />
              <div className="mt-2 text-sm font-semibold text-[#2b2523]">当前筛选条件下没有匹配考点</div>
              <p className="mt-1 text-xs text-[#7a7067]">可取消「仅看红黄盲区」或清空搜索词查看完整 408 考纲。</p>
            </div>
          ) : (
            <div className="mx-auto max-w-6xl space-y-5">
              {filteredSyllabusGroups.map((group) => (
                <section key={group.subject.id} className="space-y-2">
                  {/* Subject Section Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: SUBJECT_COLOR[group.subject.id] }}
                      />
                      <h2 className="text-sm font-bold text-[#2b2523]">{group.subject.name}</h2>
                      <span className="text-xs text-[#7a7067]">
                        {group.chapters.length} 章 · {group.totalSp} 个微考点
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-[11px]">
                      {group.redCount > 0 && (
                        <span className="rounded-full border border-[#eab5b7] bg-[#fce8e8] px-2 py-0.5 font-medium text-[#9f1d24]">
                          红 {group.redCount}
                        </span>
                      )}
                      {group.yellowCount > 0 && (
                        <span className="rounded-full border border-[#ebd19a] bg-[#fef3dc] px-2 py-0.5 font-medium text-[#8c5300]">
                          黄 {group.yellowCount}
                        </span>
                      )}
                      <span className="rounded-full border border-[#d7cfc4] bg-[#faf8f4] px-2 py-0.5 text-[#5c534b]">
                        已掌握 {group.greenCount} / {group.totalSp}
                      </span>
                    </div>
                  </div>

                  {/* Structured 408 Syllabus Table */}
                  <div className="overflow-x-auto rounded-2xl border border-[#ddd6cc] bg-[#faf8f4] shadow-2xs">
                    <table className="w-full min-w-[680px] border-collapse text-left text-xs">
                      <thead>
                        <tr className="border-b border-[#e4ddd3] bg-[#f1ece4] text-[11px] font-semibold text-[#6b6259]">
                          <th className="w-[27%] px-3.5 py-2.5">章节（408 考纲）</th>
                          <th className="w-[33%] px-3 py-2.5">细粒度微考点</th>
                          <th className="w-[14%] px-3 py-2.5">掌握状态</th>
                          <th className="w-[11%] px-3 py-2.5">刷题 / 错蒙</th>
                          <th className="w-[15%] px-3 py-2.5 text-right">下次复习 / 操作</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#ece6dd]">
                        {group.chapters.map(({ chapter, subPoints }) =>
                          subPoints.map((sp, spIdx) => {
                            const st = STATUS_META[sp.status];
                            const isSelected = selectedId === sp.id;
                            return (
                              <tr
                                key={sp.id}
                                id={`sp-row-${sp.id}`}
                                onClick={() => setSelectedId((cur) => (cur === sp.id ? null : sp.id))}
                                className={`cursor-pointer transition ${
                                  isSelected ? 'bg-[#f4ebf7]/80' : 'hover:bg-[#f4f1ea]/80'
                                }`}
                              >
                                {spIdx === 0 && (
                                  <td
                                    rowSpan={subPoints.length}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      onOpenChapter(chapter.id);
                                    }}
                                    className="border-r border-[#ece6dd] bg-[#faf8f4] px-3.5 py-3 align-top transition hover:bg-[#f4eef7]"
                                  >
                                    <div className="text-[10.5px] text-[#8a8076]">{chapter.chapter}</div>
                                    <div className="mt-0.5 font-semibold text-[#2b2523] leading-snug">
                                      {chapter.title}
                                    </div>
                                    <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                      <span className="inline-flex items-center gap-1 rounded-md border border-[#d6bddf] bg-[#f3eaf6] px-2 py-0.5 text-[10.5px] font-semibold text-[#6d3b7d]">
                                        进入刷题 ({chapter.question_count}题)
                                      </span>
                                      {chapter.note_count > 0 && onOpenNotes && (
                                        <button
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            onOpenNotes(chapter.id);
                                          }}
                                          className="inline-flex items-center gap-1 rounded-md border border-[#aed9c5] bg-[#e3f4ec] px-2 py-0.5 text-[10.5px] font-medium text-[#1d6444] hover:bg-[#d2ecdf]"
                                        >
                                          笔记 ({chapter.note_count})
                                        </button>
                                      )}
                                    </div>
                                  </td>
                                )}

                                <td className="px-3 py-2.5 align-middle">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className={`h-2 w-2 shrink-0 rounded-full ${
                                        sp.status === 'dark_green' ? 'ring-2 ring-[#0f6649]/35' : ''
                                      }`}
                                      style={{ backgroundColor: st.color }}
                                    />
                                    <span className="font-medium text-[#2b2523]">{sp.name}</span>
                                    {sp.feynman_worthy && (
                                      <span className="shrink-0 rounded bg-[#edf6f1] px-1.5 py-0.5 text-[9.5px] text-[#267350]">
                                        可费曼
                                      </span>
                                    )}
                                  </div>
                                </td>

                                <td className="px-3 py-2.5 align-middle">
                                  <span
                                    className={`inline-flex rounded-full border px-2 py-0.5 text-[10.5px] font-medium ${st.badgeClass}`}
                                  >
                                    {st.label}
                                  </span>
                                </td>

                                <td className="px-3 py-2.5 align-middle font-mono text-[11px] text-[#6f665e]">
                                  {sp.total_attempts > 0 ? (
                                    <span>
                                      {sp.total_attempts}题
                                      {(sp.wrong_count > 0 || sp.guessed_count > 0) && (
                                        <span className="ml-1 text-[#c8373b]">
                                          (错{sp.wrong_count}/蒙{sp.guessed_count})
                                        </span>
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-[#a59b90]">—</span>
                                  )}
                                </td>

                                <td className="px-3 py-2.5 text-right align-middle">
                                  <div className="flex items-center justify-end gap-1.5">
                                    <span className="font-mono text-[10.5px] text-[#7a7067]">
                                      {sp.fsrs?.next_review || '未排期'}
                                    </span>
                                    <button
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onPinSubPoint(sp);
                                      }}
                                      className="rounded-md border border-[#d6cfc5] bg-[#f4f1ea] px-2 py-0.5 text-[10.5px] font-medium text-[#4c443d] hover:border-[#7e4b8e]/60 hover:bg-[#f3eaf6] hover:text-[#6d3b7d] transition"
                                      title="主动发起该考点的闭卷费曼检验"
                                    >
                                      费曼
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                </section>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Full 48-Chapter Quick Directory Overlay */}
      {showCatalog && (
        <div className="pointer-events-auto absolute left-4 top-28 z-30 flex max-h-[68vh] w-[min(92vw,430px)] flex-col overflow-hidden rounded-2xl border border-[#d6cfc5] bg-[#faf8f4]/98 shadow-xl backdrop-blur-md">
          <div className="flex items-center justify-between border-b border-[#e5dfd6] px-3.5 py-2.5">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-[#2b2523]">
              <BookOpen className="h-3.5 w-3.5 text-[#7e4b8e]" />
              408 全科章节直达（{chapters.length} 章 · {totalQuestions} 题）
            </div>
            <button
              onClick={() => setShowCatalog(false)}
              className="rounded-md p-1 text-[#8d8379] hover:bg-[#ece6dd] hover:text-[#2b2523]"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="flex gap-1 border-b border-[#ece6dd] bg-[#f2ede5] px-2.5 py-1.5">
            {subjects.map((s) => {
              const cnt = chapters.filter((c) => c.subject === s.id).length;
              return (
                <button
                  key={s.id}
                  onClick={() => setCatalogSubject(s.id)}
                  className={`flex-1 rounded-lg py-1 text-[11px] font-medium transition ${
                    catalogSubject === s.id
                      ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs border border-[#dad3c8]'
                      : 'text-[#6f665e] hover:text-[#2b2523]'
                  }`}
                >
                  {s.id === 'CROSS' ? '跨科' : s.id} ({cnt})
                </button>
              );
            })}
          </div>
          <div className="flex-1 space-y-1 overflow-y-auto p-2">
            {chapters
              .filter((c) => c.subject === catalogSubject)
              .map((ch) => {
                const redCnt = ch.sub_points.filter((sp) => sp.status === 'red').length;
                const yelCnt = ch.sub_points.filter((sp) => sp.status === 'yellow').length;
                const grnCnt = ch.sub_points.filter((sp) => sp.status === 'light_green' || sp.status === 'dark_green').length;
                return (
                  <button
                    key={ch.id}
                    onClick={() => {
                      setShowCatalog(false);
                      onOpenChapter(ch.id);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-transparent bg-[#f4f1ea]/70 px-3 py-2 text-left transition hover:border-[#d6bddf] hover:bg-[#f6f0f8]"
                  >
                    <div className="min-w-0">
                      <div className="truncate text-xs font-semibold text-[#2b2523]">{ch.title}</div>
                      <div className="mt-0.5 text-[10.5px] text-[#7a7067]">
                        {ch.chapter} · {ch.sub_points.length} 考点
                        {(redCnt > 0 || yelCnt > 0 || grnCnt > 0) && (
                          <span className="ml-1.5">
                            {redCnt > 0 && <span className="text-[#c8373b]">红{redCnt} </span>}
                            {yelCnt > 0 && <span className="text-[#c27803]">黄{yelCnt} </span>}
                            {grnCnt > 0 && <span className="text-[#2f8f63]">绿{grnCnt}</span>}
                          </span>
                        )}
                      </div>
                    </div>
                    <span className="shrink-0 rounded-lg border border-[#ddd6cc] bg-[#faf8f4] px-2 py-0.5 font-mono text-[10.5px] font-semibold text-[#6d3b7d]">
                      {ch.question_count} 题
                    </span>
                  </button>
                );
              })}
          </div>
        </div>
      )}

      {/* Coordinated Bottom HUD: Legend/Switcher + Selected Node Card (Flex-coordinated so they NEVER overlap) */}
      <div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col-reverse gap-2.5 lg:flex-row lg:items-end lg:justify-between">
        {/* Bottom-Left Legend + 2D/3D Toggle & Controls */}
        <div className="pointer-events-auto flex min-w-0 max-w-full flex-wrap items-center gap-2 self-start rounded-xl border border-[#ddd6cc] bg-[#faf8f4]/95 px-3 py-2 text-[11px] text-[#5c534b] shadow-xs backdrop-blur-md lg:self-end">
          {(['red', 'yellow', 'light_green', 'dark_green', 'unlearned'] as MasteryStatus[]).map((st) => (
            <div key={st} className="flex items-center gap-1.5">
              <span
                className={`h-2.5 w-2.5 rounded-full ${st === 'dark_green' ? 'ring-2 ring-[#0f6649]/40' : ''}`}
                style={{ backgroundColor: STATUS_META[st].color }}
              />
              <span>{STATUS_META[st].label}</span>
            </div>
          ))}
          <span className="mx-1 text-[#d5cdc2]">|</span>
          <div className="inline-flex rounded-lg border border-[#ddd6cc] bg-[#eee9e1] p-0.5 text-[10px]">
            <button
              onClick={() => setViewDim('2D')}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                viewDim === '2D' ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs' : 'text-[#7a7067]'
              }`}
            >
              2D 图谱
            </button>
            <button
              onClick={() => setViewDim('3D')}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                viewDim === '3D' ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs' : 'text-[#7a7067]'
              }`}
            >
              3D 视角
            </button>
            <button
              onClick={() => setViewDim('TABLE')}
              className={`rounded-md px-2 py-0.5 font-medium transition ${
                viewDim === 'TABLE' ? 'bg-[#faf8f4] text-[#2b2523] shadow-xs' : 'text-[#7a7067]'
              }`}
            >
              考纲表格
            </button>
          </div>
          {viewDim === '3D' && (
            <button
              onClick={() => setAutoOrbit((v) => !v)}
              className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[#5c534b] hover:bg-[#ebe5dc]"
            >
              {autoOrbit ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
              {autoOrbit ? '停转' : '自转'}
            </button>
          )}
          {!isTable && (
            <button
              onClick={resetCamera}
              className="flex items-center gap-1 rounded-md px-2 py-0.5 text-[#5c534b] hover:bg-[#ebe5dc]"
              title="复位画布视角"
            >
              <RotateCcw className="h-3 w-3" />
              复位
            </button>
          )}
          <span className="hidden text-[#958b81] md:inline">
            {viewDim === '2D'
              ? '拖画布平移 · 拖节点微调 · 滚轮放大显全标签'
              : viewDim === '3D'
              ? '拖拽旋转 · 滚轮缩放'
              : '点章节直接进刷题 · 再次点击考点行可收起详情卡'}
          </span>
        </div>

        {/* Bottom-Right Selected Node Action Card */}
        {selectedNode && selectedChapter && (
          <div
            draggable
            onDragStart={(e) => {
              e.dataTransfer.setData(
                'application/x-408-item',
                JSON.stringify({ kind: 'sub_point', sub_point: selectedNode.sp })
              );
            }}
            className="pointer-events-auto w-80 max-w-full shrink-0 self-end rounded-2xl border border-[#d9d2c7] bg-[#faf8f4]/98 p-4 shadow-xl backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 text-[11px] text-[#7a7067]">
                  <Compass className="h-3 w-3 shrink-0 text-[#7e4b8e]" />
                  <span>{selectedChapter.chapter}</span>
                  <span>·</span>
                  <span>{selectedChapter.subject}</span>
                </div>
                <h3 className="mt-0.5 text-sm font-semibold text-[#2b2523]">{selectedNode.sp.name}</h3>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                    STATUS_META[selectedNode.sp.status].badgeClass
                  }`}
                >
                  {STATUS_META[selectedNode.sp.status].label}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedId(null)}
                  className="rounded-md p-1 text-[#8d8379] hover:bg-[#ece6dd] hover:text-[#2b2523] transition"
                  title="关闭详情卡 (Esc)"
                  aria-label="关闭详情卡"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="mt-2.5 grid grid-cols-3 gap-1.5 rounded-lg border border-[#e6dfd5] bg-[#f2eee7] p-2 text-center text-[11px]">
              <div>
                <div className="text-[#7a7067]">刷题数</div>
                <div className="font-semibold text-[#2b2523]">{selectedNode.sp.total_attempts}</div>
              </div>
              <div>
                <div className="text-[#7a7067]">错 / 蒙</div>
                <div className="font-semibold text-[#c8373b]">
                  {selectedNode.sp.wrong_count} / {selectedNode.sp.guessed_count}
                </div>
              </div>
              <div>
                <div className="text-[#7a7067]">下次复习</div>
                <div className="font-semibold text-[#4a7091]">
                  {selectedNode.sp.fsrs?.next_review || '未排期'}
                </div>
              </div>
            </div>

            <div className="mt-3 flex flex-col gap-1.5">
              <button
                onClick={() => onOpenChapter(selectedChapter.id, selectedNode.sp.id)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#7e4b8e] px-3 py-2 text-xs font-semibold text-white hover:bg-[#6b3d7a] transition"
              >
                <Eye className="h-3.5 w-3.5" />
                {selectedChapter.question_count > 0
                  ? `进入本章目标简报 & 刷题 (${selectedChapter.question_count}题)`
                  : '查看本章目标简报（暂未录入题库）'}
              </button>

              <button
                onClick={() => onPinSubPoint(selectedNode.sp)}
                className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#aed9c5] bg-[#e3f4ec] px-3 py-1.5 text-xs font-medium text-[#1d6444] hover:bg-[#d4eddf] transition"
              >
                <Plus className="h-3.5 w-3.5" />
                发起闭卷费曼检验（冲深绿）
              </button>

              {(selectedNode.sp.status === 'red' || selectedNode.sp.status === 'yellow') && (
                <div className="flex gap-1.5 pt-0.5">
                  <button
                    onClick={() => onQuickOverride(selectedNode.sp.id, 'ignore_false_positive')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#d8d0c5] bg-[#f2eee7] py-1 text-[11px] text-[#5c534b] hover:bg-[#e6dfd6]"
                  >
                    <ShieldCheck className="h-3 w-3 text-[#4a7091]" />
                    忽略误判
                  </button>
                  <button
                    onClick={() => onQuickOverride(selectedNode.sp.id, 'mark_mastered')}
                    className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-[#96cbb5] bg-[#d9efe6] py-1 text-[11px] text-[#0f6649] hover:bg-[#c8e7da]"
                  >
                    <CheckCircle2 className="h-3 w-3" />
                    标为已攻克
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
