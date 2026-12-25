import { Suspense, lazy, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useAuthStore } from '../store/authStore';
import { apiFetch } from '../lib/api';
import {
  inheritedKeyValue,
  keyTreeRows,
  ownKeyFields,
  retainKeyOverrides,
  splitKeyQuota,
} from '../lib/keyHierarchy.mjs';
import { type EnabledPluginValue } from '../lib/pluginEntries';
import { toastError, toastSuccess, toastWarning } from '../components/Toast';
import {
  ArrowRight,
  Ban,
  Brain,
  CheckCircle2,
  Download,
  Folder,
  Key,
  PackageCheck,
  Plus,
  Puzzle,
  RefreshCw,
  Save,
  ShieldCheck,
  Smartphone,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { InheritedKeyField } from '../components/InheritedKeyField';
import { InterceptorSheet } from '../components/InterceptorSheet';
import { ApiKeyData, ApiKeyState, DimensionalQuotaRule, KeyTreeRow } from './admin/types';
import {
  formatIpBlacklistText,
  normalizeDimensionalQuotaRules,
  parseIpBlacklistText,
} from './admin/quotaUtils';
import {
  DetailPanel,
  PluginAddDropdown,
  PluginCard,
  buildEnabledPluginValue,
  parseEnabledPlugin,
} from './admin/KeyPipelineWidgets';
import { AdminQuotaEditorSection } from './admin/AdminQuotaEditorSection';
import { AdminKeyListSection } from './admin/AdminKeyListSection';
import {
  KeyPeriodUsage,
  KeySortDir,
  KeySortField,
  KeyUsageMap,
  sha256Hex16,
} from './admin/keyUsage';
import {
  AddCreditsDialog,
  BranchUsageSheet,
  FetchModelsDialog,
} from './admin/AdminDialogs';

const LazyKeyAnalyticsSheet = lazy(() =>
  import('../components/KeyAnalyticsSheet').then(m => ({ default: m.KeyAnalyticsSheet }))
);

const STANDARD_FIELDS = new Set([
  'groups',
  'model',
  'ip_blacklist',
  'preferences.quota',
  'preferences.quota_rules',
  'preferences.enabled_plugins',
  'preferences.excluded_channels',
  'preferences.excluded_models',
]);

export default function Admin() {
  const { token } = useAuthStore();
  const [keys, setKeys] = useState<ApiKeyData[]>([]);
  const [effectiveKeys, setEffectiveKeys] = useState<Record<string, ApiKeyData>>({});
  const [collapsedKeys, setCollapsedKeys] = useState<Set<string>>(new Set());
  const [formParentId, setFormParentId] = useState('');
  const [overrideFields, setOverrideFields] = useState<Set<string>>(new Set());
  const [overrideDrafts, setOverrideDrafts] = useState<Record<string, string>>({});
  const treeRows = useMemo(() => keyTreeRows(keys, collapsedKeys) as KeyTreeRow[], [keys, collapsedKeys]);
  const [keyStates, setKeyStates] = useState<Record<string, ApiKeyState>>({});
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [quotaStates, setQuotaStates] = useState<Record<string, Record<string, any>>>({});
  const [loading, setLoading] = useState(true);
  const [analyticsKey, setAnalyticsKey] = useState<{ api: string; name?: string } | null>(null);
  const [analyticsOpen, setAnalyticsOpen] = useState(false);
  const [analyticsMounted, setAnalyticsMounted] = useState(false);
  const [branchUsageKey, setBranchUsageKey] = useState<ApiKeyData | null>(null);
const [keyUsageMap, setKeyUsageMap] = useState<KeyUsageMap>({});
const [searchQuery, setSearchQuery] = useState('');
const [filterGroup, setFilterGroup] = useState('');
const [filterStatus, setFilterStatus] = useState<'' | 'enabled' | 'disabled'>('');
const [sortField, setSortField] = useState<KeySortField>('default');
const [sortDir, setSortDir] = useState<KeySortDir>('desc');

  // Edit Sheet
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [editingIndex, setEditingIndex] = useState<number | null>(null);

  // Form State
  const [formApi, setFormApi] = useState('');
  const [formName, setFormName] = useState('');
  const [formRole, setFormRole] = useState('');
  const [formGroups, setFormGroups] = useState<string[]>(['default']);
  const [formModels, setFormModels] = useState<string[]>([]);
  const [formQuotaRules, setFormQuotaRules] = useState<{ key: string; value: string }[]>([]);
  const [formModelLimits, setFormModelLimits] = useState<{ key: string; value: string }[]>([]);
  const [formDimensionalRules, setFormDimensionalRules] = useState<DimensionalQuotaRule[]>([]);
  const [formExcludedChannels, setFormExcludedChannels] = useState<string[]>([]);
  const [formExcludedModels, setFormExcludedModels] = useState<string[]>([]);
  const [formIpBlacklistText, setFormIpBlacklistText] = useState('');
const [formRemark, setFormRemark] = useState('');
  const [formEnabledPlugins, setFormEnabledPlugins] = useState<EnabledPluginValue[]>([]);
  const [formBasePreferences, setFormBasePreferences] = useState<Record<string, unknown>>({});
  const [formPluginPreferenceOverrides, setFormPluginPreferenceOverrides] = useState<Record<string, unknown>>({});
  const [formPluginPreferenceDeletes, setFormPluginPreferenceDeletes] = useState<string[]>([]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const [allPlugins, setAllPlugins] = useState<any[]>([]);
  const [activeKeyNode, setActiveKeyNode] = useState<string | null>(null);
  const [openAddMenu, setOpenAddMenu] = useState<string | null>(null);
  const [showPluginSheet, setShowPluginSheet] = useState(false);
  const [resettingQuotaKey, setResettingQuotaKey] = useState<string | null>(null);

  // Input states
  const [groupInput, setGroupInput] = useState('');
  const [modelInput, setModelInput] = useState('');
  const [excludedChannelInput, setExcludedChannelInput] = useState('');
  const [excludedModelInput, setExcludedModelInput] = useState('');

  // Credits Dialog
  const [isCreditsOpen, setIsCreditsOpen] = useState(false);
  const [creditsAmount, setCreditsAmount] = useState('');
  const [creditsTargetKey, setCreditsTargetKey] = useState('');

  // Fetch Models Dialog
  const [isFetchModelsOpen, setIsFetchModelsOpen] = useState(false);
  const [fetchedModels, setFetchedModels] = useState<string[]>([]);
  const [selectedModels, setSelectedModels] = useState<Set<string>>(new Set());
  const [modelSearchQuery, setModelSearchQuery] = useState('');
  const [fetchingModels, setFetchingModels] = useState(false);

  const validateIpBlacklistEntries = (entries: string[]): boolean => {
    const invalid = entries.find(entry => /\s|,/.test(entry) || entry.startsWith('/') || entry.endsWith('/'));
    if (invalid) {
      toastWarning(`IP 黑名单条目格式不正确：${invalid}`);
      return false;
    }
    return true;
  };

  const fetchData = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    try {
      const headers = { Authorization: `Bearer ${token}` };
      const [configRes, statesRes, pluginsRes] = await Promise.all([
        apiFetch('/v1/api_config', { headers }),
        apiFetch('/v1/api_keys_states', { headers }),
        apiFetch('/v1/plugins/interceptors', { headers }).catch(() => null),
      ]);

      if (configRes.ok) {
        const config = await configRes.json();
        const apiConfig = config.api_config || config;
        setKeys(apiConfig.api_keys || []);
        setEffectiveKeys(config.effective_keys || {});
      }
      if (statesRes.ok) {
        const states = await statesRes.json();
        setKeyStates(states.api_keys_states || {});
        setQuotaStates(states.quota_states || {});
      }
      if (pluginsRes?.ok) {
        const pd = await pluginsRes.json();
        setAllPlugins(
          Array.isArray(pd.interceptor_plugins)
            ? pd.interceptor_plugins
            : Array.isArray(pd.plugins)
            ? pd.plugins
            : Array.isArray(pd)
            ? pd
            : [],
        );
      }

      // 异步非阻塞拉取各 Key 今日与近 30 天用量快照（key_hash 关联，纯前端 sha256 前 16 hex）
      const tzOffset = -new Date().getTimezoneOffset();
      Promise.all([
        apiFetch(`/v1/stats/dashboard_overview?range_key=today&tz_offset_minutes=${tzOffset}&recent_limit=10&include_heatmap=false`, { headers }).catch(() => null),
        apiFetch(`/v1/stats/dashboard_overview?range_key=30d&tz_offset_minutes=${tzOffset}&recent_limit=10&include_heatmap=false`, { headers }).catch(() => null),
      ]).then(async ([todayRes, d30Res]) => {
        const nextUsage: KeyUsageMap = {};
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const parseRows = (rows: any[], period: 'today' | 'days30') => {
          for (const row of rows || []) {
            const kh = String(row?.key_hash || '').trim().toLowerCase();
            if (!kh) continue;
            if (!nextUsage[kh]) nextUsage[kh] = {};
            const entry: KeyPeriodUsage = {
              requests: Number(row.requests || 0),
              totalTokens: Number(row.total_tokens || 0),
              costUsd: Number(row.cost_usd || 0),
              successRate: Number(row.success_rate ?? 0),
              lastUsed: row.last_used || null,
            };
            nextUsage[kh][period] = entry;
          }
        };
        if (todayRes?.ok) {
          const td = await todayRes.json().catch(() => null);
          if (td?.key_breakdown) parseRows(td.key_breakdown, 'today');
        }
        if (d30Res?.ok) {
          const d30 = await d30Res.json().catch(() => null);
          if (d30?.key_breakdown) parseRows(d30.key_breakdown, 'days30');
        }
        setKeyUsageMap(nextUsage);
      }).catch(() => {});
    } catch (err) {
      console.error('Failed to load API keys:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  const refreshQuotaStates = useCallback(async () => {
    if (!token) return;
    const res = await apiFetch('/v1/api_keys_states', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return;
    const data = await res.json();
    setQuotaStates(data.quota_states || {});
  }, [token]);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  useEffect(() => {
    if (!openAddMenu) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      if (!target?.closest('[data-plugin-add-menu]')) setOpenAddMenu(null);
    };
    document.addEventListener('mousedown', closeOnOutsideClick);
    return () => document.removeEventListener('mousedown', closeOnOutsideClick);
  }, [openAddMenu]);

  const currentKeyPluginPreferences = useMemo(() => {
    const merged: Record<string, unknown> = { ...formBasePreferences, ...formPluginPreferenceOverrides };
    formPluginPreferenceDeletes.forEach(key => {
      delete merged[key];
    });
    return merged;
  }, [formBasePreferences, formPluginPreferenceDeletes, formPluginPreferenceOverrides]);

  const handleKeyPluginSheetUpdate = (payload: {
    enabled_plugins: EnabledPluginValue[];
    preferences_patch: Record<string, unknown>;
    preferences_delete: string[];
  }) => {
    setFormEnabledPlugins(payload.enabled_plugins);
    const patchedKeys = Object.keys(payload.preferences_patch || {});
    setOverrideFields(previous => {
      const next = new Set(previous);
      patchedKeys.forEach(key => next.add(`preferences.${key}`));
      (payload.preferences_delete || []).forEach(key => next.delete(`preferences.${key}`));
      return next;
    });
    setOverrideDrafts(previous => {
      const next = { ...previous };
      [...patchedKeys, ...(payload.preferences_delete || [])].forEach(key => delete next[`preferences.${key}`]);
      return next;
    });
    setFormPluginPreferenceOverrides(prev => {
      const next = { ...prev, ...(payload.preferences_patch || {}) };
      (payload.preferences_delete || []).forEach(key => {
        delete next[key];
      });
      return next;
    });
    setFormPluginPreferenceDeletes(prev => {
      const next = new Set(prev.filter(key => !patchedKeys.includes(key)));
      (payload.preferences_delete || []).forEach(key => {
        if (!patchedKeys.includes(key)) next.add(key);
      });
      return Array.from(next);
    });
  };

  const handleEditSheetOpenChange = (open: boolean) => {
    setIsSheetOpen(open);
    if (!open) {
      setShowPluginSheet(false);
      setOpenAddMenu(null);
      setActiveKeyNode(null);
    }
  };

  const openSheet = useCallback(
    (index: number | null = null, copyFrom: ApiKeyData | null = null, parentId = '') => {
      setEditingIndex(index);
      setGroupInput('');
      setModelInput('');
      setExcludedChannelInput('');
      setExcludedModelInput('');
      setOpenAddMenu(null);
      setActiveKeyNode(null);
      setShowPluginSheet(false);
      setFormPluginPreferenceOverrides({});
      setFormPluginPreferenceDeletes([]);

      let source: ApiKeyData | null = null;
      if (copyFrom) {
        source = JSON.parse(JSON.stringify(copyFrom));
        source!.api = '';
        source!.name = `${source!.name || 'Key'}_Copy`;
        delete source!.id;
      } else if (index !== null) {
        source = keys[index];
      }

      setFormParentId(parentId || source?.parent_id || '');
      const sourceFields = ownKeyFields(source);
      if (
        source?.preferences?.quota === undefined &&
        (source?.preferences?.credits !== undefined || source?.preferences?.rate_limit !== undefined)
      ) {
        sourceFields.add('preferences.quota');
      }
      setOverrideFields(sourceFields);
      setOverrideDrafts({});

      const basePreferences =
        source?.preferences && typeof source.preferences === 'object' ? { ...source.preferences } : {};
      setFormBasePreferences(basePreferences);

      if (source) {
        setFormApi(source.api || '');
        setFormName(source.name || source.preferences?.name || '');
        setFormRole(source.role || '');

        let groups: string[] = ['default'];
        if (Array.isArray(source.groups)) {
          groups = source.groups;
        } else if (typeof source.group === 'string' && source.group.trim()) {
          groups = [source.group.trim()];
        } else if (source.preferences?.group) {
          groups = [source.preferences.group];
        }
        setFormGroups(groups);

        setFormModels(Array.isArray(source.model) ? [...source.model] : ['all']);
        const quota = source.preferences?.quota;
        const rateLimitLegacy = source.preferences?.rate_limit;
        const creditsLegacy = source.preferences?.credits;

        const QUOTA_KEYS = new Set([
          'default',
          'request',
          'cost',
          'token',
          'token_in',
          'token_out',
          'ip:max',
          'ip:rate',
          'ip:request',
          'ip:cost',
          'ip:token',
          'ip:token_in',
          'ip:token_out',
        ]);
        const quotaRules: { key: string; value: string }[] = [];
        const modelLimits: { key: string; value: string }[] = [];
        if (quota && typeof quota === 'object') {
          Object.entries(quota).forEach(([k, v]) => {
            if (typeof v === 'string') {
              const isQuota =
                QUOTA_KEYS.has(k) ||
                k.startsWith('cost:') ||
                k.startsWith('token:') ||
                k.startsWith('token_in:') ||
                k.startsWith('token_out:');
              if (isQuota) {
                quotaRules.push({ key: k, value: v });
              } else {
                modelLimits.push({ key: k, value: v });
              }
            }
          });
        } else {
          if (typeof rateLimitLegacy === 'string') {
            quotaRules.push({ key: 'default', value: rateLimitLegacy });
          } else if (typeof rateLimitLegacy === 'object' && rateLimitLegacy) {
            Object.entries(rateLimitLegacy).forEach(([k, v]) => {
              if (typeof v === 'string') {
                if (k === 'default') {
                  quotaRules.push({ key: k, value: v });
                } else {
                  modelLimits.push({ key: k, value: v });
                }
              }
            });
          }
          if (creditsLegacy !== undefined && creditsLegacy !== null && creditsLegacy >= 0) {
            quotaRules.push({ key: 'cost', value: `${creditsLegacy}/inf` });
          }
        }
        setFormQuotaRules(quotaRules);
        setFormModelLimits(modelLimits);
        setFormDimensionalRules(normalizeDimensionalQuotaRules(source.preferences?.quota_rules));

        const ec = source.preferences?.excluded_channels;
        setFormExcludedChannels(
          Array.isArray(ec)
            ? [...ec]
            : typeof ec === 'string' && ec.trim()
            ? ec.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [],
        );
        const em = source.preferences?.excluded_models;
        setFormExcludedModels(
          Array.isArray(em)
            ? [...em]
            : typeof em === 'string' && em.trim()
            ? em.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [],
        );
        setFormIpBlacklistText(formatIpBlacklistText(source.ip_blacklist));
        setFormRemark(typeof source.preferences?.remark === 'string' ? source.preferences.remark : '');
        setFormEnabledPlugins(
          Array.isArray(source.preferences?.enabled_plugins) ? [...source.preferences.enabled_plugins] : [],
        );
      } else {
        setFormApi('');
        setFormName('');
        setFormRole('');
        setFormGroups(['default']);
        setFormModels(['all']);
        setFormQuotaRules([]);
        setFormModelLimits([]);
        setFormDimensionalRules([]);
        setFormExcludedChannels([]);
        setFormExcludedModels([]);
        setFormIpBlacklistText('');
        setFormRemark('');
        setFormEnabledPlugins([]);
        setFormBasePreferences({});
      }

      setIsSheetOpen(true);
      refreshQuotaStates().catch(() => {});
    },
    [keys, refreshQuotaStates],
  );

  const generateKey = async () => {
    try {
      const res = await apiFetch('/v1/generate-api-key', {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.api_key) {
        setFormApi(data.api_key);
      }
    } catch {
      toastError('生成密钥失败');
    }
  };

  const addGroup = () => {
    const val = groupInput.trim();
    if (val && !formGroups.includes(val)) {
      setFormGroups([...formGroups, val]);
    }
    setGroupInput('');
  };

  const removeGroup = (g: string) => {
    setFormGroups(formGroups.filter(x => x !== g));
  };

  const addModelsFromInput = () => {
    const parts = modelInput.split(/[,\s]+/).map(s => s.trim()).filter(Boolean);
    if (parts.length > 0) {
      setFormModels([...new Set([...formModels, ...parts])]);
    }
    setModelInput('');
  };

  const removeModel = (m: string) => {
    setFormModels(formModels.filter(x => x !== m));
  };

  const clearAllModels = () => {
    if (formModels.length === 0) return;
    if (confirm('确定要清空所有模型规则吗？')) {
      setFormModels([]);
    }
  };

  const openFetchModelsDialog = async () => {
    const groups =
      formParentId && !overrideFields.has('groups') ? effectiveKeys[formParentId]?.groups ?? ['default'] : formGroups;
    if (!groups.length) {
      toastWarning('当前没有授权分组');
      return;
    }
    setFetchingModels(true);
    setModelSearchQuery('');

    try {
      const res = await apiFetch('/v1/channels/models_by_groups', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ groups }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        toastError(err, '获取模型失败');
        return;
      }

      const data = await res.json();
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const models = (data.models || []).map((m: any) => m.id || m).filter(Boolean);

      if (models.length === 0) {
        toastError('当前分组下没有可用模型');
        return;
      }

      setFetchedModels(models);
      const existing = new Set(formModels);
      setSelectedModels(new Set(models.filter((m: string) => existing.has(m))));
      setIsFetchModelsOpen(true);
    } catch {
      toastError('获取模型失败');
    } finally {
      setFetchingModels(false);
    }
  };

  const filteredFetchedModels = useMemo(() => {
    const q = modelSearchQuery.toLowerCase();
    return fetchedModels.filter(m => !q || m.toLowerCase().includes(q));
  }, [fetchedModels, modelSearchQuery]);

  const toggleModelSelect = useCallback((model: string) => {
    setSelectedModels(prev => {
      const next = new Set(prev);
      if (next.has(model)) next.delete(model);
      else next.add(model);
      return next;
    });
  }, []);

  const selectAllVisible = useCallback(() => {
    setSelectedModels(new Set(filteredFetchedModels));
  }, [filteredFetchedModels]);

  const deselectAllVisible = useCallback(() => {
    setSelectedModels(prev => {
      const next = new Set(prev);
      filteredFetchedModels.forEach(m => next.delete(m));
      return next;
    });
  }, [filteredFetchedModels]);

  const confirmFetchModels = useCallback(() => {
    setFormModels(prev => {
      const existingSet = new Set(prev);
      selectedModels.forEach(m => existingSet.add(m));
      return Array.from(existingSet);
    });
    setIsFetchModelsOpen(false);
  }, [selectedModels]);

  const handleSave = async () => {
    if (!formApi.trim()) {
      toastWarning('API Key 不能为空');
      return;
    }

    const keyIpBlacklist = parseIpBlacklistText(formIpBlacklistText);
    if (!validateIpBlacklistEntries(keyIpBlacklist)) return;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let target: any = { ...(editingIndex !== null ? keys[editingIndex] : {}), api: formApi.trim() };
    delete target.name;
    delete target.role;
    delete target.parent_id;
    if (formParentId) target.parent_id = formParentId;

    if (formName.trim()) target.name = formName.trim();
    if (formRole.trim()) target.role = formRole.trim();
    target.groups = formGroups;
    target.model = formModels;
    target.ip_blacklist = keyIpBlacklist;

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const prefs: any = { ...currentKeyPluginPreferences };
    const allRules = [...formQuotaRules, ...formModelLimits].filter(r => r.key.trim() && r.value.trim());
    if (allRules.length > 0) {
      const quotaObj: Record<string, string> = {};
      allRules.forEach(r => {
        quotaObj[r.key.trim()] = r.value.trim();
      });
      prefs.quota = quotaObj;
    } else {
      delete prefs.quota;
    }
    const dimensionalRules = formDimensionalRules
      .filter(rule => rule.limit.trim())
      .map(rule => ({
        ...rule,
        group_by: [...new Set(rule.group_by)],
        where: Object.fromEntries(Object.entries(rule.where).filter(([, value]) => Boolean(value?.trim()))),
        limit: rule.limit.trim(),
      }));
    if (dimensionalRules.length > 0) {
      prefs.quota_rules = dimensionalRules;
    } else {
      delete prefs.quota_rules;
    }
    if (formExcludedChannels.length > 0) {
      prefs.excluded_channels = formExcludedChannels;
    } else {
      delete prefs.excluded_channels;
    }
    if (formExcludedModels.length > 0) {
      prefs.excluded_models = formExcludedModels;
    } else {
      delete prefs.excluded_models;
    }
    if (formEnabledPlugins.length > 0) {
      prefs.enabled_plugins = formEnabledPlugins;
    } else {
      delete prefs.enabled_plugins;
    }
    if (formRemark.trim()) {
      prefs.remark = formRemark.trim();
    } else {
      delete prefs.remark;
    }
    target.preferences = prefs;
    if (formParentId) {
      delete prefs.credits;
      delete prefs.rate_limit;
      if (overrideFields.has('preferences.quota')) prefs.quota ??= {};
      if (overrideFields.has('preferences.quota_rules')) prefs.quota_rules ??= [];
      if (overrideFields.has('preferences.excluded_channels')) prefs.excluded_channels ??= [];
      if (overrideFields.has('preferences.excluded_models')) prefs.excluded_models ??= [];
      if (overrideFields.has('preferences.enabled_plugins')) prefs.enabled_plugins ??= [];
      target = retainKeyOverrides(target, overrideFields);
      if (formRemark.trim()) {
        target.preferences ??= {};
        target.preferences.remark = formRemark.trim();
      }
    }

    try {
      for (const [field, text] of Object.entries(overrideDrafts)) {
        if (!overrideFields.has(field)) continue;
        const value = JSON.parse(text);
        if (field.startsWith('preferences.')) {
          target.preferences ??= {};
          target.preferences[field.slice(12)] = value;
        } else {
          target[field] = value;
        }
      }
    } catch {
      toastWarning('覆写值必须是合法 JSON，例如 []、false、0 或带引号的字符串');
      return;
    }

    const newKeys = [...keys];
    if (editingIndex !== null) {
      if (keys[editingIndex]?.enabled === false) target.enabled = false;
      newKeys[editingIndex] = target;
    } else {
      newKeys.push(target);
    }

    try {
      const res = await apiFetch('/v1/api_config/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ api_keys: newKeys }),
      });
      if (res.ok) {
        setKeys(newKeys);
        setIsSheetOpen(false);
        fetchData();
      } else {
        const error = await res.json().catch(() => ({}));
        toastError(error, '保存失败');
      }
    } catch {
      toastError('网络错误');
    }
  };

  const handleToggleEnabled = useCallback(
    async (index: number) => {
      const keyObj = keys[index];
      const name = keyObj.name || keyObj.api?.slice(0, 12) + '...';
      const disabling = keyObj.enabled !== false;
      if (
        !confirm(
          `确定要${disabling ? '禁用' : '启用'} API Key "${name}" 吗？${
            disabling ? '\n禁用后该 Key 的所有请求都会被拒绝，但配置与统计数据保留。' : ''
          }`,
        )
      ) {
        return;
      }

      const newKeys = keys.map((k, i) => {
        if (i !== index) return k;
        const next: ApiKeyData = { ...k };
        if (disabling) next.enabled = false;
        else delete next.enabled;
        return next;
      });
      try {
        const res = await apiFetch('/v1/api_config/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ api_keys: newKeys }),
        });
        if (res.ok) {
          setKeys(newKeys);
          fetchData();
        } else {
          toastError(disabling ? '禁用失败' : '启用失败');
        }
      } catch {
        toastError('网络错误');
      }
    },
    [keys, token, fetchData],
  );

  const handleDelete = useCallback(
    async (index: number) => {
      const keyObj = keys[index];
      const name = keyObj.name || keyObj.api?.slice(0, 12) + '...';
      if (keys.some(key => key.parent_id && key.parent_id === keyObj.id)) {
        toastWarning('请先迁移或删除下级 Key，再删除此 Key');
        return;
      }
      if (!confirm(`确定要删除 API Key "${name}" 吗？`)) return;

      const newKeys = keys.filter((_, i) => i !== index);
      try {
        const res = await apiFetch('/v1/api_config/update', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ api_keys: newKeys }),
        });
        if (res.ok) {
          setKeys(newKeys);
          fetchData();
        } else {
          const error = await res.json().catch(() => ({}));
          toastError(error, '删除失败');
        }
      } catch {
        toastError('网络错误');
      }
    },
    [keys, token, fetchData],
  );

  const handleClearAllKeys = async () => {
    if (!token || keys.length === 0) return;
    if (!confirm(`确定要清空全部 API Keys 吗？（共 ${keys.length} 个，将无法恢复）`)) return;

    try {
      const res = await apiFetch('/v1/api_config/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ api_keys: [] }),
      });
      if (res.ok) {
        setKeys([]);
        fetchData();
      } else {
        const data = await res.json().catch(() => ({}));
        toastError(data, '清空失败');
      }
    } catch {
      toastError('网络错误');
    }
  };

  const openCreditsDialog = useCallback((key: string) => {
    setCreditsTargetKey(key);
    setCreditsAmount('');
    setIsCreditsOpen(true);
  }, []);

  const handleAddCredits = useCallback(async () => {
    const amount = parseFloat(creditsAmount);
    if (isNaN(amount) || amount <= 0) {
      toastWarning('请输入大于 0 的有效数字');
      return;
    }

    try {
      const res = await apiFetch(
        `/v1/add_credits?paid_key=${encodeURIComponent(creditsTargetKey)}&amount=${amount}`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}` },
        },
      );
      if (res.ok) {
        setIsCreditsOpen(false);
        fetchData();
      } else {
        const data = await res.json().catch(() => ({}));
        toastError(data, '充值失败');
      }
    } catch {
      toastError('网络错误');
    }
  }, [creditsAmount, creditsTargetKey, token, fetchData]);

  const copyToClipboard = useCallback((text: string) => {
    navigator.clipboard.writeText(text);
  }, []);

  const openKeyAnalytics = useCallback((keyObj: ApiKeyData) => {
    setAnalyticsMounted(true);
    setAnalyticsKey({ api: keyObj.api, name: keyObj.name || keyObj.preferences?.name });
    setAnalyticsOpen(true);
  }, []);

  const handleAnalyticsOpenChange = useCallback((open: boolean) => {
    setAnalyticsOpen(open);
    if (!open) setAnalyticsKey(null);
  }, []);

  const closeBranchUsage = useCallback(() => {
    setBranchUsageKey(null);
  }, []);

  // Key Pipeline 插件管理辅助
  const enabledPluginNames = useMemo(
    () => new Set(formEnabledPlugins.map(v => parseEnabledPlugin(v).name).filter(Boolean)),
    [formEnabledPlugins],
  );

  const enabledPluginEntries = useMemo(
    () =>
      formEnabledPlugins.map((value, entryIndex) => {
        const parsed = parseEnabledPlugin(value);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const info = allPlugins.find((plugin: any) => (plugin.plugin_name || plugin.name) === parsed.name);
        const paramsSchema = Array.isArray(info?.metadata?.params_schema) ? info.metadata.params_schema : [];
        return {
          ...parsed,
          description: info?.description,
          paramsSchema,
          paramsHint: info?.metadata?.params_hint,
          entryIndex,
          info,
        };
      }),
    [formEnabledPlugins, allPlugins],
  );

  const removePluginAt = (entryIndex: number) => {
    setFormEnabledPlugins(prev => prev.filter((_, index) => index !== entryIndex));
  };

  const updatePluginOptsAt = (entryIndex: number, name: string, opts: string) => {
    setFormEnabledPlugins(prev => {
      const next = [...prev];
      next[entryIndex] = buildEnabledPluginValue(name, opts);
      return next;
    });
  };

  const addPlugin = (pluginName: string) => {
    setFormEnabledPlugins(prev => [...prev, pluginName]);
    setOpenAddMenu(null);
  };

  const handleResetQuotaStatus = useCallback(
    async (statusKey: string, label: string) => {
      if (!token || !formApi.trim()) return;
      const title = label || statusKey;
      if (
        !confirm(
          `确定要重置「${title}」的运行时额度吗？\n\n这只会清零当前内存中的 quota 计数，不会删除配置，也不会删除历史日志。`,
        )
      ) {
        return;
      }
      const resetId = `${formApi}:${statusKey}`;
      setResettingQuotaKey(resetId);
      try {
        const res = await apiFetch('/v1/api_keys/quota/reset', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ api_key: formApi.trim(), status_key: statusKey }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          toastError(data.detail || '重置额度失败');
          return;
        }
        setQuotaStates(prev => ({ ...prev, [formApi.trim()]: data.quota_state || {} }));
        toastSuccess('额度已重置');
      } catch (error) {
        console.error('Failed to reset quota status:', error);
        toastError('重置额度失败');
      } finally {
        setResettingQuotaKey(null);
      }
    },
    [token, formApi],
  );

  const toggleCollapsed = useCallback((id: string) => {
    setCollapsedKeys(previous => {
      const next = new Set(previous);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  // O(N) cycle-free parent options lookup via Map instead of O(N^2) keys.find()
  const parentOptions = useMemo(() => {
    const idMap = new Map<string, ApiKeyData>();
    for (const k of keys) {
      if (k.id) idMap.set(k.id, k);
    }
    const editingId = editingIndex !== null ? keys[editingIndex]?.id : undefined;
    return keys.filter(key => {
      if (!key.id) return false;
      let current: ApiKeyData | undefined = key;
      const seen = new Set<string>();
      while (current?.id && !seen.has(current.id)) {
        if (current.id === editingId) return false;
        seen.add(current.id);
        current = current.parent_id ? idMap.get(current.parent_id) : undefined;
      }
      return true;
    });
  }, [keys, editingIndex]);

  const parentEffective = effectiveKeys[formParentId];
  const extraFields = useMemo(
    () =>
      [
        ...new Set([
          ...Object.keys(parentEffective?.preferences || {})
            .filter(field => !['created_at', 'name', 'group', 'credits', 'rate_limit'].includes(field))
            .map(field => `preferences.${field}`),
          ...overrideFields,
        ]),
      ].filter(
        field =>
          field.startsWith('preferences.') &&
          !STANDARD_FIELDS.has(field) &&
          !['preferences.created_at', 'preferences.name', 'preferences.group', 'preferences.credits', 'preferences.rate_limit'].includes(field),
      ),
    [parentEffective, overrideFields],
  );

  const isInherited = (field: string) => Boolean(formParentId) && !overrideFields.has(field);

  const initializeOverride = (field: string) => {
    const value = inheritedKeyValue(parentEffective, field);
    if (field === 'groups') setFormGroups(value ?? ['default']);
    else if (field === 'model') setFormModels(value ?? ['all']);
    else if (field === 'ip_blacklist') setFormIpBlacklistText(formatIpBlacklistText(value));
    else if (field === 'preferences.quota') {
      const split = splitKeyQuota(value);
      setFormQuotaRules(split.rules);
      setFormModelLimits(split.models);
    } else if (field === 'preferences.quota_rules') {
      setFormDimensionalRules(normalizeDimensionalQuotaRules(value));
    } else if (field === 'preferences.enabled_plugins') {
      setFormEnabledPlugins(value ?? []);
      setShowPluginSheet(false);
      setActiveKeyNode(null);
    } else if (field === 'preferences.excluded_channels' || field === 'preferences.excluded_models') {
      const items = Array.isArray(value)
        ? value
        : typeof value === 'string'
        ? value.split(',').map(item => item.trim()).filter(Boolean)
        : [];
      if (field === 'preferences.excluded_channels') setFormExcludedChannels(items);
      else setFormExcludedModels(items);
    } else {
      setFormBasePreferences(previous => ({ ...previous, [field.slice(12)]: value ?? null }));
      setOverrideDrafts(previous => ({ ...previous, [field]: JSON.stringify(value ?? null) }));
    }
    setOverrideFields(previous => new Set([...previous, field]));
  };

  const restoreInheritance = (field: string) => {
    setOverrideFields(previous => {
      const next = new Set(previous);
      next.delete(field);
      return next;
    });
    setOverrideDrafts(previous => {
      const next = { ...previous };
      delete next[field];
      return next;
    });
    if (field === 'preferences.enabled_plugins') {
      setShowPluginSheet(false);
      setActiveKeyNode(null);
    }
  };

  const changeParent = (nextParent: string) => {
    if (formParentId && !nextParent) {
      for (const field of [...STANDARD_FIELDS, ...extraFields]) {
        if (isInherited(field)) initializeOverride(field);
      }
    }
    setFormParentId(nextParent);
    setShowPluginSheet(false);
    setActiveKeyNode(null);
  };

  const inheritedField = (field: string, label: string, children: ReactNode) => (
    <InheritedKeyField
      label={label}
      inherited={isInherited(field)}
      hasParent={Boolean(formParentId)}
      parentName={parentEffective?.name || '未命名 Key'}
      value={inheritedKeyValue(parentEffective, field)}
      onOverride={() => initializeOverride(field)}
      onInherit={() => restoreInheritance(field)}
    >
      {children}
    </InheritedKeyField>
  );

  // ── 搜索 / 筛选 / 排序（纯前端，默认保持树状层级顺序） ──
  const availableKeyGroups = useMemo(() => {
    const s = new Set<string>();
    keys.forEach(k => {
      const gs = k.groups || (k.group ? [k.group] : ['default']);
      gs.forEach(g => s.add(g));
    });
    return Array.from(s).sort();
  }, [keys]);

  const toggleSort = (field: Exclude<KeySortField, 'default'>) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDir(field === 'name' ? 'asc' : 'desc');
    } else if (sortDir === (field === 'name' ? 'asc' : 'desc')) {
      setSortDir(field === 'name' ? 'desc' : 'asc');
    } else {
      setSortField('default');
    }
  };

  const resetSort = useCallback(() => setSortField('default'), []);
  const clearFilters = useCallback(() => {
    setSearchQuery('');
    setFilterGroup('');
    setFilterStatus('');
  }, []);

  const hasActiveFilters = Boolean(searchQuery.trim() || filterGroup || filterStatus);

  const visibleRows = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    const filtered = treeRows.filter(({ key: keyObj }) => {
      const isEnabled = keyObj.enabled !== false && (keyStates[keyObj.api]?.enabled ?? true);
      if (filterStatus === 'enabled' && !isEnabled) return false;
      if (filterStatus === 'disabled' && isEnabled) return false;

      const groups = keyObj.groups || (keyObj.group ? [keyObj.group] : ['default']);
      if (filterGroup && !groups.includes(filterGroup)) return false;

      if (kw) {
        const name = (keyObj.name || keyObj.preferences?.name || '').toLowerCase();
        const api = (keyObj.api || '').toLowerCase();
        const role = (keyObj.role || 'user').toLowerCase();
        const remark = String(keyObj.preferences?.remark || '').toLowerCase();
        const models = (keyObj.model || []).join(' ').toLowerCase();
        const grpStr = groups.join(' ').toLowerCase();
        if (!name.includes(kw) && !api.includes(kw) && !role.includes(kw) && !remark.includes(kw) && !models.includes(kw) && !grpStr.includes(kw)) {
          return false;
        }
      }
      return true;
    });

    if (sortField === 'default') return filtered;

    // 排序模式下拍平层级（depth=0），避免树状缩进干扰排序结果阅读
    const sorted = [...filtered].map(row => ({ ...row, depth: 0 }));
    sorted.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'name') {
        const na = a.key.name || a.key.preferences?.name || '';
        const nb = b.key.name || b.key.preferences?.name || '';
        cmp = na.localeCompare(nb, 'zh-CN');
      } else if (sortField === 'usage') {
        const ua = keyUsageMap[sha256Hex16(a.key.api)]?.days30;
        const ub = keyUsageMap[sha256Hex16(b.key.api)]?.days30;
        const sa = (ua?.costUsd || 0) * 1_000_000 + (ua?.totalTokens || 0) / 1000 + (ua?.requests || 0);
        const sb = (ub?.costUsd || 0) * 1_000_000 + (ub?.totalTokens || 0) / 1000 + (ub?.requests || 0);
        cmp = sa - sb;
      } else if (sortField === 'status') {
        const ea = a.key.enabled !== false && (keyStates[a.key.api]?.enabled ?? true) ? 1 : 0;
        const eb = b.key.enabled !== false && (keyStates[b.key.api]?.enabled ?? true) ? 1 : 0;
        cmp = ea - eb;
      } else if (sortField === 'created') {
        const ta = new Date(keyStates[a.key.api]?.created_at || 0).getTime() || 0;
        const tb = new Date(keyStates[b.key.api]?.created_at || 0).getTime() || 0;
        cmp = ta - tb;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return sorted;
  }, [treeRows, searchQuery, filterGroup, filterStatus, sortField, sortDir, keyStates, keyUsageMap]);

  return (
    <div className="space-y-6 animate-in fade-in duration-500 font-sans">
      {/* Header */}
      <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-foreground">API 密钥管理</h1>
          <p className="text-muted-foreground mt-1 text-sm sm:text-base">
            管理调用 Miora 网关的下游 API Key、额度与权限
          </p>
        </div>
        <div className="flex gap-2 w-full sm:w-auto">
          <button
            onClick={fetchData}
            className="p-2 text-muted-foreground hover:text-foreground bg-card border border-border rounded-lg flex-shrink-0"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
          <button
            onClick={handleClearAllKeys}
            disabled={keys.length === 0}
            className="px-3 py-2 text-sm font-medium bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/20 rounded-lg flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed flex-1 sm:flex-none justify-center"
            title="一键清空全部 API Keys"
          >
            <Trash2 className="w-4 h-4" /> <span className="hidden sm:inline">清空全部</span>
            <span className="sm:hidden">清空</span>
          </button>
          <button
            onClick={() => openSheet()}
            className="bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-2 rounded-lg flex items-center gap-2 font-medium flex-1 sm:flex-none justify-center"
          >
            <Plus className="w-4 h-4" /> <span className="hidden sm:inline">新增 API Key</span>
            <span className="sm:hidden">新增</span>
          </button>
        </div>
      </div>

      {/* Memoized Mobile Card List & Desktop Table */}
      <AdminKeyListSection
        loading={loading}
        keys={keys}
        treeRows={visibleRows}
        collapsedKeys={collapsedKeys}
        keyStates={keyStates}
        keyUsageMap={keyUsageMap}
        sortField={sortField}
        sortDir={sortDir}
        hasActiveFilters={hasActiveFilters}
        searchQuery={searchQuery}
        filterGroup={filterGroup}
        filterStatus={filterStatus}
        availableKeyGroups={availableKeyGroups}
        onSearchQueryChange={setSearchQuery}
        onFilterGroupChange={setFilterGroup}
        onFilterStatusChange={setFilterStatus}
        onToggleSort={toggleSort}
        onResetSort={resetSort}
        onClearFilters={clearFilters}
        quotaStates={quotaStates}
        onToggleCollapsed={toggleCollapsed}
        onOpenSheet={openSheet}
        onOpenCreditsDialog={openCreditsDialog}
        onOpenKeyAnalytics={openKeyAnalytics}
        onOpenBranchUsage={setBranchUsageKey}
        onToggleEnabled={handleToggleEnabled}
        onDelete={handleDelete}
        onCopy={copyToClipboard}
      />

      {/* ========== Edit Side Sheet ========== */}
      <Dialog.Root open={isSheetOpen} onOpenChange={handleEditSheetOpenChange}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/60 z-40" />
          <Dialog.Content className="fixed right-0 top-0 h-full w-full sm:w-[560px] bg-background border-l border-border shadow-2xl z-50 flex flex-col animate-in slide-in-from-right duration-300">
            <div className="p-5 border-b border-border flex justify-between items-center bg-muted/30">
              <Dialog.Title className="text-lg font-bold text-foreground flex items-center gap-2">
                <Key className="w-5 h-5 text-primary" />
                {editingIndex !== null ? '编辑 API Key' : '新增 API Key'}
              </Dialog.Title>
              <Dialog.Close className="text-muted-foreground hover:text-foreground">
                <X className="w-5 h-5" />
              </Dialog.Close>
            </div>

            <div className="flex-1 overflow-y-auto p-5 space-y-6">
              {/* Basic Info Section */}
              <section className="space-y-4">
                <div className="text-sm font-semibold text-foreground border-b border-border pb-2 flex items-center gap-2">
                  <Key className="w-4 h-4 text-primary" /> 基础信息
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">Key 名称</label>
                  <input
                    type="text"
                    value={formName}
                    onChange={e => setFormName(e.target.value)}
                    placeholder="例如 生产环境Key、测试用Key"
                    className="w-full bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm text-foreground"
                  />
                  <p className="text-xs text-muted-foreground mt-1">为此 API Key 设置一个友好的显示名称</p>
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">API Key</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={formApi}
                      onChange={e => setFormApi(e.target.value)}
                      placeholder="zk-xxx..."
                      className="flex-1 bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm font-mono text-foreground"
                    />
                    <button
                      onClick={generateKey}
                      className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg flex items-center gap-1.5 text-sm"
                    >
                      <Wand2 className="w-4 h-4" /> 生成
                    </button>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    建议使用以 zk- 开头的随机字符串。BYOK 模式：以 * 结尾作为通配符模板（如{' '}
                    <code className="font-mono bg-muted px-1 rounded">byok-gemini-*</code>），用户拼接真实上游 Key 后使用
                  </p>
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">角色 (role)</label>
                  <input
                    type="text"
                    value={formRole}
                    onChange={e => setFormRole(e.target.value)}
                    placeholder="例如 admin, paid 或 user"
                    className="w-full bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm text-foreground"
                  />
                  <p className="text-xs text-muted-foreground mt-1">包含 &apos;admin&apos; 的 Key 将被视为管理 Key</p>
                </div>

                <div>
                  <label className="text-sm font-medium text-foreground mb-1.5 block">备注描述</label>
                  <textarea
                    value={formRemark}
                    onChange={e => setFormRemark(e.target.value)}
                    placeholder="可选：填写分发对象、用途说明或到期约定（支持多行换行展示）"
                    rows={2}
                    className="w-full bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm text-foreground resize-y outline-none"
                  />
                </div>

                <div className="border-t border-border pt-3">
                  <label className="block text-sm font-medium">
                    所属上级
                    <select
                      value={formParentId}
                      onChange={event => changeParent(event.target.value)}
                      className="mt-2 w-full rounded-lg border border-border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <option value="">独立 Key（无上级）</option>
                      {parentOptions.map(key => (
                        <option key={key.id} value={key.id}>
                          {key.name || '未命名 Key'}
                        </option>
                      ))}
                    </select>
                  </label>
                  {formParentId && (
                    <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                      各项配置可继承或独立设置，权限和额度始终受上级限制。迁移不改变历史用量。
                    </p>
                  )}
                </div>
              </section>

              <section className="space-y-4">
                <h3 className="border-b border-border pb-2 text-sm font-semibold">访问权限</h3>
                {inheritedField(
                  'groups',
                  '分组',
                  <div>
                    <label className="text-sm font-medium text-foreground mb-1.5 block">分组</label>
                    <div className="flex flex-wrap gap-2 mb-2 p-2 bg-muted/50 border border-border rounded-lg min-h-[40px]">
                      {formGroups.map(g => (
                        <span
                          key={g}
                          className="bg-background border border-border text-foreground px-2 py-1 rounded text-xs flex items-center gap-1"
                        >
                          <Folder className="w-3 h-3" /> {g}
                          <button
                            onClick={() => removeGroup(g)}
                            className="ml-1 text-muted-foreground hover:text-red-500"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={groupInput}
                        onChange={e => setGroupInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            addGroup();
                          }
                        }}
                        placeholder="输入分组名..."
                        className="flex-1 bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm text-foreground"
                      />
                      <button
                        onClick={addGroup}
                        className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg text-sm"
                      >
                        添加
                      </button>
                    </div>
                  </div>,
                )}
              </section>

              {/* Models Section */}
              <section className="space-y-4">
                <div className="text-sm font-semibold text-foreground border-b border-border pb-2 flex items-center gap-2">
                  <Brain className="w-4 h-4 text-purple-500" /> 模型配置
                </div>

                {inheritedField(
                  'model',
                  '模型权限',
                  <>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={openFetchModelsDialog}
                        disabled={fetchingModels}
                        className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg text-sm flex items-center gap-1.5 disabled:opacity-50"
                      >
                        <Download className={`w-4 h-4 ${fetchingModels ? 'animate-spin' : ''}`} /> 获取模型
                      </button>
                      <button
                        onClick={clearAllModels}
                        className="bg-red-500/10 text-red-600 dark:text-red-500 px-3 py-2 rounded-lg text-sm"
                      >
                        清空全部
                      </button>
                    </div>

                    <div className="bg-muted/50 border border-border rounded-lg p-3 min-h-[100px] max-h-[200px] overflow-y-auto">
                      {formModels.length === 0 ? (
                        <div className="text-center text-muted-foreground text-sm py-4">
                          没有模型规则。独立 Key 或已覆写此字段的子 Key 将无法调用；未覆写的子 Key 继续继承上级。需要全部模型时请添加 all。
                        </div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {formModels.map((m, idx) => (
                            <span
                              key={idx}
                              className="bg-background border border-border text-foreground text-xs font-mono px-2 py-1 rounded flex items-center gap-1 cursor-pointer hover:bg-muted"
                              onClick={() => copyToClipboard(m)}
                              title="点击复制"
                            >
                              {m}
                              <button
                                onClick={e => {
                                  e.stopPropagation();
                                  removeModel(m);
                                }}
                                className="text-muted-foreground hover:text-red-500 ml-1"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <label className="text-sm font-medium text-foreground mb-1.5 block">手动输入模型规则</label>
                      <div className="flex gap-2">
                        <input
                          type="text"
                          value={modelInput}
                          onChange={e => setModelInput(e.target.value)}
                          onKeyDown={e => {
                            if (e.key === 'Enter') {
                              e.preventDefault();
                              addModelsFromInput();
                            }
                          }}
                          placeholder="例如 all, gpt-4o 用空格/逗号分隔"
                          className="flex-1 bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm font-mono text-foreground"
                        />
                        <button
                          onClick={addModelsFromInput}
                          className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg text-sm"
                        >
                          添加
                        </button>
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        多个用逗号或空格分隔，按回车快速添加。BYOK 用户可用{' '}
                        <code className="font-mono bg-muted px-1 rounded">渠道名/*</code> 授权访问指定 BYOK 渠道的所有模型
                      </p>
                    </div>
                  </>,
                )}
              </section>

              {/* Access Control Section */}
              <section className="space-y-4">
                <div className="text-sm font-semibold text-foreground border-b border-border pb-2 flex items-center gap-2">
                  <Ban className="w-4 h-4 text-red-500" /> 访问控制
                </div>

                {inheritedField(
                  'ip_blacklist',
                  'IP 黑名单',
                  <div className="space-y-3">
                    <label className="text-sm font-medium text-foreground mb-1.5 block">IP 黑名单</label>
                    <textarea
                      value={formIpBlacklistText}
                      onChange={e => setFormIpBlacklistText(e.target.value)}
                      placeholder={'例如：\n1.2.3.4\n5.6.7.0/24'}
                      className="w-full min-h-[96px] bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm font-mono text-foreground"
                    />
                    <p className="text-xs text-muted-foreground">
                      全局及所有上级的黑名单仍会生效，当前配置不能解除上级限制。
                    </p>
                  </div>,
                )}

                {inheritedField(
                  'preferences.excluded_channels',
                  '排除渠道',
                  <div className="space-y-3">
                    <label className="text-sm font-medium text-foreground mb-1.5 block">排除渠道</label>
                    <div className="bg-muted/50 border border-border rounded-lg p-3 min-h-[48px] max-h-[150px] overflow-y-auto">
                      {formExcludedChannels.length === 0 ? (
                        <div className="text-center text-muted-foreground text-xs py-1">未设置排除渠道</div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {formExcludedChannels.map((item, idx) => (
                            <span
                              key={idx}
                              className="bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-xs font-mono px-2 py-1 rounded flex items-center gap-1"
                            >
                              {item}
                              <button
                                title="移除"
                                onClick={() =>
                                  setFormExcludedChannels(formExcludedChannels.filter((_, i) => i !== idx))
                                }
                                className="opacity-60 hover:opacity-100 ml-0.5"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={excludedChannelInput}
                        onChange={e => setExcludedChannelInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const parts = excludedChannelInput.split(/[,]+/).map(s => s.trim()).filter(Boolean);
                            if (parts.length > 0) {
                              setFormExcludedChannels([...new Set([...formExcludedChannels, ...parts])]);
                              setExcludedChannelInput('');
                            }
                          }
                        }}
                        placeholder="输入渠道名，逗号分隔"
                        className="flex-1 bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm font-mono text-foreground"
                      />
                      <button
                        onClick={() => {
                          const parts = excludedChannelInput.split(/[,]+/).map(s => s.trim()).filter(Boolean);
                          if (parts.length > 0) {
                            setFormExcludedChannels([...new Set([...formExcludedChannels, ...parts])]);
                            setExcludedChannelInput('');
                          }
                        }}
                        className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg text-sm"
                      >
                        添加
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">命中后将直接排除整个渠道。</p>
                  </div>,
                )}

                {inheritedField(
                  'preferences.excluded_models',
                  '排除模型',
                  <div className="space-y-3">
                    <label className="text-sm font-medium text-foreground mb-1.5 block">排除模型</label>
                    <div className="bg-muted/50 border border-border rounded-lg p-3 min-h-[48px] max-h-[150px] overflow-y-auto">
                      {formExcludedModels.length === 0 ? (
                        <div className="text-center text-muted-foreground text-xs py-1">未设置排除模型</div>
                      ) : (
                        <div className="flex flex-wrap gap-2">
                          {formExcludedModels.map((item, idx) => (
                            <span
                              key={idx}
                              className="bg-orange-500/10 border border-orange-500/30 text-orange-600 dark:text-orange-400 text-xs font-mono px-2 py-1 rounded flex items-center gap-1"
                            >
                              {item}
                              <button
                                title="移除"
                                onClick={() => setFormExcludedModels(formExcludedModels.filter((_, i) => i !== idx))}
                                className="opacity-60 hover:opacity-100 ml-0.5"
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={excludedModelInput}
                        onChange={e => setExcludedModelInput(e.target.value)}
                        onKeyDown={e => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            const parts = excludedModelInput.split(/[,]+/).map(s => s.trim()).filter(Boolean);
                            if (parts.length > 0) {
                              setFormExcludedModels([...new Set([...formExcludedModels, ...parts])]);
                              setExcludedModelInput('');
                            }
                          }
                        }}
                        placeholder="输入模型名、模型前缀* 或 渠道名/模型名"
                        className="flex-1 bg-background border border-border focus:border-primary px-3 py-2 rounded-lg text-sm font-mono text-foreground"
                      />
                      <button
                        onClick={() => {
                          const parts = excludedModelInput.split(/[,]+/).map(s => s.trim()).filter(Boolean);
                          if (parts.length > 0) {
                            setFormExcludedModels([...new Set([...formExcludedModels, ...parts])]);
                            setExcludedModelInput('');
                          }
                        }}
                        className="bg-muted hover:bg-muted/80 text-foreground px-3 py-2 rounded-lg text-sm"
                      >
                        添加
                      </button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      支持三种格式：
                      <code className="bg-muted px-1 rounded">模型名</code>、
                      <code className="bg-muted px-1 rounded">模型名前缀*</code>、
                      <code className="bg-muted px-1 rounded">渠道名/模型名</code>
                      。渠道名/模型名同样支持 <code className="bg-muted px-1 rounded">*</code> 前缀通配。
                    </p>
                  </div>,
                )}
              </section>

              {/* Quota Section */}
              <AdminQuotaEditorSection
                formApi={formApi}
                quotaStates={quotaStates}
                resettingQuotaKey={resettingQuotaKey}
                onResetQuotaStatus={handleResetQuotaStatus}
                formQuotaRules={formQuotaRules}
                setFormQuotaRules={setFormQuotaRules}
                formModelLimits={formModelLimits}
                setFormModelLimits={setFormModelLimits}
                formDimensionalRules={formDimensionalRules}
                setFormDimensionalRules={setFormDimensionalRules}
                inheritedField={inheritedField}
              />

              {/* Key Pipeline Section */}
              <section className="space-y-4">
                <div className="text-sm font-semibold text-foreground border-b border-border pb-2 flex items-center gap-2">
                  <ArrowRight className="w-4 h-4 text-cyan-500" /> 请求流水线
                </div>
                {inheritedField(
                  'preferences.enabled_plugins',
                  '请求插件',
                  <>
                    {(() => {
                      const toggleKN = (id: string) => setActiveKeyNode(prev => (prev === id ? null : id));
                      const inboundCount = formEnabledPlugins.filter(p => {
                        const n = parseEnabledPlugin(p).name;
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const info = allPlugins.find((pl: any) => (pl.plugin_name || pl.name) === n);
                        return !info || (info.inbound_interceptors?.length ?? 0) > 0;
                      }).length;
                      const outboundCount = formEnabledPlugins.filter(p => {
                        const n = parseEnabledPlugin(p).name;
                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                        const info = allPlugins.find((pl: any) => (pl.plugin_name || pl.name) === n);
                        return info && (info.key_outbound_interceptors?.length ?? 0) > 0;
                      }).length;
                      return (
                        <div className="bg-muted/50 border border-border rounded-xl px-4 pt-4 pb-3 overflow-visible">
                          <div className="flex items-center justify-center gap-0">
                            <div className="flex flex-col items-center flex-shrink-0">
                              <div className="w-8 h-8 rounded-full flex items-center justify-center border border-border bg-muted text-muted-foreground">
                                <Smartphone className="w-3.5 h-3.5" />
                              </div>
                              <span className="mt-1.5 text-[10px] text-muted-foreground">入</span>
                            </div>
                            <div className="flex items-center h-10 min-w-[8px] flex-1 max-w-[20px] relative mx-0.5 flex-shrink-0">
                              <div className="absolute top-1/2 left-0 right-[5px] h-px bg-border" />
                              <div className="absolute right-0 top-1/2 -translate-y-1/2 border-t-[3px] border-t-transparent border-b-[3px] border-b-transparent border-l-[5px] border-l-border" />
                            </div>
                            <div
                              className="flex flex-col items-center cursor-pointer group flex-shrink-0"
                              onClick={() => toggleKN('key_inbound')}
                            >
                              <div
                                className={`relative w-10 h-10 rounded-xl flex items-center justify-center border-[1.5px] transition-all ${
                                  activeKeyNode === 'key_inbound'
                                    ? 'border-primary bg-primary/10 shadow-[0_0_14px_rgba(99,102,241,0.2)]'
                                    : 'border-border bg-muted group-hover:border-primary/50'
                                }`}
                              >
                                <span
                                  className={`transition-colors ${
                                    activeKeyNode === 'key_inbound'
                                      ? 'text-primary'
                                      : 'text-muted-foreground group-hover:text-foreground'
                                  }`}
                                >
                                  <ShieldCheck className="w-4 h-4" />
                                </span>
                                <span
                                  className={`absolute -top-1.5 -right-1.5 text-[9px] font-bold w-4 h-4 rounded-full flex items-center justify-center border-[1.5px] border-card ${
                                    inboundCount === 0
                                      ? 'bg-muted-foreground/50 text-card'
                                      : 'bg-primary text-primary-foreground'
                                  }`}
                                >
                                  {inboundCount}
                                </span>
                              </div>
                              <span
                                className={`mt-1.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                                  activeKeyNode === 'key_inbound'
                                    ? 'text-foreground'
                                    : 'text-muted-foreground group-hover:text-foreground'
                                }`}
                              >
                                入站拦截
                              </span>
                            </div>
                            <div className="flex items-center h-10 min-w-[8px] flex-1 max-w-[20px] relative mx-0.5 flex-shrink-0">
                              <div className="absolute top-1/2 left-0 right-[5px] h-px bg-border" />
                              <div className="absolute right-0 top-1/2 -translate-y-1/2 border-t-[3px] border-t-transparent border-b-[3px] border-b-transparent border-l-[5px] border-l-border" />
                            </div>
                            <div className="flex flex-col items-center flex-shrink-0">
                              <div className="w-10 h-10 rounded-xl flex items-center justify-center border-[1.5px] border-dashed border-cyan-400/40 bg-muted text-cyan-500">
                                <Puzzle className="w-4 h-4" />
                              </div>
                              <span className="mt-1.5 text-[10px] font-medium text-muted-foreground">渠道</span>
                            </div>
                            <div className="flex items-center h-10 min-w-[8px] flex-1 max-w-[20px] relative mx-0.5 flex-shrink-0">
                              <div className="absolute top-1/2 left-0 right-[5px] h-px bg-border" />
                              <div className="absolute right-0 top-1/2 -translate-y-1/2 border-t-[3px] border-t-transparent border-b-[3px] border-b-transparent border-l-[5px] border-l-border" />
                            </div>
                            <div
                              className="flex flex-col items-center cursor-pointer group flex-shrink-0"
                              onClick={() => toggleKN('key_outbound')}
                            >
                              <div
                                className={`relative w-10 h-10 rounded-xl flex items-center justify-center border-[1.5px] transition-all ${
                                  activeKeyNode === 'key_outbound'
                                    ? 'border-orange-500 bg-orange-500/10 shadow-[0_0_14px_rgba(249,115,22,0.2)]'
                                    : 'border-border bg-muted group-hover:border-orange-500/50'
                                }`}
                              >
                                <span
                                  className={`transition-colors ${
                                    activeKeyNode === 'key_outbound'
                                      ? 'text-orange-500'
                                      : 'text-muted-foreground group-hover:text-foreground'
                                  }`}
                                >
                                  <PackageCheck className="w-4 h-4" />
                                </span>
                                <span
                                  className={`absolute -top-1.5 -right-1.5 text-[9px] font-bold w-4 h-4 rounded-full flex items-center justify-center border-[1.5px] border-card ${
                                    outboundCount === 0
                                      ? 'bg-muted-foreground/50 text-card'
                                      : 'bg-orange-500 text-white'
                                  }`}
                                >
                                  {outboundCount}
                                </span>
                              </div>
                              <span
                                className={`mt-1.5 text-[10px] font-medium transition-colors whitespace-nowrap ${
                                  activeKeyNode === 'key_outbound'
                                    ? 'text-foreground'
                                    : 'text-muted-foreground group-hover:text-foreground'
                                }`}
                              >
                                出站拦截
                              </span>
                            </div>
                            <div className="flex items-center h-10 min-w-[8px] flex-1 max-w-[20px] relative mx-0.5 flex-shrink-0">
                              <div className="absolute top-1/2 left-0 right-[5px] h-px bg-border" />
                              <div className="absolute right-0 top-1/2 -translate-y-1/2 border-t-[3px] border-t-transparent border-b-[3px] border-b-transparent border-l-[5px] border-l-border" />
                            </div>
                            <div className="flex flex-col items-center flex-shrink-0">
                              <div className="w-8 h-8 rounded-full flex items-center justify-center border border-border bg-muted text-muted-foreground">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                              </div>
                              <span className="mt-1.5 text-[10px] text-muted-foreground">出</span>
                            </div>
                          </div>

                          {activeKeyNode && (
                            <div className="mt-3 bg-muted/50 border border-border rounded-lg overflow-visible animate-in fade-in slide-in-from-top-1 duration-150">
                              {activeKeyNode === 'key_inbound' && (
                                <DetailPanel
                                  icon={<ShieldCheck className="w-4 h-4" />}
                                  title="Key 入站拦截"
                                  desc="鉴权后 · 分配前"
                                >
                                  {(() => {
                                    const inboundEntries = enabledPluginEntries.filter(e => {
                                      const info = e.info;
                                      return (
                                        !info ||
                                        (info.inbound_interceptors?.length ?? 0) > 0 ||
                                        (info.channel_inbound_interceptors?.length ?? 0) > 0
                                      );
                                    });
                                    return inboundEntries.length === 0 ? (
                                      <p className="text-xs text-muted-foreground italic">未启用任何入站拦截器</p>
                                    ) : (
                                      <div className="space-y-2 mb-3">
                                        {inboundEntries.map(p => (
                                          <PluginCard
                                            key={p.entryIndex}
                                            name={p.name}
                                            opts={p.opts}
                                            hasOpts={p.hasOpts}
                                            description={p.description}
                                            paramsSchema={p.paramsSchema}
                                            paramsHint={p.paramsHint}
                                            onRemove={() => removePluginAt(p.entryIndex)}
                                            onOptsChange={opts => updatePluginOptsAt(p.entryIndex, p.name, opts)}
                                          />
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  <PluginAddDropdown
                                    stage="inbound"
                                    allPlugins={allPlugins}
                                    enabledPluginNames={enabledPluginNames}
                                    openMenu={openAddMenu}
                                    setOpenMenu={setOpenAddMenu}
                                    onAdd={addPlugin}
                                    onOpenPluginSheet={() => setShowPluginSheet(true)}
                                  />
                                </DetailPanel>
                              )}
                              {activeKeyNode === 'key_outbound' && (
                                <DetailPanel
                                  icon={<PackageCheck className="w-4 h-4" />}
                                  title="Key 出站拦截"
                                  desc="渠道返回后 · 客户端前"
                                >
                                  {(() => {
                                    const outboundEntries = enabledPluginEntries.filter(e => {
                                      const info = e.info;
                                      return info && (info.key_outbound_interceptors?.length ?? 0) > 0;
                                    });
                                    return outboundEntries.length === 0 ? (
                                      <p className="text-xs text-muted-foreground italic">未启用任何出站拦截器</p>
                                    ) : (
                                      <div className="space-y-2 mb-3">
                                        {outboundEntries.map(p => (
                                          <PluginCard
                                            key={p.entryIndex}
                                            name={p.name}
                                            opts={p.opts}
                                            hasOpts={p.hasOpts}
                                            description={p.description}
                                            paramsSchema={p.paramsSchema}
                                            paramsHint={p.paramsHint}
                                            onRemove={() => removePluginAt(p.entryIndex)}
                                            onOptsChange={opts => updatePluginOptsAt(p.entryIndex, p.name, opts)}
                                          />
                                        ))}
                                      </div>
                                    );
                                  })()}
                                  <PluginAddDropdown
                                    stage="outbound"
                                    allPlugins={allPlugins}
                                    enabledPluginNames={enabledPluginNames}
                                    openMenu={openAddMenu}
                                    setOpenMenu={setOpenAddMenu}
                                    onAdd={addPlugin}
                                    onOpenPluginSheet={() => setShowPluginSheet(true)}
                                  />
                                </DetailPanel>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })()}
                  </>,
                )}
              </section>

              {extraFields.length > 0 && (
                <details className="rounded-lg border border-border p-3">
                  <summary className="cursor-pointer text-sm font-medium">高级配置</summary>
                  <p className="mt-2 text-xs text-muted-foreground">
                    仅用于没有专用表单的额外请求配置。JSON 中的 0、false 和空列表均会保留。
                  </p>
                  <div className="mt-3 space-y-4">
                    {extraFields.map(field => (
                      <div key={field}>
                        {inheritedField(
                          field,
                          field.slice(12),
                          <label className="block text-xs">
                            {field.slice(12)}
                            <textarea
                              aria-label={`${field.slice(12)} JSON 覆写`}
                              value={
                                overrideDrafts[field] ??
                                JSON.stringify(currentKeyPluginPreferences[field.slice(12)] ?? null, null, 2)
                              }
                              onChange={event =>
                                setOverrideDrafts(previous => ({ ...previous, [field]: event.target.value }))
                              }
                              className="mt-2 min-h-20 w-full rounded-lg border border-border bg-background p-2 font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                            />
                          </label>,
                        )}
                      </div>
                    ))}
                  </div>
                </details>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 bg-muted/30 border-t border-border flex justify-end gap-3">
              <Dialog.Close className="px-4 py-2 text-sm font-medium text-foreground bg-muted hover:bg-muted/80 rounded-lg">
                取消
              </Dialog.Close>
              <button
                onClick={handleSave}
                className="px-4 py-2 text-sm font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-lg flex items-center gap-1.5"
              >
                <Save className="w-4 h-4" /> 保存
              </button>
            </div>

            {/* Plugin Tab Button */}
            {!showPluginSheet && !isInherited('preferences.enabled_plugins') && (
              <button
                onClick={() => setShowPluginSheet(true)}
                className="absolute hidden sm:flex flex-col items-center gap-1.5 py-4 w-8 bg-muted border border-border border-r-0 rounded-l-lg cursor-pointer transition-all hover:bg-emerald-500/10 hover:w-9"
                style={{
                  left: 0,
                  top: '25%',
                  transform: 'translate(-100%, -50%)',
                  writingMode: 'vertical-rl',
                  textOrientation: 'mixed',
                }}
              >
                <Puzzle className="w-4 h-4 text-emerald-500" style={{ writingMode: 'horizontal-tb' }} />
                <span className="text-xs font-semibold text-emerald-500 tracking-wider">插件</span>
                <span
                  className="text-[10px] font-medium bg-emerald-500 text-white rounded-full px-1.5 min-w-[18px] text-center"
                  style={{ writingMode: 'horizontal-tb' }}
                >
                  {formEnabledPlugins.length}
                </span>
              </button>
            )}

            <InterceptorSheet
              open={showPluginSheet && !isInherited('preferences.enabled_plugins')}
              onOpenChange={open => setShowPluginSheet(open && !isInherited('preferences.enabled_plugins'))}
              allPlugins={allPlugins}
              enabledPlugins={formEnabledPlugins}
              providerPreferences={currentKeyPluginPreferences}
              title="Key 插件配置"
              description="勾选要在本 API Key 启用的插件拦截器。可为每个插件配置参数，保存后会先写回当前 Key 编辑表单。"
              returnLabel="返回 Key 编辑"
              onUpdate={handleKeyPluginSheetUpdate}
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <FetchModelsDialog
        open={isFetchModelsOpen}
        onOpenChange={setIsFetchModelsOpen}
        formGroups={formGroups}
        fetchedModels={fetchedModels}
        filteredFetchedModels={filteredFetchedModels}
        selectedModels={selectedModels}
        formModels={formModels}
        modelSearchQuery={modelSearchQuery}
        onModelSearchChange={setModelSearchQuery}
        onToggleModelSelect={toggleModelSelect}
        onSelectAllVisible={selectAllVisible}
        onDeselectAllVisible={deselectAllVisible}
        onConfirm={confirmFetchModels}
      />

      <AddCreditsDialog
        open={isCreditsOpen}
        onOpenChange={setIsCreditsOpen}
        targetKey={creditsTargetKey}
        amount={creditsAmount}
        onAmountChange={setCreditsAmount}
        onConfirm={handleAddCredits}
      />

      <BranchUsageSheet
        branchUsageKey={branchUsageKey}
        token={token}
        onClose={closeBranchUsage}
      />

      {/* Key Analytics Sheet (lazy-loaded on first open) */}
      {analyticsMounted && (
        <Suspense fallback={null}>
          <LazyKeyAnalyticsSheet
            open={analyticsOpen}
            onOpenChange={handleAnalyticsOpenChange}
            apiKeyValue={analyticsKey?.api || ''}
            apiKeyName={analyticsKey?.name}
          />
        </Suspense>
      )}
    </div>
  );
}
