export type OutputFormat = 'auto' | 'webp' | 'jpg' | 'png' | 'gif' | 'mp4' | 'webm';

export type MediaKind = 'image' | 'gif' | 'video';

export interface Preset {
  id: string;
  label: string;
  description: string;
  targetBytes: number;
  recipeText: string;
  defaultFormat: OutputFormat;
  aliases: string[];
}

export interface ParsedRecipe {
  raw: string;
  format: OutputFormat;
  targetBytes: number;
  maxDimension?: number;
  maxFps?: number;
  presetId?: string;
}

export interface RecipeParseResult {
  ok: true;
  recipe: ParsedRecipe;
}

export interface RecipeParseError {
  ok: false;
  error: string;
}

export type RecipeParseOutcome = RecipeParseResult | RecipeParseError;

export interface SolverCandidate<T> {
  value: T;
  size: number;
  param: number;
}

export interface SolverStep {
  iteration: number;
  param: number;
  size: number;
}

export interface SolverResult<T> {
  best: SolverCandidate<T>;
  metTarget: boolean;
  iterations: number;
  history: SolverStep[];
}

export interface CompressionProgress {
  stage: string;
  percent: number;
  detail?: string;
}

export interface CompressionResult {
  blob: Blob;
  filename: string;
  mimeType: string;
  format: Exclude<OutputFormat, 'auto'>;
  mediaKind: MediaKind;
  originalSize: number;
  compressedSize: number;
  savedBytes: number;
  savedPercent: number;
  targetBytes: number;
  metTarget: boolean;
  width: number;
  height: number;
  originalWidth: number;
  originalHeight: number;
  iterations: number;
  durationMs: number;
  passthrough: boolean;
  note?: string;
}
