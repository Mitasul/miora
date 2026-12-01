import { useMemo, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';
import {
  buildEnabledPluginValue as buildPluginEntryValue,
  parseEnabledPluginValue,
  type EnabledPluginValue,
} from '../../lib/pluginEntries';
import { PluginParamsForm, type ParamSchema } from '../../components/PluginParamsForm';
import { KeyPluginStage } from './types';

export function parseEnabledPlugin(value: EnabledPluginValue) {
  return parseEnabledPluginValue(value);
}

export function buildEnabledPluginValue(name: string, opts: string): EnabledPluginValue {
  return buildPluginEntryValue(name, opts);
}

export function DetailPanel({
  icon,
  title,
  desc,
  children,
}: {
  icon: ReactNode;
  title: string;
  desc: string;
  children: ReactNode;
}) {
  return (
    <>
      <div className="flex items-center gap-2 px-4 py-2.5 border-b border-border">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        <span className="text-sm font-semibold">{title}</span>
        <span className="text-xs text-muted-foreground ml-auto">{desc}</span>
      </div>
      <div className="p-4">{children}</div>
    </>
  );
}

export function PluginCard({
  name,
  opts,
  hasOpts,
  description,
  paramsSchema,
  paramsHint,
  onRemove,
  onOptsChange,
}: {
  name: string;
  opts?: string;
  hasOpts: boolean;
  description?: string;
  paramsSchema?: ParamSchema[];
  paramsHint?: string;
  onRemove: () => void;
  onOptsChange: (opts: string) => void;
}) {
  const schema = Array.isArray(paramsSchema) ? paramsSchema : [];
  const shouldShowParams = schema.length > 0 || hasOpts;

  return (
    <div className="bg-card border border-border rounded-md px-3 py-2">
      <div className="flex items-start gap-1.5">
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 flex-shrink-0 mt-1.5" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="text-xs font-semibold truncate">{name}</span>
            {description && <span className="text-[10px] text-muted-foreground truncate ml-auto">{description}</span>}
          </div>
          {opts && (
            <div className="flex gap-1 mt-1.5 flex-wrap">
              {opts.split(',').map((o: string, j: number) => (
                <span key={j} className="bg-primary/10 text-primary text-[10px] px-1.5 py-0.5 rounded font-mono">
                  {o.trim()}
                </span>
              ))}
            </div>
          )}
          {shouldShowParams && (
            <div className="mt-1.5">
              <PluginParamsForm
                options={opts || ''}
                schema={schema}
                paramsHint={paramsHint}
                onChange={onOptsChange}
                size="compact"
              />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={onRemove}
          className="shrink-0 text-muted-foreground hover:text-destructive"
          title="移除插件"
        >
          <X className="w-3 h-3" />
        </button>
      </div>
    </div>
  );
}

export function PluginAddDropdown({
  stage,
  allPlugins,
  enabledPluginNames,
  openMenu,
  setOpenMenu,
  onAdd,
  onOpenPluginSheet,
}: {
  stage: KeyPluginStage;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  allPlugins: any[];
  enabledPluginNames: Set<string>;
  openMenu: string | null;
  setOpenMenu: (stage: string | null) => void;
  onAdd: (pluginName: string) => void;
  onOpenPluginSheet: () => void;
}) {
  const isOpen = openMenu === stage;
  const candidates = useMemo(() => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    return allPlugins.filter((plugin: any) => {
      const pluginName = String(plugin?.plugin_name || plugin?.name || '').trim();
      if (!pluginName || enabledPluginNames.has(pluginName)) return false;
      if (stage === 'inbound') {
        return (plugin.inbound_interceptors?.length ?? 0) > 0 || (plugin.channel_inbound_interceptors?.length ?? 0) > 0;
      }
      return (plugin.key_outbound_interceptors?.length ?? 0) > 0;
    });
  }, [allPlugins, enabledPluginNames, stage]);

  return (
    <div className="relative inline-flex" data-plugin-add-menu>
      <button
        type="button"
        onClick={() => setOpenMenu(isOpen ? null : stage)}
        className="text-xs text-primary hover:text-primary/80 flex items-center gap-1"
      >
        <Plus className="w-3.5 h-3.5" /> 添加
      </button>
      {isOpen && (
        <div className="absolute left-0 top-full z-30 mt-1 w-72 rounded-lg border border-border bg-card p-1 shadow-lg">
          <div className="max-h-56 overflow-y-auto py-1">
            {candidates.length === 0 ? (
              <div className="px-3 py-2 text-xs text-muted-foreground">没有可添加的插件。</div>
            ) : (
              // eslint-disable-next-line @typescript-eslint/no-explicit-any
              candidates.map((plugin: any) => (
                <button
                  key={plugin.plugin_name || plugin.name}
                  type="button"
                  onClick={() => onAdd(plugin.plugin_name || plugin.name)}
                  className="w-full rounded px-3 py-2 text-left hover:bg-muted"
                >
                  <div className="text-xs font-medium text-foreground">{plugin.plugin_name || plugin.name}</div>
                  {plugin.description && (
                    <div className="mt-0.5 truncate text-[10px] text-muted-foreground">{plugin.description}</div>
                  )}
                </button>
              ))
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setOpenMenu(null);
              onOpenPluginSheet();
            }}
            className="mt-1 w-full rounded border-t border-border px-3 py-2 text-left text-xs text-primary hover:bg-muted"
          >
            完整配置 →
          </button>
        </div>
      )}
    </div>
  );
}
