import { describe, expect, it } from 'bun:test';
import {
  sanitizeSlug,
  isAllowedEmojiImageUrl,
  normalizeEmojiRecord,
  filterAndRankCandidates,
} from '../../../scripts/fetch-emojigg.mjs';

describe('fetch-emojigg helpers', () => {
  it('sanitizeSlug cleans punctuation, lowercases, trims hyphens, and falls back', () => {
    expect(sanitizeSlug('  Pepe Clap!! 123  ')).toBe('pepe-clap-123');
    expect(sanitizeSlug('---')).toBe('emoji');
    expect(sanitizeSlug('', 'fallback-id')).toBe('fallback-id');
    expect(sanitizeSlug('a'.repeat(80)).length).toBe(48);
  });

  it('isAllowedEmojiImageUrl accepts only https emoji.gg and cdn3.emoji.gg URLs', () => {
    expect(isAllowedEmojiImageUrl('https://emoji.gg/assets/emoji/1234-pepe.png')).toBe(true);
    expect(isAllowedEmojiImageUrl('https://cdn3.emoji.gg/emojis/5678-sus.gif')).toBe(true);
    expect(isAllowedEmojiImageUrl('http://emoji.gg/assets/emoji/1234-pepe.png')).toBe(false);
    expect(isAllowedEmojiImageUrl('http://cdn3.emoji.gg/emojis/5678-sus.png')).toBe(false);
    expect(isAllowedEmojiImageUrl('https://evil.example.com/pepe.png')).toBe(false);
    expect(isAllowedEmojiImageUrl('https://emoji.gg.evil.com/pepe.png')).toBe(false);
    expect(isAllowedEmojiImageUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedEmojiImageUrl('not-a-url')).toBe(false);
  });

  it('normalizeEmojiRecord filters category, rejects svg, respects includeGif, and sanitizes fields', () => {
    const validPng = {
      id: 42,
      title: '  Big   Brain  ',
      slug: 'Big Brain!!',
      category: 3,
      image: 'https://cdn3.emoji.gg/emojis/42-big-brain.png',
      faves: 120,
    };
    expect(normalizeEmojiRecord(validPng, 3, true)).toEqual({
      id: '42_big-brain',
      title: 'Big Brain',
      slug: 'big-brain',
      sourceUrl: 'https://cdn3.emoji.gg/emojis/42-big-brain.png',
      isAnimated: false,
      faves: 120,
    });

    // Wrong category
    expect(normalizeEmojiRecord({ ...validPng, category: 5 }, 3, true)).toBeNull();

    // SVG rejected
    expect(
      normalizeEmojiRecord(
        { ...validPng, image: 'https://cdn3.emoji.gg/emojis/42-vector.svg' },
        3,
        true
      )
    ).toBeNull();

    // Disallowed host rejected
    expect(
      normalizeEmojiRecord(
        { ...validPng, image: 'https://cdn.example.com/42-big-brain.png' },
        3,
        true
      )
    ).toBeNull();

    // GIF handling respects includeGif
    const gifItem = {
      ...validPng,
      image: 'https://cdn3.emoji.gg/emojis/42-party.gif',
    };
    expect(normalizeEmojiRecord(gifItem, 3, false)).toBeNull();
    expect(normalizeEmojiRecord(gifItem, 3, true)?.isAnimated).toBe(true);
  });

  it('filterAndRankCandidates deduplicates slugs and sorts descending by faves', () => {
    const rawList = [
      {
        id: 1,
        title: 'Low Faves',
        slug: 'low-faves',
        category: 3,
        image: 'https://emoji.gg/assets/emoji/1-low.png',
        faves: 10,
      },
      {
        id: 2,
        title: 'High Faves',
        slug: 'high-faves',
        category: 3,
        image: 'https://cdn3.emoji.gg/emojis/2-high.png',
        faves: 500,
      },
      {
        id: 3,
        title: 'Duplicate Slug',
        slug: 'high-faves',
        category: 3,
        image: 'https://cdn3.emoji.gg/emojis/3-high-dup.png',
        faves: 999,
      },
      {
        id: 4,
        title: 'Mid Faves GIF',
        slug: 'mid-faves',
        category: 3,
        image: 'https://cdn3.emoji.gg/emojis/4-mid.gif',
        faves: 200,
      },
      {
        id: 5,
        title: 'Other Category',
        slug: 'other-cat',
        category: 1,
        image: 'https://cdn3.emoji.gg/emojis/5-other.png',
        faves: 1000,
      },
    ];

    const ranked = filterAndRankCandidates(rawList, { category: 3, includeGif: true });
    expect(ranked.map((r) => r.id)).toEqual(['2_high-faves', '4_mid-faves', '1_low-faves']);
    expect(ranked.map((r) => r.faves)).toEqual([500, 200, 10]);
  });
});
