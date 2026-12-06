export const formatTokens = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return Math.round(n).toLocaleString();
};

export const formatAxisTokens = (n: number): string => {
  if (!Number.isFinite(n) || n <= 0) return '0';
  if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(1)}B`;
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}K`;
  return String(Math.round(n));
};

export const formatCost = (n: number): string => {
  if (!n || n === 0) return '$0.00';
  if (n >= 1) return `$${n.toFixed(2)}`;
  if (n >= 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(6)}`;
};

export const formatRangeWindow = (startIso?: string, endIso?: string): string => {
  if (!startIso || !endIso) return '';
  try {
    const s = new Date(startIso);
    const e = new Date(endIso);
    const fmt = (d: Date) =>
      `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    return `${fmt(s)}→${fmt(e)}`;
  } catch {
    return '';
  }
};

export const formatClockTime = (isoStr?: string): string => {
  if (!isoStr) return '--:--:--';
  try {
    const s = isoStr.includes('T') ? isoStr : isoStr.replace(' ', 'T') + (isoStr.endsWith('Z') ? '' : 'Z');
    const d = new Date(s);
    if (isNaN(d.getTime())) return isoStr.slice(11, 19) || isoStr;
    return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
  } catch {
    return '--:--:--';
  }
};

export const getHeatmapCellColor = (reqs: number, maxReqs: number): string => {
  if (reqs <= 0) return 'bg-muted/70 dark:bg-[#2a2927]';
  const ratio = reqs / maxReqs;
  if (ratio < 0.15) return 'bg-[#6b4c3e]';
  if (ratio < 0.4) return 'bg-[#9a5b42]';
  if (ratio < 0.7) return 'bg-[#c96a48]';
  return 'bg-[#ef7d52] shadow-[0_0_6px_rgba(239,125,82,0.45)]';
};
