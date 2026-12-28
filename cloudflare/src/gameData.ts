export const INITIAL_ENERGY = 1000;
export const ENERGY_REFILL_RATE = 1;
export const MAX_OFFLINE_SECONDS = 3 * 3600;
export const MAX_CARD_LEVEL = 25;

export const DAILY_REWARD_BASE = 1000;
export const DAILY_REWARD_STEP = 500;
export const DAILY_REWARD_MAX_STEP_DAY = 120;

export const DAILY_CIPHER_REWARD = 1000000;
export const DAILY_COMBO_REWARD = 5000000;

export const REFERRAL_REWARD_REFERRER = 5000;
export const REFERRAL_REWARD_REFEREE = 2500;

export const AIRDROP_WEIGHTS = {
  COINS: 0.0001,
  PPH_PER_1000: 0.5,
  REFERRALS: 50,
  TASKS: 20,
  AD_TASK: 15,
  STREAK: 30,
  VERIFIED_MULTIPLIER: 1.5,
  UNVERIFIED_MULTIPLIER: 0.8,
  MIN_ALLOCATION: 0
} as const;

export function getAdCompletionsCount(adCompletions?: Record<string, number> | null): number {
  if (!adCompletions || typeof adCompletions !== 'object') return 0;
  const stored = Math.max(0, Math.floor(Number(adCompletions._totalCount) || 0));
  const legacyCount = Object.keys(adCompletions).filter((k) => !k.startsWith('_')).length;
  return Math.max(stored, legacyCount);
}

export function calculateAirdropAllocation(params: {
  coins?: number;
  passiveIncomeRate?: number;
  referralCount?: number;
  completedTasksCount?: number;
  adCompletionsCount?: number;
  dailyStreak?: number;
  isVerified?: boolean;
  verifiedMultiplier?: number;
  unverifiedMultiplier?: number;
  adTaskBonus?: number;
}) {
  const coinsWeight = Math.max(0, Number(params.coins) || 0) * AIRDROP_WEIGHTS.COINS;
  const pphPerHour = Math.floor(Math.max(0, Number(params.passiveIncomeRate) || 0) * 3600);
  const pphWeight = (pphPerHour / 1000) * AIRDROP_WEIGHTS.PPH_PER_1000;
  const referralBonus = Math.max(0, Number(params.referralCount) || 0) * AIRDROP_WEIGHTS.REFERRALS;
  const taskBonus = Math.max(0, Number(params.completedTasksCount) || 0) * AIRDROP_WEIGHTS.TASKS;
  const effectiveAdBonus =
    Number.isFinite(Number(params.adTaskBonus)) && Number(params.adTaskBonus) >= 0
      ? Math.floor(Number(params.adTaskBonus))
      : AIRDROP_WEIGHTS.AD_TASK;
  const adBonus = Math.max(0, Math.floor(Number(params.adCompletionsCount) || 0)) * effectiveAdBonus;
  const streakBonus = Math.max(0, Number(params.dailyStreak) || 0) * AIRDROP_WEIGHTS.STREAK;

  const verifiedMult =
    Number.isFinite(Number(params.verifiedMultiplier)) && Number(params.verifiedMultiplier) > 0
      ? Number(params.verifiedMultiplier)
      : AIRDROP_WEIGHTS.VERIFIED_MULTIPLIER;
  const unverifiedMult =
    Number.isFinite(Number(params.unverifiedMultiplier)) && Number(params.unverifiedMultiplier) > 0
      ? Number(params.unverifiedMultiplier)
      : AIRDROP_WEIGHTS.UNVERIFIED_MULTIPLIER;

  const rawScore = coinsWeight + pphWeight + referralBonus + taskBonus + adBonus + streakBonus;
  const multiplier = params.isVerified ? verifiedMult : unverifiedMult;
  const total = Math.max(AIRDROP_WEIGHTS.MIN_ALLOCATION, Math.floor(rawScore * multiplier));

  return { pphPerHour, adBonus, multiplier, total };
}

export const BOOST_COSTS = {
  multiTap: 5000,
  energyLimit: 10000,
  rechargeSpeed: 20000
} as const;

export const LEVELS = [
  { level: 1, upgradeCost: 0, tapValue: 1, maxEnergy: 1000, passiveRate: 0.25 },
  { level: 2, upgradeCost: 50000, tapValue: 2, maxEnergy: 3000, passiveRate: 0.5 },
  { level: 3, upgradeCost: 250000, tapValue: 5, maxEnergy: 6000, passiveRate: 1.5 },
  { level: 4, upgradeCost: 1000000, tapValue: 10, maxEnergy: 12000, passiveRate: 4 },
  { level: 5, upgradeCost: 5000000, tapValue: 20, maxEnergy: 25000, passiveRate: 12 },
  { level: 6, upgradeCost: 25000000, tapValue: 50, maxEnergy: 60000, passiveRate: 35 },
  { level: 7, upgradeCost: 125000000, tapValue: 100, maxEnergy: 150000, passiveRate: 100 },
  { level: 8, upgradeCost: 600000000, tapValue: 250, maxEnergy: 400000, passiveRate: 300 },
  { level: 9, upgradeCost: 2500000000, tapValue: 500, maxEnergy: 1000000, passiveRate: 900 },
  { level: 10, upgradeCost: 10000000000, tapValue: 1000, maxEnergy: 2500000, passiveRate: 2500 }
];

export const MINE_CARDS_MAP: Record<string, { baseCost: number; baseProfit: number }> = {
  n_quantum: { baseCost: 500, baseProfit: 25 },
  n_ai_rig: { baseCost: 2000, baseProfit: 80 },
  n_validator: { baseCost: 10000, baseProfit: 320 },
  n_sentinel: { baseCost: 50000, baseProfit: 1250 },
  n_cluster: { baseCost: 150000, baseProfit: 3200 },
  n_darknet: { baseCost: 400000, baseProfit: 7000 },
  n_genesis: { baseCost: 1000000, baseProfit: 14000 },
  n_singularity: { baseCost: 5000000, baseProfit: 52000 },
  d_harvester: { baseCost: 1000, baseProfit: 45 },
  d_flash: { baseCost: 5000, baseProfit: 180 },
  d_amm: { baseCost: 25000, baseProfit: 700 },
  d_vault: { baseCost: 75000, baseProfit: 1750 },
  d_arbitrage: { baseCost: 250000, baseProfit: 4800 },
  d_derivative: { baseCost: 1000000, baseProfit: 13500 },
  d_liquid: { baseCost: 2500000, baseProfit: 29000 },
  c_copilot: { baseCost: 1500, baseProfit: 60 },
  c_ml_core: { baseCost: 25000, baseProfit: 680 },
  c_agent: { baseCost: 100000, baseProfit: 2200 },
  c_encryption: { baseCost: 300000, baseProfit: 5400 },
  c_shield: { baseCost: 800000, baseProfit: 11500 },
  c_dns: { baseCost: 2000000, baseProfit: 24000 },
  c_zk_proof: { baseCost: 10000000, baseProfit: 90000 },
  s_uplink: { baseCost: 100000, baseProfit: 2400 },
  s_orbital: { baseCost: 500000, baseProfit: 8200 },
  s_solar: { baseCost: 2500000, baseProfit: 31000 },
  s_deep_space: { baseCost: 10000000, baseProfit: 95000 },
  s_starfleet: { baseCost: 50000000, baseProfit: 350000 }
};

export const TASKS_MAP: Record<string, { reward: number; type: 'telegram' | 'invite'; requiredInvites?: number }> = {
  tg_join: { reward: 500, type: 'telegram' },
  invite_3: { reward: 2000, type: 'invite', requiredInvites: 3 },
  invite_10: { reward: 15000, type: 'invite', requiredInvites: 10 },
  invite_25: { reward: 50000, type: 'invite', requiredInvites: 25 },
  invite_50: { reward: 125000, type: 'invite', requiredInvites: 50 },
  invite_100: { reward: 300000, type: 'invite', requiredInvites: 100 }
};

export const getDailyStreakReward = (streakBeforeClaim: number): number => {
  const cappedIndex = Math.min(Math.max(0, streakBeforeClaim), DAILY_REWARD_MAX_STEP_DAY - 1);
  return DAILY_REWARD_BASE + cappedIndex * DAILY_REWARD_STEP;
};

export const getCardUpgradeCost = (baseCost: number, currentLevel: number): number =>
  Math.floor(baseCost * Math.pow(1.75, Math.max(0, currentLevel)));

export const getCardTotalProfit = (baseProfit: number, level: number): number => {
  if (level <= 0) return 0;
  return Math.floor(baseProfit * Math.pow(level, 1.32));
};

export const calculatePassiveRate = (level: number, mineCards: Record<string, number> = {}): number => {
  const currentLevel = LEVELS.find((l) => l.level === level) || LEVELS[0];
  let cardIncomePerHour = 0;
  for (const [id, cardLevel] of Object.entries(mineCards)) {
    const card = MINE_CARDS_MAP[id];
    if (card && cardLevel > 0) {
      cardIncomePerHour += getCardTotalProfit(card.baseProfit, cardLevel);
    }
  }
  return currentLevel.passiveRate + cardIncomePerHour / 3600;
};

export const calculateMaxEnergy = (level: number, energyLimitBoost: number = 1): number => {
  const baseEnergy = LEVELS.find((l) => l.level === level)?.maxEnergy || 1000;
  return baseEnergy + Math.max(0, (energyLimitBoost || 1) - 1) * 500;
};

export const isSameDay = (ts1: number | null | undefined, ts2: number, tzOffsetMinutes: number = 0): boolean => {
  if (!ts1) return false;
  const clampedOffset = Math.max(-840, Math.min(840, Math.floor(tzOffsetMinutes || 0))) * 60 * 1000;
  const d1 = new Date(ts1 - clampedOffset);
  const d2 = new Date(ts2 - clampedOffset);
  return d1.getUTCFullYear() === d2.getUTCFullYear() &&
         d1.getUTCMonth() === d2.getUTCMonth() &&
         d1.getUTCDate() === d2.getUTCDate();
};

export const isYesterday = (ts: number | null | undefined, now: number, tzOffsetMinutes: number = 0): boolean => {
  if (!ts) return false;
  const clampedOffset = Math.max(-840, Math.min(840, Math.floor(tzOffsetMinutes || 0))) * 60 * 1000;
  const yesterday = new Date(now - clampedOffset - 24 * 60 * 60 * 1000);
  const d = new Date(ts - clampedOffset);
  return d.getUTCFullYear() === yesterday.getUTCFullYear() &&
         d.getUTCMonth() === yesterday.getUTCMonth() &&
         d.getUTCDate() === yesterday.getUTCDate();
};

export const getEffectiveDailyStreak = (
  lastDailyReward: number | null | undefined,
  savedStreak: number,
  now: number,
  tzOffsetMinutes: number = 0
): number => {
  if (!lastDailyReward) return 0;
  if (isSameDay(lastDailyReward, now, tzOffsetMinutes)) return savedStreak;
  if (isYesterday(lastDailyReward, now, tzOffsetMinutes)) return savedStreak;
  return 0;
};
