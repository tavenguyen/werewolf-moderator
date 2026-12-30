import { Effect, Result } from 'effect';
import { AUDIO_MANIFEST } from './audioManifest';
import { decodePackedAudio } from './audioCipher';
import { evaluateBgmPolicyEffect, resolveBgmOnDeviceModeChange } from './audioPolicyEffect';
import {
  computeBgmPauseSnapshotEffect,
  computeVoicePauseSnapshotEffect,
  planVoiceResumeEffect,
  type ActiveBgmPlayback,
  type ActiveVoicePlayback,
  type PausedBgmSnapshot,
  type PausedVoiceSnapshot,
} from './audioPlaybackPauseEffect';
import {
  computeAmplifierDspParams,
  computeBufferLoudnessGainEffect,
  DEFAULT_AMPLIFIER_PERCENT,
  generateSoftClipCurve,
  loadAmplifierPrefsEffect,
  normalizeAmplifierLevelEffect,
  saveAmplifierPrefsEffect,
  type AmplifierZone,
} from './audioAmplifierEffect';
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
  type MobileAudioEnvironment,
  type MobileAudioError,
  type SpeakerTestChannel,
  type SpeakerTestFeedback,
  type SpeakerTestOutcome,
} from './mobileAudioEffect';

export type {
  MobileAudioEnvironment,
  SpeakerTestChannel,
  SpeakerTestFeedback,
  SpeakerTestOutcome,
};

export interface SpeakerTestOptions {
  readonly durationMs?: number;
  readonly autoRecoverVolume?: boolean;
  readonly onOutcome?: (outcome: SpeakerTestOutcome) => void;
  readonly onComplete?: () => void;
}

export type AudioStatus = 'unlocked' | 'blocked' | 'interrupted';
export type AudioDeviceMode = 'SINGLE_DEVICE' | 'MULTI_DEVICE';
export type BgmKey = 'bgm_lobby' | 'bgm_night';

export interface VoiceMuteSettings {
  isVoiceMuted: boolean;
  muteDayVoice: boolean;
  muteWhenPaused: boolean;
}

export interface AudioPlaybackContext {
  phase: string | null;
  isPaused: boolean;
  autoUnmuteOnNight?: boolean;
}

export type VoiceMuteReason = 'MANUAL' | 'MASTER_MUTED' | 'DAY_MUTED' | 'PAUSED';

export interface VoicePlaybackState extends VoiceMuteSettings {
  isEffectiveVoiceMuted: boolean;
  muteReason: VoiceMuteReason | null;
}

export interface AudioAmplifierState {
  readonly levelPercent: number;
  readonly boostGain: number;
  readonly zone: AmplifierZone;
  readonly isMuted: boolean;
  readonly isVoiceMuted: boolean;
  readonly isLimiterActive: boolean;
}

const VOICE_PREFS_STORAGE_KEY = 'werewolf_voice_prefs_v1';

const DAY_PHASES = new Set<string>([
  'DAY_DISCUSS',
  'DAY_RUNOFF',
  'DAY_MAYOR_ELECTION',
  'DAY_VOTE',
  'HUNTER_SHOT',
  'MAYOR_SUCCESSION',
  'LUNAR_SEANCE',
  'LAST_ECHO_MARK',
]);

const DAY_NARRATION_KEYS = new Set<string>([
  'night_end',
  'night_peaceful',
  'night_casualties',
  'day_discuss',
  'day_vote',
  'day_runoff',
  'day_no_execution',
  'day_execution',
  'day_prince_reveal',
  'day_village_idiot_reveal',
  'day_bear_growl',
  'day_alpha_wolf_howl',
  'day_lunar_event',
  'day_twilight',
  'mayor_election',
  'mayor_succession',
  'hunter_shot',
  'hunter_vote_reveal',
  'lovers_heartbreak',
  'rusty_knight_curse',
]);

interface BgmDeck {
  source: AudioBufferSourceNode;
  gain: GainNode;
}

export interface NarrationPrompt {
  audioKey: string;
  subtitle: string;
  durationMs?: number;
}

export const NARRATION_PROMPTS: Record<string, NarrationPrompt> = {
  night_start: {
    audioKey: 'night_start',
    subtitle: 'Đêm tới rồi, ngủ đi mấy bạn ơi! Nhắm mắt kỹ vào nha... ai hé mắt bị cắn ráng chịu á?',
    durationMs: 7400,
  },
  cupid: {
    audioKey: 'cupid',
    subtitle: 'Cupid ơi thức dậy đi! Chọn hai đứa để ghép đôi cho có tụ đi nè!',
    durationMs: 5700,
  },
  lovers: {
    audioKey: 'lovers',
    subtitle: 'Hai bạn tình nhân dậy đi! Mở mắt liếc nhau nhận diện một cái rồi ngủ, cấm sến súa!',
    durationMs: 7200,
  },
  bodyguard: {
    audioKey: 'bodyguard',
    subtitle: 'Bảo vệ ơi! Thức dậy đi làm ca đêm nè! Đêm nay định che cho ai đây? Nhớ né người hôm qua ra nha!',
    durationMs: 9000,
  },
  wolf_pack: {
    audioKey: 'wolf_pack',
    subtitle: 'Mấy con Sói ơi dậy đi, đói chưa? Chọn lẹ một đứa tối nay ăn khuya đi nè!',
    durationMs: 6200,
  },
  night_werewolf: {
    audioKey: 'wolf_pack',
    subtitle: 'Mấy con Sói ơi dậy đi, đói chưa? Chọn lẹ một đứa tối nay ăn khuya đi nè!',
    durationMs: 6200,
  },
  night_werewolf_sleep: {
    audioKey: 'night_werewolf_sleep',
    subtitle: 'Chốt kèo rồi nha Sói... ngủ ngoan đi mấy đứa!',
    durationMs: 4500,
  },
  white_wolf: {
    audioKey: 'white_wolf',
    subtitle: 'Sói trắng dậy đánh lẻ đi nè! Đêm nay có muốn tiễn đồng đội nào đi trước không?',
    durationMs: 6800,
  },
  night_wild_child: {
    audioKey: 'night_wild_child',
    subtitle: 'Đứa con hoang dậy đi! Chọn đại một người làm idol đi nè. Idol mà chết... là bạn hóa Sói luôn đó nha!',
    durationMs: 11000,
  },
  wild_child: {
    audioKey: 'night_wild_child',
    subtitle: 'Đứa con hoang dậy đi! Chọn đại một người làm idol đi nè. Idol mà chết... là bạn hóa Sói luôn đó nha!',
    durationMs: 11000,
  },
  night_hoodlum: {
    audioKey: 'night_hoodlum',
    subtitle: 'Du côn dậy đi! Chọn hai kẻ thù không đội trời chung cần tiễn thẳng ra chuồng gà đi!',
    durationMs: 6700,
  },
  hoodlum: {
    audioKey: 'night_hoodlum',
    subtitle: 'Du côn dậy đi! Chọn hai kẻ thù không đội trời chung cần tiễn thẳng ra chuồng gà đi!',
    durationMs: 6700,
  },
  night_mason: {
    audioKey: 'night_mason',
    subtitle: 'Hội Tam Điểm dậy đi! Mở mắt ngó mặt đồng bọn một cái để biết đường bao che nhau rồi ngủ tiếp!',
    durationMs: 7100,
  },
  mason: {
    audioKey: 'night_mason',
    subtitle: 'Hội Tam Điểm dậy đi! Mở mắt ngó mặt đồng bọn một cái để biết đường bao che nhau rồi ngủ tiếp!',
    durationMs: 7100,
  },
  night_dire_wolf: {
    audioKey: 'night_dire_wolf',
    subtitle: 'Sói tuyết dậy đi! Chọn lẹ một đứa làm bạn đồng hành sống chết có nhau, kéo nó xuống hố cùng luôn!',
    durationMs: 8000,
  },
  dire_wolf: {
    audioKey: 'night_dire_wolf',
    subtitle: 'Sói tuyết dậy đi! Chọn lẹ một đứa làm bạn đồng hành sống chết có nhau, kéo nó xuống hố cùng luôn!',
    durationMs: 8000,
  },
  night_wolf_accursed: {
    audioKey: 'night_wolf_accursed',
    subtitle: 'Sói nguyền dậy đi! Đêm nay có muốn truyền nọc độc... kéo nạn nhân sang phe Sói luôn không?',
    durationMs: 7600,
  },
  wolf_accursed: {
    audioKey: 'night_wolf_accursed',
    subtitle: 'Sói nguyền dậy đi! Đêm nay có muốn truyền nọc độc... kéo nạn nhân sang phe Sói luôn không?',
    durationMs: 7600,
  },
  night_big_bad_wolf: {
    audioKey: 'night_big_bad_wolf',
    subtitle: 'Sói đại ca dậy đi! Được đặc cách thêm một mạng đó, chọn thêm một đứa nữa cho đủ cặp đi!',
    durationMs: 7000,
  },
  big_bad_wolf: {
    audioKey: 'night_big_bad_wolf',
    subtitle: 'Sói đại ca dậy đi! Được đặc cách thêm một mạng đó, chọn thêm một đứa nữa cho đủ cặp đi!',
    durationMs: 7000,
  },
  night_aura_seer: {
    audioKey: 'night_aura_seer',
    subtitle: 'Tiên tri hào quang dậy đi! Đêm nay muốn check var xem đứa nào tỏa mùi nguy hiểm thì chỉ tay lẹ!',
    durationMs: 7100,
  },
  aura_seer: {
    audioKey: 'night_aura_seer',
    subtitle: 'Tiên tri hào quang dậy đi! Đêm nay muốn check var xem đứa nào tỏa mùi nguy hiểm thì chỉ tay lẹ!',
    durationMs: 7100,
  },
  night_pi: {
    audioKey: 'night_pi',
    subtitle: 'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?',
    durationMs: 6800,
  },
  pi: {
    audioKey: 'night_pi',
    subtitle: 'Thám tử dậy đi! Ngó thử xem xung quanh một đứa có mùi lông Sói không nè?',
    durationMs: 6800,
  },
  night_fox: {
    audioKey: 'night_fox',
    subtitle: 'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!',
    durationMs: 9500,
  },
  fox: {
    audioKey: 'night_fox',
    subtitle: 'Cáo ơi! Dậy đánh hơi đi nè! Soi trúng Sói là giữ phép, trật là... mất nghề đó nha!',
    durationMs: 9500,
  },
  night_spellcaster: {
    audioKey: 'night_spellcaster',
    subtitle: 'Người phù phép dậy đi! Chọn đại một đứa để khóa mõm, sáng mai cho nó làm người câm cả ngày luôn!',
    durationMs: 7700,
  },
  spellcaster: {
    audioKey: 'night_spellcaster',
    subtitle: 'Người phù phép dậy đi! Chọn đại một đứa để khóa mõm, sáng mai cho nó làm người câm cả ngày luôn!',
    durationMs: 7700,
  },
  night_troublemaker: {
    audioKey: 'night_troublemaker',
    subtitle: 'Kẻ phá rối dậy đi! Đêm nay có muốn quậy đục nước... cho cả làng cắn xé nhau chơi không?',
    durationMs: 7400,
  },
  troublemaker: {
    audioKey: 'night_troublemaker',
    subtitle: 'Kẻ phá rối dậy đi! Đêm nay có muốn quậy đục nước... cho cả làng cắn xé nhau chơi không?',
    durationMs: 7400,
  },
  night_doppelganger: {
    audioKey: 'night_doppelganger',
    subtitle: 'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!',
    durationMs: 7900,
  },
  doppelganger: {
    audioKey: 'night_doppelganger',
    subtitle: 'Nhân bản dậy đi! Ngắm xem thích nhân cách của đứa nào... thì copy sẵn đi nè!',
    durationMs: 7900,
  },
  night_pied_piper: {
    audioKey: 'night_pied_piper',
    subtitle: 'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?',
    durationMs: 6000,
  },
  pied_piper: {
    audioKey: 'night_pied_piper',
    subtitle: 'Thổi sáo dậy đi nè! Thổi kèn dụ thêm hai đứa nữa vào team đi?',
    durationMs: 6000,
  },
  night_cult_leader: {
    audioKey: 'night_cult_leader',
    subtitle: 'Trưởng giáo phái dậy đi! Nhắm xem hôm nay tẩy não được đứa nào vào giáo phái của mình thì chốt đơn!',
    durationMs: 7600,
  },
  night_transporter: {
    audioKey: 'night_transporter',
    subtitle: 'Kẻ đổi chỗ dậy đi...',
    durationMs: 1900,
  },
  transporter: {
    audioKey: 'night_transporter',
    subtitle: 'Kẻ đổi chỗ dậy đi...',
    durationMs: 1900,
  },
  night_medium: {
    audioKey: 'night_medium',
    subtitle: 'Thầy đồng dậy đi...',
    durationMs: 1800,
  },
  medium: {
    audioKey: 'night_medium',
    subtitle: 'Thầy đồng dậy đi...',
    durationMs: 1800,
  },
  night_arsonist: {
    audioKey: 'night_arsonist',
    subtitle: 'Kẻ phóng hỏa dậy đi...',
    durationMs: 1750,
  },
  arsonist: {
    audioKey: 'night_arsonist',
    subtitle: 'Kẻ phóng hỏa dậy đi...',
    durationMs: 1750,
  },
  night_vigilante: {
    audioKey: 'night_vigilante',
    subtitle: 'Kẻ báo thù dậy đi...',
    durationMs: 1750,
  },
  vigilante: {
    audioKey: 'night_vigilante',
    subtitle: 'Kẻ báo thù dậy đi...',
    durationMs: 1750,
  },
  night_plaguebearer: {
    audioKey: 'night_plaguebearer',
    subtitle: 'Kẻ gieo dịch dậy đi...',
    durationMs: 2000,
  },
  plaguebearer: {
    audioKey: 'night_plaguebearer',
    subtitle: 'Kẻ gieo dịch dậy đi...',
    durationMs: 2000,
  },
  night_alchemist: {
    audioKey: 'night_alchemist',
    subtitle: 'Luyện đan sư dậy đi...',
    durationMs: 2000,
  },
  alchemist: {
    audioKey: 'night_alchemist',
    subtitle: 'Luyện đan sư dậy đi...',
    durationMs: 2000,
  },
  night_night_rider: {
    audioKey: 'night_night_rider',
    subtitle: 'Kỵ Sĩ Đêm ơi, thức dậy đi! Chọn hướng bẻ lái trái hoặc phải đêm nay, và quyết định xem có dùng Bứt Tốc băng qua nhà ai không nhé!',
    durationMs: 9000,
  },
  night_rider: {
    audioKey: 'night_night_rider',
    subtitle: 'Kỵ Sĩ Đêm ơi, thức dậy đi! Chọn hướng bẻ lái trái hoặc phải đêm nay, và quyết định xem có dùng Bứt Tốc băng qua nhà ai không nhé!',
    durationMs: 9000,
  },
  night_voodoo_wolf: {
    audioKey: 'night_voodoo_wolf',
    subtitle: 'Sói Trù Yểm ơi, thức dậy đi! Chọn một người để khóa miệng và tước quyền bỏ phiếu ngày mai, hoặc bấm bỏ qua để dành lượt.',
    durationMs: 9000,
  },
  voodoo_wolf: {
    audioKey: 'night_voodoo_wolf',
    subtitle: 'Sói Trù Yểm ơi, thức dậy đi! Chọn một người để khóa miệng và tước quyền bỏ phiếu ngày mai, hoặc bấm bỏ qua để dành lượt.',
    durationMs: 9000,
  },
  day_alpha_wolf_howl: {
    audioKey: 'day_alpha_wolf_howl',
    subtitle: 'Sói Đầu Đàn đã cất tiếng hú! Phiếu bầu của toàn bộ bầy Sói hôm nay sẽ được nhân đôi!',
    durationMs: 7000,
  },
  day_priest_hit: {
    audioKey: 'day_priest_hit',
    subtitle: 'Mục sư đã tạt Nước Thánh trúng Ma Sói!',
    durationMs: 2850,
  },
  day_priest_backfire: {
    audioKey: 'day_priest_backfire',
    subtitle: 'Mục sư tạt Nước Thánh nhầm người vô tội rồi!',
    durationMs: 3430,
  },
  cult_leader: {
    audioKey: 'night_cult_leader',
    subtitle: 'Trưởng giáo phái dậy đi! Nhắm xem hôm nay tẩy não được đứa nào vào giáo phái của mình thì chốt đơn!',
    durationMs: 7600,
  },
  night_drunk: {
    audioKey: 'night_drunk',
    subtitle: 'Kẻ say rượu vẫn chưa tỉnh đâu... cứ ngủ tiếp đi, tỉnh dậy cũng chẳng làm được gì đâu!',
    durationMs: 6400,
  },
  drunk: {
    audioKey: 'night_drunk',
    subtitle: 'Kẻ say rượu vẫn chưa tỉnh đâu... cứ ngủ tiếp đi, tỉnh dậy cũng chẳng làm được gì đâu!',
    durationMs: 6400,
  },
  night_apprentice_seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 8900,
  },
  apprentice_seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 8900,
  },
  minion: {
    audioKey: 'minion',
    subtitle: 'Kẻ phản bội dậy ngó mặt chủ nhân Sói đi nè! Nhớ kỹ nha, để sáng mai còn biết đường bênh?',
    durationMs: 8000,
  },
  seer: {
    audioKey: 'seer',
    subtitle: 'Tiên tri dậy đi nè! Đêm nay linh cảm mách bảo ai đáng nghi... thì soi lẹ coi mặt mũi sao đi?',
    durationMs: 8900,
  },
  sorcerer: {
    audioKey: 'sorcerer',
    subtitle: 'Pháp sư sói dậy đi! Đi săn xem ai là Tiên tri thật... để còn báo bầy nè!',
    durationMs: 7100,
  },
  witch: {
    audioKey: 'witch',
    subtitle: 'Phù thủy dậy đi! Có tính cứu vớt cuộc đời ai... hay quăng bình độc tiễn luôn một đứa không?',
    durationMs: 8700,
  },
  night_end: {
    audioKey: 'night_end',
    subtitle: 'Sáng rồi! Dậy đi mấy keo ơi! Ngồi thẳng dậy coi đêm qua có ai bay màu không nè?',
    durationMs: 7000,
  },
  night_peaceful: {
    audioKey: 'night_peaceful',
    subtitle: 'Ủa... đêm qua êm ru luôn á? Chắc Bảo vệ gánh còng lưng, hoặc là... bầy Sói ngủ quên rồi!',
    durationMs: 9800,
  },
  night_casualties: {
    audioKey: 'night_casualties',
    subtitle: 'Xin chia buồn nha... đêm qua có người chính thức đăng xuất khỏi làng rồi! Ngước lên màn hình coi ai xui nhất hôm nay đi?',
    durationMs: 11600,
  },
  day_discuss: {
    audioKey: 'day_discuss',
    subtitle: 'Rồi! Tới giờ combat! Cả làng có ba phút cãi nhau, ai nghi ai thì lôi ra nói lẹ đi nha!',
    durationMs: 8700,
  },
  day_twilight: {
    audioKey: 'day_twilight',
    subtitle: 'Ê! Sắp tối rồi mấy bạn ơi! Còn đúng một phút nữa thôi, chốt kèo lẹ đi không hết giờ giờ!',
    durationMs: 8800,
  },
  day_vote: {
    audioKey: 'day_vote',
    subtitle: 'Hết giờ giải trình rồi nha! Tới công chuyện bỏ phiếu tiễn một người lên đường nè!',
    durationMs: 7300,
  },
  hunter_shot: {
    audioKey: 'hunter_death_taunt',
    subtitle: 'Tao là bố của chúng mày, chúng mày là con tao, chúng mày đừng bao giờ cố gắng ăn tao!',
    durationMs: 6500,
  },
  day_hunter_shoot: {
    audioKey: 'hunter_death_taunt',
    subtitle: 'Tao là bố của chúng mày, chúng mày là con tao, chúng mày đừng bao giờ cố gắng ăn tao!',
    durationMs: 6500,
  },
  mayor_election: {
    audioKey: 'mayor_election',
    subtitle: 'Cả làng ơi! Tới giờ bầu Trưởng làng rồi, chọn mặt gửi vàng đi chứ đừng bầu nhầm Sói đầu đàn là cút cả lũ!',
    durationMs: 8800,
  },
  mayor_succession: {
    audioKey: 'mayor_succession',
    subtitle: 'Ối dồi ôi! Trưởng làng bay màu rồi! Chọn lẹ người kế nhiệm trong mười giây đi, không mất cái mũ bây giờ!',
    durationMs: 8000,
  },
  day_bear_growl: {
    audioKey: 'day_bear_growl',
    subtitle: 'Ối dồi ôi! Sáng nay Gấu gầm ầm trời rồi! Chắc chắn có Sói đang ngồi sát bên Người thuần gấu đó nha!',
    durationMs: 9700,
  },
  day_prince_reveal: {
    audioKey: 'day_prince_reveal',
    subtitle: 'Khoan đã! Người vừa lên thớt là Hoàng tử! Hoàng tử lật thẻ bài miễn tử, hôm nay cả làng giải tán, không ai cút hết!',
    durationMs: 9400,
  },
  day_lunar_event: {
    audioKey: 'day_lunar_event',
    subtitle: 'Khoan! Dừng lại hai giây! Trăng hôm nay đổi màu rồi mấy bạn ơi... nghe kỹ luật mới nè!',
    durationMs: 10100,
  },
  angel_win: {
    audioKey: 'angel_win',
    subtitle: 'Ối dồi ôiii! Thiên sứ bị cả làng tiễn ngay Ngày một rồi! Chúc mừng Thiên sứ ôm cúp thắng một cách nhàn hạ nhất lịch sử!',
    durationMs: 9800,
  },
  night_hurry_up: {
    audioKey: 'night_hurry_up',
    subtitle: 'Ê ê dậy làm việc đi chứ! Đợi hơi lâu rồi đó, lề mề là mất lượt ráng chịu!',
    durationMs: 6300,
  },
  setup_role_reveal: {
    audioKey: 'setup_role_reveal',
    subtitle: 'Cả làng nhìn vô điện thoại nhận vai trò đi! Giữ bí mật tuyệt đối, đứa nào liếc trộm màn hình hàng xóm là nhân phẩm bằng không!',
    durationMs: 9900,
  },
  day_runoff: {
    audioKey: 'day_runoff',
    subtitle: 'Úi chà, hòa phiếu rồi! Mời mấy ứng cử viên bước lên thớt vòng phụ, cả làng bỏ phiếu chốt lại xem ai cút!',
    durationMs: 8300,
  },
  day_execution: {
    audioKey: 'day_execution',
    subtitle: 'Chốt kèo rồi! Cả làng đồng lòng tiễn một người lên bảng đếm số ngay bây giờ!',
    durationMs: 6400,
  },
  day_no_execution: {
    audioKey: 'day_no_execution',
    subtitle: 'Chốt phiếu xong rồi... hôm nay cả làng tự nhiên hiền đột xuất, không ai bị treo cổ hết!',
    durationMs: 7300,
  },
  day_village_idiot_reveal: {
    audioKey: 'day_village_idiot_reveal',
    subtitle: 'Ủa khoan! Treo nhầm Thằng ngốc rồi mấy bạn ơi! Thằng ngốc thoát chết tại chỗ, nhưng từ giờ chính thức phế quyền bỏ phiếu!',
    durationMs: 9900,
  },
  hunter_vote_reveal: {
    audioKey: 'hunter_vote_reveal',
    subtitle: 'YEAHH BABY! Thợ săn lên đạn rồi, chuẩn bị kéo theo một đứa xuống mồ!',
    durationMs: 5900,
  },
  tanner_win_reveal: {
    audioKey: 'tanner_win_reveal',
    subtitle: 'Ối dồi ôiii! Bị dắt mũi cả lũ rồi! Người vừa bị treo cổ là Kẻ chán đời, chúc mừng ôm cúp thắng một mình cực thuyết phục!',
    durationMs: 9900,
  },
  lovers_heartbreak: {
    audioKey: 'lovers_heartbreak',
    subtitle: 'Ôi tình yêu ngang trái! Một nửa vừa ra đi... người kia đau tim đăng xuất theo luôn rồi mấy bạn ơi!',
    durationMs: 8000,
  },
  rusty_knight_curse: {
    audioKey: 'rusty_knight_curse',
    subtitle: 'Trời ơi tin được không! Kỵ sĩ gỉ sắt dính nanh Sói nhưng kịp để lại lời nguyền uốn ván, đêm mai có Sói chuẩn bị cút theo!',
    durationMs: 9600,
  },
  game_over_village: {
    audioKey: 'game_over_village',
    subtitle: 'Hết phim! Lũ Sói lên dĩa sạch bóng rồi! Chúc mừng phe Dân làng lật kèo gáy vang trời!',
    durationMs: 7600,
  },
  game_over_werewolf: {
    audioKey: 'game_over_werewolf',
    subtitle: 'Toang thật rồi dân làng ơi! Bầy Sói đã làm chủ cuộc chơi, chúc mừng phe Sói ăn no ngủ kỹ!',
    durationMs: 7000,
  },
  game_over_third_party: {
    audioKey: 'game_over_third_party',
    subtitle: 'Úi giời ơi! Dễ vãi! Chẳng qua tao không muốn tỏa sáng thôi, tao chỉ để cho anh em có cơ hội tỏa sáng thôi!',
    durationMs: 13300,
  },
};

export const NARRATION_VARIATIONS: Record<string, NarrationPrompt[]> = {
  night_hurry_up: [
    NARRATION_PROMPTS.night_hurry_up,
    {
      audioKey: 'night_hurry_up_v2',
      subtitle: 'Alo alo! Ngủ quên luôn trên bàn hả trời? Bấm lẹ cái tay lên không hệ thống tự sủi lượt bây giờ!',
      durationMs: 8100,
    },
    {
      audioKey: 'night_hurry_up_v3',
      subtitle: 'Nhanh cái tay lên bạn ơi! Sắp hết giờ gọi hồn rồi đó, chốt kèo lẹ cho người khác còn ngủ!',
      durationMs: 7000,
    },
  ],
  night_start: [
    NARRATION_PROMPTS.night_start,
    {
      audioKey: 'night_start_v2',
      subtitle: 'Tắt đèn đi ngủ thôi mấy keo ơi! Nhắm tịt mắt lại... đêm nay dài và nhiều drama lắm đó!',
      durationMs: 7200,
    },
    {
      audioKey: 'night_start_v3',
      subtitle: 'Trời tối rồi, cả làng vào giấc ngủ sâu đi nào! Ai lén hé mắt là sáng mai mất tích không dấu vết!',
      durationMs: 8000,
    },
  ],
  night_end: [
    NARRATION_PROMPTS.night_end,
    {
      audioKey: 'night_end_v2',
      subtitle: 'Trời sáng trưng rồi mấy bạn ơi! Mở mắt ra check var xem đêm qua có đứa nào bay màu không!',
      durationMs: 6100,
    },
    {
      audioKey: 'night_end_v3',
      subtitle: 'Bình minh ló dạng rồi! Dậy hết đi cả làng ơi, điểm danh xem còn đủ quân số hay sủi mất mấy mạng rồi!',
      durationMs: 8100,
    },
  ],
  night_peaceful: [
    NARRATION_PROMPTS.night_peaceful,
    {
      audioKey: 'night_peaceful_v2',
      subtitle: 'Ồ hố! Đêm qua bình yên vô sự luôn! Không biết Sói ăn chay trường hay Bảo vệ gánh đội còng lưng đây!',
      durationMs: 8400,
    },
  ],
  night_casualties: [
    NARRATION_PROMPTS.night_casualties,
    {
      audioKey: 'night_casualties_v2',
      subtitle: 'Trời đất ơi... đêm qua có biến căng cực! Nhìn lên màn hình chia buồn với người vừa bị tiễn khỏi làng!',
      durationMs: 8500,
    },
  ],
  day_discuss: [
    NARRATION_PROMPTS.day_discuss,
    {
      audioKey: 'day_discuss_v2',
      subtitle: 'Bắt đầu giờ đấu tố rồi! Ai có manh mối hay nghi ngờ đứa nào là Sói thì lôi cổ nó ra xử đi!',
      durationMs: 6600,
    },
  ],
  day_vote: [
    NARRATION_PROMPTS.day_vote,
    {
      audioKey: 'day_vote_v2',
      subtitle: 'Ngưng cãi lộn! Tới giờ cầm lá phiếu định mệnh chọn một người lên thớt rồi đó!',
      durationMs: 6400,
    },
  ],
  day_execution: [
    NARRATION_PROMPTS.day_execution,
    {
      audioKey: 'day_execution_v2',
      subtitle: 'Án tử đã ký! Xin mời nạn nhân thu dọn hành lý... chính thức cút khỏi làng!',
      durationMs: 6500,
    },
  ],
  day_no_execution: [
    NARRATION_PROMPTS.day_no_execution,
    {
      audioKey: 'day_no_execution_v2',
      subtitle: 'Bỏ phiếu xong xuôi! Hôm nay cả làng tha cho nhau, không có ai lên dĩa hết!',
      durationMs: 6300,
    },
  ],
  wolf_pack: [
    NARRATION_PROMPTS.wolf_pack,
    {
      audioKey: 'wolf_pack_v2',
      subtitle: 'Bầy Sói ơi thức dậy đi săn đêm! Hội ý lẹ tay chọn một con mồi béo bở nhất tối nay đi!',
      durationMs: 6300,
    },
  ],
  night_werewolf_sleep: [
    NARRATION_PROMPTS.night_werewolf_sleep,
    {
      audioKey: 'night_werewolf_sleep_v2',
      subtitle: 'Xong kèo rồi mấy con Sói! Nhắm mắt ngủ tiếp diễn vai người lương thiện đi!',
      durationMs: 5700,
    },
  ],
  seer: [
    NARRATION_PROMPTS.seer,
    {
      audioKey: 'seer_v2',
      subtitle: 'Tiên tri ơi dậy mở mắt thần! Đêm nay muốn kiểm tra nhân phẩm của ai thì chỉ tay lẹ!',
      durationMs: 6100,
    },
  ],
  bodyguard: [
    NARRATION_PROMPTS.bodyguard,
    {
      audioKey: 'bodyguard_v2',
      subtitle: 'Bảo vệ ơi tới ca trực rồi! Chọn một người để đứng canh cửa đêm nay, nhớ né người đêm qua ra đó!',
      durationMs: 7400,
    },
  ],
  witch: [
    NARRATION_PROMPTS.witch,
    {
      audioKey: 'witch_v2',
      subtitle: 'Phù thủy ơi dậy pha thuốc đi! Đêm nay tính rút bình cứu... hay tiễn thẳng một đứa xuống gặp ông bà đây?',
      durationMs: 8000,
    },
  ],
  day_prince_reveal: [
    NARRATION_PROMPTS.day_prince_reveal,
    {
      audioKey: 'day_prince_reveal_v2',
      subtitle: 'KHỎE RỒI! Án treo cổ hủy kèo toàn tập mấy bạn ơi!',
      durationMs: 4500,
    },
  ],
  day_village_idiot_reveal: [
    NARRATION_PROMPTS.day_village_idiot_reveal,
    {
      audioKey: 'day_prince_reveal_v2',
      subtitle: 'KHỎE RỒI! Án treo cổ hủy kèo toàn tập mấy bạn ơi!',
      durationMs: 4500,
    },
  ],
};

export interface AudioCuePayload {
  seq: number;
  audioKey: string;
  variationIndex: number;
  playAtServerMs: number;
  mode: 'turn' | 'overlay';
  force?: boolean;
}

export class AudioController {
  private static readonly MAX_BUFFER_CACHE_ENTRIES = 12;
  private static readonly MAX_DECODED_BYTES_CACHE_ENTRIES = 16;
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private bgmGain: GainNode | null = null;
  private voiceGain: GainNode | null = null;
  private voiceHighPassFilter: BiquadFilterNode | null = null;
  private voicePresenceFilter: BiquadFilterNode | null = null;
  private voiceClarityFilter: BiquadFilterNode | null = null;
  private voiceCompressor: DynamicsCompressorNode | null = null;
  private voiceBoostGain: GainNode | null = null;
  private voiceSoftClipper: WaveShaperNode | null = null;
  private voiceLimiter: DynamicsCompressorNode | null = null;
  private currentVoiceClipGain: GainNode | null = null;
  private activeDecks: Set<BgmDeck> = new Set();
  private fadingDecks: Set<BgmDeck> = new Set();
  private currentVoiceSource: AudioBufferSourceNode | null = null;
  private bufferCache: Map<string, AudioBuffer> = new Map();
  private bufferNormalizationGainCache: Map<string, number> = new Map();
  private bgmActive = false;
  private bgmSeq = 0;
  private bgmKey: BgmKey | null = null;
  private pendingBgmKey: BgmKey | null = null;
  private pendingTurnKey: string | null = null;
  private pendingTurnSetAt: number | null = null;
  private keepAliveSource: AudioBufferSourceNode | null = null;
  private keepAliveGain: GainNode | null = null;
  private bgmTimer: ReturnType<typeof setTimeout> | null = null;
  private bgmFadeOutTimer: ReturnType<typeof setTimeout> | null = null;
  private audioStatus: AudioStatus = 'blocked';
  private deviceMode: AudioDeviceMode = 'MULTI_DEVICE';
  private isMuted: boolean = false;
  private isVoiceMuted: boolean = false;
  private isMultiDeviceNonHost: boolean = false;
  private muteDayVoice: boolean = false;
  private muteWhenPaused: boolean = false;
  private playbackContext: AudioPlaybackContext = {
    phase: null,
    isPaused: false,
    autoUnmuteOnNight: true,
  };
  private bgmVolume: number = 0.2;
  private voiceVolume: number = 0.9;
  private voiceAmplifierPercent: number = DEFAULT_AMPLIFIER_PERCENT;
  private isDucked: boolean = false;
  private currentSubtitle: string = '';
  private lastPlayedTurnKey: string | null = null;
  private lastServerCueSeq: number | null = null;
  private lastVariationIndexByKey: Map<string, number> = new Map();
  private voiceSafetyTimer: ReturnType<typeof setTimeout> | null = null;
  private ttsTimer: ReturnType<typeof setTimeout> | null = null;
  private narrationSeq: number = 0;
  private activeOnComplete: (() => void) | null = null;
  private activeTurnKey: string | undefined = undefined;
  private activeFinishVoice: (() => void) | null = null;
  private activeVoicePlayback: ActiveVoicePlayback | null = null;
  private loadingVoicePlayback: {
    seq: number;
    prompt: NarrationPrompt;
    fallbackPrompt?: NarrationPrompt;
    turnKey?: string;
    ignoreVoicePolicy: boolean;
    onComplete?: () => void;
    startedAtMs?: number;
  } | null = null;
  private pausedVoiceSnapshot: PausedVoiceSnapshot | null = null;
  private pendingPausedVoiceLoad: {
    seq: number;
    prompt: NarrationPrompt;
    fallbackPrompt?: NarrationPrompt;
    turnKey?: string;
    ignoreVoicePolicy: boolean;
    onComplete?: () => void;
  } | null = null;
  private activeBgmPlayback: ActiveBgmPlayback | null = null;
  private pausedBgmSnapshot: PausedBgmSnapshot | null = null;
  private subtitleListeners: Set<(sub: string) => void> = new Set();
  private statusListeners: Set<(status: AudioStatus) => void> = new Set();
  private voiceStateListeners: Set<(state: VoicePlaybackState) => void> = new Set();
  private amplifierListeners: Set<(state: AudioAmplifierState) => void> = new Set();
  private autoplayListenersAttached: boolean = false;
  private autoplayUnlockHandler: (() => void) | null = null;
  private lifecycleListenersAttached: boolean = false;
  private unlockInFlight: Promise<boolean> | null = null;
  private iosSessionPrimed: boolean = false;
  private silentUnlockAudioEl: HTMLAudioElement | null = null;
  private activeHtmlAudio: HTMLAudioElement | null = null;
  private activeHtmlAudioUrl: string | null = null;
  private activeVoiceIgnorePolicy: boolean = false;
  private decodedBytesCache: Map<string, ArrayBuffer> = new Map();
  private activeMemeCleanups: Set<() => void> = new Set();
  private memeStopEpoch: number = 0;

  constructor() {
    this.loadVoicePrefs();
    this.voiceAmplifierPercent = Effect.runSync(loadAmplifierPrefsEffect());
    this.voiceVolume = computeAmplifierDspParams(this.voiceAmplifierPercent).voiceGain;
    this.setupAutoplayUnlock();
    this.setupLifecycleRecovery();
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

  private getAudioContextCtor(): (typeof AudioContext) | null {
    if (typeof window === 'undefined') return null;
    const ctor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return ctor ?? null;
  }

  private setAudioParam(
    param: AudioParam | undefined,
    value: number,
    now: number,
    smooth = false,
  ): void {
    if (!param) return;
    try {
      if (smooth && typeof param.setTargetAtTime === 'function') {
        param.setTargetAtTime(value, now, 0.04);
      } else if (typeof param.setValueAtTime === 'function') {
        param.setValueAtTime(value, now);
      } else {
        param.value = value;
      }
    } catch {
      try {
        param.value = value;
      } catch {
        // ignore partial mock param errors
      }
    }
  }

  private resetClosedContext(): void {
    this.stopCurrentVoice();
    this.stopBgmDecksOnly();
    this.ctx = null;
    this.masterGain = null;
    this.bgmGain = null;
    this.voiceGain = null;
    this.voiceHighPassFilter = null;
    this.voicePresenceFilter = null;
    this.voiceClarityFilter = null;
    this.voiceCompressor = null;
    this.voiceBoostGain = null;
    this.voiceSoftClipper = null;
    this.voiceLimiter = null;
    this.currentVoiceClipGain = null;
    this.bufferCache.clear();
    this.bufferNormalizationGainCache.clear();
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (this.ctx) {
      if (this.ctx.state !== 'closed') {
        return this.ctx;
      }
      this.resetClosedContext();
    }

    const AudioCtx = this.getAudioContextCtor();
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const now = ctx.currentTime;
      const dsp = computeAmplifierDspParams(this.voiceAmplifierPercent);

      const masterGain = ctx.createGain();
      this.setAudioParam(masterGain.gain, this.isMuted ? 0 : 1, now);
      masterGain.connect(ctx.destination);

      const bgmGain = ctx.createGain();
      this.setAudioParam(bgmGain.gain, this.getEffectiveBgmTargetVolume(), now);
      bgmGain.connect(masterGain);

      const voiceMuted = this.activeVoiceIgnorePolicy
        ? this.isMuted
        : this.isEffectivelyVoiceMuted(this.activeTurnKey);
      const voiceGain = ctx.createGain();
      this.setAudioParam(voiceGain.gain, voiceMuted ? 0 : this.voiceVolume, now);

      let tailNode: AudioNode = voiceGain;

      // Stage 0: Excursion protection high-pass filter
      let voiceHighPassFilter: BiquadFilterNode | null = null;
      if (typeof ctx.createBiquadFilter === 'function') {
        try {
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          this.setAudioParam(hp.frequency, dsp.highPass.frequencyHz, now);
          this.setAudioParam(hp.Q, dsp.highPass.Q, now);
          tailNode.connect(hp);
          tailNode = hp;
          voiceHighPassFilter = hp;
        } catch {
          voiceHighPassFilter = null;
        }
      }

      // Stage 3a: NELE/SSDRC speech presence peaking EQ (2.8 kHz)
      let voicePresenceFilter: BiquadFilterNode | null = null;
      if (typeof ctx.createBiquadFilter === 'function') {
        try {
          const filter = ctx.createBiquadFilter();
          filter.type = 'peaking';
          this.setAudioParam(filter.frequency, dsp.presenceFrequencyHz, now);
          this.setAudioParam(filter.Q, dsp.presenceQ, now);
          this.setAudioParam(filter.gain, voiceMuted ? 0 : dsp.presenceDb, now);
          tailNode.connect(filter);
          tailNode = filter;
          voicePresenceFilter = filter;
        } catch {
          voicePresenceFilter = null;
        }
      }

      // Stage 3b: Consonant clarity high-shelf EQ (4.8 kHz)
      let voiceClarityFilter: BiquadFilterNode | null = null;
      if (typeof ctx.createBiquadFilter === 'function') {
        try {
          const shelf = ctx.createBiquadFilter();
          shelf.type = 'highshelf';
          this.setAudioParam(shelf.frequency, dsp.clarityShelf.frequencyHz, now);
          this.setAudioParam(shelf.gain, voiceMuted ? 0 : dsp.clarityShelf.gainDb, now);
          tailNode.connect(shelf);
          tailNode = shelf;
          voiceClarityFilter = shelf;
        } catch {
          voiceClarityFilter = null;
        }
      }

      // Stage 1: Speech RMS dynamic leveler
      let voiceCompressor: DynamicsCompressorNode | null = null;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        try {
          const comp = ctx.createDynamicsCompressor();
          this.setAudioParam(comp.threshold, dsp.compressor.threshold, now);
          this.setAudioParam(comp.knee, dsp.compressor.knee, now);
          this.setAudioParam(comp.ratio, dsp.compressor.ratio, now);
          this.setAudioParam(comp.attack, dsp.compressor.attack, now);
          this.setAudioParam(comp.release, dsp.compressor.release, now);
          tailNode.connect(comp);
          tailNode = comp;
          voiceCompressor = comp;
        } catch {
          voiceCompressor = null;
        }
      }

      // Stage 2: Compensated makeup gain
      const voiceBoostGain = ctx.createGain();
      this.setAudioParam(voiceBoostGain.gain, voiceMuted ? 0 : dsp.makeupGain, now);
      tailNode.connect(voiceBoostGain);
      tailNode = voiceBoostGain;

      // Stage 3c: Odd-symmetric tanh soft-clipper
      let voiceSoftClipper: WaveShaperNode | null = null;
      if (typeof ctx.createWaveShaper === 'function') {
        try {
          const shaper = ctx.createWaveShaper();
          shaper.oversample = '2x';
          shaper.curve = generateSoftClipCurve(
            voiceMuted ? 0 : dsp.softClipDrive
          ) as unknown as Float32Array<ArrayBuffer>;
          tailNode.connect(shaper);
          tailNode = shaper;
          voiceSoftClipper = shaper;
        } catch {
          voiceSoftClipper = null;
        }
      }

      // Stage 4: Ceiling safety limiter (-1.0 dBFS)
      let voiceLimiter: DynamicsCompressorNode | null = null;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        try {
          const limiter = ctx.createDynamicsCompressor();
          this.setAudioParam(limiter.threshold, dsp.limiter.threshold, now);
          this.setAudioParam(limiter.knee, dsp.limiter.knee, now);
          this.setAudioParam(limiter.ratio, dsp.limiter.ratio, now);
          this.setAudioParam(limiter.attack, dsp.limiter.attack, now);
          this.setAudioParam(limiter.release, dsp.limiter.release, now);
          tailNode.connect(limiter);
          tailNode = limiter;
          voiceLimiter = limiter;
        } catch {
          voiceLimiter = null;
        }
      }

      tailNode.connect(masterGain);

      this.ctx = ctx;
      this.masterGain = masterGain;
      this.bgmGain = bgmGain;
      this.voiceGain = voiceGain;
      this.voiceHighPassFilter = voiceHighPassFilter;
      this.voicePresenceFilter = voicePresenceFilter;
      this.voiceClarityFilter = voiceClarityFilter;
      this.voiceCompressor = voiceCompressor;
      this.voiceBoostGain = voiceBoostGain;
      this.voiceSoftClipper = voiceSoftClipper;
      this.voiceLimiter = voiceLimiter;
      this.attachContextListener();
      return ctx;
    } catch {
      return null;
    }
  }

  private configurePlaybackAudioSession(): void {
    if (typeof navigator === 'undefined' || !('audioSession' in navigator)) return;
    try {
      const audioSession = (navigator as { audioSession?: { type?: string } }).audioSession;
      if (audioSession && audioSession.type !== 'playback') {
        audioSession.type = 'playback';
      }
    } catch {
      // ignore unsupported navigator.audioSession errors
    }
  }

  private primeSilentWebAudioBuffer(ctx: AudioContext): void {
    if (typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
      return;
    }
    try {
      const silentBuffer = ctx.createBuffer(1, 1, 22050);
      const source = ctx.createBufferSource();
      source.buffer = silentBuffer;
      source.connect(ctx.destination);
      source.start(0);
    } catch {
      // ignore silent buffer priming errors
    }
  }

  private primeSilentHtmlAudioElement(): void {
    if (typeof window === 'undefined' || typeof Audio !== 'function' || this.iosSessionPrimed) {
      return;
    }
    try {
      const el = this.silentUnlockAudioEl ?? new Audio(SILENT_WAV_DATA_URI);
      this.silentUnlockAudioEl = el;
      el.preload = 'auto';
      (el as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      el.setAttribute?.('playsinline', '');
      el.setAttribute?.('webkit-playsinline', '');
      el.muted = false;
      el.volume = 1;

      const maybePromise = el.play();
      if (maybePromise && typeof maybePromise.then === 'function') {
        maybePromise
          .then(() => {
            this.iosSessionPrimed = true;
          })
          .catch(() => undefined);
      }
    } catch {
      // ignore HTML5 audio priming errors
    }
  }

  private primeContextAndSessionSynchronously(): AudioContext | null {
    this.configurePlaybackAudioSession();
    const ctx = this.ensureContext();
    if (ctx) {
      this.primeSilentWebAudioBuffer(ctx);
    }
    this.primeSilentHtmlAudioElement();
    return ctx;
  }

  /**
   * Khởi động đồng bộ Web Audio & iOS AVAudioSession ngay trong call-stack user gesture trước mọi await.
   */
  public primeAudioInUserGesture(): AudioContext | null {
    const ctx = this.primeContextAndSessionSynchronously();
    if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
      try {
        void ctx.resume?.().catch?.(() => undefined);
      } catch {
        // ignore resume errors
      }
    }
    return ctx;
  }

  private detachAutoplayUnlockListeners(): void {
    if (!this.autoplayListenersAttached || typeof window === 'undefined' || !this.autoplayUnlockHandler) {
      return;
    }
    const handler = this.autoplayUnlockHandler;
    window.removeEventListener?.('touchend', handler);
    window.removeEventListener?.('click', handler);
    window.removeEventListener?.('pointerup', handler);
    window.removeEventListener?.('keydown', handler);
    this.autoplayListenersAttached = false;
    this.autoplayUnlockHandler = null;
  }

  private setupLifecycleRecovery(): void {
    if (this.lifecycleListenersAttached || typeof window === 'undefined') return;
    this.lifecycleListenersAttached = true;

    const handleResumeCheck = () => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
        return;
      }
      if (!this.ctx) return;
      const state = this.ctx.state as string;
      if (state === 'interrupted' || state === 'suspended') {
        this.setAudioStatus(state === 'interrupted' ? 'interrupted' : 'blocked');
        void this.unlockAudio();
      }
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', handleResumeCheck);
    }
    window.addEventListener?.('pageshow', handleResumeCheck);
  }

  /**
   * Tự động mở khóa Web Audio context ngay lần đầu tiên user chạm / click vào màn hình.
   */
  public setupAutoplayUnlock(): void {
    if (typeof window === 'undefined') return;

    if (this.ctx) {
      this.attachContextListener();
      const state = this.ctx.state as string;
      if (state === 'running') {
        this.setAudioStatus('unlocked');
      } else if (state === 'interrupted') {
        this.setAudioStatus('interrupted');
      } else {
        this.setAudioStatus('blocked');
      }
    }

    if (this.autoplayListenersAttached) return;

    const unlockHandler = () => {
      void this.unlockAudio(2500, { replayPendingTurn: false }).then((unlocked) => {
        if (unlocked) {
          this.detachAutoplayUnlockListeners();
        }
      });
    };

    this.autoplayUnlockHandler = unlockHandler;
    this.autoplayListenersAttached = true;
    window.addEventListener?.('touchend', unlockHandler, { passive: true });
    window.addEventListener?.('click', unlockHandler);
    window.addEventListener?.('pointerup', unlockHandler, { passive: true });
    window.addEventListener?.('keydown', unlockHandler);
  }

  /**
   * Lắng nghe trạng thái AudioContext (hỗ trợ phát hiện gián đoạn trên iOS Safari / Android).
   */
  private attachContextListener(): void {
    if (typeof window === 'undefined') return;
    const ctx = this.ctx;
    if (ctx && !ctx.onstatechange) {
      ctx.onstatechange = () => {
        if (ctx.state === 'running') {
          this.detachAutoplayUnlockListeners();
          this.setAudioStatus('unlocked');
        } else if (ctx.state === 'suspended') {
          this.setAudioStatus('blocked');
          this.setupAutoplayUnlock();
        } else if ((ctx.state as string) === 'interrupted') {
          this.setAudioStatus('interrupted');
          this.setupAutoplayUnlock();
        }
      };
    }
  }

  private async resumeContextWithTimeout(ctx: AudioContext, timeoutMs: number): Promise<void> {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    try {
      await Promise.race([
        ctx.resume(),
        new Promise<void>((resolve) => {
          timeoutId = setTimeout(resolve, timeoutMs);
        }),
      ]);
    } finally {
      if (timeoutId !== null) {
        clearTimeout(timeoutId);
      }
    }
  }

  private async performUnlockAudio(
    initialCtx: AudioContext | null,
    timeoutMs: number,
    options?: { readonly replayPendingTurn?: boolean }
  ): Promise<boolean> {
    try {
      let ctx = initialCtx ?? this.ensureContext();
      if (!ctx) {
        this.setAudioStatus('blocked');
        return false;
      }

      if (ctx.state === 'closed') {
        ctx = this.ensureContext();
        if (!ctx) {
          this.setAudioStatus('blocked');
          return false;
        }
      }

      if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
        await this.resumeContextWithTimeout(ctx, timeoutMs);
      }

      if ((ctx.state as string) === 'closed') {
        ctx = this.ensureContext();
        if (ctx && (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted')) {
          await this.resumeContextWithTimeout(ctx, timeoutMs);
        }
      }

      if (!ctx) {
        this.setAudioStatus('blocked');
        return false;
      }

      this.attachContextListener();

      if (ctx.state === 'running') {
        this.detachAutoplayUnlockListeners();
        this.setAudioStatus('unlocked');
        this.syncSingleDeviceNightKeepAlive();
        if (!this.playbackContext.isPaused) {
          this.replayPendingBgmIfAllowed();
          if (this.pendingTurnKey) {
            const pendingTurn = this.pendingTurnKey;
            const pendingAgeMs =
              this.pendingTurnSetAt !== null ? Math.max(0, Date.now() - this.pendingTurnSetAt) : Infinity;
            const isSingleDeviceNight =
              this.deviceMode === 'SINGLE_DEVICE' &&
              (this.playbackContext.phase === 'NIGHT' || this.playbackContext.phase === 'FIRST_NIGHT_SETUP');
            const allowReplay =
              options?.replayPendingTurn === true ||
              (!isSingleDeviceNight && options?.replayPendingTurn !== false) ||
              pendingAgeMs <= 2000;

            this.pendingTurnKey = null;
            this.pendingTurnSetAt = null;
            if (allowReplay && !this.isEffectivelyVoiceMuted(pendingTurn)) {
              this.playTurnNarration(pendingTurn, undefined, true);
            }
          }
        }
        return true;
      }

      this.setAudioStatus((ctx.state as string) === 'interrupted' ? 'interrupted' : 'blocked');
      this.setupAutoplayUnlock();
      return false;
    } catch {
      this.setAudioStatus('blocked');
      this.setupAutoplayUnlock();
      return false;
    }
  }

  /**
   * Mở khóa AudioContext chủ động khi Host bấm nút phục hồi trên giao diện.
   */
  public unlockAudio(
    timeoutMs = 2500,
    options?: { readonly replayPendingTurn?: boolean }
  ): Promise<boolean> {
    if (typeof window === 'undefined') return Promise.resolve(true);

    const initialCtx = this.primeContextAndSessionSynchronously();
    if (this.unlockInFlight) {
      return this.unlockInFlight;
    }

    const promise = this.performUnlockAudio(initialCtx, timeoutMs, options).finally(() => {
      if (this.unlockInFlight === promise) {
        this.unlockInFlight = null;
      }
    });
    this.unlockInFlight = promise;
    return promise;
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

  private replayPendingBgmIfAllowed(): void {
    if (!this.pendingBgmKey || this.bgmActive || this.isMuted) return;
    if (this.ctx && this.ctx.state !== 'running') return;
    const pendingKey = this.pendingBgmKey;
    const policyResult = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key: pendingKey,
          deviceMode: this.deviceMode,
          isMuted: this.isMuted,
        })
      )
    );
    if (Result.isFailure(policyResult)) {
      if (policyResult.failure.reason === 'SINGLE_DEVICE_NIGHT_PRIVACY') {
        this.pendingBgmKey = null;
      }
      return;
    }
    this.pendingBgmKey = null;
    this.playBGM(pendingKey);
  }

  public toggleMute(): boolean {
    this.isMuted = !this.isMuted;
    if (this.masterGain && this.ctx) {
      const target = this.isMuted ? 0 : 1;
      this.setAudioParam(this.masterGain.gain, target, this.ctx.currentTime);
    }
    if (this.isMuted && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    if (!this.isMuted && !this.playbackContext.isPaused && this.ctx?.state === 'running') {
      this.replayPendingBgmIfAllowed();
    }
    this.syncVoiceGain();
    this.syncSingleDeviceNightKeepAlive();
    this.notifyVoiceStateListeners();
    this.notifyAmplifierListeners();
    return this.isMuted;
  }

  public getIsMuted(): boolean {
    return this.isMuted;
  }

  private loadVoicePrefs(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const raw = localStorage.getItem(VOICE_PREFS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<VoiceMuteSettings>;
      if (typeof parsed.isVoiceMuted === 'boolean') this.isVoiceMuted = parsed.isVoiceMuted;
      if (typeof parsed.muteDayVoice === 'boolean') this.muteDayVoice = parsed.muteDayVoice;
      if (typeof parsed.muteWhenPaused === 'boolean') this.muteWhenPaused = parsed.muteWhenPaused;
    } catch {
      // ignore storage errors
    }
  }

  private persistVoicePrefs(): void {
    if (typeof localStorage === 'undefined') return;
    try {
      const payload: VoiceMuteSettings = {
        isVoiceMuted: this.isVoiceMuted,
        muteDayVoice: this.muteDayVoice,
        muteWhenPaused: this.muteWhenPaused,
      };
      localStorage.setItem(VOICE_PREFS_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage errors
    }
  }

  private isDayNarration(turnKey?: string, phase?: string | null): boolean {
    if (turnKey && DAY_NARRATION_KEYS.has(turnKey)) return true;
    if (phase && DAY_PHASES.has(phase)) return true;
    return false;
  }

  public getVoiceMuteReason(turnKey?: string): VoiceMuteReason | null {
    if (this.isMuted) return 'MASTER_MUTED';
    if (this.isVoiceMuted) return 'MANUAL';
    if (this.muteWhenPaused && this.playbackContext.isPaused) return 'PAUSED';
    if (this.muteDayVoice && this.isDayNarration(turnKey, this.playbackContext.phase)) {
      return 'DAY_MUTED';
    }
    return null;
  }

  public isEffectivelyVoiceMuted(turnKey?: string): boolean {
    return this.getVoiceMuteReason(turnKey) !== null;
  }

  public getVoicePlaybackState(): VoicePlaybackState {
    const muteReason = this.getVoiceMuteReason();
    return {
      isVoiceMuted: this.isVoiceMuted,
      muteDayVoice: this.muteDayVoice,
      muteWhenPaused: this.muteWhenPaused,
      isEffectiveVoiceMuted: muteReason !== null,
      muteReason,
    };
  }

  public subscribeVoiceState(listener: (state: VoicePlaybackState) => void): () => void {
    this.voiceStateListeners.add(listener);
    listener(this.getVoicePlaybackState());
    return () => {
      this.voiceStateListeners.delete(listener);
    };
  }

  private notifyVoiceStateListeners(): void {
    const snapshot = this.getVoicePlaybackState();
    for (const listener of this.voiceStateListeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  private syncVoiceGain(ignoreVoicePolicy = this.activeVoiceIgnorePolicy): void {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    const muted = ignoreVoicePolicy
      ? this.isMuted
      : this.isEffectivelyVoiceMuted(this.activeTurnKey);
    const dsp = computeAmplifierDspParams(this.voiceAmplifierPercent);

    if (this.voiceGain) {
      this.setAudioParam(this.voiceGain.gain, muted ? 0 : this.voiceVolume, now, true);
    }
    if (this.voiceHighPassFilter) {
      this.setAudioParam(this.voiceHighPassFilter.frequency, dsp.highPass.frequencyHz, now, true);
      this.setAudioParam(this.voiceHighPassFilter.Q, dsp.highPass.Q, now);
    }
    if (this.voicePresenceFilter) {
      this.setAudioParam(this.voicePresenceFilter.frequency, dsp.presenceFrequencyHz, now);
      this.setAudioParam(this.voicePresenceFilter.Q, dsp.presenceQ, now);
      this.setAudioParam(this.voicePresenceFilter.gain, muted ? 0 : dsp.presenceDb, now, true);
    }
    if (this.voiceClarityFilter) {
      this.setAudioParam(this.voiceClarityFilter.frequency, dsp.clarityShelf.frequencyHz, now);
      this.setAudioParam(this.voiceClarityFilter.gain, muted ? 0 : dsp.clarityShelf.gainDb, now, true);
    }
    if (this.voiceCompressor) {
      this.setAudioParam(this.voiceCompressor.threshold, dsp.compressor.threshold, now);
      this.setAudioParam(this.voiceCompressor.knee, dsp.compressor.knee, now);
      this.setAudioParam(this.voiceCompressor.ratio, dsp.compressor.ratio, now);
      this.setAudioParam(this.voiceCompressor.attack, dsp.compressor.attack, now);
      this.setAudioParam(this.voiceCompressor.release, dsp.compressor.release, now);
    }
    if (this.voiceBoostGain) {
      this.setAudioParam(this.voiceBoostGain.gain, muted ? 0 : dsp.makeupGain, now, true);
    }
    if (this.voiceSoftClipper) {
      try {
        this.voiceSoftClipper.curve = generateSoftClipCurve(
          muted ? 0 : dsp.softClipDrive
        ) as unknown as Float32Array<ArrayBuffer>;
      } catch {
        // ignore wave shaper assignment errors on partial mocks
      }
    }
    if (this.voiceLimiter) {
      this.setAudioParam(this.voiceLimiter.threshold, dsp.limiter.threshold, now);
      this.setAudioParam(this.voiceLimiter.knee, dsp.limiter.knee, now);
      this.setAudioParam(this.voiceLimiter.ratio, dsp.limiter.ratio, now);
      this.setAudioParam(this.voiceLimiter.attack, dsp.limiter.attack, now);
      this.setAudioParam(this.voiceLimiter.release, dsp.limiter.release, now);
    }
  }

  public getVoiceAmplifierLevel(): number {
    return this.voiceAmplifierPercent;
  }

  public getAmplifierState(): AudioAmplifierState {
    const dsp = computeAmplifierDspParams(this.voiceAmplifierPercent);
    return {
      levelPercent: this.voiceAmplifierPercent,
      boostGain: dsp.boostGain,
      zone: dsp.zone,
      isMuted: this.isMuted,
      isVoiceMuted: this.isVoiceMuted,
      isLimiterActive: dsp.isLimiterActive,
    };
  }

  public subscribeAmplifierState(listener: (state: AudioAmplifierState) => void): () => void {
    this.amplifierListeners.add(listener);
    listener(this.getAmplifierState());
    return () => {
      this.amplifierListeners.delete(listener);
    };
  }

  private notifyAmplifierListeners(): void {
    const snapshot = this.getAmplifierState();
    for (const listener of this.amplifierListeners) {
      try {
        listener(snapshot);
      } catch {
        // ignore listener errors
      }
    }
  }

  public setVoiceAmplifierLevel(rawPercent: number): number {
    const normalizedResult = Effect.runSync(Effect.result(normalizeAmplifierLevelEffect(rawPercent)));
    if (Result.isFailure(normalizedResult)) {
      return this.voiceAmplifierPercent;
    }

    const normalized = normalizedResult.success;
    this.voiceAmplifierPercent = normalized;
    this.voiceVolume = computeAmplifierDspParams(normalized).voiceGain;

    if (normalized > 0 && this.isMuted) {
      this.isMuted = false;
      if (this.masterGain && this.ctx) {
        this.setAudioParam(this.masterGain.gain, 1, this.ctx.currentTime);
      }
      if (this.ctx?.state === 'running') {
        this.replayPendingBgmIfAllowed();
      }
    }

    Effect.runSync(Effect.result(saveAmplifierPrefsEffect(normalized)));
    this.syncVoiceGain();
    this.notifyAmplifierListeners();
    this.notifyVoiceStateListeners();
    return normalized;
  }

  private handleVoicePolicyChanged(): void {
    this.syncVoiceGain();
    const effectiveTurnKey =
      this.activeTurnKey ?? this.pausedVoiceSnapshot?.turnKey ?? this.pendingPausedVoiceLoad?.turnKey;
    const muteReason = this.getVoiceMuteReason(effectiveTurnKey);

    if (muteReason !== null) {
      if (this.getVoiceMuteReason() !== null) {
        this.pendingTurnKey = null;
        this.pendingTurnSetAt = null;
      }
      if (this.playbackContext.isPaused) {
        // Khi chỉ im do PAUSED (muteWhenPaused), giữ nguyên snapshot để resume đúng offset.
        // Nếu người dùng chủ động tắt tiếng (MASTER_MUTED / MANUAL / DAY_MUTED) trong lúc pause, hoàn tất sạch.
        if (muteReason !== 'PAUSED') {
          if (this.activeFinishVoice) {
            this.activeFinishVoice();
          } else if (this.currentVoiceSource || this.activeOnComplete || this.pausedVoiceSnapshot || this.pendingPausedVoiceLoad) {
            this.stopVoice(true);
          }
        }
      } else if (this.currentVoiceSource || this.activeOnComplete) {
        this.stopVoice(true);
      }
    }
    this.notifyVoiceStateListeners();
    this.notifyAmplifierListeners();
  }

  public applyMultiDevicePlayerDefaultMute(isNonHostPlayer: boolean): void {
    if (this.isMultiDeviceNonHost === isNonHostPlayer) {
      return;
    }
    this.isMultiDeviceNonHost = isNonHostPlayer;
    if (isNonHostPlayer) {
      this.isVoiceMuted = true;
      this.handleVoicePolicyChanged();
      if (this.bgmActive && this.bgmKey === 'bgm_night') {
        this.stopBGM(300);
      }
      if (this.pendingBgmKey === 'bgm_night') {
        this.pendingBgmKey = null;
      }
    } else {
      this.isVoiceMuted = false;
      this.loadVoicePrefs();
      this.handleVoicePolicyChanged();
    }
  }

  public setVoiceMuted(muted: boolean): boolean {
    if (this.isVoiceMuted === muted) return this.isVoiceMuted;
    this.isVoiceMuted = muted;
    if (!this.isMultiDeviceNonHost) {
      this.persistVoicePrefs();
    }
    this.handleVoicePolicyChanged();
    if (this.isMultiDeviceNonHost) {
      if (muted) {
        if (this.bgmActive && this.bgmKey === 'bgm_night') {
          this.stopBGM(300);
        }
        if (this.pendingBgmKey === 'bgm_night') {
          this.pendingBgmKey = null;
        }
      } else if (this.playbackContext.phase === 'NIGHT' && this.deviceMode === 'MULTI_DEVICE') {
        this.playNightBGM();
      }
    }
    return this.isVoiceMuted;
  }

  public toggleVoiceMute(): boolean {
    return this.setVoiceMuted(!this.isVoiceMuted);
  }

  public getIsVoiceMuted(): boolean {
    return this.isVoiceMuted;
  }

  public setMuteDayVoice(enabled: boolean): boolean {
    if (this.muteDayVoice === enabled) return this.muteDayVoice;
    this.muteDayVoice = enabled;
    this.persistVoicePrefs();
    this.handleVoicePolicyChanged();
    return this.muteDayVoice;
  }

  public setMuteWhenPaused(enabled: boolean): boolean {
    if (this.muteWhenPaused === enabled) return this.muteWhenPaused;
    this.muteWhenPaused = enabled;
    this.persistVoicePrefs();
    this.handleVoicePolicyChanged();
    return this.muteWhenPaused;
  }

  private stopBgmDecksOnly(): void {
    this.bgmActive = false;
    this.bgmKey = null;
    this.activeBgmPlayback = null;
    this.bgmSeq += 1;

    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }
    if (this.bgmFadeOutTimer) {
      clearTimeout(this.bgmFadeOutTimer);
      this.bgmFadeOutTimer = null;
    }
    for (const deck of Array.from(this.activeDecks)) {
      this.cleanupDeck(deck);
    }
    for (const deck of Array.from(this.fadingDecks)) {
      this.cleanupDeck(deck);
    }
    this.isDucked = false;
    if (this.bgmGain && this.ctx) {
      try {
        this.bgmGain.gain.cancelScheduledValues?.(this.ctx.currentTime);
        this.bgmGain.gain.setValueAtTime(this.getEffectiveBgmTargetVolume(), this.ctx.currentTime);
      } catch {
        // ignore
      }
    }
  }

  private pauseActivePlaybackForGamePause(): void {
    const nowCtxTime = this.ctx?.currentTime ?? 0;
    const nowWallMs = Date.now();

    // 1. Voice pause-at-offset
    if (this.activeVoicePlayback) {
      this.pausedVoiceSnapshot = Effect.runSync(
        computeVoicePauseSnapshotEffect({
          active: this.activeVoicePlayback,
          nowCtxTime,
          nowWallMs,
        })
      );
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
      this.stopCurrentVoice();
      this.activeVoicePlayback = null;
    } else if (this.loadingVoicePlayback) {
      this.pendingPausedVoiceLoad = this.loadingVoicePlayback;
      this.loadingVoicePlayback = null;
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
    }

    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }

    // 2. BGM pause-at-offset (stop decks completely)
    if (this.bgmActive && this.bgmKey) {
      if (this.activeBgmPlayback) {
        this.pausedBgmSnapshot = Effect.runSync(
          computeBgmPauseSnapshotEffect({
            active: this.activeBgmPlayback,
            nowCtxTime,
            nowWallMs,
          })
        );
      } else {
        this.pausedBgmSnapshot = {
          key: this.bgmKey,
          buffer: null,
          pausedOffsetSec: 0,
          trimStartOffsetSec: 0,
          trimDurationSec: 0,
        };
      }
      this.stopBgmDecksOnly();
    } else if (this.pendingBgmKey) {
      this.pausedBgmSnapshot = {
        key: this.pendingBgmKey,
        buffer: null,
        pausedOffsetSec: 0,
        trimStartOffsetSec: 0,
        trimDurationSec: 0,
      };
      this.pendingBgmKey = null;
    }
  }

  private resumeBgmSnapshot(bgmSnap: PausedBgmSnapshot): void {
    const policyResult = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key: bgmSnap.key,
          deviceMode: this.deviceMode,
          isMuted: this.isMuted,
        })
      )
    );
    if (Result.isFailure(policyResult)) {
      return;
    }

    if (bgmSnap.buffer && bgmSnap.trimDurationSec > 0 && this.ctx && this.bgmGain) {
      if (this.ctx.state !== 'running') {
        const expectedSeq = this.bgmSeq;
        void this.unlockAudio().then((ok) => {
          if (!ok || this.playbackContext.isPaused || this.bgmActive || this.isMuted || expectedSeq !== this.bgmSeq) {
            return;
          }
          this.resumeBgmSnapshot(bgmSnap);
        });
        return;
      }

      if (this.bgmActive || this.activeDecks.size > 0) {
        this.stopBgmDecksOnly();
      }
      this.pendingBgmKey = null;
      this.bgmActive = true;
      this.bgmKey = bgmSnap.key;
      const seq = ++this.bgmSeq;
      this.setAudioParam(this.bgmGain.gain, this.getEffectiveBgmTargetVolume(), this.ctx.currentTime);
      this.startDualDeckLoop(bgmSnap.key, bgmSnap.buffer, this.ctx, seq, bgmSnap.pausedOffsetSec);
      return;
    }

    this.playBGM(bgmSnap.key);
  }

  private resumePlaybackAfterGamePause(): void {
    // 1. BGM resume
    if (this.pausedBgmSnapshot) {
      const bgmSnap = this.pausedBgmSnapshot;
      this.pausedBgmSnapshot = null;
      this.resumeBgmSnapshot(bgmSnap);
    }

    // 2. Voice resume
    if (this.pausedVoiceSnapshot) {
      const voiceSnap = this.pausedVoiceSnapshot;
      this.pausedVoiceSnapshot = null;

      const decisionResult = Effect.runSync(
        Effect.result(
          planVoiceResumeEffect({
            snapshot: voiceSnap,
            currentSeq: this.narrationSeq,
            isMuted: this.isMuted,
            isVoiceEffectivelyMuted: this.isEffectivelyVoiceMuted(voiceSnap.turnKey),
          })
        )
      );
      if (Result.isFailure(decisionResult)) {
        return;
      }

      const decision = decisionResult.success;
      let finished = false;
      const finishVoice = () => {
        if (finished) return;
        finished = true;
        if (this.voiceSafetyTimer) {
          clearTimeout(this.voiceSafetyTimer);
          this.voiceSafetyTimer = null;
        }
        if (voiceSnap.seq !== this.narrationSeq) return;
        const cb = this.activeOnComplete ?? voiceSnap.onComplete ?? null;
        this.activeOnComplete = null;
        this.activeTurnKey = undefined;
        this.activeFinishVoice = null;
        this.activeVoicePlayback = null;
        this.loadingVoicePlayback = null;
        this.activeVoiceIgnorePolicy = false;
        this.stopActiveHtmlAudio();
        this.duckBGM(false);
        cb?.();
      };

      if (decision.action === 'COMPLETE_IMMEDIATELY') {
        finishVoice();
        return;
      }

      const launch = (ctx: AudioContext) => {
        if (voiceSnap.seq !== this.narrationSeq || this.playbackContext.isPaused) return;
        this.duckBGM(true);
        this.activeTurnKey = voiceSnap.turnKey;
        this.activeOnComplete = voiceSnap.onComplete ?? null;
        this.activeFinishVoice = finishVoice;
        this.activeVoiceIgnorePolicy = voiceSnap.ignoreVoicePolicy;
        this.syncVoiceGain(voiceSnap.ignoreVoicePolicy);
        const started = this.startVoiceSourceFromBuffer(
          voiceSnap.buffer,
          voiceSnap.audioKey,
          ctx,
          voiceSnap.seq,
          decision.offsetSec,
          decision.safetyMs,
          finishVoice,
          voiceSnap.turnKey,
          voiceSnap.ignoreVoicePolicy,
          voiceSnap.onComplete
        );
        if (!started) {
          finishVoice();
        }
      };

      const ctx = this.ensureContext();
      if (!ctx || !this.voiceGain) {
        finishVoice();
        return;
      }

      if (ctx.state !== 'running') {
        this.activeTurnKey = voiceSnap.turnKey;
        this.activeOnComplete = voiceSnap.onComplete ?? null;
        this.activeFinishVoice = finishVoice;
        void this.unlockAudio().then((ok) => {
          if (voiceSnap.seq !== this.narrationSeq || this.playbackContext.isPaused) return;
          if (ok && this.voiceGain) {
            launch(ctx);
          } else {
            finishVoice();
          }
        });
        return;
      }

      launch(ctx);
    } else if (this.pendingPausedVoiceLoad) {
      const pending = this.pendingPausedVoiceLoad;
      this.pendingPausedVoiceLoad = null;
      if (pending.seq === this.narrationSeq) {
        this.playPromptAudio(
          pending.prompt,
          pending.fallbackPrompt,
          pending.seq,
          pending.onComplete,
          pending.turnKey,
          pending.ignoreVoicePolicy
        );
      }
    }
  }

  public setPlaybackContext(context: Partial<AudioPlaybackContext>): void {
    const prevPhase = this.playbackContext.phase;
    const prevPaused = this.playbackContext.isPaused;
    const prevAutoUnmute = this.playbackContext.autoUnmuteOnNight;
    const nextPhase = context.phase !== undefined ? context.phase : prevPhase;
    const nextPaused = context.isPaused !== undefined ? context.isPaused : prevPaused;
    const nextAutoUnmute =
      context.autoUnmuteOnNight !== undefined ? context.autoUnmuteOnNight : prevAutoUnmute;
    if (prevPhase === nextPhase && prevPaused === nextPaused && prevAutoUnmute === nextAutoUnmute) {
      return;
    }
    this.playbackContext = {
      phase: nextPhase,
      isPaused: nextPaused,
      autoUnmuteOnNight: nextAutoUnmute,
    };

    // Khi bước vào pha Đêm (từ sảnh, ban ngày hoặc khởi tạo lại), tự động bật lại giọng đọc
    // để quản trò luôn nghe thấy lời gọi từng vai trò (trừ người chơi không phải Host ở chế độ nhiều máy).
    const isEnteringNight =
      (nextPhase === 'NIGHT' || nextPhase === 'FIRST_NIGHT_SETUP') &&
      prevPhase !== 'NIGHT' &&
      prevPhase !== 'FIRST_NIGHT_SETUP';
    if (
      isEnteringNight &&
      this.isVoiceMuted &&
      this.playbackContext.autoUnmuteOnNight !== false
    ) {
      this.isVoiceMuted = false;
      if (!this.isMultiDeviceNonHost) {
        this.persistVoicePrefs();
      }
    }

    if (isEnteringNight || nextPaused) {
      this.stopActiveMemeSounds();
    }

    if (prevPaused !== nextPaused) {
      if (nextPaused) {
        this.pauseActivePlaybackForGamePause();
      } else {
        this.resumePlaybackAfterGamePause();
      }
    }

    this.handleVoicePolicyChanged();
    this.syncSingleDeviceNightKeepAlive();
  }

  private stopSingleDeviceNightKeepAlive(): void {
    if (this.keepAliveSource) {
      try {
        this.keepAliveSource.stop();
        this.keepAliveSource.disconnect();
      } catch {
        // ignore
      }
      this.keepAliveSource = null;
    }
    if (this.keepAliveGain) {
      try {
        this.keepAliveGain.disconnect();
      } catch {
        // ignore
      }
      this.keepAliveGain = null;
    }
  }

  private syncSingleDeviceNightKeepAlive(): void {
    if (typeof window === 'undefined') return;
    const isNightPhase =
      this.playbackContext.phase === 'NIGHT' || this.playbackContext.phase === 'FIRST_NIGHT_SETUP';
    const shouldKeepAlive =
      this.deviceMode === 'SINGLE_DEVICE' &&
      isNightPhase &&
      !this.playbackContext.isPaused &&
      !this.isMuted &&
      this.ctx?.state === 'running';

    if (!shouldKeepAlive) {
      this.stopSingleDeviceNightKeepAlive();
      return;
    }

    if (this.keepAliveSource) return;

    const ctx = this.ctx;
    if (!ctx || typeof ctx.createBuffer !== 'function' || typeof ctx.createBufferSource !== 'function') {
      return;
    }

    try {
      const sampleRate = Math.max(8000, ctx.sampleRate || 44100);
      const buffer = ctx.createBuffer(1, sampleRate, sampleRate);
      const data = buffer.getChannelData(0);
      // Tín hiệu cực nhỏ (-100 dB) đủ giữ DAC Bluetooth/iOS hoạt động liên tục mà hoàn toàn không nghe thấy
      for (let i = 0; i < data.length; i += 1) {
        data[i] = 1e-5;
      }

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.loop = true;

      const output = this.masterGain ?? ctx.destination;
      if (typeof ctx.createGain === 'function') {
        const gain = ctx.createGain();
        this.setAudioParam(gain.gain, 1, ctx.currentTime);
        source.connect(gain);
        gain.connect(output);
        this.keepAliveGain = gain;
      } else {
        source.connect(output);
      }

      source.start(0);
      this.keepAliveSource = source;
    } catch {
      this.stopSingleDeviceNightKeepAlive();
    }
  }

  /**
   * Trả về thời gian (ms) còn lại của giọng Quản trò đang phát hoặc đang nạp để tránh cắt ngang câu.
   */
  public getActiveVoiceRemainingMs(): number {
    if (this.playbackContext.isPaused || this.isMuted) {
      return 0;
    }

    if (this.activeVoicePlayback) {
      const active = this.activeVoicePlayback;
      if (!active.ignoreVoicePolicy && this.isEffectivelyVoiceMuted(active.turnKey)) {
        return 0;
      }
      const wallElapsedSec = Math.max(0, (Date.now() - active.startedAtWallMs) / 1000);
      const ctxElapsedSec =
        this.ctx && typeof this.ctx.currentTime === 'number'
          ? Math.max(0, this.ctx.currentTime - active.startedAtCtxTime)
          : wallElapsedSec;
      const elapsedSec = Math.max(ctxElapsedSec, wallElapsedSec);
      const remainingSec = Math.max(0, active.durationSec - active.startOffsetSec - elapsedSec);
      return Math.ceil(remainingSec * 1000);
    }

    if (this.activeHtmlAudio && !this.activeHtmlAudio.paused && !this.activeHtmlAudio.ended) {
      const duration = this.activeHtmlAudio.duration;
      const currentTime = this.activeHtmlAudio.currentTime || 0;
      if (Number.isFinite(duration) && duration > currentTime) {
        return Math.ceil((duration - currentTime) * 1000);
      }
      return 2000;
    }

    if (this.loadingVoicePlayback) {
      const loading = this.loadingVoicePlayback;
      if (!loading.ignoreVoicePolicy && this.isEffectivelyVoiceMuted(loading.turnKey)) {
        return 0;
      }
      const expectedMs = loading.prompt.durationMs ?? 5000;
      const elapsedLoadMs = Math.max(0, Date.now() - (loading.startedAtMs ?? Date.now()));
      return Math.min(12000, Math.max(1500, expectedMs - elapsedLoadMs));
    }

    return 0;
  }

  public isVoicePlaying(): boolean {
    return this.getActiveVoiceRemainingMs() > 0;
  }

  public setDeviceMode(mode: AudioDeviceMode): void {
    this.deviceMode = mode;
    const resolution = resolveBgmOnDeviceModeChange(this.bgmKey, this.pendingBgmKey, mode);
    if (resolution.stopActiveBgm) {
      this.stopBGM(300);
    }
    if (resolution.clearPendingBgm) {
      this.pendingBgmKey = null;
    }
    if (mode === 'SINGLE_DEVICE' && this.pausedBgmSnapshot?.key === 'bgm_night') {
      this.pausedBgmSnapshot = null;
    }
    this.syncSingleDeviceNightKeepAlive();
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
    if (this.bgmGain && this.ctx) {
      this.setAudioParam(this.bgmGain.gain, this.getEffectiveBgmTargetVolume(), this.ctx.currentTime);
    }
  }

  public getVoiceVolume(): number {
    return this.voiceVolume;
  }

  public setVoiceVolume(volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    this.voiceVolume = clamped;
    this.voiceAmplifierPercent = Math.round(clamped * 100);
    this.syncVoiceGain();
    this.notifyAmplifierListeners();
  }

  private playSynthChime(startFreq: number, endFreq: number, rampSec: number, durationSec: number): void {
    if (this.deviceMode === 'SINGLE_DEVICE' || this.isMuted || typeof window === 'undefined') return;

    try {
      const ctx = this.ensureContext();
      if (!ctx) return;
      const state = ctx.state as string | undefined;
      if (state === 'suspended' || state === 'interrupted' || state === 'closed') return;

      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(startFreq, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(endFreq, ctx.currentTime + rampSec);

      gain.gain.setValueAtTime(0.001, ctx.currentTime);
      gain.gain.linearRampToValueAtTime(0.2, ctx.currentTime + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + durationSec);

      osc.connect(gain);
      gain.connect(this.masterGain ?? ctx.destination);

      osc.start();
      osc.stop(ctx.currentTime + durationSec);
    } catch {
      // ignore web audio errors
    }
  }

  /**
   * Phát tiếng chuông transition chime chuyển lượt bằng Web Audio oscillator.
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
      const ctx = this.ensureContext();
      if (!ctx) {
        return Promise.resolve();
      }
      const state = ctx.state as string | undefined;
      if (state === 'suspended' || state === 'interrupted' || state === 'closed') {
        return Promise.resolve();
      }

      const now = ctx.currentTime;
      const outputNode = this.masterGain ?? ctx.destination;

      const scheduleNote = (freq: number, startOffsetSec: number, durationSec: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffsetSec);

        gain.gain.setValueAtTime(0.001, now + startOffsetSec);
        gain.gain.linearRampToValueAtTime(peakGain, now + startOffsetSec + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffsetSec + durationSec);

        osc.connect(gain);
        gain.connect(outputNode);
        osc.start(now + startOffsetSec);
        osc.stop(now + startOffsetSec + durationSec);
      };

      // Hai nốt mềm C5 -> G5
      scheduleNote(523.25, 0, 0.24, 0.14);
      scheduleNote(783.99, 0.14, 0.34, 0.12);

      return new Promise((resolve) => {
        setTimeout(resolve, 480);
      });
    } catch {
      return Promise.resolve();
    }
  }

  private async fetchDecodedAudioBytes(
    audioKey: string
  ): Promise<{ readonly ok: true; readonly bytes: ArrayBuffer } | { readonly ok: false; readonly error: AudioFetchError | AudioDecodeError }> {
    const cachedBytes = this.getCachedDecodedBytes(audioKey);
    if (cachedBytes) {
      return { ok: true, bytes: cachedBytes };
    }

    const entry = AUDIO_MANIFEST[audioKey];
    if (!entry) {
      return {
        ok: false,
        error: new AudioFetchError({
          audioKey,
          message: `Audio manifest entry not found for "${audioKey}".`,
        }),
      };
    }

    if (typeof fetch !== 'function') {
      return {
        ok: false,
        error: new AudioFetchError({
          audioKey,
          message: 'Fetch API unavailable in this environment.',
        }),
      };
    }

    let lastFetchError: AudioFetchError | null = null;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const controller = typeof AbortController === 'function' ? new AbortController() : null;
      const timeoutId = controller ? setTimeout(() => controller.abort(), 8000) : null;
      try {
        const response = await fetch(entry.path, {
          ...(controller ? { signal: controller.signal } : {}),
        });

        if (!response.ok) {
          lastFetchError = new AudioFetchError({
            audioKey,
            status: response.status,
            message: `HTTP ${response.status} while fetching audio "${audioKey}".`,
          });
          if (response.status >= 500 && attempt === 0) {
            continue;
          }
          return { ok: false, error: lastFetchError };
        }

        const packed = await response.arrayBuffer();
        try {
          const decoded = decodePackedAudio(packed, entry.seed);
          this.setCachedDecodedBytes(audioKey, decoded);
          return { ok: true, bytes: decoded };
        } catch (decodeCause) {
          return {
            ok: false,
            error: new AudioDecodeError({
              audioKey,
              message: `Failed to unpack packed audio "${audioKey}".`,
              cause: decodeCause,
            }),
          };
        }
      } catch (err) {
        lastFetchError = new AudioFetchError({
          audioKey,
          message: err instanceof Error ? err.message : `Network error fetching "${audioKey}".`,
          cause: err,
        });
        if (attempt === 0) {
          continue;
        }
      } finally {
        if (timeoutId !== null) {
          clearTimeout(timeoutId);
        }
      }
    }

    return {
      ok: false,
      error:
        lastFetchError ??
        new AudioFetchError({
          audioKey,
          message: `Failed to fetch audio "${audioKey}".`,
        }),
    };
  }

  private getCachedDecodedBytes(audioKey: string): ArrayBuffer | undefined {
    const cached = this.decodedBytesCache.get(audioKey);
    if (cached !== undefined) {
      this.decodedBytesCache.delete(audioKey);
      this.decodedBytesCache.set(audioKey, cached);
    }
    return cached;
  }

  private setCachedDecodedBytes(audioKey: string, bytes: ArrayBuffer): void {
    if (audioKey === 'bgm_lobby' || audioKey === 'bgm_night') {
      this.decodedBytesCache.delete(audioKey);
      return;
    }
    if (this.decodedBytesCache.has(audioKey)) {
      this.decodedBytesCache.delete(audioKey);
    }
    this.decodedBytesCache.set(audioKey, bytes);
    while (this.decodedBytesCache.size > AudioController.MAX_DECODED_BYTES_CACHE_ENTRIES) {
      const oldestKey = this.decodedBytesCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.decodedBytesCache.delete(oldestKey);
    }
  }

  private getCachedBuffer(audioKey: string): AudioBuffer | undefined {
    const cached = this.bufferCache.get(audioKey);
    if (cached !== undefined) {
      this.bufferCache.delete(audioKey);
      this.bufferCache.set(audioKey, cached);
    }
    return cached;
  }

  private setCachedBuffer(audioKey: string, buffer: AudioBuffer): void {
    if (this.bufferCache.has(audioKey)) {
      this.bufferCache.delete(audioKey);
    }
    this.bufferCache.set(audioKey, buffer);
    while (this.bufferCache.size > AudioController.MAX_BUFFER_CACHE_ENTRIES) {
      let evictKey: string | undefined;
      for (const candidate of this.bufferCache.keys()) {
        if (candidate !== this.bgmKey) {
          evictKey = candidate;
          break;
        }
      }
      if (evictKey === undefined) break;
      this.bufferCache.delete(evictKey);
    }
  }

  private getCachedNormalizationGain(audioKey: string): number | undefined {
    const cached = this.bufferNormalizationGainCache.get(audioKey);
    if (cached !== undefined) {
      this.bufferNormalizationGainCache.delete(audioKey);
      this.bufferNormalizationGainCache.set(audioKey, cached);
    }
    return cached;
  }

  private setCachedNormalizationGain(audioKey: string, gain: number): void {
    if (this.bufferNormalizationGainCache.has(audioKey)) {
      this.bufferNormalizationGainCache.delete(audioKey);
    }
    this.bufferNormalizationGainCache.set(audioKey, gain);
    while (this.bufferNormalizationGainCache.size > AudioController.MAX_BUFFER_CACHE_ENTRIES) {
      const oldestKey = this.bufferNormalizationGainCache.keys().next().value;
      if (oldestKey === undefined) break;
      this.bufferNormalizationGainCache.delete(oldestKey);
    }
  }

  private async loadAudioBuffer(audioKey: string, ctx: AudioContext): Promise<AudioBuffer | null> {
    const cached = this.getCachedBuffer(audioKey);
    if (cached) return cached;

    if (typeof ctx.decodeAudioData !== 'function') return null;

    const bytesResult = await this.fetchDecodedAudioBytes(audioKey);
    if (!bytesResult.ok) return null;

    try {
      const audioBuffer = await decodeAudioDataCompat(ctx, bytesResult.bytes);
      this.setCachedBuffer(audioKey, audioBuffer);
      return audioBuffer;
    } catch {
      return null;
    }
  }

  private stopActiveHtmlAudio(): void {
    const audioEl = this.activeHtmlAudio;
    const objectUrl = this.activeHtmlAudioUrl;
    this.activeHtmlAudio = null;
    this.activeHtmlAudioUrl = null;

    if (audioEl) {
      try {
        audioEl.onended = null;
        audioEl.onerror = null;
        audioEl.pause();
        audioEl.removeAttribute?.('src');
        audioEl.load?.();
      } catch {
        // ignore HTMLAudio cleanup errors
      }
    }

    if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      try {
        URL.revokeObjectURL(objectUrl);
      } catch {
        // ignore revokeObjectURL errors
      }
    }
  }

  private async playHtmlAudioFallback(
    _audioKey: string,
    mp3Bytes: ArrayBuffer,
    seq: number,
    safetyMs: number,
    finishVoice: () => void
  ): Promise<boolean> {
    if (
      typeof Audio !== 'function' ||
      typeof Blob !== 'function' ||
      typeof URL === 'undefined' ||
      typeof URL.createObjectURL !== 'function'
    ) {
      return false;
    }

    let objectUrl: string | null = null;
    try {
      const blob = new Blob([mp3Bytes], { type: 'audio/mpeg' });
      objectUrl = URL.createObjectURL(blob);
      const audioEl = new Audio(objectUrl);
      (audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
      audioEl.setAttribute?.('playsinline', '');
      audioEl.setAttribute?.('webkit-playsinline', '');
      audioEl.volume = Math.min(1, Math.max(0.1, this.voiceVolume || 1));

      this.stopActiveHtmlAudio();
      this.activeHtmlAudio = audioEl;
      this.activeHtmlAudioUrl = objectUrl;

      let playbackStarted = false;

      audioEl.onended = () => {
        if (this.activeHtmlAudio === audioEl) {
          this.stopActiveHtmlAudio();
        }
        if (playbackStarted) {
          finishVoice();
        }
      };
      audioEl.onerror = () => {
        if (this.activeHtmlAudio === audioEl) {
          this.stopActiveHtmlAudio();
        }
        if (playbackStarted) {
          finishVoice();
        }
      };

      await audioEl.play();
      if (seq !== this.narrationSeq) {
        if (this.activeHtmlAudio === audioEl) {
          this.stopActiveHtmlAudio();
        }
        return false;
      }

      playbackStarted = true;

      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
      }
      this.voiceSafetyTimer = setTimeout(finishVoice, safetyMs);
      return true;
    } catch {
      if (this.activeHtmlAudioUrl === objectUrl) {
        this.stopActiveHtmlAudio();
      } else if (objectUrl && typeof URL.revokeObjectURL === 'function') {
        try {
          URL.revokeObjectURL(objectUrl);
        } catch {
          // ignore
        }
      }
      return false;
    }
  }

  private playSpeakerTestSynthChime(ctx: AudioContext, onComplete?: () => void): boolean {
    if (ctx.state !== 'running' || this.isMuted || typeof ctx.createOscillator !== 'function') {
      return false;
    }

    try {
      const now = ctx.currentTime;
      const outputNode = this.masterGain ?? ctx.destination;

      const scheduleNote = (freq: number, startOffsetSec: number, durationSec: number, peakGain: number) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + startOffsetSec);

        gain.gain.setValueAtTime(0.001, now + startOffsetSec);
        gain.gain.linearRampToValueAtTime(peakGain, now + startOffsetSec + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + startOffsetSec + durationSec);

        osc.connect(gain);
        gain.connect(outputNode);
        osc.start(now + startOffsetSec);
        osc.stop(now + startOffsetSec + durationSec);
      };

      scheduleNote(523.25, 0, 0.24, 0.18);
      scheduleNote(783.99, 0.16, 0.36, 0.16);

      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
      }
      this.voiceSafetyTimer = setTimeout(() => {
        onComplete?.();
      }, 600);
      return true;
    } catch {
      return false;
    }
  }

  private getClipNormalizationGain(audioKey: string, buffer: AudioBuffer): number {
    const cached = this.getCachedNormalizationGain(audioKey);
    if (cached !== undefined) {
      return cached;
    }

    if (typeof buffer.getChannelData !== 'function' || !buffer.numberOfChannels) {
      this.setCachedNormalizationGain(audioKey, 1);
      return 1;
    }

    try {
      const channels: Float32Array[] = [];
      const chCount = Math.min(2, buffer.numberOfChannels);
      for (let ch = 0; ch < chCount; ch += 1) {
        const data = buffer.getChannelData(ch);
        if (data && data.length > 0) {
          channels.push(data);
        }
      }
      if (channels.length === 0) {
        this.setCachedNormalizationGain(audioKey, 1);
        return 1;
      }

      const analysis = Effect.runSync(computeBufferLoudnessGainEffect({ channels }));
      this.setCachedNormalizationGain(audioKey, analysis.normalizationGain);
      return analysis.normalizationGain;
    } catch {
      this.setCachedNormalizationGain(audioKey, 1);
      return 1;
    }
  }

  private stopCurrentVoice(): void {
    if (this.currentVoiceSource) {
      try {
        this.currentVoiceSource.onended = null;
        this.currentVoiceSource.stop();
        this.currentVoiceSource.disconnect();
      } catch {
        // ignore
      }
      this.currentVoiceSource = null;
    }
    if (this.currentVoiceClipGain) {
      try {
        this.currentVoiceClipGain.disconnect();
      } catch {
        // ignore
      }
      this.currentVoiceClipGain = null;
    }
  }

  private startVoiceSourceFromBuffer(
    buffer: AudioBuffer,
    audioKey: string,
    ctx: AudioContext,
    seq: number,
    offsetSec: number,
    safetyMs: number,
    finishVoice: () => void,
    turnKey?: string,
    ignoreVoicePolicy = false,
    onComplete?: () => void,
    startAtCtxTime?: number,
  ): boolean {
    if (!this.voiceGain || seq !== this.narrationSeq) {
      return false;
    }

    let clipGain: GainNode | null = null;
    try {
      this.stopCurrentVoice();

      const source = ctx.createBufferSource();
      source.buffer = buffer;

      const clipNormGain = this.getClipNormalizationGain(audioKey, buffer);
      if (clipNormGain !== 1 && typeof ctx.createGain === 'function') {
        try {
          clipGain = ctx.createGain();
          this.setAudioParam(clipGain.gain, clipNormGain, ctx.currentTime);
          source.connect(clipGain);
          clipGain.connect(this.voiceGain);
        } catch {
          clipGain = null;
          source.connect(this.voiceGain);
        }
      } else {
        source.connect(this.voiceGain);
      }

      this.currentVoiceSource = source;
      this.currentVoiceClipGain = clipGain;
      this.loadingVoicePlayback = null;
      this.activeFinishVoice = finishVoice;
      this.activeVoicePlayback = {
        seq,
        audioKey,
        buffer,
        startOffsetSec: offsetSec,
        startedAtCtxTime: ctx.currentTime,
        startedAtWallMs: Date.now(),
        durationSec: Math.max(0, buffer.duration || 0),
        turnKey,
        ignoreVoicePolicy,
        onComplete,
      };

      source.onended = () => {
        if (this.currentVoiceSource === source) {
          this.currentVoiceSource = null;
        }
        if (this.currentVoiceClipGain === clipGain) {
          this.currentVoiceClipGain = null;
        }
        if (this.activeVoicePlayback?.seq === seq) {
          this.activeVoicePlayback = null;
        }
        try {
          source.disconnect();
        } catch {
          // ignore
        }
        if (clipGain) {
          try {
            clipGain.disconnect();
          } catch {
            // ignore
          }
        }
        finishVoice();
      };

      const scheduledWhen =
        startAtCtxTime !== undefined && startAtCtxTime > ctx.currentTime ? startAtCtxTime : 0;
      if (offsetSec > 0) {
        source.start(scheduledWhen, offsetSec);
      } else {
        source.start(scheduledWhen);
      }

      const scheduledDelayMs =
        scheduledWhen > ctx.currentTime
          ? Math.ceil((scheduledWhen - ctx.currentTime) * 1000)
          : 0;
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
      }
      this.voiceSafetyTimer = setTimeout(finishVoice, safetyMs + scheduledDelayMs);
      return true;
    } catch {
      this.currentVoiceSource = null;
      if (this.currentVoiceClipGain === clipGain) {
        this.currentVoiceClipGain = null;
      }
      if (clipGain) {
        try {
          clipGain.disconnect();
        } catch {
          // ignore
        }
      }
      if (this.activeVoicePlayback?.seq === seq) {
        this.activeVoicePlayback = null;
      }
      this.setAudioStatus('blocked');
      return false;
    }
  }

  private async playVoiceBuffer(
    audioKey: string,
    ctx: AudioContext,
    seq: number,
    onEnd: () => void,
    ignoreVoicePolicy = false,
    safetyMsFallback = 8000,
    targetLocalMs?: number,
  ): Promise<boolean> {
    const buffer = await this.loadAudioBuffer(audioKey, ctx);
    if (!buffer || seq !== this.narrationSeq || !this.voiceGain) {
      return false;
    }

    if (this.playbackContext.isPaused && !ignoreVoicePolicy) {
      const durationSec = Math.max(0, buffer.duration || 0);
      this.pausedVoiceSnapshot = {
        seq,
        audioKey,
        buffer,
        pausedOffsetSec: 0,
        remainingSec: durationSec,
        turnKey: this.activeTurnKey,
        ignoreVoicePolicy,
        onComplete: this.activeOnComplete ?? undefined,
      };
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
      this.loadingVoicePlayback = null;
      this.pendingPausedVoiceLoad = null;
      return true;
    }

    const voiceBlocked = ignoreVoicePolicy
      ? this.isMuted
      : this.isEffectivelyVoiceMuted(this.activeTurnKey);
    if (voiceBlocked) {
      return false;
    }

    let offsetSec = 0;
    let startAtCtxTime: number | undefined;
    if (targetLocalMs !== undefined && Number.isFinite(targetLocalMs)) {
      const deltaSec = (targetLocalMs - Date.now()) / 1000;
      if (deltaSec > 0) {
        startAtCtxTime = ctx.currentTime + deltaSec;
      } else if (deltaSec > -1.5) {
        offsetSec = Math.min(Math.abs(deltaSec), Math.max(0, (buffer.duration || 0) - 0.1));
      } else {
        offsetSec = 0;
      }
    }

    const durationMs = Math.ceil(Math.max(0, (buffer.duration || 0) - offsetSec) * 1000);
    const safetyMs = durationMs > 0 ? Math.max(4000, durationMs + 2000) : safetyMsFallback;
    return this.startVoiceSourceFromBuffer(
      buffer,
      audioKey,
      ctx,
      seq,
      offsetSec,
      safetyMs,
      onEnd,
      this.activeTurnKey,
      ignoreVoicePolicy,
      this.activeOnComplete ?? undefined,
      startAtCtxTime,
    );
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

    const seq = this.resetVoicePlayback();

    const announcementText = categoryLabelVi
      ? `${categoryLabelVi}: ${titleVi}.`
      : `${titleVi}.`;
    this.setSubtitle(announcementText);

    if (this.isMuted) {
      this.duckBGM(false);
      onEnded?.();
      return;
    }

    const voiceMutedForLunar = this.isEffectivelyVoiceMuted('day_lunar_event');

    void this.playLunarChime().then(() => {
      if (seq !== this.narrationSeq) return;

      const ctx = this.ensureContext();
      if (voiceMutedForLunar || this.isEffectivelyVoiceMuted('day_lunar_event') || !ctx || !this.voiceGain) {
        this.duckBGM(false);
        onEnded?.();
        return;
      }

      this.duckBGM(true);
      this.activeTurnKey = 'day_lunar_event';
      this.activeOnComplete = onEnded ?? null;

      let finished = false;
      const finishVoice = () => {
        if (finished) return;
        finished = true;
        if (this.voiceSafetyTimer) {
          clearTimeout(this.voiceSafetyTimer);
          this.voiceSafetyTimer = null;
        }
        if (seq !== this.narrationSeq) return;
        const cb = this.activeOnComplete;
        this.activeOnComplete = null;
        this.activeTurnKey = undefined;
        this.duckBGM(false);
        cb?.();
      };

      const lunarSafetyMs = Math.max(
        4000,
        (NARRATION_PROMPTS.day_lunar_event?.durationMs ?? 10100) + 2000
      );
      this.voiceSafetyTimer = setTimeout(finishVoice, lunarSafetyMs);

      void (async () => {
        try {
          const played = await this.playVoiceBuffer('day_lunar_event', ctx, seq, finishVoice);
          if (!played && seq === this.narrationSeq) {
            finishVoice();
          }
        } catch {
          finishVoice();
        }
      })();
    });
  }

  /**
   * Đã tắt Web Speech API TTS để tránh giọng đọc máy khi thiếu file audio.
   * Giữ method rỗng an toàn để tương thích các caller cũ.
   */
  public speakTTS(_text: string, onEnd?: () => void, _durationMs?: number): void {
    onEnd?.();
  }

  /**
   * Cắt bỏ khoảng lặng đệm ở đầu và cuối file MP3 (< 0.002) để vòng lặp Dual-Deck liền mạch.
   */
  public trimBufferSilence(
    buffer: AudioBuffer,
    _ctx?: AudioContext,
  ): { startOffset: number; duration: number } {
    const threshold = 0.002;
    const { length, sampleRate, numberOfChannels } = buffer;
    const fallbackDuration = Math.max(0, buffer.duration || 0);

    if (length <= 0 || sampleRate <= 0 || numberOfChannels <= 0) {
      return { startOffset: 0, duration: fallbackDuration };
    }

    const channels: Float32Array[] = [];
    for (let c = 0; c < numberOfChannels; c += 1) {
      if (typeof buffer.getChannelData === 'function') {
        channels.push(buffer.getChannelData(c));
      }
    }
    if (channels.length === 0) {
      return { startOffset: 0, duration: fallbackDuration };
    }

    let firstNonSilent = 0;
    while (firstNonSilent < length) {
      let hasSignal = false;
      for (let c = 0; c < channels.length; c += 1) {
        if (Math.abs(channels[c][firstNonSilent]) >= threshold) {
          hasSignal = true;
          break;
        }
      }
      if (hasSignal) break;
      firstNonSilent += 1;
    }

    if (firstNonSilent >= length) {
      return { startOffset: 0, duration: fallbackDuration };
    }

    let lastNonSilent = length - 1;
    while (lastNonSilent > firstNonSilent) {
      let hasSignal = false;
      for (let c = 0; c < channels.length; c += 1) {
        if (Math.abs(channels[c][lastNonSilent]) >= threshold) {
          hasSignal = true;
          break;
        }
      }
      if (hasSignal) break;
      lastNonSilent -= 1;
    }

    const startOffset = firstNonSilent / sampleRate;
    const endOffset = (lastNonSilent + 1) / sampleRate;
    const trimmedDuration = endOffset - startOffset;
    return {
      startOffset,
      duration: trimmedDuration > 0 ? trimmedDuration : fallbackDuration,
    };
  }

  private cleanupDeck(deck: BgmDeck): void {
    this.activeDecks.delete(deck);
    this.fadingDecks.delete(deck);
    try {
      deck.source.onended = null;
      deck.source.stop();
    } catch {
      // ignore if already stopped or never started
    }
    try {
      deck.source.disconnect();
    } catch {
      // ignore
    }
    try {
      deck.gain.disconnect();
    } catch {
      // ignore
    }
  }

  private setDeckGainImmediate(deck: BgmDeck, value: number, when: number): void {
    try {
      deck.gain.gain.cancelScheduledValues?.(when);
      deck.gain.gain.setValueAtTime(value, when);
    } catch {
      try {
        deck.gain.gain.value = value;
      } catch {
        // ignore
      }
    }
  }

  private fadeDeckGain(
    deck: BgmDeck,
    from: number,
    to: number,
    startTime: number,
    durationSec: number,
  ): void {
    try {
      deck.gain.gain.cancelScheduledValues?.(startTime);
      deck.gain.gain.setValueAtTime(from, startTime);
      if (durationSec > 0 && typeof deck.gain.gain.linearRampToValueAtTime === 'function') {
        deck.gain.gain.linearRampToValueAtTime(to, startTime + durationSec);
      } else {
        deck.gain.gain.setValueAtTime(to, startTime + Math.max(0, durationSec));
      }
    } catch {
      try {
        deck.gain.gain.value = to;
      } catch {
        // ignore
      }
    }
  }

  private startDualDeckLoop(
    key: BgmKey,
    buffer: AudioBuffer,
    ctx: AudioContext,
    seq: number,
    initialResumeOffsetSec = 0,
  ): void {
    if (!this.bgmActive || seq !== this.bgmSeq || this.bgmKey !== key || this.isMuted || !this.bgmGain) {
      return;
    }

    const { startOffset, duration: trimDur } = this.trimBufferSilence(buffer, ctx);
    if (trimDur <= 0) {
      this.bgmActive = false;
      this.bgmKey = null;
      this.activeBgmPlayback = null;
      return;
    }

    const crossfadeSec = Math.min(2.0, trimDur * 0.25);

    const spawnDeck = (
      startAt: number,
      fadeInSec: number,
      outgoingDeck: BgmDeck | null,
      scheduledCtxTime: number,
      deckRelativeOffsetSec = 0,
    ) => {
      if (!this.bgmActive || seq !== this.bgmSeq || this.bgmKey !== key || this.isMuted || !this.bgmGain) {
        return;
      }

      try {
        const clampedRelative = Math.max(0, Math.min(Math.max(0, trimDur - 0.05), deckRelativeOffsetSec));
        const playOffset = startOffset + clampedRelative;
        const playDur = Math.max(0.05, trimDur - clampedRelative);

        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        source.buffer = buffer;
        source.loop = false;
        source.connect(gain);
        gain.connect(this.bgmGain);

        const deck: BgmDeck = { source, gain };
        this.activeDecks.add(deck);

        source.onended = () => {
          this.cleanupDeck(deck);
        };

        if (outgoingDeck && crossfadeSec > 0) {
          this.fadeDeckGain(outgoingDeck, 1, 0, startAt, crossfadeSec);
          this.fadeDeckGain(deck, 0, 1, startAt, fadeInSec);
        } else if (fadeInSec > 0) {
          this.fadeDeckGain(deck, 0, 1, startAt, fadeInSec);
        } else {
          this.setDeckGainImmediate(deck, 1, startAt);
        }

        source.start(startAt, playOffset, playDur);
        this.activeBgmPlayback = {
          key,
          buffer,
          trimStartOffsetSec: startOffset,
          trimDurationSec: trimDur,
          deckStartOffsetSec: playOffset,
          deckStartedAtCtxTime: startAt,
          deckStartedAtWallMs: Date.now(),
        };

        const deckCrossfade = Math.min(crossfadeSec, playDur * 0.25);
        const nextStartTarget = startAt + playDur - deckCrossfade;
        const remainingSec = Math.max(0, startAt + playDur - ctx.currentTime);
        const lookaheadSec = Math.min(0.15, Math.max(0, (remainingSec - deckCrossfade) * 0.25));
        const delayMs = Math.max(20, (remainingSec - deckCrossfade - lookaheadSec) * 1000);

        if (this.bgmTimer) {
          clearTimeout(this.bgmTimer);
          this.bgmTimer = null;
        }

        this.bgmTimer = setTimeout(() => {
          this.bgmTimer = null;
          if (!this.bgmActive || seq !== this.bgmSeq || this.bgmKey !== key || this.isMuted || !this.bgmGain) {
            return;
          }
          const now = ctx.currentTime;
          const clockAdvanced = now > scheduledCtxTime;
          const nextStartAt = clockAdvanced ? Math.max(now, nextStartTarget) : now;
          spawnDeck(nextStartAt, crossfadeSec, deck, now, 0);
        }, delayMs);
      } catch {
        this.stopBGM(0);
        this.setAudioStatus('blocked');
      }
    };

    const now = ctx.currentTime;
    const clampedInitial = initialResumeOffsetSec > 0
      ? Math.max(0, Math.min(Math.max(0, trimDur - 0.05), initialResumeOffsetSec))
      : 0;
    const initialFadeIn = clampedInitial > 0 ? Math.min(0.2, crossfadeSec) : Math.min(0.3, crossfadeSec);
    spawnDeck(now, initialFadeIn, null, now, clampedInitial);
  }

  /**
   * Phát nhạc nền bằng bộ điều phối Dual-Deck Crossfade liền mạch.
   */
  public playBGM(key: BgmKey): void {
    if (typeof window === 'undefined') return;

    const policyResult = Effect.runSync(
      Effect.result(
        evaluateBgmPolicyEffect({
          key,
          deviceMode: this.deviceMode,
          isMuted: this.isMuted,
        })
      )
    );
    if (Result.isFailure(policyResult)) {
      if (policyResult.failure.reason === 'SINGLE_DEVICE_NIGHT_PRIVACY') {
        if (this.bgmActive && this.bgmKey === 'bgm_night') {
          this.stopBGM(0);
        }
        if (this.pendingBgmKey === 'bgm_night') {
          this.pendingBgmKey = null;
        }
        if (this.pausedBgmSnapshot?.key === 'bgm_night') {
          this.pausedBgmSnapshot = null;
        }
        return;
      }
      if (this.bgmActive) {
        this.stopBGM(0);
      }
      this.pendingBgmKey = key;
      return;
    }

    if (this.playbackContext.isPaused) {
      this.pausedBgmSnapshot = {
        key,
        buffer: null,
        pausedOffsetSec: 0,
        trimStartOffsetSec: 0,
        trimDurationSec: 0,
      };
      return;
    }

    if (this.bgmActive && this.bgmKey === key) return;

    const ctx = this.ensureContext();
    if (!ctx || !this.bgmGain) {
      this.pendingBgmKey = key;
      return;
    }

    if (ctx.state === 'suspended' || (ctx.state as string) === 'interrupted') {
      if (this.bgmActive) {
        this.stopBGM(300);
      }
      this.pendingBgmKey = key;
      return;
    }

    if (this.bgmActive || this.activeDecks.size > 0) {
      this.stopBGM(500);
    }

    this.pendingBgmKey = null;
    this.pausedBgmSnapshot = null;
    this.bgmActive = true;
    this.bgmKey = key;
    const otherBgmKey: BgmKey = key === 'bgm_lobby' ? 'bgm_night' : 'bgm_lobby';
    this.bufferCache.delete(otherBgmKey);
    this.bufferNormalizationGainCache.delete(otherBgmKey);
    const seq = ++this.bgmSeq;

    this.setAudioParam(this.bgmGain.gain, this.getEffectiveBgmTargetVolume(), ctx.currentTime);

    void this.loadAudioBuffer(key, ctx).then((buffer) => {
      if (
        !buffer ||
        !this.bgmActive ||
        seq !== this.bgmSeq ||
        this.bgmKey !== key ||
        this.isMuted ||
        !this.bgmGain
      ) {
        if (!buffer && seq === this.bgmSeq) {
          this.bgmActive = false;
          this.bgmKey = null;
        }
        return;
      }

      if (this.playbackContext.isPaused) {
        const { startOffset, duration: trimDur } = this.trimBufferSilence(buffer, ctx);
        this.pausedBgmSnapshot = {
          key,
          buffer,
          pausedOffsetSec: 0,
          trimStartOffsetSec: startOffset,
          trimDurationSec: trimDur,
        };
        this.stopBgmDecksOnly();
        return;
      }

      this.startDualDeckLoop(key, buffer, ctx, seq, 0);
    });
  }

  /**
   * Bắt đầu phát BGM sảnh chờ (Lobby).
   */
  public playLobbyBGM(): void {
    this.playBGM('bgm_lobby');
  }

  /**
   * Bắt đầu phát BGM ban đêm với âm lượng 20%, lặp lại.
   */
  public playNightBGM(): void {
    if (this.isMultiDeviceNonHost && this.isVoiceMuted) {
      if (this.bgmActive && this.bgmKey === 'bgm_night') {
        this.stopBGM(0);
      }
      if (this.pendingBgmKey === 'bgm_night') {
        this.pendingBgmKey = null;
      }
      return;
    }
    this.playBGM('bgm_night');
  }

  /**
   * Dừng nhạc nền (có fade-out mượt nếu fadeOutMs > 0).
   */
  public stopBGM(fadeOutMs = 500): void {
    this.bgmActive = false;
    this.bgmKey = null;
    this.pendingBgmKey = null;
    this.activeBgmPlayback = null;
    this.pausedBgmSnapshot = null;
    this.bgmSeq += 1;

    if (this.bgmTimer) {
      clearTimeout(this.bgmTimer);
      this.bgmTimer = null;
    }

    if (fadeOutMs <= 0 || !this.ctx) {
      if (this.bgmFadeOutTimer) {
        clearTimeout(this.bgmFadeOutTimer);
        this.bgmFadeOutTimer = null;
      }
      for (const deck of Array.from(this.activeDecks)) {
        this.cleanupDeck(deck);
      }
      for (const deck of Array.from(this.fadingDecks)) {
        this.cleanupDeck(deck);
      }
    } else if (this.activeDecks.size > 0) {
      const now = this.ctx.currentTime;
      const fadeSec = fadeOutMs / 1000;
      const decksToFade = Array.from(this.activeDecks);
      this.activeDecks.clear();

      for (const deck of decksToFade) {
        const currentVal = typeof deck.gain.gain.value === 'number' ? deck.gain.gain.value : 1;
        this.fadingDecks.add(deck);
        this.fadeDeckGain(deck, currentVal, 0, now, fadeSec);
      }

      if (this.bgmFadeOutTimer) {
        clearTimeout(this.bgmFadeOutTimer);
      }
      this.bgmFadeOutTimer = setTimeout(() => {
        this.bgmFadeOutTimer = null;
        for (const deck of Array.from(this.fadingDecks)) {
          this.cleanupDeck(deck);
        }
      }, fadeOutMs + 50);
    }

    this.isDucked = false;
    if (this.bgmGain && this.ctx) {
      try {
        this.bgmGain.gain.cancelScheduledValues?.(this.ctx.currentTime);
        this.bgmGain.gain.setValueAtTime(this.getEffectiveBgmTargetVolume(), this.ctx.currentTime);
      } catch {
        // ignore
      }
    }
  }

  public stopNightBGM(): void {
    this.stopBGM(500);
  }

  private getEffectiveBgmTargetVolume(): number {
    return this.isDucked ? this.bgmVolume * 0.25 : this.bgmVolume;
  }

  private applyBgmDuckRamp(): void {
    if (!this.bgmGain || !this.ctx) return;

    const targetVol = this.getEffectiveBgmTargetVolume();
    const now = this.ctx.currentTime;
    try {
      const currentVal =
        typeof this.bgmGain.gain.value === 'number' ? this.bgmGain.gain.value : targetVol;
      this.bgmGain.gain.cancelScheduledValues?.(now);
      this.bgmGain.gain.setValueAtTime(currentVal, now);
      this.bgmGain.gain.linearRampToValueAtTime(targetVol, now + 0.3);
    } catch {
      try {
        this.bgmGain.gain.setValueAtTime(targetVol, now);
      } catch {
        // ignore fade error
      }
    }
  }

  /**
   * Giảm âm lượng BGM (audio ducking) khi có voice đọc và khôi phục an toàn.
   */
  public duckBGM(duck: boolean): void {
    if (!this.bgmActive && this.activeDecks.size === 0) return;
    if (this.isDucked === duck) return;
    this.isDucked = duck;
    this.applyBgmDuckRamp();
  }

  public resetLastPlayedTurn(): void {
    this.lastPlayedTurnKey = null;
  }

  public resetServerCueSync(): void {
    this.lastServerCueSeq = null;
    this.lastPlayedTurnKey = null;
    this.pendingTurnKey = null;
    this.pendingTurnSetAt = null;
  }

  public preloadTurnAudioKeys(turnKeys: readonly string[]): void {
    if (!Array.isArray(turnKeys) || turnKeys.length === 0) return;

    const uniqueKeys = new Set<string>();
    for (const turnKey of turnKeys) {
      const primary = NARRATION_PROMPTS[turnKey];
      if (primary?.audioKey) {
        uniqueKeys.add(primary.audioKey);
      }
      const variations = NARRATION_VARIATIONS[turnKey];
      if (variations) {
        for (const variant of variations) {
          if (variant?.audioKey) {
            uniqueKeys.add(variant.audioKey);
          }
        }
      }
    }

    const keysToFetch = Array.from(uniqueKeys).filter(
      (key) => Boolean(AUDIO_MANIFEST[key]) && !this.decodedBytesCache.has(key)
    );
    if (keysToFetch.length === 0) return;

    const concurrency = 3;
    let nextIndex = 0;

    const worker = async (): Promise<void> => {
      while (nextIndex < keysToFetch.length) {
        const idx = nextIndex;
        nextIndex += 1;
        const audioKey = keysToFetch[idx];
        if (!audioKey) continue;
        try {
          await this.fetchDecodedAudioBytes(audioKey);
        } catch {
          // Swallow fetch errors during background preload
        }
      }
    };

    const workerCount = Math.min(concurrency, keysToFetch.length);
    for (let i = 0; i < workerCount; i += 1) {
      void worker();
    }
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

  private resetVoicePlayback(): number {
    const seq = ++this.narrationSeq;
    this.activeOnComplete = null;
    this.activeTurnKey = undefined;
    this.activeFinishVoice = null;
    this.activeVoicePlayback = null;
    this.loadingVoicePlayback = null;
    this.pausedVoiceSnapshot = null;
    this.pendingPausedVoiceLoad = null;
    this.activeVoiceIgnorePolicy = false;
    if (this.voiceSafetyTimer) {
      clearTimeout(this.voiceSafetyTimer);
      this.voiceSafetyTimer = null;
    }
    if (this.ttsTimer) {
      clearTimeout(this.ttsTimer);
      this.ttsTimer = null;
    }
    this.stopCurrentVoice();
    this.stopActiveHtmlAudio();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    }
    return seq;
  }

  private playPromptAudio(
    prompt: NarrationPrompt,
    fallbackPrompt: NarrationPrompt | undefined,
    seq: number,
    onComplete?: () => void,
    turnKey?: string,
    ignoreVoicePolicy = false,
    targetLocalMs?: number,
    isTurn = false,
  ): void {
    const voiceBlocked = ignoreVoicePolicy
      ? this.isMuted
      : this.isEffectivelyVoiceMuted(turnKey);
    if (voiceBlocked) {
      this.duckBGM(false);
      onComplete?.();
      return;
    }

    const markTurnPlaybackStarted = () => {
      if (isTurn && turnKey) {
        this.pendingTurnKey = null;
        this.pendingTurnSetAt = null;
        this.lastPlayedTurnKey = turnKey;
      }
    };

    // Nếu môi trường không có AudioContext (như bun test / node), dừng ở đây và hoàn tất
    const ctx = this.ensureContext();
    if (!ctx || !this.voiceGain) {
      this.duckBGM(false);
      onComplete?.();
      return;
    }

    this.activeVoiceIgnorePolicy = ignoreVoicePolicy;
    this.syncVoiceGain(ignoreVoicePolicy);

    // Hạ BGM khi đọc voice
    this.duckBGM(true);
    this.activeTurnKey = turnKey;
    this.activeOnComplete = onComplete ?? null;

    let finished = false;
    const finishVoice = () => {
      if (finished) return;
      finished = true;
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
      if (seq !== this.narrationSeq) return;
      const cb = this.activeOnComplete;
      this.activeOnComplete = null;
      this.activeTurnKey = undefined;
      this.activeFinishVoice = null;
      this.activeVoicePlayback = null;
      this.loadingVoicePlayback = null;
      this.activeVoiceIgnorePolicy = false;
      this.stopActiveHtmlAudio();
      this.duckBGM(false);
      cb?.();
    };
    this.activeFinishVoice = finishVoice;
    this.loadingVoicePlayback = {
      seq,
      prompt,
      fallbackPrompt,
      turnKey,
      ignoreVoicePolicy,
      onComplete,
      startedAtMs: Date.now(),
    };

    // Safety timer: Đảm bảo 100% kết thúc lượt và trả BGM volume bình thường
    const maxSafetyMs = Math.max(4000, (prompt.durationMs ?? 6000) + 2000);
    this.voiceSafetyTimer = setTimeout(finishVoice, maxSafetyMs);

    const tryHtmlFallback = async (audioKey: string): Promise<boolean> => {
      const bytesResult = await this.fetchDecodedAudioBytes(audioKey);
      if (seq !== this.narrationSeq) return false;
      if (!bytesResult.ok) return false;
      return this.playHtmlAudioFallback(audioKey, bytesResult.bytes, seq, maxSafetyMs, finishVoice);
    };

    // Thử tải audio biến thể qua Web Audio; nếu Web Audio bị khóa hoặc decode lỗi thì fallback HTML5 <audio> MP3 Blob.
    void (async () => {
      try {
        let activeCtx: AudioContext | null = ctx;
        let webAudioReady = false;
        if (activeCtx.state === 'suspended' || (activeCtx.state as string) === 'interrupted') {
          const unlocked = await this.unlockAudio();
          if (seq !== this.narrationSeq) return;
          if (unlocked && this.ctx && this.ctx.state === 'running') {
            activeCtx = this.ctx;
            webAudioReady = true;
          } else {
            activeCtx = null;
          }
        } else if (activeCtx.state === 'running') {
          webAudioReady = true;
        }

        if (webAudioReady && activeCtx) {
          const played = await this.playVoiceBuffer(
            prompt.audioKey,
            activeCtx,
            seq,
            finishVoice,
            ignoreVoicePolicy,
            maxSafetyMs,
            targetLocalMs,
          );
          if (seq !== this.narrationSeq) return;
          if (played) {
            markTurnPlaybackStarted();
            return;
          }

          if (fallbackPrompt && fallbackPrompt.audioKey !== prompt.audioKey) {
            const fallbackPlayed = await this.playVoiceBuffer(
              fallbackPrompt.audioKey,
              activeCtx,
              seq,
              finishVoice,
              ignoreVoicePolicy,
              maxSafetyMs,
              targetLocalMs,
            );
            if (seq !== this.narrationSeq) return;
            if (fallbackPlayed) {
              markTurnPlaybackStarted();
              return;
            }
          }
        }

        if (!this.playbackContext.isPaused || ignoreVoicePolicy) {
          const voiceBlockedNow = ignoreVoicePolicy
            ? this.isMuted
            : this.isEffectivelyVoiceMuted(turnKey);
          if (!voiceBlockedNow) {
            const htmlPlayed = await tryHtmlFallback(prompt.audioKey);
            if (seq !== this.narrationSeq) return;
            if (htmlPlayed) {
              markTurnPlaybackStarted();
              return;
            }
            if (fallbackPrompt && fallbackPrompt.audioKey !== prompt.audioKey) {
              const htmlFallbackPlayed = await tryHtmlFallback(fallbackPrompt.audioKey);
              if (seq !== this.narrationSeq) return;
              if (htmlFallbackPlayed) {
                markTurnPlaybackStarted();
                return;
              }
            }
          }
        }

        if (!webAudioReady && isTurn && turnKey) {
          this.pendingTurnKey = turnKey;
          this.pendingTurnSetAt = Date.now();
        }
        finishVoice();
      } catch {
        finishVoice();
      }
    })();
  }

  /**
   * Phát lời dẫn chèn ngang (overlay) không ghi đè phụ đề lượt hiện tại và không cập nhật lastPlayedTurnKey.
   */
  public playNarrationOverlay(turnKey: string, onComplete?: () => void): void {
    void this.unlockAudio();

    const fallbackPrompt = NARRATION_PROMPTS[turnKey];
    const prompt = this.selectPromptForTurn(turnKey);
    if (!prompt) {
      onComplete?.();
      return;
    }

    const seq = this.resetVoicePlayback();
    this.playPromptAudio(prompt, fallbackPrompt, seq, onComplete, turnKey);
  }

  /**
   * Phát trực tiếp một audioKey mẫu (ví dụ nút thử loa ở màn hình chính)
   * mà không chạm vào state lượt chơi hay phụ đề.
   */
  public playAudioSample(audioKey: string, durationMs = 5000, onComplete?: () => void): void {
    void this.unlockAudio();
    const seq = this.resetVoicePlayback();
    this.playPromptAudio({ audioKey, subtitle: '', durationMs }, undefined, seq, onComplete, undefined, true);
  }

  private isMemeSoundBlocked(): boolean {
    const phase = this.playbackContext.phase;
    const isDayPhase = phase !== null && DAY_PHASES.has(phase);
    return (
      typeof window === 'undefined' ||
      this.isMuted ||
      this.isVoiceMuted ||
      this.playbackContext.isPaused ||
      phase === 'FIRST_NIGHT_SETUP' ||
      phase === 'NIGHT' ||
      // Ở sảnh chờ / tổng kết chỉ máy Host phát loa chung để tránh dội tiếng.
      // Trong pha Ngày thì mọi máy (đang bật tiếng) đều nghe được.
      (this.isMultiDeviceNonHost && !isDayPhase)
    );
  }

  private stopActiveMemeSounds(): void {
    this.memeStopEpoch += 1;
    if (this.activeMemeCleanups.size === 0) return;
    const cleanups = Array.from(this.activeMemeCleanups);
    this.activeMemeCleanups.clear();
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        // ignore meme audio cleanup errors
      }
    }
    if (!this.activeVoicePlayback && !this.loadingVoicePlayback) {
      this.duckBGM(false);
    }
  }

  /**
   * Phát hiệu ứng âm thanh meme từ soundboard mà không làm gián đoạn lời dẫn đang chạy.
   * Luôn im lặng tuyệt đối trong pha Đêm (FIRST_NIGHT_SETUP / NIGHT), khi tắt tiếng hoặc tạm dừng.
   */
  public playMemeSound(audioKey: string): void {
    const trimmedKey = audioKey.trim();
    if (!trimmedKey || this.isMemeSoundBlocked()) {
      return;
    }

    const stopEpoch = this.memeStopEpoch;
    const unlockPromise = this.unlockAudio();

    void (async () => {
      try {
        const unlocked = await unlockPromise;
        if (this.isMemeSoundBlocked() || stopEpoch !== this.memeStopEpoch) {
          return;
        }

        // Layer 1: Web Audio API (independent one-shot source, never disrupts ongoing narration)
        if (unlocked && this.ctx && this.ctx.state === 'running') {
          const ctx = this.ctx;
          const buffer = await this.loadAudioBuffer(trimmedKey, ctx);
          if (this.isMemeSoundBlocked() || stopEpoch !== this.memeStopEpoch) {
            return;
          }
          if (buffer && typeof ctx.createBufferSource === 'function') {
            const source = ctx.createBufferSource();
            source.buffer = buffer;

            const outputNode = this.voiceGain ?? this.masterGain ?? ctx.destination;
            let clipGain: GainNode | null = null;
            const clipNormGain = this.getClipNormalizationGain(trimmedKey, buffer);
            if (clipNormGain !== 1 && typeof ctx.createGain === 'function') {
              try {
                clipGain = ctx.createGain();
                this.setAudioParam(clipGain.gain, clipNormGain, ctx.currentTime);
                source.connect(clipGain);
                clipGain.connect(outputNode);
              } catch {
                clipGain = null;
                source.connect(outputNode);
              }
            } else {
              source.connect(outputNode);
            }

            let finished = false;
            let safetyTimer: ReturnType<typeof setTimeout> | null = null;

            const cleanup = () => {
              if (finished) return;
              finished = true;
              this.activeMemeCleanups.delete(cleanup);
              if (safetyTimer) {
                clearTimeout(safetyTimer);
                safetyTimer = null;
              }
              source.onended = null;
              try {
                source.stop();
              } catch {
                // ignore if already ended
              }
              try {
                source.disconnect();
              } catch {
                // ignore
              }
              if (clipGain) {
                try {
                  clipGain.disconnect();
                } catch {
                  // ignore
                }
              }
              if (
                this.activeMemeCleanups.size === 0 &&
                !this.activeVoicePlayback &&
                !this.loadingVoicePlayback
              ) {
                this.duckBGM(false);
              }
            };

            source.onended = cleanup;
            this.activeMemeCleanups.add(cleanup);
            this.duckBGM(true);

            try {
              source.start(0);
              const safetyMs = Math.max(4000, Math.ceil((buffer.duration || 0) * 1000) + 1500);
              safetyTimer = setTimeout(cleanup, safetyMs);
              return;
            } catch {
              cleanup();
            }
          }
        }

        // Layer 2: HTML5 <audio> MP3 Blob Fallback
        const cachedBytes = this.getCachedDecodedBytes(trimmedKey) ?? null;
        const bytesResult = cachedBytes
          ? { ok: true as const, bytes: cachedBytes }
          : await this.fetchDecodedAudioBytes(trimmedKey);
        if (!bytesResult.ok || this.isMemeSoundBlocked() || stopEpoch !== this.memeStopEpoch) {
          return;
        }

        const isNarrationActive = Boolean(
          this.activeVoicePlayback || this.loadingVoicePlayback || this.activeHtmlAudio
        );
        if (!isNarrationActive) {
          const seqAtStart = this.narrationSeq;
          this.duckBGM(true);
          const started = await this.playHtmlAudioFallback(
            trimmedKey,
            bytesResult.bytes,
            seqAtStart,
            10000,
            () => {
              if (
                this.activeMemeCleanups.size === 0 &&
                !this.activeVoicePlayback &&
                !this.loadingVoicePlayback
              ) {
                this.duckBGM(false);
              }
            }
          );
          if (
            !started &&
            this.activeMemeCleanups.size === 0 &&
            !this.activeVoicePlayback &&
            !this.loadingVoicePlayback
          ) {
            this.duckBGM(false);
          }
          return;
        }

        // Standalone HTML5 <audio> when narration is active so activeHtmlAudio/voiceSafetyTimer stay untouched
        if (
          typeof Audio !== 'function' ||
          typeof Blob !== 'function' ||
          typeof URL === 'undefined' ||
          typeof URL.createObjectURL !== 'function'
        ) {
          return;
        }

        let objectUrl: string | null = null;
        try {
          const blob = new Blob([bytesResult.bytes], { type: 'audio/mpeg' });
          objectUrl = URL.createObjectURL(blob);
          const audioEl = new Audio(objectUrl);
          (audioEl as HTMLAudioElement & { playsInline?: boolean }).playsInline = true;
          audioEl.setAttribute?.('playsinline', '');
          audioEl.setAttribute?.('webkit-playsinline', '');
          audioEl.volume = Math.min(1, Math.max(0.1, this.voiceVolume || 1));

          let finished = false;
          let safetyTimer: ReturnType<typeof setTimeout> | null = null;
          const cleanup = () => {
            if (finished) return;
            finished = true;
            this.activeMemeCleanups.delete(cleanup);
            if (safetyTimer) {
              clearTimeout(safetyTimer);
              safetyTimer = null;
            }
            audioEl.onended = null;
            audioEl.onerror = null;
            try {
              audioEl.pause();
              audioEl.removeAttribute?.('src');
              audioEl.load?.();
            } catch {
              // ignore
            }
            if (objectUrl && typeof URL.revokeObjectURL === 'function') {
              try {
                URL.revokeObjectURL(objectUrl);
              } catch {
                // ignore
              }
              objectUrl = null;
            }
            if (
              this.activeMemeCleanups.size === 0 &&
              !this.activeVoicePlayback &&
              !this.loadingVoicePlayback
            ) {
              this.duckBGM(false);
            }
          };

          audioEl.onended = cleanup;
          audioEl.onerror = cleanup;
          this.activeMemeCleanups.add(cleanup);
          this.duckBGM(true);
          await audioEl.play();
          if (this.isMemeSoundBlocked() || stopEpoch !== this.memeStopEpoch) {
            cleanup();
            return;
          }
          safetyTimer = setTimeout(cleanup, 10000);
        } catch {
          if (objectUrl && typeof URL.revokeObjectURL === 'function') {
            try {
              URL.revokeObjectURL(objectUrl);
            } catch {
              // ignore
            }
          }
        }
      } catch {
        // Meme sound playback is best-effort and must never throw
      }
    })();
  }

  /**
   * Thử loa Quản trò với tự phục hồi mute/0%, mở khóa đồng bộ trong user gesture và fallback 3 lớp:
   * Web Audio -> HTML5 <audio> MP3 Blob -> Synth Test Chime -> lỗi có ngữ cảnh tiếng Việt.
   */
  public playSpeakerTestSample(audioKey: string, options: SpeakerTestOptions = {}): void {
    const plan = Effect.runSync(
      prepareSpeakerTestPolicyEffect({
        isMuted: this.isMuted,
        levelPercent: this.voiceAmplifierPercent,
        autoRecoverVolume: options.autoRecoverVolume,
      })
    );

    if (plan.shouldUnmuteMaster && this.isMuted) {
      this.toggleMute();
    }
    if (plan.targetLevelPercent !== null) {
      this.setVoiceAmplifierLevel(plan.targetLevelPercent);
    }

    const seq = this.resetVoicePlayback();
    this.activeVoiceIgnorePolicy = true;
    this.activeOnComplete = options.onComplete ?? null;

    const env = detectMobileAudioEnvironment();

    if (typeof window === 'undefined') {
      const failure = new AudioUnsupportedError({
        message: 'Audio playback is unavailable outside browser.',
      });
      options.onOutcome?.({
        ok: false,
        channel: 'none',
        autoRecovered: plan.autoRecovered,
        recoveryNotice: plan.recoveryNotice,
        failure,
        feedback: resolveSpeakerTestFeedback({
          channel: 'none',
          failure,
          recoveryNotice: plan.recoveryNotice,
          env,
        }),
      });
      this.activeOnComplete = null;
      this.activeVoiceIgnorePolicy = false;
      options.onComplete?.();
      return;
    }

    const unlockPromise = this.unlockAudio();
    const safetyMs = Math.max(4000, (options.durationMs ?? 5000) + 2000);

    let finished = false;
    const finishVoice = () => {
      if (finished) return;
      finished = true;
      if (this.voiceSafetyTimer) {
        clearTimeout(this.voiceSafetyTimer);
        this.voiceSafetyTimer = null;
      }
      if (seq !== this.narrationSeq) return;
      const cb = this.activeOnComplete;
      this.activeOnComplete = null;
      this.activeTurnKey = undefined;
      this.activeFinishVoice = null;
      this.activeVoicePlayback = null;
      this.loadingVoicePlayback = null;
      this.activeVoiceIgnorePolicy = false;
      this.stopActiveHtmlAudio();
      this.duckBGM(false);
      cb?.();
    };
    this.activeFinishVoice = finishVoice;

    void (async () => {
      try {
        const cachedBuffer = this.getCachedBuffer(audioKey) ?? null;
        const [unlocked, bytesResult] = await Promise.all([
          unlockPromise,
          cachedBuffer
            ? Promise.resolve<{ readonly ok: true; readonly bytes: ArrayBuffer } | null>(null)
            : this.fetchDecodedAudioBytes(audioKey),
        ]);

        if (seq !== this.narrationSeq) return;

        let decodeError: AudioDecodeError | null = null;

        // Layer 1: Web Audio API
        if (unlocked && this.ctx && this.ctx.state === 'running' && this.voiceGain) {
          let buffer: AudioBuffer | null = cachedBuffer;
          if (!buffer && bytesResult && bytesResult.ok) {
            if (typeof this.ctx.decodeAudioData === 'function') {
              try {
                buffer = await decodeAudioDataCompat(this.ctx, bytesResult.bytes);
                this.setCachedBuffer(audioKey, buffer);
              } catch (err) {
                decodeError = new AudioDecodeError({
                  audioKey,
                  message: 'Failed to decode speaker test audio.',
                  cause: err,
                });
              }
            } else {
              decodeError = new AudioDecodeError({
                audioKey,
                message: 'decodeAudioData unavailable on AudioContext.',
              });
            }
          }

          if (seq !== this.narrationSeq) return;

          if (buffer) {
            this.syncVoiceGain(true);
            this.duckBGM(true);
            const bufferMs = Math.ceil((buffer.duration || 0) * 1000);
            const effectiveSafetyMs = bufferMs > 0 ? Math.max(4000, bufferMs + 2000) : safetyMs;
            const started = this.startVoiceSourceFromBuffer(
              buffer,
              audioKey,
              this.ctx,
              seq,
              0,
              effectiveSafetyMs,
              finishVoice,
              undefined,
              true,
              options.onComplete
            );
            if (started) {
              options.onOutcome?.({
                ok: true,
                channel: 'webaudio',
                autoRecovered: plan.autoRecovered,
                recoveryNotice: plan.recoveryNotice,
                feedback: resolveSpeakerTestFeedback({
                  channel: 'webaudio',
                  recoveryNotice: plan.recoveryNotice,
                  env,
                }),
              });
              return;
            }
          }
        }

        // Layer 2: HTML5 <audio> MP3 Blob Fallback
        const fallbackBytes =
          bytesResult && bytesResult.ok
            ? bytesResult.bytes
            : this.getCachedDecodedBytes(audioKey) ?? null;
        if (fallbackBytes) {
          const htmlStarted = await this.playHtmlAudioFallback(
            audioKey,
            fallbackBytes,
            seq,
            safetyMs,
            finishVoice
          );
          if (seq !== this.narrationSeq) return;
          if (htmlStarted) {
            options.onOutcome?.({
              ok: true,
              channel: 'html-audio',
              autoRecovered: plan.autoRecovered,
              recoveryNotice: plan.recoveryNotice,
              feedback: resolveSpeakerTestFeedback({
                channel: 'html-audio',
                recoveryNotice: plan.recoveryNotice,
                env,
              }),
            });
            return;
          }
        }

        // Layer 3: Web Audio Synth Test Chime Fallback (when fetch failed but Web Audio is running)
        if (bytesResult && !bytesResult.ok && unlocked && this.ctx && this.ctx.state === 'running') {
          const chimeStarted = this.playSpeakerTestSynthChime(this.ctx, finishVoice);
          if (chimeStarted) {
            options.onOutcome?.({
              ok: true,
              channel: 'synth-fallback',
              autoRecovered: plan.autoRecovered,
              recoveryNotice: plan.recoveryNotice,
              failure: bytesResult.error,
              feedback: resolveSpeakerTestFeedback({
                channel: 'synth-fallback',
                failure: bytesResult.error,
                recoveryNotice: plan.recoveryNotice,
                env,
              }),
            });
            return;
          }
        }

        // Failure: classify exact tagged MobileAudioError
        let failure: MobileAudioError;
        if (!this.ctx && !this.getAudioContextCtor()) {
          failure = new AudioUnsupportedError({
            message: 'Web Audio API is not supported in this browser.',
          });
        } else if ((this.ctx?.state as string) === 'interrupted') {
          failure = new AudioContextInterruptedError({
            contextState: 'interrupted',
            message: 'AudioContext was interrupted by system.',
          });
        } else if (!unlocked || this.ctx?.state !== 'running') {
          failure = new AudioContextBlockedError({
            contextState: this.ctx?.state ?? 'unavailable',
            message: 'AudioContext blocked by autoplay policy.',
          });
        } else if (bytesResult && !bytesResult.ok) {
          failure = bytesResult.error;
        } else if (decodeError) {
          failure = decodeError;
        } else {
          failure = new AudioPlaybackError({
            audioKey,
            message: 'Speaker test playback failed.',
          });
        }

        options.onOutcome?.({
          ok: false,
          channel: 'none',
          autoRecovered: plan.autoRecovered,
          recoveryNotice: plan.recoveryNotice,
          failure,
          feedback: resolveSpeakerTestFeedback({
            channel: 'none',
            failure,
            recoveryNotice: plan.recoveryNotice,
            env,
          }),
        });
        finishVoice();
      } catch (err) {
        const failure = new AudioPlaybackError({
          audioKey,
          message: err instanceof Error ? err.message : 'Unexpected speaker test failure.',
          cause: err,
        });
        options.onOutcome?.({
          ok: false,
          channel: 'none',
          autoRecovered: plan.autoRecovered,
          recoveryNotice: plan.recoveryNotice,
          failure,
          feedback: resolveSpeakerTestFeedback({
            channel: 'none',
            failure,
            recoveryNotice: plan.recoveryNotice,
            env,
          }),
        });
        finishVoice();
      }
    })();
  }

  /**
   * Dừng ngay voice/sample đang phát và khôi phục âm lượng BGM.
   * @param invokePendingComplete Khi true (ví dụ tắt giọng đọc giữa câu), gọi nốt callback nối tiếp để không kẹt chuỗi pha.
   */
  public stopVoice(invokePendingComplete = false): void {
    const pendingComplete = invokePendingComplete ? this.activeOnComplete : null;
    this.resetVoicePlayback();
    this.duckBGM(false);
    if (pendingComplete) {
      try {
        pendingComplete();
      } catch {
        // ignore callback errors
      }
    }
  }

  /**
   * Điều phối phát câu lệnh âm thanh theo turnKey:
   * 1. Chống phát đúp sau khi Host reconnect hoặc socket gửi snapshot lặp.
   * 2. Chọn biến thể lời dẫn khác lần gần nhất (nếu có trong NARRATION_VARIATIONS).
   * 3. Cập nhật phụ đề câu lệnh hiển thị trên màn hình.
   * 4. Phát transition chime báo hiệu đổi lượt (im lặng ở chế độ SINGLE_DEVICE).
   * 5. Thử tải file audio qua Web Audio, nếu thiếu biến thể thì fallback về `NARRATION_PROMPTS[turnKey]`.
   * 6. Luôn có Safety Fallback Timer để bảo đảm duckBGM(false) và onComplete được gọi.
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

    const muteReason = this.getVoiceMuteReason(turnKey);
    if (this.playbackContext.isPaused && (muteReason === null || muteReason === 'PAUSED')) {
      this.pendingTurnKey = null;
      this.pendingTurnSetAt = null;
      this.lastPlayedTurnKey = turnKey;
      this.setSubtitle(prompt.subtitle);
      const seq = this.resetVoicePlayback();
      this.pendingPausedVoiceLoad = {
        seq,
        prompt,
        fallbackPrompt,
        turnKey,
        ignoreVoicePolicy: false,
        onComplete,
      };
      return;
    }

    if (muteReason !== null) {
      this.pendingTurnKey = null;
      this.pendingTurnSetAt = null;
      this.lastPlayedTurnKey = turnKey;
      this.setSubtitle(prompt.subtitle);
      this.playTransitionChime();
      this.resetVoicePlayback();
      this.duckBGM(false);
      onComplete?.();
      return;
    }
    if (typeof window === 'undefined') {
      this.lastPlayedTurnKey = turnKey;
    }

    // 2. Phụ đề trực quan
    this.setSubtitle(prompt.subtitle);

    // 3. Chime báo hiệu
    this.playTransitionChime();

    // 4. Dừng voice trước đó và phát câu lệnh mới
    const seq = this.resetVoicePlayback();
    this.playPromptAudio(prompt, fallbackPrompt, seq, onComplete, turnKey, false, undefined, true);
  }

  /**
   * Phát audio cue được đồng bộ từ server (MULTI_DEVICE):
   * - Khử trùng lặp theo seq (trừ khi force = true).
   * - Chọn biến thể cố định theo variationIndex để mọi máy phát cùng một câu.
   * - Chỉ bỏ qua cue quá cũ trước khi tải (overlay > 5s, turn > 12s); lên lịch Web Audio nếu chưa tới giờ; seek bù nếu trễ < 1.5s; phát từ đầu nếu tải 4G chậm.
   */
  public playAudioCue(cue: AudioCuePayload, serverClockOffsetMs: number): void {
    if (!cue || typeof cue.audioKey !== 'string') return;
    if (!cue.force && this.lastServerCueSeq !== null && cue.seq <= this.lastServerCueSeq) {
      return;
    }

    const offsetMs = Number.isFinite(serverClockOffsetMs) ? serverClockOffsetMs : 0;
    const targetLocalMs = cue.playAtServerMs - offsetMs;
    const deltaSec = (targetLocalMs - Date.now()) / 1000;

    if (this.lastServerCueSeq === null || cue.seq > this.lastServerCueSeq) {
      this.lastServerCueSeq = cue.seq;
    }

    if ((cue.mode === 'overlay' && deltaSec < -5.0) || (cue.mode === 'turn' && deltaSec < -12.0)) {
      return;
    }

    const variations = NARRATION_VARIATIONS[cue.audioKey];
    const fallbackPrompt = NARRATION_PROMPTS[cue.audioKey];
    const prompt =
      variations &&
      variations.length > 0 &&
      Number.isFinite(cue.variationIndex) &&
      cue.variationIndex >= 0
        ? variations[Math.floor(cue.variationIndex) % variations.length]
        : fallbackPrompt;
    if (!prompt) {
      return;
    }

    void this.unlockAudio();

    if (cue.mode === 'turn') {
      this.setSubtitle(prompt.subtitle);
    }

    const muteReason = this.getVoiceMuteReason(cue.audioKey);
    if (muteReason !== null) {
      if (cue.mode === 'turn') {
        this.lastPlayedTurnKey = cue.audioKey;
        this.playTransitionChime();
        this.resetVoicePlayback();
        this.duckBGM(false);
      }
      return;
    }

    if (cue.mode === 'turn') {
      this.playTransitionChime();
    }

    const seq = this.resetVoicePlayback();
    this.playPromptAudio(
      prompt,
      fallbackPrompt,
      seq,
      undefined,
      cue.audioKey,
      false,
      targetLocalMs,
      cue.mode === 'turn',
    );
  }

  /**
   * Dọn sạch toàn bộ âm thanh và giải phóng tài nguyên (dùng khi Rời phòng hoặc Rematch).
   */
  public stopAll(options?: { clearDecodedBytes?: boolean }): void {
    this.pendingBgmKey = null;
    this.pendingTurnKey = null;
    this.pendingTurnSetAt = null;
    this.lastServerCueSeq = null;
    this.playbackContext = { phase: null, isPaused: false, autoUnmuteOnNight: true };
    this.stopSingleDeviceNightKeepAlive();
    this.activeBgmPlayback = null;
    this.pausedBgmSnapshot = null;
    this.stopActiveMemeSounds();
    this.resetVoicePlayback();
    this.duckBGM(false);
    this.stopBGM(0);
    this.bufferCache.clear();
    this.bufferNormalizationGainCache.clear();
    if (options?.clearDecodedBytes === true) {
      this.decodedBytesCache.clear();
    }
    this.clearSubtitle();
    this.resetLastPlayedTurn();
    this.syncVoiceGain();
    this.notifyVoiceStateListeners();
    this.notifyAmplifierListeners();
  }
}

export const audioController = new AudioController();
