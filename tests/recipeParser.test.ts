import { describe, expect, it } from 'vitest';
import { GB, KB, MB } from '../src/engine/presets';
import { parseRecipe, parseSizeToBytes } from '../src/engine/recipeParser';

describe('parseSizeToBytes', () => {
  it('parses bytes, KB, MB, and GB units', () => {
    expect(parseSizeToBytes('512b')).toBe(512);
    expect(parseSizeToBytes('500kb')).toBe(500 * KB);
    expect(parseSizeToBytes('8mb')).toBe(8 * MB);
    expect(parseSizeToBytes('2.5mb')).toBe(Math.floor(2.5 * MB));
    expect(parseSizeToBytes('1gb')).toBe(GB);
    expect(parseSizeToBytes('10MiB')).toBe(10 * MB);
  });

  it('rejects invalid size strings', () => {
    expect(parseSizeToBytes('')).toBeNull();
    expect(parseSizeToBytes('0mb')).toBeNull();
    expect(parseSizeToBytes('-5mb')).toBeNull();
    expect(parseSizeToBytes('abc')).toBeNull();
  });
});

describe('parseRecipe', () => {
  it('parses standard OmaConvert-style recipes', () => {
    const r1 = parseRecipe('webp 500kb');
    expect(r1.ok).toBe(true);
    if (r1.ok) {
      expect(r1.recipe.format).toBe('webp');
      expect(r1.recipe.targetBytes).toBe(500 * KB);
    }

    const r2 = parseRecipe('mp4 10mb');
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.recipe.format).toBe('mp4');
      expect(r2.recipe.targetBytes).toBe(10 * MB);
    }

    const r3 = parseRecipe('gif 8mb 15fps');
    expect(r3.ok).toBe(true);
    if (r3.ok) {
      expect(r3.recipe.format).toBe('gif');
      expect(r3.recipe.targetBytes).toBe(8 * MB);
      expect(r3.recipe.maxFps).toBe(15);
    }
  });

  it('supports spaced units, order-independent tokens, and dimension caps', () => {
    const r = parseRecipe('2.5 mb jpeg 1920px');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.recipe.format).toBe('jpg');
      expect(r.recipe.targetBytes).toBe(Math.floor(2.5 * MB));
      expect(r.recipe.maxDimension).toBe(1920);
    }

    const r2 = parseRecipe('max:1280 500 kb webp');
    expect(r2.ok).toBe(true);
    if (r2.ok) {
      expect(r2.recipe.maxDimension).toBe(1280);
      expect(r2.recipe.targetBytes).toBe(500 * KB);
      expect(r2.recipe.format).toBe('webp');
    }
  });

  it('resolves built-in presets and allows overriding format', () => {
    const discord = parseRecipe('discord');
    expect(discord.ok).toBe(true);
    if (discord.ok) {
      expect(discord.recipe.presetId).toBe('discord');
      expect(discord.recipe.targetBytes).toBe(8 * MB);
      expect(discord.recipe.format).toBe('auto');
    }

    const githubWebp = parseRecipe('github webp');
    expect(githubWebp.ok).toBe(true);
    if (githubWebp.ok) {
      expect(githubWebp.recipe.presetId).toBe('github');
      expect(githubWebp.recipe.targetBytes).toBe(10 * MB);
      expect(githubWebp.recipe.format).toBe('webp');
    }

    const avatar = parseRecipe('avatar');
    expect(avatar.ok).toBe(true);
    if (avatar.ok) {
      expect(avatar.recipe.targetBytes).toBe(256 * KB);
      expect(avatar.recipe.maxDimension).toBe(512);
    }
  });

  it('returns clear errors for invalid or incomplete recipes', () => {
    expect(parseRecipe('').ok).toBe(false);
    expect(parseRecipe('webp').ok).toBe(false);
    expect(parseRecipe('webp 500b').ok).toBe(false);
    expect(parseRecipe('unknown 5mb').ok).toBe(false);
    expect(parseRecipe('webp 500kb 99999px').ok).toBe(false);
    expect(parseRecipe('gif 5mb 120fps').ok).toBe(false);
  });
});
