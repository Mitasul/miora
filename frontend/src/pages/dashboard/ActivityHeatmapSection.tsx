import { useEffect, useMemo, useRef, memo } from 'react';
import { ActivityHeatmapData, HeatmapDay } from './types';
import { formatTokens, getHeatmapCellColor } from './utils';

/** 独立热力图子组件：使用 DOM ref 直接更新悬浮提示文本，鼠标滑过 365 天格子时 0 次 React 重渲染 */
export const ActivityHeatmapSection = memo(function ActivityHeatmapSection({
  heatmap,
  hasActiveFilter,
}: {
  heatmap: ActivityHeatmapData | null;
  hasActiveFilter: boolean;
}) {
  const hoverLabelRef = useRef<HTMLSpanElement | null>(null);
  const defaultSummaryText = `${heatmap?.active_days || 0} 天有活动 · 共 ${(heatmap?.total_requests || 0).toLocaleString()} 次请求`;

  useEffect(() => {
    if (hoverLabelRef.current) {
      hoverLabelRef.current.textContent = defaultSummaryText;
    }
  }, [defaultSummaryText]);

  const heatmapGrid = useMemo(() => {
    const days = heatmap?.days || [];
    if (days.length === 0) return { weeks: [], monthHeaders: [], maxReqs: 1 };

    const maxReqs = Math.max(...days.map(d => d.requests), 1);
    const firstDate = new Date(days[0].date + 'T00:00:00');
    const firstWeekday = (firstDate.getDay() + 6) % 7;
    const padded: (HeatmapDay | null)[] = Array(firstWeekday).fill(null).concat(days);
    const weeks: (HeatmapDay | null)[][] = [];
    for (let i = 0; i < padded.length; i += 7) {
      const col = padded.slice(i, i + 7);
      while (col.length < 7) col.push(null);
      weeks.push(col);
    }

    const monthHeaders: { colIndex: number; label: string }[] = [];
    let lastMonth = -1;
    weeks.forEach((col, wIdx) => {
      const firstValid = col.find(c => c !== null);
      if (firstValid) {
        const m = Number(firstValid.date.slice(5, 7));
        if (m !== lastMonth) {
          if (monthHeaders.length === 0 || wIdx - monthHeaders[monthHeaders.length - 1].colIndex >= 3) {
            monthHeaders.push({ colIndex: wIdx, label: `${m}月` });
          }
          lastMonth = m;
        }
      }
    });

    return { weeks, monthHeaders, maxReqs };
  }, [heatmap]);

  return (
    <div
      id="section-heatmap"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 250px' }}
      className="bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm space-y-4 min-w-0 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-baseline gap-2.5 flex-wrap">
          <h3 className="text-sm font-bold tracking-wide text-foreground">工作回溯</h3>
          <span className="text-xs text-muted-foreground">
            近一年每日活动 {hasActiveFilter ? '（已按顶部所选模型/渠道/Key 过滤）' : ''}
          </span>
        </div>
        <div className="text-xs text-muted-foreground tabular-nums">
          <span ref={hoverLabelRef}>{defaultSummaryText}</span>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 sm:gap-6 items-center min-w-0">
        <div className="xl:col-span-7 overflow-x-auto pb-1 min-w-0 w-full">
          <div className="inline-block min-w-[640px]">
            <div className="relative h-4 mb-1 ml-6 text-[10px] text-muted-foreground select-none">
              {heatmapGrid.monthHeaders.map((mh, idx) => (
                <span key={idx} className="absolute" style={{ left: `${mh.colIndex * 13}px` }}>
                  {mh.label}
                </span>
              ))}
            </div>

            <div className="flex items-start gap-1.5">
              <div className="grid grid-rows-7 gap-[3px] text-[10px] text-muted-foreground pr-1 select-none leading-[10px]">
                <span className="h-[10px] flex items-center">一</span>
                <span className="h-[10px]" />
                <span className="h-[10px] flex items-center">三</span>
                <span className="h-[10px]" />
                <span className="h-[10px] flex items-center">五</span>
                <span className="h-[10px]" />
                <span className="h-[10px]" />
              </div>

              <div
                className="flex gap-[3px]"
                onMouseLeave={() => {
                  if (hoverLabelRef.current) {
                    hoverLabelRef.current.textContent = defaultSummaryText;
                  }
                }}
              >
                {heatmapGrid.weeks.map((week, wIdx) => (
                  <div key={wIdx} className="grid grid-rows-7 gap-[3px]">
                    {week.map((day, dIdx) =>
                      day === null ? (
                        <span key={dIdx} className="w-[10px] h-[10px] rounded-[2px] opacity-0" />
                      ) : (
                        <span
                          key={day.date}
                          onMouseEnter={() => {
                            if (hoverLabelRef.current) {
                              hoverLabelRef.current.textContent = `${day.date} · ${day.requests.toLocaleString()} 次请求 · ${formatTokens(day.total_tokens)} tokens`;
                            }
                          }}
                          className={`w-[10px] h-[10px] rounded-[2px] hover:ring-1 hover:ring-foreground/70 ${getHeatmapCellColor(
                            day.requests,
                            heatmapGrid.maxReqs
                          )}`}
                        />
                      )
                    )}
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="xl:col-span-5 grid grid-cols-2 gap-y-3 sm:gap-y-5 gap-x-4 sm:gap-x-8 pt-2 xl:pt-0 xl:pl-4 border-t xl:border-t-0 xl:border-l border-border/60 min-w-0">
          <div>
            <div className="text-lg sm:text-xl font-bold tabular-nums text-foreground">
              {heatmap?.active_days || 0}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">天有活动</div>
          </div>
          <div>
            <div className="text-lg sm:text-xl font-bold tabular-nums text-foreground">
              {(heatmap?.total_requests || 0).toLocaleString()}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">总请求</div>
          </div>
          <div>
            <div className="text-lg sm:text-xl font-bold tabular-nums text-foreground">
              {formatTokens(heatmap?.total_tokens || 0)}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">总 Token</div>
          </div>
          <div>
            <div className="text-lg sm:text-xl font-bold tabular-nums text-foreground">
              {(heatmap?.peak_day_requests || 0).toLocaleString()}
            </div>
            <div className="text-xs text-muted-foreground mt-0.5">
              峰值单日 · {heatmap?.peak_day_date || '--'}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-between text-[11px] text-muted-foreground pt-1">
        <span>近一年 {formatTokens(heatmap?.total_tokens || 0)} tokens</span>
        <div className="flex items-center gap-1">
          <span>少</span>
          <span className="w-2.5 h-2.5 rounded-[2px] bg-muted/70 dark:bg-[#2a2927]" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#6b4c3e]" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#9a5b42]" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#c96a48]" />
          <span className="w-2.5 h-2.5 rounded-[2px] bg-[#ef7d52]" />
          <span>多</span>
        </div>
      </div>
    </div>
  );
});
