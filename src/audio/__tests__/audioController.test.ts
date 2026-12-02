import { describe, expect, it } from 'bun:test';
import { audioController, NARRATION_PROMPTS, NARRATION_VARIATIONS } from '../audioController';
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
      'Du côn thức dậy, chọn hai kẻ thù cần loại bỏ.'
    );
    expect(NARRATION_PROMPTS.night_mason).toBeDefined();
    expect(NARRATION_PROMPTS.night_mason.subtitle).toBe(
      'Hội Tam Điểm mở mắt nhận diện nhau.'
    );
    expect(NARRATION_PROMPTS.night_dire_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.night_dire_wolf.subtitle).toBe(
      'Sói tuyết thức dậy, chọn một người làm bạn đồng hành.'
    );

    expect(NARRATION_PROMPTS.night_wolf_accursed).toBeDefined();
    expect(NARRATION_PROMPTS.night_wolf_accursed.subtitle).toBe(
      'Sói nguyền thức dậy. Bạn có muốn truyền nọc độc biến nạn nhân thành Ma Sói không?'
    );
    expect(NARRATION_PROMPTS.night_wolf_accursed.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.wolf_accursed).toBeDefined();
    expect(NARRATION_PROMPTS.wolf_accursed.subtitle).toBe(
      'Sói nguyền thức dậy. Bạn có muốn truyền nọc độc biến nạn nhân thành Ma Sói không?'
    );
    expect(NARRATION_PROMPTS.wolf_accursed.durationMs).toBe(6000);

    expect(NARRATION_PROMPTS.night_big_bad_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.night_big_bad_wolf.subtitle).toBe(
      'Sói đại ca thức dậy, chọn thêm một người để cắn.'
    );
    expect(NARRATION_PROMPTS.night_big_bad_wolf.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.big_bad_wolf).toBeDefined();
    expect(NARRATION_PROMPTS.big_bad_wolf.subtitle).toBe(
      'Sói đại ca thức dậy, chọn thêm một người để cắn.'
    );
    expect(NARRATION_PROMPTS.big_bad_wolf.durationMs).toBe(6000);

    // Phase 4: 6 vai Dân Làng Điều tra & Can thiệp
    expect(NARRATION_PROMPTS.night_aura_seer).toBeDefined();
    expect(NARRATION_PROMPTS.night_aura_seer.subtitle).toBe(
      'Tiên tri hào quang thức dậy, chọn một người để soi hào quang.'
    );
    expect(NARRATION_PROMPTS.night_aura_seer.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.aura_seer).toBeDefined();
    expect(NARRATION_PROMPTS.aura_seer.subtitle).toBe(
      'Tiên tri hào quang thức dậy, chọn một người để soi hào quang.'
    );
    expect(NARRATION_PROMPTS.aura_seer.durationMs).toBe(6000);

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
      'Người phù phép thức dậy, chọn một người bị cấm nói hôm nay.'
    );
    expect(NARRATION_PROMPTS.night_spellcaster.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.spellcaster).toBeDefined();
    expect(NARRATION_PROMPTS.spellcaster.subtitle).toBe(
      'Người phù phép thức dậy, chọn một người bị cấm nói hôm nay.'
    );
    expect(NARRATION_PROMPTS.spellcaster.durationMs).toBe(6000);

    expect(NARRATION_PROMPTS.night_troublemaker).toBeDefined();
    expect(NARRATION_PROMPTS.night_troublemaker.subtitle).toBe(
      'Kẻ phá rối thức dậy. Bạn có muốn gây hỗn loạn cho cả làng không?'
    );
    expect(NARRATION_PROMPTS.night_troublemaker.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.troublemaker).toBeDefined();
    expect(NARRATION_PROMPTS.troublemaker.subtitle).toBe(
      'Kẻ phá rối thức dậy. Bạn có muốn gây hỗn loạn cho cả làng không?'
    );
    expect(NARRATION_PROMPTS.troublemaker.durationMs).toBe(6000);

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
      'Trưởng giáo phái thức dậy, chọn người kết nạp vào giáo phái.'
    );
    expect(NARRATION_PROMPTS.night_cult_leader.durationMs).toBe(6000);
    expect(NARRATION_PROMPTS.cult_leader).toBeDefined();
    expect(NARRATION_PROMPTS.cult_leader.subtitle).toBe(
      'Trưởng giáo phái thức dậy, chọn người kết nạp vào giáo phái.'
    );
    expect(NARRATION_PROMPTS.cult_leader.durationMs).toBe(6000);

    expect(NARRATION_PROMPTS.night_drunk).toBeDefined();
    expect(NARRATION_PROMPTS.night_drunk.subtitle).toBe(
      'Kẻ say rượu vẫn chưa tỉnh, tiếp tục ngủ say.'
    );
    expect(NARRATION_PROMPTS.night_drunk.durationMs).toBe(5000);
    expect(NARRATION_PROMPTS.drunk).toBeDefined();
    expect(NARRATION_PROMPTS.drunk.subtitle).toBe(
      'Kẻ say rượu vẫn chưa tỉnh, tiếp tục ngủ say.'
    );
    expect(NARRATION_PROMPTS.drunk.durationMs).toBe(5000);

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

  it('không sử dụng Web Speech API TTS khi thiếu file MP3 và dùng trực tiếp NARRATION_PROMPTS', () => {
    expect(Object.keys(NARRATION_VARIATIONS)).toHaveLength(0);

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
      expect(audioController.getCurrentSubtitle()).toBe(NARRATION_PROMPTS.night_start.subtitle);
      expect(speakCalled).toBe(0);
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
});

describe('Screen Wake Lock Utility', () => {
  it('không gây lỗi khi môi trường không hỗ trợ wake lock (graceful degradation)', async () => {
    const res = await requestWakeLock();
    expect(typeof res).toBe('boolean');

    await releaseWakeLock();
  });
});
