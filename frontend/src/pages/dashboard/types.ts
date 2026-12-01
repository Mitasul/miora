export interface StatData {
  time_range: string;
  channel_success_rates: { provider: string; success_rate: number; total_requests: number }[];
  model_request_counts: { model: string; count: number }[];
  endpoint_request_counts: { endpoint: string; count: number }[];
  total_cost?: number;
}

export interface OverviewSummary {
  range_key: string;
  granularity: 'hour' | 'day';
  start_datetime: string;
  end_datetime: string;
  total_tokens: number;
  prompt_tokens: number;
  completion_tokens: number;
  cached_tokens: number;
  cache_creation_tokens: number;
  uncached_tokens: number;
  cache_hit_rate: number;
  total_requests: number;
  success_requests: number;
  failed_requests: number;
  success_rate: number;
  avg_speed_tok_s: number;
  peak_speed_tok_s: number;
  avg_process_time: number;
  avg_first_response_time: number;
  p90_first_response_time: number;
  total_cost_usd: number;
  total_cost_cny: number;
  recorded_cost_usd: number;
  active_keys?: number;
}

export interface TimeseriesPoint {
  bucket: string;
  label: string;
  requests: number;
  success_requests: number;
  failed_requests: number;
  success_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  uncached_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
  avg_process_time: number;
  avg_ttft: number;
  cost_usd: number;
  cost_cny: number;
}

export interface AvailableModelItem {
  model: string;
  requests: number;
  total_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
}

export interface AvailableProviderItem {
  provider: string;
  requests: number;
  total_tokens: number;
  success_rate: number;
  cache_hit_rate: number;
}

export interface AvailableKeyItem {
  key_hash: string;
  key_label: string;
  api_key_name?: string | null;
  api_key_prefix: string;
  api_key_group?: string | null;
  parent_name?: string | null;
  can_drilldown: boolean;
  requests: number;
  total_tokens: number;
  success_rate: number;
  cache_hit_rate: number;
  cost_usd: number;
  cost_cny: number;
}

export interface TopKeyItem {
  key_hash: string;
  key_label: string;
}

export interface RecentRequestItem {
  id: number;
  timestamp: string;
  model: string;
  provider: string;
  key_hash?: string;
  key_label: string;
  api_key_prefix?: string;
  api_key_group?: string | null;
  can_drilldown?: boolean;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  process_time: number;
  first_response_time: number;
  speed_tok_s: number;
  success: boolean;
  status_code: number;
}

export interface HeatmapDay {
  date: string;
  requests: number;
  total_tokens: number;
}

export interface ActivityHeatmapData {
  days: HeatmapDay[];
  active_days: number;
  total_requests: number;
  total_tokens: number;
  peak_day_requests: number;
  peak_day_date: string;
}

export interface BreakdownRow {
  model?: string;
  provider?: string;
  requests: number;
  success_requests: number;
  failed_requests: number;
  success_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
  avg_process_time: number;
  avg_ttft: number;
  cost_usd: number;
  cost_cny: number;
  token_share: number;
}

export interface CrossBreakdownRow {
  provider: string;
  model: string;
  requests: number;
  success_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
  recorded_cost_usd: number;
  cost_usd: number;
  cost_cny: number;
}

export interface KeyBreakdownRow {
  key_hash: string;
  key_label: string;
  api_key_name?: string | null;
  api_key_prefix: string;
  api_key_group?: string | null;
  parent_name?: string | null;
  can_drilldown: boolean;
  requests: number;
  success_requests: number;
  failed_requests: number;
  success_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  uncached_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
  avg_process_time: number;
  avg_ttft: number;
  recorded_cost_usd: number;
  cost_usd: number;
  cost_cny: number;
  token_share: number;
  cost_share: number;
  unique_models: number;
  top_model: string;
  last_used?: string | null;
}

export interface KeyModelBreakdownRow {
  key_hash: string;
  key_label: string;
  api_key_name?: string | null;
  api_key_prefix: string;
  api_key_group?: string | null;
  parent_name?: string | null;
  can_drilldown: boolean;
  model: string;
  requests: number;
  success_rate: number;
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  cached_tokens: number;
  cache_hit_rate: number;
  speed_tok_s: number;
  recorded_cost_usd: number;
  cost_usd: number;
  cost_cny: number;
}

export const RANGE_OPTIONS = [
  { key: '1h', label: '1 小时', hours: 1 },
  { key: '6h', label: '6 小时', hours: 6 },
  { key: '24h', label: '24 小时', hours: 24 },
  { key: 'today', label: '今日', hours: 24 },
  { key: '3d', label: '近 3 日', hours: 72 },
  { key: 'week', label: '7 天', hours: 168 },
  { key: '30d', label: '30 天', hours: 720 },
  { key: 'all', label: '全部', hours: 720 },
] as const;

export type RangeKey = typeof RANGE_OPTIONS[number]['key'];
export type ChartMode = 'token' | 'cache' | 'models' | 'keys' | 'requests' | 'throughput';
export type BreakdownTabKey = 'cross' | 'key' | 'key_model' | 'model' | 'provider';

export const NAV_SECTIONS = [
  { id: 'section-overview', label: '总览与时序' },
  { id: 'section-key-usage', label: 'Key 用量排行' },
  { id: 'section-distributions', label: '渠道与模型分布' },
  { id: 'section-heatmap', label: '工作回溯' },
  { id: 'section-breakdown', label: '用量明细' },
] as const;

export const CHART_COLORS = [
  'hsl(var(--primary))',
  '#ef7d52',
  'hsl(160 84% 39%)',
  'hsl(38 92% 50%)',
  '#8b5cf6',
  '#06b6d4',
];

export const AXIS_COLOR = 'hsl(var(--muted-foreground))';
export const SUCCESS_COLOR = 'hsl(160 84% 39%)';
export const WARNING_COLOR = 'hsl(38 92% 50%)';
export const ERROR_COLOR = 'hsl(var(--destructive))';

export const LINE_COLORS = [
  '#ef7d52', '#3b82f6', '#22c55e', '#f59e0b',
  '#a855f7', '#ec4899', '#06b6d4', '#84cc16',
];
