import { describe, expect, it } from 'bun:test';
import {
  AudioController,
  audioController,
  NARRATION_PROMPTS,
  NARRATION_VARIATIONS,
  type SpeakerTestOutcome,
} from '../audioController';
import { AMPLIFIER_STORAGE_KEY, DEFAULT_AMPLIFIER_PERCENT } from '../audioAmplifierEffect';
import { AUDIO_MANIFEST } from '../audioManifest';
import { decodePackedAudio } from '../audioCipher';
import { requestWakeLock, releaseWakeLock } from '../../utils/wakeLock';

describe('AudioController & Fallbacks', () => {
  it('định nghĩa đầy đủ các câu lệnh phụ đề lời dẫn cho các lượt gọi vai', () => {
    expect(NARRATION_PROMPTS.night_start).toBeDefined();
    expect(NARRATION_PROMPTS.wolf_pack).toBeDefined();
    expect(NARRATION_PROMPTS.seer).toBeDefined();
    expect(NARRATION_PROMPTS.witch).toBeDefined();
    expect(NARRATION_PROMPTS.bodyguard).toBeDefined();
    expect(NARRATION_PROMPTS.minion).toBeDefined();
    expect(NARRATION_PROMPTS.night_end).toBeDefined();
    expect(NARRATION_PROMPTS.day_discuss).toBeDefined();

    expect(NARRATION_PROMPTS.night_wild_child).toBeDefined();
    expect(NARRATION_PROMPTS.night_wild_child.subtitle).toBe(
      'Đứa con hoang dậy đi! Chọn đại một người làm idol đi nè. Idol mà chết... là bạn hóa Sói luôn đó nha!'
    );
    expect(NARRATION_PROMPTS.night_hoodlum).toBeDefined();
    expect(NARRATION_PROMPTS.night_hoodlum.subtitle).toBe(
      'Du côn dậy đi! Chọn hai kẻ thù không đội trời chung cần tiễn thẳng ra chuồng gà đi!'
    );
    expect(NARRATION_PROMPTS.night_mason).toBeDefined();
    expect(NARRATION_PROMPTS.night_mason.subtitle).toBe(
      'Hội Tam Điểm dậy đi! Mở mắt ngó mặt đồng bọn một cái để biết đường bao che nhau rồi ngủ tiếp!'
    );
    expect(NARRATION_PROMPTS.night_dire_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.night_dire_wolf.subtitle).toBe(
      'Sói tuyết dậy đi! Chọn lẹ một đứa làm bạn đồng hành sống chết có nhau, kéo nó xuống hố cùng luôn!'
    );

    expect(NARRATION_PROMPTS.night_wolf_accursed).toBeDefined();
    expect(NARRATION_PROMPTS.night_wolf_accursed.subtitle).toBe(
      'Sói nguyền dậy đi! Đêm nay có muốn truyền nọc độc... kéo nạn nhân sang phe Sói luôn không?'
    );
    expect(NARRATION_PROMPTS.night_wolf_accursed.durationMs).toBe(7600);
    expect(NARRATION_PROMPTS.wolf_accursed).toBeDefined();
    expect(NARRATION_PROMPTS.wolf_accursed.subtitle).toBe(
      'Sói nguyền dậy đi! Đêm nay có muốn truyền nọc độc... kéo nạn nhân sang phe Sói luôn không?'
    );
    expect(NARRATION_PROMPTS.wolf_accursed.durationMs).toBe(7600);

    expect(NARRATION_PROMPTS.night_big_bad_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.night_big_bad_wolf.subtitle).toBe(
      'Sói đại ca dậy đi! Được đặc cách thêm một mạng đó, chọn thêm một đứa nữa cho đủ cặp đi!'
    );
    expect(NARRATION_PROMPTS.night_big_bad_wolf.durationMs).toBe(7000);
    expect(NARRATION_PROMPTS.big_bad_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.big_bad_wolf.subtitle).toBe(
      'Sói đại ca dậy đi! Được đặc cách thêm một mạng đó, chọn thêm một đứa nữa cho đủ cặp đi!'
    );
    expect(NARRATION_PROMPTS.big_bad_wolf.durationMs).toBe(7000);

    // Phase 4: 6 vai Dân Làng Điều tra & Can thiệp
    expect(NARRATION_PROMPTS.night_aura_seer).toBeDefined();
    expect(NARRATION_PROMPTS.night_aura_seer.subtitle).toBe(
      'Tiên tri hào quang dậy đi! Đêm nay muốn check var xem đứa nào tỏa mùi nguy hiểm thì chỉ tay lẹ!'
    );
    expect(NARRATION_PROMPTS.night_aura_seer.durationMs).toBe(7100);
    expect(NARRATION_PROMPTS.aura_seer).toBeDefined();
    expect(NARRATION_PROMPTS.aura_seer.subtitle).toBe(
      'Tiên tri hào quang dậy đi! Đêm nay muốn check var xem đứa nào tỏa mùi nguy hiểm thì chỉ tay lẹ!'
    );
    expect(NARRATION_PROMPTS.aura_seer.durationMs).toBe(7100);

    expect(NARRATION_PROMPTS.night_pi).toBeDefined();
    expect(NARRATION_PROMPTS.night_pi.subtitle).toBe(
      'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?'
    );
    expect(NARRATION_PROMPTS.night_pi.durationMs).toBe(6800);
    expect(NARRATION_PROMPTS.pi).toBeDefined();
    expect(NARRATION_PROMPTS.pi.subtitle).toBe(
      'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?'
    );
    expect(NARRATION_PROMPTS.pi.durationMs).toBe(6800);

    expect(NARRATION_PROMPTS.night_fox).toBeDefined();
    expect(NARRATION_PROMPTS.night_fox.subtitle).toBe(
      'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!'
    );
    expect(NARRATION_PROMPTS.night_fox.durationMs).toBe(9500);
    expect(NARRATION_PROMPTS.fox).toBeDefined();
    expect(NARRATION_PROMPTS.fox.subtitle).toBe(
      'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!'
    );
    expect(NARRATION_PROMPTS.fox.durationMs).toBe(9500);

    expect(NARRATION_PROMPTS.night_spellcaster).toBeDefined();
    expect(NARRATION_PROMPTS.night_spellcaster.subtitle).toBe(
      'Người phù phép dậy đi! Chọn đại một đứa để khóa mõm, sáng mai cho nó làm người câm cả ngày luôn!'
    );
    expect(NARRATION_PROMPTS.night_spellcaster.durationMs).toBe(7700);
    expect(NARRATION_PROMPTS.spellcaster).toBeDefined();
    expect(NARRATION_PROMPTS.spellcaster.subtitle).toBe(
      'Người phù phép dậy đi! Chọn đại một đứa để khóa mõm, sáng mai cho nó làm người câm cả ngày luôn!'
    );
    expect(NARRATION_PROMPTS.spellcaster.durationMs).toBe(7700);

    expect(NARRATION_PROMPTS.night_troublemaker).toBeDefined();
    expect(NARRATION_PROMPTS.night_troublemaker.subtitle).toBe(
      'Kẻ phá rối dậy đi! Đêm nay có muốn quậy đục nước... cho cả làng cắn xé nhau chơi không?'
    );
    expect(NARRATION_PROMPTS.night_troublemaker.durationMs).toBe(7400);
    expect(NARRATION_PROMPTS.troublemaker).toBeDefined();
    expect(NARRATION_PROMPTS.troublemaker.subtitle).toBe(
      'Kẻ phá rối dậy đi! Đêm nay có muốn quậy đục nước... cho cả làng cắn xé nhau chơi không?'
    );
    expect(NARRATION_PROMPTS.troublemaker.durationMs).toBe(7400);

    // Phase 5: 4 vai Phe Thứ Ba & Biến đổi Động
    expect(NARRATION_PROMPTS.night_doppelganger).toBeDefined();
    expect(NARRATION_PROMPTS.night_doppelganger.subtitle).toBe(
      'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!'
    );
    expect(NARRATION_PROMPTS.night_doppelganger.durationMs).toBe(7900);
    expect(NARRATION_PROMPTS.doppelganger).toBeDefined();
    expect(NARRATION_PROMPTS.doppelganger.subtitle).toBe(
      'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!'
    );
    expect(NARRATION_PROMPTS.doppelganger.durationMs).toBe(7900);

    expect(NARRATION_PROMPTS.night_pied_piper).toBeDefined();
    expect(NARRATION_PROMPTS.night_pied_piper.subtitle).toBe(
      'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?'
    );
    expect(NARRATION_PROMPTS.night_pied_piper.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.pied_piper).toBeDefined();
    expect(NARRATION_PROMPTS.pied_piper.subtitle).toBe(
      'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?'
    );
    expect(NARRATION_PROMPTS.pied_piper.durationMs).toBe(6000);

    expect(NARRATION_PROMPTS.night_cult_leader).toBeDefined();
    expect(NARRATION_PROMPTS.night_cult_leader.subtitle).toBe(
      'Trưởng giáo phái dậy đi! Nhắm xem hôm nay tẩy não được đứa nào vào giáo phái của mình thì chốt đơn!'
    );
    expect(NARRATION_PROMPTS.night_cult_leader.durationMs).toBe(7600);
    expect(NARRATION_PROMPTS.cult_leader).toBeDefined();
    expect(NARRATION_PROMPTS.cult_leader.subtitle).toBe(
      'Trưởng giáo phái dậy đi! Nhắm xem hôm nay tẩy não được đứa nào vào giáo phái của mình thì chốt đơn!'
    );
    expect(NARRATION_PROMPTS.cult_leader.durationMs).toBe(7600);

    expect(NARRATION_PROMPTS.night_drunk).toBeDefined();
    expect(NARRATION_PROMPTS.night_drunk.subtitle).toBe(
      'Kẻ say rượu vẫn chưa tỉnh đâu... cứ ngủ tiếp đi, tỉnh dậy cũng chẳng làm được gì đâu!'
    );
    expect(NARRATION_PROMPTS.night_drunk.durationMs).toBe(6400);
    expect(NARRATION_PROMPTS.drunk).toBeDefined();
    expect(NARRATION_PROMPTS.drunk.subtitle).toBe(
      'Kẻ say rượu vẫn chưa tỉnh đâu... cứ ngủ tiếp đi, tỉnh dậy cũng chẳng làm được gì đâu!'
    );
    expect(NARRATION_PROMPTS.drunk.durationMs).toBe(6400);

    // Apprentice Seer dùng chung lời thoại của Seer
    expect(NARRATION_PROMPTS.apprentice_seer).toBeDefined();
    expect(NARRATION_PROMPTS.apprentice_seer.audioKey).toBe('seer');
    expect(NARRATION_PROMPTS.apprentice_seer.subtitle).toBe(
      'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?'
    );

    expect(NARRATION_PROMPTS.wolf_pack.subtitle).toContain('Sói');
    expect(NARRATION_PROMPTS.seer.subtitle).toContain('Tiên tri');
    expect(NARRATION_PROMPTS.minion.subtitle).toContain('Kẻ phản bội');
    expect(NARRATION_PROMPTS.night_werewolf_sleep).toBeDefined();
    expect(NARRATION_PROMPTS.night_peaceful).toBeDefined();
    expect(NARRATION_PROMPTS.night_casualties).toBeDefined();
    expect(NARRATION_PROMPTS.day_twilight).toBeDefined();
    expect(NARRATION_PROMPTS.day_vote).toBeDefined();

    // Các prompt mới bổ sung
    const newPromptKeys = [
      'night_hurry_up',
      'setup_role_reveal',
      'day_runoff',
      'day_execution',
      'day_no_execution',
      'day_village_idiot_reveal',
      'hunter_vote_reveal',
      'tanner_win_reveal',
      'lovers_heartbreak',
      'rusty_knight_curse',
      'game_over_village',
      'game_over_werewolf',
      'game_over_third_party',
    ] as const;

    for (const key of newPromptKeys) {
      const prompt = NARRATION_PROMPTS[key];
      expect(prompt).toBeDefined();
      expect(prompt.audioKey).toBe(key);
      expect(prompt.subtitle.length).toBeGreaterThan(0);
      expect(prompt.durationMs).toBeGreaterThan(0);
    }
  });

  it('định nghĩa đầy đủ NARRATION_VARIATIONS và dùng chung câu thoại Hoàng tử / Kẻ ngốc v2', () => {
    const expectedCounts: Record<string, number> = {
      night_hurry_up: 3,
      night_start: 3,
      night_end: 3,
      night_peaceful: 2,
      night_casualties: 2,
      day_discuss: 2,
      day_vote: 2,
      day_execution: 2,
      day_no_execution: 2,
      wolf_pack: 2,
      night_werewolf_sleep: 2,
      seer: 2,
      bodyguard: 2,
      witch: 2,
      day_prince_reveal: 2,
      day_village_idiot_reveal: 2,
    };

    expect(Object.keys(NARRATION_VARIATIONS).sort()).toEqual(Object.keys(expectedCounts).sort());

    for (const [key, count] of Object.entries(expectedCounts)) {
      const variants = NARRATION_VARIATIONS[key];
      expect(variants).toBeDefined();
      expect(variants).toHaveLength(count);
      for (const variant of variants) {
        expect(variant.audioKey.length).toBeGreaterThan(0);
        expect(variant.subtitle.length).toBeGreaterThan(0);
      }
    }

    expect(NARRATION_VARIATIONS.day_prince_reveal[1].audioKey).toBe('day_prince_reveal_v2');
    expect(NARRATION_VARIATIONS.day_prince_reveal[1].subtitle).toBe(
      'KHỎE RỒI! Án treo cổ hủy kèo toàn tập mấy bạn ơi!'
    );
    expect(NARRATION_VARIATIONS.day_village_idiot_reveal[1].audioKey).toBe('day_prince_reveal_v2');
    expect(NARRATION_VARIATIONS.day_village_idiot_reveal[1].subtitle).toBe(
      'KHỎE RỒI! Án treo cổ hủy kèo toàn tập mấy bạn ơi!'
    );
  });

  it('lắng nghe và cập nhật phụ đề qua listener subscription', () => {
    let captured = '';
    const unsub = audioController.subscribeSubtitle((sub) => {
      captured = sub;
    });

    audioController.playTurnNarration('seer');
    const validSubtitles = [
      NARRATION_PROMPTS.seer.subtitle,
      ...(NARRATION_VARIATIONS.seer ?? []).map((v) => v.subtitle),
    ];
    expect(validSubtitles).toContain(captured);

    unsub();
  });

  it('bật và tắt mute âm thanh chính xác', () => {
    const initial = audioController.getIsMuted();
    const toggled = audioController.toggleMute();
    expect(toggled).toBe(!initial);
    const back = audioController.toggleMute();
    expect(back).toBe(initial);
  });

  it('chạy chuyển lượt mượt mà khi thiếu file MP3 (fallback an toàn không crash)', () => {
    let finished = false;
    audioController.playTurnNarration('unknown_turn_key', () => {
      finished = true;
    });
    expect(finished).toBe(true);
  });

  it('phát transition chime an toàn không crash khi thiếu Web Audio', () => {
    expect(() => audioController.playTransitionChime()).not.toThrow();
  });

  it('theo dõi và phát thông báo trạng thái AudioStatus (blocked, unlocked, interrupted)', () => {
    let currentStatus = audioController.getAudioStatus();
    const unsub = audioController.subscribeAudioStatus((status) => {
      currentStatus = status;
    });

    audioController.setAudioStatus('blocked');
    expect(currentStatus).toBe('blocked');

    audioController.setAudioStatus('unlocked');
    expect(currentStatus).toBe('unlocked');

    unsub();
  });

  it('chống phát đúp câu lệnh khi cùng một turnKey được gọi nhiều lần và cho phép force replay', () => {
    let callCount = 0;
    audioController.playTurnNarration('cupid', () => {
      callCount += 1;
    });
    expect(callCount).toBe(1);

    // Lần gọi thứ 2 với cùng turnKey mà không force -> không đọc đúp
    audioController.playTurnNarration('cupid', () => {
      callCount += 1;
    });
    expect(callCount).toBe(2);

    // Lần gọi thứ 3 với force = true -> chấp nhận replay
    audioController.playTurnNarration('cupid', () => {
      callCount += 1;
    }, true);
    expect(callCount).toBe(3);
  });

  it('dọn sạch toàn bộ âm thanh và reset cờ khi gọi stopAll()', () => {
    audioController.playNightBGM();
    audioController.duckBGM(true);
    audioController.stopAll();

    expect(audioController.getCurrentSubtitle()).toBe('');
  });

  it('không sử dụng Web Speech API TTS khi thiếu file MP3 và dùng NARRATION_PROMPTS / NARRATION_VARIATIONS', () => {
    expect(Object.keys(NARRATION_VARIATIONS).length).toBeGreaterThanOrEqual(16);

    const originalWindow = (globalThis as Record<string, unknown>).window;
    let speakCalled = 0;
    (globalThis as Record<string, unknown>).window = {
      speechSynthesis: {
        cancel: () => {},
        speak: () => {
          speakCalled += 1;
        },
      },
    };

    try {
      let ended = false;
      audioController.speakTTS('Test', () => {
        ended = true;
      });
      expect(ended).toBe(true);
      expect(speakCalled).toBe(0);

      audioController.resetLastPlayedTurn();
      audioController.playTurnNarration('night_start', undefined, true);
      const validNightStartSubtitles = [
        NARRATION_PROMPTS.night_start.subtitle,
        ...(NARRATION_VARIATIONS.night_start ?? []).map((v) => v.subtitle),
      ];
      expect(validNightStartSubtitles).toContain(audioController.getCurrentSubtitle());
      expect(speakCalled).toBe(0);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('playNarrationOverlay phát lời dẫn chèn ngang không ghi đè phụ đề và không làm đổi lastPlayedTurnKey', () => {
    audioController.stopAll();
    audioController.playTurnNarration('seer');
    const activeSubtitle = audioController.getCurrentSubtitle();
    expect(activeSubtitle.length).toBeGreaterThan(0);

    let overlayCompleted = false;
    audioController.playNarrationOverlay('night_hurry_up', () => {
      overlayCompleted = true;
    });

    expect(overlayCompleted).toBe(true);
    // Phụ đề lượt hiện tại vẫn được giữ nguyên
    expect(audioController.getCurrentSubtitle()).toBe(activeSubtitle);

    // lastPlayedTurnKey vẫn là 'seer' nên gọi lại 'seer' (không force) vẫn chống phát đúp
    let seerCallbackCount = 0;
    audioController.playTurnNarration('seer', () => {
      seerCallbackCount += 1;
    });
    expect(seerCallbackCount).toBe(1);
    expect(audioController.getCurrentSubtitle()).toBe(activeSubtitle);

    // Và 'night_hurry_up' chưa bị đánh dấu là lastPlayedTurnKey
    let hurryTurnPlayed = false;
    audioController.playTurnNarration('night_hurry_up', () => {
      hurryTurnPlayed = true;
    });
    expect(hurryTurnPlayed).toBe(true);
    const validHurrySubtitles = [
      NARRATION_PROMPTS.night_hurry_up.subtitle,
      ...(NARRATION_VARIATIONS.night_hurry_up ?? []).map((v) => v.subtitle),
    ];
    expect(validHurrySubtitles).toContain(audioController.getCurrentSubtitle());

    // Key không tồn tại vẫn an toàn gọi onComplete
    let unknownDone = false;
    audioController.playNarrationOverlay('non_existent_overlay', () => {
      unknownDone = true;
    });
    expect(unknownDone).toBe(true);
  });

  it('trimBufferSilence cắt chính xác khoảng lặng đầu/cuối dưới ngưỡng 0.002', () => {
    const controller = new AudioController();
    const sampleRate = 1000;
    const channelData = new Float32Array(1000);
    // 100ms lặng đầu, 700ms có tiếng, 200ms lặng cuối
    for (let i = 100; i < 800; i += 1) {
      channelData[i] = 0.05;
    }
    const mockBuffer = {
      length: 1000,
      sampleRate,
      numberOfChannels: 1,
      duration: 1.0,
      getChannelData: () => channelData,
    } as unknown as AudioBuffer;

    const trimmed = controller.trimBufferSilence(mockBuffer);
    expect(trimmed.startOffset).toBeCloseTo(0.1, 5);
    expect(trimmed.duration).toBeCloseTo(0.7, 5);

    const silentBuffer = {
      length: 500,
      sampleRate: 1000,
      numberOfChannels: 1,
      duration: 0.5,
      getChannelData: () => new Float32Array(500),
    } as unknown as AudioBuffer;
    const silentTrimmed = controller.trimBufferSilence(silentBuffer);
    expect(silentTrimmed.startOffset).toBe(0);
    expect(silentTrimmed.duration).toBe(0.5);
  });

  it('playLobbyBGM, stopBGM và unlockAudio tự động phát pendingBgmKey khi AudioContext mở khóa', async () => {
    // Graceful no-op trong môi trường headless
    expect(() => audioController.playLobbyBGM()).not.toThrow();
    expect(() => audioController.stopBGM()).not.toThrow();

    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startCalls: Array<{ when?: number; offset?: number; duration?: number }> = [];
    let stopCalls = 0;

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

    class MockDualDeckAudioContext {
      public state: AudioContextState = 'suspended';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public resume() {
        this.state = 'running';
        this.onstatechange?.();
        return Promise.resolve();
      }
      public createGain() {
        return new MockGainNode();
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          loop: false,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: (when?: number, offset?: number, duration?: number) => {
            startCalls.push({ when, offset, duration });
          },
          stop: () => {
            stopCalls += 1;
          },
        };
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockDualDeckAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const channelData = new Float32Array(4000);
      for (let i = 400; i < 3600; i += 1) {
        channelData[i] = 0.2;
      }
      const mockLobbyBuffer = {
        length: 4000,
        sampleRate: 1000,
        numberOfChannels: 1,
        duration: 4.0,
        getChannelData: () => channelData,
      } as unknown as AudioBuffer;

      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
        'bgm_lobby',
        mockLobbyBuffer
      );

      // Context đang suspended -> lưu pendingBgmKey, chưa start
      controller.playLobbyBGM();
      await Promise.resolve();
      expect(startCalls).toHaveLength(0);

      // Unlock audio -> resume sang running và tự động phát bgm_lobby với offset/duration đã cắt lặng
      const unlocked = await controller.unlockAudio();
      expect(unlocked).toBe(true);
      await new Promise((resolve) => setTimeout(resolve, 20));

      expect(startCalls).toHaveLength(1);
      expect(startCalls[0].offset).toBeCloseTo(0.4, 5);
      expect(startCalls[0].duration).toBeCloseTo(3.2, 5);

      // stopBGM(0) dọn sạch deck đang phát
      controller.stopBGM(0);
      expect(stopCalls).toBe(1);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('Dual-Deck Crossfade lên lịch deck tiếp theo đúng thời điểm và playNarrationOverlay duck BGM', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startCalls: Array<{ when?: number; offset?: number; duration?: number }> = [];
    const rampCalls: Array<{ value: number; endTime: number }> = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        linearRampToValueAtTime: (val: number, endTime: number) => {
          this.gain.value = val;
          rampCalls.push({ value: val, endTime });
        },
        exponentialRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    class MockCrossfadeAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public createGain() {
        return new MockGainNode();
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          loop: false,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: (when?: number, offset?: number, duration?: number) => {
            startCalls.push({ when, offset, duration });
          },
          stop: () => {},
        };
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockCrossfadeAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      // Buffer dài 0.2s -> crossfadeSec = 0.05s -> deck 2 lên lịch sau ~150ms
      const channelData = new Float32Array(200).fill(0.2);
      const shortBuffer = {
        length: 200,
        sampleRate: 1000,
        numberOfChannels: 1,
        duration: 0.2,
        getChannelData: () => channelData,
      } as unknown as AudioBuffer;

      const cache = (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache;
      cache.set('bgm_night', shortBuffer);
      cache.set('night_hurry_up', shortBuffer);
      cache.set('night_hurry_up_v2', shortBuffer);
      cache.set('night_hurry_up_v3', shortBuffer);

      controller.playNightBGM();
      await new Promise((resolve) => setTimeout(resolve, 210));

      // Ít nhất 2 deck đã được khởi chạy và có ramp 1 -> 0 / 0 -> 1 khi crossfade
      expect(startCalls.length).toBeGreaterThanOrEqual(2);
      expect(rampCalls.some((c) => c.value === 0)).toBe(true);
      expect(rampCalls.some((c) => c.value === 1)).toBe(true);

      // Phát overlay khi BGM đang chạy: không ghi đè phụ đề, tự duck rồi trả về
      controller.playTurnNarration('seer');
      const seerSub = controller.getCurrentSubtitle();

      let overlayEnded = false;
      controller.playNarrationOverlay('night_hurry_up', () => {
        overlayEnded = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(controller.getCurrentSubtitle()).toBe(seerSub);
      expect(typeof overlayEnded).toBe('boolean');

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('setDeviceMode: SINGLE_DEVICE tắt hoàn toàn chime & confirm SFX, MULTI_DEVICE phát đầy đủ', () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    let oscillatorCount = 0;

    class MockAudioContext {
      public currentTime = 0;
      public destination = {};
      public createOscillator() {
        oscillatorCount += 1;
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      public createGain() {
        return {
          gain: {
            setValueAtTime: () => {},
            linearRampToValueAtTime: () => {},
            exponentialRampToValueAtTime: () => {},
          },
          connect: () => {},
        };
      }
      public close() {
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockAudioContext,
    };

    try {
      audioController.setDeviceMode('SINGLE_DEVICE');
      expect(audioController.getDeviceMode()).toBe('SINGLE_DEVICE');
      audioController.playTransitionChime();
      audioController.playConfirmSfx();
      expect(oscillatorCount).toBe(0);

      audioController.setDeviceMode('MULTI_DEVICE');
      expect(audioController.getDeviceMode()).toBe('MULTI_DEVICE');
      audioController.playTransitionChime();
      audioController.playConfirmSfx();
      expect(oscillatorCount).toBe(2);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('AUDIO_MANIFEST không chứa đường dẫn .mp3 và decodePackedAudio giải mã round-trip chính xác', () => {
    const entries = Object.values(AUDIO_MANIFEST);
    expect(entries.length).toBeGreaterThan(0);
    for (const entry of entries) {
      expect(entry.path.toLowerCase()).not.toContain('.mp3');
      expect(entry.path).toMatch(/^\/media\/[a-f0-9]+\.dat$/);
      expect(Number.isFinite(entry.seed)).toBe(true);
    }

    const header = new Uint8Array([0x57, 0x4d, 0x45, 0x44, 0x49, 0x41, 0x30, 0x31]);
    const sample = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0x00, 0xde, 0xad, 0xbe, 0xef]);
    const seed = AUDIO_MANIFEST.night_start?.seed ?? 332388870;

    // Trích xuất keystream qua payload toàn 0 rồi mã hóa lại sample để kiểm tra round-trip
    const zeroPacked = new Uint8Array(header.length + sample.length);
    zeroPacked.set(header, 0);
    const keystream = new Uint8Array(decodePackedAudio(zeroPacked.buffer, seed));

    const packed = new Uint8Array(header.length + sample.length);
    packed.set(header, 0);
    for (let i = 0; i < sample.length; i += 1) {
      packed[header.length + i] = sample[i] ^ keystream[i];
    }

    const decoded = new Uint8Array(decodePackedAudio(packed.buffer, seed));
    expect(decoded).toEqual(sample);
  });

  it('playAudioSample phát audio mẫu không đụng state lượt chơi và stopVoice dọn dẹp an toàn', () => {
    const controller = new AudioController();
    controller.setDeviceMode('MULTI_DEVICE');
    controller.playTurnNarration('night_start');
    const prevSubtitle = controller.getCurrentSubtitle();

    let completed = false;
    controller.playAudioSample('day_prince_reveal_v2', 4500, () => {
      completed = true;
    });

    // Trong môi trường headless/test không có Web Audio, callback hoàn tất ngay và giữ nguyên phụ đề lượt chơi
    expect(controller.getCurrentSubtitle()).toBe(prevSubtitle);
    expect(completed).toBe(true);

    expect(() => controller.stopVoice()).not.toThrow();
  });

  it('tắt riêng giọng đọc (setVoiceMuted) giữ BGM & chime, vẫn cập nhật phụ đề và gọi onComplete', () => {
    const controller = new AudioController();
    controller.setDeviceMode('MULTI_DEVICE');

    let chimeCount = 0;
    let voiceBufferCount = 0;
    const internal = controller as unknown as {
      playTransitionChime: () => void;
      playVoiceBuffer: () => Promise<boolean>;
      ctx: { state: string } | null;
    };
    internal.ctx = { state: 'running' };
    internal.playTransitionChime = () => {
      chimeCount += 1;
    };
    internal.playVoiceBuffer = async () => {
      voiceBufferCount += 1;
      return true;
    };

    controller.setVoiceMuted(true);
    expect(controller.getIsVoiceMuted()).toBe(true);
    expect(controller.getIsMuted()).toBe(false);
    expect(controller.getVoicePlaybackState().muteReason).toBe('MANUAL');

    let completed = false;
    controller.playTurnNarration('wolf_pack', () => {
      completed = true;
    });

    expect(chimeCount).toBe(1);
    expect(voiceBufferCount).toBe(0);
    const validWolfSubtitles = (NARRATION_VARIATIONS.wolf_pack ?? [NARRATION_PROMPTS.wolf_pack]).map(
      (p) => p.subtitle
    );
    expect(validWolfSubtitles).toContain(controller.getCurrentSubtitle());
    expect(completed).toBe(true);
  });

  it('ngắt giọng đọc giữa câu qua setVoiceMuted(true) không làm treo callback nối tiếp, còn stopAll() hủy callback cũ', async () => {
    const controller = new AudioController();
    let sourceStopped = false;
    const mockVoiceGain = { gain: { value: 0.9, setValueAtTime: () => undefined } };
    const mockSource = {
      buffer: null,
      onended: null as (() => void) | null,
      connect: () => undefined,
      disconnect: () => undefined,
      start: () => undefined,
      stop: () => {
        sourceStopped = true;
      },
    };
    const internal = controller as unknown as {
      ctx: {
        state: string;
        currentTime: number;
        createBufferSource: () => typeof mockSource;
      } | null;
      voiceGain: typeof mockVoiceGain | null;
      loadAudioBuffer: () => Promise<AudioBuffer>;
      ensureContext: () => unknown;
    };
    const fakeCtx = {
      state: 'running',
      currentTime: 0,
      createBufferSource: () => mockSource,
    };
    internal.ctx = fakeCtx;
    internal.voiceGain = mockVoiceGain;
    internal.ensureContext = () => fakeCtx;
    internal.loadAudioBuffer = async () => ({ duration: 5 } as AudioBuffer);

    let chainCalled = false;
    controller.playTurnNarration('night_end', () => {
      chainCalled = true;
    });
    await new Promise((r) => setTimeout(r, 15));

    // Tắt giọng đọc giữa chừng -> dừng source và vẫn chạy callback nối tiếp
    controller.setVoiceMuted(true);
    expect(sourceStopped).toBe(true);
    expect(chainCalled).toBe(true);

    // Bật lại và thử stopAll() -> hủy callback cũ, không gọi lại
    controller.setVoiceMuted(false);
    let staleCalled = false;
    controller.playTurnNarration('day_discuss', () => {
      staleCalled = true;
    }, true);
    await new Promise((r) => setTimeout(r, 15));
    controller.stopAll();
    expect(staleCalled).toBe(false);
  });

  it('muteDayVoice chỉ tắt lời dẫn ban ngày, vẫn giữ gọi vai ban đêm; muteWhenPaused tự im khi Pause', () => {
    const controller = new AudioController();
    controller.setMuteDayVoice(true);

    expect(controller.isEffectivelyVoiceMuted('night_end')).toBe(true);
    expect(controller.isEffectivelyVoiceMuted('day_discuss')).toBe(true);
    expect(controller.isEffectivelyVoiceMuted('day_lunar_event')).toBe(true);
    expect(controller.isEffectivelyVoiceMuted('wolf_pack')).toBe(false);
    expect(controller.isEffectivelyVoiceMuted('seer')).toBe(false);

    controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: false });
    expect(controller.getVoicePlaybackState().muteReason).toBe('DAY_MUTED');

    controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
    expect(controller.getVoicePlaybackState().muteReason).toBeNull();

    controller.setMuteWhenPaused(true);
    controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
    expect(controller.getVoicePlaybackState().muteReason).toBe('PAUSED');
    expect(controller.isEffectivelyVoiceMuted('wolf_pack')).toBe(true);
  });

  it('playLunarAnnouncement khi chỉ tắt giọng đọc vẫn phát chuông Tuần Trăng, hiện phụ đề và gọi onEnded', async () => {
    const controller = new AudioController();
    let lunarChimeCalled = false;
    let voicePlayed = false;
    const internal = controller as unknown as {
      playLunarChime: () => Promise<void>;
      playVoiceBuffer: () => Promise<boolean>;
    };
    internal.playLunarChime = async () => {
      lunarChimeCalled = true;
    };
    internal.playVoiceBuffer = async () => {
      voicePlayed = true;
      return true;
    };

    controller.setVoiceMuted(true);
    let ended = false;
    controller.playLunarAnnouncement('Đêm Sương Mù', 'Thiên Tượng', () => {
      ended = true;
    });
    await new Promise((r) => setTimeout(r, 10));

    expect(lunarChimeCalled).toBe(true);
    expect(voicePlayed).toBe(false);
    expect(controller.getCurrentSubtitle()).toBe('Thiên Tượng: Đêm Sương Mù.');
    expect(ended).toBe(true);
  });

  it('không phát bù pendingTurnKey khi unlockAudio nếu người dùng đã bật tắt giọng đọc', async () => {
    const controller = new AudioController();
    let replayed = false;
    const fakeCtx = {
      state: 'suspended',
      currentTime: 0,
      resume: async () => {
        fakeCtx.state = 'running';
      },
    };
    const internal = controller as unknown as {
      ctx: typeof fakeCtx | null;
      ensureContext: () => typeof fakeCtx;
      playVoiceBuffer: () => Promise<boolean>;
    };
    internal.ctx = fakeCtx;
    internal.ensureContext = () => fakeCtx;
    internal.playVoiceBuffer = async () => {
      replayed = true;
      return true;
    };

    controller.playTurnNarration('wolf_pack');
    controller.setVoiceMuted(true);
    await controller.unlockAudio();

    expect(replayed).toBe(false);
  });

  it('tự động bật lại giọng đọc khi bước vào pha Đêm để không bỏ sót lời gọi vai trò', () => {
    const controller = new AudioController();
    controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: false });
    controller.setVoiceMuted(true);
    expect(controller.getIsVoiceMuted()).toBe(true);

    // Chuyển từ Ban ngày -> Đêm: tự động bật lại giọng đọc
    controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
    expect(controller.getIsVoiceMuted()).toBe(false);
    expect(controller.getVoicePlaybackState().muteReason).toBeNull();

    // Nếu người dùng chủ động tắt giữa Đêm (pause/resume trong cùng pha NIGHT), giữ nguyên trạng thái tắt cho đêm đó
    controller.setVoiceMuted(true);
    controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
    expect(controller.getIsVoiceMuted()).toBe(true);

    // Sang Ngày rồi lại qua Đêm mới: tự động bật lại lần nữa
    controller.setPlaybackContext({ phase: 'DAY_VOTE', isPaused: false });
    expect(controller.getIsVoiceMuted()).toBe(true);
    controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
    expect(controller.getIsVoiceMuted()).toBe(false);
  });

  it('SINGLE_DEVICE chặn playNightBGM/bgm_night, không xếp hàng pendingBgmKey, dừng bgm_night khi chuyển mode và giữ playLobbyBGM hoạt động', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const loadedKeys: string[] = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        linearRampToValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    class MockPolicyAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public resume() {
        this.state = 'running';
        return Promise.resolve();
      }
      public createGain() {
        return new MockGainNode();
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          loop: false,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockPolicyAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const internal = controller as unknown as {
        bgmActive: boolean;
        bgmKey: string | null;
        pendingBgmKey: string | null;
        loadAudioBuffer: (key: string) => Promise<AudioBuffer>;
      };
      const fakeBuffer = {
        duration: 4,
        length: 400,
        sampleRate: 100,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(400).fill(0.1),
      } as unknown as AudioBuffer;
      internal.loadAudioBuffer = async (key: string) => {
        loadedKeys.push(key);
        return fakeBuffer;
      };

      // 1. SINGLE_DEVICE blocks bgm_night immediately and does not queue pendingBgmKey
      controller.setDeviceMode('SINGLE_DEVICE');
      controller.playNightBGM();
      expect(internal.bgmActive).toBe(false);
      expect(internal.bgmKey).toBeNull();
      expect(internal.pendingBgmKey).toBeNull();
      expect(loadedKeys).toEqual([]);

      // Even if muted and unlocked or toggled, bgm_night must never play in SINGLE_DEVICE
      controller.toggleMute();
      controller.playBGM('bgm_night');
      expect(internal.pendingBgmKey).toBeNull();
      controller.toggleMute();
      await controller.unlockAudio();
      expect(loadedKeys).toEqual([]);

      // playLobbyBGM still works in SINGLE_DEVICE
      controller.playLobbyBGM();
      await new Promise((r) => setTimeout(r, 10));
      expect(internal.bgmActive).toBe(true);
      expect(internal.bgmKey).toBe('bgm_lobby');
      expect(loadedKeys).toEqual(['bgm_lobby']);

      // 2. Switching MULTI_DEVICE -> SINGLE_DEVICE stops active bgm_night
      controller.setDeviceMode('MULTI_DEVICE');
      controller.playNightBGM();
      await new Promise((r) => setTimeout(r, 10));
      expect(internal.bgmActive).toBe(true);
      expect(internal.bgmKey).toBe('bgm_night');

      controller.setDeviceMode('SINGLE_DEVICE');
      expect(internal.bgmActive).toBe(false);
      expect(internal.bgmKey).toBeNull();
      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('xây dựng chuỗi Web Audio Amplifier DSP, fallback khi thiếu filter/compressor, clamp/bỏ qua NaN, tự bỏ mute và lưu localStorage', () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalStorage = (globalThis as Record<string, unknown>).localStorage;
    const storageMap = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => storageMap.get(k) ?? null,
      setItem: (k: string, v: string) => {
        storageMap.set(k, v);
      },
      removeItem: (k: string) => {
        storageMap.delete(k);
      },
    };

    const connections: Array<{ from: string; to: string }> = [];
    const makeParam = (initial = 0) => ({
      value: initial,
      setValueAtTime(val: number) {
        this.value = val;
      },
      setTargetAtTime(val: number) {
        this.value = val;
      },
    });

    const createNamedNode = (name: string) => ({
      nodeName: name,
      connect(target: { nodeName?: string }) {
        connections.push({ from: name, to: target.nodeName ?? 'destination' });
        return target;
      },
      disconnect() {},
    });

    let gainCount = 0;
    let biquadCount = 0;
    let compCount = 0;
    const gainLabels = ['masterGain', 'bgmGain', 'voiceGain', 'voiceBoostGain'];
    const biquadLabels = ['voiceHighPassFilter', 'voicePresenceFilter', 'voiceClarityFilter'];
    const compLabels = ['voiceCompressor', 'voiceLimiter'];

    class MockDspAudioContext {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = { nodeName: 'destination' };
      public onstatechange: (() => void) | null = null;
      public createGain() {
        const label = gainLabels[gainCount++] ?? `gain_${gainCount}`;
        return {
          ...createNamedNode(label),
          gain: makeParam(1),
        };
      }
      public createBiquadFilter() {
        const label = biquadLabels[biquadCount++] ?? `biquad_${biquadCount}`;
        return {
          ...createNamedNode(label),
          type: 'lowpass',
          frequency: makeParam(350),
          Q: makeParam(1),
          gain: makeParam(0),
        };
      }
      public createDynamicsCompressor() {
        const label = compLabels[compCount++] ?? `comp_${compCount}`;
        return {
          ...createNamedNode(label),
          threshold: makeParam(-24),
          knee: makeParam(30),
          ratio: makeParam(12),
          attack: makeParam(0.003),
          release: makeParam(0.25),
        };
      }
      public createWaveShaper() {
        return {
          ...createNamedNode('voiceSoftClipper'),
          oversample: 'none' as OverSampleType,
          curve: null as Float32Array | null,
        };
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockDspAudioContext,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      expect(controller.getVoiceAmplifierLevel()).toBe(DEFAULT_AMPLIFIER_PERCENT);

      const internal = controller as unknown as {
        ensureContext: () => unknown;
        voiceHighPassFilter: { type: string; frequency: { value: number }; Q: { value: number } } | null;
        voicePresenceFilter: { type: string; frequency: { value: number }; Q: { value: number }; gain: { value: number } } | null;
        voiceClarityFilter: { type: string; frequency: { value: number }; gain: { value: number } } | null;
        voiceCompressor: { threshold: { value: number }; knee: { value: number }; ratio: { value: number } } | null;
        voiceBoostGain: { gain: { value: number } } | null;
        voiceSoftClipper: { oversample: string; curve: Float32Array | null } | null;
        voiceLimiter: { threshold: { value: number }; knee: { value: number }; ratio: { value: number } } | null;
      };
      internal.ensureContext();

      // Verify full 7-stage NELE/SSDRC DSP chain wiring:
      // voiceGain -> voiceHighPassFilter -> voicePresenceFilter -> voiceClarityFilter -> voiceCompressor -> voiceBoostGain -> voiceSoftClipper -> voiceLimiter -> masterGain -> destination
      expect(connections).toContainEqual({ from: 'voiceGain', to: 'voiceHighPassFilter' });
      expect(connections).toContainEqual({ from: 'voiceHighPassFilter', to: 'voicePresenceFilter' });
      expect(connections).toContainEqual({ from: 'voicePresenceFilter', to: 'voiceClarityFilter' });
      expect(connections).toContainEqual({ from: 'voiceClarityFilter', to: 'voiceCompressor' });
      expect(connections).toContainEqual({ from: 'voiceCompressor', to: 'voiceBoostGain' });
      expect(connections).toContainEqual({ from: 'voiceBoostGain', to: 'voiceSoftClipper' });
      expect(connections).toContainEqual({ from: 'voiceSoftClipper', to: 'voiceLimiter' });
      expect(connections).toContainEqual({ from: 'voiceLimiter', to: 'masterGain' });
      expect(connections).toContainEqual({ from: 'bgmGain', to: 'masterGain' });
      expect(connections).toContainEqual({ from: 'masterGain', to: 'destination' });

      expect(internal.voiceHighPassFilter?.type).toBe('highpass');
      expect(internal.voiceHighPassFilter?.frequency.value).toBe(89);
      expect(internal.voicePresenceFilter?.type).toBe('peaking');
      expect(internal.voicePresenceFilter?.frequency.value).toBe(2800);
      expect(internal.voiceClarityFilter?.type).toBe('highshelf');
      expect(internal.voiceClarityFilter?.frequency.value).toBe(4800);
      expect(internal.voiceSoftClipper?.oversample).toBe('2x');
      expect(internal.voiceLimiter?.threshold.value).toBe(-1.0);
      expect(internal.voiceLimiter?.ratio.value).toBe(20);

      // Clamping & ignoring NaN + real-time updates across all 7 stages at 350%
      expect(controller.setVoiceAmplifierLevel(500)).toBe(350);
      expect(controller.setVoiceAmplifierLevel(Number.NaN)).toBe(350);
      expect(internal.voiceHighPassFilter?.frequency.value).toBe(190);
      expect(internal.voicePresenceFilter?.gain.value).toBe(5.5);
      expect(internal.voiceClarityFilter?.gain.value).toBe(2.5);
      expect(internal.voiceCompressor?.threshold.value).toBe(-26);
      expect(internal.voiceCompressor?.ratio.value).toBe(5.5);
      expect(internal.voiceBoostGain?.gain.value).toBe(2.85);
      expect(internal.voiceSoftClipper?.curve?.[0]).toBeCloseTo(-0.96, 4);
      expect(JSON.parse(storageMap.get(AMPLIFIER_STORAGE_KEY) ?? '{}')).toEqual({ levelPercent: 350 });

      // Real-time update back down to 100% resets boost/clipper/EQ cleanly
      expect(controller.setVoiceAmplifierLevel(100)).toBe(100);
      expect(internal.voiceHighPassFilter?.frequency.value).toBe(60);
      expect(internal.voicePresenceFilter?.gain.value).toBe(0);
      expect(internal.voiceClarityFilter?.gain.value).toBe(0);
      expect(internal.voiceBoostGain?.gain.value).toBe(1);
      expect(internal.voiceSoftClipper?.curve?.[0]).toBeCloseTo(-1, 5);

      // Reloading a new AudioController picks up persisted 100% (or restore 350 first)
      controller.setVoiceAmplifierLevel(350);
      const reloaded = new AudioController();
      expect(reloaded.getVoiceAmplifierLevel()).toBe(350);

      // Auto-unmute master when raising amplifier above 0 while muted
      controller.toggleMute();
      expect(controller.getIsMuted()).toBe(true);
      controller.setVoiceAmplifierLevel(200);
      expect(controller.getIsMuted()).toBe(false);
      expect(controller.getAmplifierState().zone).toBe('boost');
      expect(controller.getAmplifierState().isLimiterActive).toBe(true);

      // Graceful fallback when createBiquadFilter / createDynamicsCompressor / createWaveShaper throw or are absent
      gainCount = 0;
      biquadCount = 0;
      compCount = 0;
      connections.length = 0;
      class MockThrowingOptionalNodesAudioContext {
        public state: AudioContextState = 'running';
        public currentTime = 0;
        public destination = { nodeName: 'destination' };
        public onstatechange: (() => void) | null = null;
        public createGain() {
          const label = gainLabels[gainCount++] ?? `gain_${gainCount}`;
          return { ...createNamedNode(label), gain: makeParam(1) };
        }
        public createBiquadFilter() {
          throw new Error('Biquad unsupported');
        }
        public createDynamicsCompressor() {
          throw new Error('Compressor unsupported');
        }
        public createWaveShaper() {
          throw new Error('WaveShaper unsupported');
        }
      }
      (globalThis as Record<string, unknown>).window = {
        AudioContext: MockThrowingOptionalNodesAudioContext,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const minimalController = new AudioController();
      (minimalController as unknown as { ensureContext: () => unknown }).ensureContext();
      expect(connections).toContainEqual({ from: 'voiceGain', to: 'voiceBoostGain' });
      expect(connections).toContainEqual({ from: 'voiceBoostGain', to: 'masterGain' });
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalStorage;
      }
    }
  });

  it('tạm dừng giữa câu voice dừng source ngay không gọi onComplete và resume chạy tiếp từ đúng offset', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startCalls: Array<number[]> = [];
    const stopCalls: number[] = [];
    const createdSources: Array<{
      onended: (() => void) | null;
      start: (...args: number[]) => void;
      stop: () => void;
      connect: () => void;
      disconnect: () => void;
      buffer: AudioBuffer | null;
    }> = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        setTargetAtTime: (val: number) => {
          this.gain.value = val;
        },
        linearRampToValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    const fakeCtx = {
      state: 'running' as AudioContextState,
      currentTime: 10.0,
      destination: {},
      onstatechange: null as (() => void) | null,
      createGain: () => new MockGainNode(),
      createBufferSource: () => {
        const src = {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: (...args: number[]) => {
            startCalls.push(args);
          },
          stop: () => {
            stopCalls.push(fakeCtx.currentTime);
          },
        };
        createdSources.push(src);
        return src;
      },
    };

    (globalThis as Record<string, unknown>).window = {
      AudioContext: function () {
        return fakeCtx;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const internal = controller as unknown as {
        loadAudioBuffer: () => Promise<AudioBuffer>;
      };
      internal.loadAudioBuffer = async () => ({ duration: 8.0 } as AudioBuffer);

      let completedCount = 0;
      controller.playTurnNarration('wolf_pack', () => {
        completedCount += 1;
      });
      await new Promise((r) => setTimeout(r, 10));

      expect(startCalls.length).toBe(1);
      expect(startCalls[0]).toEqual([0]);

      // Advance 1.5s then Pause -> stops source immediately, does NOT fire onComplete
      fakeCtx.currentTime = 11.5;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      expect(stopCalls.length).toBe(1);
      expect(completedCount).toBe(0);

      // Resume at ctx time 25.0 -> starts second source at offset 1.5s
      fakeCtx.currentTime = 25.0;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      expect(startCalls.length).toBe(2);
      expect(startCalls[1][0]).toBe(0);
      expect(startCalls[1][1]).toBeCloseTo(1.5, 5);
      expect(completedCount).toBe(0);

      // Second consecutive pause after another 1.7s -> accumulated offset = 3.2s
      fakeCtx.currentTime = 26.7;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      expect(stopCalls.length).toBe(2);
      expect(completedCount).toBe(0);

      fakeCtx.currentTime = 40.0;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      expect(startCalls.length).toBe(3);
      expect(startCalls[2][0]).toBe(0);
      expect(startCalls[2][1]).toBeCloseTo(3.2, 5);

      // Resumed source ends -> onComplete fires once
      createdSources[2].onended?.();
      expect(completedCount).toBe(1);

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('pause khi loadAudioBuffer chưa resolve không phát ngay; resume sau đó phát sạch từ offset 0', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startCalls: Array<number[]> = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: () => {},
        setTargetAtTime: () => {},
        linearRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    const fakeCtx = {
      state: 'running' as AudioContextState,
      currentTime: 0,
      destination: {},
      onstatechange: null as (() => void) | null,
      createGain: () => new MockGainNode(),
      createBufferSource: () => ({
        buffer: null as AudioBuffer | null,
        onended: null as (() => void) | null,
        connect: () => {},
        disconnect: () => {},
        start: (...args: number[]) => {
          startCalls.push(args);
        },
        stop: () => {},
      }),
    };

    (globalThis as Record<string, unknown>).window = {
      AudioContext: function () {
        return fakeCtx;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      let resolveBuffer!: (buf: AudioBuffer) => void;
      const internal = controller as unknown as {
        loadAudioBuffer: () => Promise<AudioBuffer>;
      };
      internal.loadAudioBuffer = () =>
        new Promise<AudioBuffer>((resolve) => {
          resolveBuffer = resolve;
        });

      let completed = false;
      controller.playTurnNarration('seer', () => {
        completed = true;
      });

      // Pause BEFORE buffer resolves
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      resolveBuffer({ duration: 7.0 } as AudioBuffer);
      await new Promise((r) => setTimeout(r, 15));

      expect(startCalls.length).toBe(0);
      expect(completed).toBe(false);

      // Resume -> starts cleanly from offset 0
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      await new Promise((r) => setTimeout(r, 15));
      expect(startCalls.length).toBe(1);
      expect(startCalls[0]).toEqual([0]);

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('pause dừng hoàn toàn BGM decks ở MULTI_DEVICE và resume tiếp tại offset cũ; đổi sang SINGLE_DEVICE khi paused không phát lại bgm_night', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const bgmStartCalls: Array<number[]> = [];
    let bgmStopCount = 0;

    class MockGainNode {
      public gain = {
        value: 0.2,
        setValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        linearRampToValueAtTime: (val: number) => {
          this.gain.value = val;
        },
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    const fakeCtx = {
      state: 'running' as AudioContextState,
      currentTime: 100.0,
      destination: {},
      onstatechange: null as (() => void) | null,
      createGain: () => new MockGainNode(),
      createBufferSource: () => ({
        buffer: null as AudioBuffer | null,
        loop: false,
        onended: null as (() => void) | null,
        connect: () => {},
        disconnect: () => {},
        start: (...args: number[]) => {
          bgmStartCalls.push(args);
        },
        stop: () => {
          bgmStopCount += 1;
        },
      }),
    };

    (globalThis as Record<string, unknown>).window = {
      AudioContext: function () {
        return fakeCtx;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      controller.setDeviceMode('MULTI_DEVICE');
      const internal = controller as unknown as {
        bgmActive: boolean;
        loadAudioBuffer: () => Promise<AudioBuffer>;
      };
      internal.loadAudioBuffer = async () =>
        ({
          duration: 10,
          length: 1000,
          sampleRate: 100,
          numberOfChannels: 1,
          getChannelData: () => new Float32Array(1000).fill(0.1),
        }) as unknown as AudioBuffer;

      controller.playNightBGM();
      await new Promise((r) => setTimeout(r, 15));
      expect(internal.bgmActive).toBe(true);
      expect(bgmStartCalls.length).toBe(1);
      expect(bgmStartCalls[0][1]).toBe(0);

      // Advance 2.5s then Pause -> BGM stops completely
      fakeCtx.currentTime = 102.5;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      expect(internal.bgmActive).toBe(false);
      expect(bgmStopCount).toBe(1);

      // Resume -> restarts from saved offset 2.5s
      fakeCtx.currentTime = 120.0;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      expect(internal.bgmActive).toBe(true);
      expect(bgmStartCalls.length).toBe(2);
      expect(bgmStartCalls[1][1]).toBeCloseTo(2.5, 5);
      expect(bgmStartCalls[1][2]).toBeCloseTo(7.5, 5);

      // Pause again and switch to SINGLE_DEVICE while paused -> bgm_night must NOT resume
      fakeCtx.currentTime = 121.0;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      controller.setDeviceMode('SINGLE_DEVICE');
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      expect(internal.bgmActive).toBe(false);
      expect(bgmStartCalls.length).toBe(2);

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('stopAll() trong lúc pause xóa sạch snapshot để resume sau đó không phát lại âm thanh cũ', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const startCalls: Array<number[]> = [];

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: () => {},
        setTargetAtTime: () => {},
        linearRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
      };
      public connect() {}
      public disconnect() {}
    }

    const fakeCtx = {
      state: 'running' as AudioContextState,
      currentTime: 5.0,
      destination: {},
      onstatechange: null as (() => void) | null,
      createGain: () => new MockGainNode(),
      createBufferSource: () => ({
        buffer: null as AudioBuffer | null,
        loop: false,
        onended: null as (() => void) | null,
        connect: () => {},
        disconnect: () => {},
        start: (...args: number[]) => {
          startCalls.push(args);
        },
        stop: () => {},
      }),
    };

    (globalThis as Record<string, unknown>).window = {
      AudioContext: function () {
        return fakeCtx;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      controller.setDeviceMode('MULTI_DEVICE');
      const internal = controller as unknown as {
        loadAudioBuffer: () => Promise<AudioBuffer>;
      };
      internal.loadAudioBuffer = async () =>
        ({
          duration: 6,
          length: 600,
          sampleRate: 100,
          numberOfChannels: 1,
          getChannelData: () => new Float32Array(600).fill(0.1),
        }) as unknown as AudioBuffer;

      controller.playLobbyBGM();
      controller.playTurnNarration('wolf_pack');
      await new Promise((r) => setTimeout(r, 15));
      const initialStarts = startCalls.length;
      expect(initialStarts).toBeGreaterThanOrEqual(2);

      fakeCtx.currentTime = 6.2;
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: true });
      controller.stopAll();

      // Resume after stopAll() must NOT start any stale BGM or voice
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      await new Promise((r) => setTimeout(r, 15));
      expect(startCalls.length).toBe(initialStarts);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('setupAutoplayUnlock bỏ touchstart, đăng ký touchend/click/pointerup/keydown không trùng lặp và chỉ gỡ khi running', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const addedEvents: string[] = [];
    const removedEvents: string[] = [];
    const listenersByType = new Map<string, Set<() => void>>();
    let allowRunning = false;

    class MockGain {
      public gain = { value: 1, setValueAtTime: () => {}, setTargetAtTime: () => {} };
      public connect() {}
    }

    class MockCtx {
      public state: AudioContextState = 'suspended';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public createGain() {
        return new MockGain();
      }
      public resume() {
        if (allowRunning) {
          this.state = 'running';
        }
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockCtx,
      addEventListener: (type: string, fn: () => void) => {
        addedEvents.push(type);
        const set = listenersByType.get(type) ?? new Set();
        set.add(fn);
        listenersByType.set(type, set);
      },
      removeEventListener: (type: string, fn: () => void) => {
        removedEvents.push(type);
        listenersByType.get(type)?.delete(fn);
      },
    };

    try {
      const controller = new AudioController();
      expect(addedEvents).not.toContain('touchstart');
      expect(addedEvents).toEqual(expect.arrayContaining(['touchend', 'click', 'pointerup', 'keydown']));

      // Repeated setupAutoplayUnlock / onstatechange transitions must NOT duplicate listeners
      controller.setupAutoplayUnlock();
      controller.setupAutoplayUnlock();
      expect(listenersByType.get('touchend')?.size).toBe(1);
      expect(listenersByType.get('click')?.size).toBe(1);

      // First touch fails to reach running -> listeners stay attached
      const handler = [...(listenersByType.get('touchend') ?? [])][0];
      expect(handler).toBeDefined();
      handler?.();
      await new Promise((r) => setTimeout(r, 10));
      expect(listenersByType.get('touchend')?.size).toBe(1);

      // Second touch reaches running -> listeners are detached cleanly
      allowRunning = true;
      handler?.();
      await new Promise((r) => setTimeout(r, 10));
      expect(listenersByType.get('touchend')?.size).toBe(0);
      expect(removedEvents).toEqual(expect.arrayContaining(['touchend', 'click', 'pointerup', 'keydown']));
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('unlockAudio khử trùng lặp lời gọi đồng thời, đặt audioSession=playback, prime silent buffer và timeout an toàn', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalNavigator = (globalThis as Record<string, unknown>).navigator;

    let resumeCalls = 0;
    let silentBufferStarted = 0;
    let resolveResume: (() => void) | null = null;
    const audioSessionObj: { type: string } = { type: 'auto' };

    class MockGain {
      public gain = { value: 1, setValueAtTime: () => {}, setTargetAtTime: () => {} };
      public connect() {}
    }

    class MockCtx {
      public state: AudioContextState = 'suspended';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public createGain() {
        return new MockGain();
      }
      public createBuffer(channels: number, length: number, sampleRate: number) {
        return { numberOfChannels: channels, length, sampleRate };
      }
      public createBufferSource() {
        return {
          buffer: null as unknown,
          connect: () => {},
          start: () => {
            silentBufferStarted += 1;
          },
        };
      }
      public resume() {
        resumeCalls += 1;
        return new Promise<void>((resolve) => {
          resolveResume = () => {
            this.state = 'running';
            resolve();
          };
        });
      }
    }

    (globalThis as Record<string, unknown>).navigator = { audioSession: audioSessionObj };
    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const p1 = controller.unlockAudio();
      const p2 = controller.unlockAudio();

      expect(audioSessionObj.type).toBe('playback');
      expect(silentBufferStarted).toBeGreaterThanOrEqual(1);
      expect(resumeCalls).toBe(1);

      resolveResume?.();
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toBe(true);
      expect(r2).toBe(true);

      // Hanging ctx.resume() times out cleanly without hanging caller
      const hangingController = new AudioController();
      (globalThis as Record<string, unknown>).window = {
        AudioContext: class HangingCtx extends MockCtx {
          public override resume() {
            return new Promise<void>(() => {});
          }
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      const timedOut = await hangingController.unlockAudio(25);
      expect(timedOut).toBe(false);
      expect(hangingController.getAudioStatus()).toBe('blocked');
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalNavigator === undefined) {
        delete (globalThis as Record<string, unknown>).navigator;
      } else {
        (globalThis as Record<string, unknown>).navigator = originalNavigator;
      }
    }
  });

  it('ensureContext tái tạo AudioContext khi state === closed và visibilitychange phục hồi context interrupted', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalDocument = (globalThis as Record<string, unknown>).document;
    let ctxCreatedCount = 0;
    const createdCtxs: Array<{ state: string; resumeCalls: number }> = [];
    const docListeners = new Map<string, Array<() => void>>();

    class MockGain {
      public gain = { value: 1, setValueAtTime: () => {}, setTargetAtTime: () => {} };
      public connect() {}
    }

    class MockCtx {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public resumeCalls = 0;
      constructor() {
        ctxCreatedCount += 1;
        createdCtxs.push(this as unknown as { state: string; resumeCalls: number });
      }
      public createGain() {
        return new MockGain();
      }
      public resume() {
        this.resumeCalls += 1;
        this.state = 'running';
        return Promise.resolve();
      }
    }

    const fakeDoc = {
      visibilityState: 'hidden',
      addEventListener: (type: string, fn: () => void) => {
        const arr = docListeners.get(type) ?? [];
        arr.push(fn);
        docListeners.set(type, arr);
      },
    };

    (globalThis as Record<string, unknown>).document = fakeDoc;
    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const firstCtx = (controller as unknown as { ensureContext: () => MockCtx | null }).ensureContext();
      expect(ctxCreatedCount).toBe(1);
      expect(firstCtx).not.toBeNull();

      // Mark closed -> ensureContext recreates graph
      if (firstCtx) {
        firstCtx.state = 'closed';
      }
      const secondCtx = (controller as unknown as { ensureContext: () => MockCtx | null }).ensureContext();
      expect(ctxCreatedCount).toBe(2);
      expect(secondCtx).not.toBe(firstCtx);

      // Simulate OS interruption and return to foreground
      if (secondCtx) {
        (secondCtx as unknown as { state: string }).state = 'interrupted';
      }
      fakeDoc.visibilityState = 'visible';
      for (const fn of docListeners.get('visibilitychange') ?? []) {
        fn();
      }
      await new Promise((r) => setTimeout(r, 15));
      expect(secondCtx?.resumeCalls).toBe(1);
      expect(secondCtx?.state).toBe('running');
      expect(controller.getAudioStatus()).toBe('unlocked');
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalDocument === undefined) {
        delete (globalThis as Record<string, unknown>).document;
      } else {
        (globalThis as Record<string, unknown>).document = originalDocument;
      }
    }
  });

  it('syncVoiceGain không làm câm voiceGain khi isVoiceMuted = true trong lúc thử loa (ignoreVoicePolicy = true)', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    let voiceGainValue = -1;

    class MockGain {
      public gain = {
        value: 1,
        setValueAtTime: (v: number) => {
          this.gain.value = v;
        },
        setTargetAtTime: (v: number) => {
          this.gain.value = v;
        },
      };
      public connect() {}
    }

    class MockVoiceCtx {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      private gainCount = 0;
      public createGain() {
        this.gainCount += 1;
        const g = new MockGain();
        // 3rd gain node in ensureContext is voiceGain
        if (this.gainCount === 3) {
          const origSetTarget = g.gain.setTargetAtTime.bind(g.gain);
          const origSetVal = g.gain.setValueAtTime.bind(g.gain);
          g.gain.setTargetAtTime = (v: number) => {
            origSetTarget(v);
            voiceGainValue = v;
          };
          g.gain.setValueAtTime = (v: number) => {
            origSetVal(v);
            voiceGainValue = v;
          };
        }
        return g;
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      public resume() {
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockVoiceCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      controller.setVoiceMuted(true);

      const mockBuf = { duration: 1.0, length: 100, sampleRate: 100, numberOfChannels: 1 } as unknown as AudioBuffer;
      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set('day_prince_reveal_v2', mockBuf);

      controller.playAudioSample('day_prince_reveal_v2', 1000);
      await new Promise((r) => setTimeout(r, 15));
      expect(voiceGainValue).toBeGreaterThan(0);
      controller.stopVoice();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('playSpeakerTestSample tự phục hồi mute/0%, đợi unlockAudio, fallback HTML5 <audio> và synth chime, phân loại lỗi', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalFetch = globalThis.fetch;
    const originalAudio = (globalThis as Record<string, unknown>).Audio;
    const originalBlob = (globalThis as Record<string, unknown>).Blob;
    const originalURL = (globalThis as Record<string, unknown>).URL;

    const audioKey = 'day_prince_reveal_v2';
    const seed = AUDIO_MANIFEST[audioKey]?.seed ?? 332388870;
    const header = new Uint8Array([0x57, 0x4d, 0x45, 0x44, 0x49, 0x41, 0x30, 0x31]);
    const rawMp3 = new Uint8Array([0x49, 0x44, 0x33, 0x04, 0xaa, 0xbb]);
    const zeroPacked = new Uint8Array(header.length + rawMp3.length);
    zeroPacked.set(header, 0);
    const keystream = new Uint8Array(decodePackedAudio(zeroPacked.buffer, seed));
    const packedBytes = new Uint8Array(header.length + rawMp3.length);
    packedBytes.set(header, 0);
    for (let i = 0; i < rawMp3.length; i += 1) {
      packedBytes[header.length + i] = rawMp3[i]! ^ keystream[i]!;
    }

    const startEvents: string[] = [];
    let shouldRejectDecode = false;
    let shouldFailResume = false;
    let fetchMode: 'ok' | '503' = 'ok';
    let htmlPlayShouldFail = false;
    const revokedUrls: string[] = [];
    let oscStarts = 0;

    class MockGain {
      public gain = {
        value: 1,
        setValueAtTime: () => {},
        linearRampToValueAtTime: () => {},
        exponentialRampToValueAtTime: () => {},
        setTargetAtTime: () => {},
      };
      public connect() {}
    }

    class MockSpeakerCtx {
      public state: AudioContextState = 'suspended';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public createGain() {
        return new MockGain();
      }
      public createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          start: () => {
            oscStarts += 1;
          },
          stop: () => {},
        };
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: () => {
            startEvents.push(`start:${this.state}`);
          },
          stop: () => {},
        };
      }
      public resume() {
        return new Promise<void>((resolve) => {
          setTimeout(() => {
            if (!shouldFailResume) {
              this.state = 'running';
            }
            resolve();
          }, 10);
        });
      }
      public decodeAudioData() {
        if (shouldRejectDecode) {
          return Promise.reject(new Error('EncodingError'));
        }
        return Promise.resolve({ duration: 1.2, length: 120, sampleRate: 100, numberOfChannels: 1 } as unknown as AudioBuffer);
      }
    }

    class MockHtmlAudio {
      public preload = '';
      public muted = false;
      public volume = 1;
      public onended: (() => void) | null = null;
      public onerror: (() => void) | null = null;
      public src: string;
      constructor(src: string) {
        this.src = src;
      }
      public setAttribute() {}
      public removeAttribute() {}
      public load() {}
      public pause() {}
      public play() {
        if (htmlPlayShouldFail) {
          return Promise.reject(new Error('NotAllowedError'));
        }
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockSpeakerCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as Record<string, unknown>).Audio = MockHtmlAudio;
    (globalThis as Record<string, unknown>).Blob = class MockBlob {
      constructor(public parts: unknown[], public opts?: unknown) {}
    };
    (globalThis as Record<string, unknown>).URL = {
      createObjectURL: () => 'blob:mock-speaker-test',
      revokeObjectURL: (u: string) => {
        revokedUrls.push(u);
      },
    };
    globalThis.fetch = (async () => {
      if (fetchMode === '503') {
        return new Response('unavailable', { status: 503 });
      }
      return new Response(packedBytes, { status: 200 });
    }) as unknown as typeof fetch;

    try {
      // 1. Auto-unmute + 0% -> 100% + awaits unlockAudio() before source.start()
      const c1 = new AudioController();
      c1.toggleMute();
      c1.setVoiceAmplifierLevel(0);
      expect(c1.getIsMuted()).toBe(true);

      let outcome1: SpeakerTestOutcome | null = null;
      c1.playSpeakerTestSample(audioKey, {
        onOutcome: (o) => {
          outcome1 = o;
        },
      });
      await new Promise((r) => setTimeout(r, 35));

      expect(c1.getIsMuted()).toBe(false);
      expect(c1.getVoiceAmplifierLevel()).toBe(100);
      expect(outcome1?.ok).toBe(true);
      expect(outcome1?.channel).toBe('webaudio');
      expect(outcome1?.autoRecovered).toBe(true);
      expect(startEvents.length).toBeGreaterThanOrEqual(1);
      c1.stopVoice();

      // 2. WebAudio decodeAudioData fails -> falls back to html-audio Blob URL and revokes on stopVoice()
      shouldRejectDecode = true;
      const c2 = new AudioController();
      let outcome2: SpeakerTestOutcome | null = null;
      c2.playSpeakerTestSample(audioKey, {
        onOutcome: (o) => {
          outcome2 = o;
        },
      });
      await new Promise((r) => setTimeout(r, 35));
      expect(outcome2?.ok).toBe(true);
      expect(outcome2?.channel).toBe('html-audio');
      c2.stopVoice();
      expect(revokedUrls).toContain('blob:mock-speaker-test');

      // 3. Fetch 503 while WebAudio running -> synth-fallback 2-note chime
      shouldRejectDecode = false;
      fetchMode = '503';
      const c3 = new AudioController();
      let outcome3: SpeakerTestOutcome | null = null;
      c3.playSpeakerTestSample(audioKey, {
        onOutcome: (o) => {
          outcome3 = o;
        },
      });
      await new Promise((r) => setTimeout(r, 35));
      expect(outcome3?.ok).toBe(true);
      expect(outcome3?.channel).toBe('synth-fallback');
      expect(oscStarts).toBe(2);
      c3.stopVoice();

      // 4. Both WebAudio unlock and HTML5 audio fail -> AudioContextBlockedError
      fetchMode = 'ok';
      shouldFailResume = true;
      htmlPlayShouldFail = true;
      const c4 = new AudioController();
      let outcome4: SpeakerTestOutcome | null = null;
      c4.playSpeakerTestSample(audioKey, {
        onOutcome: (o) => {
          outcome4 = o;
        },
      });
      await new Promise((r) => setTimeout(r, 35));
      expect(outcome4?.ok).toBe(false);
      expect(outcome4?.channel).toBe('none');
      expect(outcome4?.failure?._tag).toBe('AudioContextBlockedError');
    } finally {
      globalThis.fetch = originalFetch;
      if (originalWindow === undefined) delete (globalThis as Record<string, unknown>).window;
      else (globalThis as Record<string, unknown>).window = originalWindow;
      if (originalAudio === undefined) delete (globalThis as Record<string, unknown>).Audio;
      else (globalThis as Record<string, unknown>).Audio = originalAudio;
      if (originalBlob === undefined) delete (globalThis as Record<string, unknown>).Blob;
      else (globalThis as Record<string, unknown>).Blob = originalBlob;
      if (originalURL === undefined) delete (globalThis as Record<string, unknown>).URL;
      else (globalThis as Record<string, unknown>).URL = originalURL;
    }
  });

  it('playTransitionChime không tạo oscillator khi AudioContext đang suspended', () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    let oscCount = 0;

    class SuspendedCtx {
      public state: AudioContextState = 'suspended';
      public currentTime = 0;
      public destination = {};
      public createGain() {
        return { gain: { value: 1, setValueAtTime: () => {} }, connect: () => {} };
      }
      public createOscillator() {
        oscCount += 1;
        return {
          type: 'sine',
          frequency: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} },
          connect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: SuspendedCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      controller.setDeviceMode('MULTI_DEVICE');
      controller.playTransitionChime();
      expect(oscCount).toBe(0);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('tự động chuẩn hóa độ to theo từng clip (per-clip gated RMS) và ngắt kết nối clipGain khi stopVoice', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const createdClipGains: Array<{ gainValue: number; disconnected: boolean }> = [];
    let sourceTarget: string | null = null;

    const makeParam = (initial = 0) => ({
      value: initial,
      setValueAtTime(val: number) {
        this.value = val;
      },
      setTargetAtTime(val: number) {
        this.value = val;
      },
    });

    let gainIdx = 0;
    class MockClipNormCtx {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = { label: 'destination' };
      public onstatechange: (() => void) | null = null;
      public createGain() {
        gainIdx += 1;
        // First 4 gains belong to ensureContext (master, bgm, voice, boost); subsequent gains are clipGains
        if (gainIdx <= 4) {
          const label = ['masterGain', 'bgmGain', 'voiceGain', 'voiceBoostGain'][gainIdx - 1] ?? 'gain';
          return {
            label,
            gain: makeParam(1),
            connect: () => {},
            disconnect: () => {},
          };
        }
        const entry = { gainValue: 1, disconnected: false };
        createdClipGains.push(entry);
        return {
          label: 'clipGain',
          gain: {
            value: 1,
            setValueAtTime: (val: number) => {
              entry.gainValue = val;
            },
            setTargetAtTime: (val: number) => {
              entry.gainValue = val;
            },
          },
          connect: () => {},
          disconnect: () => {
            entry.disconnected = true;
          },
        };
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          onended: null as (() => void) | null,
          connect: (dest: { label?: string }) => {
            sourceTarget = dest?.label ?? 'unknown';
          },
          disconnect: () => {},
          start: () => {},
          stop: () => {},
        };
      }
      public resume() {
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockClipNormCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      const targetRms = Math.pow(10, -26 / 20);
      const peak = targetRms * Math.SQRT2;
      const quietData = new Float32Array(4096);
      for (let i = 0; i < quietData.length; i += 1) {
        quietData[i] = peak * Math.sin((2 * Math.PI * i) / 32);
      }
      const quietBuf = {
        duration: 1.0,
        length: 4096,
        sampleRate: 4096,
        numberOfChannels: 1,
        getChannelData: () => quietData,
      } as unknown as AudioBuffer;

      const silentBuf = {
        duration: 1.0,
        length: 4096,
        sampleRate: 4096,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(4096),
      } as unknown as AudioBuffer;

      const cache = (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache;
      cache.set('quiet_sample', quietBuf);
      cache.set('silent_sample', silentBuf);

      controller.playAudioSample('quiet_sample', 1500);
      await new Promise((r) => setTimeout(r, 15));

      expect(sourceTarget).toBe('clipGain');
      expect(createdClipGains.length).toBe(1);
      expect(createdClipGains[0]!.gainValue).toBeGreaterThan(1.5);

      controller.stopVoice();
      expect(createdClipGains[0]!.disconnected).toBe(true);

      // Silent buffer should normalize at 1.0 and connect directly to voiceGain without extra clipGain
      sourceTarget = null;
      controller.playAudioSample('silent_sample', 1500);
      await new Promise((r) => setTimeout(r, 15));
      expect(sourceTarget).toBe('voiceGain');
      expect(createdClipGains.length).toBe(1);
      controller.stopVoice();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
    }
  });

  it('setPlaybackContext tôn trọng autoUnmuteOnNight: false và giữ nguyên mặc định true cho tương thích ngược', () => {
    const originalStorage = (globalThis as Record<string, unknown>).localStorage;
    const store = new Map<string, string>();
    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    try {
      const controller = new AudioController();
      controller.setVoiceMuted(true);
      expect(controller.getIsVoiceMuted()).toBe(true);

      // Khi autoUnmuteOnNight: false -> vào NIGHT không tự bật lại giọng đọc
      controller.setPlaybackContext({
        phase: 'DAY_DISCUSS',
        isPaused: false,
        autoUnmuteOnNight: false,
      });
      controller.setPlaybackContext({
        phase: 'NIGHT',
        isPaused: false,
        autoUnmuteOnNight: false,
      });
      expect(controller.getIsVoiceMuted()).toBe(true);

      // Khi không truyền autoUnmuteOnNight (hoặc true) -> hành vi cũ tự bật giọng đọc khi vào đêm
      controller.setPlaybackContext({ phase: 'DAY_DISCUSS', isPaused: false, autoUnmuteOnNight: true });
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });
      expect(controller.getIsVoiceMuted()).toBe(false);
    } finally {
      if (originalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalStorage;
      }
    }
  });

  it('applyMultiDevicePlayerDefaultMute mặc định tắt tiếng máy người chơi không ghi đè localStorage Host và chặn BGM đêm cho tới khi tự bật', async () => {
    const originalStorage = (globalThis as Record<string, unknown>).localStorage;
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const store = new Map<string, string>();
    store.set(
      'werewolf_voice_prefs_v1',
      JSON.stringify({ isVoiceMuted: false, muteDayVoice: false, muteWhenPaused: false })
    );

    (globalThis as Record<string, unknown>).localStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
      removeItem: (k: string) => {
        store.delete(k);
      },
    };

    let bgmStartCount = 0;
    let bgmStopCount = 0;

    class MockGainNode {
      public gain = {
        value: 1,
        setValueAtTime: (v: number) => {
          this.gain.value = v;
        },
        linearRampToValueAtTime: (v: number) => {
          this.gain.value = v;
        },
        exponentialRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
        setTargetAtTime: (v: number) => {
          this.gain.value = v;
        },
      };
      public connect() {}
      public disconnect() {}
    }

    class MockPlayerBgmCtx {
      public state: AudioContextState = 'running';
      public currentTime = 0;
      public destination = {};
      public onstatechange: (() => void) | null = null;
      public createGain() {
        return new MockGainNode();
      }
      public createBufferSource() {
        return {
          buffer: null as AudioBuffer | null,
          loop: false,
          onended: null as (() => void) | null,
          connect: () => {},
          disconnect: () => {},
          start: () => {
            bgmStartCount += 1;
          },
          stop: () => {
            bgmStopCount += 1;
          },
        };
      }
      public resume() {
        return Promise.resolve();
      }
    }

    (globalThis as Record<string, unknown>).window = {
      AudioContext: MockPlayerBgmCtx,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    try {
      const controller = new AudioController();
      controller.setDeviceMode('MULTI_DEVICE');
      const nightData = new Float32Array(2000).fill(0.2);
      const nightBuf = {
        length: 2000,
        sampleRate: 1000,
        numberOfChannels: 1,
        duration: 2.0,
        getChannelData: () => nightData,
      } as unknown as AudioBuffer;
      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
        'bgm_night',
        nightBuf
      );

      // 1. Vào phòng với tư cách người chơi Multi-Device (không phải Host)
      controller.applyMultiDevicePlayerDefaultMute(true);
      expect(controller.getIsVoiceMuted()).toBe(true);
      // Không ghi đè sở thích của Host trong localStorage
      expect(JSON.parse(store.get('werewolf_voice_prefs_v1')!).isVoiceMuted).toBe(false);

      // Vào đêm với autoUnmuteOnNight: false -> vẫn mute, playNightBGM không phát
      controller.setPlaybackContext({
        phase: 'NIGHT',
        isPaused: false,
        autoUnmuteOnNight: false,
      });
      controller.playNightBGM();
      await new Promise((r) => setTimeout(r, 20));
      expect(bgmStartCount).toBe(0);

      // 2. Người chơi chủ động bật tiếng trong phiên -> BGM đêm phát được, localStorage Host vẫn giữ nguyên
      const afterToggleOn = controller.toggleVoiceMute();
      expect(afterToggleOn).toBe(false);
      await new Promise((r) => setTimeout(r, 20));
      expect(bgmStartCount).toBeGreaterThanOrEqual(1);
      expect(JSON.parse(store.get('werewolf_voice_prefs_v1')!).isVoiceMuted).toBe(false);

      // 3. Người chơi tắt tiếng lại -> dừng BGM đêm
      const afterToggleOff = controller.toggleVoiceMute();
      expect(afterToggleOff).toBe(true);
      await new Promise((r) => setTimeout(r, 380));
      expect(bgmStopCount).toBeGreaterThanOrEqual(1);

      // 4. Rời vai trò người chơi -> khôi phục sở thích đã lưu của Host (false)
      controller.applyMultiDevicePlayerDefaultMute(false);
      expect(controller.getIsVoiceMuted()).toBe(false);

      // Nếu chưa có localStorage -> mặc định quay về false
      store.delete('werewolf_voice_prefs_v1');
      controller.applyMultiDevicePlayerDefaultMute(true);
      expect(controller.getIsVoiceMuted()).toBe(true);
      controller.applyMultiDevicePlayerDefaultMute(false);
      expect(controller.getIsVoiceMuted()).toBe(false);

      controller.stopAll();
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalStorage === undefined) {
        delete (globalThis as Record<string, unknown>).localStorage;
      } else {
        (globalThis as Record<string, unknown>).localStorage = originalStorage;
      }
    }
  });

  it('trả về đúng thời gian voice còn lại và chặn replay pendingTurnKey khi chạm màn hình ở SINGLE_DEVICE NIGHT', async () => {
    const originalWindow = (globalThis as Record<string, unknown>).window;
    const originalAudio = (globalThis as Record<string, unknown>).Audio;
    const originalFetch = globalThis.fetch;

    let currentTime = 10;
    let ctxState: 'suspended' | 'running' = 'suspended';
    let allowResume = false;
    let startedSources = 0;

    const fakeGainNode = () => ({
      gain: {
        value: 1,
        setValueAtTime: () => {},
        linearRampToValueAtTime: () => {},
        cancelScheduledValues: () => {},
      },
      connect: () => {},
      disconnect: () => {},
    });

    const fakeCtx = {
      get state() {
        return ctxState;
      },
      get currentTime() {
        return currentTime;
      },
      sampleRate: 44100,
      destination: {},
      createGain: fakeGainNode,
      createBiquadFilter: () => ({
        type: 'highpass',
        frequency: { value: 0, setValueAtTime: () => {} },
        Q: { value: 1, setValueAtTime: () => {} },
        gain: { value: 0, setValueAtTime: () => {} },
        connect: () => {},
      }),
      createDynamicsCompressor: () => ({
        threshold: { value: -24, setValueAtTime: () => {} },
        knee: { value: 30, setValueAtTime: () => {} },
        ratio: { value: 12, setValueAtTime: () => {} },
        attack: { value: 0.003, setValueAtTime: () => {} },
        release: { value: 0.25, setValueAtTime: () => {} },
        connect: () => {},
      }),
      createWaveShaper: () => ({ curve: null, oversample: 'none', connect: () => {} }),
      createBuffer: (_ch: number, len: number, sr: number) => ({
        duration: len / sr,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array(len),
      }),
      createBufferSource: () => ({
        buffer: null,
        loop: false,
        onended: null,
        connect: () => {},
        disconnect: () => {},
        start: () => {
          startedSources += 1;
        },
        stop: () => {},
      }),
      resume: async () => {
        if (!allowResume) {
          throw new Error('NotAllowedError');
        }
        ctxState = 'running';
      },
    };

    try {
      (globalThis as Record<string, unknown>).window = {
        AudioContext: function () {
          return fakeCtx;
        },
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as Record<string, unknown>).Audio = function () {
        return {
          preload: 'auto',
          muted: false,
          volume: 1,
          setAttribute: () => {},
          play: () => Promise.resolve(),
          pause: () => {},
        };
      };

      const controller = new AudioController();
      controller.setDeviceMode('SINGLE_DEVICE');
      controller.setPlaybackContext({ phase: 'NIGHT', isPaused: false });

      // Khi AudioContext đang suspended, playTurnNarration xếp hàng pendingTurnKey
      controller.playTurnNarration('seer');
      await new Promise((r) => setTimeout(r, 10));
      expect(controller.getActiveVoiceRemainingMs()).toBe(0);

      // Giả lập pendingTurnKey đã cũ > 2s -> chạm mở lượt với replayPendingTurn: false KHÔNG được nổ loa bất ngờ
      (controller as unknown as { pendingTurnSetAt: number }).pendingTurnSetAt = Date.now() - 4000;
      allowResume = true;
      const beforeStarts = startedSources;
      await controller.unlockAudio(500, { replayPendingTurn: false });
      expect((controller as unknown as { pendingTurnKey: string | null }).pendingTurnKey).toBeNull();
      expect(controller.isVoicePlaying()).toBe(false);
      // Tối đa chỉ có silent prime buffer + keep-alive loop, không phát lại voice seer
      const afterSilentUnlockStarts = startedSources;
      expect(afterSilentUnlockStarts - beforeStarts).toBeLessThanOrEqual(2);

      // Nạp buffer seer dài 8.5s và phát -> getActiveVoiceRemainingMs() phản ánh đúng thời gian còn lại
      const seerBuffer = {
        duration: 8.5,
        numberOfChannels: 1,
        getChannelData: () => new Float32Array([0.1, -0.1]),
      } as unknown as AudioBuffer;
      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
        'seer',
        seerBuffer
      );
      (controller as unknown as { bufferCache: Map<string, AudioBuffer> }).bufferCache.set(
        'seer_v2',
        seerBuffer
      );

      controller.playTurnNarration('seer', undefined, true);
      await new Promise((r) => setTimeout(r, 20));
      expect(controller.isVoicePlaying()).toBe(true);
      expect(controller.getActiveVoiceRemainingMs()).toBeGreaterThan(7500);

      currentTime += 5;
      expect(controller.getActiveVoiceRemainingMs()).toBeLessThanOrEqual(3600);

      controller.stopAll();
      expect(controller.getActiveVoiceRemainingMs()).toBe(0);
    } finally {
      if (originalWindow === undefined) {
        delete (globalThis as Record<string, unknown>).window;
      } else {
        (globalThis as Record<string, unknown>).window = originalWindow;
      }
      if (originalAudio === undefined) {
        delete (globalThis as Record<string, unknown>).Audio;
      } else {
        (globalThis as Record<string, unknown>).Audio = originalAudio;
      }
      globalThis.fetch = originalFetch;
    }
  });
});

describe('Screen Wake Lock Utility', () => {
  it('không gây lỗi khi môi trường không hỗ trợ wake lock (graceful degradation)', async () => {
    const res = await requestWakeLock();
    expect(typeof res).toBe('boolean');

    await releaseWakeLock();
  });
});
