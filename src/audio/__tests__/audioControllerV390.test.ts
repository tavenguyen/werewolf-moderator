import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import { AudioController, NARRATION_VARIATIONS } from '../audioController';
import { AUDIO_MANIFEST } from '../audioManifest';

interface StartCall {
  when: number;
  offset?: number;
}

function createFakeAudioContext() {
  const startCalls: StartCall[] = [];
  const fakeBuffer = {
    duration: 10,
    numberOfChannels: 1,
    sampleRate: 44100,
    length: 44100,
    getChannelData: () => new Float32Array(128).fill(0.25),
  } as unknown as AudioBuffer;

  const makeParam = () => ({
    value: 1,
    setValueAtTime: () => {},
    linearRampToValueAtTime: () => {},
    exponentialRampToValueAtTime: () => {},
    setTargetAtTime: () => {},
    cancelScheduledValues: () => {},
  });

  const makeNode = () => ({
    connect: () => {},
    disconnect: () => {},
    gain: makeParam(),
    frequency: makeParam(),
    Q: makeParam(),
    threshold: makeParam(),
    knee: makeParam(),
    ratio: makeParam(),
    attack: makeParam(),
    release: makeParam(),
    type: 'highpass',
    curve: null,
    oversample: 'none',
  });

  const ctx = {
    state: 'running',
    currentTime: 5.0,
    destination: makeNode(),
    resume: async () => {},
    createGain: () => makeNode(),
    createBiquadFilter: () => makeNode(),
    createDynamicsCompressor: () => makeNode(),
    createWaveShaper: () => makeNode(),
    createOscillator: () => ({
      ...makeNode(),
      start: () => {},
      stop: () => {},
    }),
    createBuffer: () => ({
      duration: 0.01,
      numberOfChannels: 1,
      sampleRate: 44100,
      length: 1,
      getChannelData: () => new Float32Array(1),
    }),
    decodeAudioData: async () => fakeBuffer,
    createBufferSource: () => {
      const src = {
        buffer: null as AudioBuffer | null,
        loop: false,
        onended: null as (() => void) | null,
        connect: () => {},
        disconnect: () => {},
        start: (when = 0, offset?: number) => {
          if (src.buffer === fakeBuffer) {
            startCalls.push(offset !== undefined ? { when, offset } : { when });
          }
        },
        stop: () => {},
      };
      return src;
    },
  } as unknown as AudioContext;

  return { ctx, fakeBuffer, startCalls };
}

function attachFakeAudioContext(controller: AudioController, ctx: AudioContext): void {
  const anyCtrl = controller as unknown as Record<string, unknown>;
  anyCtrl.ctx = ctx;
  const gain = (ctx as unknown as { createGain: () => unknown }).createGain();
  anyCtrl.masterGain = gain;
  anyCtrl.voiceGain = gain;
  anyCtrl.bgmGain = gain;
}

describe('AudioController v3.9.0 hardening', () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = (globalThis as Record<string, unknown>).window;

  beforeEach(() => {
    globalThis.fetch = originalFetch;
    (globalThis as Record<string, unknown>).window = {
      addEventListener: () => {},
      removeEventListener: () => {},
    };
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    if (originalWindow === undefined) {
      delete (globalThis as Record<string, unknown>).window;
    } else {
      (globalThis as Record<string, unknown>).window = originalWindow;
    }
  });

  it('removes cache: no-store from fetchDecodedAudioBytes', async () => {
    const controller = new AudioController();
    let capturedInit: RequestInit | undefined;
    const key = Object.keys(AUDIO_MANIFEST)[0];

    globalThis.fetch = (async (_url: string | URL | Request, init?: RequestInit) => {
      capturedInit = init;
      return new Response(new ArrayBuffer(0), { status: 404 });
    }) as unknown as typeof fetch;

    const anyCtrl = controller as unknown as {
      fetchDecodedAudioBytes: (audioKey: string) => Promise<{ ok: boolean }>;
    };
    await anyCtrl.fetchDecodedAudioBytes(key);

    expect(capturedInit?.cache).toBeUndefined();
    controller.stopAll();
  });

  it('caps bufferCache and bufferNormalizationGainCache at 12 entries (LRU)', () => {
    const controller = new AudioController();
    const fakeBuffer = {
      duration: 2,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(64).fill(0.2),
    } as unknown as AudioBuffer;

    const anyCtrl = controller as unknown as {
      bufferCache: Map<string, AudioBuffer>;
      bufferNormalizationGainCache: Map<string, number>;
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
      getCachedBuffer: (k: string) => AudioBuffer | undefined;
      setCachedNormalizationGain: (k: string, g: number) => void;
      getCachedNormalizationGain: (k: string) => number | undefined;
    };

    for (let i = 0; i < 20; i += 1) {
      anyCtrl.setCachedBuffer(`k_${i}`, fakeBuffer);
      anyCtrl.setCachedNormalizationGain(`g_${i}`, 1 + i * 0.01);
      if (i === 5) {
        // Touch k_0 / g_0 so they remain fresh only while within window
        anyCtrl.getCachedBuffer('k_0');
        anyCtrl.getCachedNormalizationGain('g_0');
      }
    }

    expect(anyCtrl.bufferCache.size).toBe(12);
    expect(anyCtrl.bufferNormalizationGainCache.size).toBe(12);
    expect(anyCtrl.bufferCache.has('k_1')).toBe(false);
    expect(anyCtrl.bufferCache.has('k_19')).toBe(true);
    expect(anyCtrl.bufferNormalizationGainCache.has('g_1')).toBe(false);
    expect(anyCtrl.bufferNormalizationGainCache.has('g_19')).toBe(true);

    controller.stopAll();
  });

  it('playAudioCue deduplicates by seq unless force is true and uses deterministic variationIndex', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer, startCalls } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };
    const variations = NARRATION_VARIATIONS.wolf_pack;
    for (const v of variations) {
      anyCtrl.setCachedBuffer(v.audioKey, fakeBuffer);
    }

    const subtitles: string[] = [];
    controller.subscribeSubtitle((sub) => subtitles.push(sub));

    const now = Date.now();
    controller.playAudioCue(
      {
        seq: 5,
        audioKey: 'wolf_pack',
        variationIndex: 1,
        playAtServerMs: now + 50,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(1);
    expect(subtitles[subtitles.length - 1]).toBe(variations[1 % variations.length].subtitle);

    // Duplicate seq ignored
    controller.playAudioCue(
      {
        seq: 5,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: now + 50,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(1);

    // Forced duplicate seq plays with requested deterministic variation
    controller.playAudioCue(
      {
        seq: 5,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: now + 50,
        mode: 'turn',
        force: true,
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(2);
    expect(subtitles[subtitles.length - 1]).toBe(variations[0].subtitle);

    controller.stopAll();
  });

  it('playAudioCue skips truly stale cues (turn >12s, overlay >5s), schedules future cues, and seeks late-join cues (<1.5s late)', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer, startCalls } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };
    for (const v of NARRATION_VARIATIONS.wolf_pack) {
      anyCtrl.setCachedBuffer(v.audioKey, fakeBuffer);
    }

    const now = Date.now();

    // 1. Stale turn cue (> 12s late) -> skipped
    controller.playAudioCue(
      {
        seq: 1,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: now - 13000,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(0);

    // 1b. Stale overlay cue (> 5s late) -> skipped
    controller.playAudioCue(
      {
        seq: 2,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: now - 6000,
        mode: 'overlay',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(0);

    // 2. Future cue (+0.5s with serverClockOffsetMs = 1000)
    controller.playAudioCue(
      {
        seq: 3,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: Date.now() + 1000 + 500,
        mode: 'turn',
      },
      1000
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(1);
    expect(startCalls[0].when).toBeGreaterThan(5.3);
    expect(startCalls[0].when).toBeLessThan(5.65);

    // 3. Late-join cue (-0.6s) -> seeks into buffer
    controller.playAudioCue(
      {
        seq: 4,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: Date.now() - 600,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(2);
    expect(startCalls[1].offset).toBeGreaterThan(0.5);
    expect(startCalls[1].offset).toBeLessThan(0.85);

    controller.stopAll();
  });

  it('playAudioCue for witch at deltaSec = -4.15 plays from offsetSec = 0 instead of dropping', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer, startCalls } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };
    for (const v of NARRATION_VARIATIONS.witch) {
      anyCtrl.setCachedBuffer(v.audioKey, fakeBuffer);
    }

    controller.playAudioCue(
      {
        seq: 1,
        audioKey: 'witch',
        variationIndex: 0,
        playAtServerMs: Date.now() - 4150,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));

    expect(startCalls.length).toBe(1);
    expect(startCalls[0].offset ?? 0).toBe(0);

    controller.stopAll();
  });

  it('playAudioCue awaits async unlockAudio when ctx.state is suspended without bailing early', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer, startCalls } = createFakeAudioContext();
    (ctx as unknown as { state: AudioContextState }).state = 'suspended';
    (ctx as unknown as { resume: () => Promise<void> }).resume = async () => {
      await new Promise((r) => setTimeout(r, 15));
      (ctx as unknown as { state: AudioContextState }).state = 'running';
    };
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };
    for (const v of NARRATION_VARIATIONS.seer) {
      anyCtrl.setCachedBuffer(v.audioKey, fakeBuffer);
    }

    controller.playAudioCue(
      {
        seq: 1,
        audioKey: 'seer',
        variationIndex: 0,
        playAtServerMs: Date.now() + 50,
        mode: 'turn',
      },
      0
    );

    await new Promise((r) => setTimeout(r, 50));
    expect(startCalls.length).toBe(1);

    controller.stopAll();
  });

  it('resetServerCueSync allows seq = 1 in a new room after previous room reached seq = 50', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer, startCalls } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };
    for (const v of NARRATION_VARIATIONS.wolf_pack) {
      anyCtrl.setCachedBuffer(v.audioKey, fakeBuffer);
    }

    controller.playAudioCue(
      {
        seq: 50,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: Date.now() + 50,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(1);

    // Without reset, seq = 1 is ignored as duplicate/stale
    controller.playAudioCue(
      {
        seq: 1,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: Date.now() + 50,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(1);

    // After resetServerCueSync, seq = 1 plays
    controller.resetServerCueSync();
    controller.playAudioCue(
      {
        seq: 1,
        audioKey: 'wolf_pack',
        variationIndex: 0,
        playAtServerMs: Date.now() + 50,
        mode: 'turn',
      },
      0
    );
    await new Promise((r) => setTimeout(r, 20));
    expect(startCalls.length).toBe(2);

    controller.stopAll();
  });

  it('preloadTurnAudioKeys prefetches both primary and _v2 variation keys into decodedBytesCache without decoding PCM', async () => {
    const controller = new AudioController();
    const { ctx } = createFakeAudioContext();
    let decodeCallCount = 0;
    (ctx as unknown as { decodeAudioData: () => Promise<AudioBuffer> }).decodeAudioData = async () => {
      decodeCallCount += 1;
      throw new Error('decodeAudioData must not be called during preloadTurnAudioKeys');
    };
    attachFakeAudioContext(controller, ctx);

    const fetchedUrls: string[] = [];
    // Valid WMEDIA01 8-byte header + 4 payload bytes so decodePackedAudio succeeds
    const sampleBytes = new Uint8Array([
      0x57, 0x4d, 0x45, 0x44, 0x49, 0x41, 0x30, 0x31, 1, 2, 3, 4,
    ]).buffer;

    globalThis.fetch = (async (url: string | URL | Request) => {
      fetchedUrls.push(String(url));
      return new Response(sampleBytes.slice(0), { status: 200 });
    }) as unknown as typeof fetch;

    controller.preloadTurnAudioKeys(['witch', 'seer']);
    await new Promise((r) => setTimeout(r, 40));

    const anyCtrl = controller as unknown as {
      decodedBytesCache: Map<string, ArrayBuffer>;
      bufferCache: Map<string, AudioBuffer>;
    };

    expect(fetchedUrls).toContain(AUDIO_MANIFEST.witch.path);
    expect(fetchedUrls).toContain(AUDIO_MANIFEST.witch_v2.path);
    expect(fetchedUrls).toContain(AUDIO_MANIFEST.seer.path);
    expect(fetchedUrls).toContain(AUDIO_MANIFEST.seer_v2.path);
    expect(decodeCallCount).toBe(0);
    expect(anyCtrl.decodedBytesCache.has('witch')).toBe(true);
    expect(anyCtrl.decodedBytesCache.has('witch_v2')).toBe(true);
    expect(anyCtrl.decodedBytesCache.has('seer')).toBe(true);
    expect(anyCtrl.decodedBytesCache.has('seer_v2')).toBe(true);
    expect(anyCtrl.bufferCache.size).toBe(0);

    controller.stopAll({ clearDecodedBytes: true });
  });

  it('playBGM evicts the opposite BGM key from bufferCache and bufferNormalizationGainCache', async () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      bufferCache: Map<string, AudioBuffer>;
      bufferNormalizationGainCache: Map<string, number>;
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
      setCachedNormalizationGain: (k: string, g: number) => void;
    };

    anyCtrl.setCachedBuffer('bgm_lobby', fakeBuffer);
    anyCtrl.setCachedNormalizationGain('bgm_lobby', 1.1);
    anyCtrl.setCachedBuffer('bgm_night', fakeBuffer);
    anyCtrl.setCachedNormalizationGain('bgm_night', 1.2);

    controller.playBGM('bgm_lobby');
    await new Promise((r) => setTimeout(r, 10));
    expect(anyCtrl.bufferCache.has('bgm_lobby')).toBe(true);
    expect(anyCtrl.bufferCache.has('bgm_night')).toBe(false);
    expect(anyCtrl.bufferNormalizationGainCache.has('bgm_night')).toBe(false);

    // Put bgm_night back in cache before switching from lobby -> night
    anyCtrl.setCachedBuffer('bgm_night', fakeBuffer);
    anyCtrl.setCachedNormalizationGain('bgm_night', 1.2);

    controller.playBGM('bgm_night');
    await new Promise((r) => setTimeout(r, 10));
    expect(anyCtrl.bufferCache.has('bgm_night')).toBe(true);
    expect(anyCtrl.bufferCache.has('bgm_lobby')).toBe(false);
    expect(anyCtrl.bufferNormalizationGainCache.has('bgm_lobby')).toBe(false);

    controller.stopAll({ clearDecodedBytes: true });
  });

  it('protects the active bgmKey from LRU eviction when caching more than 12 voice buffers', () => {
    const controller = new AudioController();
    const { ctx, fakeBuffer } = createFakeAudioContext();
    attachFakeAudioContext(controller, ctx);

    const anyCtrl = controller as unknown as {
      bgmKey: string | null;
      bufferCache: Map<string, AudioBuffer>;
      setCachedBuffer: (k: string, b: AudioBuffer) => void;
    };

    anyCtrl.bgmKey = 'bgm_night';
    anyCtrl.setCachedBuffer('bgm_night', fakeBuffer);

    for (let i = 0; i < 16; i += 1) {
      anyCtrl.setCachedBuffer(`voice_${i}`, fakeBuffer);
    }

    expect(anyCtrl.bufferCache.size).toBe(12);
    expect(anyCtrl.bufferCache.has('bgm_night')).toBe(true);
    expect(anyCtrl.bufferCache.has('voice_0')).toBe(false);
    expect(anyCtrl.bufferCache.has('voice_15')).toBe(true);

    controller.stopAll({ clearDecodedBytes: true });
  });

  it('stopAll preserves decodedBytesCache by default and clears it when clearDecodedBytes is true', () => {
    const controller = new AudioController();
    const anyCtrl = controller as unknown as {
      decodedBytesCache: Map<string, ArrayBuffer>;
      bufferCache: Map<string, AudioBuffer>;
    };

    const fakeBuffer = {
      duration: 1,
      numberOfChannels: 1,
      getChannelData: () => new Float32Array(8).fill(0.1),
    } as unknown as AudioBuffer;

    anyCtrl.decodedBytesCache.set('witch', new ArrayBuffer(16));
    anyCtrl.bufferCache.set('witch', fakeBuffer);

    // Default stopAll (e.g. Rematch / Abort / EndGame)
    controller.stopAll();
    expect(anyCtrl.bufferCache.size).toBe(0);
    expect(anyCtrl.decodedBytesCache.has('witch')).toBe(true);

    // Explicit clearDecodedBytes (e.g. Leave / Close room)
    controller.stopAll({ clearDecodedBytes: true });
    expect(anyCtrl.decodedBytesCache.size).toBe(0);
  });
});
