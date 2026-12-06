import {
  DIMENSIONAL_MEASURE_OPTIONS,
  DimensionalMeasureValue,
  DimensionalQuotaRule,
  QUOTA_METRIC_LABELS,
  QUOTA_SCOPE_LABELS,
  QuotaDimensionValue,
  QuotaDisplayGroup,
  QuotaDisplayItem,
  QuotaMetricValue,
  QuotaScopeValue,
} from './types';

export function createDimensionalQuotaRule(): DimensionalQuotaRule {
  return {
    id: `qr_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    group_by: [],
    where: {},
    measure: 'request',
    aggregate: 'count',
    limit: '',
  };
}

export function normalizeDimensionalQuotaRules(value: unknown): DimensionalQuotaRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((raw, index) => {
    if (!raw || typeof raw !== 'object') return [];
    const item = raw as Record<string, unknown>;
    const measure = DIMENSIONAL_MEASURE_OPTIONS.some(option => option.value === item.measure)
      ? (item.measure as DimensionalMeasureValue)
      : 'request';
    const measureInfo = DIMENSIONAL_MEASURE_OPTIONS.find(option => option.value === measure)!;
    const groupBy = Array.isArray(item.group_by)
      ? item.group_by.filter((dimension): dimension is QuotaDimensionValue => dimension === 'ip' || dimension === 'model')
      : [];
    const whereSource = item.where && typeof item.where === 'object' ? (item.where as Record<string, unknown>) : {};
    const where: Partial<Record<QuotaDimensionValue, string>> = {};
    if (typeof whereSource.ip === 'string' && whereSource.ip.trim()) where.ip = whereSource.ip.trim();
    if (typeof whereSource.model === 'string' && whereSource.model.trim()) where.model = whereSource.model.trim();
    return [{
      id: typeof item.id === 'string' && item.id.trim() ? item.id.trim() : `qr_imported_${index}`,
      group_by: [...new Set(groupBy)].filter(dimension => !(measure === 'ip' && dimension === 'ip')),
      where,
      measure,
      aggregate: measureInfo.aggregate,
      limit: typeof item.limit === 'string' ? item.limit : '',
      label: typeof item.label === 'string' ? item.label : undefined,
    }];
  });
}

export function parseQuotaConfigKey(key: string): {
  scope: QuotaScopeValue;
  metric: QuotaMetricValue;
  qualifier: string;
} {
  const raw = (key || '').trim();
  if (raw === 'ip:max') return { scope: 'key', metric: 'unique_ip', qualifier: 'default' };
  if (raw.startsWith('ip:')) {
    const metric = raw.slice(3) === 'rate' ? 'request' : raw.slice(3);
    return { scope: 'ip', metric: (metric || 'request') as QuotaMetricValue, qualifier: 'default' };
  }
  if (raw === 'default' || raw === 'request' || raw === '') {
    return { scope: 'key', metric: 'request', qualifier: 'default' };
  }
  const [metric, qualifier] = raw.split(':', 2);
  if (['cost', 'token', 'token_in', 'token_out'].includes(metric)) {
    return { scope: 'key', metric: metric as QuotaMetricValue, qualifier: qualifier || 'default' };
  }
  return { scope: 'key', metric: 'request', qualifier: raw || 'default' };
}

export function buildQuotaConfigKey(
  scope: QuotaScopeValue,
  metric: QuotaMetricValue,
  qualifier = 'default',
): string {
  const q = (qualifier || 'default').trim() || 'default';
  if (metric === 'unique_ip') return 'ip:max';
  if (scope === 'ip') return `ip:${metric}`;
  if (metric === 'request') return q === 'default' ? 'request' : q;
  return q === 'default' ? metric : `${metric}:${q}`;
}

export function parseQuotaStatusKey(key: string): {
  scope: string;
  metric: string;
  qualifier: string;
} {
  const parts = key.split(':');
  if (parts.length >= 3 && ['key', 'ip', 'model'].includes(parts[0])) {
    return { scope: parts[0], metric: parts[1], qualifier: parts.slice(2).join(':') || 'default' };
  }
  if (key.startsWith('ip_max:')) return { scope: 'key', metric: 'unique_ip', qualifier: 'default' };
  if (key.startsWith('ip_rate:')) return { scope: 'ip', metric: 'request', qualifier: 'default' };
  const [metric, qualifier] = key.split(':', 2);
  return { scope: 'key', metric: metric || 'request', qualifier: qualifier || 'default' };
}

export function getQuotaStatusKeyFromConfig(key: string): string {
  const parsed = parseQuotaConfigKey(key);
  const metric = parsed.metric === 'unique_ip' ? 'unique_ip' : parsed.metric;
  return `${parsed.scope}:${metric}:${parsed.scope === 'ip' ? 'default' : parsed.qualifier}`;
}

export const parseIpBlacklistText = (text: string): string[] => {
  return [...new Set(text.split(/[\n,]+/).map(s => s.trim()).filter(Boolean))];
};

export const formatIpBlacklistText = (items: unknown): string => {
  if (Array.isArray(items)) return items.map(item => String(item).trim()).filter(Boolean).join('\n');
  if (typeof items === 'string') return items.trim();
  return '';
};

export const fmtQuotaNumber = (n: number): string =>
  n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${Math.round(n)}`;

export const formatQuotaResetTime = (value: unknown): string => {
  const timestamp = Number(value);
  if (!Number.isFinite(timestamp) || timestamp <= 0) return '';
  const date = new Date(timestamp > 1e12 ? timestamp : timestamp * 1000);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-CN', {
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const getQuotaWindowText = (status: any): string => {
  if (!status) return '';
  if (String(status.period) === 'inf') return '永久额度';
  if (status.window === 'fixed') return '固定窗口';
  if (status.window === 'sliding') return '滑动窗口';
  return '';
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const getQuotaResetText = (status: any): string => {
  if (!status || status.window !== 'fixed' || String(status.period) === 'inf') return '';
  const resetAt = formatQuotaResetTime(status.reset_at);
  return resetAt ? `刷新: ${resetAt}` : '刷新: 首次使用后计算';
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function buildQuotaDisplayInfo(qs?: Record<string, any>): {
  text: string;
  items: QuotaDisplayItem[];
  groups: QuotaDisplayGroup[];
  percent?: number;
} {
  if (!qs || Object.keys(qs).length === 0) {
    return { text: '无配额', items: [], groups: [] };
  }

  const scopeOrder: Record<string, number> = { key: 0, ip: 1, model: 2 };
  const metricOrder: Record<string, number> = {
    cost: 0,
    request: 1,
    token_out: 2,
    token_in: 3,
    token: 4,
    unique_ip: 5,
  };
  const items: QuotaDisplayItem[] = [];
  for (const [statusKey, value] of Object.entries(qs)) {
    if (!value || typeof value !== 'object') continue;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const val = value as any;
    const isDimensional = statusKey.startsWith('rule:') && Array.isArray(val.group_by);
    const parsed = isDimensional
      ? {
          scope: (val.group_by as string[]).join('+') || 'key',
          metric: val.measure === 'ip' ? 'unique_ip' : String(val.measure || 'request'),
          qualifier: String(val.label || 'default'),
        }
      : parseQuotaStatusKey(statusKey);
    const current = Number(val.current || 0);
    const limit = Number(val.limit || 0);
    const remainingRaw = val.remaining;
    const remaining = Number(remainingRaw !== undefined ? remainingRaw : Math.max(0, limit - current));
    const groupLabel = isDimensional
      ? (val.group_by as string[]).length > 0
        ? `按 ${(val.group_by as string[]).map(dimension => QUOTA_SCOPE_LABELS[dimension] || dimension).join(' × ')}`
        : 'Key 级'
      : QUOTA_SCOPE_LABELS[parsed.scope] || parsed.scope;
    const metricLabel = QUOTA_METRIC_LABELS[parsed.metric] || parsed.metric;
    const qualifierLabel = parsed.qualifier && parsed.qualifier !== 'default' ? ` · ${parsed.qualifier}` : '';
    items.push({
      label: `${metricLabel}${qualifierLabel}`,
      current,
      limit,
      remaining,
      scope: parsed.scope,
      metric: parsed.metric,
      qualifier: parsed.qualifier,
      groupLabel,
    });
  }

  items.sort(
    (a, b) =>
      (scopeOrder[a.scope] ?? 99) - (scopeOrder[b.scope] ?? 99) ||
      (metricOrder[a.metric] ?? 99) - (metricOrder[b.metric] ?? 99),
  );
  const groups = items.reduce<QuotaDisplayGroup[]>((acc, item) => {
    let group = acc.find(g => g.label === item.groupLabel);
    if (!group) {
      group = { label: item.groupLabel, items: [] };
      acc.push(group);
    }
    group.items.push(item);
    return acc;
  }, []);

  let percent: number | undefined;
  const pcts = items
    .filter(i => i.limit > 0)
    .map(i => Math.max(0, (i.remaining / i.limit) * 100));
  if (pcts.length > 0) percent = Math.min(...pcts);

  const keyCost = items.find(i => i.scope === 'key' && i.metric === 'cost') || items.find(i => i.metric === 'cost');
  const keyReq = items.find(i => i.scope === 'key' && i.metric === 'request') || items.find(i => i.metric === 'request');
  const tokenOut = items.find(i => i.scope === 'key' && i.metric === 'token_out') || items.find(i => i.metric === 'token_out');
  const tokenIn = items.find(i => i.scope === 'key' && i.metric === 'token_in') || items.find(i => i.metric === 'token_in');
  const tokenItem = items.find(i => i.scope === 'key' && i.metric === 'token') || items.find(i => i.metric === 'token');
  const uniqueIp = items.find(i => i.metric === 'unique_ip');

  if (keyCost) return { text: `$${keyCost.remaining.toFixed(2)}`, items, groups, percent };
  if (keyReq) return { text: `${fmtQuotaNumber(keyReq.remaining)}/${fmtQuotaNumber(keyReq.limit)} 次`, items, groups, percent };
  if (tokenOut) return { text: `${fmtQuotaNumber(tokenOut.remaining)}/${fmtQuotaNumber(tokenOut.limit)} out`, items, groups, percent };
  if (tokenIn) return { text: `${fmtQuotaNumber(tokenIn.remaining)}/${fmtQuotaNumber(tokenIn.limit)} in`, items, groups, percent };
  if (tokenItem) return { text: `${fmtQuotaNumber(tokenItem.remaining)}/${fmtQuotaNumber(tokenItem.limit)} tok`, items, groups, percent };
  if (uniqueIp) return { text: `${Math.round(uniqueIp.current)}/${Math.round(uniqueIp.limit)} IP`, items, groups, percent };

  return { text: '已配置', items, groups, percent };
}
