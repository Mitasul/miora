import { Suspense, lazy, memo } from 'react';
import { Check, Search, Wallet, X } from 'lucide-react';
import * as Dialog from '@radix-ui/react-dialog';
import { ApiKeyData } from './types';

const LazyKeyBranchUsage = lazy(() =>
  import('../../components/KeyBranchUsage').then(m => ({ default: m.KeyBranchUsage }))
);

export const FetchModelsDialog = memo(function FetchModelsDialog({
  open,
  onOpenChange,
  formGroups,
  fetchedModels,
  filteredFetchedModels,
  selectedModels,
  formModels,
  modelSearchQuery,
  onModelSearchChange,
  onToggleModelSelect,
  onSelectAllVisible,
  onDeselectAllVisible,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  formGroups: string[];
  fetchedModels: string[];
  filteredFetchedModels: string[];
  selectedModels: Set<string>;
  formModels: string[];
  modelSearchQuery: string;
  onModelSearchChange: (q: string) => void;
  onToggleModelSelect: (model: string) => void;
  onSelectAllVisible: () => void;
  onDeselectAllVisible: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/60 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] max-w-[95vw] max-h-[80vh] bg-background border border-border rounded-xl shadow-2xl z-50 flex flex-col">
          <div className="p-5 border-b border-border">
            <Dialog.Title className="text-lg font-bold text-foreground">选择模型</Dialog.Title>
            <p className="text-sm text-muted-foreground mt-1">当前分组: {formGroups.join(', ')}</p>
          </div>

          <div className="p-4 border-b border-border">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
              <input
                type="text"
                value={modelSearchQuery}
                onChange={e => onModelSearchChange(e.target.value)}
                placeholder="搜索模型名称..."
                className="w-full bg-muted border border-border pl-10 pr-4 py-2.5 rounded-full text-sm text-foreground"
              />
            </div>
          </div>

          <div className="p-4 border-b border-border flex items-center justify-between">
            <span className="text-sm text-muted-foreground">
              显示 {filteredFetchedModels.length} / {fetchedModels.length} 个模型，已选 {selectedModels.size} 个
            </span>
            <div className="flex gap-2">
              <button onClick={onSelectAllVisible} className="text-sm text-primary hover:underline">
                全选
              </button>
              <button onClick={onDeselectAllVisible} className="text-sm text-muted-foreground hover:text-foreground">
                全不选
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto max-h-[360px]">
            {filteredFetchedModels.map(model => {
              const isSelected = selectedModels.has(model);
              const isExisting = formModels.includes(model);
              return (
                <div
                  key={model}
                  onClick={() => onToggleModelSelect(model)}
                  className="px-4 py-2.5 flex items-center hover:bg-muted cursor-pointer border-b border-border last:border-b-0"
                >
                  <div
                    className={`w-5 h-5 rounded border-2 flex items-center justify-center mr-3 transition-colors ${
                      isSelected ? 'bg-primary border-primary' : 'border-muted-foreground/50'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 text-primary-foreground" />}
                  </div>
                  <span className="flex-1 font-mono text-sm text-foreground truncate">{model}</span>
                  {isExisting && <span className="text-xs bg-primary/20 text-primary px-2 py-0.5 rounded">已添加</span>}
                </div>
              );
            })}
          </div>

          <div className="p-4 border-t border-border flex justify-end gap-3">
            <Dialog.Close className="px-4 py-2 text-sm font-medium text-foreground bg-muted hover:bg-muted/80 rounded-lg">
              取消
            </Dialog.Close>
            <button
              onClick={onConfirm}
              className="px-4 py-2 text-sm font-medium text-primary-foreground bg-primary hover:bg-primary/90 rounded-lg"
            >
              确认选择 ({selectedModels.size})
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
});

export const AddCreditsDialog = memo(function AddCreditsDialog({
  open,
  onOpenChange,
  targetKey,
  amount,
  onAmountChange,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  targetKey: string;
  amount: string;
  onAmountChange: (v: string) => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/60 z-50" />
        <Dialog.Content className="fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[400px] max-w-[95vw] bg-background border border-border rounded-xl shadow-2xl z-50 p-6">
          <Dialog.Title className="text-lg font-bold text-foreground flex items-center gap-2 mb-4">
            <Wallet className="w-5 h-5 text-emerald-500" /> 为 API Key 添加额度
          </Dialog.Title>

          <div className="text-sm text-muted-foreground break-all bg-muted p-3 rounded-lg font-mono border border-border mb-4">
            目标: {targetKey.slice(0, 15)}...
          </div>

          <div className="mb-6">
            <label className="text-sm font-medium text-foreground mb-1.5 block">增加额度</label>
            <input
              type="number"
              value={amount}
              onChange={e => onAmountChange(e.target.value)}
              placeholder="例如 100"
              autoFocus
              className="w-full bg-background border border-border focus:border-emerald-500 px-3 py-2.5 rounded-lg text-sm text-foreground"
            />
            <p className="text-xs text-muted-foreground mt-2">单位与统计模块中的 credits 相同，必须为正数</p>
          </div>

          <div className="flex justify-end gap-3">
            <Dialog.Close className="px-4 py-2 text-sm font-medium text-foreground bg-muted hover:bg-muted/80 rounded-lg">
              取消
            </Dialog.Close>
            <button
              onClick={onConfirm}
              className="px-4 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg"
            >
              确认添加
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
});

export const BranchUsageSheet = memo(function BranchUsageSheet({
  branchUsageKey,
  token,
  onClose,
}: {
  branchUsageKey: ApiKeyData | null;
  token: string | null;
  onClose: () => void;
}) {
  return (
    <Dialog.Root
      open={branchUsageKey !== null}
      onOpenChange={open => {
        if (!open) onClose();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 bg-black/60 z-40" />
        <Dialog.Content className="fixed right-0 top-0 z-50 h-full w-full max-w-xl space-y-4 overflow-y-auto border-l border-border bg-background p-5 shadow-xl">
          <div className="flex items-center justify-between">
            <Dialog.Title className="text-lg font-semibold">用量汇总</Dialog.Title>
            <Dialog.Close aria-label="关闭用量汇总" className="rounded p-2 hover:bg-muted">
              <X className="h-4 w-4" />
            </Dialog.Close>
          </div>
          <Dialog.Description className="text-sm text-muted-foreground">
            查看当前 Key 直接调用或包含下级的历史用量。
          </Dialog.Description>
          {branchUsageKey?.id && token && (
            <Suspense fallback={<div className="py-8 text-sm text-muted-foreground">正在加载用量汇总...</div>}>
              <LazyKeyBranchUsage
                id={branchUsageKey.id}
                token={token}
                name={branchUsageKey.name || '当前 Key'}
              />
            </Suspense>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
});
