export interface MemeSoundItem {
  readonly id: string;
  readonly label: string;
  readonly emoji?: string;
  readonly audioKey: string;
}

// Cách thêm âm thanh meme (Cách A - đóng gói cùng repo):
// 1. Thả file .mp3 vào thư mục nguồn audio và chạy `bun run pack:audio` để tạo key trong audioManifest.
// 2. Thêm phần tử { id, label, emoji, audioKey } vào mảng MEME_SOUNDBOARD_ITEMS bên dưới.
export const MEME_SOUNDBOARD_ITEMS: readonly MemeSoundItem[] = [
  { id: 'tao_la_bo', label: 'Tao là bố của chúng mày', emoji: '😎', audioKey: 'hunter_death_taunt' },
  { id: 'ao_that_day', label: 'Ảo thật đấy', emoji: '🤨', audioKey: 'meme_ao_that_day' },
  { id: 'oi_gioi_oi', label: 'Ối giời ôi', emoji: '😱', audioKey: 'meme_oi_gioi_oi' },
  { id: 'chet_cha_bay_gio', label: 'Chết cha bây giờ', emoji: '💀', audioKey: 'meme_chet_cha_bay_gio' },
  { id: 'ghe', label: 'Ghê chưa', emoji: '🥶', audioKey: 'meme_ghe' },
  { id: 'cuoi_lan_lon', label: 'Cười mất xác', emoji: '🤣', audioKey: 'meme_cuoi_lan_lon' },
  { id: 'hao_han', label: 'Thế mới là hảo hán', emoji: '👏', audioKey: 'meme_hao_han' },
  { id: 'so_qua', label: 'Sợ quá sợ quá', emoji: '🫣', audioKey: 'meme_so_qua' },
  { id: 'deo_tin', label: 'Đéo tin', emoji: '🧢', audioKey: 'meme_deo_tin' },
  { id: 'may_lua_bo', label: 'Mày lừa bố mày', emoji: '😡', audioKey: 'meme_may_lua_bo' },
  { id: 'tham_lam', label: 'Tham lam', emoji: '😈', audioKey: 'meme_tham_lam' },
  { id: 'ngu_dot', label: 'Ngu dốt', emoji: '🤦', audioKey: 'meme_ngu_dot' },
  { id: 'nhieu_thang_thay', label: 'Nhiều thằng thấy rồi', emoji: '👀', audioKey: 'meme_nhieu_thang_thay' },
  { id: 'con_cai_nit', label: 'Còn đúng cái nịt', emoji: '💀', audioKey: 'meme_con_cai_nit' },
  { id: 'xach_balo_di', label: 'Xách ba lô đi', emoji: '💨', audioKey: 'meme_xach_balo_di' },
  { id: 'dung_boc_phet', label: 'Đừng có bốc phét', emoji: '🤥', audioKey: 'meme_dung_boc_phet' },
  { id: 'gioi_nhat_boc_phet', label: 'Giỏi nhất bốc phét', emoji: '🤡', audioKey: 'meme_gioi_nhat_boc_phet' },
  { id: 'thuyet_phuc', label: 'Cực kỳ thuyết phục', emoji: '💯', audioKey: 'meme_thuyet_phuc' },
  { id: 'chon_cai_chet', label: 'Thì ra chọn cái chết', emoji: '🗡️', audioKey: 'meme_chon_cai_chet' },
  { id: 'luon_leo', label: 'Sự lươn lẹo', emoji: '🐍', audioKey: 'meme_luon_leo' },
  { id: 'toang_roi', label: 'Toang rồi bu em ạ', emoji: '💥', audioKey: 'meme_toang_roi' },
  { id: 'hup_tiep_di', label: 'Còn ống nước chưa sửa', emoji: '🤡', audioKey: 'meme_hup_tiep_di' },
  { id: 'hi_chao_cau', label: 'Hí chào cậu', emoji: '👋', audioKey: 'meme_hi_chao_cau' },
  { id: 'sao_ngu_the', label: 'Sao mày ngu thế', emoji: '🤯', audioKey: 'meme_sao_ngu_the' },
  { id: '70_tuoi', label: 'Hơn 70 tuổi chưa gặp', emoji: '👴', audioKey: 'meme_70_tuoi' },
  { id: 'vo_tay', label: 'Vỗ tay vỗ tay', emoji: '👏', audioKey: 'meme_vo_tay' },
  { id: 'khong_thoat_duoc', label: 'Không thoát được đâu', emoji: '🎯', audioKey: 'meme_khong_thoat_duoc' },
  { id: 'ghe_chua', label: 'Ghê ghê ghê chưa', emoji: '🔥', audioKey: 'meme_ghe_chua' },
];

const MEME_SOUND_BY_ID: ReadonlyMap<string, MemeSoundItem> = new Map(
  MEME_SOUNDBOARD_ITEMS.map((item) => [item.id, item])
);

export function getMemeSoundById(id: string): MemeSoundItem | undefined {
  return MEME_SOUND_BY_ID.get(id);
}

export interface DiscordEmojiItem {
  readonly emoji: string;
  readonly label: string;
  readonly keywords: readonly string[];
}

export interface DiscordEmojiCategory {
  readonly id: string;
  readonly label: string;
  readonly icon: string;
  readonly items: readonly DiscordEmojiItem[];
}

export const DISCORD_EMOJI_CATEGORIES: readonly DiscordEmojiCategory[] = [
  {
    id: 'werewolf',
    label: 'Ma Sói & Cà khịa',
    icon: '🐺',
    items: [
      { emoji: '🐺', label: 'Ma Sói', keywords: ['soi', 'ma soi', 'wolf', 'werewolf'] },
      { emoji: '🤡', label: 'Chú hề', keywords: ['he', 'chu he', 'dien', 'clown', 'joker'] },
      { emoji: '🤨', label: 'Nghi ngờ', keywords: ['nghi', 'nghi ngo', 'sus', 'suspicious', 'doubt'] },
      { emoji: '🧢', label: 'Nói xạo (Cap)', keywords: ['cap', 'xao', 'bốc phet', 'noi doi', 'lie'] },
      { emoji: '💀', label: 'Cạn lời / Toang', keywords: ['chet', 'toang', 'can loi', 'skull', 'dead'] },
      { emoji: '☠️', label: 'Độc dược / Tử thần', keywords: ['doc', 'tu than', 'skull', 'crossbones', 'poison'] },
      { emoji: '🔥', label: 'Cháy / Căng', keywords: ['chay', 'cang', 'lua', 'fire', 'lit', 'hot'] },
      { emoji: '🛡️', label: 'Khiên bảo vệ', keywords: ['khien', 'bao ve', 'che', 'shield', 'bodyguard', 'protect'] },
      { emoji: '🗡️', label: 'Dao găm / Treo cổ', keywords: ['dao', 'kiem', 'chem', 'dagger', 'sword', 'kill'] },
      { emoji: '⚖️', label: 'Cán cân / Bỏ phiếu', keywords: ['can', 'phieu', 'cong ly', 'vote', 'balance', 'judge'] },
      { emoji: '👁️', label: 'Con mắt / Soi', keywords: ['mat', 'soi', 'nhin', 'eye', 'watch', 'seer'] },
      { emoji: '🔮', label: 'Quả cầu Tiên tri', keywords: ['tien tri', 'qua cau', 'soi', 'crystal', 'seer', 'oracle'] },
      { emoji: '🧪', label: 'Bình thuốc Phù thủy', keywords: ['phu thuy', 'thuoc', 'doc', 'cuu', 'potion', 'witch'] },
      { emoji: '🎯', label: 'Trúng tim đen', keywords: ['trung', 'chuan', 'muc tieu', 'target', 'bullseye', 'hunter'] },
      { emoji: '🚩', label: 'Cờ đỏ / Báo động', keywords: ['co do', 'red flag', 'nghi ngo', 'flag', 'warning'] },
      { emoji: '🪦', label: 'Bia mộ / Đăng xuất', keywords: ['mo', 'bia mo', 'dang xuat', 'rip', 'headstone', 'grave'] },
      { emoji: '👑', label: 'Vương miện / Trưởng làng', keywords: ['vuong mien', 'truong lang', 'vua', 'crown', 'mayor', 'king'] },
      { emoji: '🤥', label: 'Mũi dài / Nói dối', keywords: ['noi doi', 'xao', 'mui dai', 'liar', 'pinocchio'] },
      { emoji: '🕵️', label: 'Thám tử / Check var', keywords: ['tham tu', 'check var', 'dieu tra', 'detective', 'investigate'] },
      { emoji: '🩸', label: 'Giọt máu / Cắn', keywords: ['mau', 'can', 'giot mau', 'blood', 'bite'] },
    ],
  },
  {
    id: 'faces',
    label: 'Mặt cười & Biểu cảm',
    icon: '😂',
    items: [
      { emoji: '😂', label: 'Cười ra nước mắt', keywords: ['cuoi', 'haha', 'hihi', 'laugh', 'joy', 'lol'] },
      { emoji: '🤣', label: 'Cười lăn lộn', keywords: ['cuoi', 'lan lon', 'rofl', 'lmao', 'laugh'] },
      { emoji: '😭', label: 'Khóc ròng', keywords: ['khoc', 'huhu', 'buon', 'cry', 'sob'] },
      { emoji: '😱', label: 'Hoảng hốt', keywords: ['hoang', 'so', 'bat ngo', 'scream', 'shock'] },
      { emoji: '🫣', label: 'Hé mắt nhìn trộm', keywords: ['he mat', 'nhin trom', 'ngai', 'peek', 'shy'] },
      { emoji: '😒', label: 'Chán chường', keywords: ['chan', 'khinh', 'unamused', 'meh'] },
      { emoji: '🙄', label: 'Đảo mắt ngao ngán', keywords: ['dao mat', 'ngao ngan', 'eyeroll', 'whatever'] },
      { emoji: '😏', label: 'Cười nhếch mép', keywords: ['nhech mep', 'gian', 'smirk', 'sly'] },
      { emoji: '😤', label: 'Cay cú / Tức giận', keywords: ['cay', 'tuc', 'gian', 'huff', 'angry', 'triumph'] },
      { emoji: '🤯', label: 'Nổ não', keywords: ['no nao', 'soc', 'mindblown', 'explode'] },
      { emoji: '🥶', label: 'Lạnh sống lưng', keywords: ['lanh', 'run', 'cold', 'freezing'] },
      { emoji: '🥵', label: 'Nóng mặt / Đổ mồ hôi', keywords: ['nong', 'mo hoi', 'hot', 'sweat'] },
      { emoji: '🤢', label: 'Buồn nôn / Chê', keywords: ['non', 'che', 'nauseated', 'sick'] },
      { emoji: '🤮', label: 'Ói mửa', keywords: ['oi', 'vomit', 'puke', 'gross'] },
      { emoji: '😵‍💫', label: 'Hoa mắt chóng mặt', keywords: ['chong mat', 'roi nao', 'dizzy', 'confused'] },
      { emoji: '🥺', label: 'Van xin / Vô tội', keywords: ['van xin', 'vo toi', 'thuong', 'pleading', 'innocent'] },
      { emoji: '😎', label: 'Ngầu lòi', keywords: ['ngau', 'cool', 'sunglasses', 'boss'] },
      { emoji: '😈', label: 'Cười ác quỷ', keywords: ['ac quy', 'tham hiem', 'devil', 'evil', 'imp'] },
      { emoji: '👹', label: 'Quỷ dữ', keywords: ['quy', 'do', 'ogre', 'monster'] },
      { emoji: '👻', label: 'Hồn ma', keywords: ['ma', 'hon ma', 'ghost', 'spooky'] },
      { emoji: '🤠', label: 'Cao bồi', keywords: ['cao boi', 'cowboy', 'yeehaw'] },
      { emoji: '🥸', label: 'Ngụy trang', keywords: ['nguy trang', 'gia dang', 'disguise', 'incognito'] },
      { emoji: '🤓', label: 'Mọt sách / Phân tích', keywords: ['phan tich', 'mot sach', 'nerd', 'smart'] },
      { emoji: '🫠', label: 'Tan chảy / Quê độ', keywords: ['tan chay', 'que', 'melting', 'awkward'] },
    ],
  },
  {
    id: 'gestures',
    label: 'Cử chỉ & Phản ứng',
    icon: '👏',
    items: [
      { emoji: '👏', label: 'Vỗ tay', keywords: ['vo tay', 'hay', 'clap', 'applause'] },
      { emoji: '🙏', label: 'Xin hãy tin tôi', keywords: ['lay', 'xin', 'tin toi', 'pray', 'please'] },
      { emoji: '👍', label: 'Đồng ý / Chuẩn', keywords: ['dong y', 'chuan', 'like', 'thumbs up', 'ok'] },
      { emoji: '👎', label: 'Phản đối / Chê', keywords: ['phan doi', 'che', 'dislike', 'thumbs down'] },
      { emoji: '🫶', label: 'Thả tim', keywords: ['tim', 'yeu', 'heart hands', 'love'] },
      { emoji: '👀', label: 'Liếc nhìn / Hóng', keywords: ['nhin', 'hong', 'liec', 'eyes', 'look'] },
      { emoji: '🤫', label: 'Suỵt / Im lặng', keywords: ['suyt', 'im lang', 'bi mat', 'shush', 'quiet'] },
      { emoji: '🤐', label: 'Khóa mõm', keywords: ['khoa mom', 'cam', 'zipper', 'mute', 'silent'] },
      { emoji: '🫡', label: 'Chào cờ / Chấp nhận', keywords: ['chao', 'tuan lenh', 'salute', 'respect'] },
      { emoji: '✌️', label: 'Hòa bình / Hi', keywords: ['hoa binh', 'hi', 'peace', 'victory'] },
      { emoji: '🤞', label: 'Cầu may', keywords: ['cau may', 'hen xui', 'crossed fingers', 'luck'] },
      { emoji: '🤙', label: 'Alo / Chốt kèo', keywords: ['alo', 'chot keo', 'call me', 'shaka'] },
      { emoji: '🫵', label: 'Chỉ mặt / Chính bạn', keywords: ['chi mat', 'ban do', 'point', 'you'] },
      { emoji: '🤷', label: 'Nhún vai / Không biết', keywords: ['khong biet', 'nhun vai', 'shrug', 'idk'] },
      { emoji: '🤦', label: 'Vỗ trán / Bó tay', keywords: ['bo tay', 'vo tran', 'facepalm', 'sigh'] },
      { emoji: '🙅', label: 'Từ chối / Không phải tôi', keywords: ['khong', 'tu choi', 'no', 'nope'] },
      { emoji: '🙆', label: 'OK / Đồng tình', keywords: ['ok', 'dong tinh', 'yes', 'agree'] },
      { emoji: '💪', label: 'Gánh đội / Mạnh mẽ', keywords: ['ganh doi', 'manh', 'muscle', 'strong', 'carry'] },
      { emoji: '🤝', label: 'Bắt tay / Liên minh', keywords: ['bat tay', 'lien minh', 'handshake', 'deal', 'ally'] },
      { emoji: '💅', label: 'Chảnh / Không quan tâm', keywords: ['chanh', 'mac ke', 'nails', 'sassy'] },
    ],
  },
  {
    id: 'effects',
    label: 'Hiệu ứng & Biểu tượng',
    icon: '💥',
    items: [
      { emoji: '💥', label: 'Bùng nổ / Drama', keywords: ['no', 'drama', 'boom', 'explosion'] },
      { emoji: '⚡', label: 'Sét đánh / Nhanh', keywords: ['set', 'nhanh', 'zap', 'lightning', 'fast'] },
      { emoji: '💯', label: 'Chuẩn 100%', keywords: ['100', 'chuan', 'chac chan', 'hundred', 'facts'] },
      { emoji: '❓', label: 'Dấu hỏi / Ủa?', keywords: ['ua', 'hoi', 'question', 'what'] },
      { emoji: '❗', label: 'Chú ý / Căng', keywords: ['chu y', 'canh bao', 'exclamation', 'alert'] },
      { emoji: '‼️', label: 'Cực kỳ căng', keywords: ['cang', 'gap', 'bangbang', 'urgent'] },
      { emoji: '💢', label: 'Nổi gân / Cay', keywords: ['cay', 'noi gan', 'anger', 'mad'] },
      { emoji: '💨', label: 'Chuồn lẹ / Sủi', keywords: ['sui', 'chay', 'dash', 'run', 'flee'] },
      { emoji: '💤', label: 'Đi ngủ / Buồn ngủ', keywords: ['ngu', 'zzz', 'sleep', 'night'] },
      { emoji: '🔔', label: 'Chuông báo', keywords: ['chuong', 'bao', 'bell', 'ring'] },
      { emoji: '🚨', label: 'Còi hú / Báo động Sói', keywords: ['coi', 'bao dong', 'siren', 'alarm', 'police'] },
      { emoji: '🎉', label: 'Chúc mừng / Ăn mừng', keywords: ['chuc mung', 'thang', 'tada', 'party', 'win'] },
      { emoji: '🎊', label: 'Pháo giấy', keywords: ['phao giay', 'le hoi', 'confetti', 'celebrate'] },
      { emoji: '🏆', label: 'Cúp vô địch', keywords: ['cup', 'vo dich', 'mvp', 'trophy', 'winner'] },
      { emoji: '🧨', label: 'Pháo nổ', keywords: ['phao', 'no', 'firecracker', 'dynamite'] },
      { emoji: '💣', label: 'Quả bom / Gài kèo', keywords: ['bom', 'gai keo', 'bomb', 'trap'] },
      { emoji: '⏳', label: 'Hết giờ / Chốt lẹ', keywords: ['het gio', 'dong ho', 'hourglass', 'time', 'hurry'] },
      { emoji: '🔇', label: 'Tắt tiếng / Im lặng', keywords: ['tat tieng', 'im', 'mute', 'silence'] },
    ],
  },
  {
    id: 'animals',
    label: 'Thú & Đồ vui',
    icon: '🦊',
    items: [
      { emoji: '🦊', label: 'Cáo', keywords: ['cao', 'fox', 'cunning'] },
      { emoji: '🐻', label: 'Gấu', keywords: ['gau', 'bear', 'growl'] },
      { emoji: '🐍', label: 'Rắn / Lật mặt', keywords: ['ran', 'lat mat', 'snake', 'betray'] },
      { emoji: '🐀', label: 'Chuột / Chỉ điểm', keywords: ['chuot', 'chi diem', 'rat', 'snitch'] },
      { emoji: '🐸', label: 'Ếch / Hóng chuyện', keywords: ['ech', 'pepe', 'frog', 'meme'] },
      { emoji: '🐷', label: 'Heo / Ngây thơ', keywords: ['heo', 'lon', 'pig', 'pork'] },
      { emoji: '🦆', label: 'Vịt / Quạc', keywords: ['vit', 'quac', 'duck', 'quack'] },
      { emoji: '🦉', label: 'Cú đêm', keywords: ['cu', 'cu dem', 'owl', 'night'] },
      { emoji: '🦅', label: 'Đại bàng', keywords: ['dai bang', 'eagle', 'bird'] },
      { emoji: '🍿', label: 'Bắp rang / Hóng drama', keywords: ['bap rang', 'hong', 'drama', 'popcorn'] },
      { emoji: '☕', label: 'Cà phê / Uống trà', keywords: ['ca phe', 'tra', 'coffee', 'tea'] },
      { emoji: '🍺', label: 'Bia / Dô', keywords: ['bia', 'do', 'beer', 'cheers'] },
      { emoji: '🍕', label: 'Pizza', keywords: ['pizza', 'banh', 'food'] },
      { emoji: '🎭', label: 'Mặt nạ / Diễn sâu', keywords: ['mat na', 'dien', 'drama', 'mask', 'theater'] },
      { emoji: '🎪', label: 'Rạp xiếc', keywords: ['rap xiec', 'xiec', 'circus', 'clown'] },
      { emoji: '🎲', label: 'Xúc xắc / Hên xui', keywords: ['xuc xac', 'hen xui', 'dice', 'random'] },
    ],
  },
];

const ALL_DISCORD_EMOJIS: readonly DiscordEmojiItem[] = DISCORD_EMOJI_CATEGORIES.flatMap(
  (category) => category.items
);

function normalizeSearchText(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd');
}

export function searchDiscordEmojis(query: string): DiscordEmojiItem[] {
  const trimmed = query.trim();
  const normalizedQuery = normalizeSearchText(trimmed);
  if (!normalizedQuery) {
    return [...ALL_DISCORD_EMOJIS];
  }

  return ALL_DISCORD_EMOJIS.filter((item) => {
    if (item.emoji.includes(trimmed)) {
      return true;
    }
    if (normalizeSearchText(item.label).includes(normalizedQuery)) {
      return true;
    }
    return item.keywords.some((kw) => normalizeSearchText(kw).includes(normalizedQuery));
  });
}

const DISALLOWED_EMOJI_CHARS_RE = /[A-Za-z0-9<>]/;
const EXTENDED_PICTOGRAPHIC_RE = /\p{Extended_Pictographic}/u;

type GraphemeSegmenter = {
  segment(input: string): Iterable<{ segment: string }>;
};

let cachedSegmenter: GraphemeSegmenter | null | undefined;

function getGraphemeSegmenter(): GraphemeSegmenter | null {
  if (cachedSegmenter !== undefined) {
    return cachedSegmenter;
  }
  const intlWithSegmenter = Intl as typeof Intl & {
    Segmenter?: new (
      locales?: string | string[],
      options?: { granularity?: 'grapheme' | 'word' | 'sentence' }
    ) => GraphemeSegmenter;
  };
  if (typeof intlWithSegmenter.Segmenter === 'function') {
    cachedSegmenter = new intlWithSegmenter.Segmenter('en', { granularity: 'grapheme' });
  } else {
    cachedSegmenter = null;
  }
  return cachedSegmenter;
}

function splitGraphemes(input: string): string[] {
  const segmenter = getGraphemeSegmenter();
  if (segmenter) {
    const result: string[] = [];
    for (const seg of segmenter.segment(input)) {
      result.push(seg.segment);
    }
    return result;
  }
  return [...input];
}

export function isSingleValidEmoji(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 16) {
    return false;
  }
  if (DISALLOWED_EMOJI_CHARS_RE.test(trimmed)) {
    return false;
  }
  const graphemes = splitGraphemes(trimmed);
  if (graphemes.length !== 1) {
    return false;
  }
  return EXTENDED_PICTOGRAPHIC_RE.test(graphemes[0]);
}

export function extractSingleEmoji(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    return '';
  }
  const graphemes = splitGraphemes(trimmed);
  for (const grapheme of graphemes) {
    if (isSingleValidEmoji(grapheme)) {
      return grapheme;
    }
  }
  return '';
}

export type ReactionEffectStyle =
  | 'float-sway'
  | 'fountain-burst'
  | 'rain-drop'
  | 'diagonal-zip'
  | 'pop-bounce'
  | 'orbit-spin';

export type ReactionEffectPreference = 'random' | ReactionEffectStyle;

export interface ReactionEffectOption {
  readonly id: ReactionEffectPreference;
  readonly label: string;
  readonly icon: string;
}

export const REACTION_EFFECT_STYLES: readonly ReactionEffectStyle[] = [
  'float-sway',
  'fountain-burst',
  'rain-drop',
  'diagonal-zip',
  'pop-bounce',
  'orbit-spin',
];

export const REACTION_EFFECT_OPTIONS: readonly ReactionEffectOption[] = [
  { id: 'random', label: 'Ngẫu nhiên', icon: '🎲' },
  { id: 'float-sway', label: 'Bay', icon: '🎈' },
  { id: 'fountain-burst', label: 'Pháo', icon: '🎆' },
  { id: 'rain-drop', label: 'Mưa', icon: '🌧️' },
  { id: 'diagonal-zip', label: 'Chéo', icon: '⚡' },
  { id: 'pop-bounce', label: 'Nổ', icon: '💥' },
  { id: 'orbit-spin', label: 'Xoay', icon: '🌀' },
];

export function isValidReactionEffect(value: unknown): value is ReactionEffectStyle {
  return typeof value === 'string' && (REACTION_EFFECT_STYLES as readonly string[]).includes(value);
}

export function resolveReactionEffect(
  pref: ReactionEffectPreference | undefined,
  seed?: number
): ReactionEffectStyle {
  if (pref && pref !== 'random' && isValidReactionEffect(pref)) {
    return pref;
  }
  const idx =
    typeof seed === 'number' && Number.isFinite(seed)
      ? Math.abs(Math.floor(seed)) % REACTION_EFFECT_STYLES.length
      : Math.floor(Math.random() * REACTION_EFFECT_STYLES.length);
  return REACTION_EFFECT_STYLES[idx];
}
