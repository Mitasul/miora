import { memo, useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight } from 'lucide-react';
import { ParsedToolCall, ROLE_STYLES, RetryHop } from './types';
import {
  buildCollapsedPreview,
  extractTextContent,
  formatJsonBestEffort,
  getHttpCodeColor,
  normalizeBody,
  parseAnthropicSSE,
  parseNonStreamResponse,
  parseRequestPayload,
  parseSSEResponse,
} from './logParsers';

export const InfoItem = memo(function InfoItem({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="space-y-0.5">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={`text-sm text-foreground truncate ${mono ? 'font-mono' : ''}`} title={value}>
        {value}
      </div>
    </div>
  );
});

export const JsonAccordion = memo(function JsonAccordion({
  title,
  data,
  icon,
  defaultOpen = false,
}: {
  title: string;
  data?: string;
  icon?: ReactNode;
  defaultOpen?: boolean;
}) {
  const [isOpen, setIsOpen] = useState(defaultOpen);
  const previewText = useMemo(() => (!isOpen && data ? buildCollapsedPreview(data) : ''), [isOpen, data]);
  const formatted = useMemo(() => (isOpen && data ? formatJsonBestEffort(data).formatted : ''), [isOpen, data]);

  if (!data) return null;

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <div
        className="flex items-center gap-2 px-3 py-2 bg-muted/50 cursor-pointer hover:bg-muted transition-colors"
        onClick={() => setIsOpen(!isOpen)}
      >
        <div className="flex-shrink-0 text-muted-foreground">
          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {icon}
          {title}
        </div>
        {!isOpen && <div className="flex-1 text-xs font-mono text-muted-foreground/60 truncate ml-2">{previewText}</div>}
      </div>
      {isOpen && (
        <pre className="bg-background p-3 text-xs font-mono text-foreground overflow-x-auto whitespace-pre-wrap max-h-80 overflow-y-auto border-t border-border">
          {formatted}
        </pre>
      )}
    </div>
  );
});

export const MessageBubble = memo(function MessageBubble({
  role,
  content,
  name,
  toolCallId,
  toolCalls,
}: {
  role: string;
  content: string;
  name?: string;
  toolCallId?: string;
  toolCalls?: Array<{ id: string; type: string; function: { name: string; arguments: string } }>;
}) {
  const [expanded, setExpanded] = useState(false);
  const s = ROLE_STYLES[role] || ROLE_STYLES.user;
  const isLong = content.length > 600;

  return (
    <div className={`rounded-lg border ${s.border} ${s.bg} p-2.5 space-y-1.5`}>
      <div className="flex items-center gap-2 flex-wrap">
        <span className={`text-[10px] font-bold uppercase tracking-wider px-1.5 py-0.5 rounded ${s.badge}`}>
          {role}
        </span>
        {name && <span className="text-[10px] font-mono text-muted-foreground">{name}</span>}
        {toolCallId && (
          <span className="text-[10px] font-mono text-muted-foreground truncate max-w-[200px]">id:{toolCallId}</span>
        )}
        {content && <span className="text-[10px] text-muted-foreground ml-auto">{content.length} chars</span>}
      </div>
      {content && (
        <pre className="text-xs text-foreground whitespace-pre-wrap break-words leading-relaxed">
          {isLong && !expanded ? content.slice(0, 600) : content}
        </pre>
      )}
      {isLong && (
        <button onClick={() => setExpanded(!expanded)} className="text-[10px] text-primary hover:underline">
          {expanded ? '\u2191 Collapse' : `\u2193 Expand (${content.length} chars)`}
        </button>
      )}
      {toolCalls?.map((tc, i) => (
        <div key={i} className="rounded border border-violet-500/15 bg-violet-500/5 p-2 mt-1">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase px-1 py-0.5 rounded bg-violet-500/20 text-violet-700 dark:text-violet-300">
              call
            </span>
            <span className="text-xs font-mono text-foreground">{tc.function.name}</span>
          </div>
          <pre className="text-[11px] font-mono text-foreground/80 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
            {(() => {
              try {
                return JSON.stringify(JSON.parse(tc.function.arguments), null, 2);
              } catch {
                return tc.function.arguments;
              }
            })()}
          </pre>
        </div>
      ))}
    </div>
  );
});

export const ResponseContentView = memo(function ResponseContentView({
  content,
  reasoning,
  model,
  usage,
  toolCalls,
}: {
  content: string;
  reasoning: string;
  model?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  usage?: any;
  toolCalls?: ParsedToolCall[];
}) {
  const [showThinking, setShowThinking] = useState(false);

  return (
    <div className="bg-background p-3 space-y-2">
      <div className="flex flex-wrap gap-1.5 pb-2 border-b border-border text-[10px] font-mono">
        {model && (
          <span className="px-1.5 py-0.5 rounded bg-muted border border-border text-muted-foreground">
            model: <span className="text-foreground">{model}</span>
          </span>
        )}
        {usage?.prompt_tokens != null && (
          <span className="px-1.5 py-0.5 rounded bg-muted border border-border text-muted-foreground">
            in: <span className="text-foreground">{usage.prompt_tokens}</span>
          </span>
        )}
        {usage?.completion_tokens != null && (
          <span className="px-1.5 py-0.5 rounded bg-muted border border-border text-muted-foreground">
            out: <span className="text-foreground">{usage.completion_tokens}</span>
          </span>
        )}
        {usage?.prompt_tokens_details?.cached_tokens > 0 && (
          <span className="px-1.5 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/20 text-emerald-700 dark:text-emerald-400">
            cached: {usage.prompt_tokens_details.cached_tokens}
          </span>
        )}
      </div>
      {reasoning && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 overflow-hidden">
          <div
            className="flex items-center gap-2 px-2.5 py-1.5 cursor-pointer hover:bg-amber-500/10 transition-colors"
            onClick={() => setShowThinking(!showThinking)}
          >
            {showThinking ? (
              <ChevronDown className="w-3 h-3 text-muted-foreground" />
            ) : (
              <ChevronRight className="w-3 h-3 text-muted-foreground" />
            )}
            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-700 dark:text-amber-400">
              Thinking
            </span>
            <span className="text-[10px] text-muted-foreground">{reasoning.length} chars</span>
          </div>
          {showThinking && (
            <pre className="px-2.5 pb-2.5 text-xs text-foreground/80 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
              {reasoning}
            </pre>
          )}
        </div>
      )}
      {content && (
        <div className="rounded-lg border border-emerald-500/20 bg-emerald-500/5 p-2.5">
          <div className="flex items-center gap-2 mb-1.5">
            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-700 dark:text-emerald-400">
              Content
            </span>
            <span className="text-[10px] text-muted-foreground">{content.length} chars</span>
          </div>
          <pre className="text-xs text-foreground whitespace-pre-wrap break-words leading-relaxed">{content}</pre>
        </div>
      )}
      {toolCalls?.map((tc, i) => (
        <div key={i} className="rounded-lg border border-violet-500/20 bg-violet-500/5 p-2.5">
          <div className="flex items-center gap-2 mb-1">
            <span className="text-[10px] font-bold uppercase px-1.5 py-0.5 rounded bg-violet-500/20 text-violet-700 dark:text-violet-300">
              Tool Call
            </span>
            <span className="text-xs font-mono text-foreground">{tc.name}</span>
            {tc.id && <span className="text-[10px] font-mono text-muted-foreground truncate max-w-[200px]">{tc.id}</span>}
          </div>
          <pre className="text-xs font-mono text-foreground/80 whitespace-pre-wrap break-words max-h-40 overflow-y-auto">
            {(() => {
              try {
                return JSON.stringify(JSON.parse(tc.args), null, 2);
              } catch {
                return tc.args;
              }
            })()}
          </pre>
        </div>
      ))}
    </div>
  );
});

export const BodyAccordion = memo(function BodyAccordion({
  title,
  data,
  icon,
  variant,
}: {
  title: string;
  data?: string;
  icon?: ReactNode;
  variant: 'request' | 'response';
}) {
  const [isOpen, setIsOpen] = useState(false);
  const [showRaw, setShowRaw] = useState(false);

  const previewText = useMemo(() => (!isOpen && data ? buildCollapsedPreview(data) : ''), [isOpen, data]);

  const { canParse, parsedView, formatted } = useMemo(() => {
    if (!isOpen || !data) {
      return { canParse: false, parsedView: null as ReactNode, formatted: '' };
    }
    const normalized = normalizeBody(data);
    const eligible =
      variant === 'request'
        ? normalized.includes('"messages"') || normalized.includes('"contents"')
        : normalized.includes('data: ') ||
          normalized.includes('data:') ||
          normalized.includes('"choices"') ||
          normalized.includes('"candidates"') ||
          normalized.includes('"message_start"') ||
          normalized.includes('"type":"message"');

    let view: ReactNode = null;
    if (!showRaw && eligible) {
      if (variant === 'request') {
        const payload = parseRequestPayload(normalized);
        if (payload?.messages) {
          const chips: Array<{ k: string; v: string }> = [];
          if (payload.model) chips.push({ k: 'model', v: payload.model });
          if (payload.meta?.temperature != null) chips.push({ k: 'temp', v: String(payload.meta.temperature) });
          if (payload.meta?.max_tokens) chips.push({ k: 'max_tokens', v: String(payload.meta.max_tokens) });
          if (payload.meta?.stream != null) chips.push({ k: 'stream', v: String(payload.meta.stream) });
          chips.push({ k: 'messages', v: String(payload.messages.length) });
          if (payload.meta?.tools) chips.push({ k: 'tools', v: String(payload.meta.tools.length) });
          view = (
            <div className="bg-background p-3 space-y-2">
              <div className="flex flex-wrap gap-1.5 pb-2 border-b border-border">
                {chips.map(c => (
                  <span
                    key={c.k}
                    className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-muted border border-border text-muted-foreground"
                  >
                    {c.k}: <span className="text-foreground">{c.v}</span>
                  </span>
                ))}
              </div>
              {/* eslint-disable-next-line @typescript-eslint/no-explicit-any */}
              {payload.messages.map((msg: any, i: number) => (
                <MessageBubble
                  key={i}
                  role={msg.role || 'unknown'}
                  content={extractTextContent(msg.content)}
                  name={msg.name}
                  toolCallId={msg.tool_call_id}
                  toolCalls={msg.tool_calls}
                />
              ))}
            </div>
          );
        }
      } else {
        let parsed = parseAnthropicSSE(normalized);
        if (!parsed) parsed = parseSSEResponse(normalized);
        if (!parsed) parsed = parseNonStreamResponse(normalized);
        if (parsed) view = <ResponseContentView {...parsed} />;
      }
    }

    const rawFormatted = showRaw || !view ? formatJsonBestEffort(data).formatted : '';
    return { canParse: eligible, parsedView: view, formatted: rawFormatted };
  }, [isOpen, showRaw, data, variant]);

  if (!data) return null;

  return (
    <div className="border border-border rounded-lg overflow-hidden">
      <div
        className="flex items-center gap-2 px-3 py-2 bg-muted/50 cursor-pointer hover:bg-muted transition-colors"
        onClick={() => setIsOpen(!isOpen)}
      >
        <div className="flex-shrink-0 text-muted-foreground">
          {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
        </div>
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          {icon}
          {title}
        </div>
        {!isOpen && <div className="flex-1 text-xs font-mono text-muted-foreground/60 truncate ml-2">{previewText}</div>}
        {isOpen && canParse && (
          <button
            onClick={e => {
              e.stopPropagation();
              setShowRaw(!showRaw);
            }}
            className="ml-auto text-[10px] px-2 py-0.5 rounded border border-border text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
          >
            {showRaw ? '\u2728 Parsed' : '{ } Raw'}
          </button>
        )}
      </div>
      {isOpen && (
        <div className="border-t border-border max-h-[32rem] overflow-y-auto">
          {showRaw || !parsedView ? (
            <pre className="bg-background p-3 text-xs font-mono text-foreground overflow-x-auto whitespace-pre-wrap max-h-80 overflow-y-auto">
              {formatted}
            </pre>
          ) : (
            parsedView
          )}
        </div>
      )}
    </div>
  );
});

export const RetryPathView = memo(function RetryPathView({ retryPathJson }: { retryPathJson: string }) {
  const [openIndex, setOpenIndex] = useState<number | null>(null);
  const items = useMemo(() => {
    try {
      const parsed = JSON.parse(retryPathJson);
      return Array.isArray(parsed) ? (parsed as RetryHop[]) : null;
    } catch {
      return null;
    }
  }, [retryPathJson]);

  if (!items) {
    return (
      <pre className="bg-background border border-border p-3 rounded-lg text-xs font-mono text-foreground overflow-x-auto whitespace-pre-wrap">
        {retryPathJson}
      </pre>
    );
  }
  if (items.length === 0) {
    return <div className="text-sm text-muted-foreground">无重试记录</div>;
  }
  return (
    <div className="space-y-2">
      {items.map((hop, idx) => {
        const provider = hop.provider || '-';
        const code = hop.status_code;
        const error = hop.error || '';
        const isOpen = openIndex === idx;
        const preview = error.length > 120 ? `${error.slice(0, 120)}...` : error;
        return (
          <div key={`${provider}-${idx}`} className="border border-border rounded-lg overflow-hidden bg-background">
            <button
              type="button"
              onClick={() => setOpenIndex(prev => (prev === idx ? null : idx))}
              className="w-full text-left px-3 py-2 flex items-start gap-2 hover:bg-muted/50 transition-colors"
            >
              <div className="flex-shrink-0 text-xs font-mono text-muted-foreground mt-0.5">#{idx + 1}</div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-sm font-medium text-foreground truncate" title={provider}>
                    {provider}
                  </span>
                  <span className={`px-2 py-0.5 rounded text-xs font-mono border ${getHttpCodeColor(code)}`}>
                    {code ?? '-'}
                  </span>
                  {error && (
                    <span className="text-xs text-muted-foreground flex items-center gap-1">
                      <AlertTriangle className="w-3.5 h-3.5" />
                      <span className="truncate max-w-[520px]">{isOpen ? '展开查看错误详情' : preview}</span>
                    </span>
                  )}
                </div>
              </div>
              <div className="flex-shrink-0 text-muted-foreground mt-0.5">
                {isOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
              </div>
            </button>
            {isOpen && error && (
              <pre className="border-t border-border p-3 text-xs font-mono text-foreground whitespace-pre-wrap max-h-72 overflow-y-auto">
                {error}
              </pre>
            )}
          </div>
        );
      })}
    </div>
  );
});
