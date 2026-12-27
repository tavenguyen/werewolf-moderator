import type { Faction, SeerResult } from './roles';

export type PlayerId = string;

export type GamePhase =
  | 'LOBBY'
  | 'FIRST_NIGHT_SETUP'
  | 'NIGHT'
  | 'LUNAR_SEANCE'
  | 'DAY_DISCUSS'
  | 'DAY_MAYOR_ELECTION'
  | 'DAY_VOTE'
  | 'DAY_RUNOFF'
  | 'LAST_ECHO_MARK'
  | 'HUNTER_SHOT'
  | 'MAYOR_SUCCESSION'
  | 'GAME_OVER';

export type DeathCause =
  | 'WOLF_PACK'
  | 'WHITE_WOLF'
  | 'WITCH_POISON'
  | 'HUNTER_SHOT'
  | 'VILLAGE_VOTE'
  | 'EMERGENCY_ELIMINATE'
  | 'COUPLE_HEARTBREAK'
  | 'COMPANION_DEATH'
  | 'TETANUS'
  | 'TOUGH_GUY_COLLAPSE'
  | 'ARSONIST_BURN'
  | 'VIGILANTE_SHOT'
  | 'VIGILANTE_GUILT'
  | 'PRIEST_HOLY_WATER'
  | 'PRIEST_BACKFIRE'
  | 'PESTILENCE_KILL'
  | 'ALCHEMIST_POISON'
  | 'SUSTAINED_FATAL'
  | 'NIGHT_RIDER_CRUSH';

export type MatchLogStage =
  | 'SETUP'
  | 'NIGHT'
  | 'DAY_ANNOUNCEMENT'
  | 'DAY_VOTE'
  | 'GAME_END';

export type MatchLogVisibility = 'PUBLIC' | 'SECRET_NIGHT' | 'SYSTEM_DEBUG';

export type MatchEventOutcome =
  | 'SUCCESS'
  | 'BLOCKED_BY_BODYGUARD'
  | 'SAVED_BY_WITCH'
  | 'OVERRIDDEN_BY_POISON'
  | 'OVERDOSE_DOUBLE_PROTECT'
  | 'IMMUNE'
  | 'NO_EFFECT'
  | 'SKIPPED'
  | 'LOST_POWER'
  | 'TIED_ESCAPE'
  | 'TIED_RUNOFF'
  | 'BELOW_MAJORITY';

export type MatchActionType =
  // SETUP (Đêm 1)
  | 'PAIR_LOVERS'
  | 'CHOOSE_IDOL'
  | 'CHOOSE_COPY_TARGET'
  | 'CHOOSE_HOODLUM_TARGETS'
  | 'CHOOSE_COMPANION'
  | 'MASON_MEET'
  | 'MINION_REVEAL'
  | 'DRUNK_SLEEP'
  // NIGHT
  | 'PROTECT'
  | 'ATTACK'
  | 'CURSE'
  | 'HEAL'
  | 'POISON'
  | 'INSPECT'
  | 'SILENCE'
  | 'VOODOO_SILENCE'
  | 'ALPHA_WOLF_HOWL'
  | 'DOUBLE_VOTE_SABOTAGE'
  | 'ENCHANT'
  | 'CONVERT_CULT'
  | 'SWAP'
  | 'DOUSE'
  | 'IGNITE'
  | 'PLAGUE_INFECT'
  | 'PESTILENCE_AWAKEN'
  | 'PESTILENCE_KILL'
  | 'ALCHEMIST_CLEANSE'
  | 'ALCHEMIST_SUSTAIN'
  | 'ALCHEMIST_POISON'
  | 'DELAYED_DEATH'
  | 'HOLY_WATER'
  | 'NIGHT_RIDER_PATROL'
  | 'NIGHT_RIDER_BOOST_BLOCK'
  | 'NIGHT_RIDER_INTERCEPT'
  | 'NIGHT_RIDER_STEER_KILL'
  | 'NIGHT_IDLE_SUMMARY'
  // TRANSFORMATIONS & DELAYED EFFECTS
  | 'DRUNK_AWAKEN'
  | 'DREAM_WOLF_AWAKEN'
  | 'CURSED_TURN'
  | 'WILD_CHILD_TURN'
  | 'DOPPELGANGER_INHERIT'
  | 'ELDER_SHIELD_HIT'
  | 'ELDER_CURSE_VILLAGE'
  | 'TOUGH_GUY_WOUNDED'
  | 'TOUGH_GUY_COLLAPSE'
  | 'RUSTY_KNIGHT_INFECT'
  | 'TETANUS_DEATH'
  | 'WOLF_CUB_ENRAGE'
  | 'PIED_PIPER_CLEAR'
  | 'CULT_DISBAND'
  | 'ANGEL_TO_VILLAGER'
  // DAWN & DAY
  | 'DAWN_SUMMARY'
  | 'BEAR_GROWL'
  | 'MUTE_ANNOUNCE'
  | 'TROUBLEMAKER_ANNOUNCE'
  | 'LUNAR_EVENT_DRAWN'
  | 'LUNAR_SEANCE_RESULT'
  | 'LUNAR_LAST_ECHO'
  | 'LUNAR_MIRROR_REFLECTION'
  | 'LUNAR_BLOOD_OATH_TRIGGERED'
  | 'LUNAR_MIRACLE'
  | 'LUNAR_SLEEPWALKER'
  | 'LUNAR_EXECUTIONER_REVEAL'
  | 'LUNAR_COIN_FLIP'
  | 'LUNAR_EUPHORIA'
  | 'LUNAR_RETRIBUTION_ACCUSE'
  | 'LUNAR_RETRIBUTION_GUARANTEE'
  | 'LUNAR_NIGHTMARE_POINT'
  | 'MAYOR_ELECTED'
  | 'MAYOR_TIE'
  | 'MAYOR_SUCCESSION'
  | 'VOTE_TALLY'
  | 'VOTE_EXECUTION'
  | 'VOTE_SURVIVED_REVEAL'
  | 'VOTE_NO_EXECUTION'
  | 'HUNTER_SHOT'
  | 'CASCADE_DEATH'
  | 'EMERGENCY_ELIMINATE'
  // GAME END
  | 'WIN';

export interface EventParticipantSnapshot {
  playerId: PlayerId;
  name: string;
  seatIndex: number;
  roleId: string;
  faction: Faction;
  drunkRealRoleId?: string | null;
  madmanFakeRoleId?: string | null;
}

export interface MatchEventMetadata {
  investigation?: {
    kind: 'SEER_FACTION' | 'SEER_EXACT' | 'SORCERER' | 'AURA' | 'GROUP_HAS_WOLF' | 'MEDIUM';
    resultLabel: string;
    rawValue: string | boolean;
    inspectedPlayers?: EventParticipantSnapshot[];
    keptPower?: boolean;
  };
  wolfPack?: {
    individualVotes?: Array<{
      wolf: EventParticipantSnapshot;
      target: EventParticipantSnapshot | null;
      targets?: EventParticipantSnapshot[];
    }>;
    tieBreakRandom?: boolean;
    isDoubleKill?: boolean;
    isBigBadWolfExtra?: boolean;
    firstNightPeaceRule?: boolean;
    friendlyFireBlocked?: boolean;
    skipWon?: boolean;
  };
  protector?: EventParticipantSnapshot;
  healer?: EventParticipantSnapshot;
  witch?: {
    mode?: 'SINGLE' | 'AOE';
    wastedHeal?: boolean;
    refundedHeal?: boolean;
    blockedByBodyguard?: boolean;
    selfHealBlocked?: boolean;
    blockedByBothRule?: boolean;
  };
  vote?: {
    voteKind: 'MAYOR' | 'DAY' | 'RUNOFF';
    tallies: Array<{
      target: EventParticipantSnapshot;
      votes: number;
      voters?: EventParticipantSnapshot[];
    }>;
    abstainVotes: number;
    totalEligibleWeight?: number;
    isDoubleVoteDay?: boolean;
    executionStep?: 1 | 2;
    cancelledReason?: 'IMMEDIATE_WIN' | 'ALREADY_DEAD';
    majorityThreshold?: number;
    tiedCandidates?: EventParticipantSnapshot[];
  };
  roleChange?: {
    oldRoleId: string;
    newRoleId: string;
    oldFaction: Faction;
    newFaction: Faction;
    drunkRealRoleId?: string;
    inheritedWitchHealUsed?: boolean;
    inheritedWitchPoisonUsed?: boolean;
    inheritedFrom?: EventParticipantSnapshot;
  };
  delayedSourceRound?: number;
  dawnDeaths?: Array<{
    victim: EventParticipantSnapshot;
    cause: DeathCause;
    sourceRoleId?: string;
    forceReveal?: boolean;
  }>;
  lunar?: {
    eventId?: LunarEventId;
    category?: LunarEventCategory;
    titleVi?: string;
    summaryVi?: string;
    detailLineVi?: string;
    questionText?: string;
    answer?: 'YES' | 'NO' | null;
    forceReveal?: boolean;
    revealedRoleName?: string;
    targetRoleId?: string;
    targetRoleName?: string;
    coinFlipResult?: 'HEADS' | 'TAILS';
  };
  win?: {
    winner: NonNullable<WinOutcome['winner']>;
    winningPlayers: EventParticipantSnapshot[];
    coWinners?: EventParticipantSnapshot[];
    reason: string;
  };
  setup?: {
    isCrossFactionCouple?: boolean;
    drunkRealRoleId?: string;
    soloMason?: boolean;
  };
  idleNotes?: string[];
  cascadeCause?: DeathCause;
  noShotReason?: 'DOPPELGANGER_HUNTER_BY_HUNTER' | 'POISON_BLOCKED' | 'TIMEOUT_OR_SKIP';
  note?: string;
  inspectedRoleId?: string;
  inspectedFaction?: Faction;
  hitWolf?: boolean;
  killedRoleId?: string;
  isMadmanFake?: boolean;
  fakeRoleId?: string;
  rolledResultSummary?: string;
}

export interface MatchEvent {
  id: string;
  seq: number;
  roundNumber: number;
  stage: MatchLogStage;
  actionType: MatchActionType;
  visibility: MatchLogVisibility;
  actor: EventParticipantSnapshot | null;
  coActors?: EventParticipantSnapshot[];
  targets: EventParticipantSnapshot[];
  outcome: MatchEventOutcome;
  parentEventId?: string | null;
  involvedPlayerIds: PlayerId[];
  metadata?: MatchEventMetadata;
}

export interface PublicMatchLogItem {
  id: string;
  seq: number;
  roundNumber: number;
  stage: Extract<MatchLogStage, 'DAY_ANNOUNCEMENT' | 'DAY_VOTE' | 'GAME_END'>;
  actionType: MatchActionType;
  text: string;
  isHighlight: boolean;
}

export interface DeathRecord {
  playerId: PlayerId;
  roleId: string;
  roundNumber: number;
  phase: GamePhase;
  cause: DeathCause;
  cascadeDepth: number;
}

export interface MadmanFakeState {
  fakeRoleId: string;
  noiseSeed?: number;
  inspectionCount?: number;
  hasDeliveredMisinfo?: boolean;
  reportedWolfTargetIds?: PlayerId[];
  cachedInfoResults?: Record<string, string>;
  lastProtectedPlayerId?: PlayerId | null;
  lastMutedPlayerId?: PlayerId | null;
  witchHealUsed?: boolean;
  witchPoisonUsed?: boolean;
  foxLostPower?: boolean;
  piUsed?: boolean;
  troublemakerUsed?: boolean;
  vigilanteBulletsLeft?: number;
  nightRiderBoostUsed?: boolean;
  nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
  voodooChargesLeft?: number;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  seatIndex: number;
  roleId: string;
  initialRoleId: string;
  faction: Faction;
  isAlive: boolean;
  elderHp?: number; // 2 giáp cho Già làng
  voteWeight: number; // 1 mặc định, 0 cho Thằng ngốc sau lật bài, 2 cho Trưởng làng
  loverId?: PlayerId | null; // Cặp đôi Cupid
  isCrossFactionCouple?: boolean; // Tách thành Phe Thứ 3 nếu 2 người khác phe
  isMuted?: boolean;
  isCultMember?: boolean;
  isEnchanted?: boolean;
  infectedWithTetanus?: boolean;
  tetanusInfectionRound?: number;
  toughGuyBittenNight?: number | null;
  roleModelId?: PlayerId | null;
  doppelgangerTargetId?: PlayerId | null;
  companionId?: PlayerId | null;
  hoodlumTargetIds?: [PlayerId, PlayerId] | null;
  drunkRealRoleId?: string | null;
  madmanState?: MadmanFakeState;
  isDoused?: boolean;
  isInfected?: boolean;
  vigilanteBulletsLeft?: number;
  vigilanteGuiltPending?: boolean;
  delayedDeathDay?: number | null;
  delayedDeathCause?: 'ALCHEMIST_POISON' | 'SUSTAINED_FATAL' | null;
  nightRiderBoostUsed?: boolean;
  nightRiderSteerDirection?: 'LEFT' | 'RIGHT' | null;
  voodooChargesLeft?: number;
}

export interface RoomSettings {
  revealOnDeath: boolean;
  allowWolfSkip: boolean;
  allowWolfFriendlyFire: boolean;
  witchHealMode: 'SINGLE' | 'AOE';
  witchKnowsVictim: boolean;
  witchWasteHealOnEmpty: boolean;
  allowWitchSelfHeal: boolean;
  tieVoteMode: 'ESCAPE' | 'RUNOFF';
  ghostMode: boolean;
  hasMayor: boolean;
  customDeck?: Record<string, number>;

  // Variant rules - Bodyguard & Witch
  allowBodyguardSelfProtect?: boolean;
  allowWitchBothPotionsSameNight?: boolean;
  witchDoubleProtectKills?: boolean;

  // Variant rules - Seer, Cupid & Wolves
  firstNightNoKill?: boolean;
  seerRevealMode?: 'FACTION' | 'EXACT_ROLE';
  allowCupidSelfMatch?: boolean;

  // Variant rules - Day & Timing
  nightWolfTurnSeconds?: number;
  nightRoleTurnSeconds?: number;
  dayDiscussionSeconds?: number;
  autoScaleDayDiscussion?: boolean;
  dayVoteLockSeconds?: number;
  revealVoterIdentities?: boolean;
  lynchThreshold?: 'PLURALITY' | 'MAJORITY';

  // Variant rules - Hunter
  hunterShootsOnPoison?: boolean;
  allowHunterSkipShot?: boolean;

  // Variant rules - Lunar Events (Sự kiện Tuần Trăng)
  lunarEventsEnabled?: boolean;
  lunarEventCadence?: 'EVERY_DAY' | 'ALTERNATE_DAYS';
  lunarAllowSpiritism?: boolean;

  // Variant rules - Arsonist (Kẻ phóng hỏa)
  arsonistTargetKnowsDoused?: boolean;

  // Variant rules - Spellcaster (Phù thủy câm lặng)
  spellcasterAnnounceMutedPublicly?: boolean;
}

export type LunarEventCategory =
  | 'FULL_MOON'
  | 'CRESCENT'
  | 'NEW_MOON'
  | 'SPIRITISM';

export type LunarEventId =
  | 'dawns_guarantee'
  | 'midnight_echo'
  | 'neighbors_fury'
  | 'flash_trial'
  | 'open_ballot'
  | 'blood_oath'
  | 'blood_moon'
  | 'silver_shield'
  | 'misty_moon'
  | 'mirror_moon'
  | 'last_echo'
  | 'seance'
  | 'miracle'
  | 'sleepwalker'
  | 'executioner'
  | 'total_mistrust'
  | 'euphoria'
  | 'heads_or_tails'
  | 'retribution'
  | 'nightmare';

export type LunarDayVoteVariant = 'NORMAL' | 'TOTAL_MISTRUST' | 'NIGHTMARE' | 'RETRIBUTION';

export type SeanceQuestionId =
  | 'Q1_SUSPECT_ALIVE'
  | 'Q2_WOLVES_CAUSE'
  | 'Q3_NEIGHBOR_WOLF'
  | 'Q4_PROTECT_IMPORTANT';

export interface ActiveLunarAnnouncement {
  eventId: LunarEventId;
  category: LunarEventCategory;
  titleVi: string;
  summaryVi: string;
  detailLineVi: string;
  roundDrawn: number;
}

export interface LunarSeanceState {
  stage: 'PICK_QUESTION' | 'WAIT_ANSWER' | 'RESOLVED';
  mediumPlayerId: PlayerId;
  targetDeadPlayerId: PlayerId;
  selectedQuestionId: SeanceQuestionId | null;
  selectedQuestionText?: string | null;
  answer: 'YES' | 'NO' | null;
}

export interface LunarLastEchoState {
  pendingQueuePlayerIds: PlayerId[];
  activeExecutorId: PlayerId | null;
  hasPendingHunterAfter: boolean;
  hasPendingMayorAfter: boolean;
}

export interface LunarRetributionState {
  stage: 'PICK_TARGET' | 'GUARANTEE' | 'RESOLVED';
  accuserId: PlayerId;
  targetId: PlayerId | null;
  guarantorIds: PlayerId[];
}

export interface LunarNightmareState {
  queuePlayerIds: PlayerId[];
  activeVoterId: PlayerId | null;
  votes: Record<PlayerId, PlayerId | null>;
}

export interface LunarEventState {
  usedEventIds: LunarEventId[];
  currentDayEvent: ActiveLunarAnnouncement | null;
  lastNightActivatedSkillCount: number;
  neighborsFuryPlayerIds: PlayerId[];
  flashTrialActiveToday: boolean;
  openBallotActiveToday: boolean;
  bloodOathPendingToday: boolean;
  wolfDoubleKillTonight: boolean;
  bloodMoonRevealTonight: boolean;
  bloodMoonRevealedPlayerIds: PlayerId[];
  silverShieldActiveTonight: boolean;
  mistyMoonActiveTonight: boolean;
  mirrorMoonActiveTonight: boolean;
  mirrorMoonReflectedPending: boolean;
  lastEchoPermanentActive: boolean;
  lastEchoState: LunarLastEchoState | null;
  penaltyVotesNextDay: Record<PlayerId, number>;
  todayPenaltyVotes: Record<PlayerId, number>;
  seanceState: LunarSeanceState | null;
  miracleActiveTonight: boolean;
  miracleSavedPlayerId: PlayerId | null;
  silencedAbilityPlayerIds: PlayerId[];
  sleepwalkerActive: boolean;
  sleepwalkerRevealedRoleName: string | null;
  executionerPlayerId: PlayerId | null;
  dayVoteVariant: LunarDayVoteVariant;
  euphoriaActiveToday: boolean;
  euphoriaUsedToday: boolean;
  headsOrTailsActiveToday: boolean;
  lastCoinFlipResult: 'HEADS' | 'TAILS' | null;
  retributionState: LunarRetributionState | null;
  nightmareState: LunarNightmareState | null;
}

export interface NightActions {
  cupid?: { target1: PlayerId; target2: PlayerId };
  bodyguard?: { targetId: PlayerId };
  wolfPack?: {
    targets?: PlayerId[];
    isSkip?: boolean;
    individualVotes?: Record<PlayerId, PlayerId | null>; // voterId -> targetId | null (skip)
    multiVotes?: Record<PlayerId, PlayerId[]>; // voterId -> up to 2 targetIds (Wolf Cub double kill)
  };
  whiteWolf?: { targetId: PlayerId | null };
  seer?: { targetId: PlayerId };
  sorcerer?: { targetId: PlayerId };
  witch?: {
    heal?: boolean;
    healTargetId?: PlayerId | null;
    poisonTargetId?: PlayerId | null;
  };
  // Non-MVP fields kept for compatibility
  accursedWolf?: { curseTargetId: PlayerId | null };
  bigBadWolf?: { targetId: PlayerId | null };
  auraSeer?: { targetId: PlayerId };
  apprenticeSeer?: { targetId: PlayerId };
  pi?: { targetId: PlayerId | null; isSkip?: boolean };
  fox?: { targetId: PlayerId; isSkip?: boolean };
  spellcaster?: { targetId: PlayerId | null; isSkip?: boolean };
  troublemaker?: { activate?: boolean };
  piedPiper?: { targetIds: PlayerId[] };
  cultLeader?: { targetId: PlayerId | null; isSkip?: boolean };
  doppelganger?: { targetId: PlayerId };
  wildChild?: { targetId: PlayerId };
  hoodlum?: { target1: PlayerId; target2: PlayerId };
  direWolf?: { targetId: PlayerId };
  transporter?: { target1: PlayerId; target2: PlayerId; isSkip?: boolean } | { isSkip: true };
  medium?: { targetId: PlayerId | null; isSkip?: boolean };
  arsonist?: { mode: 'DOUSE'; targetIds: PlayerId[] } | { mode: 'IGNITE' } | { isSkip: true };
  plaguebearer?: { targetId: PlayerId; isSkip?: boolean };
  alchemist?: { mode: 'CLEANSE' | 'SUSTAIN' | 'POISON'; targetId: PlayerId; isSkip?: boolean };
  vigilante?: { targetId: PlayerId | null; isSkip?: boolean };
  night_rider?: { steerDirection: 'LEFT' | 'RIGHT'; patrolTargetId?: PlayerId | null; isSkip?: boolean };
  voodoo_wolf?: { targetId: PlayerId | null; isSkip?: boolean };
  madmanFakeActions?: Record<
    PlayerId,
    {
      fakeRoleId: string;
      action: Record<string, unknown>;
      foxKeptPower?: boolean;
      rolledResultSummary?: string;
      didInspect?: boolean;
      wasMisinfo?: boolean;
      reportedWolfTargetId?: PlayerId | null;
      cacheKey?: string;
      cachedResult?: string;
    }
  >;
}

export interface NightInfoResults {
  seerResult?: {
    targetId: PlayerId;
    result: SeerResult | string;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
  };
  sorcererResult?: {
    targetId: PlayerId;
    isSeer: boolean;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
  };
  auraResult?: { targetId: PlayerId; result: 'NORMAL' | 'SPECIAL' };
  piResult?: { targetId: PlayerId; hasWerewolf: boolean; inspectedPlayerIds: PlayerId[] };
  foxResult?: {
    targetId: PlayerId;
    hasWerewolf: boolean;
    inspectedPlayerIds: PlayerId[];
    keptPower?: boolean;
  };
  apprenticeSeerResult?: {
    targetId: PlayerId;
    result: SeerResult | string;
    hasWerewolf?: boolean;
    inspectedPlayerIds?: PlayerId[];
    mistyMoon?: boolean;
  };
  mediumResult?: {
    targetId: PlayerId;
    roleId: string;
    faction: Faction;
  };
}

export interface NightResolutionEvent {
  type:
    | 'PROTECTED'
    | 'WOLF_ATTACK'
    | 'WITCH_HEAL'
    | 'WITCH_POISON'
    | 'WHITE_WOLF_ATTACK'
    | 'DEATH'
    | 'SURVIVED'
    | 'AWAKENED'
    | 'TRANSPORTED'
    | 'DOUSED'
    | 'ARSONIST_IGNITE'
    | 'PLAGUE_INFECT'
    | 'PESTILENCE_AWAKEN'
    | 'PESTILENCE_KILL'
    | 'VIGILANTE_ATTACK'
    | 'PRIEST_HOLY_WATER'
    | 'ALCHEMIST_CLEANSE'
    | 'ALCHEMIST_SUSTAIN'
    | 'ALCHEMIST_POISON'
    | 'DELAYED_DEATH'
    | 'NIGHT_RIDER_BOOST_BLOCK'
    | 'NIGHT_RIDER_INTERCEPT'
    | 'NIGHT_RIDER_STEER_KILL';
  sourceRole?: string;
  targetPlayerId: PlayerId;
  isPublic: boolean;
  details?: string;
}

export interface DayState {
  discussionSecondsRemaining: number;
  voteLockRemainingSeconds: number;
  voteLocked: boolean;
  isPaused: boolean;
  extensionsUsed: number;
  ballots: Record<PlayerId, PlayerId | null>;
  runoffCandidates?: PlayerId[];
  runoffBallots?: Record<PlayerId, PlayerId | null>;
  mayorBallots?: Record<PlayerId, PlayerId | null>;
}

export interface WinOutcome {
  winner:
    | 'VILLAGER'
    | 'WEREWOLF'
    | 'TANNER'
    | 'COUPLE'
    | 'WHITE_WOLF'
    | 'ANGEL'
    | 'PIED_PIPER'
    | 'CULT_LEADER'
    | 'HOODLUM'
    | 'LONE_WOLF'
    | 'ARSONIST'
    | 'PLAGUEBEARER'
    | 'DRAW'
    | null;
  reason: string;
  winningPlayerIds: PlayerId[];
}

export type WinFaction = NonNullable<WinOutcome['winner']>;

export interface GameState {
  generation: number;
  roundNumber: number;
  phase: GamePhase;
  players: PlayerState[];
  settings: RoomSettings;
  deaths: DeathRecord[];
  lastProtectedPlayerId?: PlayerId | null;
  lastMutedPlayerId?: PlayerId | null;
  mutedPlayerId?: PlayerId | null;
  mutedPlayerIds?: PlayerId[];
  voodooSilencedPlayerId?: PlayerId | null;
  lastVoodooTargetId?: PlayerId | null;
  alphaWolfHowlUsed?: boolean;
  alphaWolfHowlActiveToday?: boolean;
  witchHealUsed: boolean;
  witchPoisonUsed: boolean;
  wolfCubDoubleKillNextNight: boolean;
  dreamWolfAwakened: boolean;
  foxLostPower: boolean;
  piUsed: boolean;
  troublemakerUsed: boolean;
  accursedWolfUsed: boolean;
  alchemistCleanseUsed?: boolean;
  alchemistSustainUsed?: boolean;
  alchemistPoisonUsed?: boolean;
  alchemistCleanseResult?: { targetId: PlayerId; hadDebuff: boolean } | null;
  pestilenceAwakened?: boolean;
  plagueLastNightInfectedIds?: PlayerId[];
  priestUsed?: boolean;
  doubleVoteDay: boolean;
  villagePowerStripped: boolean;
  bearGrowled?: boolean;
  princeRevealed?: boolean;
  mayorId: PlayerId | null;
  pendingHunterShotPlayerId?: PlayerId | null;
  pendingHunterQueue?: PlayerId[];
  pendingHunterDeathEventIds?: Record<PlayerId, string>;
  pendingMayorSuccessionPlayerId?: PlayerId | null;
  pendingMayorDeathEventIds?: Record<PlayerId, string>;
  morningAnnouncedRound?: number;
  interruptedPhaseDuringNight?: boolean;
  previousPhaseBeforeHunter?: GamePhase;
  previousPhaseBeforeMayorSuccession?: GamePhase;
  lunarState?: LunarEventState;
  dayState?: DayState;
  resolvedEvents?: NightResolutionEvent[];
  historyLogs: string[];
  eventLog: MatchEvent[];
  eventSeq: number;
}
