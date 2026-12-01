import { Howl, Howler } from 'howler';

export type AudioStatus = 'unlocked' | 'blocked' | 'interrupted';
export type AudioDeviceMode = 'SINGLE_DEVICE' | 'MULTI_DEVICE';

export interface NarrationPrompt {
  audioKey: string;
  subtitle: string;
  durationMs?: number;
}

export const NARRATION_PROMPTS: Record<string, NarrationPrompt> = {
  night_start: {
    audioKey: 'night_start',
    subtitle: 'Đêm tới rồi, ngủ đi mấy bạn ơi! Nhắm mắt kỹ vào nha... ai hé mắt bị cắn ráng chịu á?',
    durationMs: 6000,
  },
  cupid: {
    audioKey: 'cupid',
    subtitle: 'Cupid ơi thức dậy đi! Chọn hai đứa để ghép đôi cho có tụ đi nè!',
    durationMs: 6000,
  },
  lovers: {
    audioKey: 'lovers',
    subtitle: 'Hai người yêu nhau mở mắt nhận diện nhau.',
    durationMs: 5000,
  },
  bodyguard: {
    audioKey: 'bodyguard',
    subtitle: 'Bảo vệ ơi! Thức dậy đi làm ca đêm nè! Đêm nay định che cho ai đây? Nhớ né người hôm qua ra nha!',
    durationMs: 7000,
  },
  wolf_pack: {
    audioKey: 'wolf_pack',
    subtitle: 'Mấy con Sói ơi dậy đi, đói chưa? Chọn lẹ một đứa tối nay ăn khuya đi nè!',
    durationMs: 7000,
  },
  night_werewolf: {
    audioKey: 'wolf_pack',
    subtitle: 'Mấy con Sói ơi dậy đi, đói chưa? Chọn lẹ một đứa tối nay ăn khuya đi nè!',
    durationMs: 7000,
  },
  night_werewolf_sleep: {
    audioKey: 'night_werewolf_sleep',
    subtitle: 'Chốt kèo rồi nha Sói... ngủ ngoan đi mấy đứa!',
    durationMs: 4500,
  },
  white_wolf: {
    audioKey: 'white_wolf',
    subtitle: 'Sói trắng dậy đánh lẻ đi nè! Đêm nay có muốn tiễn đồng đội nào đi trước không?',
    durationMs: 6500,
  },
  night_wild_child: {
    audioKey: 'night_wild_child',
    subtitle: 'Đứa con hoang dậy đi! Chọn đại một người làm idol đi nè. Idol mà chết... là bạn hóa Sói luôn đó nha!',
    durationMs: 7500,
  },
  wild_child: {
    audioKey: 'night_wild_child',
    subtitle: 'Đứa con hoang dậy đi! Chọn đại một người làm idol đi nè. Idol mà chết... là bạn hóa Sói luôn đó nha!',
    durationMs: 7500,
  },
  night_hoodlum: {
    audioKey: 'night_hoodlum',
    subtitle: 'Du côn thức dậy, chọn hai kẻ thù cần loại bỏ.',
    durationMs: 6000,
  },
  hoodlum: {
    audioKey: 'night_hoodlum',
    subtitle: 'Du côn thức dậy, chọn hai kẻ thù cần loại bỏ.',
    durationMs: 6000,
  },
  night_mason: {
    audioKey: 'night_mason',
    subtitle: 'Hội Tam Điểm mở mắt nhận diện nhau.',
    durationMs: 5000,
  },
  mason: {
    audioKey: 'night_mason',
    subtitle: 'Hội Tam Điểm mở mắt nhận diện nhau.',
    durationMs: 5000,
  },
  night_dire_wolf: {
    audioKey: 'night_dire_wolf',
    subtitle: 'Sói tuyết thức dậy, chọn một người làm bạn đồng hành.',
    durationMs: 6000,
  },
  dire_wolf: {
    audioKey: 'night_dire_wolf',
    subtitle: 'Sói tuyết thức dậy, chọn một người làm bạn đồng hành.',
    durationMs: 6000,
  },
  night_wolf_accursed: {
    audioKey: 'night_wolf_accursed',
    subtitle: 'Sói nguyền thức dậy. Bạn có muốn truyền nọc độc biến nạn nhân thành Ma Sói không?',
    durationMs: 6000,
  },
  wolf_accursed: {
    audioKey: 'night_wolf_accursed',
    subtitle: 'Sói nguyền thức dậy. Bạn có muốn truyền nọc độc biến nạn nhân thành Ma Sói không?',
    durationMs: 6000,
  },
  night_big_bad_wolf: {
    audioKey: 'night_big_bad_wolf',
    subtitle: 'Sói đại ca thức dậy, chọn thêm một người để cắn.',
    durationMs: 6000,
  },
  big_bad_wolf: {
    audioKey: 'night_big_bad_wolf',
    subtitle: 'Sói đại ca thức dậy, chọn thêm một người để cắn.',
    durationMs: 6000,
  },
  night_aura_seer: {
    audioKey: 'night_aura_seer',
    subtitle: 'Tiên tri hào quang thức dậy, chọn một người để soi hào quang.',
    durationMs: 6000,
  },
  aura_seer: {
    audioKey: 'night_aura_seer',
    subtitle: 'Tiên tri hào quang thức dậy, chọn một người để soi hào quang.',
    durationMs: 6000,
  },
  night_pi: {
    audioKey: 'night_pi',
    subtitle: 'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?',
    durationMs: 6500,
  },
  pi: {
    audioKey: 'night_pi',
    subtitle: 'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?',
    durationMs: 6500,
  },
  night_fox: {
    audioKey: 'night_fox',
    subtitle: 'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!',
    durationMs: 7000,
  },
  fox: {
    audioKey: 'night_fox',
    subtitle: 'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!',
    durationMs: 7000,
  },
  night_spellcaster: {
    audioKey: 'night_spellcaster',
    subtitle: 'Người phù phép thức dậy, chọn một người bị cấm nói hôm nay.',
    durationMs: 6000,
  },
  spellcaster: {
    audioKey: 'night_spellcaster',
    subtitle: 'Người phù phép thức dậy, chọn một người bị cấm nói hôm nay.',
    durationMs: 6000,
  },
  night_troublemaker: {
    audioKey: 'night_troublemaker',
    subtitle: 'Kẻ phá rối thức dậy. Bạn có muốn gây hỗn loạn cho cả làng không?',
    durationMs: 6000,
  },
  troublemaker: {
    audioKey: 'night_troublemaker',
    subtitle: 'Kẻ phá rối thức dậy. Bạn có muốn gây hỗn loạn cho cả làng không?',
    durationMs: 6000,
  },
  night_doppelganger: {
    audioKey: 'night_doppelganger',
    subtitle: 'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!',
    durationMs: 6500,
  },
  doppelganger: {
    audioKey: 'night_doppelganger',
    subtitle: 'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!',
    durationMs: 6500,
  },
  night_pied_piper: {
    audioKey: 'night_pied_piper',
    subtitle: 'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?',
    durationMs: 6500,
  },
  pied_piper: {
    audioKey: 'night_pied_piper',
    subtitle: 'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?',
    durationMs: 6500,
  },
  night_cult_leader: {
    audioKey: 'night_cult_leader',
    subtitle: 'Trưởng giáo phái thức dậy, chọn người kết nạp vào giáo phái.',
    durationMs: 6000,
  },
  cult_leader: {
    audioKey: 'night_cult_leader',
    subtitle: 'Trưởng giáo phái thức dậy, chọn người kết nạp vào giáo phái.',
    durationMs: 6000,
  },
  night_drunk: {
    audioKey: 'night_drunk',
    subtitle: 'Kẻ say rượu vẫn chưa tỉnh, tiếp tục ngủ say.',
    durationMs: 5000,
  },
  drunk: {
    audioKey: 'night_drunk',
    subtitle: 'Kẻ say rượu vẫn chưa tỉnh, tiếp tục ngủ say.',
    durationMs: 5000,
  },
  night_apprentice_seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 6500,
  },
  apprentice_seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 6500,
  },
  minion: {
    audioKey: 'minion',
    subtitle: 'Kẻ phản bội dậy ngó mặt chủ nhân Sói đi nè! Nhớ kỹ nha, để sáng mai còn biết đường bênh?',
    durationMs: 6500,
  },
  seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 6500,
  },
  sorcerer: {
    audioKey: 'sorcerer',
    subtitle: 'Pháp sư sói dậy đi! Đi săn xem ai là Tiên tri thật... để còn báo bầy nè!',
    durationMs: 6500,
  },
  witch: {
    audioKey: 'witch',
    subtitle: 'Phù thủy dậy đi! Có tính cứu vớt cuộc đời ai... hay quăng bình độc tiễn luôn một đứa không?',
    durationMs: 7000,
  },
  night_end: {
    audioKey: 'night_end',
    subtitle: 'Sáng rồi! Dậy đi mấy keo ơi! Ngồi thẳng dậy coi đêm qua có ai bay màu không nè?',
    durationMs: 6500,
  },
  night_peaceful: {
    audioKey: 'night_peaceful',
    subtitle: 'Ủa... đêm qua êm ru luôn á? Chắc Bảo vệ gánh còng lưng, hoặc là... bầy Sói ngủ quên rồi!',
    durationMs: 7000,
  },
  night_casualties: {
    audioKey: 'night_casualties',
    subtitle: 'Xin chia buồn nha... đêm qua có người chính thức đăng xuất khỏi làng rồi! Ngước lên màn hình coi ai xui nhất hôm nay đi?',
    durationMs: 7500,
  },
  day_discuss: {
    audioKey: 'day_discuss',
    subtitle: 'Rồi! Tới giờ combat! Cả làng có ba phút cãi nhau, ai nghi ai thì lôi ra nói lẹ đi nha!',
    durationMs: 6500,
  },
  day_twilight: {
    audioKey: 'day_twilight',
    subtitle: 'Ê! Sắp tối rồi mấy bạn ơi! Còn đúng một phút nữa thôi, chốt kèo lẹ đi không hết giờ giờ!',
    durationMs: 6500,
  },
  day_vote: {
    audioKey: 'day_vote',
    subtitle: 'Hết giờ giải trình rồi nha! Tới công chuyện bỏ phiếu tiễn một người lên đường nè!',
    durationMs: 6500,
  },
  hunter_shot: {
    audioKey: 'hunter_shot',
    subtitle: 'Khoan đã! Thợ săn vừa ngã xuống nhưng vẫn còn đạn nha! Cho mười lăm giây kéo theo một đứa đi cùng cho đỡ buồn nè!',
    durationMs: 7500,
  },
  day_hunter_shoot: {
    audioKey: 'hunter_shot',
    subtitle: 'Khoan đã! Thợ săn vừa ngã xuống nhưng vẫn còn đạn nha! Cho mười lăm giây kéo theo một đứa đi cùng cho đỡ buồn nè!',
    durationMs: 7500,
  },
  mayor_election: {
    audioKey: 'mayor_election',
    subtitle: 'Cả làng tiến hành bỏ phiếu bầu Trưởng làng!',
    durationMs: 5000,
  },
  mayor_succession: {
    audioKey: 'mayor_succession',
    subtitle: 'Ối dồi ôi! Trưởng làng bay màu rồi! Chọn lẹ người kế nhiệm trong mười giây đi, không mất cái mũ bây giờ!',
    durationMs: 7000,
  },
  day_bear_growl: {
    audioKey: 'day_bear_growl',
    subtitle: 'Ối dồi ôi! Sáng nay Gấu gầm ầm trời rồi! Chắc chắn có Sói đang ngồi sát bên Người thuần gấu đó nha!',
    durationMs: 7000,
  },
  day_prince_reveal: {
    audioKey: 'day_prince_reveal',
    subtitle: 'Người bị kết án là Hoàng tử! Hoàng tử lật bài thoát chết, hôm nay không ai bị treo cổ!',
    durationMs: 6000,
  },
  day_lunar_event: {
    audioKey: 'day_lunar_event',
    subtitle: 'Khoan! Dừng lại hai giây! Trăng hôm nay đổi màu rồi mấy bạn ơi... nghe kỹ luật mới nè!',
    durationMs: 6500,
  },
  angel_win: {
    audioKey: 'angel_win',
    subtitle: 'Thiên sứ đã bị dân làng bỏ phiếu treo cổ ngay trong Ngày 1 và giành chiến thắng!',
    durationMs: 7000,
  },
};

export const NARRATION_VARIATIONS: Record<string, NarrationPrompt[]> = {};

export class AudioController {
  private bgmHowl: Howl | null = null;
  private currentVoiceHowl: Howl | null = null;
  private audioStatus: AudioStatus = 'blocked';
  private deviceMode: AudioDeviceMode = 'MULTI_DEVICE';
  private isMuted: boolean = false;
  private bgmVolume: number = 0.2;
  private voiceVolume: number = 0.9;
  private isDucked: boolean = false;
  private currentSubtitle: string = '';
  private lastPlayedTurnKey: string | null = null;
  private lastVariationIndexByKey: Map<string, number> = new Map();
  private voiceSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private ttsTimer: ReturnType<typeof setTimeout> | null = null;
  private narrationSeq: number = 0;
  private subtitleListeners: Set<(sub: string) => void> = new Set();
  private statusListeners: Set<(status: AudioStatus) => void> = new Set();

  constructor() {
    this.setupAutoplayUnlock();
  }

  /**
   * Theo dõi và thông báo trạng thái âm thanh tới UI (Host).
   */
  public getAudioStatus(): AudioStatus {
    return this.audioStatus;
  }

  public subscribeAudioStatus(listener: (status: AudioStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.audioStatus);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  public setAudioStatus(status: AudioStatus): void {
    if (this.audioStatus === status) return;
    this.audioStatus = status;
    for (const listener of this.statusListeners) {
      try {
        listener(status);
      } catch {
        // ignore listener errors
      }
    }
  }

  /**
   * Tự động mở khóa Web Audio context ngay lần đầu tiên user chạm / click vào màn hình.
   */
  public setupAutoplayUnlock(): void {
    if (typeof window === 'undefined') return;

    // Kiểm tra trạng thái khởi tạo của AudioContext nếu Howler đã sinh
    if (Howler.ctx) {
      this.attachContextListener();
      if (Howler.ctx.state === 'running') {
        this.setAudioStatus('unlocked');
      } else {
        this.setAudioStatus('blocked');
      }
    }

    const unlockHandler = () => {
      void this.unlockAudio();
      window.removeEventListener('click', unlockHandler);
      window.removeEventListener('touchstart', unlockHandler);
      window.removeEventListener('keydown', unlockHandler);
    };

    window.addEventListener('click', unlockHandler, { once: true });
    window.addEventListener('touchstart', unlockHandler, { once: true });
    window.addEventListener('keydown', unlockHandler, { once: true });
  }

  /**
   * Lắng nghe trạng thái AudioContext (hỗ trợ phát hiện gián đoạn trên iOS Safari / Android).
   */
  private attachContextListener(): void {
    if (typeof window === 'undefined') return;
    const ctx = Howler.ctx;
    if (ctx && !ctx.onstatechange) {
      ctx.onstatechange = () => {
        if (ctx.state === 'running') {
          this.setAudioStatus('unlocked');
        } else if (ctx.state === 'suspended') {
          this.setAudioStatus('blocked');
        } else if ((ctx.state as string) === 'interrupted') {
          this.setAudioStatus('interrupted');
        }
      };
    }
  }

  /**
   * Mở khóa AudioContext chủ động khi Host bấm nút phục hồi trên giao diện.
   */
  public async unlockAudio(): Promise<boolean> {
    if (typeof window === 'undefined') return true;

    try {
      if (!Howler.ctx) {
        // Khởi tạo Howler.ctx ngay trong user gesture để tránh iOS/mobile chặn Howl.play() về sau
        Howler.volume(Howler.volume());
      }

      const ctx = Howler.ctx;
      if (!ctx) {
        this.setAudioStatus('blocked');
        return false;
      }

      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        await ctx.resume();
      }
      this.attachContextListener();

      if (ctx.state === 'running') {
        this.setAudioStatus('unlocked');
        return true;
      }

      this.setAudioStatus((ctx.state as string) === 'interrupted' ? 'interrupted' : 'blocked');
      return false;
    } catch {
      this.setAudioStatus('blocked');
      return false;
    }
  }

  public subscribeSubtitle(listener: (sub: string) => void): () => void {
    this.subtitleListeners.add(listener);
    listener(this.currentSubtitle);
    return () => {
      this.subtitleListeners.delete(listener);
    };
  }

  public getCurrentSubtitle(): string {
    return this.currentSubtitle;
  }

  private setSubtitle(sub: string): void {
    this.currentSubtitle = sub;
    for (const listener of this.subtitleListeners) {
      try {
        listener(sub);
      } catch {
        // ignore listener errors
      }
    }
  }

  public clearSubtitle(): void {
    this.setSubtitle('');
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    Howler.mute(this.isMuted);
    if (this.isMuted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    return this.isMuted;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  public setDeviceMode(mode: AudioDeviceMode): void {
    this.deviceMode = mode;
  }

  public getDeviceMode(): AudioDeviceMode {
    return this.deviceMode;
  }

  public getBgmVolume(): number {
    return this.bgmVolume;
  }

  public setBgmVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.bgmVolume = clamped;
    if (this.bgmHowl && !this.isMuted) {
      this.bgmHowl.volume(this.isDucked ? clamped * 0.25 : clamped);
    }
  }

  public getVoiceVolume(): number {
    return this.voiceVolume;
  }

  public setVoiceVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.voiceVolume = clamped;
    if (this.currentVoiceHowl && !this.isMuted) {
      this.currentVoiceHowl.volume(clamped);
    }
  }

  private playSynthChime(startFreq: number, endFreq: number, rampSec: number, durationSec: number): void {
    if (this.deviceMode === 'SINGLE_DEVICE' || this.isMuted || typeof window === 'undefined') return;

    try {
      const isReused = Boolean(Howler.ctx);
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Howler.ctx && !AudioCtx) return;

      const ctx = Howler.ctx || new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(endFreq, ctx.currentTime + rampSec);

      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.2, ctx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);

      osc.connect(gain);
      gain.connect(ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + durationSec);

      if (!isReused) {
        setTimeout(() => {
          void ctx.close();
        }, Math.ceil(durationSec * 1000) + 100);
      }
    } catch {
      // ignore web audio errors
    }
  }

  /**
   * Phát tiếng chuông transition chime chuyển lượt bằng Web Audio oscillator (không cần file mp3).
   * Ở chế độ SINGLE_DEVICE sẽ im lặng hoàn toàn.
   */
  public playTransitionChime(): void {
    this.playSynthChime(587.33, 880, 0.25, 0.5);
  }

  /**
   * Phát hiệu ứng âm thanh xác nhận thao tác (SFX) ở chế độ MULTI_DEVICE.
   * Ở chế độ SINGLE_DEVICE sẽ im lặng hoàn toàn để tránh gây nhiễu khi chuyền máy.
   */
  public playConfirmSfx(): void {
    this.playSynthChime(659.25, 1046.5, 0.12, 0.24);
  }

  /**
   * Phát tiếng chuông Tuần Trăng (2 nốt nhẹ nhàng) bằng Web Audio API.
   * An toàn no-op nếu đang tắt tiếng, SINGLE_DEVICE, hoặc thiếu AudioContext (headless test).
   */
  public playLunarChime(): Promise<void> {
    if (this.deviceMode === 'SINGLE_DEVICE' || this.isMuted || typeof window === 'undefined') {
      return Promise.resolve();
    }

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Howler.ctx && !AudioCtx) {
        return Promise.resolve();
      }

      const isReused = Boolean(Howler.ctx);
      const ctx = Howler.ctx || new AudioCtx!();
      const now = ctx.currentTime;

      const scheduleNote = (freq: number, startOffsetSec: number, durationSec: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffsetSec);

        gain.gain.setValueAtTime(0.001, now + startOffsetSec);
        gain.gain.linearRampToValueAtTime(peakGain, now + startOffsetSec + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffsetSec + durationSec);

        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + startOffsetSec);
        osc.stop(now + startOffsetSec + durationSec);
      };

      // Hai nốt mềm C5 -> G5
      scheduleNote(523.25, 0, 0.24, 0.14);
      scheduleNote(783.99, 0.14, 0.34, 0.12);

      if (!isReused) {
        setTimeout(() => {
          void ctx.close().catch(() => {});
        }, 600);
      }

      return new Promise((resolve) => {
        setTimeout(resolve, 480);
      });
    } catch {
      return Promise.resolve();
    }
  }

  /**
   * Phát chuông Tuần Trăng rồi đọc thông báo sự kiện buổi sáng,
   * hủy bỏ narration trước đó để tránh chồng lấn với night_end hoặc day_discuss.
   */
  public playLunarAnnouncement(
    titleVi: string,
    categoryLabelVi: string,
    onEnded?: () => void,
  ): void {
    void this.unlockAudio();

    const seq = ++this.narrationSeq;
    if (this.voiceSafetyTimer) {
      clearTimeout(this.voiceSafetyTimer);
      this.voiceSafetyTimer = null;
    }
    if (this.ttsTimer) {
      clearTimeout(this.ttsTimer);
      this.ttsTimer = null;
    }
    if (this.currentVoiceHowl) {
      try {
        this.currentVoiceHowl.stop();
        this.currentVoiceHowl.unload();
      } catch {
        // ignore
      }
      this.currentVoiceHowl = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    const announcementText = categoryLabelVi
      ? `${categoryLabelVi}: ${titleVi}.`
      : `${titleVi}.`;
    this.setSubtitle(announcementText);

    if (this.isMuted) {
      this.duckBGM(false);
      onEnded?.();
      return;
    }

    void this.playLunarChime().then(() => {
      if (seq !== this.narrationSeq) return;

      if (this.isMuted || typeof window === 'undefined' || typeof window.Audio === 'undefined') {
        this.duckBGM(false);
        onEnded?.();
        return;
      }

      this.duckBGM(true);

      let finished = false;
      const finishVoice = () => {
        if (finished) return;
        finished = true;
        if (this.voiceSafetyTimer) {
          clearTimeout(this.voiceSafetyTimer);
          this.voiceSafetyTimer = null;
        }
        if (seq !== this.narrationSeq) return;
        this.duckBGM(false);
        onEnded?.();
      };

      this.voiceSafetyTimer = setTimeout(finishVoice, 8500);
      try {
        const lunarSound = new Howl({
          src: ['/audio/day_lunar_event.mp3'],
          volume: this.voiceVolume,
          onloaderror: () => {
            finishVoice();
          },
          onplayerror: () => {
            this.setAudioStatus('blocked');
            finishVoice();
          },
          onend: () => {
            finishVoice();
          },
        });
        this.currentVoiceHowl = lunarSound;
        lunarSound.play();
      } catch {
        finishVoice();
      }
    });
  }

  /**
   * Đã tắt Web Speech API TTS để tránh giọng đọc máy khi thiếu file MP3.
   * Giữ method rỗng an toàn để tương thích các caller cũ.
   */
  public speakTTS(_text: string, onEnd?: () => void, _durationMs?: number): void {
    onEnd?.();
  }

  /**
   * Bắt đầu phát BGM ban đêm với âm lượng 20%, lặp lại.
   */
  public playNightBGM(): void {
    if (this.isMuted) return;
    if (typeof window === 'undefined' || typeof window.Audio === 'undefined') return;

    if (this.bgmHowl) {
      if (!this.bgmHowl.playing()) {
        try {
          this.bgmHowl.play();
        } catch {
          this.setAudioStatus('blocked');
        }
      }
      return;
    }

    try {
      this.bgmHowl = new Howl({
        src: ['/audio/bgm_night.mp3'],
        loop: true,
        volume: this.isDucked ? 0.05 : this.bgmVolume,
        html5: true,
        onloaderror: () => {
          this.bgmHowl = null;
        },
        onplayerror: () => {
          this.setAudioStatus('blocked');
        },
      });

      this.bgmHowl.play();
    } catch {
      this.bgmHowl = null;
      this.setAudioStatus('blocked');
    }
  }

  public stopNightBGM(): void {
    if (this.bgmHowl) {
      try {
        this.bgmHowl.stop();
        this.bgmHowl.unload();
      } catch {
        // ignore
      }
      this.bgmHowl = null;
    }
    this.isDucked = false;
  }

  /**
   * Giảm âm lượng BGM (audio ducking) khi có voice đọc và khôi phục an toàn.
   */
  public duckBGM(duck: boolean): void {
    if (!this.bgmHowl) return;
    if (this.isDucked === duck) return;
    this.isDucked = duck;
    const targetVol = duck ? 0.05 : this.bgmVolume;
    try {
      this.bgmHowl.fade(this.bgmHowl.volume(), targetVol, 300);
    } catch {
      // ignore fade error
    }
  }

  public resetLastPlayedTurn(): void {
    this.lastPlayedTurnKey = null;
  }

  private selectPromptForTurn(turnKey: string): NarrationPrompt | undefined {
    const variations = NARRATION_VARIATIONS[turnKey];
    if (variations && variations.length > 0) {
      if (variations.length === 1) {
        this.lastVariationIndexByKey.set(turnKey, 0);
        return variations[0];
      }
      const lastIdx = this.lastVariationIndexByKey.get(turnKey);
      const candidates: number[] = [];
      for (let i = 0; i < variations.length; i++) {
        if (i !== lastIdx) candidates.push(i);
      }
      const pickedIdx = candidates[Math.floor(Math.random() * candidates.length)] ?? 0;
      this.lastVariationIndexByKey.set(turnKey, pickedIdx);
      return variations[pickedIdx];
    }
    return NARRATION_PROMPTS[turnKey];
  }

  /**
   * Điều phối phát câu lệnh âm thanh theo turnKey:
   * 1. Chống phát đúp sau khi Host reconnect hoặc socket gửi snapshot lặp.
   * 2. Chọn biến thể lời dẫn khác lần gần nhất (nếu có trong NARRATION_VARIATIONS).
   * 3. Cập nhật phụ đề câu lệnh hiển thị trên màn hình.
   * 4. Phát transition chime báo hiệu đổi lượt (im lặng ở chế độ SINGLE_DEVICE).
   * 5. Thử tải file MP3 `/audio/<audioKey>.mp3`, nếu thiếu biến thể thì fallback về `NARRATION_PROMPTS[turnKey]`.
   * 6. Nếu file MP3 load lỗi (404/thiếu file) -> Fallback sang Web Speech API (TTS).
   * 7. Luôn có Safety Fallback Timer để bảo đảm duckBGM(false) và onComplete được gọi.
   */
  public playTurnNarration(turnKey: string, onComplete?: () => void, force = false): void {
    void this.unlockAudio();

    const fallbackPrompt = NARRATION_PROMPTS[turnKey];
    const hasVariations = Boolean(NARRATION_VARIATIONS[turnKey]?.length);
    if (!hasVariations && !fallbackPrompt) {
      onComplete?.();
      return;
    }

    // 1. Chống đọc đúp nếu cùng 1 lượt và không phải thao tác bấm ép 'Phát lại' (force)
    if (!force && this.lastPlayedTurnKey === turnKey) {
      onComplete?.();
      return;
    }

    const prompt = this.selectPromptForTurn(turnKey);
    if (!prompt) {
      onComplete?.();
      return;
    }
    this.lastPlayedTurnKey = turnKey;

    // 2. Phụ đề trực quan
    this.setSubtitle(prompt.subtitle);

    // 3. Chime báo hiệu
    this.playTransitionChime();

    // Dừng voice trước đó và timer nếu có
    const seq = ++this.narrationSeq;
    if (this.voiceSafetyTimer) {
      clearTimeout(this.voiceSafetyTimer);
      this.voiceSafetyTimer = null;
    }
    if (this.ttsTimer) {
      clearTimeout(this.ttsTimer);
      this.ttsTimer = null;
    }

    if (this.currentVoiceHowl) {
      try {
        this.currentVoiceHowl.stop();
        this.currentVoiceHowl.unload();
      } catch {
        // ignore
      }
      this.currentVoiceHowl = null;
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    if (this.isMuted) {
      this.duckBGM(false);
      onComplete?.();
      return;
    }

    // Nếu môi trường không có HTMLAudioElement (như bun test / node), dừng ở đây và hoàn tất
    if (typeof window === 'undefined' || typeof window.Audio === 'undefined') {
      this.duckBGM(false);
      onComplete?.();
      return;
    }

    // Hạ BGM khi đọc voice
    this.duckBGM(true);

    let finished = false;
    const finishVoice = () => {
      if (finished) return;
      finished = true;
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
      if (seq !== this.narrationSeq) return;
      this.duckBGM(false);
      onComplete?.();
    };

    // Safety timer: Đảm bảo 100% kết thúc lượt và trả BGM volume bình thường
    const maxSafetyMs = Math.max(4000, (prompt.durationMs ?? 6000) + 2000);
    this.voiceSafetyTimer = setTimeout(finishVoice, maxSafetyMs);

    const playHowlFile = (audioKey: string, onLoadFail: () => void) => {
      const sound = new Howl({
        src: [`/audio/${audioKey}.mp3`],
        volume: this.voiceVolume,
        onloaderror: onLoadFail,
        onplayerror: () => {
          this.setAudioStatus('blocked');
          finishVoice();
        },
        onend: () => {
          finishVoice();
        },
      });

      this.currentVoiceHowl = sound;
      sound.play();
    };

    try {
      // 4. Thử tải MP3 biến thể; nếu thiếu file biến thể thì fallback về NARRATION_PROMPTS[turnKey].
      // Nếu vẫn thiếu file MP3 thì chỉ hiện phụ đề và hoàn tất luôn (không gọi Web Speech TTS).
      playHowlFile(prompt.audioKey, () => {
        if (fallbackPrompt && fallbackPrompt.audioKey !== prompt.audioKey) {
          try {
            playHowlFile(fallbackPrompt.audioKey, finishVoice);
          } catch {
            finishVoice();
          }
        } else {
          finishVoice();
        }
      });
    } catch {
      finishVoice();
    }
  }

  /**
   * Dọn sạch toàn bộ âm thanh và giải phóng tài nguyên (dùng khi Rời phòng hoặc Rematch).
   */
  public stopAll(): void {
    this.narrationSeq += 1;
    if (this.voiceSafetyTimer) {
      clearTimeout(this.voiceSafetyTimer);
      this.voiceSafetyTimer = null;
    }
    if (this.ttsTimer) {
      clearTimeout(this.ttsTimer);
      this.ttsTimer = null;
    }
    if (this.currentVoiceHowl) {
      try {
        this.currentVoiceHowl.stop();
        this.currentVoiceHowl.unload();
      } catch {
        // ignore
      }
      this.currentVoiceHowl = null;
    }
    this.duckBGM(false);
    this.stopNightBGM();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    this.clearSubtitle();
    this.resetLastPlayedTurn();
  }
}

export const audioController = new AudioController();
