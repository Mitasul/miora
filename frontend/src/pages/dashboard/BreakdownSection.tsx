import { useEffect, useMemo, useState, memo } from 'react';
import {
  AlertCircle, CheckCircle2, ChevronDown, ChevronUp, Search, X,
} from 'lucide-react';
import {
  BreakdownRow, BreakdownTabKey, CrossBreakdownRow, KeyBreakdownRow, KeyModelBreakdownRow, LINE_COLORS,
} from './types';
import { formatCost, formatTokens } from './utils';

const DEFAULT_PAGE_ROWS = 20;

export const BreakdownSection = memo(function BreakdownSection({
  crossBreakdown,
  keyBreakdown,
  keyModelBreakdown,
  modelBreakdown,
  providerBreakdown,
  channelAttemptMap,
  selectedKeys,
  toggleProviderFilter,
  toggleModelFilter,
  toggleKeyFilter,
  onSelectAnalyticsKey,
  jumpTab,
  jumpSeq,
}: {
  crossBreakdown: CrossBreakdownRow[];
  keyBreakdown: KeyBreakdownRow[];
  keyModelBreakdown: KeyModelBreakdownRow[];
  modelBreakdown: BreakdownRow[];
  providerBreakdown: BreakdownRow[];
  channelAttemptMap: Map<string, { success_rate: number; total_requests: number }>;
  selectedKeys: string[];
  toggleProviderFilter: (p: string) => void;
  toggleModelFilter: (m: string) => void;
  toggleKeyFilter: (k: string) => void;
  onSelectAnalyticsKey: (target: { key_hash: string; key_label: string }) => void;
  jumpTab: BreakdownTabKey;
  jumpSeq: number;
}) {
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTabKey>('cross');
  const [tableSearch, setTableSearch] = useState('');
  const [showAllBreakdownRows, setShowAllBreakdownRows] = useState(false);

  useEffect(() => {
    if (jumpSeq > 0) {
      setBreakdownTab(jumpTab);
      setShowAllBreakdownRows(false);
    }
  }, [jumpSeq, jumpTab]);

  const filteredCrossRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return crossBreakdown;
    return crossBreakdown.filter(
      r => r.provider.toLowerCase().includes(q) || r.model.toLowerCase().includes(q)
    );
  }, [crossBreakdown, tableSearch]);

  const filteredModelRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return modelBreakdown;
    return modelBreakdown.filter(r => (r.model || '').toLowerCase().includes(q));
  }, [modelBreakdown, tableSearch]);

  const filteredProviderRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return providerBreakdown;
    return providerBreakdown.filter(r => (r.provider || '').toLowerCase().includes(q));
  }, [providerBreakdown, tableSearch]);

  const filteredKeyRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return keyBreakdown;
    return keyBreakdown.filter(
      r =>
        r.key_label.toLowerCase().includes(q) ||
        r.api_key_prefix.toLowerCase().includes(q) ||
        (r.api_key_group || '').toLowerCase().includes(q) ||
        (r.parent_name || '').toLowerCase().includes(q) ||
        (r.top_model || '').toLowerCase().includes(q)
    );
  }, [keyBreakdown, tableSearch]);

  const filteredKeyModelRows = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return keyModelBreakdown;
    return keyModelBreakdown.filter(
      r =>
        r.key_label.toLowerCase().includes(q) ||
        r.api_key_prefix.toLowerCase().includes(q) ||
        (r.api_key_group || '').toLowerCase().includes(q) ||
        r.model.toLowerCase().includes(q)
    );
  }, [keyModelBreakdown, tableSearch]);

  const activeLen =
    breakdownTab === 'cross'
      ? filteredCrossRows.length
      : breakdownTab === 'key'
      ? filteredKeyRows.length
      : breakdownTab === 'key_model'
      ? filteredKeyModelRows.length
      : breakdownTab === 'model'
      ? filteredModelRows.length
      : filteredProviderRows.length;

  return (
    <div className="space-y-3.5 min-w-0">
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2.5 min-w-0">
        <div className="inline-flex items-center bg-muted/50 border border-border/80 rounded-lg p-0.5 gap-0.5 overflow-x-auto no-scrollbar max-w-full flex-nowrap sm:flex-wrap min-w-0">
          {[
            { key: 'cross', label: `渠道 × 模型 (${filteredCrossRows.length})` },
            { key: 'key', label: `按 Key 排行 (${filteredKeyRows.length})` },
            { key: 'key_model', label: `Key × 模型 (${filteredKeyModelRows.length})` },
            { key: 'model', label: `按模型汇总 (${filteredModelRows.length})` },
            { key: 'provider', label: `按渠道汇总 (${filteredProviderRows.length})` },
          ].map(tab => (
            <button
              key={tab.key}
              type="button"
              onClick={() => {
                setBreakdownTab(tab.key as BreakdownTabKey);
                setShowAllBreakdownRows(false);
              }}
              className={`px-2.5 sm:px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                breakdownTab === tab.key
                  ? 'bg-card text-foreground shadow-sm border border-border/60 font-semibold'
                  : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-52">
          <Search className="w-3.5 h-3.5 text-muted-foreground absolute left-2.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={tableSearch}
            onChange={e => setTableSearch(e.target.value)}
            placeholder="搜索 Key、模型或渠道..."
            className="pl-8 pr-6 py-1 text-xs bg-background border border-border rounded-lg text-foreground w-full focus:outline-none focus:ring-1 focus:ring-primary"
          />
          {tableSearch && (
            <button
              type="button"
              onClick={() => setTableSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {breakdownTab === 'cross' && (
        <div className="overflow-x-auto border border-border/70 rounded-xl w-full">
          <table className="w-full min-w-[720px] text-left text-xs whitespace-nowrap">
            <thead className="bg-muted/60 text-muted-foreground font-medium">
              <tr>
                <th className="px-4 py-2.5">渠道</th>
                <th className="px-4 py-2.5">模型</th>
                <th className="px-4 py-2.5 text-right">请求次数</th>
                <th className="px-4 py-2.5 text-right">成功率</th>
                <th className="px-4 py-2.5 text-right">输入 Token</th>
                <th className="px-4 py-2.5 text-right">输出 Token</th>
                <th className="px-4 py-2.5 text-right">缓存命中率</th>
                <th className="px-4 py-2.5 text-right">生成速度</th>
                <th className="px-4 py-2.5 text-right">总 Token</th>
                <th className="px-4 py-2.5 text-right">实记费用 / 等价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 tabular-nums">
              {filteredCrossRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">
                    暂无匹配的明细记录
                  </td>
                </tr>
              ) : (
                (showAllBreakdownRows ? filteredCrossRows : filteredCrossRows.slice(0, DEFAULT_PAGE_ROWS)).map((entry, i) => (
                  <tr key={`${entry.provider}-${entry.model}-${i}`} className="hover:bg-muted/30 transition-colors">
                    <td className="px-4 py-2.5 font-medium text-foreground">
                      <button
                        type="button"
                        onClick={() => toggleProviderFilter(entry.provider)}
                        className="hover:text-primary transition-colors"
                      >
                        {entry.provider}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 font-mono">
                      <button
                        type="button"
                        onClick={() => toggleModelFilter(entry.model)}
                        className="text-foreground font-semibold hover:text-primary transition-colors"
                      >
                        {entry.model}
                      </button>
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {entry.requests.toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span
                        className={`font-semibold ${
                          entry.success_rate >= 95
                            ? 'text-emerald-400'
                            : entry.success_rate >= 80
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {entry.success_rate.toFixed(1)}%
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {formatTokens(entry.prompt_tokens)}
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {formatTokens(entry.completion_tokens)}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="text-cyan-400 font-semibold">{entry.cache_hit_rate.toFixed(1)}%</span>
                      <span className="text-muted-foreground ml-1">({formatTokens(entry.cached_tokens)})</span>
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      {entry.speed_tok_s > 0 ? `${entry.speed_tok_s.toFixed(1)} tok/s` : '-'}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono font-bold text-foreground">
                      {formatTokens(entry.total_tokens)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono">
                      <span className="text-amber-500 font-semibold">
                        {formatCost(entry.recorded_cost_usd)}
                      </span>
                      <span className="text-rose-400 ml-1.5">(¥{entry.cost_cny.toFixed(2)})</span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      )}

      {breakdownTab === 'key' && (
        <div className="overflow-x-auto border border-border/70 rounded-xl w-full">
          <table className="w-full min-w-[780px] text-left text-xs whitespace-nowrap">
            <thead className="bg-muted/60 text-muted-foreground font-medium">
              <tr>
                <th className="px-4 py-2.5">排名 / API Key</th>
                <th className="px-4 py-2.5">分组 / 主力模型</th>
                <th className="px-4 py-2.5 text-right">请求数</th>
                <th className="px-4 py-2.5 text-right">成功率</th>
                <th className="px-4 py-2.5 text-right">输入 Token</th>
                <th className="px-4 py-2.5 text-right">输出 Token</th>
                <th className="px-4 py-2.5 text-right">缓存命中率</th>
                <th className="px-4 py-2.5 text-right">速度 / 首字</th>
                <th className="px-4 py-2.5 text-right">总 Token (占比)</th>
                <th className="px-4 py-2.5 text-right">实记费用 / 等价</th>
                <th className="px-4 py-2.5 text-right">详情</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 tabular-nums">
              {filteredKeyRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-muted-foreground">
                    暂无匹配的 API Key 用量记录
                  </td>
                </tr>
              ) : (
                (showAllBreakdownRows ? filteredKeyRows : filteredKeyRows.slice(0, DEFAULT_PAGE_ROWS)).map((row, idx) => {
                  const showPrefixSubtitle = Boolean(row.api_key_name && row.key_label !== row.api_key_prefix);
                  return (
                    <tr
                      key={row.key_hash}
                      onClick={() => toggleKeyFilter(row.key_hash)}
                      className={`hover:bg-muted/30 cursor-pointer transition-colors ${
                        selectedKeys.includes(row.key_hash) ? 'bg-amber-500/10' : ''
                      }`}
                    >
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-5 h-5 rounded-md flex items-center justify-center text-[10px] font-bold text-white shrink-0"
                            style={{ backgroundColor: LINE_COLORS[idx % LINE_COLORS.length] }}
                          >
                            {idx + 1}
                          </span>
                          <div>
                            <div className="font-semibold text-foreground">{row.key_label}</div>
                            <div className="text-[10px] font-mono text-muted-foreground">
                              {showPrefixSubtitle ? `${row.api_key_prefix} · ` : ''}
                              {row.unique_models} 模型
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-muted-foreground">
                        <div>
                          {row.api_key_group || '-'}
                          {row.parent_name ? ` (母: ${row.parent_name})` : ''}
                        </div>
                        {row.top_model && row.top_model !== '-' && (
                          <div className="text-[10px] font-mono text-muted-foreground/80">
                            主力: {row.top_model}
                          </div>
                        )}
                      </td>
                      <td className="px-4 py-2.5 text-right">{row.requests.toLocaleString()}</td>
                      <td className="px-4 py-2.5 text-right font-semibold text-emerald-400">
                        {row.success_rate.toFixed(1)}%
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {formatTokens(row.prompt_tokens)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {formatTokens(row.completion_tokens)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="text-cyan-400 font-bold">{row.cache_hit_rate.toFixed(1)}%</span>
                        <span className="text-muted-foreground ml-1">({formatTokens(row.cached_tokens)})</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        <span className="text-foreground font-medium">{row.speed_tok_s.toFixed(1)}</span> tok/s ·{' '}
                        {row.avg_ttft.toFixed(1)}s
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <span className="font-semibold text-foreground">{formatTokens(row.total_tokens)}</span>
                          <div className="w-14 h-1.5 bg-muted rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-500"
                              style={{ width: `${Math.min(100, row.token_share)}%` }}
                            />
                          </div>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <span className="text-amber-500 font-semibold">
                          {formatCost(row.recorded_cost_usd)}
                        </span>
                        <span className="text-rose-400 ml-1.5">(¥{row.cost_cny.toFixed(2)})</span>
                      </td>
                      <td
                        className="px-4 py-2.5 text-right"
                        onClick={e => e.stopPropagation()}
                      >
                        {row.can_drilldown ? (
                          <button
                            type="button"
                            onClick={() =>
                              onSelectAnalyticsKey({
                                key_hash: row.key_hash,
                                key_label: row.key_label,
                              })
                            }
                            className="px-2 py-0.5 text-[11px] font-medium rounded bg-primary/10 text-primary hover:bg-primary/20 border border-primary/30"
                          >
                            分析
                          </button>
                        ) : (
                          '-'
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {breakdownTab === 'key_model' && (
        <div className="overflow-x-auto border border-border/70 rounded-xl w-full">
          <table className="w-full min-w-[720px] text-left text-xs whitespace-nowrap">
            <thead className="bg-muted/60 text-muted-foreground font-medium">
              <tr>
                <th className="px-4 py-2.5">API Key</th>
                <th className="px-4 py-2.5">模型</th>
                <th className="px-4 py-2.5 text-right">请求次数</th>
                <th className="px-4 py-2.5 text-right">成功率</th>
                <th className="px-4 py-2.5 text-right">输入 Token</th>
                <th className="px-4 py-2.5 text-right">输出 Token</th>
                <th className="px-4 py-2.5 text-right">缓存命中率</th>
                <th className="px-4 py-2.5 text-right">生成速度</th>
                <th className="px-4 py-2.5 text-right">总 Token</th>
                <th className="px-4 py-2.5 text-right">实记费用 / 等价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 tabular-nums">
              {filteredKeyModelRows.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-muted-foreground">
                    暂无匹配的 Key × 模型明细记录
                  </td>
                </tr>
              ) : (
                (showAllBreakdownRows ? filteredKeyModelRows : filteredKeyModelRows.slice(0, DEFAULT_PAGE_ROWS)).map((entry, i) => {
                  const showPrefixSubtitle = Boolean(entry.api_key_name && entry.key_label !== entry.api_key_prefix);
                  return (
                    <tr key={`${entry.key_hash}-${entry.model}-${i}`} className="hover:bg-muted/30 transition-colors">
                      <td className="px-4 py-2.5 font-medium text-foreground">
                        <button
                          type="button"
                          onClick={() => toggleKeyFilter(entry.key_hash)}
                          className="hover:text-amber-400 transition-colors text-left"
                        >
                          <div className="font-semibold">{entry.key_label}</div>
                          {showPrefixSubtitle && (
                            <div className="text-[10px] font-mono text-muted-foreground">
                              {entry.api_key_prefix}
                            </div>
                          )}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        <button
                          type="button"
                          onClick={() => toggleModelFilter(entry.model)}
                          className="text-foreground font-semibold hover:text-primary transition-colors"
                        >
                          {entry.model}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {entry.requests.toLocaleString()}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span
                          className={`font-semibold ${
                            entry.success_rate >= 95
                              ? 'text-emerald-400'
                              : entry.success_rate >= 80
                              ? 'text-amber-400'
                              : 'text-rose-400'
                          }`}
                        >
                          {entry.success_rate.toFixed(1)}%
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {formatTokens(entry.prompt_tokens)}
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {formatTokens(entry.completion_tokens)}
                      </td>
                      <td className="px-4 py-2.5 text-right">
                        <span className="text-cyan-400 font-semibold">{entry.cache_hit_rate.toFixed(1)}%</span>
                        <span className="text-muted-foreground ml-1">({formatTokens(entry.cached_tokens)})</span>
                      </td>
                      <td className="px-4 py-2.5 text-right text-muted-foreground">
                        {entry.speed_tok_s > 0 ? `${entry.speed_tok_s.toFixed(1)} tok/s` : '-'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono font-bold text-foreground">
                        {formatTokens(entry.total_tokens)}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono">
                        <span className="text-amber-500 font-semibold">
                          {formatCost(entry.recorded_cost_usd)}
                        </span>
                        <span className="text-rose-400 ml-1.5">(¥{entry.cost_cny.toFixed(2)})</span>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}

      {breakdownTab === 'model' && (
        <div className="overflow-x-auto border border-border/70 rounded-xl w-full">
          <table className="w-full min-w-[680px] text-left text-xs whitespace-nowrap">
            <thead className="bg-muted/60 text-muted-foreground font-medium">
              <tr>
                <th className="px-4 py-2.5">模型名称</th>
                <th className="px-4 py-2.5 text-right">请求数</th>
                <th className="px-4 py-2.5 text-right">成功率</th>
                <th className="px-4 py-2.5 text-right">输入 Token</th>
                <th className="px-4 py-2.5 text-right">输出 Token</th>
                <th className="px-4 py-2.5 text-right">缓存命中率</th>
                <th className="px-4 py-2.5 text-right">速度 / 首字</th>
                <th className="px-4 py-2.5 text-right">总 Token (占比)</th>
                <th className="px-4 py-2.5 text-right">API 等价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 tabular-nums">
              {(showAllBreakdownRows ? filteredModelRows : filteredModelRows.slice(0, DEFAULT_PAGE_ROWS)).map(row => (
                <tr
                  key={row.model}
                  onClick={() => row.model && toggleModelFilter(row.model)}
                  className="hover:bg-muted/30 cursor-pointer transition-colors"
                >
                  <td className="px-4 py-2.5 font-semibold text-foreground">{row.model}</td>
                  <td className="px-4 py-2.5 text-right">{row.requests.toLocaleString()}</td>
                  <td className="px-4 py-2.5 text-right font-semibold text-emerald-400">
                    {row.success_rate.toFixed(1)}%
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">
                    {formatTokens(row.prompt_tokens)}
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">
                    {formatTokens(row.completion_tokens)}
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <span className="text-cyan-400 font-bold">{row.cache_hit_rate.toFixed(1)}%</span>
                    <span className="text-muted-foreground ml-1">({formatTokens(row.cached_tokens)})</span>
                  </td>
                  <td className="px-4 py-2.5 text-right text-muted-foreground">
                    <span className="text-foreground font-medium">{row.speed_tok_s.toFixed(1)}</span> tok/s ·{' '}
                    {row.avg_ttft.toFixed(1)}s
                  </td>
                  <td className="px-4 py-2.5 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <span className="font-semibold text-foreground">{formatTokens(row.total_tokens)}</span>
                      <div className="w-14 h-1.5 bg-muted rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#ef7d52]"
                          style={{ width: `${Math.min(100, row.token_share)}%` }}
                        />
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-2.5 text-right font-semibold text-rose-400">
                    ¥{row.cost_cny.toFixed(2)} (${row.cost_usd.toFixed(2)})
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {breakdownTab === 'provider' && (
        <div className="overflow-x-auto border border-border/70 rounded-xl w-full">
          <table className="w-full min-w-[680px] text-left text-xs whitespace-nowrap">
            <thead className="bg-muted/60 text-muted-foreground font-medium">
              <tr>
                <th className="px-4 py-2.5">渠道名称</th>
                <th className="px-4 py-2.5">健康状态</th>
                <th className="px-4 py-2.5 text-right">请求数 (尝试数)</th>
                <th className="px-4 py-2.5 text-right">成功率</th>
                <th className="px-4 py-2.5 text-right">缓存命中率</th>
                <th className="px-4 py-2.5 text-right">平均速度 / 首字</th>
                <th className="px-4 py-2.5 text-right">总 Token</th>
                <th className="px-4 py-2.5 text-right">API 等价</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/50 tabular-nums">
              {(showAllBreakdownRows ? filteredProviderRows : filteredProviderRows.slice(0, DEFAULT_PAGE_ROWS)).map(row => {
                const attemptInfo = row.provider ? channelAttemptMap.get(row.provider) : undefined;
                const attemptRatePct = attemptInfo ? attemptInfo.success_rate * 100 : null;
                const effectiveRate = attemptRatePct ?? row.success_rate;
                const showDistinctAttemptRate =
                  attemptRatePct !== null && Math.abs(attemptRatePct - row.success_rate) >= 0.1;
                const isHealthy = effectiveRate >= 95;
                const isWarning = effectiveRate < 95 && effectiveRate >= 80;
                return (
                  <tr
                    key={row.provider}
                    onClick={() => row.provider && toggleProviderFilter(row.provider)}
                    className="hover:bg-muted/30 cursor-pointer transition-colors"
                  >
                    <td className="px-4 py-2.5 font-semibold text-foreground">{row.provider}</td>
                    <td className="px-4 py-2.5">
                      <span
                        className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium border ${
                          isHealthy
                            ? 'bg-emerald-500/10 text-emerald-500 border-emerald-500/20'
                            : isWarning
                            ? 'bg-amber-500/10 text-amber-500 border-amber-500/20'
                            : 'bg-red-500/10 text-red-500 border-red-500/20'
                        }`}
                      >
                        {isHealthy ? (
                          <CheckCircle2 className="w-3 h-3" />
                        ) : (
                          <AlertCircle className="w-3 h-3" />
                        )}
                        {isHealthy ? '良好' : isWarning ? '警告' : '异常'}
                      </span>
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <span className="font-medium text-foreground">{row.requests.toLocaleString()}</span>
                      {attemptInfo && attemptInfo.total_requests !== row.requests && (
                        <span className="text-muted-foreground ml-1">
                          ({attemptInfo.total_requests.toLocaleString()})
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold">
                      <span className={isHealthy ? 'text-emerald-400' : isWarning ? 'text-amber-400' : 'text-rose-400'}>
                        {row.success_rate.toFixed(1)}%
                      </span>
                      {showDistinctAttemptRate && attemptRatePct !== null && (
                        <span className="text-muted-foreground ml-1 font-normal" title="上游渠道单次尝试成功率">
                          (尝试 {attemptRatePct.toFixed(1)}%)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right text-cyan-400 font-bold">
                      {row.cache_hit_rate.toFixed(1)}%
                    </td>
                    <td className="px-4 py-2.5 text-right text-muted-foreground">
                      <span className="text-foreground font-medium">{row.speed_tok_s.toFixed(1)}</span> tok/s ·{' '}
                      {row.avg_ttft.toFixed(1)}s
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-foreground">
                      {formatTokens(row.total_tokens)}
                    </td>
                    <td className="px-4 py-2.5 text-right font-semibold text-rose-400">
                      ¥{row.cost_cny.toFixed(2)} (${row.cost_usd.toFixed(2)})
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {activeLen > DEFAULT_PAGE_ROWS && (
        <div className="flex justify-center pt-1">
          <button
            type="button"
            onClick={() => setShowAllBreakdownRows(v => !v)}
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground bg-muted/40 hover:bg-muted/70 border border-border/70 rounded-xl transition-colors"
          >
            {showAllBreakdownRows ? (
              <>
                收起至前 {DEFAULT_PAGE_ROWS} 条记录 <ChevronUp className="w-3.5 h-3.5" />
              </>
            ) : (
              <>
                展开全部 {activeLen} 条记录 <ChevronDown className="w-3.5 h-3.5" />
              </>
            )}
          </button>
        </div>
      )}
    </div>
  );
});
