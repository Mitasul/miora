import { memo, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { BarChart3, Globe, Key, Plus, RefreshCw, Wallet, X, Zap } from 'lucide-react';
import {
  DIMENSION_OPTIONS,
  DIMENSIONAL_MEASURE_OPTIONS,
  DimensionalMeasureValue,
  DimensionalQuotaRule,
  QUOTA_METRIC_LABELS,
  QUOTA_METRIC_OPTIONS,
  QuotaDimensionValue,
  QuotaMetricValue,
  QuotaScopeValue,
} from './types';
import {
  buildQuotaConfigKey,
  createDimensionalQuotaRule,
  fmtQuotaNumber,
  getQuotaResetText,
  getQuotaStatusKeyFromConfig,
  getQuotaWindowText,
  parseQuotaConfigKey,
  parseQuotaStatusKey,
} from './quotaUtils';

export const AdminQuotaEditorSection = memo(function AdminQuotaEditorSection({
  formApi,
  quotaStates,
  resettingQuotaKey,
  onResetQuotaStatus,
  formQuotaRules,
  setFormQuotaRules,
  formModelLimits,
  setFormModelLimits,
  formDimensionalRules,
  setFormDimensionalRules,
  inheritedField,
}: {
  formApi: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  quotaStates: Record<string, Record<string, any>>;
  resettingQuotaKey: string | null;
  onResetQuotaStatus: (statusKey: string, label: string) => void;
  formQuotaRules: { key: string; value: string }[];
  setFormQuotaRules: Dispatch<SetStateAction<{ key: string; value: string }[]>>;
  formModelLimits: { key: string; value: string }[];
  setFormModelLimits: Dispatch<SetStateAction<{ key: string; value: string }[]>>;
  formDimensionalRules: DimensionalQuotaRule[];
  setFormDimensionalRules: Dispatch<SetStateAction<DimensionalQuotaRule[]>>;
  inheritedField: (field: string, label: string, children: ReactNode) => ReactNode;
}) {
  const editStates = formApi ? quotaStates[formApi] || {} : {};

  const renderQuotaStatusBlock = (
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    status: any,
    metric: QuotaMetricValue,
    resetTarget?: { statusKey: string; label: string },
  ) => {
    if (!status) return null;
    const resetId = resetTarget ? `${formApi}:${resetTarget.statusKey}` : '';
    const isResetting = Boolean(resetTarget && resettingQuotaKey === resetId);
    return (
      <div className="space-y-1">
        <div className="flex items-center gap-2 w-full">
          <div className="h-1.5 flex-1 bg-muted rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full transition-all ${
                status.limit > 0 && status.remaining / status.limit < 0.1
                  ? 'bg-red-500'
                  : status.limit > 0 && status.remaining / status.limit < 0.3
                  ? 'bg-yellow-500'
                  : 'bg-emerald-500'
              }`}
              style={{
                width: `${status.limit > 0 ? Math.max(1, (status.remaining / status.limit) * 100) : 100}%`,
              }}
            />
          </div>
          <span className="text-[10px] text-muted-foreground font-mono whitespace-nowrap">
            {metric === 'cost'
              ? `$${Number(status.remaining).toFixed(2)}/$${Number(status.limit).toFixed(2)}`
              : `${fmtQuotaNumber(status.remaining)}/${fmtQuotaNumber(status.limit)}`}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] text-muted-foreground">
          {getQuotaWindowText(status) && <span>{getQuotaWindowText(status)}</span>}
          {getQuotaResetText(status) && <span>{getQuotaResetText(status)}</span>}
          {resetTarget && (
            <button
              type="button"
              disabled={isResetting}
              onClick={() => onResetQuotaStatus(resetTarget.statusKey, resetTarget.label)}
              className="inline-flex items-center gap-1 rounded border border-border px-1.5 py-0.5 text-[10px] text-muted-foreground hover:border-primary/50 hover:text-primary disabled:opacity-50"
              title="清零这条运行时额度"
            >
              <RefreshCw className={`w-3 h-3 ${isResetting ? 'animate-spin' : ''}`} />
              重置
            </button>
          )}
        </div>
      </div>
    );
  };

  const getQuotaRuleStatus = (configKey: string) => {
    const parsed = parseQuotaConfigKey(configKey);
    const exactKey = getQuotaStatusKeyFromConfig(configKey);
    if (editStates[exactKey]) return editStates[exactKey];
    return Object.entries(editStates).find(([statusKey]) => {
      const status = parseQuotaStatusKey(statusKey);
      return (
        status.scope === parsed.scope &&
        status.metric === parsed.metric &&
        status.qualifier === (parsed.scope === 'ip' ? 'default' : parsed.qualifier)
      );
    })?.[1];
  };

  const getModelLimitStatus = (modelKey: string) => {
    const model = modelKey.trim();
    if (!model) return null;
    const exactKey = `model:request:${model}`;
    if (editStates[exactKey]) return editStates[exactKey];
    return Object.entries(editStates).find(([statusKey]) => {
      const status = parseQuotaStatusKey(statusKey);
      return status.scope === 'model' && status.metric === 'request' && status.qualifier === model;
    })?.[1];
  };

  const quotaMetricCanRepeat = (scope: QuotaScopeValue, metric: QuotaMetricValue) => {
    return scope === 'key' && metric === 'cost';
  };

  const isQuotaMetricTaken = (scope: QuotaScopeValue, metric: QuotaMetricValue, excludeIndex?: number) => {
    if (quotaMetricCanRepeat(scope, metric)) return false;
    return formQuotaRules.some((rule, index) => {
      if (excludeIndex !== undefined && index === excludeIndex) return false;
      const parsed = parseQuotaConfigKey(rule.key);
      return parsed.scope === scope && parsed.metric === metric;
    });
  };

  const nextCostQualifier = () => {
    const existing = new Set(formQuotaRules.map(rule => rule.key));
    if (!existing.has('cost')) return 'default';
    if (!existing.has('cost:daily')) return 'daily';
    let index = 2;
    while (existing.has(`cost:rule${index}`)) index += 1;
    return `rule${index}`;
  };

  const buildNewQuotaRuleKey = (scope: QuotaScopeValue, metric: QuotaMetricValue) => {
    const qualifier = scope === 'key' && metric === 'cost' ? nextCostQualifier() : 'default';
    return buildQuotaConfigKey(scope, metric, qualifier);
  };

  const updateQuotaRuleKeyAt = (
    entryIndex: number,
    scope: QuotaScopeValue,
    metric: QuotaMetricValue,
    qualifier: string,
  ) => {
    setFormQuotaRules(prev => {
      const next = [...prev];
      next[entryIndex] = { ...next[entryIndex], key: buildQuotaConfigKey(scope, metric, qualifier) };
      return next;
    });
  };

  const updateQuotaRuleValueAt = (entryIndex: number, value: string) => {
    setFormQuotaRules(prev => {
      const next = [...prev];
      next[entryIndex] = { ...next[entryIndex], value };
      return next;
    });
  };

  const addQuotaRule = (scope: QuotaScopeValue, metric: QuotaMetricValue) => {
    if (isQuotaMetricTaken(scope, metric)) return;
    setFormQuotaRules(prev => [...prev, { key: buildNewQuotaRuleKey(scope, metric), value: '' }]);
  };

  const removeQuotaRuleAt = (entryIndex: number) => {
    setFormQuotaRules(prev => prev.filter((_, index) => index !== entryIndex));
  };

  const renderQuotaMetricPills = (
    scope: QuotaScopeValue,
    selectedMetric: QuotaMetricValue | null,
    onSelect: (metric: QuotaMetricValue) => void,
    excludeIndex?: number,
  ) => (
    <div className="flex flex-wrap gap-1.5">
      {QUOTA_METRIC_OPTIONS.filter(option => option.scopes.includes(scope)).map(option => {
        const disabled = isQuotaMetricTaken(scope, option.value, excludeIndex);
        const active = selectedMetric === option.value;
        return (
          <button
            key={option.value}
            type="button"
            disabled={disabled && !active}
            onClick={() => onSelect(option.value)}
            className={`rounded-full border px-2 py-1 text-[10px] font-medium transition-colors ${
              active
                ? 'border-primary bg-primary/10 text-primary'
                : disabled
                ? 'border-border bg-muted/40 text-muted-foreground/50 cursor-not-allowed'
                : 'border-border bg-background text-muted-foreground hover:text-foreground hover:border-primary/50'
            }`}
            title={disabled && !active ? '该 Metric 已存在' : option.label}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );

  const updateDimensionalRule = (ruleId: string, patch: Partial<DimensionalQuotaRule>) => {
    setFormDimensionalRules(prev => prev.map(rule => (rule.id === ruleId ? { ...rule, ...patch } : rule)));
  };

  const toggleRuleDimension = (rule: DimensionalQuotaRule, dimension: QuotaDimensionValue) => {
    if (rule.measure === 'ip' && dimension === 'ip') return;
    const groupBy = rule.group_by.includes(dimension)
      ? rule.group_by.filter(item => item !== dimension)
      : [...rule.group_by, dimension];
    updateDimensionalRule(rule.id, { group_by: groupBy });
  };

  const selectRuleMeasure = (rule: DimensionalQuotaRule, measure: DimensionalMeasureValue) => {
    const option = DIMENSIONAL_MEASURE_OPTIONS.find(item => item.value === measure)!;
    updateDimensionalRule(rule.id, {
      measure,
      aggregate: option.aggregate,
      group_by: measure === 'ip' ? rule.group_by.filter(dimension => dimension !== 'ip') : rule.group_by,
    });
  };

  const renderDimensionalRuleCard = () => (
    <div className="bg-card border border-primary/25 rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <BarChart3 className="w-4 h-4 text-primary" />
        <span className="text-sm font-semibold text-foreground">维度与度量规则</span>
        <span className="ml-auto text-[10px] text-muted-foreground">{formDimensionalRules.length} 条规则</span>
      </div>
      <div className="space-y-3">
        {formDimensionalRules.length === 0 ? (
          <p className="text-xs text-muted-foreground">暂无新规则。可以按 IP、模型或 IP × 模型分别建立额度。</p>
        ) : (
          formDimensionalRules.map(rule => {
            const statusKey = `rule:${rule.id}`;
            const status = editStates[statusKey];
            const metric = rule.measure === 'ip' ? 'unique_ip' : (rule.measure as QuotaMetricValue);
            const measureLabel =
              DIMENSIONAL_MEASURE_OPTIONS.find(option => option.value === rule.measure)?.label || rule.measure;
            return (
              <div key={rule.id} className="rounded-lg border border-border bg-muted/20 p-3 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[10px] text-muted-foreground mb-1.5">分组维度</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => updateDimensionalRule(rule.id, { group_by: [] })}
                        className={`rounded-full border px-2 py-1 text-[10px] ${
                          rule.group_by.length === 0
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-muted-foreground'
                        }`}
                      >
                        整个 Key
                      </button>
                      {DIMENSION_OPTIONS.map(option => {
                        const active = rule.group_by.includes(option.value);
                        const disabled = rule.measure === 'ip' && option.value === 'ip';
                        return (
                          <button
                            key={option.value}
                            type="button"
                            disabled={disabled}
                            onClick={() => toggleRuleDimension(rule, option.value)}
                            className={`rounded-full border px-2 py-1 text-[10px] ${
                              active
                                ? 'border-primary bg-primary/10 text-primary'
                                : disabled
                                ? 'border-border text-muted-foreground/40'
                                : 'border-border text-muted-foreground hover:border-primary/50'
                            }`}
                            title={disabled ? '不同 IP 数不能同时按 IP 分组' : option.label}
                          >
                            {option.label}
                          </button>
                        );
                      })}
                      {rule.group_by.length > 1 && (
                        <span className="text-[10px] text-primary">{rule.group_by.join(' × ')}</span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFormDimensionalRules(prev => prev.filter(item => item.id !== rule.id))}
                    className="text-muted-foreground hover:text-destructive"
                    title="删除规则"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div>
                  <div className="text-[10px] text-muted-foreground mb-1.5">度量</div>
                  <div className="flex flex-wrap gap-1.5">
                    {DIMENSIONAL_MEASURE_OPTIONS.map(option => (
                      <button
                        key={option.value}
                        type="button"
                        onClick={() => selectRuleMeasure(rule, option.value)}
                        className={`rounded-full border px-2 py-1 text-[10px] ${
                          rule.measure === option.value
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border text-muted-foreground hover:border-primary/50'
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <input
                    value={rule.where.model || ''}
                    onChange={event =>
                      updateDimensionalRule(rule.id, { where: { ...rule.where, model: event.target.value } })
                    }
                    placeholder="模型过滤，可选，如 gpt-5.6*"
                    className="bg-background border border-border px-2 py-1.5 rounded-lg text-xs font-mono text-foreground"
                  />
                  <input
                    value={rule.where.ip || ''}
                    onChange={event =>
                      updateDimensionalRule(rule.id, { where: { ...rule.where, ip: event.target.value } })
                    }
                    placeholder="IP/CIDR 过滤，可选"
                    className="bg-background border border-border px-2 py-1.5 rounded-lg text-xs font-mono text-foreground"
                  />
                  <input
                    value={rule.label || ''}
                    onChange={event => updateDimensionalRule(rule.id, { label: event.target.value })}
                    placeholder="规则名称，可选"
                    className="bg-background border border-border px-2 py-1.5 rounded-lg text-xs text-foreground"
                  />
                  <input
                    value={rule.limit}
                    onChange={event => updateDimensionalRule(rule.id, { limit: event.target.value })}
                    placeholder="例如 20/min 或 1M/day:fixed"
                    className="bg-background border border-border px-2 py-1.5 rounded-lg text-xs font-mono text-foreground"
                  />
                </div>
                <div className="text-[10px] text-muted-foreground">
                  聚合方式: <code className="bg-muted px-1 rounded">{rule.aggregate}</code>
                  {' · '}当前分桶: {rule.group_by.length ? rule.group_by.join(' × ') : 'Key'}
                </div>
                {renderQuotaStatusBlock(status, metric, { statusKey, label: rule.label || measureLabel })}
              </div>
            );
          })
        )}
      </div>
      <button
        type="button"
        onClick={() => setFormDimensionalRules(prev => [...prev, createDimensionalQuotaRule()])}
        className="mt-3 text-xs text-primary hover:text-primary/80 flex items-center gap-1"
      >
        <Plus className="w-3 h-3" /> 添加维度规则
      </button>
    </div>
  );

  const renderQuotaRuleCard = (scope: QuotaScopeValue, title: string, icon: ReactNode) => {
    const scopedRules = formQuotaRules
      .map((rule, entryIndex) => ({ rule, entryIndex, parsed: parseQuotaConfigKey(rule.key) }))
      .filter(item => item.parsed.scope === scope);

    return (
      <div className="bg-card border border-border rounded-xl p-4">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-muted-foreground">{icon}</span>
          <span className="text-sm font-semibold text-foreground">{title}</span>
          <span className="ml-auto text-[10px] text-muted-foreground">{scopedRules.length} 条规则</span>
        </div>
        <div className="space-y-2">
          {scopedRules.length === 0 ? (
            <p className="text-xs text-muted-foreground italic">暂无规则</p>
          ) : (
            scopedRules.map(({ rule, entryIndex, parsed }) => {
              const status = getQuotaRuleStatus(rule.key);
              const statusKey = getQuotaStatusKeyFromConfig(rule.key);
              const metricLabel = QUOTA_METRIC_LABELS[parsed.metric] || parsed.metric;
              return (
                <div key={entryIndex} className="rounded-lg border border-border bg-muted/20 p-2 space-y-1.5">
                  <div className="grid grid-cols-2 gap-2 items-center">
                    <div className="flex flex-wrap gap-1 min-w-0">
                      {renderQuotaMetricPills(
                        scope,
                        parsed.metric,
                        metric =>
                          updateQuotaRuleKeyAt(
                            entryIndex,
                            scope,
                            metric,
                            scope === 'key' && metric === 'cost' ? parsed.qualifier : 'default',
                          ),
                        entryIndex,
                      )}
                      {scope === 'key' && parsed.metric === 'cost' && (
                        <input
                          value={parsed.qualifier === 'default' ? '' : parsed.qualifier}
                          onChange={event =>
                            updateQuotaRuleKeyAt(entryIndex, scope, parsed.metric, event.target.value || 'default')
                          }
                          placeholder="标签"
                          className="w-14 bg-background border border-border px-1.5 py-0.5 rounded text-[10px] text-foreground"
                        />
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        value={rule.value}
                        onChange={event => updateQuotaRuleValueAt(entryIndex, event.target.value)}
                        placeholder="100/5h:fixed"
                        className="flex-1 min-w-0 bg-background border border-border px-2 py-1 rounded text-xs font-mono text-foreground"
                      />
                      <button
                        type="button"
                        onClick={() => removeQuotaRuleAt(entryIndex)}
                        className="text-muted-foreground hover:text-destructive transition-colors flex-shrink-0"
                        title="删除规则"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                  {renderQuotaStatusBlock(status, parsed.metric, { statusKey, label: `${title} ${metricLabel}` })}
                </div>
              );
            })
          )}
        </div>
        <div className="mt-3 border-t border-border pt-3">
          <div className="mb-1 text-[10px] text-muted-foreground">+ 添加 {title} 规则</div>
          {renderQuotaMetricPills(scope, null, metric => addQuotaRule(scope, metric))}
        </div>
      </div>
    );
  };

  const renderModelLimitCard = () => (
    <div className="bg-card border border-border rounded-xl p-4">
      <div className="flex items-center gap-2 mb-3">
        <Zap className="w-4 h-4 text-muted-foreground" />
        <span className="text-sm font-semibold text-foreground">模型限速</span>
        <span className="ml-auto text-[10px] text-muted-foreground">{formModelLimits.length} 条规则</span>
      </div>
      <div className="space-y-2">
        {formModelLimits.length === 0 ? (
          <p className="text-xs text-muted-foreground italic">暂无规则</p>
        ) : (
          formModelLimits.map((rule, index) => {
            const status = getModelLimitStatus(rule.key);
            const modelKey = rule.key.trim();
            const statusKey = modelKey ? `model:request:${modelKey}` : '';
            return (
              <div key={index} className="rounded-lg border border-border bg-muted/20 p-2 space-y-2">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                  <input
                    value={rule.key}
                    onChange={event => {
                      const next = [...formModelLimits];
                      next[index] = { ...next[index], key: event.target.value };
                      setFormModelLimits(next);
                    }}
                    placeholder="模型名，如 claude-opus-4"
                    className="flex-1 bg-background border border-border px-2 py-1.5 rounded-lg text-xs font-mono text-foreground"
                  />
                  <input
                    value={rule.value}
                    onChange={event => {
                      const next = [...formModelLimits];
                      next[index] = { ...next[index], value: event.target.value };
                      setFormModelLimits(next);
                    }}
                    placeholder="10/5h:fixed"
                    className="w-full sm:w-36 bg-background border border-border px-2 py-1.5 rounded-lg text-xs font-mono text-foreground"
                  />
                  <button
                    type="button"
                    onClick={() => setFormModelLimits(formModelLimits.filter((_, i) => i !== index))}
                    className="self-end sm:self-auto text-muted-foreground hover:text-destructive transition-colors"
                    title="删除模型限速"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                {statusKey && renderQuotaStatusBlock(status, 'request', { statusKey, label: `模型限速 ${modelKey}` })}
              </div>
            );
          })
        )}
      </div>
      <button
        type="button"
        onClick={() => setFormModelLimits([...formModelLimits, { key: '', value: '' }])}
        className="mt-3 text-xs text-primary hover:text-primary/80 flex items-center gap-1"
      >
        <Plus className="w-3 h-3" /> 添加模型
      </button>
    </div>
  );

  return (
    <section className="space-y-4">
      <div className="text-sm font-semibold text-foreground border-b border-border pb-2 flex items-center gap-2">
        <Wallet className="w-4 h-4 text-emerald-500" /> 配额 (Quota)
      </div>
      <div className="space-y-3">
        {inheritedField('preferences.quota_rules', '配额规则', renderDimensionalRuleCard())}
        {inheritedField(
          'preferences.quota',
          '兼容配额规则',
          <details className="rounded-xl border border-border bg-muted/10 p-3">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground">兼容旧配额规则</summary>
            <div className="mt-3 space-y-3">
              {renderQuotaRuleCard('key', '兼容 Key 级规则', <Key className="w-4 h-4" />)}
              {renderQuotaRuleCard('ip', '兼容 Per-IP 规则', <Globe className="w-4 h-4" />)}
              {renderModelLimitCard()}
            </div>
          </details>,
        )}
        <div className="text-[10px] text-muted-foreground space-y-0.5">
          <div>
            格式: <code className="bg-muted px-1 rounded">数量/时间</code>，可选{' '}
            <code className="bg-muted px-1 rounded">:fixed</code> 后缀。支持{' '}
            <code className="bg-muted px-1 rounded">K</code> <code className="bg-muted px-1 rounded">M</code> 缩写。
          </div>
          <div>新规则将分组维度与度量分开；IP 和模型可以同时选择。兼容规则继续支持旧 preferences.quota 配置。</div>
        </div>
      </div>
    </section>
  );
});
