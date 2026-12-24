export type MasteryStatus = 'unlearned' | 'red' | 'yellow' | 'light_green' | 'dark_green';

export type SubjectCode = 'DS' | 'CO' | 'OS' | 'CN' | 'CROSS';

export interface SubjectInfo {
  id: SubjectCode;
  name: string;
  color: string;
}

export interface FSRSState {
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  last_rating: number | null;
  last_review: string | null;
  next_review: string | null;
}

export interface SubPointItem {
  id: string;
  name: string;
  feynman_worthy: boolean;
  textbook_anchor?: string;
  chapter_id: string;
  chapter_title: string;
  subject: SubjectCode;
  status: MasteryStatus;
  total_attempts: number;
  correct_count: number;
  wrong_count: number;
  guessed_count: number;
  feynman_passed: boolean;
  manual_override: string | null;
  fsrs: FSRSState;
  has_questions: boolean;
}

export interface ChapterItem {
  id: string;
  subject: SubjectCode;
  chapter: string;
  title: string;
  wangdao_scope: string;
  textbook_depth: string;
  concept_ref: string;
  textbook_ref?: string;
  cross_links: string[];
  cross_link_details?: Array<{ id: string; title: string; subject: SubjectCode }>;
  question_count: number;
  note_count: number;
  sub_points: SubPointItem[];
}

export interface CrossEdge {
  from: string;
  to: string;
  label: string;
  cross_subject: boolean;
}

export interface DueQueueItem {
  sub_point_id: string;
  sub_point_name: string;
  chapter_id: string;
  chapter_title: string;
  subject: SubjectCode;
  status: MasteryStatus;
  feynman_worthy: boolean;
  next_review: string | null;
  overdue_days: number;
  stability: number;
  wrong_q_ids: string[];
  reason: string;
}

export interface PinnedQuestion {
  q_id: string;
  sub_point_id: string;
  sub_point_name?: string;
  stem_preview?: string;
  selected?: string;
  official_answer?: string;
  guessed?: boolean;
  is_correct?: boolean;
  textbook_ref?: string;
}

export type ChatMode = 'qa' | 'feynman';
export type LegacyChatMode = ChatMode | 'quiz_review' | 'feynman_prep' | 'variant_drill' | 'free_qa';
export type TokenBudgetMode = 'saver' | 'deep';

export interface TokenUsageInfo {
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  thinking_tokens?: number;
  total_tokens: number;
  budget_mode?: TokenBudgetMode;
}

export interface PendingSession {
  session_id: string | null;
  status: 'idle' | 'pending' | 'resolved';
  trigger_mode: LegacyChatMode | null;
  chapter_id: string | null;
  target_sub_points: string[];
  pinned_questions: PinnedQuestion[];
  feynman_draft: string;
  created_at: string | null;
  updated_at: string;
}

export type LLMProtocol = 'openai' | 'anthropic' | 'gemini';
export type LLMProviderGroup = 'domestic' | 'global' | 'local';

export interface LLMProviderPreset {
  group: LLMProviderGroup;
  label: string;
  protocol: LLMProtocol;
  base_url: string;
  default_model: string;
  models: string[];
}

export interface LLMConfigPublic {
  configured: boolean;
  provider: string;
  protocol: LLMProtocol;
  base_url: string;
  model: string;
  proxy_url: string;
  has_api_key: boolean;
  api_key_preview: string;
  presets: Record<string, LLMProviderPreset>;
}

export interface LLMTestResult {
  ok: boolean;
  latency_ms?: number;
  model?: string;
  protocol?: string;
  preview?: string;
  error?: string;
}

export interface LLMModelsResult {
  ok: boolean;
  models: string[];
  error?: string;
}

export interface ChatImageAttachment {
  id: string;
  data_url: string;
  mime_type: string;
  name?: string;
}

export interface ChatMessageItem {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  images?: ChatImageAttachment[];
  slice_sources?: Array<{ ref: string; source_mode: string; title: string; lines: string }>;
  receipts?: string[];
  usage?: TokenUsageInfo;
  needs_config?: boolean;
}

export interface DashboardPayload {
  subjects: SubjectInfo[];
  chapters: ChapterItem[];
  cross_edges: CrossEdge[];
  due_queue: DueQueueItem[];
  summary: {
    total_chapters: number;
    ready_quiz_chapters: number;
    total_sub_points: number;
    status_counts: Record<MasteryStatus, number>;
    due_count: number;
    total_notes: number;
    raw_textbook_ready: boolean;
  };
  pending_session: PendingSession;
  data_dir: string;
}

export interface QuizQuestion {
  q_id: string;
  source: 'real_408' | 'textbook';
  year: number | null;
  sub_point_id: string;
  q_type: 'single_choice' | 'subjective';
  stem: string;
  options: string[];
  official_answer: string;
  rubric_points: string[];
  textbook_ref?: string;
  concept_section?: string;
  history: {
    attempts: number;
    wrong_count: number;
    guessed_count: number;
    last_result: string | null;
    blind_recommended: boolean;
  };
}

export interface ChapterQuizPayload {
  chapter: ChapterItem;
  mode: string;
  total_in_bank: number;
  questions: QuizQuestion[];
}

export interface SubPointSubmitResult {
  sub_point_id: string;
  sub_point_name: string;
  feynman_worthy: boolean;
  total: number;
  wrong: number;
  guessed: number;
  accuracy: number;
  old_status: MasteryStatus;
  new_status: MasteryStatus;
  next_review: string;
}

export interface GradedQuestion {
  q_id: string;
  sub_point_id: string;
  sub_point_name: string;
  source: string;
  year: number | null;
  stem: string;
  options: string[];
  selected: string;
  official_answer: string;
  is_correct: boolean;
  guessed: boolean;
  rubric_points: string[];
  textbook_ref: string;
}

export interface QuizSubmitResponse {
  session_id: string;
  chapter_id: string;
  summary: {
    total: number;
    correct: number;
    wrong: number;
    guessed_correct: number;
    accuracy: number;
  };
  sub_point_results: SubPointSubmitResult[];
  problem_wall: GradedQuestion[];
  graded_items: GradedQuestion[];
  pending_session: PendingSession;
}

export type NoteCardType = 'feynman_anchor' | 'pitfall_refute' | 'extension_insight';

export type RuntimeMode = 'local_server' | 'standalone_pwa';
export type CloudSyncProvider = 'github' | 'gitee';

export interface CloudSyncConfig {
  enabled: boolean;
  provider: CloudSyncProvider;
  owner: string;
  repo: string;
  branch: string;
  token: string;
  auto_push: boolean;
  last_sync_at: string | null;
  last_sync_direction: 'push' | 'pull' | null;
  last_error: string | null;
}

export interface BackupPackage {
  schema_version: string;
  exported_at: string;
  source?: string;
  mastery_state: any;
  wrong_questions: any;
  notes: NoteCard[];
}

export interface NoteCard {
  note_id: string;
  chapter_id: string;
  type: NoteCardType;
  type_label: string;
  sub_point_id: string;
  source: string;
  created_at: string;
  title: string;
  body: string;
  images?: ChatImageAttachment[];
}
