export type QuotaScopeValue = 'key' | 'ip';
export type QuotaMetricValue = 'request' | 'cost' | 'token' | 'token_in' | 'token_out' | 'unique_ip';
export type QuotaDimensionValue = 'ip' | 'model';
export type DimensionalMeasureValue = 'request' | 'cost' | 'token' | 'token_in' | 'token_out' | 'ip';
export type DimensionalAggregateValue = 'count' | 'sum' | 'count_distinct';
export type KeyPluginStage = 'inbound' | 'outbound';

export interface DimensionalQuotaRule {
  id: string;
  group_by: QuotaDimensionValue[];
  where: Partial<Record<QuotaDimensionValue, string>>;
  measure: DimensionalMeasureValue;
  aggregate: DimensionalAggregateValue;
  limit: string;
  label?: string;
}

export interface ApiKeyData {
  id?: string;
  parent_id?: string;
  api: string;
  name?: string;
  role?: string;
  groups?: string[];
  group?: string;
  model?: string[];
  ip_blacklist?: string[];
  enabled?: boolean;
  preferences?: {
    credits?: number;
    created_at?: string;
    rate_limit?: string | Record<string, string>;
    quota?: Record<string, string>;
    quota_rules?: DimensionalQuotaRule[];
    name?: string;
    group?: string;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    [key: string]: any;
  };
}

export interface KeyTreeRow {
  key: ApiKeyData;
  index: number;
  depth: number;
  hasChildren: boolean;
}

export interface ApiKeyState {
  enabled: boolean;
  credits: number | null;
  total_cost: number;
  created_at: string;
}

export interface QuotaDisplayItem {
  label: string;
  current: number;
  limit: number;
  remaining: number;
  scope: string;
  metric: string;
  qualifier: string;
  groupLabel: string;
}

export interface QuotaDisplayGroup {
  label: string;
  items: QuotaDisplayItem[];
}

export const DIMENSION_OPTIONS: { value: QuotaDimensionValue; label: string }[] = [
  { value: 'ip', label: 'IP' },
  { value: 'model', label: '模型' },
];

export const DIMENSIONAL_MEASURE_OPTIONS: {
  value: DimensionalMeasureValue;
  label: string;
  aggregate: DimensionalAggregateValue;
}[] = [
  { value: 'request', label: '请求次数', aggregate: 'count' },
  { value: 'cost', label: '金额', aggregate: 'sum' },
  { value: 'token', label: '总 Token', aggregate: 'sum' },
  { value: 'token_in', label: '输入 Token', aggregate: 'sum' },
  { value: 'token_out', label: '输出 Token', aggregate: 'sum' },
  { value: 'ip', label: '不同 IP 数', aggregate: 'count_distinct' },
];

export const QUOTA_METRIC_OPTIONS: {
  value: QuotaMetricValue;
  label: string;
  scopes: QuotaScopeValue[];
}[] = [
  { value: 'request', label: '请求次数', scopes: ['key', 'ip'] },
  { value: 'cost', label: '金额', scopes: ['key', 'ip'] },
  { value: 'token', label: '总 Token', scopes: ['key', 'ip'] },
  { value: 'token_in', label: '输入 Token', scopes: ['key', 'ip'] },
  { value: 'token_out', label: '输出 Token', scopes: ['key', 'ip'] },
  { value: 'unique_ip', label: '不同 IP 数量', scopes: ['key'] },
];

export const QUOTA_SCOPE_LABELS: Record<string, string> = {
  key: 'Key 级',
  ip: 'Per-IP',
  model: '模型',
};

export const QUOTA_METRIC_LABELS: Record<string, string> = {
  request: '请求次数',
  cost: '金额',
  token: '总 Token',
  token_in: '输入 Token',
  token_out: '输出 Token',
  unique_ip: '不同 IP',
};
