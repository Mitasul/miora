import { memo, useMemo } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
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
  Search,
  Trash2,
  Wallet,
  X,
  XCircle,
} from 'lucide-react';
import { ApiKeyData, ApiKeyState, KeyTreeRow } from './types';
import { buildQuotaDisplayInfo } from './quotaUtils';
import {
  KeySortDir,
  KeySortField,
  KeyUsageMap,
  buildQuotaSummaryBar,
  formatKeyDateTime,
  formatKeyPeriodLine,
  sha256Hex16,
} from './keyUsage';

export const AdminKeyListSection = memo(function AdminKeyListSection({
  loading,
  keys,
  treeRows,
  collapsedKeys,
  keyStates,
  quotaStates,
  keyUsageMap,
  sortField,
  sortDir,
  hasActiveFilters,
  searchQuery,
  filterGroup,
  filterStatus,
  availableKeyGroups,
  onSearchQueryChange,
  onFilterGroupChange,
  onFilterStatusChange,
  onToggleSort,
  onResetSort,
  onClearFilters,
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
  keyUsageMap: KeyUsageMap;
  sortField: KeySortField;
  sortDir: KeySortDir;
  hasActiveFilters: boolean;
  searchQuery: string;
  filterGroup: string;
  filterStatus: '' | 'enabled' | 'disabled';
  availableKeyGroups: string[];
  onSearchQueryChange: (value: string) => void;
  onFilterGroupChange: (value: string) => void;
  onFilterStatusChange: (value: '' | 'enabled' | 'disabled') => void;
  onToggleSort: (field: Exclude<KeySortField, 'default'>) => void;
  onResetSort: () => void;
  onClearFilters: () => void;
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

  const renderSortIcon = (field: Exclude<KeySortField, 'default'>) => {
    if (sortField !== field) {
      return <ArrowUpDown className="w-3 h-3 opacity-45 group-hover/th:opacity-85 transition-opacity" />;
    }
    return sortDir === 'asc'
      ? <ArrowUp className="w-3 h-3 text-primary" />
      : <ArrowDown className="w-3 h-3 text-primary" />;
  };

  const renderUsageQuotaBlock = (keyObj: ApiKeyData, compact = false) => {
    const state = keyStates[keyObj.api];
    const quota = buildQuotaDisplayInfo(quotaStates[keyObj.api]);
    const usage = keyUsageMap[sha256Hex16(keyObj.api)];
    const quotaBar = buildQuotaSummaryBar(quota, state);
    const isActive30d = (usage?.days30?.requests || 0) > 0;
    return (
      <div className={`space-y-1 text-xs font-mono tabular-nums ${compact ? '' : 'max-w-[210px]'}`}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground font-sans text-[11px]">今日:</span>
          <span className="text-foreground font-semibold">{formatKeyPeriodLine(usage?.today)}</span>
        </div>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-muted-foreground font-sans text-[11px]">近30天:</span>
          <span className="text-foreground">{formatKeyPeriodLine(usage?.days30)}</span>
        </div>
        <div className="text-[11px] text-muted-foreground truncate font-sans" title={quotaBar.label}>
          {quotaBar.label}
        </div>
        <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
          <div
            className={`h-full rounded-full transition-all ${
              !quotaBar.hasCap
                ? isActive30d
                  ? 'bg-emerald-500/65'
                  : 'bg-transparent'
                : quotaBar.usedPct >= 95
                ? 'bg-destructive'
                : quotaBar.usedPct >= 80
                ? 'bg-amber-500'
                : 'bg-emerald-500'
            }`}
            style={{ width: quotaBar.hasCap ? `${Math.max(3, quotaBar.usedPct)}%` : isActive30d ? '100%' : '0%' }}
          />
        </div>
        {quota.groups.length > 0 && quotaBar.extraRules > 0 && (
          <div
            className="text-[10px] font-sans text-muted-foreground/75 truncate"
            title={quota.groups
              .map(g => `${g.label}: ${g.items.map(i => `${i.label} ${Math.round(i.current)}/${Math.round(i.limit)}`).join(' · ')}`)
              .join('\n')}
          >
            另含 {quotaBar.extraRules} 项细分限额规则
          </div>
        )}
      </div>
    );
  };

  const renderRowActions = (keyObj: ApiKeyData, idx: number) => (
    <>
      <button
        onClick={() => onOpenCreditsDialog(keyObj.api)}
        className="p-1.5 text-emerald-600 dark:text-emerald-500 hover:bg-emerald-500/10 rounded-md"
        title="充值额度"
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
    </>
  );

  return (
    <>
      {/* Filter & Search Bar */}
      {keys.length > 0 && (
        <div className="grid grid-cols-2 items-center gap-2 mb-4 lg:flex lg:flex-wrap">
          <div className="relative col-span-2 min-w-0 lg:flex-1 lg:min-w-56">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={e => onSearchQueryChange(e.target.value)}
              placeholder="搜索 Key 名称、前缀、备注、分组或模型…"
              className="w-full bg-background border border-border rounded-lg pl-9 pr-8 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:border-primary outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => onSearchQueryChange('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
              >
                <XCircle className="w-4 h-4" />
              </button>
            )}
          </div>

          <select
            value={filterGroup}
            onChange={e => onFilterGroupChange(e.target.value)}
            className="bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground min-w-[120px]"
          >
            <option value="">全部分组</option>
            {availableKeyGroups.map(g => (
              <option key={g} value={g}>{g}</option>
            ))}
          </select>

          <select
            value={filterStatus}
            onChange={e => onFilterStatusChange(e.target.value as '' | 'enabled' | 'disabled')}
            className="bg-background border border-border rounded-lg px-3 py-2 text-sm text-foreground min-w-[110px]"
          >
            <option value="">全部状态</option>
            <option value="enabled">活跃 / 启用</option>
            <option value="disabled">已停用</option>
          </select>

          {sortField !== 'default' && (
            <button
              type="button"
              onClick={onResetSort}
              className="flex items-center gap-1 px-3 py-2 text-xs font-medium text-primary bg-primary/10 hover:bg-primary/15 rounded-lg transition-colors flex-shrink-0"
            >
              <X className="w-3 h-3" /> 恢复树状顺序
            </button>
          )}

          {hasActiveFilters && (
            <button
              type="button"
              onClick={onClearFilters}
              className="flex items-center gap-1 px-3 py-2 text-xs text-muted-foreground hover:text-foreground bg-muted hover:bg-muted/80 rounded-lg transition-colors flex-shrink-0"
            >
              <X className="w-3 h-3" /> 清除筛选
            </button>
          )}
        </div>
      )}

      {/* Mobile Card List */}
      <div className="md:hidden space-y-4">
        {loading && keys.length === 0 ? (
          <div className="p-8 text-center text-muted-foreground">加载密钥数据...</div>
        ) : treeRows.length === 0 ? (
          <div className="p-12 text-center text-muted-foreground bg-card border border-border rounded-xl">
            <Key className="w-10 h-10 mb-3 opacity-40 mx-auto" />
            <h3 className="text-base font-medium text-foreground">
              {keys.length === 0 ? '暂无 API 密钥' : '没有符合筛选条件的密钥'}
            </h3>
            {keys.length === 0 && (
              <>
                <p className="text-sm mt-1 mb-4">创建您的第一个密钥以允许客户端接入</p>
                <button onClick={() => onOpenSheet()} className="text-primary hover:underline text-sm font-medium">
                  + 新增 API Key
                </button>
              </>
            )}
          </div>
        ) : (
          treeRows.map(({ key: keyObj, index: idx, depth, hasChildren }) => {
            const status = getStatusInfo(keyObj.api);
            const state = keyStates[keyObj.api];
            const usage = keyUsageMap[sha256Hex16(keyObj.api)];
            const isActive30d = (usage?.days30?.requests || 0) > 0;
            const name = keyObj.name || keyObj.preferences?.name || '未命名密钥';
            const remark = typeof keyObj.preferences?.remark === 'string' ? keyObj.preferences.remark.trim() : '';
            const groups = keyObj.groups || (keyObj.group ? [keyObj.group] : ['default']);
            return (
              <div
                key={keyObj.id || idx}
                style={{ marginLeft: Math.min(depth, 6) * 12 }}
                className="bg-card border border-border rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="font-semibold text-foreground flex items-center gap-1.5 flex-wrap">
                      {depth > 0 && <span className="text-muted-foreground/60 font-mono text-xs">└</span>}
                      {sortField === 'default' && renderTreeToggle(keyObj, hasChildren)}
                      <span className="break-words">{name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                          keyObj.role === 'admin'
                            ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20'
                            : 'bg-muted text-muted-foreground'
                        }`}
                      >
                        {keyObj.role || 'user'}
                      </span>
                    </div>
                    {keyObj.parent_id && (
                      <div className="text-xs text-muted-foreground mt-0.5">
                        上级：{parentNameMap.get(keyObj.parent_id) || '未命名'} · 受上级权限及额度限制
                      </div>
                    )}
                    {remark && (
                      <div className="text-xs text-muted-foreground whitespace-pre-wrap break-words leading-relaxed mt-1">
                        {remark}
                      </div>
                    )}
                  </div>
                  {keyObj.enabled === false ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-muted text-muted-foreground">
                      已停用
                    </span>
                  ) : isActive30d && state?.enabled !== false ? (
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 bg-emerald-500/10 text-emerald-600 dark:text-emerald-400">
                      活跃
                    </span>
                  ) : (
                    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium flex-shrink-0 ${status.cls}`}>
                      {status.icon} {status.label}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <button
                    type="button"
                    onClick={() => onCopy(keyObj.api)}
                    className="inline-flex items-center gap-1.5 font-mono text-xs bg-muted/80 hover:bg-muted border border-border/70 text-foreground px-2 py-0.5 rounded-md transition-colors"
                    title="点击复制完整 API Key"
                  >
                    <span>{keyObj.api.slice(0, 7)}...{keyObj.api.slice(-4)}</span>
                    <Copy className="w-3 h-3 text-muted-foreground" />
                  </button>
                  {groups.map(g => (
                    <span key={g} className="flex items-center gap-1 bg-muted text-foreground px-1.5 py-0.5 rounded">
                      <Folder className="w-3 h-3 text-muted-foreground" />
                      {g}
                    </span>
                  ))}
                </div>

                <div className="p-2.5 rounded-lg bg-muted/35 border border-border/60">
                  {renderUsageQuotaBlock(keyObj, true)}
                </div>

                <div className="flex items-center justify-end gap-1 pt-3 border-t border-border">
                  {renderRowActions(keyObj, idx)}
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
        ) : treeRows.length === 0 ? (
          <div className="p-16 flex flex-col items-center justify-center text-muted-foreground">
            <Key className="w-12 h-12 mb-3 opacity-50" />
            <h3 className="text-lg font-medium text-foreground">
              {keys.length === 0 ? '暂无 API 密钥' : '没有符合筛选条件的密钥'}
            </h3>
            <p className="text-sm mt-1 mb-4">
              {keys.length === 0 ? '创建您的第一个密钥以允许客户端接入' : '请尝试调整搜索词或筛选条件'}
            </p>
            {keys.length === 0 && (
              <button onClick={() => onOpenSheet()} className="text-primary hover:underline text-sm font-medium">
                + 新增 API Key
              </button>
            )}
          </div>
        ) : (
          <table className="w-full text-left border-collapse table-fixed">
            <thead className="bg-muted/60 border-b border-border text-muted-foreground text-xs uppercase tracking-wider font-semibold select-none">
              <tr>
                <th className="px-4 py-3.5 w-[21%]">
                  <button type="button" onClick={() => onToggleSort('name')} className="group/th inline-flex items-center gap-1 hover:text-foreground transition-colors">
                    名称 / 角色 {renderSortIcon('name')}
                  </button>
                </th>
                <th className="px-4 py-3.5 w-[13%]">API 密钥</th>
                <th className="px-4 py-3.5 w-[15%]">分组 / 模型</th>
                <th className="px-4 py-3.5 w-[21%]">
                  <button type="button" onClick={() => onToggleSort('usage')} className="group/th inline-flex items-center gap-1 hover:text-foreground transition-colors" title="按近 30 天用量消耗排序">
                    用量与额度 {renderSortIcon('usage')}
                  </button>
                </th>
                <th className="px-4 py-3.5 w-[8%] text-center">
                  <button type="button" onClick={() => onToggleSort('status')} className="group/th inline-flex items-center justify-center gap-1 hover:text-foreground transition-colors">
                    状态 {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-4 py-3.5 w-[12%]">
                  <button type="button" onClick={() => onToggleSort('created')} className="group/th inline-flex items-center gap-1 hover:text-foreground transition-colors">
                    创建时间 {renderSortIcon('created')}
                  </button>
                </th>
                <th className="px-4 py-3.5 w-[10%] text-right">操作</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border text-sm">
              {treeRows.map(({ key: keyObj, index: idx, depth, hasChildren }) => {
                const status = getStatusInfo(keyObj.api);
                const state = keyStates[keyObj.api];
                const usage = keyUsageMap[sha256Hex16(keyObj.api)];
                const isActive30d = (usage?.days30?.requests || 0) > 0;
                const name = keyObj.name || keyObj.preferences?.name || '未命名密钥';
                const remark = typeof keyObj.preferences?.remark === 'string' ? keyObj.preferences.remark.trim() : '';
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
                  <tr key={keyObj.id || idx} className={`hover:bg-muted/40 transition-colors group ${keyObj.enabled === false ? 'opacity-65 bg-muted/20' : ''}`}>
                    {/* 1. 名称 / 角色 / 备注（多行完整展示） */}
                    <td className="px-4 py-3.5 align-top" style={{ paddingLeft: 16 + Math.min(depth, 8) * 14 }}>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {depth > 0 && <span className="text-muted-foreground/60 font-mono text-xs">└</span>}
                        {sortField === 'default' && renderTreeToggle(keyObj, hasChildren)}
                        <span className="font-semibold text-foreground break-words">{name}</span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                            keyObj.role === 'admin'
                              ? 'bg-purple-500/10 text-purple-600 dark:text-purple-400 border border-purple-500/20'
                              : 'bg-muted text-muted-foreground'
                          }`}
                        >
                          {keyObj.role || 'user'}
                        </span>
                      </div>
                      {keyObj.parent_id && (
                        <div className="text-xs text-muted-foreground mt-0.5">
                          上级：{parentNameMap.get(keyObj.parent_id) || '未命名'}
                        </div>
                      )}
                      {remark && (
                        <div className="text-xs text-muted-foreground whitespace-pre-wrap break-words leading-relaxed mt-1">
                          {remark}
                        </div>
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

                    {/* 2. API 密钥（独立等宽胶囊 + 一键复制） */}
                    <td className="px-4 py-3.5 align-middle">
                      <div className="inline-flex items-center gap-1.5">
                        <span className="font-mono text-xs bg-muted/80 border border-border/70 text-foreground/90 px-2 py-1 rounded-md select-all">
                          {keyObj.api.length > 13 ? `${keyObj.api.slice(0, 7)}...${keyObj.api.slice(-4)}` : keyObj.api}
                        </span>
                        <button
                          type="button"
                          onClick={() => onCopy(keyObj.api)}
                          className="p-1 rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                          title="复制完整 API Key"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>

                    {/* 3. 分组 / 模型 */}
                    <td className="px-4 py-3.5 align-middle">
                      <div className="flex flex-wrap gap-1 mb-1.5">
                        {groups.map(g => (
                          <span key={g} className="inline-flex items-center gap-1 text-xs bg-muted text-foreground px-1.5 py-0.5 rounded">
                            <Folder className="w-3 h-3 text-muted-foreground" />
                            {g}
                          </span>
                        ))}
                      </div>
                      <div className="text-xs text-muted-foreground truncate" title={models.join(', ')}>
                        {modelText}
                      </div>
                    </td>

                    {/* 4. 用量与额度（今日 / 近30天 + 水平进度条） */}
                    <td className="px-4 py-3.5 align-middle">
                      {renderUsageQuotaBlock(keyObj)}
                    </td>

                    {/* 5. 状态 */}
                    <td className="px-4 py-3.5 text-center align-middle">
                      {keyObj.enabled === false ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground border border-border">
                          已停用
                        </span>
                      ) : isActive30d && state?.enabled !== false ? (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20">
                          活跃
                        </span>
                      ) : (
                        <span className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium ${status.cls}`}>
                          {status.icon} {status.label}
                        </span>
                      )}
                    </td>

                    {/* 6. 创建时间 */}
                    <td className="px-4 py-3.5 align-middle">
                      <div className="text-xs font-mono tabular-nums text-muted-foreground leading-snug">
                        {formatKeyDateTime(state?.created_at || keyObj.preferences?.created_at)}
                      </div>
                      {usage?.days30?.lastUsed && (
                        <div className="text-[10px] text-muted-foreground/65 mt-0.5 truncate" title={`最近调用: ${usage.days30.lastUsed}`}>
                          近调: {formatKeyDateTime(usage.days30.lastUsed).slice(5, 16)}
                        </div>
                      )}
                    </td>

                    {/* 7. 操作 */}
                    <td className="px-4 py-3.5 text-right align-middle">
                      <div className="flex items-center justify-end gap-0.5 flex-wrap">
                        {renderRowActions(keyObj, idx)}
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
