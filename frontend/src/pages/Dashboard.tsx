import { Suspense, lazy, useEffect, useState, useMemo, useRef, useCallback } from 'react';
import {
  RefreshCw, Server, X, Filter, Calendar, KeyRound, ChevronDown, ChevronUp,
  BarChart3, PieChart as PieChartIcon, CalendarDays,
} from 'lucide-react';
import { useAuthStore } from '../store/authStore';
import { apiFetch } from '../lib/api';
import {
  ActivityHeatmapData, AvailableKeyItem, AvailableModelItem, AvailableProviderItem,
  BreakdownRow, BreakdownTabKey, CrossBreakdownRow, KeyBreakdownRow,
  KeyModelBreakdownRow, OverviewSummary, RANGE_OPTIONS, RangeKey,
  RecentRequestItem, SecondaryViewKey, StatData, TimeseriesPoint, TopKeyItem,
} from './dashboard/types';
import { formatTokens } from './dashboard/utils';
import { KpiOverviewCards } from './dashboard/DashboardWidgets';
import { TimeseriesAndRecentSection } from './dashboard/TimeseriesAndRecentSection';
import { DistributionsSection } from './dashboard/DistributionsSection';
import { ActivityHeatmapSection } from './dashboard/ActivityHeatmapSection';
import { BreakdownSection } from './dashboard/BreakdownSection';

const LazyKeyAnalyticsSheet = lazy(() =>
  import('../components/KeyAnalyticsSheet').then(m => ({ default: m.KeyAnalyticsSheet }))
);

export default function Dashboard() {
  const { token } = useAuthStore();

  // 全局控制状态：时间范围、自定义时间、模型筛选、渠道筛选、Key 筛选
  const [rangeKey, setRangeKey] = useState<RangeKey>('3d');
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [showCustomTime, setShowCustomTime] = useState(false);

  const [selectedModels, setSelectedModels] = useState<string[]>([]);
  const [selectedProviders, setSelectedProviders] = useState<string[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [showProviderDrawer, setShowProviderDrawer] = useState(false);
  const [showKeyDrawer, setShowKeyDrawer] = useState(false);
  const [showAllModels, setShowAllModels] = useState(false);
  const [filtersCollapsed, setFiltersCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('zoa_dashboard_filters_collapsed') !== '0';
    } catch {
      return true;
    }
  });
  const [analyticsTargetKey, setAnalyticsTargetKey] = useState<{ key_hash: string; key_label: string } | null>(null);
  const [analyticsMounted, setAnalyticsMounted] = useState(false);

  // 下半屏统一多维面板：每次仅挂载 1 个子视图（消除多图表 + 热力图 + 多表格同屏堆叠与重复）
  const [secondaryView, setSecondaryView] = useState<SecondaryViewKey>('breakdown');
  const [breakdownInitialTab, setBreakdownInitialTab] = useState<BreakdownTabKey>('cross');
  const [breakdownJumpSeq, setBreakdownJumpSeq] = useState(0);

  // 后端数据状态
  const [loading, setLoading] = useState(true);
  const [heatmapLoading, setHeatmapLoading] = useState(false);
  const [summary, setSummary] = useState<OverviewSummary | null>(null);
  const [timeseries, setTimeseries] = useState<TimeseriesPoint[]>([]);
  const [modelTimeseries, setModelTimeseries] = useState<Record<string, any>[]>([]);
  const [keyTimeseries, setKeyTimeseries] = useState<Record<string, any>[]>([]);
  const [topModels, setTopModels] = useState<string[]>([]);
  const [topKeys, setTopKeys] = useState<TopKeyItem[]>([]);
  const [availableModels, setAvailableModels] = useState<AvailableModelItem[]>([]);
  const [availableProviders, setAvailableProviders] = useState<AvailableProviderItem[]>([]);
  const [availableKeys, setAvailableKeys] = useState<AvailableKeyItem[]>([]);
  const [recentRequests, setRecentRequests] = useState<RecentRequestItem[]>([]);
  const [heatmap, setHeatmap] = useState<ActivityHeatmapData | null>(null);
  const [modelBreakdown, setModelBreakdown] = useState<BreakdownRow[]>([]);
  const [providerBreakdown, setProviderBreakdown] = useState<BreakdownRow[]>([]);
  const [keyBreakdown, setKeyBreakdown] = useState<KeyBreakdownRow[]>([]);
  const [crossBreakdown, setCrossBreakdown] = useState<CrossBreakdownRow[]>([]);
  const [keyModelBreakdown, setKeyModelBreakdown] = useState<KeyModelBreakdownRow[]>([]);
  const [stats, setStats] = useState<StatData | null>(null);

  const lastHeatmapFilterSigRef = useRef<string | null>(null);

  const openAnalyticsKey = useCallback((target: { key_hash: string; key_label: string }) => {
    setAnalyticsMounted(true);
    setAnalyticsTargetKey(target);
  }, []);

  const toggleFiltersCollapsed = useCallback(() => {
    setFiltersCollapsed(prev => {
      const next = !prev;
      try {
        localStorage.setItem('zoa_dashboard_filters_collapsed', next ? '1' : '0');
      } catch {
        // ignore storage errors
      }
      return next;
    });
  }, []);

  const fetchHeatmapOnDemand = useCallback(async (forceRefresh = false) => {
    if (!token) return;
    const tzOffset = new Date().getTimezoneOffset();
    const filterSig = `${[...selectedModels].sort().join(',')}|${[...selectedProviders].sort().join(',')}|${[...selectedKeys].sort().join(',')}|${tzOffset}`;
    if (!forceRefresh && lastHeatmapFilterSigRef.current === filterSig && heatmap !== null) {
      return;
    }

    setHeatmapLoading(true);
    const hmParams = new URLSearchParams();
    hmParams.set('range_key', rangeKey);
    hmParams.set('tz_offset_minutes', String(tzOffset));
    hmParams.set('include_heatmap', 'true');
    hmParams.set('heatmap_only', 'true');
    if (forceRefresh) hmParams.set('force_refresh', 'true');
    if (selectedModels.length > 0) hmParams.set('model', selectedModels.join(','));
    if (selectedProviders.length > 0) hmParams.set('provider', selectedProviders.join(','));
    if (selectedKeys.length > 0) hmParams.set('key_hash', selectedKeys.join(','));

    try {
      const hmRes = await apiFetch(`/v1/stats/dashboard_overview?${hmParams.toString()}`);
      if (hmRes.ok) {
        const hmData = await hmRes.json();
        if (hmData.activity_heatmap) {
          setHeatmap(hmData.activity_heatmap);
          lastHeatmapFilterSigRef.current = filterSig;
        }
      }
    } catch {
      // ignore background heatmap error
    } finally {
      setHeatmapLoading(false);
    }
  }, [token, rangeKey, selectedModels, selectedProviders, selectedKeys, heatmap]);

  const fetchDashboard = useCallback(async (forceRefresh = false) => {
    if (!token) return;
    setLoading(true);
    const hours = RANGE_OPTIONS.find(r => r.key === rangeKey)?.hours || 72;
    const tzOffset = new Date().getTimezoneOffset();

    const params = new URLSearchParams();
    params.set('range_key', rangeKey);
    params.set('tz_offset_minutes', String(tzOffset));
    params.set('recent_limit', '20');
    // 首屏完全不拉取 365 天热力图，仅在用户切到「年度热力图」Tab 时按需拉取
    params.set('include_heatmap', 'false');
    if (forceRefresh) params.set('force_refresh', 'true');
    if (customStart) params.set('start_datetime', new Date(customStart).toISOString());
    if (customEnd) params.set('end_datetime', new Date(customEnd).toISOString());
    if (selectedModels.length > 0) params.set('model', selectedModels.join(','));
    if (selectedProviders.length > 0) params.set('provider', selectedProviders.join(','));
    if (selectedKeys.length > 0) params.set('key_hash', selectedKeys.join(','));

    try {
      const overviewRes = await apiFetch(`/v1/stats/dashboard_overview?${params.toString()}`);

      if (overviewRes.ok) {
        const data = await overviewRes.json();
        if (!data.empty) {
          setSummary(data.summary || null);
          setTimeseries(data.timeseries || []);
          setModelTimeseries(data.model_timeseries || []);
          setKeyTimeseries(data.key_timeseries || []);
          setTopModels(data.top_models || []);
          setTopKeys(data.top_keys || []);
          setAvailableModels(data.available_models || []);
          setAvailableProviders(data.available_providers || []);
          setAvailableKeys(data.available_keys || []);
          setRecentRequests(data.recent_requests || []);
          setModelBreakdown(data.model_breakdown || []);
          setProviderBreakdown(data.provider_breakdown || []);
          setKeyBreakdown(data.key_breakdown || []);
          setCrossBreakdown(data.cross_breakdown || []);
          setKeyModelBreakdown(data.key_model_breakdown || []);
          setStats({
            time_range: rangeKey,
            channel_success_rates: data.channel_success_rates || [],
            model_request_counts: (data.model_breakdown || []).map((m: BreakdownRow) => ({
              model: m.model || 'unknown',
              count: m.requests,
            })),
            endpoint_request_counts: data.endpoint_request_counts || [],
          });
          return;
        }
      }

      const statsRes = await apiFetch(`/v1/stats?hours=${hours}`);
      if (statsRes.ok) {
        const sData = await statsRes.json();
        setStats(sData.stats || sData);
      }
    } catch (err) {
      console.error('Failed to fetch dashboard data:', err);
    } finally {
      setLoading(false);
    }
  }, [token, rangeKey, selectedModels, selectedProviders, selectedKeys, customStart, customEnd]);

  useEffect(() => {
    fetchDashboard(false);
  }, [fetchDashboard]);

  // 仅当「年度热力图」Tab 处于激活状态时才按需拉取热力图数据
  useEffect(() => {
    if (secondaryView === 'heatmap') {
      fetchHeatmapOnDemand(false);
    }
  }, [secondaryView, fetchHeatmapOnDemand]);

  const handleManualRefresh = useCallback(() => {
    fetchDashboard(true);
    if (secondaryView === 'heatmap') {
      fetchHeatmapOnDemand(true);
    }
  }, [fetchDashboard, fetchHeatmapOnDemand, secondaryView]);

  const toggleModelFilter = useCallback((modelName: string) => {
    setSelectedModels(prev =>
      prev.includes(modelName) ? prev.filter(m => m !== modelName) : [...prev, modelName]
    );
  }, []);

  const toggleProviderFilter = useCallback((provName: string) => {
    setSelectedProviders(prev =>
      prev.includes(provName) ? prev.filter(p => p !== provName) : [...prev, provName]
    );
  }, []);

  const toggleKeyFilter = useCallback((keyHash: string) => {
    if (!keyHash) return;
    setSelectedKeys(prev =>
      prev.includes(keyHash) ? prev.filter(k => k !== keyHash) : [...prev, keyHash]
    );
  }, []);

  const clearSelectedKeys = useCallback(() => {
    setSelectedKeys([]);
  }, []);

  const jumpToKeyBreakdown = useCallback(() => {
    setSecondaryView('breakdown');
    setBreakdownInitialTab('key');
    setBreakdownJumpSeq(s => s + 1);
    const el = document.getElementById('section-analysis-hub');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const clearAllFilters = useCallback(() => {
    setSelectedModels([]);
    setSelectedProviders([]);
    setSelectedKeys([]);
    setCustomStart('');
    setCustomEnd('');
  }, []);

  const activeFilterCount =
    selectedModels.length +
    selectedProviders.length +
    selectedKeys.length +
    (customStart || customEnd ? 1 : 0);

  const hasActiveFilter = activeFilterCount > 0;

  const keyLabelMap = useMemo(() => {
    const map = new Map<string, string>();
    availableKeys.forEach(k => map.set(k.key_hash, k.key_label));
    return map;
  }, [availableKeys]);

  const channelStats = useMemo(() => {
    const raw = stats?.channel_success_rates || [];
    const filtered =
      selectedProviders.length > 0
        ? raw.filter(c =>
            selectedProviders.some(sp => c.provider === sp || c.provider.startsWith(sp + ':'))
          )
        : raw;
    return filtered.slice().sort((a, b) => b.total_requests - a.total_requests);
  }, [stats, selectedProviders]);

  const formattedChannelStats = useMemo(
    () =>
      channelStats
        .filter(c => c.total_requests >= 2)
        .slice(0, 10)
        .map(item => ({
          name: item.provider,
          success_rate: Math.round(item.success_rate * 1000) / 10,
          requests: item.total_requests,
        })),
    [channelStats]
  );

  const modelPieData = useMemo(() => {
    if (modelBreakdown.length > 0) {
      return modelBreakdown.slice(0, 6).map(m => ({
        model: m.model || 'unknown',
        count: m.requests,
        tokens: m.total_tokens,
      }));
    }
    return (stats?.model_request_counts || []).slice(0, 6);
  }, [modelBreakdown, stats]);

  const formattedEndpointStats = useMemo(() => {
    const merged = new Map<string, number>();
    for (const item of stats?.endpoint_request_counts || []) {
      const cleanName = item.endpoint.replace(/^(POST|GET|PUT|DELETE|WS)\s+/i, '').trim() || item.endpoint;
      merged.set(cleanName, (merged.get(cleanName) || 0) + item.count);
    }
    return Array.from(merged.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5)
      .map(([name, value]) => ({ name, value }));
  }, [stats]);

  const { tokenSeries, reqSeries, speedSeries, costSeries } = useMemo(() => {
    const tok: number[] = [];
    const req: number[] = [];
    const spd: number[] = [];
    const cost: number[] = [];
    for (const p of timeseries) {
      tok.push(p.total_tokens);
      req.push(p.requests);
      spd.push(p.speed_tok_s);
      cost.push(p.cost_cny);
    }
    return {
      tokenSeries: tok,
      reqSeries: req,
      speedSeries: spd,
      costSeries: cost,
    };
  }, [timeseries]);

  const tokenSegments = useMemo(() => {
    const total = Math.max(1, summary?.total_tokens || 0);
    const cached = summary?.cached_tokens || 0;
    const uncached = summary?.uncached_tokens || 0;
    const comp = summary?.completion_tokens || 0;
    return {
      cachedPct: Math.min(100, (cached / total) * 100),
      uncachedPct: Math.min(100, (uncached / total) * 100),
      compPct: Math.max(1.5, Math.min(100, (comp / total) * 100)),
    };
  }, [summary]);

  const channelAttemptMap = useMemo(() => {
    const map = new Map<string, { success_rate: number; total_requests: number }>();
    channelStats.forEach(c => {
      if (c.provider) map.set(c.provider, c);
    });
    return map;
  }, [channelStats]);

  const tooltipStyle = useMemo(
    () => ({
      backgroundColor: 'hsl(var(--popover))',
      borderColor: 'hsl(var(--border))',
      color: 'hsl(var(--popover-foreground))',
      borderRadius: '10px',
      fontSize: '12px',
      boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.4)',
    }),
    []
  );

  if (loading && !summary && !stats) {
    return (
      <div className="flex flex-col items-center justify-center h-full text-muted-foreground py-24">
        <RefreshCw className="w-8 h-8 animate-spin mb-3 text-primary" />
        <p>正在加载网关遥测看板...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 font-sans pb-10 min-w-0 w-full max-w-full overflow-x-clip">
      {/* 1. 精简顶部筛选与时间控制栏（无滚动监听开销） */}
      <div className="sticky -top-2.5 sm:-top-4 md:-top-8 z-30 pt-1 pb-1 bg-background/95 min-w-0">
        <div className="bg-card border border-border/80 rounded-2xl px-2.5 sm:px-3.5 py-2 shadow-sm space-y-2 min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
            <div className="inline-flex items-center bg-muted/40 border border-border/80 rounded-xl p-0.5 gap-0.5 overflow-x-auto no-scrollbar min-w-0 flex-1 sm:flex-initial">
              {RANGE_OPTIONS.map(opt => {
                const active = rangeKey === opt.key && !customStart && !customEnd;
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      setCustomStart('');
                      setCustomEnd('');
                      setRangeKey(opt.key);
                    }}
                    className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 ${
                      active
                        ? 'bg-primary text-primary-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/60'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
              <button
                type="button"
                onClick={() => setShowCustomTime(v => !v)}
                className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-lg inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${
                  customStart || customEnd || showCustomTime
                    ? 'bg-primary/15 text-primary border border-primary/30'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
                title="自定义起止时间"
              >
                <Calendar className="w-3 h-3" />
                自定义
              </button>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={toggleFiltersCollapsed}
                title={filtersCollapsed ? '展开模型/Key/渠道筛选面板' : '收起筛选面板'}
                className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium rounded-xl border whitespace-nowrap ${
                  hasActiveFilter
                    ? 'bg-primary/15 text-primary border-primary/40 font-semibold'
                    : !filtersCollapsed
                    ? 'bg-muted/70 text-foreground border-border/80'
                    : 'text-muted-foreground hover:text-foreground bg-muted/40 border-border/80'
                }`}
              >
                <Filter className="w-3.5 h-3.5" />
                <span>{filtersCollapsed ? '筛选' : '收起筛选'}</span>
                {activeFilterCount > 0 && (
                  <span className="px-1.5 py-0.2 rounded-full bg-primary text-primary-foreground text-[10px] font-bold tabular-nums leading-tight">
                    {activeFilterCount}
                  </span>
                )}
                {filtersCollapsed ? (
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                ) : (
                  <ChevronUp className="w-3.5 h-3.5 opacity-80" />
                )}
              </button>

              <button
                type="button"
                onClick={handleManualRefresh}
                title="刷新实时数据"
                className="p-1.5 text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/80 border border-border/80 rounded-xl transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-primary' : ''}`} />
              </button>
            </div>
          </div>

          {filtersCollapsed && hasActiveFilter && (
            <div className="flex items-center justify-between gap-1.5 pt-1.5 border-t border-border/50 min-w-0">
              <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar min-w-0 flex-1">
                <span className="text-[11px] text-muted-foreground shrink-0">已筛选:</span>
                {selectedModels.map(m => (
                  <button
                    key={`chip-m-${m}`}
                    type="button"
                    onClick={() => toggleModelFilter(m)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-primary/15 text-primary border border-primary/30 whitespace-nowrap shrink-0"
                    title="点击移除该模型筛选"
                  >
                    <span className="truncate max-w-[120px]">{m}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                ))}
                {selectedKeys.map(kh => (
                  <button
                    key={`chip-k-${kh}`}
                    type="button"
                    onClick={() => toggleKeyFilter(kh)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-amber-500/15 text-amber-400 border border-amber-500/30 whitespace-nowrap shrink-0"
                    title="点击移除该 Key 筛选"
                  >
                    <KeyRound className="w-2.5 h-2.5" />
                    <span className="truncate max-w-[110px]">{keyLabelMap.get(kh) || kh.slice(0, 8)}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                ))}
                {selectedProviders.map(p => (
                  <button
                    key={`chip-p-${p}`}
                    type="button"
                    onClick={() => toggleProviderFilter(p)}
                    className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md bg-sky-500/15 text-sky-400 border border-sky-500/30 whitespace-nowrap shrink-0"
                    title="点击移除该渠道筛选"
                  >
                    <span className="truncate max-w-[110px]">{p}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={clearAllFilters}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-rose-400 hover:bg-rose-500/10 border border-rose-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <X className="w-3 h-3" />
                清除全部
              </button>
            </div>
          )}

          {!filtersCollapsed && (
            <>
              <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 pt-1.5 border-t border-border/50 min-w-0">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full sm:flex-wrap sm:flex-1 min-w-0 pb-0.5 sm:pb-0">
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground shrink-0 mr-0.5">
                    <Filter className="w-3 h-3 text-primary" />
                    模型:
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedModels([])}
                    className={`px-2.5 py-0.5 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      selectedModels.length === 0
                        ? 'bg-foreground text-background border-foreground font-semibold'
                        : 'bg-muted/40 text-muted-foreground border-border/70 hover:text-foreground'
                    }`}
                  >
                    全部 ({availableModels.length})
                  </button>

                  {(showAllModels ? availableModels : availableModels.slice(0, 8)).map(item => {
                    const isSelected = selectedModels.includes(item.model);
                    return (
                      <button
                        key={item.model}
                        type="button"
                        onClick={() => toggleModelFilter(item.model)}
                        title={`请求 ${item.requests} 次 · 缓存命中率 ${item.cache_hit_rate}% · 速度 ${item.speed_tok_s} tok/s`}
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] rounded-lg border transition-colors tabular-nums whitespace-nowrap shrink-0 ${
                          isSelected
                            ? 'bg-primary text-primary-foreground border-primary font-semibold shadow-sm'
                            : 'bg-muted/30 text-foreground/85 border-border/70 hover:bg-muted/70'
                        }`}
                      >
                        <span className="truncate max-w-[140px]">{item.model}</span>
                      </button>
                    );
                  })}

                  {availableModels.length > 8 && (
                    <button
                      type="button"
                      onClick={() => setShowAllModels(v => !v)}
                      className="inline-flex items-center gap-0.5 px-2 py-0.5 text-[11px] text-muted-foreground hover:text-foreground bg-muted/30 border border-border/70 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      {showAllModels ? (
                        <>
                          收起 <ChevronUp className="w-3 h-3" />
                        </>
                      ) : (
                        <>
                          +{availableModels.length - 8} 更多 <ChevronDown className="w-3 h-3" />
                        </>
                      )}
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar max-w-full shrink-0 sm:flex-wrap">
                  <button
                    type="button"
                    onClick={() => setShowKeyDrawer(v => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      selectedKeys.length > 0 || showKeyDrawer
                        ? 'bg-amber-500/15 text-amber-400 border-amber-500/40'
                        : 'bg-muted/40 text-muted-foreground border-border/70 hover:text-foreground'
                    }`}
                  >
                    <KeyRound className="w-3 h-3" />
                    {selectedKeys.length > 0
                      ? `Key (${selectedKeys.length})`
                      : `按 Key (${availableKeys.length})`}
                    {showKeyDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>

                  <button
                    type="button"
                    onClick={() => setShowProviderDrawer(v => !v)}
                    className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 ${
                      selectedProviders.length > 0 || showProviderDrawer
                        ? 'bg-primary/15 text-primary border-primary/40'
                        : 'bg-muted/40 text-muted-foreground border-border/70 hover:text-foreground'
                    }`}
                  >
                    <Server className="w-3 h-3" />
                    {selectedProviders.length > 0
                      ? `渠道 (${selectedProviders.length})`
                      : `按渠道 (${availableProviders.length})`}
                    {showProviderDrawer ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>

                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-medium text-rose-400 hover:bg-rose-500/10 border border-rose-500/30 rounded-lg transition-colors whitespace-nowrap shrink-0"
                    >
                      <X className="w-3 h-3" />
                      清除
                    </button>
                  )}
                </div>
              </div>

              {showKeyDrawer && (
                <div className="pt-2 border-t border-border/50 flex flex-wrap items-center gap-1.5 max-h-36 overflow-y-auto">
                  <span className="text-[11px] text-muted-foreground mr-1">选择 API Key:</span>
                  <button
                    type="button"
                    onClick={clearSelectedKeys}
                    className={`px-2 py-0.5 text-[11px] rounded-md border ${
                      selectedKeys.length === 0
                        ? 'bg-foreground text-background border-foreground font-semibold'
                        : 'bg-muted/40 text-muted-foreground border-border/70'
                    }`}
                  >
                    全部 ({availableKeys.length})
                  </button>
                  {availableKeys.map(k => {
                    const active = selectedKeys.includes(k.key_hash);
                    const prefixNote = k.api_key_name && k.key_label !== k.api_key_prefix ? ` (${k.api_key_prefix})` : '';
                    return (
                      <button
                        key={k.key_hash}
                        type="button"
                        onClick={() => toggleKeyFilter(k.key_hash)}
                        title={`${k.key_label}${prefixNote}${k.api_key_group ? ` · 分组 ${k.api_key_group}` : ''} · 请求 ${k.requests} 次 · Token ${formatTokens(k.total_tokens)} · ¥${k.cost_cny.toFixed(2)}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 text-[11px] rounded-md border transition-colors tabular-nums ${
                          active
                            ? 'bg-amber-500 text-slate-950 border-amber-500 font-semibold shadow-sm'
                            : 'bg-muted/30 text-muted-foreground border-border/70 hover:text-foreground'
                        }`}
                      >
                        <KeyRound className="w-2.5 h-2.5 opacity-80 shrink-0" />
                        <span className="truncate max-w-[130px]">{k.key_label}</span>
                        <span className="opacity-75 text-[10px] shrink-0">({formatTokens(k.total_tokens)})</span>
                      </button>
                    );
                  })}
                </div>
              )}

              {showProviderDrawer && (
                <div className="pt-2 border-t border-border/50 flex flex-wrap items-center gap-1.5 max-h-36 overflow-y-auto">
                  <span className="text-[11px] text-muted-foreground mr-1">选择渠道:</span>
                  <button
                    type="button"
                    onClick={() => setSelectedProviders([])}
                    className={`px-2 py-0.5 text-[11px] rounded-md border ${
                      selectedProviders.length === 0
                        ? 'bg-foreground text-background border-foreground font-semibold'
                        : 'bg-muted/40 text-muted-foreground border-border/70'
                    }`}
                  >
                    全部
                  </button>
                  {availableProviders.map(p => {
                    const active = selectedProviders.includes(p.provider);
                    return (
                      <button
                        key={p.provider}
                        type="button"
                        onClick={() => toggleProviderFilter(p.provider)}
                        className={`inline-flex items-center gap-1 px-2 py-0.5 text-[11px] rounded-md border transition-colors tabular-nums ${
                          active
                            ? 'bg-primary text-primary-foreground border-primary font-semibold'
                            : 'bg-muted/30 text-muted-foreground border-border/70 hover:text-foreground'
                        }`}
                      >
                        <span>{p.provider}</span>
                        <span className="opacity-70 text-[10px]">({p.requests})</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {showCustomTime && (
            <div className="pt-2 border-t border-border/50 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 text-xs">
              <span className="text-muted-foreground">起止时间:</span>
              <input
                type="datetime-local"
                value={customStart}
                onChange={e => setCustomStart(e.target.value)}
                className="px-2.5 py-1 text-xs bg-background border border-border rounded-lg text-foreground w-full sm:w-auto"
              />
              <span className="text-muted-foreground hidden sm:inline">→</span>
              <input
                type="datetime-local"
                value={customEnd}
                onChange={e => setCustomEnd(e.target.value)}
                className="px-2.5 py-1 text-xs bg-background border border-border rounded-lg text-foreground w-full sm:w-auto"
              />
              {(customStart || customEnd) && (
                <button
                  type="button"
                  onClick={() => {
                    setCustomStart('');
                    setCustomEnd('');
                  }}
                  className="text-xs text-rose-400 hover:underline self-start sm:self-auto"
                >
                  清除时间
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* 2. 核心 4 指标卡片矩阵（无重复指标） + 主时序图 & 最近请求 */}
      <KpiOverviewCards
        summary={summary}
        selectedModels={selectedModels}
        keyCount={keyBreakdown.length}
        providerCount={providerBreakdown.length}
        tokenSegments={tokenSegments}
        tokenSeries={tokenSeries}
        reqSeries={reqSeries}
        speedSeries={speedSeries}
        costSeries={costSeries}
        onJumpToKeyTab={jumpToKeyBreakdown}
      />

      <TimeseriesAndRecentSection
        summary={summary}
        timeseries={timeseries}
        modelTimeseries={modelTimeseries}
        keyTimeseries={keyTimeseries}
        topModels={topModels}
        topKeys={topKeys}
        recentRequests={recentRequests}
        selectedKeys={selectedKeys}
        tooltipStyle={tooltipStyle}
        toggleModelFilter={toggleModelFilter}
        toggleProviderFilter={toggleProviderFilter}
        toggleKeyFilter={toggleKeyFilter}
      />

      {/* 3. 下半屏统一多维分析面板（Tab 切换按需挂载，告别多图表与表格纵向重复堆叠） */}
      <div
        id="section-analysis-hub"
        className="bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm space-y-4 min-w-0 overflow-hidden"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-border/60">
          <div className="inline-flex items-center bg-muted/50 border border-border/80 rounded-xl p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setSecondaryView('breakdown')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                secondaryView === 'breakdown'
                  ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5" />
              用量明细与 Key 排行
            </button>
            <button
              type="button"
              onClick={() => setSecondaryView('distributions')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                secondaryView === 'distributions'
                  ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <PieChartIcon className="w-3.5 h-3.5" />
              分布图表
            </button>
            <button
              type="button"
              onClick={() => setSecondaryView('heatmap')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                secondaryView === 'heatmap'
                  ? 'bg-primary text-primary-foreground shadow-sm font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              <CalendarDays className="w-3.5 h-3.5" />
              年度热力图
            </button>
          </div>

          <span className="text-[11px] text-muted-foreground">
            {secondaryView === 'breakdown'
              ? '点击表格任意渠道、模型或 Key 可联动全页筛选；点击「分析」可下钻查看 IP 与配额'
              : secondaryView === 'distributions'
              ? '渠道成功率、模型请求量与接口访问分布概览'
              : '近 365 天活跃度回溯（按需加载，不占用首屏性能）'}
          </span>
        </div>

        {secondaryView === 'breakdown' && (
          <BreakdownSection
            crossBreakdown={crossBreakdown}
            keyBreakdown={keyBreakdown}
            keyModelBreakdown={keyModelBreakdown}
            modelBreakdown={modelBreakdown}
            providerBreakdown={providerBreakdown}
            channelAttemptMap={channelAttemptMap}
            selectedKeys={selectedKeys}
            toggleProviderFilter={toggleProviderFilter}
            toggleModelFilter={toggleModelFilter}
            toggleKeyFilter={toggleKeyFilter}
            onSelectAnalyticsKey={openAnalyticsKey}
            jumpTab={breakdownInitialTab}
            jumpSeq={breakdownJumpSeq}
          />
        )}

        {secondaryView === 'distributions' && (
          <DistributionsSection
            formattedChannelStats={formattedChannelStats}
            modelPieData={modelPieData}
            formattedEndpointStats={formattedEndpointStats}
            tooltipStyle={tooltipStyle}
            toggleProviderFilter={toggleProviderFilter}
            toggleModelFilter={toggleModelFilter}
          />
        )}

        {secondaryView === 'heatmap' && (
          <ActivityHeatmapSection
            heatmap={heatmap}
            loading={heatmapLoading}
            hasActiveFilter={hasActiveFilter}
          />
        )}
      </div>

      {/* Key 深度分析侧滑抽屉（按需懒加载） */}
      {analyticsMounted && (
        <Suspense fallback={null}>
          <LazyKeyAnalyticsSheet
            open={Boolean(analyticsTargetKey)}
            onOpenChange={open => {
              if (!open) setAnalyticsTargetKey(null);
            }}
            apiKeyHash={analyticsTargetKey?.key_hash}
            apiKeyName={analyticsTargetKey?.key_label}
          />
        </Suspense>
      )}
    </div>
  );
}
