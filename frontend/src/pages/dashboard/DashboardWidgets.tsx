import { useEffect, useState, useMemo, memo } from 'react';
import { ArrowUp } from 'lucide-react';
import { NAV_SECTIONS, OverviewSummary, BreakdownRow } from './types';
import { formatTokens } from './utils';

/** 迷你平滑面积趋势图（SVG Sparkline） */
export function MiniSparkline({
  values,
  strokeColor = '#e07a5f',
  gradientId,
}: {
  values: number[];
  strokeColor?: string;
  gradientId: string;
}) {
  const pts = useMemo(() => {
    const clean = values.length > 0 ? values : [0, 0, 0, 0];
    const series = clean.length === 1 ? [clean[0], clean[0]] : clean;
    const w = 240;
    const h = 42;
    const padY = 4;
    const maxV = Math.max(...series, 0.0001);
    const minV = Math.min(...series, 0);
    const span = Math.max(maxV - minV, maxV * 0.15, 0.0001);

    const coords = series.map((v, i) => {
      const x = (i / Math.max(1, series.length - 1)) * w;
      const y = h - padY - ((v - minV) / span) * (h - padY * 2);
      return [x, Math.max(padY, Math.min(h - padY, y))] as const;
    });

    const linePath = coords
      .map(([x, y], idx) => `${idx === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
      .join(' ');
    const areaPath = `${linePath} L${w},${h} L0,${h} Z`;
    return { linePath, areaPath, w, h };
  }, [values]);

  return (
    <svg
      viewBox={`0 0 ${pts.w} ${pts.h}`}
      className="w-full h-10 overflow-visible select-none"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity={0.34} />
          <stop offset="100%" stopColor={strokeColor} stopOpacity={0.02} />
        </linearGradient>
      </defs>
      <path d={pts.areaPath} fill={`url(#${gradientId})`} />
      <path
        d={pts.linePath}
        fill="none"
        stroke={strokeColor}
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** 请求成功率圆环图 */
export function SuccessDonutGauge({
  rate,
  total,
}: {
  rate: number;
  total: number;
}) {
  const clamped = total > 0 ? Math.max(0, Math.min(100, rate)) : 0;
  const size = 90;
  const strokeWidth = 8.5;
  const r = (size - strokeWidth) / 2;
  const c = 2 * Math.PI * r;
  const offset = c - (clamped / 100) * c;
  const ringColor = clamped >= 95 ? '#22c55e' : clamped >= 80 ? '#f59e0b' : '#ef4444';

  return (
    <div className="relative flex items-center justify-center my-auto py-0.5">
      <svg width={size} height={size} className="-rotate-90">
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke="currentColor"
          strokeWidth={strokeWidth}
          className="text-muted/60 dark:text-zinc-800"
        />
        {total > 0 && clamped < 100 && (
          <circle
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            stroke="#ef4444"
            strokeOpacity={0.45}
            strokeWidth={strokeWidth}
          />
        )}
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          stroke={ringColor}
          strokeWidth={strokeWidth}
          strokeDasharray={c}
          strokeDashoffset={offset}
          strokeLinecap="round"
          className="transition-all duration-700 ease-out"
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-base font-bold tabular-nums text-foreground leading-none">
          {clamped.toFixed(1)}%
        </span>
        <span className="text-[11px] text-muted-foreground mt-1">成功</span>
      </div>
    </div>
  );
}

/** 独立导航胶囊与回到顶部组件：将滚动监听状态完全隔离在小组件内，页面滚动时主 Dashboard 0 次重渲染 */
export const ScrollSpyNavPills = memo(function ScrollSpyNavPills({
  onJump,
}: {
  onJump: (id: string) => void;
}) {
  const [activeAnchor, setActiveAnchor] = useState<string>('section-overview');

  useEffect(() => {
    const scrollEl = document.getElementById('app-main-scroll');
    if (!scrollEl) return;

    let timer: number | null = null;
    const onScroll = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        const containerTop = scrollEl.getBoundingClientRect().top;
        let currentSection: string = NAV_SECTIONS[0].id;
        for (const sec of NAV_SECTIONS) {
          const dom = document.getElementById(sec.id);
          if (dom && dom.getBoundingClientRect().top - containerTop <= 180) {
            currentSection = sec.id;
          }
        }
        setActiveAnchor(prev => (prev === currentSection ? prev : currentSection));
      }, 160);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  return (
    <div className="flex items-center gap-1 overflow-x-auto no-scrollbar max-w-full sm:flex-wrap pb-0.5 sm:pb-0">
      {NAV_SECTIONS.map(nav => {
        const isActive = activeAnchor === nav.id;
        return (
          <button
            key={nav.id}
            type="button"
            onClick={() => {
              setActiveAnchor(nav.id);
              onJump(nav.id);
            }}
            className={`px-2.5 py-1 text-xs font-medium rounded-full whitespace-nowrap shrink-0 ${
              isActive
                ? 'bg-primary/15 text-primary border border-primary/40 font-semibold'
                : 'text-muted-foreground hover:text-foreground hover:bg-muted/60 border border-transparent'
            }`}
          >
            {nav.label}
          </button>
        );
      })}
    </div>
  );
});

export const BackToTopButton = memo(function BackToTopButton({
  onClick,
}: {
  onClick: () => void;
}) {
  const [isScrolled, setIsScrolled] = useState(false);

  useEffect(() => {
    const scrollEl = document.getElementById('app-main-scroll');
    if (!scrollEl) return;

    let timer: number | null = null;
    const onScroll = () => {
      if (timer !== null) return;
      timer = window.setTimeout(() => {
        timer = null;
        const next = scrollEl.scrollTop > 80;
        setIsScrolled(prev => (prev === next ? prev : next));
      }, 160);
    };

    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener('scroll', onScroll);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, []);

  return (
    <button
      type="button"
      onClick={onClick}
      title="回到顶部"
      className={`inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 text-xs font-medium rounded-xl border whitespace-nowrap ${
        isScrolled
          ? 'bg-primary text-primary-foreground border-primary shadow-sm'
          : 'text-muted-foreground hover:text-foreground bg-muted/40 border-border/80'
      }`}
    >
      <ArrowUp className="w-3.5 h-3.5" />
      <span className="hidden sm:inline">回到顶部</span>
    </button>
  );
});

export const KpiOverviewCards = memo(function KpiOverviewCards({
  summary,
  selectedModels,
  keyCount,
  providerCount,
  modelBreakdown,
  tokenSegments,
  tokenSeries,
  reqSeries,
  speedSeries,
  cacheRateSeries,
  costSeries,
  scrollToSection,
  toggleModelFilter,
}: {
  summary: OverviewSummary | null;
  selectedModels: string[];
  keyCount: number;
  providerCount: number;
  modelBreakdown: BreakdownRow[];
  tokenSegments: { cachedPct: number; uncachedPct: number; compPct: number };
  tokenSeries: number[];
  reqSeries: number[];
  speedSeries: number[];
  cacheRateSeries: number[];
  costSeries: number[];
  scrollToSection: (id: string) => void;
  toggleModelFilter: (m: string) => void;
}) {
  return (
    <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-2.5 sm:gap-3.5 min-w-0">
      {/* Card 1: TOKEN 消耗 */}
      <div className="relative bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full bg-gradient-to-b from-indigo-500 via-purple-500 to-amber-500" />
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 sm:gap-1.5 truncate">
              <span className="text-indigo-400">◆</span>
              <span className="truncate">TOKEN 消耗</span>
            </span>
            {selectedModels.length === 1 && (
              <span className="text-[10px] text-primary truncate max-w-[65px] sm:max-w-[90px]" title={selectedModels[0]}>
                {selectedModels[0]}
              </span>
            )}
          </div>
          <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-foreground truncate">
            {formatTokens(summary?.total_tokens || 0)}
          </div>
          <div className="mt-1.5 sm:mt-2 space-y-0.5 sm:space-y-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums leading-snug">
            <div className="flex flex-wrap items-center gap-x-1">
              <span>输入 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.prompt_tokens || 0)}</strong></span>
              <span>·</span>
              <span>输出 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.completion_tokens || 0)}</strong></span>
            </div>
            <div className="flex flex-wrap items-center gap-x-1">
              <span>未命中 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.uncached_tokens || 0)}</strong></span>
              <span>·</span>
              <span>缓存 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.cached_tokens || 0)}</strong></span>
            </div>
          </div>
          <div className="mt-2 sm:mt-2.5 flex items-center gap-1">
            <div className="flex-1 h-1.5 rounded-full bg-muted overflow-hidden flex">
              <div
                className="h-full bg-slate-300 dark:bg-slate-200"
                style={{ width: `${tokenSegments.cachedPct}%` }}
                title={`缓存命中: ${tokenSegments.cachedPct.toFixed(1)}%`}
              />
              <div
                className="h-full bg-amber-500"
                style={{ width: `${tokenSegments.uncachedPct}%` }}
                title={`未缓存输入: ${tokenSegments.uncachedPct.toFixed(1)}%`}
              />
              <div
                className="h-full bg-emerald-500"
                style={{ width: `${tokenSegments.compPct}%` }}
                title={`输出 Token: ${tokenSegments.compPct.toFixed(1)}%`}
              />
            </div>
            <span className="w-1.5 h-1.5 rounded-full bg-amber-400 shrink-0" />
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
          </div>
        </div>
        <div className="mt-2 sm:mt-2.5 pt-1">
          <MiniSparkline values={tokenSeries} strokeColor="#e07a5f" gradientId="spark-token" />
        </div>
      </div>

      {/* Card 2: 请求数 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 sm:gap-1.5 shrink-0">
              <span className="text-sky-400">⇄</span>
              <span>请求数</span>
            </span>
            <div className="inline-flex items-center gap-1 flex-wrap">
              <button
                type="button"
                onClick={() => scrollToSection('section-key-usage')}
                title="点击跳转到 Key 用量排行"
                className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-amber-500/10 text-amber-400 hover:bg-amber-500/20 text-[10px] transition-colors whitespace-nowrap"
              >
                Key {summary?.active_keys ?? keyCount}
              </button>
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-purple-500/10 text-purple-400 text-[10px] whitespace-nowrap">
                渠道 {providerCount}
              </span>
            </div>
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-baseline gap-1 min-w-0">
            <span className="text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-foreground truncate">
              {(summary?.total_requests || 0).toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground shrink-0">次</span>
          </div>
          <div className="mt-1.5 sm:mt-2 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums leading-snug flex flex-wrap items-center gap-x-1">
            <span>失败 <strong className="font-semibold text-foreground/90">{(summary?.failed_requests || 0).toLocaleString()}</strong></span>
            <span>·</span>
            <span>成功率 <strong className="font-semibold text-foreground/90">{(summary?.success_rate || 0).toFixed(1)}%</strong></span>
          </div>
        </div>
        <div className="mt-2 sm:mt-2.5 pt-1">
          <MiniSparkline values={reqSeries} strokeColor="#6488ea" gradientId="spark-req" />
        </div>
      </div>

      {/* Card 3: 生成速度 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="text-amber-400">⚡</span>
            <span className="truncate">生成速度</span>
          </div>
          <div className="mt-1.5 sm:mt-2 flex items-baseline gap-1 min-w-0">
            <span className="text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-foreground truncate">
              {(summary?.avg_speed_tok_s || 0).toFixed(1)}
            </span>
            <span className="text-xs text-muted-foreground shrink-0">tok/s</span>
          </div>
          <div className="mt-1.5 sm:mt-2 space-y-0.5 sm:space-y-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums leading-snug">
            <div className="flex flex-wrap items-center gap-x-1">
              <span>耗时 <strong className="font-semibold text-foreground/90">{(summary?.avg_process_time || 0).toFixed(2)}s</strong></span>
              <span>·</span>
              <span>首字 <strong className="font-semibold text-foreground/90">{(summary?.avg_first_response_time || 0).toFixed(2)}s</strong></span>
            </div>
            <div className="flex flex-wrap items-center gap-x-1">
              <span>峰值 <strong className="font-semibold text-foreground/90">{Math.round(summary?.peak_speed_tok_s || 0)}</strong></span>
              <span>·</span>
              <span>p90 <strong className="font-semibold text-foreground/90">{(summary?.p90_first_response_time || 0).toFixed(2)}s</strong></span>
            </div>
          </div>
        </div>
        <div className="mt-2 sm:mt-2.5 pt-1">
          <MiniSparkline values={speedSeries} strokeColor="#e07a5f" gradientId="spark-speed" />
        </div>
      </div>

      {/* Card 4: 缓存命中率 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1 sm:gap-1.5 shrink-0">
              <span className="text-cyan-400">♻</span>
              <span>缓存命中率</span>
            </span>
            <span className="text-[10px] text-cyan-400 font-medium hidden sm:inline">
              {selectedModels.length === 1
                ? '单模型精确'
                : selectedModels.length > 1
                ? `已选 ${selectedModels.length} 模型`
                : '点击模型可单看'}
            </span>
          </div>
          <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-foreground truncate">
            {(summary?.cache_hit_rate || 0).toFixed(1)}%
          </div>
          <div className="mt-1 sm:mt-1.5 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums leading-snug">
            缓存复用 <span className="font-semibold text-foreground/90">{formatTokens(summary?.cached_tokens || 0)}</span> tok
          </div>

          {selectedModels.length === 0 && modelBreakdown.length > 0 && (
            <div className="mt-1.5 sm:mt-2 space-y-1 border-t border-border/50 pt-1.5">
              {modelBreakdown.slice(0, 2).map(m => (
                <button
                  key={m.model}
                  type="button"
                  onClick={() => m.model && toggleModelFilter(m.model)}
                  className="w-full flex items-center justify-between gap-1 text-[10px] text-muted-foreground hover:text-foreground transition-colors tabular-nums min-w-0"
                  title={`点击只看 ${m.model} 的缓存与速度`}
                >
                  <span className="truncate flex-1 text-left">{m.model}</span>
                  <span className="font-semibold text-cyan-400 shrink-0">{m.cache_hit_rate.toFixed(1)}%</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="mt-2 pt-0.5">
          <MiniSparkline values={cacheRateSeries} strokeColor="#6488ea" gradientId="spark-cache" />
        </div>
      </div>

      {/* Card 5: API 等价 / 费用 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="min-w-0">
          <div className="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="text-rose-400">¥</span>
            <span className="truncate">API 等价 / 费用</span>
          </div>
          <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-bold tracking-tight tabular-nums text-rose-400 truncate">
            ¥ {(summary?.total_cost_cny || 0).toFixed(2)}
          </div>
          <div className="mt-1.5 sm:mt-2 space-y-0.5 sm:space-y-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums leading-snug">
            <div className="flex flex-wrap items-center gap-x-1">
              <span>折合 <strong className="text-emerald-400 font-semibold">${(summary?.total_cost_usd || 0).toFixed(2)}</strong></span>
              <span>·</span>
              <span>实记 <strong className="font-semibold text-foreground/90">${(summary?.recorded_cost_usd || 0).toFixed(2)}</strong></span>
            </div>
            <div>
              单次均价 ¥
              {summary && summary.total_requests > 0
                ? (summary.total_cost_cny / summary.total_requests).toFixed(3)
                : '0.000'}
            </div>
          </div>
        </div>
        <div className="mt-2 sm:mt-2.5 pt-1">
          <MiniSparkline values={costSeries} strokeColor="#e07a5f" gradientId="spark-cost" />
        </div>
      </div>

      {/* Card 6: 请求成功率 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[172px] sm:min-h-[212px] min-w-0">
        <div className="flex items-center gap-1 sm:gap-1.5 text-[11px] sm:text-xs font-medium text-muted-foreground">
          <span className="text-emerald-400">✓</span>
          <span className="truncate">请求成功率</span>
        </div>
        <SuccessDonutGauge
          rate={summary?.success_rate || 0}
          total={summary?.total_requests || 0}
        />
        <div className="text-center text-[10px] sm:text-[11px] text-muted-foreground tabular-nums truncate">
          {(summary?.total_requests || 0).toLocaleString()} 次 · 失败{' '}
          <span className="font-semibold text-foreground/90">{(summary?.failed_requests || 0).toLocaleString()}</span> 次
        </div>
      </div>
    </div>
  );
});
