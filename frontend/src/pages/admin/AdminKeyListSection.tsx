import { memo, useMemo } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  Copy,
  Edit,
  Folder,
  Key,
  Plus,
  Power,
  PowerOff,
  RefreshCw,
  Trash2,
  Wallet,
} from 'lucide-react';
import { QuotaArcs } from '../channels/components/QuotaComponents';
import { ApiKeyData, ApiKeyState, KeyTreeRow } from './types';
import { buildQuotaDisplayInfo } from './quotaUtils';

export const AdminKeyListSection = memo(function AdminKeyListSection({
  loading,
  keys,
  treeRows,
  collapsedKeys,
  keyStates,
  quotaStates,
  onToggleCollapsed,
  onOpenSheet,
  onOpenCreditsDialog,
  onOpenKeyAnalytics,
  onOpenBranchUsage,
  onToggleEnabled,
  onDelete,
  onCopy,
}: {
  loading: boolean;
  keys: ApiKeyData[];
  treeRows: KeyTreeRow[];
  collapsedKeys: Set<string>;
  keyStates: Record<string, ApiKeyState>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  quotaStates: Record<string, Record<string, any>>;
  onToggleCollapsed: (id: string) => void;
  onOpenSheet: (index?: number | null, copyFrom?: ApiKeyData | null, parentId?: string) => void;
  onOpenCreditsDialog: (api: string) => void;
  onOpenKeyAnalytics: (keyObj: ApiKeyData) => void;
  onOpenBranchUsage: (keyObj: ApiKeyData) => void;
  onToggleEnabled: (index: number) => void;
  onDelete: (index: number) => void;
  onCopy: (text: string) => void;
}) {
  // O(1) parent name lookup instead of O(N) keys.find() per row
  const parentNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const k of keys) {
      if (k.id) map.set(k.id, k.name || '未命名');
    }
    return map;
  }, [keys]);

  const getStatusInfo = (keyStr: string) => {
    const state = keyStates[keyStr];
    if (!state) return { icon: <AlertCircle className="w-3.5 h-3.5" />, label: '未知', cls: 'bg-muted text-muted-foreground' };
    if (state.enabled) {
      return {
        icon: <CheckCircle2 className="w-3.5 h-3.5" />,
        label: '启用中',
        cls: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-500 border border-emerald-500/20',
      };
    }
    return {
      icon: <AlertTriangle className="w-3.5 h-3.5" />,
      label: '已停用',
      cls: 'bg-red-500/10 text-red-600 dark:text-red-500 border border-red-500/20',
    };
  };

  const renderTreeToggle = (key: ApiKeyData, hasChildren: boolean) =>
    hasChildren && key.id ? (
      <button
        type="button"
        onClick={() => onToggleCollapsed(key.id!)}
        aria-expanded={!collapsedKeys.has(key.id)}
        aria-label={`${collapsedKeys.has(key.id) ? '展开' : '折叠'}下级 Key`}
        className="mr-2 px-1 text-primary"
      >
        {collapsedKeys.has(key.id) ? '+' : '−'}
      </button>
    ) : null;

  return (
    <>
      {/* Mobile Card List */}
      <div className="md:hidden space-y-4">
        {loading && keys.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">加载密钥数据...</div>
        ) : keys.length === 0 ? (
          <div className="p-12 text-center text-muted-foreground">
            <Key className="w-12 h-12 mb-3 opacity-50 mx-auto" />
            <h3 className="text-lg font-medium text-foreground">暂无 API 密钥</h3>
            <p className="text-sm mt-1 mb-4">创建您的第一个密钥以允许客户端接入</p>
            <button onClick={() => onOpenSheet()} className="text-primary hover:underline text-sm font-medium">
              + 新增 API Key
            </button>
          </div>
        ) : (
          treeRows.map(({ key: keyObj, index: idx, depth, hasChildren }) => {
            const status = getStatusInfo(keyObj.api);
            const quota = buildQuotaDisplayInfo(quotaStates[keyObj.api]);
            const name = keyObj.name || keyObj.preferences?.name || '未命名密钥';
            const groups = keyObj.groups || (keyObj.group ? [keyObj.group] : ['default']);
            return (
              <div
                key={keyObj.id || idx}
                style={{ marginLeft: Math.min(depth, 6) * 12 }}
                className="bg-card border border-border rounded-xl p-4"
              >
                <div className="flex items-start justify-between mb-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium text-foreground truncate">
                      {renderTreeToggle(keyObj, hasChildren)}
                      {name}
                    </div>
                    {keyObj.parent_id && (
                      <div className="text-xs text-muted-foreground">
                        上级：{parentNameMap.get(keyObj.parent_id) || '未命名'} · 受上级权限及额度限制
                      </div>
                    )}
                    <div className="text-xs text-muted-foreground font-mono mt-1 flex items-center gap-1.5">
                      <Key className="w-3 h-3 flex-shrink-0" />
                      {keyObj.api.slice(0, 7)}...{keyObj.api.slice(-4)}
                      <button
                        onClick={() => onCopy(keyObj.api)}
                        className="text-muted-foreground/60 hover:text-foreground"
                      >
                        <Copy className="w-3 h-3" />
                      </button>
                    </div>
                  </div>
                  {keyObj.enabled === false ? (
                    <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium flex-shrink-0 bg-red-500/10 text-red-600 dark:text-red-500 border border-red-500/20">
                      <PowerOff className="w-3.5 h-3.5" /> 已禁用
                    </span>
                  ) : (
                    <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium flex-shrink-0 ${status.cls}`}>
                      {status.icon} {status.label}
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2 mb-3 text-xs">
                  <span
                    className={`px-2 py-0.5 rounded font-medium ${
                      keyObj.role === 'admin'
                        ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400'
                        : 'bg-muted text-muted-foreground'
                    }`}
                  >
                    {keyObj.role || 'user'}
                  </span>
                  {groups.map(g => (
                    <span key={g} className="flex items-center gap-1 bg-muted text-foreground px-1.5 py-0.5 rounded">
                      <Folder className="w-3 h-3" />
                      {g}
                    </span>
                  ))}
                  {quota.percent !== undefined && <QuotaArcs quotaInner={quota.percent} />}
                  <span className="text-muted-foreground">{quota.text}</span>
                </div>
                <div className="flex items-center justify-end gap-1 pt-3 border-t border-border">
                  <button
                    onClick={() => onOpenCreditsDialog(keyObj.api)}
                    className="p-1.5 text-emerald-600 dark:text-emerald-500 hover:bg-emerald-500/10 rounded-md"
                    title="充值"
                  >
                    <Wallet className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onOpenKeyAnalytics(keyObj)}
                    className="p-1.5 text-primary hover:bg-primary/10 rounded-md"
                    title="用量分析"
                  >
                    <BarChart3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onOpenBranchUsage(keyObj)}
                    className="p-1.5 text-muted-foreground hover:bg-muted rounded-md"
                    title="直接与下级用量汇总"
                  >
                    <BarChart3 className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onOpenSheet(null, null, keyObj.id)}
                    disabled={!keyObj.id}
                    className="p-1.5 text-primary hover:bg-muted rounded-md"
                    title="创建子 Key"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onOpenSheet(null, keyObj)}
                    className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                    title="复制"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onToggleEnabled(idx)}
                    className={`p-1.5 rounded-md ${
                      keyObj.enabled === false
                        ? 'text-emerald-600 dark:text-emerald-500 hover:bg-emerald-500/10'
                        : 'text-amber-600 dark:text-amber-500 hover:bg-amber-500/10'
                    }`}
                    title={keyObj.enabled === false ? '启用' : '禁用'}
                  >
                    {keyObj.enabled === false ? <Power className="w-4 h-4" /> : <PowerOff className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={() => onOpenSheet(idx)}
                    className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                    title="编辑"
                  >
                    <Edit className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => onDelete(idx)}
                    className="p-1.5 text-red-600 dark:text-red-500 hover:bg-red-500/10 rounded-md"
                    title="删除"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Desktop Table */}
      <div className="hidden md:block bg-card border border-border rounded-xl overflow-hidden">
        {loading && keys.length === 0 ? (
          <div className="p-12 flex flex-col items-center justify-center text-muted-foreground">
            <RefreshCw className="w-8 h-8 animate-spin mb-3" />
            <p>加载密钥数据...</p>
          </div>
        ) : keys.length === 0 ? (
          <div className="p-16 flex flex-col items-center justify-center text-muted-foreground">
            <Key className="w-12 h-12 mb-3 opacity-50" />
            <h3 className="text-lg font-medium text-foreground">暂无 API 密钥</h3>
            <p className="text-sm mt-1 mb-4">创建您的第一个密钥以允许客户端接入</p>
            <button onClick={() => onOpenSheet()} className="text-primary hover:underline text-sm font-medium">
              + 新增 API Key
            </button>
          </div>
        ) : (
          <table className="w-full text-left border-collapse">
            <thead className="bg-muted border-b border-border text-muted-foreground text-sm font-medium">
              <tr>
                <th className="px-6 py-4">名称 / Key</th>
                <th className="px-6 py-4">角色</th>
                <th className="px-6 py-4 text-center">配额状态</th>
                <th className="px-6 py-4">模型规则</th>
                <th className="px-6 py-4 text-center">状态</th>
                <th className="px-6 py-4 text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {treeRows.map(({ key: keyObj, index: idx, depth, hasChildren }) => {
                const status = getStatusInfo(keyObj.api);
                const quota = buildQuotaDisplayInfo(quotaStates[keyObj.api]);
                const state = keyStates[keyObj.api];
                const name = keyObj.name || keyObj.preferences?.name || '未命名密钥';
                const groups = keyObj.groups || (keyObj.group ? [keyObj.group] : ['default']);
                const models = keyObj.model || [];
                const modelText =
                  models.length === 0
                    ? '默认: all'
                    : models.length === 1 && models[0] === 'all'
                    ? '全部模型 (all)'
                    : models.length > 3
                    ? `${models.slice(0, 3).join(', ')} 等 ${models.length} 条`
                    : models.join(', ');

                return (
                  <tr key={idx} className="hover:bg-muted/50 transition-colors group">
                    <td className="px-6 py-4" style={{ paddingLeft: 24 + Math.min(depth, 10) * 16 }}>
                      <div className="font-medium text-foreground">
                        {renderTreeToggle(keyObj, hasChildren)}
                        {name}
                      </div>
                      {keyObj.parent_id && (
                        <div className="text-xs text-muted-foreground">
                          上级：{parentNameMap.get(keyObj.parent_id) || '未命名'} · 受上级权限及额度限制
                        </div>
                      )}
                      <div className="text-xs text-muted-foreground font-mono mt-1 flex items-center gap-1.5">
                        <Key className="w-3 h-3" />
                        {keyObj.api.slice(0, 7)}...{keyObj.api.slice(-4)}
                        <button
                          onClick={() => onCopy(keyObj.api)}
                          className="text-muted-foreground/60 hover:text-foreground"
                        >
                          <Copy className="w-3 h-3" />
                        </button>
                      </div>
                      {state?.created_at && (
                        <div className="text-xs text-muted-foreground/60 mt-1">创建: {state.created_at}</div>
                      )}
                      {keyObj.preferences?.rate_limit && (
                        <div className="text-[10px] text-muted-foreground/50 mt-0.5">
                          限流:{' '}
                          {typeof keyObj.preferences.rate_limit === 'object'
                            ? `${
                                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                (keyObj.preferences.rate_limit as any).default || '无全局'
                              } + ${Object.keys(keyObj.preferences.rate_limit).filter(k => k !== 'default').length} 条模型规则`
                            : keyObj.preferences.rate_limit}
                        </div>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`px-2 py-1 rounded text-xs font-medium ${
                          keyObj.role === 'admin'
                            ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {keyObj.role || 'user'}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-center">
                      <div className="flex items-center justify-center gap-2 max-w-[200px]">
                        {quota.percent !== undefined && <QuotaArcs quotaInner={quota.percent} />}
                        <div className="min-w-0 flex-1">
                          <div className="text-foreground font-mono text-sm truncate">{quota.text}</div>
                          {quota.groups.length > 0 && (
                            <div className="text-[10px] text-muted-foreground mt-0.5 space-y-0.5 text-left">
                              {quota.groups.slice(0, 2).map(group => (
                                <div key={group.label} className="truncate">
                                  <span className="text-foreground/70">{group.label}</span>:{' '}
                                  {group.items
                                    .slice(0, 2)
                                    .map(item => `${item.label} ${Math.round(item.current)}/${Math.round(item.limit)}`)
                                    .join(' · ')}
                                </div>
                              ))}
                              {quota.groups.length > 2 && <div>+{quota.groups.length - 2} 组更多</div>}
                            </div>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-4 max-w-[200px]">
                      <div className="text-xs text-muted-foreground truncate mb-1" title={models.join(', ')}>
                        {modelText}
                      </div>
                      <div className="flex flex-wrap gap-1">
                        {groups.map(g => (
                          <span key={g} className="flex items-center gap-1 text-[11px] bg-muted text-foreground px-1.5 py-0.5 rounded">
                            <Folder className="w-3 h-3" />
                            {g}
                          </span>
                        ))}
                      </div>
                    </td>
                    <td className="px-6 py-4 text-center">
                      {keyObj.enabled === false ? (
                        <span className="inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium bg-red-500/10 text-red-600 dark:text-red-500 border border-red-500/20">
                          <PowerOff className="w-3.5 h-3.5" /> 已禁用
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-full text-xs font-medium ${status.cls}`}>
                          {status.icon} {status.label}
                        </span>
                      )}
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="flex items-center justify-end gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                        <button
                          onClick={() => onOpenCreditsDialog(keyObj.api)}
                          className="p-1.5 text-emerald-600 dark:text-emerald-500 hover:bg-emerald-500/10 rounded-md"
                          title="充值额度"
                        >
                          <Wallet className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenBranchUsage(keyObj)}
                          className="p-1.5 text-muted-foreground hover:bg-muted rounded-md"
                          title="直接与下级用量汇总"
                        >
                          <BarChart3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenKeyAnalytics(keyObj)}
                          className="p-1.5 text-primary hover:bg-primary/10 rounded-md"
                          title="用量分析"
                        >
                          <BarChart3 className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenSheet(null, null, keyObj.id)}
                          disabled={!keyObj.id}
                          className="p-1.5 text-primary hover:bg-muted rounded-md"
                          title="创建子 Key"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onOpenSheet(null, keyObj)}
                          className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                          title="复制配置"
                        >
                          <Copy className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onToggleEnabled(idx)}
                          className={`p-1.5 rounded-md ${
                            keyObj.enabled === false
                              ? 'text-emerald-600 dark:text-emerald-500 hover:bg-emerald-500/10'
                              : 'text-amber-600 dark:text-amber-500 hover:bg-amber-500/10'
                          }`}
                          title={keyObj.enabled === false ? '启用' : '禁用'}
                        >
                          {keyObj.enabled === false ? <Power className="w-4 h-4" /> : <PowerOff className="w-4 h-4" />}
                        </button>
                        <button
                          onClick={() => onOpenSheet(idx)}
                          className="p-1.5 text-muted-foreground hover:text-foreground hover:bg-muted rounded-md"
                          title="编辑"
                        >
                          <Edit className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => onDelete(idx)}
                          className="p-1.5 text-red-600 dark:text-red-500 hover:bg-red-500/10 rounded-md"
                          title="删除"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
});
