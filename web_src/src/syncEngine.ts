/**
 * 4-Layer Long-Cycle Data Durability & Sync Engine for 408 Study Copilot.
 *
 * Zero backend, zero App filing, 100% user-owned data:
 *  Layer 1: OS-level navigator.storage.persist() + IndexedDB/localStorage dual shadow write
 *  Layer 2: Zero-server auto cloud sync via user's private GitHub (api.github.com) or Gitee (gitee.com/api/v5) repo
 *  Layer 3: Desktop Chromium File System Access API (showDirectoryPicker) direct local folder auto-save
 *  Layer 4: Gentle local backup hygiene counter (reminds after >=3 mutations or >=7 days if cloud sync is off)
 */

import type { BackupPackage, CloudSyncConfig, CloudSyncProvider, NoteCard } from './types';

const SYNC_CFG_KEY = 'copilot408_v1_cloud_sync_cfg';
const BACKUP_META_KEY = 'copilot408_v1_backup_meta';
const IDB_DIR_DB = 'copilot_408_local_v1';
const IDB_DIR_STORE = 'kv';
const DIR_HANDLE_KEY = 'desktop_dir_handle';

export interface BackupMeta {
  last_exported_at: string | null;
  mutations_since_backup: number;
}

export interface CloudTestResult {
  ok: boolean;
  is_private?: boolean;
  default_branch?: string;
  remote_exported_at?: string | null;
  message?: string;
  error?: string;
}

export function defaultCloudSyncConfig(): CloudSyncConfig {
  return {
    enabled: false,
    provider: 'gitee',
    owner: '',
    repo: '408-my-progress',
    branch: 'master',
    token: '',
    auto_push: true,
    last_sync_at: null,
    last_sync_direction: null,
    last_error: null,
  };
}

export function loadCloudSyncConfig(): CloudSyncConfig {
  try {
    const raw = localStorage.getItem(SYNC_CFG_KEY);
    if (raw) {
      return { ...defaultCloudSyncConfig(), ...JSON.parse(raw) };
    }
  } catch {
    // ignore
  }
  return defaultCloudSyncConfig();
}

export function saveCloudSyncConfig(cfg: CloudSyncConfig): CloudSyncConfig {
  try {
    localStorage.setItem(SYNC_CFG_KEY, JSON.stringify(cfg));
  } catch {
    // ignore
  }
  return cfg;
}

export function loadBackupMeta(): BackupMeta {
  try {
    const raw = localStorage.getItem(BACKUP_META_KEY);
    if (raw) return { last_exported_at: null, mutations_since_backup: 0, ...JSON.parse(raw) };
  } catch {
    // ignore
  }
  return { last_exported_at: null, mutations_since_backup: 0 };
}

export function recordProgressMutation(): BackupMeta {
  const cur = loadBackupMeta();
  const next: BackupMeta = {
    last_exported_at: cur.last_exported_at,
    mutations_since_backup: cur.mutations_since_backup + 1,
  };
  try {
    localStorage.setItem(BACKUP_META_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function markBackupFresh(): BackupMeta {
  const next: BackupMeta = {
    last_exported_at: new Date().toISOString(),
    mutations_since_backup: 0,
  };
  try {
    localStorage.setItem(BACKUP_META_KEY, JSON.stringify(next));
  } catch {
    // ignore
  }
  return next;
}

export function needsBackupReminder(cfg: CloudSyncConfig, meta: BackupMeta): { needed: boolean; reason: string } {
  if (cfg.enabled && cfg.token && cfg.owner && cfg.repo && !cfg.last_error) {
    return { needed: false, reason: '' };
  }
  if (meta.mutations_since_backup >= 3) {
    return { needed: true, reason: `已有 ${meta.mutations_since_backup} 次新进度未备份，建议导出 .json 或开启私有仓库同步` };
  }
  if (meta.mutations_since_backup > 0 && meta.last_exported_at) {
    const days = (Date.now() - Date.parse(meta.last_exported_at)) / 86400000;
    if (days >= 7) {
      return { needed: true, reason: `距上次备份已过 ${Math.floor(days)} 天，建议保存一份新进度包` };
    }
  }
  return { needed: false, reason: '' };
}

// ---------- Layer 1: OS Persistent Storage Lock ----------
export async function requestPersistentStorage(): Promise<{ supported: boolean; persisted: boolean }> {
  try {
    if (!navigator.storage || typeof navigator.storage.persisted !== 'function') {
      return { supported: false, persisted: false };
    }
    const already = await navigator.storage.persisted();
    if (already) return { supported: true, persisted: true };
    if (typeof navigator.storage.persist === 'function') {
      const granted = await navigator.storage.persist();
      return { supported: true, persisted: Boolean(granted) };
    }
    return { supported: true, persisted: false };
  } catch {
    return { supported: false, persisted: false };
  }
}

// ---------- UTF-8 Safe Base64 Helpers ----------
export function encodeUtf8Base64(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeUtf8Base64(b64: string): string {
  const cleaned = (b64 || '').replace(/\s+/g, '');
  const binary = atob(cleaned);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder('utf-8').decode(bytes);
}

// ---------- Obsidian Markdown Generator ----------
const NOTE_EXPORT_LABELS: Record<string, string> = {
  feynman_anchor: '一句话总结',
  pitfall_refute: '易错避坑',
  extension_insight: '拓展补充',
};

export function buildNotesMarkdown(notes: NoteCard[]): string {
  const grouped = new Map<string, NoteCard[]>();
  for (const n of notes) {
    const list = grouped.get(n.chapter_id) || [];
    list.push(n);
    grouped.set(n.chapter_id, list);
  }
  const lines: string[] = [
    '# 408 Study Copilot · 个人考前冲刺短卡集',
    '',
    `> 更新日期：${new Date().toISOString().slice(0, 10)} · 共 ${notes.length} 张高价值短卡`,
    '',
  ];
  if (notes.length === 0) {
    lines.push('暂无已沉淀的高价值短卡。');
  } else {
    for (const [chId, list] of grouped.entries()) {
      lines.push(`## ${chId}`, '');
      for (const n of list) {
        const label = NOTE_EXPORT_LABELS[n.type] || n.type_label || '笔记';
        const cleanTitle = (n.title || '').replace(/^(?:\[[^\]]+\]\s*)+/, '').trim() || label;
        lines.push(`### [${label}] ${cleanTitle}`);
        if (n.sub_point_id) lines.push(`- 微考点：\`${n.sub_point_id}\``);
        const bodyText = (n.body || '').trim();
        if (bodyText) {
          lines.push('', bodyText);
        }
        const imgs = (n.images || []).filter((im) => Boolean(im && typeof im.data_url === 'string' && im.data_url.trim()));
        if (imgs.length > 0) {
          lines.push('');
          for (const im of imgs) {
            lines.push(`![附图](${im.data_url})`);
          }
        }
        lines.push('');
      }
    }
  }
  return lines.join('\n');
}

// ---------- Layer 2: GitHub & Gitee Private Repo Cloud Sync ----------
const SYNC_JSON_FILE = '408-progress-sync.json';
const SYNC_MD_FILE = '408-feynman-notes.md';

function normalizeRepoInputs(cfg: CloudSyncConfig) {
  const owner = cfg.owner.trim().replace(/^@/, '');
  const repo = cfg.repo.trim().replace(/\.git$/i, '');
  const branch = (cfg.branch || (cfg.provider === 'gitee' ? 'master' : 'main')).trim();
  const token = cfg.token.trim();
  return { provider: cfg.provider, owner, repo, branch, token };
}

async function readRemoteFile(
  provider: CloudSyncProvider,
  owner: string,
  repo: string,
  branch: string,
  token: string,
  filePath: string
): Promise<{ exists: boolean; sha?: string; text?: string }> {
  if (provider === 'github') {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
    const res = await fetch(url, {
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
      },
    });
    if (res.status === 404) return { exists: false };
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`GitHub 读取失败 (HTTP ${res.status}): ${txt.slice(0, 180)}`);
    }
    const data = await res.json();
    return {
      exists: true,
      sha: data.sha,
      text: data.content ? decodeUtf8Base64(data.content) : '',
    };
  }

  // Gitee API v5
  const url = `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}?access_token=${encodeURIComponent(token)}&ref=${encodeURIComponent(branch)}`;
  const res = await fetch(url, { headers: { Accept: 'application/json' } });
  if (res.status === 404) return { exists: false };
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Gitee 读取失败 (HTTP ${res.status}): ${txt.slice(0, 180)}`);
  }
  const data = await res.json();
  // Gitee returns [] when path does not exist on an initialized repo
  if (Array.isArray(data) || !data?.sha) return { exists: false };
  return {
    exists: true,
    sha: data.sha,
    text: data.content ? decodeUtf8Base64(data.content) : '',
  };
}

async function writeRemoteFile(
  provider: CloudSyncProvider,
  owner: string,
  repo: string,
  branch: string,
  token: string,
  filePath: string,
  contentText: string,
  commitMessage: string
): Promise<void> {
  const existing = await readRemoteFile(provider, owner, repo, branch, token, filePath);
  const b64 = encodeUtf8Base64(contentText);

  if (provider === 'github') {
    const url = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`;
    const body: Record<string, string> = {
      message: commitMessage,
      content: b64,
      branch,
    };
    if (existing.exists && existing.sha) body.sha = existing.sha;
    const res = await fetch(url, {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      throw new Error(`GitHub 写入 ${filePath} 失败 (HTTP ${res.status}): ${txt.slice(0, 200)}`);
    }
    return;
  }

  // Gitee API v5: POST to create new file, PUT to update existing file
  const url = `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/contents/${filePath}`;
  const method = existing.exists && existing.sha ? 'PUT' : 'POST';
  const body: Record<string, string> = {
    access_token: token,
    content: b64,
    message: commitMessage,
    branch,
  };
  if (existing.exists && existing.sha) body.sha = existing.sha;
  const res = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`Gitee 写入 ${filePath} 失败 (HTTP ${res.status}): ${txt.slice(0, 200)}`);
  }
}

export async function testCloudSync(cfg: CloudSyncConfig): Promise<CloudTestResult> {
  const { provider, owner, repo, branch, token } = normalizeRepoInputs(cfg);
  if (!owner || !repo || !token) {
    return { ok: false, error: '请填写用户名、仓库名与个人访问令牌 (Token)' };
  }
  try {
    let isPrivate = true;
    let defaultBranch = branch;
    if (provider === 'github') {
      const res = await fetch(`https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`, {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'application/vnd.github+json',
        },
      });
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return { ok: false, error: `GitHub 仓库验证失败 (HTTP ${res.status})：请检查仓库名和 Token 权限。${txt.slice(0, 120)}` };
      }
      const meta = await res.json();
      isPrivate = Boolean(meta.private);
      defaultBranch = String(meta.default_branch || branch);
    } else {
      const res = await fetch(
        `https://gitee.com/api/v5/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}?access_token=${encodeURIComponent(token)}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) {
        const txt = await res.text().catch(() => '');
        return { ok: false, error: `Gitee 仓库验证失败 (HTTP ${res.status})：请检查仓库路径和私人令牌。${txt.slice(0, 120)}` };
      }
      const meta = await res.json();
      isPrivate = Boolean(meta.private);
      defaultBranch = String(meta.default_branch || branch);
    }

    let remoteExportedAt: string | null = null;
    try {
      const remoteFile = await readRemoteFile(provider, owner, repo, defaultBranch, token, SYNC_JSON_FILE);
      if (remoteFile.exists && remoteFile.text) {
        const parsed = JSON.parse(remoteFile.text);
        remoteExportedAt = parsed?.exported_at || null;
      }
    } catch {
      // empty repo or first push is completely normal
    }

    return {
      ok: true,
      is_private: isPrivate,
      default_branch: defaultBranch,
      remote_exported_at: remoteExportedAt,
      message: isPrivate
        ? `已连通私有仓库 ${owner}/${repo}（分支 ${defaultBranch}）`
        : `已连通 ${owner}/${repo}（注意：该仓库目前是公开仓库，建议改为私有以保护个人学习记录）`,
    };
  } catch (err: any) {
    return {
      ok: false,
      error: `网络请求失败：${err?.message || '请检查网络连接或仓库地址'}`,
    };
  }
}

export async function pushBackupToCloud(cfg: CloudSyncConfig, pkg: BackupPackage): Promise<{ synced_at: string }> {
  const { provider, owner, repo, branch, token } = normalizeRepoInputs(cfg);
  if (!owner || !repo || !token) throw new Error('尚未配置云同步仓库信息');

  const stamp = new Date().toISOString();
  const msg = `sync(408): auto-backup ${stamp.slice(0, 16).replace('T', ' ')}`;
  await writeRemoteFile(provider, owner, repo, branch, token, SYNC_JSON_FILE, JSON.stringify(pkg, null, 2), msg);
  const md = buildNotesMarkdown(pkg.notes || []);
  await writeRemoteFile(provider, owner, repo, branch, token, SYNC_MD_FILE, md, msg);

  saveCloudSyncConfig({
    ...cfg,
    last_sync_at: stamp,
    last_sync_direction: 'push',
    last_error: null,
  });
  markBackupFresh();
  return { synced_at: stamp };
}

export async function pullBackupFromCloud(cfg: CloudSyncConfig): Promise<BackupPackage> {
  const { provider, owner, repo, branch, token } = normalizeRepoInputs(cfg);
  if (!owner || !repo || !token) throw new Error('尚未配置云同步仓库信息');

  const remote = await readRemoteFile(provider, owner, repo, branch, token, SYNC_JSON_FILE);
  if (!remote.exists || !remote.text) {
    throw new Error(`云端仓库 ${owner}/${repo} 中尚未找到 ${SYNC_JSON_FILE}，请先在已有进度的设备上点击「立即推送云端」。`);
  }
  const pkg = JSON.parse(remote.text) as BackupPackage;
  saveCloudSyncConfig({
    ...cfg,
    last_sync_at: new Date().toISOString(),
    last_sync_direction: 'pull',
    last_error: null,
  });
  markBackupFresh();
  return pkg;
}

export async function checkRemoteNewer(cfg: CloudSyncConfig): Promise<string | null> {
  if (!cfg.enabled || !cfg.owner || !cfg.repo || !cfg.token) return null;
  const { provider, owner, repo, branch, token } = normalizeRepoInputs(cfg);
  try {
    const remote = await readRemoteFile(provider, owner, repo, branch, token, SYNC_JSON_FILE);
    if (!remote.exists || !remote.text) return null;
    const parsed = JSON.parse(remote.text) as BackupPackage;
    if (!parsed?.exported_at) return null;
    if (!cfg.last_sync_at || Date.parse(parsed.exported_at) > Date.parse(cfg.last_sync_at) + 5000) {
      return parsed.exported_at;
    }
    return null;
  } catch {
    return null;
  }
}

// ---------- Layer 3: Desktop Browser Direct Local Folder Binding ----------
let boundDirHandle: any = null;

export function supportsLocalDirectoryBinding(): boolean {
  return typeof window !== 'undefined' && typeof (window as any).showDirectoryPicker === 'function';
}

async function saveDirHandleToIdb(handle: any): Promise<void> {
  try {
    const req = indexedDB.open(IDB_DIR_DB, 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_DIR_STORE)) {
          req.result.createObjectStore(IDB_DIR_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_DIR_STORE, 'readwrite');
      tx.objectStore(IDB_DIR_STORE).put(handle, DIR_HANDLE_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function restoreSavedDirHandle(): Promise<string | null> {
  if (!supportsLocalDirectoryBinding()) return null;
  if (boundDirHandle) return boundDirHandle.name || '已绑定目录';
  try {
    const req = indexedDB.open(IDB_DIR_DB, 1);
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(IDB_DIR_STORE)) {
          req.result.createObjectStore(IDB_DIR_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const handle = await new Promise<any>((resolve) => {
      const tx = db.transaction(IDB_DIR_STORE, 'readonly');
      const r = tx.objectStore(IDB_DIR_STORE).get(DIR_HANDLE_KEY);
      r.onsuccess = () => resolve(r.result || null);
      r.onerror = () => resolve(null);
    });
    if (handle) {
      boundDirHandle = handle;
      return handle.name || '已绑定目录';
    }
  } catch {
    // ignore
  }
  return null;
}

export async function pickLocalDirectory(): Promise<string> {
  if (!supportsLocalDirectoryBinding()) {
    throw new Error('当前平板/手机浏览器受系统沙箱限制不支持直连本地文件夹，请使用上方「Gitee / GitHub 私有仓库自动同步」。');
  }
  const handle = await (window as any).showDirectoryPicker({ mode: 'readwrite' });
  boundDirHandle = handle;
  await saveDirHandleToIdb(handle);
  return handle.name || '已绑定目录';
}

export async function clearLocalDirectory(): Promise<void> {
  boundDirHandle = null;
  await saveDirHandleToIdb(null);
}

export async function writeBackupToLocalDirectory(pkg: BackupPackage, interactive = false): Promise<boolean> {
  if (!boundDirHandle) return false;
  try {
    let perm = await boundDirHandle.queryPermission({ mode: 'readwrite' });
    if (perm !== 'granted') {
      if (!interactive) return false;
      perm = await boundDirHandle.requestPermission({ mode: 'readwrite' });
      if (perm !== 'granted') return false;
    }
    const writeFile = async (filename: string, text: string) => {
      const fh = await boundDirHandle.getFileHandle(filename, { create: true });
      const writable = await fh.createWritable();
      await writable.write(text);
      await writable.close();
    };
    await writeFile(SYNC_JSON_FILE, JSON.stringify(pkg, null, 2));
    await writeFile(SYNC_MD_FILE, buildNotesMarkdown(pkg.notes || []));
    markBackupFresh();
    return true;
  } catch {
    return false;
  }
}
