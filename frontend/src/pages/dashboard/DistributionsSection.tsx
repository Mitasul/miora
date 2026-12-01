import { memo } from 'react';
import { Activity, Cpu, Server } from 'lucide-react';
import {
  BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, Cell,
  PieChart, Pie, Legend,
} from 'recharts';
import {
  AXIS_COLOR, CHART_COLORS, ERROR_COLOR, SUCCESS_COLOR, WARNING_COLOR,
} from './types';

export const DistributionsSection = memo(function DistributionsSection({
  formattedChannelStats,
  modelPieData,
  formattedEndpointStats,
  tooltipStyle,
  toggleProviderFilter,
  toggleModelFilter,
}: {
  formattedChannelStats: { name: string; success_rate: number; requests: number }[];
  modelPieData: { model: string; count: number; tokens?: number }[];
  formattedEndpointStats: { name: string; value: number }[];
  tooltipStyle: Record<string, string>;
  toggleProviderFilter: (p: string) => void;
  toggleModelFilter: (m: string) => void;
}) {
  return (
    <div
      id="section-distributions"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 300px' }}
      className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0"
    >
      <div className="lg:col-span-5 bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Cpu className="w-4 h-4 text-emerald-500 shrink-0" />
            渠道成功率 (%)
          </h3>
          <span className="text-[11px] text-muted-foreground">点击柱子可筛选渠道</span>
        </div>
        <div className="h-56 sm:h-60 min-w-0">
          {formattedChannelStats.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
              暂无渠道数据
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={formattedChannelStats} margin={{ top: 0, right: 0, left: -12, bottom: 0 }}>
                <XAxis dataKey="name" stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} />
                <YAxis stroke={AXIS_COLOR} fontSize={11} tickLine={false} axisLine={false} domain={[0, 100]} />
                <Tooltip
                  cursor={{ fill: 'hsl(var(--muted) / 0.5)' }}
                  contentStyle={tooltipStyle}
                  formatter={(value: number) => [`${value.toFixed(1)}%`, '成功率']}
                />
                <Bar
                  dataKey="success_rate"
                  name="成功率"
                  radius={[4, 4, 0, 0]}
                  className="cursor-pointer"
                  isAnimationActive={false}
                  onClick={(data: any) => data?.name && toggleProviderFilter(data.name)}
                >
                  {formattedChannelStats.map((entry, index) => (
                    <Cell
                      key={`cell-${index}`}
                      fill={
                        entry.success_rate >= 95
                          ? SUCCESS_COLOR
                          : entry.success_rate >= 80
                          ? WARNING_COLOR
                          : ERROR_COLOR
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="lg:col-span-4 bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm min-w-0 overflow-hidden">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
            <Activity className="w-4 h-4 text-blue-500 shrink-0" />
            模型请求量分布
          </h3>
          <span className="text-[11px] text-muted-foreground">点击扇区可筛选模型</span>
        </div>
        <div className="h-60 min-w-0">
          {modelPieData.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
              暂无模型请求数据
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={modelPieData}
                  cx="50%"
                  cy="44%"
                  innerRadius={40}
                  outerRadius={68}
                  paddingAngle={3}
                  dataKey="count"
                  nameKey="model"
                  className="cursor-pointer"
                  isAnimationActive={false}
                  onClick={(data: any) => data?.model && toggleModelFilter(data.model)}
                >
                  {modelPieData.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={CHART_COLORS[index % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
                <Legend
                  verticalAlign="bottom"
                  align="center"
                  wrapperStyle={{ fontSize: '10px', paddingTop: '4px' }}
                  formatter={(value: string) => (
                    <span className="text-foreground truncate inline-block max-w-[115px] align-bottom" title={value}>
                      {value}
                    </span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>

      <div className="lg:col-span-3 bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm min-w-0 overflow-hidden">
        <h3 className="text-sm font-bold text-foreground mb-4 flex items-center gap-2">
          <Server className="w-4 h-4 text-purple-500 shrink-0" />
          接口访问分布 (Endpoint)
        </h3>
        <div className="h-60 min-w-0">
          {formattedEndpointStats.length === 0 ? (
            <div className="h-full flex items-center justify-center text-xs text-muted-foreground">
              暂无接口数据
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={formattedEndpointStats}
                  cx="50%"
                  cy="44%"
                  innerRadius={36}
                  outerRadius={66}
                  paddingAngle={2}
                  dataKey="value"
                  nameKey="name"
                  isAnimationActive={false}
                  label={({ percent }) => `${(percent * 100).toFixed(0)}%`}
                  labelLine={false}
                >
                  {formattedEndpointStats.map((_, index) => (
                    <Cell key={`cell-${index}`} fill={CHART_COLORS[(index + 2) % CHART_COLORS.length]} />
                  ))}
                </Pie>
                <Tooltip contentStyle={tooltipStyle} />
                <Legend
                  verticalAlign="bottom"
                  wrapperStyle={{ fontSize: '10px' }}
                  formatter={(value: string) => (
                    <span className="text-muted-foreground truncate inline-block max-w-[110px] align-bottom" title={value}>
                      {value}
                    </span>
                  )}
                />
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>
      </div>
    </div>
  );
});
