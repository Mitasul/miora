import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '../store/authStore';
import { apiFetch } from '../lib/api';
import {
  RefreshCw, Filter, ChevronDown, ChevronRight, FileText,
  Clock, ArrowDownToLine, CheckCircle2, XCircle,
  Key, Server, RotateCcw, Eye, EyeOff,
  Flag, Users, Zap, X, Search, Calendar,
} from 'lucide-react';
import { LogEntry, TIME_PRESETS } from './logs/types';
import {
  calculateSpeed,
  formatCompactTokens,
  formatFullTimestamp,
  formatTimestamp,
  fromLocalDatetimeStr,
  getStatusColor,
  toLocalDatetimeStr,
} from './logs/logParsers';
import {
  BodyAccordion,
  InfoItem,
  JsonAccordion,
  RetryPathView,
} from './logs/LogDetailViews';

const LogAccordionItem = memo(function LogAccordionItem({
  log,
  detailLog,
  isExpanded,
  isDetailLoading,
  detailError,
  onToggleExpand,
}: {
  log: LogEntry;
  detailLog: LogEntry;
  isExpanded: boolean;
  isDetailLoading: boolean;
  detailError?: string;
  onToggleExpand: (id: number) => void;
}) {
  const speedInfo = calculateSpeed(log);
  const cachedTokens = log.cached_tokens || 0;
  const cacheCreationTokens = log.cache_creation_tokens || 0;
  const totalLatency = log.process_time || 0;
  // 耗时微条比例（以 15s 为满格参考）
  const latencyPct = Math.min(100, Math.max(6, (totalLatency / 15) * 100));
  const latencyBarCls = !log.success
    ? 'bg-destructive/75'
    : totalLatency > 10
    ? 'bg-amber-500'
    : totalLatency > 4
    ? 'bg-primary/80'
    : 'bg-emerald-500';

  // 紧凑流式行：去掉单卡片包裹感，失败行淡红、展开行淡 muted（统一融入外层列表容器）
  return (
    <div
      className={`transition-colors ${!log.success ? 'bg-destructive/[0.025]' : ''} ${isExpanded ? 'bg-muted/20' : ''}`}
      style={!isExpanded ? { contentVisibility: 'auto', containIntrinsicSize: '0 64px' } : undefined}
    >
      <div className="cursor-pointer hover:bg-muted/45 transition-colors px-3 sm:px-4 py-2.5 sm:py-3" onClick={() => onToggleExpand(log.id)}>
        {/* 第一行：核心信息 + 紧凑指标 */}
        <div className="flex items-center gap-2 sm:gap-3">
          <div className="flex-shrink-0 text-muted-foreground">
            {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
          </div>
          <div className="flex-shrink-0">
            {log.success ? <CheckCircle2 className="w-4 h-4 text-emerald-500" /> : <XCircle className="w-4 h-4 text-red-500" />}
          </div>
          <div className="flex-shrink-0 text-xs font-mono tabular-nums text-muted-foreground w-[78px] sm:w-[92px]">
            {formatTimestamp(log.timestamp)}
          </div>

          {/* 模型 + 渠道 */}
          <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center sm:gap-2.5">
            <span className="font-semibold text-foreground text-sm truncate" title={log.model || '-'}>
              {log.model || '-'}
            </span>
            <span className="text-xs text-muted-foreground truncate">
              {log.provider || '未知'}
              {log.provider_key_index !== undefined && <span className="opacity-60 font-mono"> [{log.provider_key_index}]</span>}
            </span>
          </div>

          {/* Key 标签（桌面端同行紧凑展示） */}
          <div className="hidden md:flex items-center gap-1 text-xs text-muted-foreground max-w-[130px] flex-shrink-0" title={`API Key: ${log.api_key_name || log.api_key_prefix || '-'}${log.api_key_group ? ` (${log.api_key_group})` : ''}`}>
            <Key className="w-3 h-3 flex-shrink-0 opacity-70" />
            <span className="truncate">{log.api_key_name || log.api_key_prefix || '-'}</span>
          </div>

          {/* 标记 & 重试 */}
          <div className="hidden sm:flex items-center gap-1.5 flex-shrink-0">
            {log.is_flagged && <span className="text-yellow-500" title="已标记"><Flag className="w-3.5 h-3.5" /></span>}
            {(log.retry_count ?? 0) > 0 && (
              <span className="text-amber-500 flex items-center gap-0.5 text-xs font-mono tabular-nums" title={`重试 ${log.retry_count} 次`}>
                <RotateCcw className="w-3 h-3" />{log.retry_count}
              </span>
            )}
          </div>

          {/* 桌面端紧凑指标组：Token (K/M) + 费用 + 耗时微条 + 速率 */}
          <div className="hidden lg:flex items-center gap-3 flex-shrink-0 text-xs font-mono tabular-nums">
            <div
              className="flex items-center justify-end gap-1 min-w-[125px]"
              title={`输入: ${(log.prompt_tokens || 0).toLocaleString()}${cachedTokens > 0 ? ` (缓存命中 ${cachedTokens.toLocaleString()})` : ''}${cacheCreationTokens > 0 ? ` (缓存创建 ${cacheCreationTokens.toLocaleString()})` : ''} · 输出: ${(log.completion_tokens || 0).toLocaleString()} · 总计: ${(log.total_tokens || 0).toLocaleString()}`}
            >
              {cachedTokens > 0 ? (
                <>
                  <span className="text-muted-foreground">{formatCompactTokens(Math.max(0, (log.prompt_tokens || 0) - cachedTokens))}</span>
                  <span className="text-[10px] text-emerald-600 dark:text-emerald-400">+{formatCompactTokens(cachedTokens)}</span>
                </>
              ) : (
                <span className="text-muted-foreground">{formatCompactTokens(log.prompt_tokens)}</span>
              )}
              <span className="text-muted-foreground/45">→</span>
              <span className="text-foreground font-medium">{formatCompactTokens(log.completion_tokens)}</span>
            </div>

            <div className="w-[64px] text-right">
              {log.success && (log.prompt_price || log.completion_price) ? (() => {
                const cost = ((log.prompt_tokens || 0) * (log.prompt_price || 0) + (log.completion_tokens || 0) * (log.completion_price || 0)) / 1_000_000;
                return cost > 0 ? (
                  <span className="text-amber-600 dark:text-amber-400" title={`输入 $${log.prompt_price}/M · 输出 $${log.completion_price}/M`}>
                    ${cost >= 0.01 ? cost.toFixed(3) : cost.toFixed(5)}
                  </span>
                ) : <span className="text-muted-foreground/35">—</span>;
              })() : <span className="text-muted-foreground/35">—</span>}
            </div>

            <div
              className="flex items-center gap-1.5 w-[108px] justify-end"
              title={`总耗时: ${log.process_time?.toFixed(2) || '-'}s · 首字响应: ${log.first_response_time?.toFixed(2) || '-'}s${speedInfo ? ` · 速度: ${speedInfo.speed} t/s` : ''}`}
            >
              <div className="w-9 h-1.5 rounded-full bg-muted overflow-hidden flex-shrink-0">
                <div className={`h-full rounded-full ${latencyBarCls}`} style={{ width: `${latencyPct}%` }} />
              </div>
              <span className="text-muted-foreground w-[46px] text-right">{log.process_time?.toFixed(2) || '-'}s</span>
            </div>

            <div className="w-[66px] text-right">
              {speedInfo ? (
                <span className={speedInfo.color} title="生成速度">{speedInfo.speed} t/s</span>
              ) : (
                <span className="text-muted-foreground/35">—</span>
              )}
            </div>
          </div>

          <div className="flex-shrink-0">
            <span className={`px-1.5 py-0.5 rounded text-xs font-mono tabular-nums font-medium border ${getStatusColor(log.success, log.status_code)}`}>
              {log.status_code || '-'}
            </span>
          </div>
        </div>

        {/* 移动端/窄屏补充指标行 */}
        <div className="flex lg:hidden items-center gap-2.5 pt-1.5 pl-6 text-xs font-mono tabular-nums flex-wrap text-muted-foreground">
          <span className="flex items-center gap-1 font-sans">
            <Key className="w-3 h-3" />
            <span className="max-w-[96px] truncate">{log.api_key_name || log.api_key_prefix || '-'}</span>
          </span>
          {log.api_key_group && (
            <span className="flex items-center gap-1 font-sans">
              <Users className="w-3 h-3" />
              <span>{log.api_key_group}</span>
            </span>
          )}
          <span className="flex-1" />
          <span>
            {formatCompactTokens(log.prompt_tokens)} → <span className="text-foreground">{formatCompactTokens(log.completion_tokens)}</span>
          </span>
          <span className="flex items-center gap-1">
            <Clock className="w-3 h-3" />
            {log.process_time?.toFixed(2) || '-'}s
          </span>
          {speedInfo && (
            <span className={`flex items-center gap-0.5 ${speedInfo.color}`}>
              <Zap className="w-3 h-3" />{speedInfo.speed} t/s
            </span>
          )}
        </div>
      </div>
      {/* Expanded Content */}
      {isExpanded && (
        <div className="border-t border-border bg-muted/30 p-4 space-y-4">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 text-sm">
            <InfoItem label="日志 ID" value={String(detailLog.id)} mono />
            <InfoItem label="完整时间" value={formatFullTimestamp(detailLog.timestamp)} />
            <InfoItem label="Endpoint" value={detailLog.endpoint || '-'} mono />
            <InfoItem label="客户端 IP" value={detailLog.client_ip || '-'} mono />
            <InfoItem label="Provider ID" value={detailLog.provider_id || '-'} />
            {detailLog.raw_data_expires_at && <InfoItem label="数据过期" value={formatFullTimestamp(detailLog.raw_data_expires_at)} />}
          </div>

          {detailLog.retry_path && (
            <div className="space-y-1">
              <div className="text-xs font-medium text-muted-foreground flex items-center gap-1">
                <RotateCcw className="w-3.5 h-3.5" /> 重试路径
              </div>
              <RetryPathView retryPathJson={detailLog.retry_path} />
            </div>
          )}
          {isDetailLoading && (
            <div className="rounded-lg border border-border bg-background/60 p-3 text-sm text-muted-foreground">
              正在加载日志详情...
            </div>
          )}
          {detailError && !isDetailLoading && (
            <div className="rounded-lg border border-red-500/20 bg-red-500/10 p-3 text-sm text-red-600 dark:text-red-400">
              {detailError}
            </div>
          )}
          {!isDetailLoading && !detailError && (
            <div className="space-y-2">
              {/* 按数据流方向分组：请求链路（用户→上游）、响应链路（上游→用户） */}
              <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                <div className="text-xs font-medium text-muted-foreground tracking-wide">请求 →</div>
                <JsonAccordion title="客户端请求头" data={detailLog.request_headers} icon={<FileText className="w-4 h-4" />} />
                <BodyAccordion title="客户端请求体" data={detailLog.request_body} icon={<Eye className="w-4 h-4" />} variant="request" />
                <JsonAccordion title="上游请求头" data={detailLog.upstream_request_headers} icon={<Server className="w-4 h-4" />} />
                <BodyAccordion title="上游请求体" data={detailLog.upstream_request_body} icon={<Server className="w-4 h-4" />} variant="request" />
              </div>
              <div className="space-y-2 rounded-lg border border-border bg-background/60 p-3">
                <div className="text-xs font-medium text-muted-foreground tracking-wide">← 响应</div>
                <JsonAccordion title="上游响应头" data={detailLog.upstream_response_headers} icon={<Server className="w-4 h-4" />} />
                <BodyAccordion title="上游响应体" data={detailLog.upstream_response_body} icon={<Server className="w-4 h-4" />} variant="response" />
                <BodyAccordion title="客户端响应体" data={detailLog.response_body} icon={<EyeOff className="w-4 h-4" />} variant="response" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
});

export default function Logs() {
  const { token } = useAuthStore();
  const [logs, setLogs] = useState<LogEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const [totalCount, setTotalCount] = useState(0);

  // Pagination
  const [page, setPage] = useState(1);
  const [pageSize] = useState(50);

  // Search & Filter States
  const [inputModel, setInputModel] = useState('');
  const [inputProvider, setInputProvider] = useState('');
  const [inputApiKey, setInputApiKey] = useState('');
  const [committedModel, setCommittedModel] = useState('');
  const [committedProvider, setCommittedProvider] = useState('');
  const [committedApiKey, setCommittedApiKey] = useState('');
  const [filterSuccess, setFilterSuccess] = useState<string>('ALL');
  const [filterTimePreset, setFilterTimePreset] = useState<number | null>(null);
  const [filterStartTime, setFilterStartTime] = useState('');
  const [filterEndTime, setFilterEndTime] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [filterRefreshNonce, setFilterRefreshNonce] = useState(0);

  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const [logDetails, setLogDetails] = useState<Record<number, LogEntry>>({});
  const [detailLoadingIds, setDetailLoadingIds] = useState<Set<number>>(new Set());
  const [detailErrorById, setDetailErrorById] = useState<Record<number, string>>({});
  const detailAbortControllersRef = useRef<Map<number, AbortController>>(new Map());

  // Accordion State
  const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());

  // Refs for stable toggleExpand callback (so typing/expanding 1 item never re-renders other 49 items)
  const tokenRef = useRef(token);
  tokenRef.current = token;
  const logDetailsRef = useRef(logDetails);
  logDetailsRef.current = logDetails;
  const detailLoadingIdsRef = useRef(detailLoadingIds);
  detailLoadingIdsRef.current = detailLoadingIds;
  const expandedIdsRef = useRef(expandedIds);
  expandedIdsRef.current = expandedIds;

  const getTimeParams = () => {
    if (filterTimePreset) {
      const start = new Date(Date.now() - filterTimePreset * 3600_000);
      return { start_time: start.toISOString(), end_time: '' };
    }
    return { start_time: filterStartTime, end_time: filterEndTime };
  };

  const fetchLogs = async (resetPage = false) => {
    if (!token) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const controller = new AbortController();
    abortControllerRef.current = controller;
    setLoading(true);

    const currentPage = resetPage ? 1 : page;
    if (resetPage) setPage(1);

    try {
      const queryParams = new URLSearchParams({
        page: currentPage.toString(),
        page_size: pageSize.toString(),
      });

      if (committedModel.trim()) queryParams.append('model', committedModel.trim());
      if (committedProvider.trim()) queryParams.append('provider', committedProvider.trim());
      if (committedApiKey.trim()) queryParams.append('api_key', committedApiKey.trim());
      if (filterSuccess === 'SUCCESS') queryParams.append('success', 'true');
      if (filterSuccess === 'FAILED') queryParams.append('success', 'false');

      const { start_time, end_time } = getTimeParams();
      if (start_time) queryParams.append('start_time', start_time);
      if (end_time) queryParams.append('end_time', end_time);

      const res = await apiFetch(`/v1/logs?${queryParams.toString()}`, {
        signal: controller.signal,
      });

      if (res.ok) {
        const data = await res.json();
        if (controller.signal.aborted || abortControllerRef.current !== controller) return;
        const fetchedLogs = data.items || [];
        setLogs(fetchedLogs);
        setTotalCount(data.total || 0);
        setHasMore(currentPage * pageSize < (data.total || 0));
      }
    } catch (err) {
      const errorName = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
      if (errorName === 'AbortError') return;
      console.error('Failed to fetch logs:', err);
    } finally {
      if (abortControllerRef.current === controller) {
        abortControllerRef.current = null;
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    fetchLogs(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [committedModel, committedProvider, committedApiKey, filterSuccess, filterTimePreset, filterStartTime, filterEndTime, filterRefreshNonce]);

  const loadMore = () => {
    setPage(prev => prev + 1);
  };

  useEffect(() => {
    if (page > 1) {
      fetchLogs();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page]);

  const fetchLogDetail = useCallback(async (id: number) => {
    if (!tokenRef.current || logDetailsRef.current[id] || detailLoadingIdsRef.current.has(id)) return;

    const previousController = detailAbortControllersRef.current.get(id);
    if (previousController) previousController.abort();

    const controller = new AbortController();
    detailAbortControllersRef.current.set(id, controller);
    setDetailLoadingIds(prev => {
      const next = new Set(prev);
      next.add(id);
      return next;
    });
    setDetailErrorById(prev => {
      if (!(id in prev)) return prev;
      const next = { ...prev };
      delete next[id];
      return next;
    });

    try {
      const res = await apiFetch(`/v1/logs/${id}`, {
        signal: controller.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const data = await res.json();
      if (controller.signal.aborted || detailAbortControllersRef.current.get(id) !== controller) return;
      setLogDetails(prev => ({ ...prev, [id]: data }));
    } catch (err) {
      const errorName = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : '';
      if (errorName === 'AbortError') return;
      console.error('Failed to fetch log detail:', err);
      setDetailErrorById(prev => ({ ...prev, [id]: '详情加载失败' }));
    } finally {
      if (detailAbortControllersRef.current.get(id) === controller) {
        detailAbortControllersRef.current.delete(id);
        setDetailLoadingIds(prev => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    }
  }, []);

  const toggleExpand = useCallback((id: number) => {
    const willExpand = !expandedIdsRef.current.has(id);
    setExpandedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
    if (willExpand) {
      void fetchLogDetail(id);
    }
  }, [fetchLogDetail]);

  useEffect(() => {
    if (
      inputModel === committedModel &&
      inputProvider === committedProvider &&
      inputApiKey === committedApiKey
    ) {
      return;
    }

    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
    }

    debounceTimerRef.current = setTimeout(() => {
      setCommittedModel(inputModel);
      setCommittedProvider(inputProvider);
      setCommittedApiKey(inputApiKey);
      debounceTimerRef.current = null;
    }, 500);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
    };
  }, [inputModel, inputProvider, inputApiKey, committedModel, committedProvider, committedApiKey]);

  useEffect(() => {
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
        abortControllerRef.current = null;
      }
      detailAbortControllersRef.current.forEach(controller => controller.abort());
      detailAbortControllersRef.current.clear();
    };
  }, []);

  const hasActiveFilters = Boolean(
    inputModel || inputProvider || inputApiKey ||
    committedModel || committedProvider || committedApiKey ||
    filterSuccess !== 'ALL' || filterTimePreset || filterStartTime || filterEndTime
  );

  const triggerImmediateFilterRefresh = () => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    setFilterRefreshNonce(prev => prev + 1);
  };

  const clearModelFilter = () => {
    setInputModel('');
    setCommittedModel('');
    triggerImmediateFilterRefresh();
  };

  const clearProviderFilter = () => {
    setInputProvider('');
    setCommittedProvider('');
    triggerImmediateFilterRefresh();
  };

  const clearApiKeyFilter = () => {
    setInputApiKey('');
    setCommittedApiKey('');
    triggerImmediateFilterRefresh();
  };

  const clearAllFilters = () => {
    setInputModel('');
    setInputProvider('');
    setInputApiKey('');
    setCommittedModel('');
    setCommittedProvider('');
    setCommittedApiKey('');
    setFilterSuccess('ALL');
    setFilterTimePreset(null);
    setFilterStartTime('');
    setFilterEndTime('');
    triggerImmediateFilterRefresh();
  };

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-500 font-sans pb-12 h-full flex flex-col">
      {/* Header */}
      <div className="flex justify-between items-center flex-shrink-0">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">系统日志</h1>
          <p className="text-muted-foreground mt-1 text-sm sm:text-base">监控 API 请求详情与性能</p>
        </div>
        <button
          onClick={() => fetchLogs(true)}
          className="p-2 text-muted-foreground hover:text-foreground bg-card border border-border rounded-lg transition-colors"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Toolbar */}
      <div className="bg-card border border-border rounded-xl shadow-sm flex-shrink-0">
        <div className="p-3 sm:p-4 space-y-3">
          <button
            onClick={() => setShowFilters(!showFilters)}
            className="flex items-center gap-2 text-sm text-muted-foreground md:hidden w-full justify-center py-1"
          >
            <Filter className="w-4 h-4" />
            {showFilters ? '收起筛选' : '展开筛选'}
            {hasActiveFilters && <span className="w-1.5 h-1.5 rounded-full bg-primary" />}
            <ChevronDown className={`w-4 h-4 transition-transform ${showFilters ? 'rotate-180' : ''}`} />
          </button>

          <div className={`space-y-3 ${showFilters ? 'block' : 'hidden md:block'}`}>
            {/* 第一排：关键词筛选 */}
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                <input
                  type="text" placeholder="模型名" value={inputModel}
                  onChange={e => setInputModel(e.target.value)}
                  className="w-full bg-background border border-border text-sm pl-8 pr-7 py-2 rounded-lg text-foreground placeholder:text-muted-foreground focus:border-primary outline-none"
                />
                {inputModel && (
                  <button onClick={clearModelFilter} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="relative flex-1 min-w-0">
                <Server className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                <input
                  type="text" placeholder="渠道名" value={inputProvider}
                  onChange={e => setInputProvider(e.target.value)}
                  className="w-full bg-background border border-border text-sm pl-8 pr-7 py-2 rounded-lg text-foreground placeholder:text-muted-foreground focus:border-primary outline-none"
                />
                {inputProvider && (
                  <button onClick={clearProviderFilter} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <div className="relative flex-1 min-w-0">
                <Key className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground pointer-events-none" />
                <input
                  type="text" placeholder="Key 名称 / 分组" value={inputApiKey}
                  onChange={e => setInputApiKey(e.target.value)}
                  className="w-full bg-background border border-border text-sm pl-8 pr-7 py-2 rounded-lg text-foreground placeholder:text-muted-foreground focus:border-primary outline-none"
                />
                {inputApiKey && (
                  <button onClick={clearApiKeyFilter} className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                value={filterSuccess} onChange={e => setFilterSuccess(e.target.value)}
                className="bg-background border border-border text-sm px-3 py-2 rounded-lg text-foreground sm:w-[110px] flex-shrink-0"
              >
                <option value="ALL">全部状态</option>
                <option value="SUCCESS">成功</option>
                <option value="FAILED">失败</option>
              </select>
            </div>

            {/* 第二排：时间筛选 */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
              <div className="flex items-center gap-1 flex-shrink-0">
                <Calendar className="w-3.5 h-3.5 text-muted-foreground flex-shrink-0" />
                {TIME_PRESETS.map(preset => (
                  <button
                    key={preset.hours}
                    onClick={() => {
                      if (filterTimePreset === preset.hours) {
                        setFilterTimePreset(null);
                      } else {
                        setFilterTimePreset(preset.hours);
                        setFilterStartTime('');
                        setFilterEndTime('');
                      }
                    }}
                    className={`px-2 py-1 text-xs rounded-md transition-colors ${
                      filterTimePreset === preset.hours
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-muted-foreground hover:text-foreground hover:bg-muted/80'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              <span className="hidden sm:block text-muted-foreground/40 text-xs">|</span>

              <div className="flex items-center gap-1.5 flex-1 min-w-0">
                <input
                  type="datetime-local"
                  value={toLocalDatetimeStr(filterStartTime)}
                  onChange={e => { setFilterStartTime(fromLocalDatetimeStr(e.target.value)); setFilterTimePreset(null); }}
                  className="bg-background border border-border text-xs px-2 py-1.5 rounded-lg text-foreground flex-1 min-w-0"
                  title="开始时间"
                />
                <span className="text-muted-foreground text-xs flex-shrink-0">至</span>
                <input
                  type="datetime-local"
                  value={toLocalDatetimeStr(filterEndTime)}
                  onChange={e => { setFilterEndTime(fromLocalDatetimeStr(e.target.value)); setFilterTimePreset(null); }}
                  className="bg-background border border-border text-xs px-2 py-1.5 rounded-lg text-foreground flex-1 min-w-0"
                  title="结束时间"
                />
              </div>

              <div className="flex items-center gap-2 flex-shrink-0">
                {hasActiveFilters && (
                  <button
                    onClick={clearAllFilters}
                    className="flex items-center gap-1 px-2 py-1.5 text-xs text-muted-foreground hover:text-foreground bg-muted hover:bg-muted/80 rounded-lg transition-colors"
                  >
                    <X className="w-3 h-3" /> 清除
                  </button>
                )}
                <div className="text-xs text-muted-foreground whitespace-nowrap">
                  共 <span className="font-mono text-foreground">{totalCount}</span> 条
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Logs List */}
      <div className="flex-1 overflow-auto space-y-2">
        {logs.length === 0 && !loading ? (
          <div className="flex flex-col items-center justify-center p-16 text-muted-foreground bg-card border border-border rounded-xl">
            <FileText className="w-12 h-12 mb-4 opacity-50" />
            <p>未找到匹配的日志</p>
          </div>
        ) : (
          <div className="bg-card border border-border rounded-xl overflow-hidden divide-y divide-border/75">
            {logs.map(log => (
              <LogAccordionItem
                key={log.id}
                log={log}
                detailLog={logDetails[log.id] || log}
                isExpanded={expandedIds.has(log.id)}
                isDetailLoading={detailLoadingIds.has(log.id)}
                detailError={detailErrorById[log.id]}
                onToggleExpand={toggleExpand}
              />
            ))}
          </div>
        )}

        {hasMore && logs.length > 0 && (
          <button
            onClick={loadMore}
            disabled={loading}
            className="w-full text-sm text-muted-foreground hover:text-foreground font-medium flex items-center justify-center gap-1.5 py-4 bg-card border border-border rounded-xl disabled:opacity-50 transition-colors"
          >
            <ArrowDownToLine className="w-4 h-4" />
            {loading ? '加载中...' : `加载更多 (${logs.length}/${totalCount})`}
          </button>
        )}
      </div>
    </div>
  );
}
