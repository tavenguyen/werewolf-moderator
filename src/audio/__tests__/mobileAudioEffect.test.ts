import { describe, expect, it } from 'bun:test';
import { Effect } from 'effect';
import {
  AudioContextBlockedError,
  AudioContextInterruptedError,
  AudioDecodeError,
  AudioFetchError,
  AudioPlaybackError,
  AudioUnsupportedError,
  decodeAudioDataCompat,
  detectMobileAudioEnvironment,
  prepareSpeakerTestPolicyEffect,
  resolveSpeakerTestFeedback,
  SILENT_WAV_DATA_URI,
} from '../mobileAudioEffect';

describe('mobileAudioEffect', () => {
  it('detects iOS, iPadOS desktop UA, Android, and In-App WebViews safely', () => {
    const iphoneSafari = detectMobileAudioEnvironment({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
      maxTouchPoints: 5,
      platform: 'iPhone',
      hasAudioSession: true,
    });
    expect(iphoneSafari).toEqual({
      isIOS: true,
      isAndroid: false,
      isMobile: true,
      isInAppWebView: false,
      webViewName: null,
      supportsAudioSession: true,
    });

    const ipadDesktopUa = detectMobileAudioEnvironment({
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15',
      maxTouchPoints: 5,
      platform: 'MacIntel',
      hasAudioSession: false,
    });
    expect(ipadDesktopUa.isIOS).toBe(true);
    expect(ipadDesktopUa.isMobile).toBe(true);
    expect(ipadDesktopUa.supportsAudioSession).toBe(false);

    const zaloWebView = detectMobileAudioEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; SM-A536E; wv) AppleWebKit/537.36 (KHTML, like Gecko) Zalo/24.02 Mobile Safari/537.36',
      maxTouchPoints: 5,
      platform: 'Linux armv8l',
      hasAudioSession: false,
    });
    expect(zaloWebView.isAndroid).toBe(true);
    expect(zaloWebView.isInAppWebView).toBe(true);
    expect(zaloWebView.webViewName).toBe('Zalo');

    const messengerWebView = detectMobileAudioEnvironment({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_1 like Mac OS X) [FBAN/FBIOS;FBAV/440.0]',
      maxTouchPoints: 5,
      platform: 'iPhone',
      hasAudioSession: false,
    });
    expect(messengerWebView.isInAppWebView).toBe(true);
    expect(messengerWebView.webViewName).toBe('Messenger / Facebook');

    const tiktokWebView = detectMobileAudioEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 BytedanceWebview/d8a21c6 TikTok/33.0',
      maxTouchPoints: 5,
      platform: 'Linux',
      hasAudioSession: false,
    });
    expect(tiktokWebView.isInAppWebView).toBe(true);
    expect(tiktokWebView.webViewName).toBe('TikTok');

    const genericAndroidWv = detectMobileAudioEnvironment({
      userAgent:
        'Mozilla/5.0 (Linux; Android 13; Pixel 7; wv) AppleWebKit/537.36 Version/4.0 Chrome/120.0.0.0 Mobile Safari/537.36',
      maxTouchPoints: 5,
      platform: 'Linux',
      hasAudioSession: false,
    });
    expect(genericAndroidWv.isInAppWebView).toBe(true);
    expect(genericAndroidWv.webViewName).toBe('In-App WebView');
  });

  it('plans speaker test auto-recovery for muted and 0% volume states', () => {
    expect(
      Effect.runSync(prepareSpeakerTestPolicyEffect({ isMuted: true, levelPercent: 0 }))
    ).toEqual({
      shouldUnmuteMaster: true,
      targetLevelPercent: 100,
      autoRecovered: true,
      recoveryNotice: 'Đã tự bật lại loa và đặt mức 100%.',
    });

    expect(
      Effect.runSync(prepareSpeakerTestPolicyEffect({ isMuted: true, levelPercent: 150 }))
    ).toEqual({
      shouldUnmuteMaster: true,
      targetLevelPercent: null,
      autoRecovered: true,
      recoveryNotice: 'Đã tự bỏ tắt tiếng để thử loa.',
    });

    expect(
      Effect.runSync(prepareSpeakerTestPolicyEffect({ isMuted: false, levelPercent: 0 }))
    ).toEqual({
      shouldUnmuteMaster: false,
      targetLevelPercent: 100,
      autoRecovered: true,
      recoveryNotice: 'Đã tự nâng mức loa từ 0% lên 100%.',
    });

    expect(
      Effect.runSync(prepareSpeakerTestPolicyEffect({ isMuted: false, levelPercent: 120 }))
    ).toEqual({
      shouldUnmuteMaster: false,
      targetLevelPercent: null,
      autoRecovered: false,
      recoveryNotice: null,
    });

    expect(
      Effect.runSync(
        prepareSpeakerTestPolicyEffect({
          isMuted: true,
          levelPercent: 0,
          autoRecoverVolume: false,
        })
      )
    ).toEqual({
      shouldUnmuteMaster: false,
      targetLevelPercent: null,
      autoRecovered: false,
      recoveryNotice: null,
    });
  });

  it('resolves clear Vietnamese speaker test feedback for playing, warning, and all error branches', () => {
    const iosNoSession = detectMobileAudioEnvironment({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X)',
      hasAudioSession: false,
    });
    const iosWithSession = detectMobileAudioEnvironment({
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X)',
      hasAudioSession: true,
    });
    const zaloAndroid = detectMobileAudioEnvironment({
      userAgent: 'Mozilla/5.0 (Linux; Android 13; wv) Zalo/24.02 Mobile',
      hasAudioSession: false,
    });
    const desktop = detectMobileAudioEnvironment({
      userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/124.0.0.0',
      hasAudioSession: false,
    });

    const playingRecovered = resolveSpeakerTestFeedback({
      channel: 'webaudio',
      recoveryNotice: 'Đã tự bỏ tắt tiếng để thử loa.',
      env: iosNoSession,
    });
    expect(playingRecovered.tone).toBe('playing');
    expect(playingRecovered.canRetry).toBe(false);
    expect(playingRecovered.message).toContain('Đã tự bỏ tắt tiếng để thử loa.');
    expect(playingRecovered.hint).toContain('tắt nút gạt im lặng');

    const playingIosSession = resolveSpeakerTestFeedback({
      channel: 'html-audio',
      env: iosWithSession,
    });
    expect(playingIosSession.tone).toBe('playing');
    expect(playingIosSession.hint).toContain('kiểm tra nút gạt im lặng');

    const playingDesktop = resolveSpeakerTestFeedback({
      channel: 'webaudio',
      env: desktop,
    });
    expect(playingDesktop.hint).toBeNull();

    const synthWarn = resolveSpeakerTestFeedback({
      channel: 'synth-fallback',
      env: desktop,
    });
    expect(synthWarn.tone).toBe('warning');
    expect(synthWarn.canRetry).toBe(true);

    const blockedZalo = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioContextBlockedError({
        contextState: 'suspended',
        message: 'blocked',
      }),
      env: zaloAndroid,
    });
    expect(blockedZalo.tone).toBe('error');
    expect(blockedZalo.message).toContain('Zalo');
    expect(blockedZalo.hint).toContain('Safari hoặc Chrome');

    const blockedBrowser = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioContextBlockedError({
        contextState: 'suspended',
        message: 'blocked',
      }),
      env: desktop,
    });
    expect(blockedBrowser.message).toContain('chặn tự động phát');

    const interrupted = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioContextInterruptedError({
        contextState: 'interrupted',
        message: 'interrupted',
      }),
      env: iosWithSession,
    });
    expect(interrupted.message).toContain('tạm ngắt');

    const fetchErr = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioFetchError({ audioKey: 'test_speaker', status: 503, message: 'fail' }),
      env: desktop,
    });
    expect(fetchErr.message).toContain('Không tải được');

    const decodeErr = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioDecodeError({ audioKey: 'test_speaker', message: 'bad' }),
      env: zaloAndroid,
    });
    expect(decodeErr.hint).toContain('Safari hoặc Chrome');

    const unsupportedErr = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioUnsupportedError({ message: 'none' }),
      env: desktop,
    });
    expect(unsupportedErr.message).toContain('không hỗ trợ');

    const playbackErr = resolveSpeakerTestFeedback({
      channel: 'none',
      failure: new AudioPlaybackError({ audioKey: 'test_speaker', message: 'err' }),
      env: iosWithSession,
    });
    expect(playbackErr.hint).toContain('iPhone');
  });

  it('decodes audio via Promise or legacy callback without detaching the original ArrayBuffer', async () => {
    const fakeBuffer = { duration: 1.5 } as unknown as AudioBuffer;
    const original = new Uint8Array([1, 2, 3, 4]).buffer;

    // Promise-based AudioContext that simulates detaching its argument
    const promiseCtx = {
      decodeAudioData(bytes: ArrayBuffer) {
        // Verify a fresh copy was passed (not strict reference equality with original)
        expect(bytes).not.toBe(original);
        expect(new Uint8Array(bytes)).toEqual(new Uint8Array([1, 2, 3, 4]));
        // Simulate structured-clone detach by zeroing the copy
        new Uint8Array(bytes).fill(0);
        return Promise.resolve(fakeBuffer);
      },
    } as Pick<AudioContext, 'decodeAudioData'>;

    const decodedPromise = await decodeAudioDataCompat(promiseCtx, original);
    expect(decodedPromise).toBe(fakeBuffer);
    // Original buffer remains intact for HTML5 <audio> fallback!
    expect(original.byteLength).toBe(4);
    expect(new Uint8Array(original)).toEqual(new Uint8Array([1, 2, 3, 4]));

    // Legacy WebKit callback-only AudioContext returning undefined
    const callbackCtx = {
      decodeAudioData(
        _bytes: ArrayBuffer,
        onSuccess?: (buf: AudioBuffer) => void
      ): Promise<AudioBuffer> {
        setTimeout(() => onSuccess?.(fakeBuffer), 0);
        return undefined as unknown as Promise<AudioBuffer>;
      },
    } as Pick<AudioContext, 'decodeAudioData'>;

    const decodedCb = await decodeAudioDataCompat(callbackCtx, original);
    expect(decodedCb).toBe(fakeBuffer);
  });

  it('provides a valid RIFF/WAVE silent WAV data URI for iOS AVAudioSession unlock', () => {
    expect(SILENT_WAV_DATA_URI.startsWith('data:audio/wav;base64,')).toBe(true);
    const b64 = SILENT_WAV_DATA_URI.slice('data:audio/wav;base64,'.length);
    const bytes = Buffer.from(b64, 'base64');

    expect(bytes.byteLength).toBeGreaterThanOrEqual(44);
    expect(bytes.subarray(0, 4).toString('ascii')).toBe('RIFF');
    expect(bytes.subarray(8, 12).toString('ascii')).toBe('WAVE');
    expect(bytes.subarray(12, 16).toString('ascii')).toBe('fmt ');
    expect(bytes.subarray(36, 40).toString('ascii')).toBe('data');
  });
});
