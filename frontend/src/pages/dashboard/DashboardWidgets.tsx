import { useMemo, memo } from 'react';
import { OverviewSummary } from './types';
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
    const h = 36;
    const padY = 3;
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
      className="w-full h-8 overflow-visible select-none"
      preserveAspectRatio="none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={strokeColor} stopOpacity={0.32} />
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

/**
 * 核心 4 指标紧凑卡片矩阵：
 * 合并原「请求数」与重复的「请求成功率」卡片，以及「生成速度」与「缓存命中率」卡片，
 * 每个核心指标在首屏仅展示一次，降低垂直占用与 SVG 数量。
 */
export const KpiOverviewCards = memo(function KpiOverviewCards({
  summary,
  selectedModels,
  keyCount,
  providerCount,
  tokenSegments,
  tokenSeries,
  reqSeries,
  speedSeries,
  costSeries,
  onJumpToKeyTab,
}: {
  summary: OverviewSummary | null;
  selectedModels: string[];
  keyCount: number;
  providerCount: number;
  tokenSegments: { cachedPct: number; uncachedPct: number; compPct: number };
  tokenSeries: number[];
  reqSeries: number[];
  speedSeries: number[];
  costSeries: number[];
  onJumpToKeyTab: () => void;
}) {
  const successRate = summary?.success_rate ?? 0;
  const totalRequests = summary?.total_requests ?? 0;
  const rateBadgeClass =
    totalRequests === 0
      ? 'bg-muted text-muted-foreground border-border/60'
      : successRate >= 95
      ? 'bg-emerald-500/15 text-emerald-500 border-emerald-500/30'
      : successRate >= 80
      ? 'bg-amber-500/15 text-amber-500 border-amber-500/30'
      : 'bg-rose-500/15 text-rose-500 border-rose-500/30';

  return (
    <div className="grid grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3.5 min-w-0">
      {/* Card 1: TOKEN 消耗 */}
      <div className="relative bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[144px] sm:min-h-[156px] min-w-0">
        <div className="absolute left-0 top-3 bottom-3 w-1 rounded-r-full bg-gradient-to-b from-indigo-500 via-purple-500 to-amber-500" />
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="text-indigo-400">◆</span>
              <span className="truncate">TOKEN 消耗</span>
            </span>
            {selectedModels.length === 1 && (
              <span className="text-[10px] text-primary truncate max-w-[90px]" title={selectedModels[0]}>
                {selectedModels[0]}
              </span>
            )}
          </div>
          <div className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight tabular-nums text-foreground truncate">
            {formatTokens(summary?.total_tokens || 0)}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-1.5 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums">
            <span>
              输入 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.prompt_tokens || 0)}</strong>
            </span>
            <span>·</span>
            <span>
              输出 <strong className="font-semibold text-foreground/90">{formatTokens(summary?.completion_tokens || 0)}</strong>
            </span>
          </div>
          <div className="mt-2 h-1.5 rounded-full bg-muted overflow-hidden flex">
            <div
              className="h-full bg-sky-400"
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
        </div>
        <div className="mt-2 pt-0.5">
          <MiniSparkline values={tokenSeries} strokeColor="#e07a5f" gradientId="spark-token" />
        </div>
      </div>

      {/* Card 2: 请求与成功率（合并原请求数与重复的请求成功率卡片） */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[144px] sm:min-h-[156px] min-w-0">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 shrink-0">
              <span className="text-sky-400">⇄</span>
              <span>请求与成功率</span>
            </span>
            <span className={`px-1.5 py-0.5 rounded-md border text-[10px] font-semibold tabular-nums shrink-0 ${rateBadgeClass}`}>
              {successRate.toFixed(1)}% 成功
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1 min-w-0">
            <span className="text-2xl sm:text-[26px] font-bold tracking-tight tabular-nums text-foreground truncate">
              {totalRequests.toLocaleString()}
            </span>
            <span className="text-xs text-muted-foreground shrink-0">次</span>
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>
              失败 <strong className="font-semibold text-foreground/90">{(summary?.failed_requests || 0).toLocaleString()}</strong>
            </span>
            <span>·</span>
            <button
              type="button"
              onClick={onJumpToKeyTab}
              title="点击查看按 API Key 汇总明细"
              className="text-amber-400 hover:underline font-medium"
            >
              Key {summary?.active_keys ?? keyCount}
            </button>
            <span>·</span>
            <span>渠道 {providerCount}</span>
          </div>
        </div>
        <div className="mt-2 pt-0.5">
          <MiniSparkline values={reqSeries} strokeColor="#6488ea" gradientId="spark-req" />
        </div>
      </div>

      {/* Card 3: 速度、延迟与缓存命中 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[144px] sm:min-h-[156px] min-w-0">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="text-amber-400">⚡</span>
              <span className="truncate">速度与缓存</span>
            </span>
            <span
              className="px-1.5 py-0.5 rounded-md bg-cyan-500/15 text-cyan-400 border border-cyan-500/30 text-[10px] font-semibold tabular-nums shrink-0"
              title={`缓存命中 Token: ${formatTokens(summary?.cached_tokens || 0)}`}
            >
              ♻ {(summary?.cache_hit_rate || 0).toFixed(1)}%
            </span>
          </div>
          <div className="mt-1 flex items-baseline gap-1 min-w-0">
            <span className="text-2xl sm:text-[26px] font-bold tracking-tight tabular-nums text-foreground truncate">
              {(summary?.avg_speed_tok_s || 0).toFixed(1)}
            </span>
            <span className="text-xs text-muted-foreground shrink-0">tok/s</span>
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
            <span>
              首字 <strong className="font-semibold text-foreground/90">{(summary?.avg_first_response_time || 0).toFixed(2)}s</strong>
            </span>
            <span>·</span>
            <span>
              p90 <strong className="font-semibold text-foreground/90">{(summary?.p90_first_response_time || 0).toFixed(2)}s</strong>
            </span>
            <span>·</span>
            <span>
              缓存 <strong className="font-semibold text-cyan-400">{formatTokens(summary?.cached_tokens || 0)}</strong>
            </span>
          </div>
        </div>
        <div className="mt-2 pt-0.5">
          <MiniSparkline values={speedSeries} strokeColor="#f59e0b" gradientId="spark-speed" />
        </div>
      </div>

      {/* Card 4: API 等价 / 费用 */}
      <div className="bg-card border border-border/80 rounded-2xl p-3 sm:p-4 shadow-sm overflow-hidden flex flex-col justify-between min-h-[144px] sm:min-h-[156px] min-w-0">
        <div className="min-w-0">
          <div className="flex items-center justify-between gap-1 text-[11px] sm:text-xs font-medium text-muted-foreground">
            <span className="inline-flex items-center gap-1.5 truncate">
              <span className="text-rose-400">¥</span>
              <span className="truncate">API 等价 / 费用</span>
            </span>
            <span className="text-[10px] text-muted-foreground tabular-nums shrink-0">
              均 ¥{totalRequests > 0 ? ((summary?.total_cost_cny || 0) / totalRequests).toFixed(3) : '0.000'}/次
            </span>
          </div>
          <div className="mt-1 text-2xl sm:text-[26px] font-bold tracking-tight tabular-nums text-rose-400 truncate">
            ¥ {(summary?.total_cost_cny || 0).toFixed(2)}
          </div>
          <div className="mt-1 text-[10px] sm:text-[11px] text-muted-foreground tabular-nums flex flex-wrap items-center gap-x-1.5">
            <span>
              折合 <strong className="text-emerald-400 font-semibold">${(summary?.total_cost_usd || 0).toFixed(2)}</strong>
            </span>
            <span>·</span>
            <span>
              实记 <strong className="font-semibold text-foreground/90">${(summary?.recorded_cost_usd || 0).toFixed(2)}</strong>
            </span>
          </div>
        </div>
        <div className="mt-2 pt-0.5">
          <MiniSparkline values={costSeries} strokeColor="#e07a5f" gradientId="spark-cost" />
        </div>
      </div>
    </div>
  );
});
