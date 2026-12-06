// 匹配后端 LogEntry 模型
export interface LogEntry {
  id: number;
  timestamp: string;
  endpoint?: string;
  client_ip?: string;
  provider?: string;
  model?: string;
  api_key_prefix?: string;
  process_time?: number;
  first_response_time?: number;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cached_tokens?: number;
  cache_creation_tokens?: number;
  prompt_price?: number;
  completion_price?: number;
  success: boolean;
  status_code?: number;
  is_flagged: boolean;
  provider_id?: string;
  provider_key_index?: number;
  api_key_name?: string;
  api_key_group?: string;
  retry_count?: number;
  retry_path?: string;
  request_headers?: string;
  request_body?: string;
  upstream_request_headers?: string;
  upstream_request_body?: string;
  upstream_response_headers?: string;
  upstream_response_body?: string;
  response_body?: string;
  raw_data_expires_at?: string;
}

export type RetryHop = {
  provider?: string;
  status_code?: number | null;
  error?: string;
};

export interface ParsedToolCall {
  id: string;
  name: string;
  args: string;
}

export interface ParsedResponsePayload {
  content: string;
  reasoning: string;
  model?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  usage?: any;
  toolCalls?: ParsedToolCall[];
}

export interface ParsedRequestPayload {
  model?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  messages: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  meta?: Record<string, any>;
}

export const TIME_PRESETS = [
  { label: '1h', hours: 1 },
  { label: '6h', hours: 6 },
  { label: '24h', hours: 24 },
  { label: '3d', hours: 72 },
  { label: '7d', hours: 168 },
] as const;

export const ROLE_STYLES: Record<string, { badge: string; bg: string; border: string }> = {
  system: { badge: 'bg-slate-500/20 text-slate-700 dark:text-slate-300', bg: 'bg-slate-500/5', border: 'border-slate-500/15' },
  user: { badge: 'bg-blue-500/20 text-blue-700 dark:text-blue-300', bg: 'bg-blue-500/5', border: 'border-blue-500/15' },
  assistant: { badge: 'bg-emerald-500/20 text-emerald-700 dark:text-emerald-300', bg: 'bg-emerald-500/5', border: 'border-emerald-500/15' },
  tool: { badge: 'bg-violet-500/20 text-violet-700 dark:text-violet-300', bg: 'bg-violet-500/5', border: 'border-violet-500/15' },
  info: { badge: 'bg-amber-500/20 text-amber-700 dark:text-amber-300', bg: 'bg-amber-500/5', border: 'border-amber-500/15 border-dashed' },
};
