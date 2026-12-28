export const INITIAL_ENERGY = 1000;
export const BOT_USERNAME = 'SatoCryp_bot';
export const ENERGY_REFILL_RATE = 1; // energy per second
export const COINS_PER_TAP = 1;

export const TASKS = [
  { id: 'tg_join', title: 'Join our Telegram Channel', reward: 500, type: 'telegram', link: 'https://t.me/SatoCryp' },
  { id: 'invite_3', title: 'Invite 3 Friends', reward: 2000, type: 'invite', requiredInvites: 3 },
  { id: 'invite_10', title: 'Invite 10 Friends', reward: 15000, type: 'invite', requiredInvites: 10 },
  { id: 'invite_25', title: 'Invite 25 Friends', reward: 50000, type: 'invite', requiredInvites: 25 },
  { id: 'invite_50', title: 'Invite 50 Friends', reward: 125000, type: 'invite', requiredInvites: 50 },
  { id: 'invite_100', title: 'Invite 100 Friends', reward: 300000, type: 'invite', requiredInvites: 100 },
];

export const DAILY_REWARD_BASE = 1000;
export const DAILY_REWARD_STEP = 500;
export const DAILY_REWARD_MAX_STEP_DAY = 120; // Scales up to Day 120 (60,500), then maintains 60,500/day on Day 121+
export const getDailyStreakReward = (streakBeforeClaim: number): number => {
  const cappedIndex = Math.min(Math.max(0, streakBeforeClaim), DAILY_REWARD_MAX_STEP_DAY - 1);
  return DAILY_REWARD_BASE + (cappedIndex * DAILY_REWARD_STEP);
};
export const MAX_CARD_LEVEL = 25;

export const REFERRAL_REWARD_REFERRER = 5000;
export const REFERRAL_REWARD_REFEREE = 2500;

export const DAILY_CIPHER_REWARD = 1000000; // 1M for cipher
export const DAILY_COMBO_REWARD = 5000000; // 5M for combo

export const SATO_ALLOCATION_CONFIG = {
  COIN_WEIGHT: 0.0001,
  PPH_PER_1000_WEIGHT: 0.5,
  REFERRAL_BONUS: 50,
  TASK_BONUS: 20,
  AD_TASK_BONUS: 15,
  STREAK_BONUS: 30,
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

export function calculateSatoAllocation(params: {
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
  const coinsWeight = Math.max(0, Number(params.coins) || 0) * SATO_ALLOCATION_CONFIG.COIN_WEIGHT;
  const pphPerHour = Math.floor(Math.max(0, Number(params.passiveIncomeRate) || 0) * 3600);
  const pphWeight = (pphPerHour / 1000) * SATO_ALLOCATION_CONFIG.PPH_PER_1000_WEIGHT;
  const referralBonus = Math.max(0, Number(params.referralCount) || 0) * SATO_ALLOCATION_CONFIG.REFERRAL_BONUS;
  const taskBonus = Math.max(0, Number(params.completedTasksCount) || 0) * SATO_ALLOCATION_CONFIG.TASK_BONUS;
  const effectiveAdBonus =
    Number.isFinite(Number(params.adTaskBonus)) && Number(params.adTaskBonus) >= 0
      ? Math.floor(Number(params.adTaskBonus))
      : SATO_ALLOCATION_CONFIG.AD_TASK_BONUS;
  const adBonus = Math.max(0, Math.floor(Number(params.adCompletionsCount) || 0)) * effectiveAdBonus;
  const streakBonus = Math.max(0, Number(params.dailyStreak) || 0) * SATO_ALLOCATION_CONFIG.STREAK_BONUS;

  const verifiedMult =
    Number.isFinite(Number(params.verifiedMultiplier)) && Number(params.verifiedMultiplier) > 0
      ? Number(params.verifiedMultiplier)
      : SATO_ALLOCATION_CONFIG.VERIFIED_MULTIPLIER;
  const unverifiedMult =
    Number.isFinite(Number(params.unverifiedMultiplier)) && Number(params.unverifiedMultiplier) > 0
      ? Number(params.unverifiedMultiplier)
      : SATO_ALLOCATION_CONFIG.UNVERIFIED_MULTIPLIER;

  const rawScore = coinsWeight + pphWeight + referralBonus + taskBonus + adBonus + streakBonus;
  const multiplier = params.isVerified ? verifiedMult : unverifiedMult;
  const total = Math.max(SATO_ALLOCATION_CONFIG.MIN_ALLOCATION, Math.floor(rawScore * multiplier));

  return {
    coinsWeight,
    pphPerHour,
    pphWeight,
    referralBonus,
    taskBonus,
    adBonus,
    streakBonus,
    rawScore,
    multiplier,
    verifiedMult,
    unverifiedMult,
    adTaskUnitBonus: effectiveAdBonus,
    total
  };
}

export const AIRDROP_CONFIG = {
  MIN_TRANSACTION_AMOUNT: 0.1, // Exactly 0.1 GRAM
  ADMIN_TON_ADDRESS: "UQCOm226BaYcBEJY4Lm4fw5Vk4LT7G_aChSi5xs8G3bKb47J", // Admin's dedicated SatoCryp Fee TON/GRAM wallet
  WEIGHTS: {
    COINS: SATO_ALLOCATION_CONFIG.COIN_WEIGHT,
    PPH_PER_1000: SATO_ALLOCATION_CONFIG.PPH_PER_1000_WEIGHT,
    REFERRALS: SATO_ALLOCATION_CONFIG.REFERRAL_BONUS,
    TASKS: SATO_ALLOCATION_CONFIG.TASK_BONUS,
    AD_TASK: SATO_ALLOCATION_CONFIG.AD_TASK_BONUS,
    STREAK: SATO_ALLOCATION_CONFIG.STREAK_BONUS
  },
  VERIFICATION_FEE_TON: "0.1"
};

export const TOKEN_CONFIG = {
  NAME: 'SatoCryp Token',
  SYMBOL: '$SATO',
  TOTAL_SUPPLY: 10000000000, // 10 Billion $SATO
  ESTIMATED_LISTING_PRICE_USD: 0.0005, // $0.0005 realistic initial listing price
  TGE_TARGET_TIMESTAMP: Date.parse('2027-02-16T00:00:00Z'), // Fixed TGE target timestamp (adjust before launch)
  NETWORK: 'TON Network',
  DEX_PARTNERS: ['STON.fi', 'DeDust.io'],
  TOKENOMICS: [
    { label: 'Community Airdrop', percentage: 60, tokens: 6000000000, color: '#f3ba2f', desc: 'Direct reward to players based on activity, PPH & verification' },
    { label: 'DEX Liquidity Pool', percentage: 18, tokens: 1800000000, color: '#2d9cdb', desc: 'Permanently locked liquidity on STON.fi & DeDust for trading' },
    { label: 'Ecosystem & Staking Vaults', percentage: 12, tokens: 1200000000, color: '#a855f7', desc: 'Yield rewards for locking and staking $SATO in-app' },
    { label: 'Marketing & Strategic Listings', percentage: 10, tokens: 1000000000, color: '#22c55e', desc: 'Exchange listings, security audits, and partnership campaigns' }
  ],
  ROADMAP: [
    { 
      phase: 1, 
      title: 'Phase 1: Mining & Community Genesis', 
      status: 'completed', 
      period: 'Q1-Q2 2026', 
      items: ['Telegram Mini App Launch', 'Tap-to-Earn & Passive Profit Engine', 'Referral Network & Daily Cipher/Combo', 'Community Growth (100K+ Miners)'] 
    },
    { 
      phase: 2, 
      title: 'Phase 2: Sybil Audit & TON Verification', 
      status: 'active', 
      period: 'Current Phase', 
      items: ['TON Connect 2.0 Web3 Integration', '0.1 GRAM On-Chain Identity Verification', 'Bot & Multi-Account Sybil Filter Engine', 'Live Token Allocation Estimator'] 
    },
    { 
      phase: 3, 
      title: 'Phase 3: Snapshot & Token Generation (TGE)', 
      status: 'upcoming', 
      period: 'Q1 2027', 
      items: ['Final In-Game Balances Snapshot', '$SATO Jetton Smart Contract Deployment', 'On-Chain Token Claiming Activation', 'Community Distribution Initiation'] 
    },
    { 
      phase: 4, 
      title: 'Phase 4: DEX Listing & Staking Ecosystem', 
      status: 'upcoming', 
      period: 'Q2 2027', 
      items: ['STON.fi & DeDust.io Liquidity Pools Open', 'CoinGecko & CoinMarketCap Tracking', 'In-App Staking Vaults & Governance', 'CEX Tier-1 Exchange Expansion'] 
    }
  ]
};

export const BOOST_COSTS = {
  multiTap: 5000,
  energyLimit: 10000,
  rechargeSpeed: 20000
};

export const LEVELS = [
  { level: 1, name: 'Bronze', upgradeCost: 0, tapValue: 1, maxEnergy: 1000, passiveRate: 0.25 },
  { level: 2, name: 'Silver', upgradeCost: 50000, tapValue: 2, maxEnergy: 3000, passiveRate: 0.5 },
  { level: 3, name: 'Gold', upgradeCost: 250000, tapValue: 5, maxEnergy: 6000, passiveRate: 1.5 },
  { level: 4, name: 'Platinum', upgradeCost: 1000000, tapValue: 10, maxEnergy: 12000, passiveRate: 4 },
  { level: 5, name: 'Diamond', upgradeCost: 5000000, tapValue: 20, maxEnergy: 25000, passiveRate: 12 },
  { level: 6, name: 'Epic', upgradeCost: 25000000, tapValue: 50, maxEnergy: 60000, passiveRate: 35 },
  { level: 7, name: 'Legendary', upgradeCost: 125000000, tapValue: 100, maxEnergy: 150000, passiveRate: 100 },
  { level: 8, name: 'Master', upgradeCost: 600000000, tapValue: 250, maxEnergy: 400000, passiveRate: 300 },
  { level: 9, name: 'Grandmaster', upgradeCost: 2500000000, tapValue: 500, maxEnergy: 1000000, passiveRate: 900 },
  { level: 10, name: 'God Mode', upgradeCost: 10000000000, tapValue: 1000, maxEnergy: 2500000, passiveRate: 2500 },
];

export interface MineCard {
  id: string;
  name: string;
  category: 'Nodes' | 'DeFi' | 'CoreTech' | 'Space';
  baseCost: number;
  baseProfit: number; // profit per hour at level 1
  description: string;
  image?: string;
  requiredLevel?: number;
}

// Long-term sustainable scaling: upgrade cost grows faster (1.75^lvl) than PPH (lvl^1.32)
export const getCardUpgradeCost = (baseCost: number, currentLevel: number): number => {
  return Math.floor(baseCost * Math.pow(1.75, Math.max(0, currentLevel)));
};

export const getCardTotalProfit = (baseProfit: number, level: number): number => {
  if (level <= 0) return 0;
  return Math.floor(baseProfit * Math.pow(level, 1.32));
};

export const MINE_CARDS: MineCard[] = [
  // Nodes
  { id: 'n_quantum', name: 'Quantum Node', category: 'Nodes', baseCost: 500, baseProfit: 25, description: 'Next-gen subatomic computing node' },
  { id: 'n_ai_rig', name: 'AI Miner Rig', category: 'Nodes', baseCost: 2000, baseProfit: 80, description: 'Neural hash verification unit' },
  { id: 'n_validator', name: 'PoS Validator', category: 'Nodes', baseCost: 10000, baseProfit: 320, description: 'Decentralized consensus validator' },
  { id: 'n_sentinel', name: 'Sentinel Relay', category: 'Nodes', baseCost: 50000, baseProfit: 1250, description: 'Encrypted network relay station' },
  { id: 'n_cluster', name: 'Cloud Hash Cluster', category: 'Nodes', baseCost: 150000, baseProfit: 3200, description: 'Scalable distributed compute array' },
  { id: 'n_darknet', name: 'Darknet Compute', category: 'Nodes', baseCost: 400000, baseProfit: 7000, description: 'Anonymous high-speed hash engine' },
  { id: 'n_genesis', name: 'Genesis Rig', category: 'Nodes', baseCost: 1000000, baseProfit: 14000, description: 'Foundational bedrock mining rig' },
  { id: 'n_singularity', name: 'Singularity Core', category: 'Nodes', baseCost: 5000000, baseProfit: 52000, description: 'Infinite scalability mining core' },

  // DeFi
  { id: 'd_harvester', name: 'Yield Harvester', category: 'DeFi', baseCost: 1000, baseProfit: 45, description: 'Automated liquidity yield optimizer' },
  { id: 'd_flash', name: 'Flash Loan Engine', category: 'DeFi', baseCost: 5000, baseProfit: 180, description: 'Zero-collateral instant liquidity protocol' },
  { id: 'd_amm', name: 'AMM Router', category: 'DeFi', baseCost: 25000, baseProfit: 700, description: 'Decentralized exchange routing protocol' },
  { id: 'd_vault', name: 'Synthetic Vault', category: 'DeFi', baseCost: 75000, baseProfit: 1750, description: 'Multi-asset synthetic yield vault' },
  { id: 'd_arbitrage', name: 'Arbitrage Matrix', category: 'DeFi', baseCost: 250000, baseProfit: 4800, description: 'Cross-chain price divergence sniper' },
  { id: 'd_derivative', name: 'Derivative Engine', category: 'DeFi', baseCost: 1000000, baseProfit: 13500, description: 'Advanced perpetual futures protocol' },
  { id: 'd_liquid', name: 'Liquid Staking Hub', category: 'DeFi', baseCost: 2500000, baseProfit: 29000, description: 'Unstake without locking periods' },

  // CoreTech
  { id: 'c_copilot', name: 'Neural Copilot', category: 'CoreTech', baseCost: 1500, baseProfit: 60, description: 'Autonomous AI assistant for developers' },
  { id: 'c_ml_core', name: 'ML Core Processor', category: 'CoreTech', baseCost: 25000, baseProfit: 680, description: 'Deep learning pattern recognition' },
  { id: 'c_agent', name: 'Autonomous Agent', category: 'CoreTech', baseCost: 100000, baseProfit: 2200, description: 'Self-executing smart contract agent' },
  { id: 'c_encryption', name: 'Quantum Encryption', category: 'CoreTech', baseCost: 300000, baseProfit: 5400, description: 'Unbreakable cryptographic shield' },
  { id: 'c_shield', name: 'Contract Firewall', category: 'CoreTech', baseCost: 800000, baseProfit: 11500, description: 'Real-time exploit prevention system' },
  { id: 'c_dns', name: 'Decentralized DNS', category: 'CoreTech', baseCost: 2000000, baseProfit: 24000, description: 'Censorship-resistant domain routing' },
  { id: 'c_zk_proof', name: 'ZK Proof Engine', category: 'CoreTech', baseCost: 10000000, baseProfit: 90000, description: 'Zero-knowledge privacy verification' },

  // Space
  { id: 's_uplink', name: 'Satellite Uplink', category: 'Space', baseCost: 100000, baseProfit: 2400, description: 'Low-earth orbit crypto transceiver' },
  { id: 's_orbital', name: 'Orbital Relay', category: 'Space', baseCost: 500000, baseProfit: 8200, description: 'Space-based transaction relay station' },
  { id: 's_solar', name: 'Solar Array Grid', category: 'Space', baseCost: 2500000, baseProfit: 31000, description: 'Infinite clean energy mining array' },
  { id: 's_deep_space', name: 'Deep Space Miner', category: 'Space', baseCost: 10000000, baseProfit: 95000, description: 'Asteroid belt resource extractor' },
  { id: 's_starfleet', name: 'Starfleet Gateway', category: 'Space', baseCost: 50000000, baseProfit: 350000, description: 'Interplanetary blockchain gateway' },
];
