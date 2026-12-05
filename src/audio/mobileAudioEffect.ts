import { Data, Effect } from 'effect';

export class AudioUnsupportedError extends Data.TaggedError('AudioUnsupportedError')<{
  readonly message: string;
}> {}

export class AudioContextBlockedError extends Data.TaggedError('AudioContextBlockedError')<{
  readonly contextState: string;
  readonly message: string;
}> {}

export class AudioContextInterruptedError extends Data.TaggedError('AudioContextInterruptedError')<{
  readonly contextState: string;
  readonly message: string;
}> {}

export class AudioFetchError extends Data.TaggedError('AudioFetchError')<{
  readonly audioKey: string;
  readonly status?: number;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class AudioDecodeError extends Data.TaggedError('AudioDecodeError')<{
  readonly audioKey: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export class AudioPlaybackError extends Data.TaggedError('AudioPlaybackError')<{
  readonly audioKey: string;
  readonly message: string;
  readonly cause?: unknown;
}> {}

export type MobileAudioError =
  | AudioUnsupportedError
  | AudioContextBlockedError
  | AudioContextInterruptedError
  | AudioFetchError
  | AudioDecodeError
  | AudioPlaybackError;

export interface MobileAudioEnvironment {
  readonly isIOS: boolean;
  readonly isAndroid: boolean;
  readonly isMobile: boolean;
  readonly isInAppWebView: boolean;
  readonly webViewName: string | null;
  readonly supportsAudioSession: boolean;
}

const WEBVIEW_RULES: ReadonlyArray<{ readonly pattern: RegExp; readonly name: string }> = [
  { pattern: /Zalo/i, name: 'Zalo' },
  { pattern: /FBAN|FBAV|Messenger/i, name: 'Messenger / Facebook' },
  { pattern: /Instagram/i, name: 'Instagram' },
  { pattern: /BytedanceWebview|TikTok|musical_ly/i, name: 'TikTok' },
  { pattern: /Line\//i, name: 'Line' },
  { pattern: /; wv\)/i, name: 'In-App WebView' },
];

/**
 * Detects mobile platform, iPadOS desktop UA, WebView container, and AudioSession API support.
 */
export function detectMobileAudioEnvironment(input?: {
  readonly userAgent?: string;
  readonly maxTouchPoints?: number;
  readonly platform?: string;
  readonly hasAudioSession?: boolean;
}): MobileAudioEnvironment {
  const hasNavigator = typeof navigator !== 'undefined';
  const ua = input?.userAgent ?? (hasNavigator ? navigator.userAgent : '');
  const maxTouchPoints =
    input?.maxTouchPoints ?? (hasNavigator ? navigator.maxTouchPoints ?? 0 : 0);
  const platform = input?.platform ?? (hasNavigator ? navigator.platform ?? '' : '');
  const supportsAudioSession =
    input?.hasAudioSession ?? (hasNavigator && 'audioSession' in navigator);

  const isIOS =
    /iPhone|iPad|iPod/i.test(ua) || (platform === 'MacIntel' && maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isMobile = isIOS || isAndroid || /Mobile|Tablet/i.test(ua);

  let webViewName: string | null = null;
  for (const rule of WEBVIEW_RULES) {
    if (rule.pattern.test(ua)) {
      webViewName = rule.name;
      break;
    }
  }

  return {
    isIOS,
    isAndroid,
    isMobile,
    isInAppWebView: webViewName !== null,
    webViewName,
    supportsAudioSession,
  };
}

export interface SpeakerTestPolicyInput {
  readonly isMuted: boolean;
  readonly levelPercent: number;
  readonly autoRecoverVolume?: boolean;
}

export interface SpeakerTestPolicyPlan {
  readonly shouldUnmuteMaster: boolean;
  readonly targetLevelPercent: number | null;
  readonly autoRecovered: boolean;
  readonly recoveryNotice: string | null;
}

/**
 * Plans master-mute and 0%-level recovery before running a speaker test.
 */
export function prepareSpeakerTestPolicyEffect(
  input: SpeakerTestPolicyInput
): Effect.Effect<SpeakerTestPolicyPlan> {
  const autoRecoverVolume = input.autoRecoverVolume ?? true;
  if (!autoRecoverVolume) {
    return Effect.succeed({
      shouldUnmuteMaster: false,
      targetLevelPercent: null,
      autoRecovered: false,
      recoveryNotice: null,
    });
  }

  const shouldUnmuteMaster = input.isMuted;
  const targetLevelPercent = input.levelPercent <= 0 ? 100 : null;
  const autoRecovered = shouldUnmuteMaster || targetLevelPercent !== null;

  let recoveryNotice: string | null = null;
  if (shouldUnmuteMaster && targetLevelPercent !== null) {
    recoveryNotice = 'Đã tự bật lại loa và đặt mức 100%.';
  } else if (shouldUnmuteMaster) {
    recoveryNotice = 'Đã tự bỏ tắt tiếng để thử loa.';
  } else if (targetLevelPercent !== null) {
    recoveryNotice = 'Đã tự nâng mức loa từ 0% lên 100%.';
  }

  return Effect.succeed({
    shouldUnmuteMaster,
    targetLevelPercent,
    autoRecovered,
    recoveryNotice,
  });
}

export type SpeakerTestChannel = 'webaudio' | 'html-audio' | 'synth-fallback' | 'none';
export type SpeakerTestFeedbackTone = 'playing' | 'warning' | 'error';

export interface SpeakerTestFeedback {
  readonly tone: SpeakerTestFeedbackTone;
  readonly message: string;
  readonly hint: string | null;
  readonly canRetry: boolean;
}

export interface SpeakerTestOutcome {
  readonly ok: boolean;
  readonly channel: SpeakerTestChannel;
  readonly autoRecovered: boolean;
  readonly recoveryNotice: string | null;
  readonly failure?: MobileAudioError;
  readonly feedback: SpeakerTestFeedback;
}

/**
 * Maps speaker test channel, optional tagged error, and device environment into Vietnamese UI guidance.
 */
export function resolveSpeakerTestFeedback(params: {
  readonly channel: SpeakerTestChannel;
  readonly failure?: MobileAudioError;
  readonly recoveryNotice?: string | null;
  readonly env: MobileAudioEnvironment;
}): SpeakerTestFeedback {
  const { channel, failure, recoveryNotice, env } = params;

  if (channel === 'webaudio' || channel === 'html-audio') {
    const message = recoveryNotice
      ? `${recoveryNotice} Đang phát giọng mẫu...`
      : 'Đang phát giọng mẫu Quản trò...';

    let hint: string | null = null;
    if (env.isIOS && !env.supportsAudioSession) {
      hint = 'Nếu iPhone không có tiếng, hãy tắt nút gạt im lặng ở cạnh máy và tăng âm lượng media.';
    } else if (env.isIOS) {
      hint = 'Nếu chưa nghe rõ trên iPhone, hãy kiểm tra nút gạt im lặng cạnh máy và nút tăng âm lượng.';
    } else if (env.isMobile) {
      hint = 'Hãy tăng âm lượng phương tiện (Media) của điện thoại để nghe rõ hơn.';
    }

    return {
      tone: 'playing',
      message,
      hint,
      canRetry: false,
    };
  }

  if (channel === 'synth-fallback') {
    return {
      tone: 'warning',
      message: 'Không tải được giọng mẫu (kiểm tra mạng) — đã phát chuông kiểm tra loa.',
      hint: env.isIOS
        ? 'Nếu iPhone chưa nghe thấy chuông, hãy tắt nút gạt im lặng cạnh máy và tăng âm lượng media.'
        : 'Loa thiết bị vẫn hoạt động bình thường; thử lại khi mạng ổn định.',
      canRetry: true,
    };
  }

  switch (failure?._tag) {
    case 'AudioContextBlockedError':
      return {
        tone: 'error',
        message: env.isInAppWebView
          ? `Trình duyệt trong ${env.webViewName ?? 'ứng dụng'} đang chặn loa.`
          : 'Trình duyệt đang chặn tự động phát âm thanh.',
        hint: env.isInAppWebView
          ? 'Hãy chọn menu góc màn hình → Mở bằng Safari hoặc Chrome.'
          : 'Hãy chạm lại vào nút Thử loa hoặc kiểm tra quyền âm thanh của trang.',
        canRetry: true,
      };

    case 'AudioContextInterruptedError':
      return {
        tone: 'error',
        message: 'Âm thanh vừa bị hệ thống tạm ngắt (cuộc gọi, khóa màn hình hoặc đổi tai nghe).',
        hint: 'Hãy chạm lại vào nút Thử loa để kích hoạt lại loa.',
        canRetry: true,
      };

    case 'AudioFetchError':
      return {
        tone: 'error',
        message: 'Không tải được tệp giọng mẫu từ máy chủ.',
        hint: 'Kiểm tra kết nối mạng Wi-Fi / 4G rồi thử lại.',
        canRetry: true,
      };

    case 'AudioDecodeError':
      return {
        tone: 'error',
        message: 'Trình duyệt không giải mã được tệp âm thanh mẫu.',
        hint: env.isInAppWebView
          ? 'Hãy mở trang bằng Safari hoặc Chrome để nghe đầy đủ âm thanh.'
          : 'Hãy thử lại hoặc tải lại trang.',
        canRetry: true,
      };

    case 'AudioUnsupportedError':
      return {
        tone: 'error',
        message: 'Trình duyệt này không hỗ trợ phát âm thanh Web Audio.',
        hint: 'Hãy mở trang bằng Safari (iOS) hoặc Chrome (Android).',
        canRetry: true,
      };

    case 'AudioPlaybackError':
    default:
      return {
        tone: 'error',
        message: 'Không thể phát âm thanh thử loa lúc này.',
        hint: env.isIOS
          ? 'Kiểm tra nút gạt im lặng cạnh iPhone, âm lượng media rồi bấm thử lại.'
          : 'Kiểm tra âm lượng điện thoại rồi bấm thử lại.',
        canRetry: true,
      };
  }
}

/**
 * Decodes an ArrayBuffer safely on both Promise-based and legacy callback-based WebKit AudioContext,
 * cloning the input first so the caller's original bytes are never detached.
 */
export function decodeAudioDataCompat(
  ctx: Pick<AudioContext, 'decodeAudioData'>,
  audioBytes: ArrayBuffer
): Promise<AudioBuffer> {
  const copy = audioBytes.slice(0);
  return new Promise<AudioBuffer>((resolve, reject) => {
    let settled = false;
    const resolveOnce = (buffer: AudioBuffer) => {
      if (settled) return;
      settled = true;
      resolve(buffer);
    };
    const rejectOnce = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    try {
      const maybePromise = ctx.decodeAudioData(copy, resolveOnce, rejectOnce) as
        | Promise<AudioBuffer>
        | undefined;
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise.then(resolveOnce, rejectOnce);
      }
    } catch (err) {
      rejectOnce(err);
    }
  });
}

/**
 * Minimal 48-byte 1-channel 8kHz 16-bit silent PCM WAV data URI used to unlock iOS AVAudioSession.
 */
export const SILENT_WAV_DATA_URI =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQQAAAAAAAAA';
