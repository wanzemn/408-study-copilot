import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudDownload,
  CloudUpload,
  Download,
  FileText,
  FolderOpen,
  HardDrive,
  Loader2,
  Lock,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { CloudSyncConfig, CloudSyncProvider } from '../types';
import {
  type BackupMeta,
  type CloudTestResult,
  needsBackupReminder,
  supportsLocalDirectoryBinding,
  testCloudSync,
} from '../syncEngine';

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
  storagePersisted: boolean;
  syncCfg: CloudSyncConfig;
  backupMeta: BackupMeta;
  syncing: boolean;
  remoteNewerAt: string | null;
  boundDirName: string | null;
  onSaveSyncConfig: (next: CloudSyncConfig) => void;
  onPushCloud: (cfg: CloudSyncConfig) => Promise<void>;
  onPullCloud: (cfg: CloudSyncConfig) => Promise<void>;
  onExportJson: () => Promise<void>;
  onImportJsonClick: () => void;
  onExportMarkdown: () => void;
  onBindLocalDir: () => Promise<void>;
  onWriteLocalDirNow: () => Promise<void>;
  onClearLocalDir: () => Promise<void>;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  open,
  onClose,
  storagePersisted,
  syncCfg,
  backupMeta,
  syncing,
  remoteNewerAt,
  boundDirName,
  onSaveSyncConfig,
  onPushCloud,
  onPullCloud,
  onExportJson,
  onImportJsonClick,
  onExportMarkdown,
  onBindLocalDir,
  onWriteLocalDirNow,
  onClearLocalDir,
}) => {
  const [provider, setProvider] = useState<CloudSyncProvider>(syncCfg.provider);
  const [owner, setOwner] = useState(syncCfg.owner);
  const [repo, setRepo] = useState(syncCfg.repo);
  const [branch, setBranch] = useState(syncCfg.branch);
  const [token, setToken] = useState(syncCfg.token);
  const [autoPush, setAutoPush] = useState(syncCfg.auto_push);
  const [testing, setTesting] = useState(false);
  const [testRes, setTestRes] = useState<CloudTestResult | null>(null);

  useEffect(() => {
    if (open) {
      setProvider(syncCfg.provider);
      setOwner(syncCfg.owner);
      setRepo(syncCfg.repo);
      setBranch(syncCfg.branch);
      setToken(syncCfg.token);
      setAutoPush(syncCfg.auto_push);
      setTestRes(null);
    }
  }, [open, syncCfg]);

  if (!open) return null;

  const canBindDir = supportsLocalDirectoryBinding();
  const reminder = needsBackupReminder(syncCfg, backupMeta);

  const buildDraftCfg = (overrideBranch?: string): CloudSyncConfig => ({
    ...syncCfg,
    enabled: Boolean(owner.trim() && repo.trim() && token.trim()),
    provider,
    owner: owner.trim(),
    repo: repo.trim(),
    branch: (overrideBranch || branch || (provider === 'gitee' ? 'master' : 'main')).trim(),
    token: token.trim(),
    auto_push: autoPush,
  });

  const handleSwitchProvider = (nextProv: CloudSyncProvider) => {
    setProvider(nextProv);
    if ((nextProv === 'github' && branch === 'master') || (nextProv === 'gitee' && branch === 'main')) {
      setBranch(nextProv === 'github' ? 'main' : 'master');
    }
    setTestRes(null);
  };

  const handleTestAndSave = async () => {
    const draft = buildDraftCfg();
    setTesting(true);
    setTestRes(null);
    try {
      const res = await testCloudSync(draft);
      setTestRes(res);
      if (res.ok) {
        const finalBranch = res.default_branch || draft.branch;
        setBranch(finalBranch);
        onSaveSyncConfig({
          ...draft,
          enabled: true,
          branch: finalBranch,
          last_error: null,
        });
      }
    } finally {
      setTesting(false);
    }
  };

  const handleDisableCloud = () => {
    const next: CloudSyncConfig = {
      ...buildDraftCfg(),
      enabled: false,
      last_error: null,
    };
    onSaveSyncConfig(next);
    setTestRes({ ok: true, message: '已暂停自动云同步（本地数据不受影响）' });
  };

  const fmtTime = (iso: string | null) => {
    if (!iso) return '从未';
    try {
      return new Date(iso).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      return iso.slice(0, 16);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#2b2523]/35 p-3 backdrop-blur-[2px]">
      <div className="fixed inset-0" onClick={onClose} />
      <div className="relative z-10 flex max-h-[88vh] w-[min(95vw,540px)] flex-col overflow-hidden rounded-2xl border border-[#d6cfc5] bg-[#faf8f4] text-[#2b2523] shadow-2xl">
        {/* Header */}
        <div className="flex shrink-0 items-center justify-between border-b border-[#e4ddd3] bg-[#ece7e1] px-4 py-3">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-[#7e4b8e]" />
            <div>
              <div className="text-sm font-bold text-[#2b2523]">长周期防丢与多端同步中心</div>
              <div className="text-[10.5px] text-[#6f665e]">
                四层持久化防线 · 零自建服务器 · 100% 自主掌控数据主权
              </div>
            </div>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[#7a7067] hover:bg-[#dfd8ce] hover:text-[#2b2523]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scrollable Body */}
        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 text-xs">
          {/* Layer 1 Health Status Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e0d9cf] bg-[#f4f1ea] px-3 py-2">
            <div className="flex items-center gap-1.5 text-[11px] text-[#4c443d]">
              <HardDrive className="h-3.5 w-3.5 text-[#2f8f63]" />
              <span>
                {storagePersisted
                  ? '系统持久化存储锁已开启（IndexedDB + 镜像双写）'
                  : '本地双写保护已开启（IndexedDB + localStorage 镜像）'}
              </span>
            </div>
            {syncCfg.enabled ? (
              <span className="inline-flex items-center gap-1 rounded-full border border-[#aed9c5] bg-[#e3f4ec] px-2 py-0.5 text-[10.5px] font-medium text-[#1d6444]">
                <Cloud className="h-3 w-3" />
                {syncCfg.provider === 'gitee' ? 'Gitee' : 'GitHub'} 自动同步 · {fmtTime(syncCfg.last_sync_at)}
              </span>
            ) : (
              <span className="rounded-full border border-[#dcd5ca] bg-[#faf8f4] px-2 py-0.5 text-[10.5px] text-[#7a7067]">
                仅本机存储
              </span>
            )}
          </div>

          {/* Remote Newer Notice */}
          {remoteNewerAt && syncCfg.enabled && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#caa9d6] bg-[#f3eaf6] px-3 py-2 text-[11px] text-[#5d2e6b]">
              <span>云端私有仓库发现更新进度（{fmtTime(remoteNewerAt)}），建议拉取合并。</span>
              <button
                onClick={() => onPullCloud(buildDraftCfg())}
                disabled={syncing}
                className="shrink-0 rounded-lg bg-[#7e4b8e] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#6a3d78] disabled:opacity-50"
              >
                立即拉取
              </button>
            </div>
          )}

          {/* Layer 4 Gentle Backup Hygiene Reminder */}
          {reminder.needed && (
            <div className="flex items-center gap-2 rounded-xl border border-[#ebd3a7] bg-[#fef6e4] px-3 py-2 text-[11px] text-[#965d04]">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#c27803]" />
              <span>{reminder.reason}</span>
            </div>
          )}

          {/* Section A: Layer 2 Auto Cloud Sync (Gitee / GitHub Private Repo) */}
          <div className="space-y-2.5 rounded-xl border border-[#ddd6cc] bg-[#f7f4ee] p-3.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold text-[#2b2523]">
                <Cloud className="h-4 w-4 text-[#7e4b8e]" />
                免费私有仓库自动云同步（iPad / 安卓 / 电脑三端防丢）
              </div>
              {syncCfg.enabled && (
                <button
                  onClick={handleDisableCloud}
                  className="text-[10.5px] text-[#8d8379] hover:text-[#c8373b]"
                >
                  暂停同步
                </button>
              )}
            </div>

            {/* Provider Switcher */}
            <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#ddd6cc] bg-[#eae4db] p-0.5 text-[11px]">
              <button
                onClick={() => handleSwitchProvider('gitee')}
                className={`rounded-md py-1.5 font-medium transition ${
                  provider === 'gitee'
                    ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                    : 'text-[#6f665e] hover:text-[#2b2523]'
                }`}
              >
                Gitee 码云（国内免梯直连）
              </button>
              <button
                onClick={() => handleSwitchProvider('github')}
                className={`rounded-md py-1.5 font-medium transition ${
                  provider === 'github'
                    ? 'bg-[#faf8f4] text-[#2b2523] shadow-2xs'
                    : 'text-[#6f665e] hover:text-[#2b2523]'
                }`}
              >
                GitHub 私有仓库（全球/Obsidian）
              </button>
            </div>

            {/* Repo Fields */}
            <div className="grid grid-cols-12 gap-1.5">
              <input
                value={owner}
                onChange={(e) => setOwner(e.target.value)}
                placeholder={provider === 'gitee' ? 'Gitee 用户名' : 'GitHub 用户名'}
                className="col-span-4 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[#7e4b8e]"
              />
              <input
                value={repo}
                onChange={(e) => setRepo(e.target.value)}
                placeholder="私有仓库名 (如 408-my-progress)"
                className="col-span-5 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[#7e4b8e]"
              />
              <input
                value={branch}
                onChange={(e) => setBranch(e.target.value)}
                placeholder="分支"
                className="col-span-3 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 font-mono text-[11px] outline-none focus:border-[#7e4b8e]"
              />
            </div>

            <div className="space-y-1">
              <div className="flex items-center gap-1.5 rounded-lg border border-[#dad3c8] bg-[#faf8f4] px-2.5 py-1.5 focus-within:border-[#7e4b8e]">
                <Lock className="h-3 w-3 shrink-0 text-[#8d8379]" />
                <input
                  type="password"
                  value={token}
                  onChange={(e) => setToken(e.target.value)}
                  placeholder={
                    provider === 'gitee'
                      ? 'Gitee 私人令牌（仅存本机，勾选 projects 权限）'
                      : 'GitHub Fine-grained Token（仅存本机，勾选该库 Contents 读写）'
                  }
                  className="min-w-0 flex-1 bg-transparent font-mono text-[11px] outline-none"
                />
              </div>
              <div className="text-[10px] leading-relaxed text-[#7a7067]">
                {provider === 'gitee'
                  ? '30 秒配置：在 gitee.com 免费建一个「私有仓库」（勾初始化 README）→ 个人设置 → 私人令牌 → 生成新令牌（勾 projects）粘入即可。'
                  : '30 秒配置：在 github.com 免费建一个「Private」空仓库（勾 Add README）→ Settings → Fine-grained tokens → 仅授予该库 Contents (Read & Write)。'}
              </div>
            </div>

            <label className="flex cursor-pointer items-center gap-2 text-[11px] text-[#4c443d]">
              <input
                type="checkbox"
                checked={autoPush}
                onChange={(e) => setAutoPush(e.target.checked)}
                className="accent-[#7e4b8e]"
              />
              <span>每次交卷 / 费曼升级 / 记短卡后自动静默备份（同时写 JSON 进度 + Obsidian 短卡 `.md`）</span>
            </label>

            {testRes && (
              <div
                className={`flex items-start gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] ${
                  testRes.ok
                    ? testRes.is_private === false
                      ? 'border-[#ebd3a7] bg-[#fef6e4] text-[#965d04]'
                      : 'border-[#aed9c5] bg-[#e3f4ec] text-[#1d6444]'
                    : 'border-[#eab5b7] bg-[#fce8e8] text-[#9f1d24]'
                }`}
              >
                {testRes.ok ? (
                  <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                ) : (
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                )}
                <span className="break-all">{testRes.ok ? testRes.message : testRes.error}</span>
              </div>
            )}

            {syncCfg.last_error && !testRes && (
              <div className="rounded-lg border border-[#eab5b7] bg-[#fce8e8] px-2.5 py-1.5 text-[10.5px] text-[#9f1d24]">
                上次自动同步失败：{syncCfg.last_error}
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5 pt-0.5">
              <button
                onClick={handleTestAndSave}
                disabled={testing || !owner.trim() || !repo.trim() || !token.trim()}
                className="inline-flex items-center justify-center gap-1 rounded-lg bg-[#7e4b8e] py-1.5 text-[11px] font-semibold text-white hover:bg-[#6a3d78] disabled:opacity-45"
              >
                {testing && <Loader2 className="h-3 w-3 animate-spin" />}
                {testing ? '校验中...' : '测试并启用'}
              </button>
              <button
                onClick={() => onPushCloud(buildDraftCfg())}
                disabled={syncing || !owner.trim() || !repo.trim() || !token.trim()}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-1.5 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9] disabled:opacity-45"
              >
                {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <CloudUpload className="h-3.5 w-3.5 text-[#2f8f63]" />}
                立即推送 ↑
              </button>
              <button
                onClick={() => onPullCloud(buildDraftCfg())}
                disabled={syncing || !owner.trim() || !repo.trim() || !token.trim()}
                className="inline-flex items-center justify-center gap-1 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-1.5 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9] disabled:opacity-45"
              >
                {syncing ? <Loader2 className="h-3 w-3 animate-spin" /> : <CloudDownload className="h-3.5 w-3.5 text-[#4a7091]" />}
                从云端拉取 ↓
              </button>
            </div>
          </div>

          {/* Section B: Layer 3 Desktop Direct Local Folder Binding (Desktop Chrome/Edge only) */}
          {canBindDir && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-[#ddd6cc] bg-[#f7f4ee] px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 font-semibold text-[#2b2523]">
                  <FolderOpen className="h-3.5 w-3.5 text-[#4a7091]" />
                  电脑浏览器直连本地文件夹自动落盘
                </div>
                <div className="mt-0.5 truncate text-[10.5px] text-[#7a7067]">
                  {boundDirName
                    ? `已绑定目录：「${boundDirName}」（每次变更自动写入 JSON + MD）`
                    : '无需运行 Python，直接把进度与短卡实时写进电脑硬盘文件夹'}
                </div>
              </div>
              {boundDirName ? (
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={onWriteLocalDirNow}
                    className="rounded-lg border border-[#d6cfc5] bg-[#faf8f4] px-2.5 py-1 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9]"
                  >
                    立即写入
                  </button>
                  <button
                    onClick={onClearLocalDir}
                    className="rounded-lg px-2 py-1 text-[11px] text-[#8d8379] hover:text-[#c8373b]"
                  >
                    解绑
                  </button>
                </div>
              ) : (
                <button
                  onClick={onBindLocalDir}
                  className="shrink-0 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] px-2.5 py-1.5 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9]"
                >
                  选择文件夹
                </button>
              )}
            </div>
          )}

          {/* Section C: Instant Offline File Export / Import (Layer 4 Universal Fallback) */}
          <div className="space-y-2 rounded-xl border border-[#ddd6cc] bg-[#f7f4ee] p-3.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-[#2b2523]">离线手动导出 / 导入（免账号通用兜底）</span>
              <span className="text-[10px] text-[#857b71]">
                上次备份：{fmtTime(backupMeta.last_exported_at)}
              </span>
            </div>
            <div className="grid grid-cols-3 gap-1.5">
              <button
                onClick={onExportJson}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-2 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9]"
              >
                <Download className="h-3.5 w-3.5 text-[#7e4b8e]" />
                导出进度 (.json)
              </button>
              <button
                onClick={onImportJsonClick}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-2 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9]"
              >
                <Upload className="h-3.5 w-3.5 text-[#2f8f63]" />
                导入进度 (.json)
              </button>
              <button
                onClick={onExportMarkdown}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[#d6cfc5] bg-[#faf8f4] py-2 text-[11px] font-medium text-[#2b2523] hover:bg-[#eae3d9]"
              >
                <FileText className="h-3.5 w-3.5 text-[#4a7091]" />
                导出短卡 (.md)
              </button>
            </div>
          </div>

          {/* Non-Commercial Copyright & Infringement Takedown Notice */}
          <div className="space-y-1 rounded-xl border border-[#e3dcd2] bg-[#f4f1ea]/80 px-3.5 py-2.5 text-[10.5px] leading-relaxed text-[#6f665e]">
            <div className="font-semibold text-[#4c443d]">版权声明 · 严禁商用 · 侵权快速下架通道</div>
            <p>
              本项目仅限<strong>个人免费学习与非商业交流</strong>（代码遵循 PolyForm Noncommercial 1.0.0，文档遵循 CC BY-NC-SA 4.0），
              <strong>严禁任何机构或个人打包售卖、付费套壳或用于任何商业营利用途</strong>。
            </p>
            <p>
              本工具与教育部教育考试院及任何高校教材出版社、商业教辅机构无任何官方关联，书目与考纲名称仅作检索参考，不分发原教材全文，请支持正版纸质书。
              如个别题目或表述涉及权益争议，请通过{' '}
              <a
                href="https://github.com/wanzemn/408-study-copilot/issues"
                target="_blank"
                rel="noopener noreferrer"
                className="font-medium text-[#7e4b8e] underline hover:text-[#5d2e6b]"
              >
                GitHub Issues
              </a>{' '}
              提交说明，核实后 48 小时内删除。
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
