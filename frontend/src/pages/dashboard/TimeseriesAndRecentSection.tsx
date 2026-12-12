import { useState, memo } from 'react';
import { KeyRound } from 'lucide-react';
import {
  Bar, XAxis, YAxis, Tooltip, ResponsiveContainer,
  Legend, LineChart, Line, CartesianGrid, ComposedChart,
} from 'recharts';
import {
  AXIS_COLOR, ChartMode, LINE_COLORS, OverviewSummary,
  RecentRequestItem, TimeseriesPoint, TopKeyItem,
} from './types';
import {
  formatAxisTokens, formatClockTime, formatRangeWindow, formatTokens,
} from './utils';

const CHART_MODE_TABS: { key: ChartMode; label: string }[] = [
  { key: 'token', label: 'Token+请求' },
  { key: 'cache', label: '缓存堆叠' },
  { key: 'models', label: '分模型' },
  { key: 'keys', label: '分Key' },
  { key: 'requests', label: '成功/失败' },
  { key: 'throughput', label: '吞吐与首字' },
];

const TimeseriesChartCard = memo(function TimeseriesChartCard({
  summary,
  timeseries,
  modelTimeseries,
  keyTimeseries,
  topModels,
  topKeys,
  tooltipStyle,
}: {
  summary: OverviewSummary | null;
  timeseries: TimeseriesPoint[];
  modelTimeseries: Record<string, any>[];
  keyTimeseries: Record<string, any>[];
  topModels: string[];
  topKeys: TopKeyItem[];
  tooltipStyle: Record<string, string>;
}) {
  const [chartMode, setChartMode] = useState<ChartMode>('token');

  return (
    <div className="xl:col-span-8 bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm flex flex-col justify-between min-w-0 overflow-hidden">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 mb-3 min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap min-w-0">
          <h3 className="text-sm font-bold tracking-wide text-foreground">
            趋势分析
          </h3>
          <span className="text-[11px] sm:text-xs text-muted-foreground tabular-nums">
            {formatRangeWindow(summary?.start_datetime, summary?.end_datetime)}
            {' · '}
            {summary?.granularity === 'day' ? '按日聚合' : '按小时聚合'}
          </span>
        </div>

        <div className="inline-flex items-center bg-muted/50 border border-border/80 rounded-lg p-0.5 gap-0.5 overflow-x-auto no-scrollbar max-w-full flex-nowrap sm:flex-wrap min-w-0">
          {CHART_MODE_TABS.map(tab => (
            <button
              key={tab.key}
              type="button"
              onClick={() => setChartMode(tab.key)}
              className={`px-2 sm:px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                chartMode === tab.key
                  ? 'bg-card text-foreground shadow-sm border border-border/60 font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      <div className="h-[225px] sm:h-[260px] w-full min-w-0">
        {timeseries.length === 0 ? (
          <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
            当前筛选条件下暂无时序记录
          </div>
        ) : chartMode === 'token' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={timeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis yAxisId="left" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} tickFormatter={formatAxisTokens} />
              <YAxis yAxisId="right" orientation="right" hide />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(_, payload) => payload?.[0]?.payload?.bucket || ''}
                formatter={(val: number, name: string) => {
                  if (name === 'Token 总量') return [formatTokens(val), name];
                  return [`${val.toLocaleString()} 次`, name];
                }}
              />
              <Bar yAxisId="left" dataKey="total_tokens" name="Token 总量" fill="#ef7d52" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Line yAxisId="right" type="monotone" dataKey="requests" name="请求数" stroke="#7c9cbf" strokeWidth={1.75} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : chartMode === 'cache' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={timeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis yAxisId="left" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} tickFormatter={formatAxisTokens} />
              <YAxis yAxisId="right" orientation="right" domain={[0, 100]} hide />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(_, payload) => payload?.[0]?.payload?.bucket || ''}
                formatter={(val: number, name: string) => {
                  if (name.includes('%')) return [`${val.toFixed(1)}%`, name];
                  return [formatTokens(val), name];
                }}
              />
              <Bar yAxisId="left" dataKey="completion_tokens" stackId="tok" name="输出 Token" fill="#10b981" maxBarSize={16} isAnimationActive={false} />
              <Bar yAxisId="left" dataKey="uncached_tokens" stackId="tok" name="输入(未命中缓存)" fill="#f59e0b" maxBarSize={16} isAnimationActive={false} />
              <Bar yAxisId="left" dataKey="cached_tokens" stackId="tok" name="输入(命中缓存)" fill="#38bdf8" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Line yAxisId="right" type="monotone" dataKey="cache_hit_rate" name="缓存命中率 (%)" stroke="#e07a5f" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : chartMode === 'models' ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={modelTimeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} />
              <Tooltip contentStyle={tooltipStyle} labelFormatter={(_, p) => p?.[0]?.payload?.bucket || ''} />
              <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
              {topModels.map((m, i) => (
                <Line
                  key={m}
                  type="monotone"
                  dataKey={m}
                  name={m}
                  stroke={LINE_COLORS[i % LINE_COLORS.length]}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : chartMode === 'keys' ? (
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={keyTimeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} tickFormatter={formatAxisTokens} />
              <Tooltip
                contentStyle={tooltipStyle}
                labelFormatter={(_, p) => p?.[0]?.payload?.bucket || ''}
                formatter={(val: number, name: string) => [formatTokens(val), name]}
              />
              <Legend iconType="circle" wrapperStyle={{ fontSize: '11px', paddingTop: '6px' }} />
              {topKeys.map((tk, i) => (
                <Line
                  key={tk.key_hash}
                  type="monotone"
                  dataKey={`${tk.key_hash}__tokens`}
                  name={tk.key_label}
                  stroke={LINE_COLORS[i % LINE_COLORS.length]}
                  strokeWidth={2}
                  dot={false}
                  connectNulls
                  activeDot={{ r: 4 }}
                  isAnimationActive={false}
                />
              ))}
            </LineChart>
          </ResponsiveContainer>
        ) : chartMode === 'requests' ? (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={timeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis yAxisId="left" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} />
              <YAxis yAxisId="right" orientation="right" domain={[0, 100]} hide />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar yAxisId="left" dataKey="success_requests" stackId="req" name="成功请求" fill="#22c55e" maxBarSize={16} isAnimationActive={false} />
              <Bar yAxisId="left" dataKey="failed_requests" stackId="req" name="失败请求" fill="#ef4444" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Line yAxisId="right" type="monotone" dataKey="success_rate" name="成功率 (%)" stroke="#60a5fa" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={timeseries} margin={{ top: 8, right: 6, left: -8, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border) / 0.45)" vertical={false} />
              <XAxis dataKey="label" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} minTickGap={24} />
              <YAxis yAxisId="left" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v} t/s`} />
              <YAxis yAxisId="right" orientation="right" hide />
              <Tooltip contentStyle={tooltipStyle} />
              <Bar yAxisId="left" dataKey="speed_tok_s" name="生成速度 (tok/s)" fill="#f59e0b" radius={[4, 4, 0, 0]} maxBarSize={16} isAnimationActive={false} />
              <Line yAxisId="right" type="monotone" dataKey="avg_ttft" name="平均首字 (s)" stroke="#38bdf8" strokeWidth={1.75} dot={false} isAnimationActive={false} />
            </ComposedChart>
          </ResponsiveContainer>
        )}
      </div>

      <div className="mt-2.5 flex items-center gap-5 text-xs text-muted-foreground flex-wrap">
        {chartMode === 'token' && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#ef7d52]" />
              Token 总量
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#7c9cbf]" />
              请求数
            </span>
          </>
        )}
        {chartMode === 'cache' && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-400" />
              命中缓存
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
              未命中缓存
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              输出 Token
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-[#e07a5f]" />
              命中率 (%)
            </span>
          </>
        )}
        {chartMode === 'requests' && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
              成功请求
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-red-500" />
              失败请求
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
              成功率 (%)
            </span>
          </>
        )}
        {chartMode === 'throughput' && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-amber-500" />
              生成速度 (tok/s)
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
              平均首字耗时 (s)
            </span>
          </>
        )}
      </div>
    </div>
  );
});

const RecentRequestsCard = memo(function RecentRequestsCard({
  recentRequests,
  selectedKeys,
  toggleModelFilter,
  toggleProviderFilter,
  toggleKeyFilter,
}: {
  recentRequests: RecentRequestItem[];
  selectedKeys: string[];
  toggleModelFilter: (m: string) => void;
  toggleProviderFilter: (p: string) => void;
  toggleKeyFilter: (k: string) => void;
}) {
  return (
    <div className="xl:col-span-4 bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm flex flex-col justify-between min-w-0 overflow-hidden">
      <div className="flex items-center justify-between gap-2 mb-2.5">
        <h3 className="text-sm font-bold tracking-wide text-foreground">最近请求</h3>
        <span className="text-[11px] text-muted-foreground">
          最近 {recentRequests.length} 条 · 点击可筛选
        </span>
      </div>

      <div className="overflow-y-auto max-h-[285px] pr-1 divide-y divide-border/50">
        {recentRequests.length === 0 ? (
          <div className="py-16 text-center text-xs text-muted-foreground">
            暂无最近请求记录
          </div>
        ) : (
          recentRequests.map(item => (
            <div
              key={item.id}
              className="py-2 flex flex-col gap-1 text-xs hover:bg-muted/30 px-1.5 rounded-md transition-colors min-w-0"
            >
              <div className="flex items-center justify-between gap-2 min-w-0">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-mono text-[11px] text-muted-foreground tabular-nums shrink-0">
                    {formatClockTime(item.timestamp)}
                  </span>
                  <span
                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                      item.success ? 'bg-emerald-500' : 'bg-rose-500'
                    }`}
                    title={`HTTP ${item.status_code}`}
                  />
                  <button
                    type="button"
                    onClick={() => toggleModelFilter(item.model)}
                    className="font-semibold text-foreground hover:text-primary transition-colors truncate max-w-[155px]"
                    title={`点击只看模型 ${item.model}`}
                  >
                    {item.model}
                  </button>
                </div>

                <div className="shrink-0 font-mono text-[11px] tabular-nums text-right">
                  <span className="font-semibold text-foreground">
                    {formatTokens(item.total_tokens)}
                  </span>{' '}
                  <span className="text-muted-foreground">tok · {item.process_time.toFixed(1)}s</span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 min-w-0 pl-3 text-[11px]">
                <button
                  type="button"
                  onClick={() => toggleProviderFilter(item.provider)}
                  className="text-muted-foreground hover:text-foreground transition-colors truncate max-w-[150px]"
                  title={`点击只看渠道 ${item.provider}`}
                >
                  渠道: {item.provider}
                </button>
                {item.key_label && (
                  <button
                    type="button"
                    onClick={() => item.key_hash && toggleKeyFilter(item.key_hash)}
                    className={`inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded text-[10px] border transition-colors shrink-0 ${
                      item.key_hash && selectedKeys.includes(item.key_hash)
                        ? 'bg-amber-500/20 text-amber-400 border-amber-500/40 font-semibold'
                        : 'bg-muted/50 text-muted-foreground border-border/60 hover:text-foreground'
                    }`}
                    title={`点击只看 Key: ${item.key_label}`}
                  >
                    <KeyRound className="w-2.5 h-2.5 text-amber-400" />
                    <span className="max-w-[95px] truncate">{item.key_label}</span>
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
});

export const TimeseriesAndRecentSection = memo(function TimeseriesAndRecentSection({
  summary,
  timeseries,
  modelTimeseries,
  keyTimeseries,
  topModels,
  topKeys,
  recentRequests,
  selectedKeys,
  tooltipStyle,
  toggleModelFilter,
  toggleProviderFilter,
  toggleKeyFilter,
}: {
  summary: OverviewSummary | null;
  timeseries: TimeseriesPoint[];
  modelTimeseries: Record<string, any>[];
  keyTimeseries: Record<string, any>[];
  topModels: string[];
  topKeys: TopKeyItem[];
  recentRequests: RecentRequestItem[];
  selectedKeys: string[];
  tooltipStyle: Record<string, string>;
  toggleModelFilter: (m: string) => void;
  toggleProviderFilter: (p: string) => void;
  toggleKeyFilter: (k: string) => void;
}) {
  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-w-0">
      <TimeseriesChartCard
        summary={summary}
        timeseries={timeseries}
        modelTimeseries={modelTimeseries}
        keyTimeseries={keyTimeseries}
        topModels={topModels}
        topKeys={topKeys}
        tooltipStyle={tooltipStyle}
      />
      <RecentRequestsCard
        recentRequests={recentRequests}
        selectedKeys={selectedKeys}
        toggleModelFilter={toggleModelFilter}
        toggleProviderFilter={toggleProviderFilter}
        toggleKeyFilter={toggleKeyFilter}
      />
    </div>
  );
});
