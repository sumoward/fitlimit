import type { OutputFormat, Preset } from './types';

export const KB = 1024;
export const MB = 1024 * 1024;
export const GB = 1024 * 1024 * 1024;

export const PRESETS: Preset[] = [
  {
    id: 'discord',
    label: 'Discord',
    description: '8 MB standard upload limit',
    targetBytes: 8 * MB,
    recipeText: '8mb',
    defaultFormat: 'auto',
    aliases: ['discord', 'dc'],
  },
  {
    id: 'github',
    label: 'GitHub',
    description: '10 MB issue / PR attachment limit',
    targetBytes: 10 * MB,
    recipeText: '10mb',
    defaultFormat: 'auto',
    aliases: ['github', 'gh'],
  },
  {
    id: 'slack',
    label: 'Slack',
    description: '25 MB file / clip target',
    targetBytes: 25 * MB,
    recipeText: '25mb',
    defaultFormat: 'auto',
    aliases: ['slack'],
  },
  {
    id: 'email',
    label: 'Email',
    description: '5 MB email attachment friendly',
    targetBytes: 5 * MB,
    recipeText: '5mb',
    defaultFormat: 'auto',
    aliases: ['email', 'mail'],
  },
  {
    id: 'web',
    label: 'Web 500 KB',
    description: 'Fast web / blog image target',
    targetBytes: 500 * KB,
    recipeText: 'webp 500kb',
    defaultFormat: 'webp',
    aliases: ['web', 'blog', 'thumb', 'thumbnail'],
  },
  {
    id: 'avatar',
    label: 'Avatar 256 KB',
    description: 'Profile / icon upload limit',
    targetBytes: 256 * KB,
    recipeText: 'webp 256kb 512px',
    defaultFormat: 'webp',
    aliases: ['avatar', 'icon', 'pfp'],
  },
];

export function findPresetByAlias(token: string): Preset | undefined {
  const lower = token.trim().toLowerCase();
  return PRESETS.find((p) => p.id === lower || p.aliases.includes(lower));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < KB) return `${Math.round(bytes)} B`;
  if (bytes < MB) {
    const val = bytes / KB;
    return `${val >= 100 ? Math.round(val) : val.toFixed(1)} KB`;
  }
  if (bytes < GB) {
    const val = bytes / MB;
    return `${val >= 100 ? Math.round(val) : val.toFixed(2)} MB`;
  }
  return `${(bytes / GB).toFixed(2)} GB`;
}

export function formatCompactSizeTag(bytes: number): string {
  if (bytes >= MB) {
    const m = bytes / MB;
    return `${Number.isInteger(m) ? m : m.toFixed(1)}mb`;
  }
  if (bytes >= KB) {
    const k = bytes / KB;
    return `${Number.isInteger(k) ? k : Math.round(k)}kb`;
  }
  return `${Math.round(bytes)}b`;
}

export function formatToMime(format: Exclude<OutputFormat, 'auto'>): string {
  switch (format) {
    case 'webp':
      return 'image/webp';
    case 'jpg':
      return 'image/jpeg';
    case 'png':
      return 'image/png';
    case 'gif':
      return 'image/gif';
    case 'mp4':
      return 'video/mp4';
    case 'webm':
      return 'video/webm';
  }
}

export function formatToExtension(format: Exclude<OutputFormat, 'auto'>): string {
  return format;
}

export function buildOutputFilename(
  originalName: string,
  format: Exclude<OutputFormat, 'auto'>,
  targetBytes: number,
): string {
  const clean = originalName.trim() || 'media';
  const dotIdx = clean.lastIndexOf('.');
  const stem = dotIdx > 0 ? clean.slice(0, dotIdx) : clean;
  const tag = formatCompactSizeTag(targetBytes);
  return `${stem}-${tag}.${formatToExtension(format)}`;
}
