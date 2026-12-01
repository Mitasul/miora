import { memo } from 'react';
import { KeyRound, X } from 'lucide-react';
import { KeyBreakdownRow, LINE_COLORS } from './types';
import { formatTokens } from './utils';

export const KeyUsageRankingSection = memo(function KeyUsageRankingSection({
  keyBreakdown,
  selectedKeys,
  onClearSelectedKeys,
  onJumpToKeyBreakdown,
  toggleKeyFilter,
  onSelectAnalyticsKey,
}: {
  keyBreakdown: KeyBreakdownRow[];
  selectedKeys: string[];
  onClearSelectedKeys: () => void;
  onJumpToKeyBreakdown: () => void;
  toggleKeyFilter: (keyHash: string) => void;
  onSelectAnalyticsKey: (target: { key_hash: string; key_label: string }) => void;
}) {
  return (
    <div
      id="section-key-usage"
      style={{ contentVisibility: 'auto', containIntrinsicSize: '0 220px' }}
      className="bg-card border border-border/80 rounded-2xl p-3.5 sm:p-5 shadow-sm space-y-3.5 min-w-0 overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <KeyRound className="w-4 h-4 text-amber-400 shrink-0" />
          <h3 className="text-sm font-bold text-foreground">API Key 用量排行</h3>
          <span className="text-xs text-muted-foreground">
            （共 {keyBreakdown.length} 条活跃 Key · 点击卡片联动全页筛选，点击「分析」查看 IP 与配额）
          </span>
        </div>
        <div className="flex items-center gap-2">
          {selectedKeys.length > 0 && (
            <button
              type="button"
              onClick={onClearSelectedKeys}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-amber-400 bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 rounded-lg transition-colors"
            >
              <X className="w-3 h-3" />
              取消 Key 过滤 ({selectedKeys.length})
            </button>
          )}
          {keyBreakdown.length > 0 && (
            <button
              type="button"
              onClick={onJumpToKeyBreakdown}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 border border-border/70 rounded-lg transition-colors"
            >
              查看全部 Key 明细表 ({keyBreakdown.length})
            </button>
          )}
        </div>
      </div>

      {keyBreakdown.length === 0 ? (
        <div className="py-8 text-center text-xs text-muted-foreground border border-dashed border-border/60 rounded-xl">
          当前时间范围与筛选条件下暂无 API Key 用量记录
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3 min-w-0">
          {keyBreakdown.slice(0, 6).map((k, idx) => {
            const isSelected = selectedKeys.includes(k.key_hash);
            return (
              <div
                key={k.key_hash}
                onClick={() => toggleKeyFilter(k.key_hash)}
                className={`p-3 rounded-xl border transition-colors cursor-pointer min-w-0 ${
                  isSelected
                    ? 'bg-amber-500/10 border-amber-500/50 shadow-sm'
                    : 'bg-muted/20 border-border/60 hover:border-border'
                }`}
              >
                <div className="flex items-start justify-between gap-2 text-xs min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap min-w-0 flex-1">
                    <span
                      className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                      style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                    >
                      {idx + 1}
                    </span>
                    <span className="font-semibold text-foreground truncate max-w-[140px] sm:max-w-[170px]" title={k.key_label}>
                      {k.key_label}
                    </span>
                    {k.api_key_name && (
                      <span className="text-[10px] font-mono text-muted-foreground shrink-0">
                        ({k.api_key_prefix})
                      </span>
                    )}
                    {k.api_key_group && (
                      <span className="px-1.5 py-0.2 rounded bg-muted text-muted-foreground text-[10px] shrink-0">
                        {k.api_key_group}
                      </span>
                    )}
                    {k.parent_name && (
                      <span
                        className="px-1.5 py-0.2 rounded bg-purple-500/10 text-purple-400 text-[10px] shrink-0"
                        title={`子 Key，继承自母 Key: ${k.parent_name}`}
                      >
                        母:{k.parent_name}
                      </span>
                    )}
                  </div>
                  <div className="shrink-0 font-mono text-xs tabular-nums flex items-center gap-1.5">
                    <span>
                      <span className="font-bold text-foreground">{formatTokens(k.total_tokens)}</span>
                      <span className="text-muted-foreground ml-0.5">({k.token_share.toFixed(1)}%)</span>
                    </span>
                    {k.can_drilldown && (
                      <button
                        type="button"
                        onClick={e => {
                          e.stopPropagation();
                          onSelectAnalyticsKey({
                            key_hash: k.key_hash,
                            key_label: k.key_label,
                          });
                        }}
                        className="px-1.5 py-0.5 text-[10px] font-sans font-medium rounded bg-primary/10 text-primary hover:bg-primary/20 border border-primary/30 whitespace-nowrap"
                      >
                        分析
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-2 h-1.5 w-full bg-muted rounded-full overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${Math.max(2, Math.min(100, k.token_share))}%`,
                      backgroundColor: LINE_COLORS[idx % LINE_COLORS.length],
                    }}
                  />
                </div>

                <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-1 text-[11px] text-muted-foreground tabular-nums">
                  <span className="min-w-0 break-all sm:break-normal">
                    请求 <strong className="text-foreground/90">{k.requests.toLocaleString()}</strong> · 缓存{' '}
                    <strong className="text-cyan-400">{k.cache_hit_rate.toFixed(1)}%</strong> · 主力{' '}
                    <strong className="text-foreground/90">{k.top_model}</strong>
                  </span>
                  <span className="font-mono text-rose-400 font-semibold shrink-0">
                    ¥{k.cost_cny.toFixed(2)} (${k.cost_usd.toFixed(2)})
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
});
