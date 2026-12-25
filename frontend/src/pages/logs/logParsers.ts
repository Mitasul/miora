import { LogEntry, ParsedRequestPayload, ParsedResponsePayload, ParsedToolCall } from './types';

const TRUNC_CN_RE = /\.{3}\s*\[截断[^\]]*\]\s*$/;
const TRUNC_EN_RE = /\.{3}\s*\[truncat[^\]]*\]\s*$/i;
const TRAILING_INCOMPLETE_STR_RE = /,\s*"[^"]*$/;
const TRAILING_COMMA_RE = /,\s*$/;
const OMITTED_ITEMS_RE = /^\[(?:\.{3}|\u2026)\s*(\d+)\s*\u66f4\u591a\u9879\]$/;
const COLLAPSE_WS_RE = /\s+/g;

export const getStatusColor = (success: boolean, code?: number): string => {
  if (success) return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
  if (code && code >= 400 && code < 500) return 'text-yellow-600 dark:text-yellow-500 bg-yellow-500/10 border-yellow-500/20';
  return 'text-red-600 dark:text-red-500 bg-red-500/10 border-red-500/20';
};

export const getHttpCodeColor = (code?: number | null): string => {
  if (code == null) return 'text-muted-foreground bg-muted/30 border-border';
  if (code >= 200 && code < 300) return 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20';
  if (code >= 400 && code < 500) return 'text-yellow-600 dark:text-yellow-500 bg-yellow-500/10 border-yellow-500/20';
  return 'text-red-600 dark:text-red-500 bg-red-500/10 border-red-500/20';
};

export const calculateSpeed = (log: LogEntry): { speed: string; color: string } | null => {
  if (!log.completion_tokens || !log.process_time) return null;
  const startTime = log.first_response_time || 0;
  const genTime = log.process_time - startTime;
  if (genTime <= 0) return null;
  const speed = log.completion_tokens / genTime;
  let color = 'text-muted-foreground';
  if (speed >= 80) color = 'text-purple-600 dark:text-purple-400';
  else if (speed >= 40) color = 'text-emerald-600 dark:text-emerald-400';
  else if (speed < 15) color = 'text-yellow-600 dark:text-yellow-500';
  return { speed: speed.toFixed(1), color };
};

// Token 紧凑格式化（列表扫视用 K/M 缩写，hover title 保留精确整数）
export const formatCompactTokens = (n?: number): string => {
  const val = n || 0;
  if (val >= 1_000_000) return `${(val / 1_000_000).toFixed(2)}M`;
  if (val >= 1_000) return `${(val / 1_000).toFixed(val >= 10_000 ? 1 : 2)}K`;
  return String(val);
};

export const formatTimestamp = (ts: string): string => {
  try {
    const date = new Date(ts);
    return date.toLocaleString('zh-CN', {
      month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
  } catch {
    return ts;
  }
};

export const formatFullTimestamp = (ts: string): string => {
  try {
    return new Date(ts).toLocaleString('zh-CN');
  } catch {
    return ts;
  }
};

export const toLocalDatetimeStr = (iso: string): string => {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  } catch {
    return '';
  }
};

export const fromLocalDatetimeStr = (local: string): string => {
  if (!local) return '';
  try {
    return new Date(local).toISOString();
  } catch {
    return '';
  }
};

export const formatJsonBestEffort = (raw: string): { formatted: string; isJson: boolean } => {
  const input = String(raw ?? '').trim();
  if (!input) return { formatted: '', isJson: false };
  try {
    let parsed: unknown = JSON.parse(input);
    if (typeof parsed === 'string') {
      const inner = parsed.trim();
      try {
        parsed = JSON.parse(inner);
      } catch {
        return { formatted: inner, isJson: false };
      }
    }
    if (parsed === null) return { formatted: 'null', isJson: true };
    if (typeof parsed === 'object') return { formatted: JSON.stringify(parsed, null, 2), isJson: true };
    return { formatted: String(parsed), isJson: false };
  } catch {
    return { formatted: raw, isJson: false };
  }
};

/** DB 有时把 body 存为 JSON 转义字符串（\n \" 等字面量），需要先还原。 */
export const normalizeBody = (raw: string): string => {
  const t = raw.trim();
  if (!t) return t;
  try {
    const p = JSON.parse(t);
    if (typeof p === 'string') return p;
    return t;
  } catch {
    // ignore parse failure
  }
  if (t.includes('\\n') && !t.includes('\n')) {
    return t.replace(/\\n/g, '\n').replace(/\\"/g, '"');
  }
  return t;
};

export const buildCollapsedPreview = (raw: string): string => {
  const sample = raw.slice(0, 240).replace(COLLAPSE_WS_RE, ' ').trim();
  return sample.length > 80 ? `${sample.slice(0, 80)}...` : sample;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const extractTextContent = (content: any): string => {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map(p => {
        if (typeof p === 'string') return p;
        if (p.type === 'text') return p.text || '';
        if (p.type === 'image_url') return '[\uD83D\uDDBC Image]';
        if (p.type === 'tool_use') return `[Tool: ${p.name}]\n${JSON.stringify(p.input, null, 2)}`;
        if (p.type === 'tool_result') {
          return `[Result]\n${typeof p.content === 'string' ? p.content : JSON.stringify(p.content, null, 2)}`;
        }
        return JSON.stringify(p, null, 2);
      })
      .join('\n');
  }
  return content == null ? '' : JSON.stringify(content, null, 2);
};

/** Try to fix truncated JSON: close open brackets/braces */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export const tryFixTruncatedJson = (raw: string): any => {
  try {
    return JSON.parse(raw);
  } catch {
    // fallback to repair
  }
  let s = raw.replace(TRUNC_CN_RE, '').replace(TRUNC_EN_RE, '');
  s = s.replace(TRAILING_INCOMPLETE_STR_RE, '').replace(TRAILING_COMMA_RE, '');
  const opens: string[] = [];
  let inStr = false;
  let esc = false;
  for (const ch of s) {
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{' || ch === '[') opens.push(ch);
    else if (ch === '}' && opens.length && opens[opens.length - 1] === '{') opens.pop();
    else if (ch === ']' && opens.length && opens[opens.length - 1] === '[') opens.pop();
  }
  if (inStr) s += '"';
  for (let i = opens.length - 1; i >= 0; i--) {
    s += opens[i] === '{' ? '}' : ']';
  }
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
};

export const parseRequestPayload = (raw: string): ParsedRequestPayload | null => {
  try {
    let p = tryFixTruncatedJson(raw);
    if (typeof p === 'string') p = tryFixTruncatedJson(p);
    if (!p) return null;

    if (p?.messages && Array.isArray(p.messages)) {
      const { model, messages, system, ...meta } = p;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const allMessages: any[] = [];
      if (system) {
        const sysText =
          typeof system === 'string'
            ? system
            : Array.isArray(system)
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            ? system.map((b: any) => b.text || JSON.stringify(b)).join('\n')
            : JSON.stringify(system);
        allMessages.push({ role: 'system', content: sysText });
      }
      for (const msg of messages) {
        if (typeof msg === 'string') {
          const truncMatch = msg.match(OMITTED_ITEMS_RE);
          if (truncMatch) {
            allMessages.push({ role: 'info', content: `[\u5df2\u7701\u7565 ${truncMatch[1]} \u6761\u6d88\u606f]` });
          } else {
            allMessages.push({ role: 'unknown', content: msg });
          }
        } else if (msg && typeof msg === 'object') {
          allMessages.push(msg);
        }
      }
      return { model, messages: allMessages, meta };
    }

    if (p?.contents && Array.isArray(p.contents)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const messages: any[] = [];
      if (p.systemInstruction?.parts) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const text = p.systemInstruction.parts.map((pt: any) => pt.text || '').join('');
        if (text) messages.push({ role: 'system', content: text });
      }
      for (const c of p.contents) {
        if (typeof c === 'string') {
          const truncMatch = c.match(OMITTED_ITEMS_RE);
          if (truncMatch) {
            messages.push({ role: 'info', content: `[\u5df2\u7701\u7565 ${truncMatch[1]} \u6761\u6d88\u606f]` });
          } else {
            messages.push({ role: 'unknown', content: c });
          }
          continue;
        }
        const text =
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          c.parts?.map((pt: any) => {
            if (pt.text) return pt.text;
            if (pt.inlineData) return '[Image]';
            return JSON.stringify(pt);
          }).join('') || '';
        messages.push({ role: c.role || 'user', content: text });
      }
      const { contents: _contents, systemInstruction: _systemInstruction, generationConfig, ...rest } = p;
      const meta = { ...rest, ...(generationConfig || {}) };
      return { model: p.model, messages, meta };
    }
  } catch {
    // ignore parse failure
  }
  return null;
};

export const parseSSEResponse = (raw: string): ParsedResponsePayload | null => {
  if (!raw.includes('data: ') && !raw.includes('data:')) return null;
  let content = '';
  let reasoning = '';
  let model = '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let usage: any = null;
  const tcMap = new Map<number, ParsedToolCall>();
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('data: ') && !t.startsWith('data:')) continue;
    const jsonStr = t.slice(t.indexOf(':') + 1).trim();
    if (!jsonStr || jsonStr === '[DONE]') continue;
    try {
      const c = JSON.parse(jsonStr);
      if (!model && c.model) model = c.model;
      const d = c.choices?.[0]?.delta;
      if (d?.content) content += d.content;
      if (d?.reasoning_content) reasoning += d.reasoning_content;
      if (d?.tool_calls) {
        for (const tc of d.tool_calls) {
          const idx = tc.index ?? 0;
          if (!tcMap.has(idx)) tcMap.set(idx, { id: '', name: '', args: '' });
          const e = tcMap.get(idx)!;
          if (tc.id) e.id = tc.id;
          if (tc.function?.name) e.name = tc.function.name;
          if (tc.function?.arguments) e.args += tc.function.arguments;
        }
      }
      if (c.usage) usage = c.usage;
      const parts = c.candidates?.[0]?.content?.parts;
      if (parts) {
        for (const pt of parts) {
          if (pt.thought) reasoning += pt.text || '';
          else if (pt.text) content += pt.text;
        }
      }
      if (c.usageMetadata && !usage) {
        usage = {
          prompt_tokens: c.usageMetadata.promptTokenCount,
          completion_tokens: c.usageMetadata.candidatesTokenCount,
          total_tokens: c.usageMetadata.totalTokenCount,
        };
      }
    } catch {
      // ignore malformed SSE chunk
    }
  }
  if (!content && !reasoning && tcMap.size === 0) return null;
  return {
    content,
    reasoning,
    model: model || undefined,
    usage,
    toolCalls: tcMap.size > 0 ? [...tcMap.values()] : undefined,
  };
};

export const parseAnthropicSSE = (raw: string): ParsedResponsePayload | null => {
  if (!raw.includes('message_start') && !raw.includes('content_block_delta')) return null;
  let content = '';
  let reasoning = '';
  let model = '';
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let usage: any = null;
  const blockTypes = new Map<number, string>();
  const blockAccum = new Map<number, string>();
  const tcInfo = new Map<number, { id: string; name: string }>();
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t.startsWith('data:')) continue;
    const jsonStr = t.slice(t.indexOf(':') + 1).trim();
    if (!jsonStr) continue;
    try {
      const d = JSON.parse(jsonStr);
      if (d.type === 'message_start') {
        model = d.message?.model || '';
        if (d.message?.usage) usage = { ...d.message.usage };
      } else if (d.type === 'content_block_start') {
        const idx = d.index ?? 0;
        const btype = d.content_block?.type || 'text';
        blockTypes.set(idx, btype);
        blockAccum.set(idx, '');
        if (btype === 'tool_use') {
          tcInfo.set(idx, { id: d.content_block?.id || '', name: d.content_block?.name || '' });
        }
      } else if (d.type === 'content_block_delta') {
        const idx = d.index ?? 0;
        const delta = d.delta;
        if (delta?.type === 'text_delta') blockAccum.set(idx, (blockAccum.get(idx) || '') + (delta.text || ''));
        else if (delta?.type === 'thinking_delta') blockAccum.set(idx, (blockAccum.get(idx) || '') + (delta.thinking || ''));
        else if (delta?.type === 'input_json_delta') blockAccum.set(idx, (blockAccum.get(idx) || '') + (delta.partial_json || ''));
      } else if (d.type === 'message_delta') {
        if (d.usage) usage = { ...usage, ...d.usage };
      }
    } catch {
      // ignore malformed event
    }
  }
  const toolCalls: ParsedToolCall[] = [];
  for (const [idx, btype] of blockTypes) {
    const text = blockAccum.get(idx) || '';
    if (btype === 'thinking') reasoning += text;
    else if (btype === 'text') content += text;
    else if (btype === 'tool_use') {
      const info = tcInfo.get(idx);
      toolCalls.push({ id: info?.id || '', name: info?.name || '', args: text });
    }
  }
  if (!content && !reasoning && toolCalls.length === 0) return null;
  return {
    content,
    reasoning,
    model: model || undefined,
    usage,
    toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
  };
};

export const parseNonStreamResponse = (raw: string): ParsedResponsePayload | null => {
  try {
    let p = tryFixTruncatedJson(raw);
    if (typeof p === 'string') p = tryFixTruncatedJson(p);
    if (!p) return null;

    const msg = p?.choices?.[0]?.message;
    if (msg) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tcs: ParsedToolCall[] | undefined = msg.tool_calls?.map((tc: any) => ({
        id: tc.id || '',
        name: tc.function?.name || '',
        args:
          typeof tc.function?.arguments === 'string'
            ? tc.function.arguments
            : JSON.stringify(tc.function?.arguments || {}),
      }));
      return {
        content: msg.content || '',
        reasoning: msg.reasoning_content || '',
        model: p.model,
        usage: p.usage,
        toolCalls: tcs?.length ? tcs : undefined,
      };
    }

    if (p?.type === 'message' && Array.isArray(p?.content)) {
      let content = '';
      let reasoning = '';
      const toolCalls: ParsedToolCall[] = [];
      for (const block of p.content) {
        if (block.type === 'text') content += block.text || '';
        else if (block.type === 'thinking') reasoning += block.thinking || '';
        else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id || '',
            name: block.name || '',
            args: JSON.stringify(block.input || {}, null, 2),
          });
        }
      }
      return {
        content,
        reasoning,
        model: p.model,
        usage: p.usage,
        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
      };
    }

    const parts = p?.candidates?.[0]?.content?.parts;
    if (parts) {
      let content = '';
      let reasoning = '';
      for (const pt of parts) {
        if (pt.thought) reasoning += pt.text || '';
        else if (pt.text) content += pt.text;
      }
      const usage = p.usageMetadata
        ? {
            prompt_tokens: p.usageMetadata.promptTokenCount,
            completion_tokens: p.usageMetadata.candidatesTokenCount,
            total_tokens: p.usageMetadata.totalTokenCount,
          }
        : undefined;
      return { content, reasoning, model: p.modelVersion, usage, toolCalls: undefined };
    }
  } catch {
    // ignore parse failure
  }
  return null;
};
