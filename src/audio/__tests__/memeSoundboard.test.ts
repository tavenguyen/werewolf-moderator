import { describe, expect, it } from 'bun:test';
import {
  DISCORD_EMOJI_CATEGORIES,
  MEME_SOUNDBOARD_ITEMS,
  REACTION_EFFECT_OPTIONS,
  REACTION_EFFECT_STYLES,
  extractSingleEmoji,
  getMemeSoundById,
  isSingleValidEmoji,
  isValidReactionEffect,
  resolveReactionEffect,
  searchDiscordEmojis,
} from '../memeSoundboard';
import { AudioController } from '../audioController';
import { AUDIO_MANIFEST } from '../audioManifest';

describe('memeSoundboard manifest & Discord emoji catalog', () => {
  it('chứa sound meme hợp lệ khớp với AUDIO_MANIFEST và trả undefined cho id không tồn tại', () => {
    expect(MEME_SOUNDBOARD_ITEMS.length).toBeGreaterThanOrEqual(1);
    const taoLaBo = getMemeSoundById('tao_la_bo');
    expect(taoLaBo).toBeDefined();
    expect(taoLaBo?.label).toBe('Tao là bố của chúng mày');
    expect(taoLaBo?.audioKey).toBe('hunter_death_taunt');

    for (const item of MEME_SOUNDBOARD_ITEMS) {
      expect(AUDIO_MANIFEST[item.audioKey]).toBeDefined();
    }
    expect(getMemeSoundById('any_meme')).toBeUndefined();
  });

  it('có đủ 5 nhóm Discord emoji với >= 95 emoji duy nhất và tất cả đều hợp lệ', () => {
    expect(DISCORD_EMOJI_CATEGORIES.map((c) => c.id)).toEqual([
      'werewolf',
      'faces',
      'gestures',
      'effects',
      'animals',
    ]);

    const allItems = DISCORD_EMOJI_CATEGORIES.flatMap((c) => c.items);
    const uniqueEmojis = new Set(allItems.map((item) => item.emoji));

    expect(uniqueEmojis.size).toBe(allItems.length);
    expect(uniqueEmojis.size).toBeGreaterThanOrEqual(95);

    for (const item of allItems) {
      expect(isSingleValidEmoji(item.emoji)).toBe(true);
      expect(item.label.trim().length).toBeGreaterThan(0);
      expect(item.keywords.length).toBeGreaterThan(0);
    }
  });

  it('isSingleValidEmoji chấp nhận emoji đơn (kể cả ZWJ/variation) và từ chối văn bản, XSS, multi-emoji', () => {
    expect(isSingleValidEmoji('🤡')).toBe(true);
    expect(isSingleValidEmoji('😵‍💫')).toBe(true);
    expect(isSingleValidEmoji('🛡️')).toBe(true);
    expect(isSingleValidEmoji('🕵️')).toBe(true);
    expect(isSingleValidEmoji('  🐺  ')).toBe(true);

    expect(isSingleValidEmoji('hello')).toBe(false);
    expect(isSingleValidEmoji('123')).toBe(false);
    expect(isSingleValidEmoji('<script>')).toBe(false);
    expect(isSingleValidEmoji('<b>🤡</b>')).toBe(false);
    expect(isSingleValidEmoji('🤡😂')).toBe(false);
    expect(isSingleValidEmoji('')).toBe(false);
    expect(isSingleValidEmoji('   ')).toBe(false);
    expect(isSingleValidEmoji('🤡'.repeat(10))).toBe(false);
  });

  it('extractSingleEmoji trích xuất đúng emoji hợp lệ đầu tiên hoặc trả về chuỗi rỗng', () => {
    expect(extractSingleEmoji('🤡')).toBe('🤡');
    expect(extractSingleEmoji('  🛡️  ')).toBe('🛡️');
    expect(extractSingleEmoji('🤡😂')).toBe('🤡');
    expect(extractSingleEmoji('hello 😵‍💫 world')).toBe('😵‍💫');
    expect(extractSingleEmoji('hello')).toBe('');
    expect(extractSingleEmoji('<script>')).toBe('');
    expect(extractSingleEmoji('')).toBe('');
  });

  it('searchDiscordEmojis tìm kiếm không phân biệt dấu tiếng Việt và tiếng Anh', () => {
    expect(searchDiscordEmojis('soi').some((i) => i.emoji === '🐺')).toBe(true);
    expect(searchDiscordEmojis('Sói').some((i) => i.emoji === '🐺')).toBe(true);
    expect(searchDiscordEmojis('khien').some((i) => i.emoji === '🛡️')).toBe(true);
    expect(searchDiscordEmojis('cuoi').some((i) => i.emoji === '😂')).toBe(true);

    expect(searchDiscordEmojis('clown').some((i) => i.emoji === '🤡')).toBe(true);
    expect(searchDiscordEmojis('skull').some((i) => i.emoji === '💀')).toBe(true);
    expect(searchDiscordEmojis('popcorn').some((i) => i.emoji === '🍿')).toBe(true);

    expect(searchDiscordEmojis('🐺').some((i) => i.emoji === '🐺')).toBe(true);

    const all = DISCORD_EMOJI_CATEGORIES.flatMap((c) => c.items);
    expect(searchDiscordEmojis('')).toHaveLength(all.length);
  });

  it('REACTION_EFFECT_STYLES, REACTION_EFFECT_OPTIONS, isValidReactionEffect và resolveReactionEffect hoạt động đúng', () => {
    expect(REACTION_EFFECT_STYLES).toEqual([
      'float-sway',
      'fountain-burst',
      'rain-drop',
      'diagonal-zip',
      'pop-bounce',
      'orbit-spin',
    ]);

    expect(REACTION_EFFECT_OPTIONS).toHaveLength(REACTION_EFFECT_STYLES.length + 1);
    expect(REACTION_EFFECT_OPTIONS[0]).toEqual({
      id: 'random',
      label: 'Ngẫu nhiên',
      icon: '🎲',
    });
    for (const style of REACTION_EFFECT_STYLES) {
      expect(isValidReactionEffect(style)).toBe(true);
      expect(REACTION_EFFECT_OPTIONS.some((opt) => opt.id === style)).toBe(true);
    }

    expect(isValidReactionEffect('random')).toBe(false);
    expect(isValidReactionEffect('invalid')).toBe(false);
    expect(isValidReactionEffect('<script>alert(1)</script>')).toBe(false);
    expect(isValidReactionEffect(null)).toBe(false);
    expect(isValidReactionEffect(undefined)).toBe(false);
    expect(isValidReactionEffect(123)).toBe(false);

    // Explicit valid preference always returns itself
    for (const style of REACTION_EFFECT_STYLES) {
      expect(resolveReactionEffect(style, 0)).toBe(style);
      expect(resolveReactionEffect(style, 999)).toBe(style);
    }

    // Random or undefined preference with seed is deterministic
    expect(resolveReactionEffect('random', 0)).toBe(REACTION_EFFECT_STYLES[0]);
    expect(resolveReactionEffect('random', 1)).toBe(REACTION_EFFECT_STYLES[1]);
    expect(resolveReactionEffect('random', 6)).toBe(REACTION_EFFECT_STYLES[0]);
    expect(resolveReactionEffect('random', -2)).toBe(REACTION_EFFECT_STYLES[2]);
    expect(resolveReactionEffect(undefined, 3.9)).toBe(REACTION_EFFECT_STYLES[3]);

    // Without seed always returns a valid style
    for (let i = 0; i < 20; i += 1) {
      expect(isValidReactionEffect(resolveReactionEffect('random'))).toBe(true);
      expect(isValidReactionEffect(resolveReactionEffect(undefined))).toBe(true);
    }
  });
});

describe('AudioController.playMemeSound', () => {
  it('tự động chặn trong Night/First Night, khi mute hoặc pause, và phát Web Audio an toàn trong pha Ngày', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startedSources: Array<{ onended: (() => void) | null; started: boolean; stopped: boolean }> = [];
    const duckHistory: boolean[] = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        linearRampToValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        exponentialRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    class MockAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public resume() {
        return Promise.resolve();
      }
      public createGain() {
        return new MockGainNode();
      }
      public createBufferSource() {
        const entry = { onended: null as (() => void) | null, started: false, stopped: false };
        return {
          buffer: null as AudioBuffer | null,
          get onended() {
            return entry.onended;
          },
          set onended(fn: (() => void) | null) {
            entry.onended = fn;
          },
          connect: () => {},
          disconnect: () => {},
          start: () => {
            entry.started = true;
            startedSources.push(entry);
          },
          stop: () => {
            entry.stopped = true;
          },
        };
      }
    }

    // Headless (no window): no-op without throwing
    const headlessController = new AudioController();
    expect(() => headlessController.playMemeSound('meme_bruh')).not.toThrow();

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const mockBuffer = {
        length: 1000,
        sampleRate: 1000,
        numberOfChannels: 1,
        duration: 1.0,
        getChannelData: () => new Float32Array(1000).fill(0.1),
      } as unknown as AudioBuffer;

      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
        'meme_bruh',
        mockBuffer
      );

      const originalDuck = controller.duckBGM.bind(controller);
      controller.duckBGM = (duck: boolean) => {
        duckHistory.push(duck);
        originalDuck(duck);
      };

      // Strict Night silence: NIGHT & FIRST_NIGHT_SETUP must bail immediately
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);

      controller.setPlaybackContext({ phase: 'FIRST_NIGHT_SETUP', isPaused: false });
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);

      // Paused must bail
      controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: true });
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);

      // Muted / voice muted must bail
      controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: false });
      controller.setVoiceMuted(true);
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);
      controller.setVoiceMuted(false);

      controller.toggleMute();
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);
      controller.toggleMute();

      // Multi-device non-host player: blocked in LOBBY (Host speaker only), allowed in DAY_DISCUSS
      controller.setPlaybackContext({ phase: 'LOBBY', isPaused: false });
      controller.applyMultiDevicePlayerDefaultMute(true);
      controller.setVoiceMuted(false);
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 15));
      expect(startedSources).toHaveLength(0);

      controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: false });
      controller.setVoiceMuted(false);
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 20));
      expect(startedSources).toHaveLength(1);
      startedSources[0].onended?.();
      startedSources.length = 0;

      controller.applyMultiDevicePlayerDefaultMute(false);
      controller.setVoiceMuted(false);

      // DAY_DISCUSS unmuted & unpaused -> plays cleanly, ducks BGM, unducks on end
      controller.playMemeSound('meme_bruh');
      await new Promise((r) => setTimeout(r, 20));
      expect(startedSources).toHaveLength(1);
      expect(duckHistory).toContain(true);

      startedSources[0].onended?.();
      expect(duckHistory[duckHistory.length - 1]).toBe(false);

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });
});
