import {
  AIRDROP_WEIGHTS,
  BOOST_COSTS,
  calculateAirdropAllocation,
  DAILY_CIPHER_REWARD,
  DAILY_COMBO_REWARD,
  ENERGY_REFILL_RATE,
  getAdCompletionsCount,
  INITIAL_ENERGY,
  LEVELS,
  MAX_CARD_LEVEL,
  MAX_OFFLINE_SECONDS,
  MINE_CARDS_MAP,
  REFERRAL_REWARD_REFEREE,
  REFERRAL_REWARD_REFERRER,
  TASKS_MAP,
  calculateMaxEnergy,
  calculatePassiveRate,
  getCardTotalProfit,
  getCardUpgradeCost,
  getDailyStreakReward,
  getEffectiveDailyStreak,
  isSameDay
} from './gameData';
import {
  JwtPayload,
  signJwt,
  timingSafeEqualStr,
  timingSafePasswordMatch,
  verifyJwt,
  verifyTelegramInitData
} from './crypto';

export interface Env {
  DB: D1Database;
  TG_BOT_TOKEN: string;
  JWT_SECRET: string;
  ADMIN_EMAIL: string;
  ADMIN_PASSWORD: string;
  ALLOWED_ORIGINS?: string;
  ALLOW_DEV_GUEST?: string;
  INIT_DATA_MAX_AGE_SEC?: string;
  ADMIN_TON_ADDRESS?: string;
  VERIFICATION_FEE_NANOTON?: string;
  APP_URL?: string;
  BOT_USERNAME?: string;
  TG_WEBHOOK_SECRET?: string;
}

const DEFAULT_ADMIN_TON_ADDRESS = 'UQCOm226BaYcBEJY4Lm4fw5Vk4LT7G_aChSi5xs8G3bKb47J';
const DEFAULT_VERIFICATION_FEE_NANOTON = 100000000n; // 0.1 GRAM
const DEFAULT_APP_URL = 'https://satocryp.xyz';
const DEFAULT_BOT_USERNAME = 'SatoCryp_bot';
const PAYMENT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

interface DbUserRow {
  uid: string;
  telegram_id: number;
  username: string;
  first_name: string;
  coins: number;
  total_coins: number;
  energy: number;
  max_energy: number;
  last_energy_update: number;
  passive_income_rate: number;
  last_passive_income_update: number;
  wallet_address: string | null;
  ton_wallet: string | null;
  referral_code: string;
  referred_by: string | null;
  referral_count: number;
  completed_tasks_json: string;
  last_daily_reward: number | null;
  last_ad_view: number | null;
  ad_completions_json: string;
  daily_streak: number;
  level: number;
  mine_cards_json: string;
  last_active: number;
  status: 'active' | 'banned';
  last_sync: number;
  is_verified: number;
  verification_tx_hash: string | null;
  airdrop_score: number;
  claimed_tokens: number;
  staked_positions_json: string;
  daily_cipher_json: string;
  daily_combo_json: string;
  boosts_json: string;
  created_at: number;
}

interface DbSettingsRow {
  id: string;
  referrer_reward: number;
  referee_reward: number;
  passive_commission: number;
  ads_enabled: number;
  ad_tasks_json: string;
  tg_channel_id: string;
  daily_cipher_word: string;
  daily_cipher_reward: number;
  daily_combo_cards_json: string;
  daily_combo_reward: number;
  airdrop_message: string;
  airdrop_status: string;
  updated_at: number;
  updated_by: string | null;
}

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapUserRow(row: DbUserRow) {
  return {
    uid: row.uid,
    telegramId: Number(row.telegram_id) || 0,
    username: row.username || 'Player',
    firstName: row.first_name || 'Player',
    coins: Number(row.coins) || 0,
    totalCoins: Number(row.total_coins) || 0,
    energy: Number(row.energy) || 0,
    maxEnergy: Number(row.max_energy) || INITIAL_ENERGY,
    lastEnergyUpdate: Number(row.last_energy_update) || 0,
    passiveIncomeRate: Number(row.passive_income_rate) || 0,
    lastPassiveIncomeUpdate: Number(row.last_passive_income_update) || 0,
    walletAddress: row.wallet_address || null,
    tonWallet: row.ton_wallet || undefined,
    referralCode: row.referral_code || row.uid,
    referredBy: row.referred_by || null,
    referralCount: Number(row.referral_count) || 0,
    completedTasks: safeJsonParse<string[]>(row.completed_tasks_json, []),
    lastDailyReward: row.last_daily_reward ?? null,
    lastAdView: row.last_ad_view ?? null,
    adCompletions: safeJsonParse<Record<string, number>>(row.ad_completions_json, {}),
    dailyStreak: Number(row.daily_streak) || 0,
    level: Number(row.level) || 1,
    mineCards: safeJsonParse<Record<string, number>>(row.mine_cards_json, {}),
    lastActive: Number(row.last_active) || 0,
    status: row.status === 'banned' ? 'banned' : 'active',
    lastSync: Number(row.last_sync) || 0,
    isVerified: !!row.is_verified,
    verificationTxHash: row.verification_tx_hash || undefined,
    airdropScore: Number(row.airdrop_score) || 0,
    claimedTokens: Number(row.claimed_tokens) || 0,
    stakedPositions: safeJsonParse<Record<string, any>>(row.staked_positions_json, {}),
    dailyCipher: (() => {
      const parsed = safeJsonParse(row.daily_cipher_json, { word: '', isCompleted: false, lastUpdated: Date.now() });
      return { word: '', isCompleted: !!parsed.isCompleted, lastUpdated: Number(parsed.lastUpdated) || Date.now() };
    })(),
    dailyCombo: safeJsonParse(row.daily_combo_json, { cards: [], claimed: false, lastUpdated: Date.now() }),
    boosts: safeJsonParse(row.boosts_json, { multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 })
  };
}

interface AirdropConfigMeta {
  verifiedMultiplier: number;
  unverifiedMultiplier: number;
  airdropAdBonus: number;
}

const DEFAULT_AIRDROP_CONFIG: AirdropConfigMeta = {
  verifiedMultiplier: AIRDROP_WEIGHTS.VERIFIED_MULTIPLIER,
  unverifiedMultiplier: AIRDROP_WEIGHTS.UNVERIFIED_MULTIPLIER,
  airdropAdBonus: AIRDROP_WEIGHTS.AD_TASK
};

function mapSettingsRow(
  row: DbSettingsRow | null,
  hasBotToken: boolean,
  includeAdminMeta: boolean = false,
  airdropConfig: AirdropConfigMeta = DEFAULT_AIRDROP_CONFIG
) {
  const base: any = {
    referrerReward: row ? Number(row.referrer_reward) : REFERRAL_REWARD_REFERRER,
    refereeReward: row ? Number(row.referee_reward) : REFERRAL_REWARD_REFEREE,
    passiveCommission: row ? Number(row.passive_commission) : 10,
    adsEnabled: row ? !!row.ads_enabled : true,
    adTasks: row ? safeJsonParse<any[]>(row.ad_tasks_json, []) : [],
    tgChannelId: row?.tg_channel_id || '@SatoCryp',
    dailyCipherReward: row ? Number(row.daily_cipher_reward) : DAILY_CIPHER_REWARD,
    dailyComboReward: row ? Number(row.daily_combo_reward) : DAILY_COMBO_REWARD,
    airdropMessage: row?.airdrop_message || 'Airdrop eligibility depends on total coins, passive profit, referrals, tasks, Watch & Earn, and daily streaks. Verify your wallet to unlock the higher multiplier.',
    airdropStatus: row?.airdrop_status || 'paused',
    verifiedMultiplier: airdropConfig.verifiedMultiplier,
    unverifiedMultiplier: airdropConfig.unverifiedMultiplier,
    airdropAdBonus: airdropConfig.airdropAdBonus,
    tgBotConfigured: hasBotToken
  };
  if (includeAdminMeta) {
    base.dailyCipherWord = row?.daily_cipher_word || 'SATO';
    base.dailyComboCards = row ? safeJsonParse<string[]>(row.daily_combo_cards_json, []) : [];
    if (row) {
      base.updatedAt = row.updated_at;
      base.updatedBy = row.updated_by;
    }
  }
  return base;
}

function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowedRaw = (env.ALLOWED_ORIGINS || '*').trim();
  let allowOrigin = '*';
  if (allowedRaw !== '*') {
    const allowedList = allowedRaw.split(',').map((s) => s.trim()).filter(Boolean);
    allowOrigin = allowedList.includes(origin) ? origin : allowedList[0] || '*';
  }
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '86400'
  };
}

function jsonResponse(
  data: any,
  status: number,
  corsHeaders: Record<string, string>,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...corsHeaders,
      ...extraHeaders
    }
  });
}

async function readJsonBody<T = any>(request: Request): Promise<T> {
  try {
    return (await request.json()) as T;
  } catch {
    return {} as T;
  }
}

async function getBearerAuth(request: Request, env: Env): Promise<JwtPayload | null> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) return null;
  const token = authHeader.slice(7).trim();
  if (!token || !env.JWT_SECRET) return null;
  return verifyJwt(token, env.JWT_SECRET);
}

async function getSettingsRow(env: Env): Promise<DbSettingsRow | null> {
  return env.DB.prepare('SELECT * FROM settings WHERE id = ?').bind('global').first<DbSettingsRow>();
}

function sanitizeMultiplier(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.round(Math.min(10, Math.max(0.1, num)) * 100) / 100;
}

function sanitizeAdBonus(raw: unknown, fallback: number): number {
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.min(10000, Math.floor(num));
}

async function getAirdropConfig(env: Env): Promise<AirdropConfigMeta> {
  const row = await env.DB.prepare('SELECT airdrop_message FROM settings WHERE id = ?')
    .bind('airdrop_config')
    .first<{ airdrop_message: string }>();
  if (!row?.airdrop_message) return DEFAULT_AIRDROP_CONFIG;
  const parsed = safeJsonParse<Partial<AirdropConfigMeta>>(row.airdrop_message, {});
  return {
    verifiedMultiplier: sanitizeMultiplier(parsed.verifiedMultiplier, DEFAULT_AIRDROP_CONFIG.verifiedMultiplier),
    unverifiedMultiplier: sanitizeMultiplier(parsed.unverifiedMultiplier, DEFAULT_AIRDROP_CONFIG.unverifiedMultiplier),
    airdropAdBonus: sanitizeAdBonus(parsed.airdropAdBonus, DEFAULT_AIRDROP_CONFIG.airdropAdBonus)
  };
}

function computeOfflineProgress(user: ReturnType<typeof mapUserRow>, now: number, tzOffsetMinutes: number = 0) {
  const level = user.level || 1;
  const mineCards = user.mineCards || {};
  const boosts = user.boosts || { multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 };

  const currentRate = calculatePassiveRate(level, mineCards);
  const currentMaxEnergy = calculateMaxEnergy(level, boosts.energyLimit || 1);

  const lastPassiveTs = user.lastPassiveIncomeUpdate || user.lastActive || now;
  const passiveSeconds = Math.min(MAX_OFFLINE_SECONDS, Math.max(0, Math.floor((now - lastPassiveTs) / 1000)));
  const offlineIncome = passiveSeconds >= 1 ? currentRate * passiveSeconds : 0;

  const lastEnergyTs = user.lastEnergyUpdate || user.lastActive || now;
  const energySeconds = Math.min(MAX_OFFLINE_SECONDS, Math.max(0, Math.floor((now - lastEnergyTs) / 1000)));
  const refillRate = ENERGY_REFILL_RATE * (boosts.rechargeSpeed || 1);
  const nextEnergy = Math.min(currentMaxEnergy, Math.max(0, user.energy || 0) + refillRate * energySeconds);

  const cipher = user.dailyCipher || { word: 'SATO', isCompleted: false, lastUpdated: now };
  const nextCipher = isSameDay(cipher.lastUpdated, now, tzOffsetMinutes)
    ? cipher
    : { ...cipher, isCompleted: false, lastUpdated: now };

  const combo = user.dailyCombo || { cards: [], claimed: false, lastUpdated: now };
  const nextCombo = isSameDay(combo.lastUpdated, now, tzOffsetMinutes)
    ? combo
    : { cards: [], claimed: false, lastUpdated: now };

  const nextStreak = getEffectiveDailyStreak(user.lastDailyReward, user.dailyStreak || 0, now, tzOffsetMinutes);

  return {
    ...user,
    coins: Math.max(0, user.coins + offlineIncome),
    totalCoins: Math.max(0, user.totalCoins + offlineIncome),
    energy: nextEnergy,
    maxEnergy: currentMaxEnergy,
    passiveIncomeRate: currentRate,
    lastPassiveIncomeUpdate: now,
    lastEnergyUpdate: now,
    dailyCipher: nextCipher,
    dailyCombo: nextCombo,
    dailyStreak: nextStreak,
    lastActive: now,
    offlineIncome
  };
}

function getMaxAllowedCoinGain(
  prev: ReturnType<typeof mapUserRow>,
  nextRate: number,
  now: number,
  adBonus: number = 0
): number {
  const prevTs = prev.lastSync || prev.lastPassiveIncomeUpdate || now;
  const elapsedSec = Math.min(MAX_OFFLINE_SECONDS + 180, Math.max(180, Math.floor((now - prevTs) / 1000) + 180));
  const effRate = Math.max(prev.passiveIncomeRate || 0, nextRate || 0);
  const tapBurst = Math.max(prev.maxEnergy || 1000, 1000) * 2.5;
  return effRate * elapsedSec + tapBurst + adBonus + 50000;
}

async function handleTelegramAuth(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!env.JWT_SECRET) {
    return jsonResponse({ error: 'Server JWT_SECRET is not configured' }, 500, cors);
  }
  const body = await readJsonBody<{ initData?: string; startParam?: string; tzOffsetMinutes?: number; guestId?: string }>(request);
  const maxAge = Number(env.INIT_DATA_MAX_AGE_SEC || 86400);
  const now = Date.now();
  const tzOffset = Number(body.tzOffsetMinutes) || 0;

  let uid: string;
  let telegramId = 0;
  let username = 'Player';
  let firstName = 'Player';
  let startParam = body.startParam || null;

  if (body.initData) {
    const verified = await verifyTelegramInitData(body.initData, env.TG_BOT_TOKEN, maxAge);
    if (!verified.ok) {
      return jsonResponse({ error: verified.error }, 401, cors);
    }
    telegramId = verified.data.user.id;
    uid = `tg_${telegramId}`;
    username = verified.data.user.username || verified.data.user.first_name || 'Player';
    firstName = verified.data.user.first_name || 'Player';
    startParam = verified.data.startParam || startParam;
  } else if (env.ALLOW_DEV_GUEST === 'true') {
    const safeGuest = String(body.guestId || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
    uid = safeGuest ? `guest_${safeGuest}` : `guest_${crypto.randomUUID().slice(0, 12)}`;
    username = 'DevGuest';
    firstName = 'Guest';
  } else {
    return jsonResponse({ error: 'Valid Telegram initData is required to sign in.' }, 401, cors);
  }

  const [settingsRow, airdropConfig] = await Promise.all([
    getSettingsRow(env),
    getAirdropConfig(env)
  ]);
  const settings = mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN, false, airdropConfig);

  let row = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>();

  // Safety lookup by telegram_id in case legacy migrated row existed under an older UID
  if (!row && telegramId > 0) {
    row = await env.DB.prepare('SELECT * FROM users WHERE telegram_id = ? LIMIT 1').bind(telegramId).first<DbUserRow>();
    if (row) {
      uid = row.uid;
    }
  }

  if (!row) {
    let referredBy: string | null = null;
    if (startParam && startParam.startsWith('ref_')) {
      const refCandidate = startParam.slice(4).trim();
      if (refCandidate && refCandidate !== uid && /^[a-zA-Z0-9_-]{3,128}$/.test(refCandidate)) {
        const refRow = await env.DB.prepare('SELECT uid, telegram_id FROM users WHERE uid = ? LIMIT 1')
          .bind(refCandidate)
          .first<{ uid: string; telegram_id: number }>();
        if (refRow && (telegramId === 0 || refRow.telegram_id !== telegramId)) {
          referredBy = refRow.uid;
        }
      }
    }

    const initialCoins = referredBy ? settings.refereeReward : 0;
    const defaultCipher = JSON.stringify({ word: '', isCompleted: false, lastUpdated: now });
    const defaultCombo = JSON.stringify({ cards: [], claimed: false, lastUpdated: now });
    const defaultBoosts = JSON.stringify({ multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 });

    const statements: D1PreparedStatement[] = [
      env.DB.prepare(
        `INSERT INTO users (
          uid, telegram_id, username, first_name, coins, total_coins,
          energy, max_energy, last_energy_update, passive_income_rate, last_passive_income_update,
          wallet_address, ton_wallet, referral_code, referred_by, referral_count,
          completed_tasks_json, last_daily_reward, last_ad_view, ad_completions_json,
          daily_streak, level, mine_cards_json, last_active, status, last_sync,
          is_verified, verification_tx_hash, airdrop_score, claimed_tokens,
          staked_positions_json, daily_cipher_json, daily_combo_json, boosts_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, 0, '[]', NULL, NULL, '{}', 0, 1, '{}', ?, 'active', ?, 0, NULL, 0, 0, '{}', ?, ?, ?, ?)`
      ).bind(
        uid, telegramId, username, firstName, initialCoins, initialCoins,
        INITIAL_ENERGY, LEVELS[0].maxEnergy, now, LEVELS[0].passiveRate, now,
        uid, referredBy, now, now,
        defaultCipher, defaultCombo, defaultBoosts, now
      )
    ];

    if (referredBy) {
      statements.push(
        env.DB.prepare(
          'UPDATE users SET referral_count = referral_count + 1, coins = coins + ?, total_coins = total_coins + ? WHERE uid = ?'
        ).bind(settings.referrerReward, settings.referrerReward, referredBy)
      );
    }

    await env.DB.batch(statements);
    row = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(uid).first<DbUserRow>();
  } else {
    const mapped = mapUserRow(row);
    if (mapped.status === 'banned') {
      const token = await signJwt({ sub: mapped.uid, role: 'user', tgId: mapped.telegramId }, env.JWT_SECRET, 7 * 86400);
      return jsonResponse({ token, user: mapped, settings }, 200, cors);
    }

    const updated = computeOfflineProgress(
      { ...mapped, username: telegramId > 0 ? username : mapped.username, firstName: telegramId > 0 ? firstName : mapped.firstName },
      now,
      tzOffset
    );

    const shouldWrite =
      updated.offlineIncome >= 5 ||
      updated.username !== mapped.username ||
      updated.firstName !== mapped.firstName ||
      updated.dailyStreak !== mapped.dailyStreak ||
      updated.dailyCipher.isCompleted !== mapped.dailyCipher.isCompleted ||
      updated.dailyCombo.claimed !== mapped.dailyCombo.claimed;

    if (shouldWrite) {
      await env.DB.prepare(
        `UPDATE users SET
          username = ?, first_name = ?, coins = ?, total_coins = ?, energy = ?, max_energy = ?,
          passive_income_rate = ?, last_energy_update = ?, last_passive_income_update = ?,
          daily_cipher_json = ?, daily_combo_json = ?, daily_streak = ?, last_active = ?, last_sync = ?
         WHERE uid = ?`
      )
        .bind(
          updated.username, updated.firstName, updated.coins, updated.totalCoins,
          updated.energy, updated.maxEnergy, updated.passiveIncomeRate,
          now, now,
          JSON.stringify(updated.dailyCipher), JSON.stringify(updated.dailyCombo),
          updated.dailyStreak, now, now, uid
        )
        .run();
    }

    const token = await signJwt({ sub: updated.uid, role: 'user', tgId: updated.telegramId }, env.JWT_SECRET, 7 * 86400);
    return jsonResponse({ token, user: updated, settings }, 200, cors);
  }

  if (!row) {
    return jsonResponse({ error: 'Failed to create or load user' }, 500, cors);
  }
  const userObj = mapUserRow(row);
  const token = await signJwt({ sub: userObj.uid, role: 'user', tgId: userObj.telegramId }, env.JWT_SECRET, 7 * 86400);
  return jsonResponse({ token, user: userObj, settings }, 200, cors);
}

async function requireUser(request: Request, env: Env): Promise<{ auth: JwtPayload; row: DbUserRow } | null> {
  const auth = await getBearerAuth(request, env);
  if (!auth) return null;
  const row = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(auth.sub).first<DbUserRow>();
  if (!row) return null;
  return { auth, row };
}

async function handleSync(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const body = await readJsonBody<any>(request);
  const now = Date.now();
  const nextCoins = Number.isFinite(Number(body.coins)) ? Math.max(0, Number(body.coins)) : prev.coins;
  const nextTotalCoins = Number.isFinite(Number(body.totalCoins))
    ? Math.max(prev.totalCoins, nextCoins, Number(body.totalCoins))
    : Math.max(prev.totalCoins, nextCoins);
  const maxEnergy = calculateMaxEnergy(prev.level, prev.boosts?.energyLimit || 1);
  const nextEnergy = Number.isFinite(Number(body.energy))
    ? Math.max(0, Math.min(maxEnergy, Number(body.energy)))
    : prev.energy;
  const nextWallet = typeof body.walletAddress === 'string' && body.walletAddress.length <= 128
    ? body.walletAddress
    : prev.walletAddress;

  const rate = calculatePassiveRate(prev.level, prev.mineCards);
  const maxGain = getMaxAllowedCoinGain(prev, rate, now, 0);
  const clampedCoins = Math.min(nextCoins, prev.coins + maxGain);
  const clampedTotal = Math.max(clampedCoins, Math.min(nextTotalCoins, prev.totalCoins + maxGain));

  const statements: D1PreparedStatement[] = [
    env.DB.prepare(
      `UPDATE users SET
        coins = ?, total_coins = ?, energy = ?, max_energy = ?, passive_income_rate = ?,
        last_energy_update = ?, last_passive_income_update = ?, wallet_address = ?,
        last_active = ?, last_sync = ?
       WHERE uid = ?`
    ).bind(
      clampedCoins, clampedTotal, nextEnergy, maxEnergy, rate,
      now, now, nextWallet, now, now, prev.uid
    )
  ];

  // Batched referrer passive commission
  if (prev.referredBy && prev.referredBy !== prev.uid) {
    const settingsRow = await getSettingsRow(env);
    const commissionPct = settingsRow ? Number(settingsRow.passive_commission) : 10;
    const elapsedSec = Math.min(MAX_OFFLINE_SECONDS, Math.max(0, Math.floor((now - (prev.lastSync || now)) / 1000)));
    const commission = Math.floor(rate * elapsedSec * (commissionPct / 100));
    if (commission >= 5 && commission <= 500000) {
      statements.push(
        env.DB.prepare('UPDATE users SET coins = coins + ?, total_coins = total_coins + ? WHERE uid = ?')
          .bind(commission, commission, prev.referredBy)
      );
    }
  }

  await env.DB.batch(statements);
  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleLevelUp(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const prev = computeOfflineProgress(mapUserRow(ctx.row), Date.now());
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const body = await readJsonBody<{ clientCoins?: number }>(request);
  const rate = calculatePassiveRate(prev.level, prev.mineCards);
  const maxGain = getMaxAllowedCoinGain(mapUserRow(ctx.row), rate, Date.now());
  const availableCoins = Number.isFinite(Number(body.clientCoins))
    ? Math.min(Math.max(prev.coins, Number(body.clientCoins)), prev.coins + maxGain)
    : prev.coins;

  const nextLevel = LEVELS.find((l) => l.level === prev.level + 1);
  if (!nextLevel) return jsonResponse({ error: 'Max level reached' }, 400, cors);
  if (availableCoins < nextLevel.upgradeCost) {
    return jsonResponse({ error: 'Not enough coins', user: prev }, 400, cors);
  }

  const now = Date.now();
  const nextCoins = Math.max(0, availableCoins - nextLevel.upgradeCost);
  const nextTotal = Math.max(prev.totalCoins, availableCoins);
  const nextMaxEnergy = calculateMaxEnergy(nextLevel.level, prev.boosts?.energyLimit || 1);
  const nextRate = calculatePassiveRate(nextLevel.level, prev.mineCards);

  await env.DB.prepare(
    `UPDATE users SET
      coins = ?, total_coins = ?, level = ?, max_energy = ?, energy = ?, passive_income_rate = ?,
      last_energy_update = ?, last_passive_income_update = ?, last_active = ?, last_sync = ?
     WHERE uid = ?`
  )
    .bind(nextCoins, nextTotal, nextLevel.level, nextMaxEnergy, nextMaxEnergy, nextRate, now, now, now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleBuyCard(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ cardId?: string; clientCoins?: number; tzOffsetMinutes?: number }>(request);
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = computeOfflineProgress(mapUserRow(ctx.row), now, tzOffset);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const cardId = String(body.cardId || '');
  const card = MINE_CARDS_MAP[cardId];
  if (!card) return jsonResponse({ error: 'Invalid card' }, 400, cors);

  const currentLevel = prev.mineCards[cardId] || 0;
  if (currentLevel >= MAX_CARD_LEVEL) return jsonResponse({ error: 'Card is already at max level' }, 400, cors);

  const upgradeCost = getCardUpgradeCost(card.baseCost, currentLevel);
  const rate = calculatePassiveRate(prev.level, prev.mineCards);
  const maxGain = getMaxAllowedCoinGain(mapUserRow(ctx.row), rate, now);
  const availableCoins = Number.isFinite(Number(body.clientCoins))
    ? Math.min(Math.max(prev.coins, Number(body.clientCoins)), prev.coins + maxGain)
    : prev.coins;

  if (availableCoins < upgradeCost) {
    return jsonResponse({ error: 'Not enough coins', user: prev }, 400, cors);
  }

  const settingsRow = await getSettingsRow(env);
  const comboCardTargets = settingsRow ? safeJsonParse<string[]>(settingsRow.daily_combo_cards_json, []) : [];

  const nextCards = { ...prev.mineCards, [cardId]: currentLevel + 1 };
  const nextRate = calculatePassiveRate(prev.level, nextCards);
  const nextCoins = Math.max(0, availableCoins - upgradeCost);
  const nextTotal = Math.max(prev.totalCoins, availableCoins);

  const isTodayCombo = isSameDay(prev.dailyCombo?.lastUpdated, now, tzOffset);
  let comboCards = isTodayCombo ? [...(prev.dailyCombo?.cards || [])] : [];
  const comboClaimed = isTodayCombo ? !!prev.dailyCombo?.claimed : false;
  if (comboCardTargets.includes(cardId) && !comboCards.includes(cardId)) {
    comboCards.push(cardId);
  }
  const nextCombo = { cards: comboCards, claimed: comboClaimed, lastUpdated: now };

  await env.DB.prepare(
    `UPDATE users SET
      coins = ?, total_coins = ?, mine_cards_json = ?, passive_income_rate = ?,
      daily_combo_json = ?, last_passive_income_update = ?, last_active = ?, last_sync = ?
     WHERE uid = ?`
  )
    .bind(nextCoins, nextTotal, JSON.stringify(nextCards), nextRate, JSON.stringify(nextCombo), now, now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleBoost(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ type?: 'multiTap' | 'energyLimit' | 'rechargeSpeed' | 'fullRefill'; clientCoins?: number; tzOffsetMinutes?: number }>(request);
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = computeOfflineProgress(mapUserRow(ctx.row), now, tzOffset);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const boosts = { ...prev.boosts };
  if (body.type === 'fullRefill') {
    const refillsToday = isSameDay(boosts.lastFullRefill, now, tzOffset) ? (boosts.refillsToday || 0) : 0;
    if (refillsToday >= 6) {
      return jsonResponse({ error: 'Daily limit reached (6/6). Come back tomorrow!' }, 400, cors);
    }
    const maxEnergy = calculateMaxEnergy(prev.level, boosts.energyLimit || 1);
    boosts.refillsToday = refillsToday + 1;
    boosts.lastFullRefill = now;
    await env.DB.prepare(
      'UPDATE users SET energy = ?, max_energy = ?, boosts_json = ?, last_energy_update = ?, last_active = ?, last_sync = ? WHERE uid = ?'
    )
      .bind(maxEnergy, maxEnergy, JSON.stringify(boosts), now, now, now, prev.uid)
      .run();
    const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
    return jsonResponse({ user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
  }

  const boostType = body.type;
  if (!boostType || !(boostType in BOOST_COSTS)) {
    return jsonResponse({ error: 'Invalid boost type' }, 400, cors);
  }
  const currentLvl = boosts[boostType] || 1;
  const cost = BOOST_COSTS[boostType] * Math.pow(3.0, currentLvl - 1);
  const rate = calculatePassiveRate(prev.level, prev.mineCards);
  const maxGain = getMaxAllowedCoinGain(mapUserRow(ctx.row), rate, now);
  const availableCoins = Number.isFinite(Number(body.clientCoins))
    ? Math.min(Math.max(prev.coins, Number(body.clientCoins)), prev.coins + maxGain)
    : prev.coins;

  if (availableCoins < cost) {
    return jsonResponse({ error: 'Not enough coins', user: prev }, 400, cors);
  }

  boosts[boostType] = currentLvl + 1;
  const nextCoins = Math.max(0, availableCoins - cost);
  const nextTotal = Math.max(prev.totalCoins, availableCoins);
  const nextMaxEnergy = calculateMaxEnergy(prev.level, boosts.energyLimit || 1);

  await env.DB.prepare(
    'UPDATE users SET coins = ?, total_coins = ?, boosts_json = ?, max_energy = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(nextCoins, nextTotal, JSON.stringify(boosts), nextMaxEnergy, now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleDailyReward(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ tzOffsetMinutes?: number }>(request);
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  if (isSameDay(prev.lastDailyReward, now, tzOffset)) {
    return jsonResponse({ error: 'Already claimed today', alreadyClaimed: true, user: prev }, 400, cors);
  }

  const effectiveStreak = getEffectiveDailyStreak(prev.lastDailyReward, prev.dailyStreak || 0, now, tzOffset);
  const reward = getDailyStreakReward(effectiveStreak);
  const nextStreak = effectiveStreak + 1;

  await env.DB.prepare(
    'UPDATE users SET coins = coins + ?, total_coins = total_coins + ?, daily_streak = ?, last_daily_reward = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(reward, reward, nextStreak, now, now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ reward, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleCipher(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ word?: string; tzOffsetMinutes?: number }>(request);
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  if (prev.dailyCipher?.isCompleted && isSameDay(prev.dailyCipher?.lastUpdated, now, tzOffset)) {
    return jsonResponse({ error: 'Daily cipher already claimed today', user: prev }, 400, cors);
  }

  const settingsRow = await getSettingsRow(env);
  const expectedWord = String(settingsRow?.daily_cipher_word || 'SATO').trim().toUpperCase();
  const submittedWord = String(body.word || '').trim().toUpperCase();
  if (!submittedWord || submittedWord !== expectedWord) {
    return jsonResponse({ error: 'Incorrect cipher word' }, 400, cors);
  }

  const reward = Math.floor(settingsRow ? Number(settingsRow.daily_cipher_reward) || DAILY_CIPHER_REWARD : DAILY_CIPHER_REWARD);
  const nextCipher = { word: '', isCompleted: true, lastUpdated: now };

  await env.DB.prepare(
    'UPDATE users SET coins = coins + ?, total_coins = total_coins + ?, daily_cipher_json = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(reward, reward, JSON.stringify(nextCipher), now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ reward, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleCombo(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ tzOffsetMinutes?: number }>(request);
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const isToday = isSameDay(prev.dailyCombo?.lastUpdated, now, tzOffset);
  if (isToday && prev.dailyCombo?.claimed) {
    return jsonResponse({ error: 'Daily combo already claimed today', user: prev }, 400, cors);
  }
  const todayCards = isToday ? prev.dailyCombo?.cards || [] : [];
  if (todayCards.length < 3) {
    return jsonResponse({ error: 'Complete all 3 combo cards first', user: prev }, 400, cors);
  }

  const settingsRow = await getSettingsRow(env);
  const settings = mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN);
  const reward = Math.floor(settings.dailyComboReward || DAILY_COMBO_REWARD);
  const nextCombo = { cards: todayCards, claimed: true, lastUpdated: now };

  await env.DB.prepare(
    'UPDATE users SET coins = coins + ?, total_coins = total_coins + ?, daily_combo_json = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(reward, reward, JSON.stringify(nextCombo), now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ reward, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleTask(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ taskId?: string }>(request);
  const taskId = String(body.taskId || '');
  const task = TASKS_MAP[taskId];
  if (!task) return jsonResponse({ error: 'Unknown task' }, 400, cors);

  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);
  if (prev.completedTasks.includes(taskId)) {
    return jsonResponse({ error: 'Task already completed', alreadyCompleted: true, user: prev }, 400, cors);
  }

  if (task.type === 'invite') {
    const required = task.requiredInvites || 0;
    if ((prev.referralCount || 0) < required) {
      return jsonResponse({ error: `You need ${required} friends. Currently: ${prev.referralCount || 0}` }, 400, cors);
    }
  } else if (task.type === 'telegram') {
    const settingsRow = await getSettingsRow(env);
    const channelId = settingsRow?.tg_channel_id || '@SatoCryp';
    // Server-side Telegram membership check — TG_BOT_TOKEN never leaves Cloudflare!
    if (env.TG_BOT_TOKEN && channelId && prev.telegramId > 0) {
      try {
        const tgRes = await fetch(
          `https://api.telegram.org/bot${env.TG_BOT_TOKEN}/getChatMember?chat_id=${encodeURIComponent(channelId)}&user_id=${prev.telegramId}`
        );
        const tgData = (await tgRes.json()) as any;
        const memberStatus = tgData?.result?.status;
        if (!tgData?.ok || !['member', 'administrator', 'creator'].includes(memberStatus)) {
          return jsonResponse({ error: `Please join ${channelId} channel first!` }, 400, cors);
        }
      } catch {
        return jsonResponse({ error: 'Could not verify channel membership. Please try again.' }, 502, cors);
      }
    }
  }

  const nextTasks = [...prev.completedTasks, taskId];
  const now = Date.now();
  await env.DB.prepare(
    'UPDATE users SET coins = coins + ?, total_coins = total_coins + ?, completed_tasks_json = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(task.reward, task.reward, JSON.stringify(nextTasks), now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ reward: task.reward, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

async function handleAdReward(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ adId?: string; tzOffsetMinutes?: number }>(request);
  const adId = String(body.adId || '');
  const tzOffset = Number(body.tzOffsetMinutes) || 0;
  const now = Date.now();
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  const settingsRow = await getSettingsRow(env);
  const settings = mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN);
  if (!settings.adsEnabled) return jsonResponse({ error: 'Ads are currently disabled' }, 400, cors);

  const adTask = (settings.adTasks || []).find((t: any) => t.id === adId);
  if (!adTask) return jsonResponse({ error: 'Ad task not found' }, 404, cors);

  if (prev.adCompletions?.[adId] && isSameDay(prev.adCompletions[adId], now, tzOffset)) {
    return jsonResponse({ error: 'Ad already watched today', user: prev }, 400, cors);
  }

  const reward = Math.max(0, Math.min(500000, Math.floor(Number(adTask.reward) || 0)));
  const prevTotalAds = getAdCompletionsCount(prev.adCompletions);
  const nextCompletions = {
    ...(prev.adCompletions || {}),
    [adId]: now,
    _totalCount: prevTotalAds + 1
  };

  await env.DB.prepare(
    'UPDATE users SET coins = coins + ?, total_coins = total_coins + ?, last_ad_view = ?, ad_completions_json = ?, last_active = ?, last_sync = ? WHERE uid = ?'
  )
    .bind(reward, reward, now, JSON.stringify(nextCompletions), now, now, prev.uid)
    .run();

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  return jsonResponse({ reward, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
}

function normalizeTonAddress(rawAddr: string | null | undefined): string {
  const input = String(rawAddr || '').trim();
  if (!input) return '';

  // Already raw format: "workchain:64-hex"
  const rawMatch = input.match(/^(-?\d+):([0-9a-fA-F]{64})$/);
  if (rawMatch) {
    return `${parseInt(rawMatch[1], 10)}:${rawMatch[2].toLowerCase()}`;
  }

  // Friendly base64 / base64url TEP-2 address (48 chars -> 36 bytes)
  try {
    const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    if (bin.length !== 36) return input.toLowerCase();
    const bytes = new Uint8Array(36);
    for (let i = 0; i < 36; i++) bytes[i] = bin.charCodeAt(i);
    // Workchain is signed int8 at byte index 1
    const wc = bytes[1] > 127 ? bytes[1] - 256 : bytes[1];
    let hex = '';
    for (let i = 2; i < 34; i++) {
      hex += bytes[i].toString(16).padStart(2, '0');
    }
    return `${wc}:${hex}`;
  } catch {
    return input.toLowerCase();
  }
}

function escapeHtml(text: string): string {
  return String(text || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

interface OnChainPaymentMatch {
  txHash: string;
  amountNanoton: string;
  timestampMs: number;
  provider: 'tonapi' | 'toncenter';
}

async function findOnChainGramPayment(
  env: Env,
  senderWalletRaw: string,
  excludeUid: string
): Promise<{ match: OnChainPaymentMatch | null; providerReachable: boolean }> {
  const receiverAddress = (env.ADMIN_TON_ADDRESS || DEFAULT_ADMIN_TON_ADDRESS).trim();
  const minFee = BigInt(env.VERIFICATION_FEE_NANOTON || DEFAULT_VERIFICATION_FEE_NANOTON.toString());
  const expectedSender = normalizeTonAddress(senderWalletRaw);
  const expectedReceiver = normalizeTonAddress(receiverAddress);
  const now = Date.now();
  let providerReachable = false;

  if (!expectedSender || !expectedReceiver) {
    return { match: null, providerReachable: true };
  }

  const isHashAlreadyUsed = async (txHash: string): Promise<boolean> => {
    const cleanProof = `ONCHAIN_TON_${txHash}`;
    const existing = await env.DB.prepare(
      'SELECT uid FROM users WHERE verification_tx_hash = ? AND uid != ? LIMIT 1'
    )
      .bind(cleanProof, excludeUid)
      .first<{ uid: string }>();
    return !!existing;
  };

  // 1) Primary: TonAPI v2
  try {
    const res = await fetch(
      `https://tonapi.io/v2/blockchain/accounts/${encodeURIComponent(receiverAddress)}/transactions?limit=30`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      providerReachable = true;
      const data: any = await res.json();
      const txs: any[] = Array.isArray(data?.transactions) ? data.transactions : [];
      for (const tx of txs) {
        if (tx?.success === false || tx?.aborted === true) continue;
        const inMsg = tx?.in_msg;
        if (!inMsg || inMsg.bounced === true) continue;
        const source = normalizeTonAddress(inMsg?.source?.address);
        const dest = normalizeTonAddress(inMsg?.destination?.address);
        if (source !== expectedSender || (dest && dest !== expectedReceiver)) continue;
        let value = 0n;
        try {
          value = BigInt(String(inMsg.value || '0'));
        } catch {
          continue;
        }
        if (value < minFee) continue;
        const utimeSec = Number(tx?.utime || 0);
        const txTimeMs = utimeSec > 0 ? utimeSec * 1000 : now;
        if (now - txTimeMs > PAYMENT_MAX_AGE_MS) continue;
        const txHash = String(tx?.hash || '').trim();
        if (!txHash) continue;
        if (await isHashAlreadyUsed(txHash)) continue;
        return {
          match: { txHash, amountNanoton: value.toString(), timestampMs: txTimeMs, provider: 'tonapi' },
          providerReachable: true
        };
      }
    }
  } catch (err) {
    console.warn('TonAPI check failed:', err);
  }

  // 2) Fallback: Toncenter v2
  try {
    const res = await fetch(
      `https://toncenter.com/api/v2/getTransactions?address=${encodeURIComponent(receiverAddress)}&limit=30`,
      { headers: { Accept: 'application/json' } }
    );
    if (res.ok) {
      providerReachable = true;
      const data: any = await res.json();
      const txs: any[] = Array.isArray(data?.result) ? data.result : [];
      for (const tx of txs) {
        const inMsg = tx?.in_msg;
        if (!inMsg) continue;
        const source = normalizeTonAddress(inMsg?.source);
        const dest = normalizeTonAddress(inMsg?.destination);
        if (source !== expectedSender || (dest && dest !== expectedReceiver)) continue;
        let value = 0n;
        try {
          value = BigInt(String(inMsg.value || '0'));
        } catch {
          continue;
        }
        if (value < minFee) continue;
        const utimeSec = Number(tx?.utime || 0);
        const txTimeMs = utimeSec > 0 ? utimeSec * 1000 : now;
        if (now - txTimeMs > PAYMENT_MAX_AGE_MS) continue;
        const txHash = String(tx?.transaction_id?.hash || '').trim();
        if (!txHash) continue;
        if (await isHashAlreadyUsed(txHash)) continue;
        return {
          match: { txHash, amountNanoton: value.toString(), timestampMs: txTimeMs, provider: 'toncenter' },
          providerReachable: true
        };
      }
    }
  } catch (err) {
    console.warn('Toncenter check failed:', err);
  }

  return { match: null, providerReachable };
}

async function handleVerifyWallet(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ txHash?: string; walletAddress?: string }>(request);
  const prev = mapUserRow(ctx.row);
  if (prev.status === 'banned') return jsonResponse({ error: 'Account banned' }, 403, cors);

  if (prev.isVerified) {
    return jsonResponse({ verified: true, user: prev }, 200, cors);
  }

  const walletAddress =
    typeof body.walletAddress === 'string' && body.walletAddress.trim().length > 10 && body.walletAddress.trim().length <= 128
      ? body.walletAddress.trim()
      : (prev.walletAddress || '').trim();

  if (!walletAddress) {
    return jsonResponse({ error: 'Please connect your TON wallet first.' }, 400, cors);
  }

  const clientProof = String(body.txHash || '').trim().slice(0, 200);
  const { match, providerReachable } = await findOnChainGramPayment(env, walletAddress, prev.uid);

  if (match) {
    const proofToStore = `ONCHAIN_TON_${match.txHash}`;
    await env.DB.prepare(
      'UPDATE users SET verification_tx_hash = ?, is_verified = 1, wallet_address = ?, last_sync = ? WHERE uid = ?'
    )
      .bind(proofToStore, walletAddress, Date.now(), prev.uid)
      .run();

    const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
    return jsonResponse({ verified: true, user: updatedRow ? mapUserRow(updatedRow) : prev }, 200, cors);
  }

  // Record pending proof for admin review visibility without ever auto-verifying unconfirmed payments
  if (clientProof && !prev.verificationTxHash?.startsWith('ONCHAIN_TON_')) {
    const pendingProof = clientProof.startsWith('PENDING_TON_') ? clientProof : `PENDING_TON_${clientProof}`;
    await env.DB.prepare(
      'UPDATE users SET verification_tx_hash = ?, wallet_address = ?, last_sync = ? WHERE uid = ?'
    )
      .bind(pendingProof.slice(0, 256), walletAddress, Date.now(), prev.uid)
      .run();
  }

  const updatedRow = await env.DB.prepare('SELECT * FROM users WHERE uid = ?').bind(prev.uid).first<DbUserRow>();
  const msg = providerReachable
    ? 'Payment not confirmed on blockchain yet. If you just paid, please wait a few seconds and tap Re-check.'
    : 'Blockchain verification service is temporarily busy. Please try Re-check in a moment.';

  return jsonResponse(
    {
      verified: false,
      pending: true,
      error: msg,
      user: updatedRow ? mapUserRow(updatedRow) : prev
    },
    202,
    cors
  );
}

async function handleTelegramWebhook(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (env.TG_WEBHOOK_SECRET) {
    const headerSecret = request.headers.get('X-Telegram-Bot-Api-Secret-Token') || '';
    if (!timingSafeEqualStr(headerSecret, env.TG_WEBHOOK_SECRET)) {
      return jsonResponse({ error: 'Forbidden' }, 403, cors);
    }
  }

  if (!env.TG_BOT_TOKEN) {
    return jsonResponse({ ok: true, skipped: 'missing_bot_token' }, 200, cors);
  }

  const update = await readJsonBody<any>(request);
  const message = update?.message;
  const chatId = message?.chat?.id;
  const text = String(message?.text || '').trim();

  if (!chatId || !text.startsWith('/start')) {
    return jsonResponse({ ok: true }, 200, cors);
  }

  const parts = text.split(/\s+/);
  const startParam = (parts[1] || '').trim().slice(0, 128);
  const firstName = escapeHtml(String(message?.from?.first_name || 'Miner').slice(0, 48));

  const appUrl = (env.APP_URL || DEFAULT_APP_URL).replace(/\/+$/, '');
  const botUsername = (env.BOT_USERNAME || DEFAULT_BOT_USERNAME).replace(/^@/, '');
  const settingsRow = await getSettingsRow(env);
  const rawChannel = String(settingsRow?.tg_channel_id || '@SatoCryp').trim();
  const channelUsername = rawChannel.replace(/^https?:\/\/t\.me\//i, '').replace(/^@/, '');
  const channelUrl = channelUsername && !/^-?\d+$/.test(channelUsername)
    ? `https://t.me/${channelUsername}`
    : 'https://t.me/SatoCryp';

  const playButton = startParam
    ? {
        text: '🚀 Play SatoCryp',
        url: `https://t.me/${botUsername}?startapp=${encodeURIComponent(startParam)}`
      }
    : {
        text: '🚀 Play SatoCryp',
        web_app: { url: appUrl }
      };

  const caption = [
    `👋 <b>Welcome to SatoCryp, ${firstName}!</b>`,
    '',
    '⚡ Tap to mine coins, upgrade your Profit/Hour cards, solve Daily Cipher & Combo, and unlock your <b>$SATO</b> airdrop allocation.',
    '',
    startParam
      ? '🎁 <b>Referral link detected!</b> Tap <b>Play SatoCryp</b> below to claim your welcome bonus!'
      : '👇 Tap below to start mining right now!'
  ].join('\n');

  const replyMarkup = {
    inline_keyboard: [
      [playButton],
      [{ text: '📢 Join Official Channel', url: channelUrl }]
    ]
  };

  try {
    const photoRes = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendPhoto`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        photo: `${appUrl}/welcome-banner.jpg?v=2`,
        caption,
        parse_mode: 'HTML',
        reply_markup: replyMarkup
      })
    });
    if (!photoRes.ok) {
      await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: chatId,
          text: caption,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
          reply_markup: replyMarkup
        })
      });
    }
  } catch (err) {
    console.error('Telegram webhook send failed:', err);
  }

  return jsonResponse({ ok: true }, 200, cors);
}

async function handleAdminSetTelegramWebhook(
  request: Request,
  env: Env,
  cors: Record<string, string>,
  workerOrigin: string
): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  if (!env.TG_BOT_TOKEN) {
    return jsonResponse({ error: 'TG_BOT_TOKEN secret is missing in Cloudflare Worker.' }, 400, cors);
  }

  const webhookUrl = `${workerOrigin}/api/telegram/webhook`;
  const payload: Record<string, any> = {
    url: webhookUrl,
    allowed_updates: ['message']
  };
  if (env.TG_WEBHOOK_SECRET) {
    payload.secret_token = env.TG_WEBHOOK_SECRET;
  }

  const res = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/setWebhook`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  const data: any = await res.json().catch(() => ({}));
  if (!res.ok || !data?.ok) {
    return jsonResponse({ error: data?.description || 'Failed to register Telegram webhook.' }, 502, cors);
  }

  return jsonResponse({ ok: true, webhookUrl, welcomeBanner: 'welcome-banner.jpg?v=2', version: '2026-12-27' }, 200, cors);
}

async function handleLeaderboard(env: Env, cors: Record<string, string>): Promise<Response> {
  const result = await env.DB.prepare(
    `SELECT uid, username, coins, level FROM users WHERE status != 'banned' ORDER BY coins DESC LIMIT 50`
  ).all<{ uid: string; username: string; coins: number; level: number }>();

  return jsonResponse(
    { leaderboard: result.results || [] },
    200,
    cors,
    { 'Cache-Control': 'public, max-age=60, s-maxage=60' }
  );
}

async function handleReferrals(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const ctx = await requireUser(request, env);
  if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const result = await env.DB.prepare(
    'SELECT username, coins, level FROM users WHERE referred_by = ? ORDER BY coins DESC LIMIT 20'
  )
    .bind(ctx.row.uid)
    .all<{ username: string; coins: number; level: number }>();
  return jsonResponse({ referrals: result.results || [] }, 200, cors);
}

async function requireAdmin(request: Request, env: Env): Promise<JwtPayload | null> {
  const auth = await getBearerAuth(request, env);
  if (!auth || auth.role !== 'admin') return null;
  return auth;
}

const adminLoginFailures = new Map<string, { count: number; resetAt: number }>();

async function handleAdminLogin(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD || !env.JWT_SECRET) {
    return jsonResponse({ error: 'Admin secrets (ADMIN_EMAIL, ADMIN_PASSWORD, JWT_SECRET) are not configured in Cloudflare.' }, 500, cors);
  }

  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const now = Date.now();
  const record = adminLoginFailures.get(ip);
  if (record && record.resetAt > now && record.count >= 5) {
    const waitMin = Math.max(1, Math.ceil((record.resetAt - now) / 60000));
    return jsonResponse({ error: `Too many failed attempts. Try again in ${waitMin} min.` }, 429, cors);
  }

  const body = await readJsonBody<{ email?: string; password?: string }>(request);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');
  const expectedEmail = env.ADMIN_EMAIL.trim().toLowerCase();

  const emailOk = timingSafeEqualStr(email, expectedEmail);
  const passwordOk = await timingSafePasswordMatch(password, env.ADMIN_PASSWORD);

  if (!emailOk || !passwordOk) {
    const current = record && record.resetAt > now ? record : { count: 0, resetAt: now + 10 * 60 * 1000 };
    current.count += 1;
    adminLoginFailures.set(ip, current);
    return jsonResponse({ error: 'Invalid admin email or password.' }, 401, cors);
  }

  adminLoginFailures.delete(ip);
  const token = await signJwt({ sub: expectedEmail, role: 'admin', email: expectedEmail }, env.JWT_SECRET, 24 * 3600);
  return jsonResponse({ token, admin: { email: expectedEmail, uid: expectedEmail } }, 200, cors);
}

async function handleAdminStats(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);

  const oneDayAgo = Date.now() - 24 * 60 * 60 * 1000;
  const [settingsRow, airdropConfig, agg, topUsers] = await Promise.all([
    getSettingsRow(env),
    getAirdropConfig(env),
    env.DB.prepare(
      `SELECT
        COUNT(*) as totalUsers,
        COALESCE(SUM(coins), 0) as totalBalance,
        COALESCE(SUM(total_coins), 0) as totalCoins,
        COALESCE(SUM(referral_count), 0) as totalReferrals,
        COALESCE(SUM(CASE WHEN last_active > ? THEN 1 ELSE 0 END), 0) as activeUsers
       FROM users`
    )
      .bind(oneDayAgo)
      .first<{ totalUsers: number; totalBalance: number; totalCoins: number; totalReferrals: number; activeUsers: number }>(),
    env.DB.prepare('SELECT * FROM users ORDER BY total_coins DESC LIMIT 100').all<DbUserRow>()
  ]);

  return jsonResponse(
    {
      stats: {
        totalUsers: Number(agg?.totalUsers) || 0,
        activeUsers: Number(agg?.activeUsers) || 0,
        totalBalance: Number(agg?.totalBalance) || 0,
        totalCoins: Number(agg?.totalCoins) || 0,
        totalReferrals: Number(agg?.totalReferrals) || 0
      },
      users: (topUsers.results || []).map(mapUserRow),
      settings: mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN, true, airdropConfig)
    },
    200,
    cors
  );
}

async function handleAdminSearch(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const url = new URL(request.url);
  const term = (url.searchParams.get('q') || '').trim();
  if (!term) return handleAdminStats(request, env, cors);

  let results: DbUserRow[] = [];
  if (/^\d+$/.test(term)) {
    const r = await env.DB.prepare('SELECT * FROM users WHERE telegram_id = ? LIMIT 10').bind(Number(term)).all<DbUserRow>();
    results = r.results || [];
  } else {
    const r = await env.DB.prepare(
      'SELECT * FROM users WHERE uid = ? OR wallet_address = ? OR username = ? LIMIT 25'
    )
      .bind(term, term, term)
      .all<DbUserRow>();
    results = r.results || [];
  }
  return jsonResponse({ users: results.map(mapUserRow) }, 200, cors);
}

async function handleAdminSaveSettings(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<any>(request);
  const now = Date.now();

  const comboCards = Array.isArray(body.dailyComboCards)
    ? body.dailyComboCards.map((s: any) => String(s).trim()).filter(Boolean)
    : String(body.dailyComboCards || '').split(',').map((s) => s.trim()).filter(Boolean);

  await env.DB.prepare(
    `INSERT INTO settings (
      id, referrer_reward, referee_reward, passive_commission, ads_enabled,
      ad_tasks_json, tg_channel_id, daily_cipher_word, daily_cipher_reward,
      daily_combo_cards_json, daily_combo_reward, airdrop_message, airdrop_status,
      updated_at, updated_by
    ) VALUES ('global', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      referrer_reward = excluded.referrer_reward,
      referee_reward = excluded.referee_reward,
      passive_commission = excluded.passive_commission,
      ads_enabled = excluded.ads_enabled,
      ad_tasks_json = excluded.ad_tasks_json,
      tg_channel_id = excluded.tg_channel_id,
      daily_cipher_word = excluded.daily_cipher_word,
      daily_cipher_reward = excluded.daily_cipher_reward,
      daily_combo_cards_json = excluded.daily_combo_cards_json,
      daily_combo_reward = excluded.daily_combo_reward,
      airdrop_message = excluded.airdrop_message,
      airdrop_status = excluded.airdrop_status,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by`
  )
    .bind(
      Math.max(0, Number(body.referrerReward) || 5000),
      Math.max(0, Number(body.refereeReward) || 2500),
      Math.max(0, Math.min(100, Number(body.passiveCommission) || 10)),
      body.adsEnabled ? 1 : 0,
      JSON.stringify(Array.isArray(body.adTasks) ? body.adTasks : []),
      String(body.tgChannelId || '@SatoCryp').trim().slice(0, 128),
      String(body.dailyCipherWord || 'SATO').trim().toUpperCase().slice(0, 64),
      Math.max(0, Number(body.dailyCipherReward) || 1000000),
      JSON.stringify(comboCards),
      Math.max(0, Number(body.dailyComboReward) || 5000000),
      String(body.airdropMessage || '').slice(0, 500),
      ['paused', 'active', 'completed'].includes(body.airdropStatus) ? body.airdropStatus : 'paused',
      now,
      admin.email || 'Admin'
    )
    .run();

  const airdropConfig: AirdropConfigMeta = {
    verifiedMultiplier: sanitizeMultiplier(body.verifiedMultiplier, DEFAULT_AIRDROP_CONFIG.verifiedMultiplier),
    unverifiedMultiplier: sanitizeMultiplier(body.unverifiedMultiplier, DEFAULT_AIRDROP_CONFIG.unverifiedMultiplier),
    airdropAdBonus: sanitizeAdBonus(body.airdropAdBonus, DEFAULT_AIRDROP_CONFIG.airdropAdBonus)
  };
  await env.DB.prepare(
    `INSERT INTO settings (
      id, referrer_reward, referee_reward, passive_commission, ads_enabled,
      ad_tasks_json, tg_channel_id, daily_cipher_word, daily_cipher_reward,
      daily_combo_cards_json, daily_combo_reward, airdrop_message, airdrop_status,
      updated_at, updated_by
    ) VALUES ('airdrop_config', 0, 0, 0, 0, '[]', '', '', 0, '[]', 0, ?, 'config', ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      airdrop_message = excluded.airdrop_message,
      updated_at = excluded.updated_at,
      updated_by = excluded.updated_by`
  )
    .bind(JSON.stringify(airdropConfig), now, admin.email || 'Admin')
    .run();

  const updated = await getSettingsRow(env);
  return jsonResponse({ ok: true, settings: mapSettingsRow(updated, !!env.TG_BOT_TOKEN, true, airdropConfig) }, 200, cors);
}

async function handleAdminCalculateScores(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const [airdropConfig, all] = await Promise.all([
    getAirdropConfig(env),
    env.DB.prepare(
      `SELECT uid, coins, passive_income_rate, referral_count, completed_tasks_json, ad_completions_json, daily_streak, is_verified FROM users`
    ).all<{
      uid: string;
      coins: number;
      passive_income_rate: number;
      referral_count: number;
      completed_tasks_json: string;
      ad_completions_json: string;
      daily_streak: number;
      is_verified: number;
    }>()
  ]);
  const rows = all.results || [];
  const statements = rows.map((u) => {
    const completedTasks = safeJsonParse<string[]>(u.completed_tasks_json, []);
    const adCompletions = safeJsonParse<Record<string, number>>(u.ad_completions_json, {});
    const { total } = calculateAirdropAllocation({
      coins: Number(u.coins) || 0,
      passiveIncomeRate: Number(u.passive_income_rate) || 0,
      referralCount: Number(u.referral_count) || 0,
      completedTasksCount: Array.isArray(completedTasks) ? completedTasks.length : 0,
      adCompletionsCount: getAdCompletionsCount(adCompletions),
      dailyStreak: Number(u.daily_streak) || 0,
      isVerified: !!u.is_verified,
      verifiedMultiplier: airdropConfig.verifiedMultiplier,
      unverifiedMultiplier: airdropConfig.unverifiedMultiplier,
      adTaskBonus: airdropConfig.airdropAdBonus
    });
    return env.DB.prepare('UPDATE users SET airdrop_score = ? WHERE uid = ?').bind(total, u.uid);
  });

  // D1 batches work cleanly in chunks of 100
  for (let i = 0; i < statements.length; i += 100) {
    await env.DB.batch(statements.slice(i, i + 100));
  }
  return jsonResponse({ ok: true, processed: rows.length }, 200, cors);
}

function csvCell(value: unknown): string {
  const raw = value === null || value === undefined ? '' : String(value);
  // Prevent CSV formula injection in Excel / Google Sheets
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

async function handleAdminExportAirdrop(request: Request, env: Env, cors: Record<string, string>, url: URL): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const verifiedOnly = url.searchParams.get('verifiedOnly') === '1';

  const query = verifiedOnly
    ? `SELECT uid, telegram_id, username, wallet_address, ton_wallet, is_verified, status, coins, passive_income_rate, referral_count, completed_tasks_json, ad_completions_json, daily_streak, verification_tx_hash
       FROM users WHERE status != 'banned' AND is_verified = 1`
    : `SELECT uid, telegram_id, username, wallet_address, ton_wallet, is_verified, status, coins, passive_income_rate, referral_count, completed_tasks_json, ad_completions_json, daily_streak, verification_tx_hash
       FROM users WHERE status != 'banned'`;

  const [airdropConfig, result] = await Promise.all([
    getAirdropConfig(env),
    env.DB.prepare(query).all<{
      uid: string;
      telegram_id: number;
      username: string;
      wallet_address: string | null;
      ton_wallet: string | null;
      is_verified: number;
      status: string;
      coins: number;
      passive_income_rate: number;
      referral_count: number;
      completed_tasks_json: string;
      ad_completions_json: string;
      daily_streak: number;
      verification_tx_hash: string | null;
    }>()
  ]);

  const computed = (result.results || []).map((u) => {
    const completedTasks = safeJsonParse<string[]>(u.completed_tasks_json, []);
    const tasksCount = Array.isArray(completedTasks) ? completedTasks.length : 0;
    const adCompletions = safeJsonParse<Record<string, number>>(u.ad_completions_json, {});
    const adsCount = getAdCompletionsCount(adCompletions);
    const isVerified = !!u.is_verified;
    const { pphPerHour, multiplier, total } = calculateAirdropAllocation({
      coins: Number(u.coins) || 0,
      passiveIncomeRate: Number(u.passive_income_rate) || 0,
      referralCount: Number(u.referral_count) || 0,
      completedTasksCount: tasksCount,
      adCompletionsCount: adsCount,
      dailyStreak: Number(u.daily_streak) || 0,
      isVerified,
      verifiedMultiplier: airdropConfig.verifiedMultiplier,
      unverifiedMultiplier: airdropConfig.unverifiedMultiplier,
      adTaskBonus: airdropConfig.airdropAdBonus
    });
    return {
      uid: u.uid,
      telegramId: u.telegram_id,
      username: u.username,
      walletAddress: u.wallet_address || u.ton_wallet || '',
      isVerified,
      status: u.status,
      coins: Math.floor(Number(u.coins) || 0),
      pphPerHour,
      referrals: Number(u.referral_count) || 0,
      tasksCount,
      adsCount,
      dailyStreak: Number(u.daily_streak) || 0,
      multiplier,
      allocationSato: total,
      txHash: u.verification_tx_hash || ''
    };
  });

  computed.sort((a, b) => b.allocationSato - a.allocationSato);

  const header = [
    'Rank',
    'UID',
    'TelegramID',
    'Username',
    'WalletAddress',
    'Verified',
    'Status',
    'Coins',
    'ProfitPerHour',
    'Referrals',
    'TasksCompleted',
    'WatchAndEarnAds',
    'DailyStreak',
    'Multiplier',
    'AllocationSATO',
    'VerificationTxHash'
  ].join(',');

  const lines = computed.map((row, idx) =>
    [
      idx + 1,
      row.uid,
      row.telegramId,
      row.username,
      row.walletAddress,
      row.isVerified ? 'YES' : 'NO',
      row.status,
      row.coins,
      row.pphPerHour,
      row.referrals,
      row.tasksCount,
      row.adsCount,
      row.dailyStreak,
      `${row.multiplier}x`,
      row.allocationSato,
      row.txHash
    ]
      .map(csvCell)
      .join(',')
  );

  const dateTag = new Date().toISOString().slice(0, 10);
  const filename = verifiedOnly
    ? `satocryp-airdrop-verified-${dateTag}.csv`
    : `satocryp-airdrop-all-${dateTag}.csv`;

  return new Response([header, ...lines].join('\r\n'), {
    status: 200,
    headers: {
      ...cors,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store'
    }
  });
}

async function handleAdminImportUsers(request: Request, env: Env, cors: Record<string, string>): Promise<Response> {
  const admin = await requireAdmin(request, env);
  if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
  const body = await readJsonBody<{ users?: any[] }>(request);
  const list = Array.isArray(body.users) ? body.users : [];
  if (list.length === 0) return jsonResponse({ error: 'No users provided' }, 400, cors);

  // Deduplicate by positive telegramId keeping the highest totalCoins record
  const byTg = new Map<number, any>();
  const nonTg: any[] = [];
  for (const u of list) {
    if (!u || u.status === 'merged') continue;
    const tgId = Number(u.telegramId) || 0;
    if (tgId > 0) {
      const existing = byTg.get(tgId);
      const score = Number(u.totalCoins || u.coins || 0);
      const prevScore = existing ? Number(existing.totalCoins || existing.coins || 0) : -1;
      if (!existing || score > prevScore) byTg.set(tgId, u);
    } else {
      nonTg.push(u);
    }
  }

  const deduped = [...byTg.values(), ...nonTg];
  const now = Date.now();
  const statements = deduped.map((u) => {
    const tgId = Number(u.telegramId) || 0;
    const uid = tgId > 0 ? `tg_${tgId}` : String(u.uid || `legacy_${crypto.randomUUID().slice(0, 12)}`);
    return env.DB.prepare(
      `INSERT INTO users (
        uid, telegram_id, username, first_name, coins, total_coins,
        energy, max_energy, last_energy_update, passive_income_rate, last_passive_income_update,
        wallet_address, ton_wallet, referral_code, referred_by, referral_count,
        completed_tasks_json, last_daily_reward, last_ad_view, ad_completions_json,
        daily_streak, level, mine_cards_json, last_active, status, last_sync,
        is_verified, verification_tx_hash, airdrop_score, claimed_tokens,
        staked_positions_json, daily_cipher_json, daily_combo_json, boosts_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(uid) DO UPDATE SET
        coins = MAX(users.coins, excluded.coins),
        total_coins = MAX(users.total_coins, excluded.total_coins),
        level = MAX(users.level, excluded.level),
        is_verified = MAX(users.is_verified, excluded.is_verified),
        last_sync = excluded.last_sync`
    ).bind(
      uid, tgId, String(u.username || 'Player').slice(0, 128), String(u.firstName || 'Player').slice(0, 128),
      Math.max(0, Number(u.coins) || 0), Math.max(0, Number(u.totalCoins || u.coins) || 0),
      Math.max(0, Number(u.energy) || INITIAL_ENERGY), Math.max(1000, Number(u.maxEnergy) || 1000),
      Number(u.lastEnergyUpdate) || now, Math.max(0, Number(u.passiveIncomeRate) || 0.25),
      Number(u.lastPassiveIncomeUpdate) || now, u.walletAddress || null, u.tonWallet || null,
      String(u.referralCode || uid), u.referredBy || null, Math.max(0, Number(u.referralCount) || 0),
      JSON.stringify(u.completedTasks || []), u.lastDailyReward || null, u.lastAdView || null,
      JSON.stringify(u.adCompletions || {}), Math.max(0, Number(u.dailyStreak) || 0),
      Math.min(20, Math.max(1, Number(u.level) || 1)), JSON.stringify(u.mineCards || {}),
      Number(u.lastActive) || now, u.status === 'banned' ? 'banned' : 'active', now,
      u.isVerified ? 1 : 0, u.verificationTxHash || null, Math.max(0, Number(u.airdropScore) || 0),
      Math.max(0, Number(u.claimedTokens) || 0), JSON.stringify(u.stakedPositions || {}),
      JSON.stringify(u.dailyCipher || { word: 'SATO', isCompleted: false, lastUpdated: now }),
      JSON.stringify(u.dailyCombo || { cards: [], claimed: false, lastUpdated: now }),
      JSON.stringify(u.boosts || { multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 }),
      now
    );
  });

  for (let i = 0; i < statements.length; i += 50) {
    await env.DB.batch(statements.slice(i, i + 50));
  }
  return jsonResponse({ ok: true, imported: deduped.length }, 200, cors);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = getCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = request.method.toUpperCase();

    try {
      if (path === '/' || path === '/health') {
        return jsonResponse(
          {
            ok: true,
            service: 'satocryp-api',
            backend: 'cloudflare-d1',
            version: '2026-12-27',
            welcomeBanner: 'welcome-banner.jpg?v=2'
          },
          200,
          cors
        );
      }

      // Public / Auth / Telegram Bot Webhook
      if (method === 'POST' && path === '/api/telegram/webhook') return handleTelegramWebhook(request, env, cors);
      if (method === 'POST' && path === '/api/auth/telegram') return handleTelegramAuth(request, env, cors);
      if (method === 'GET' && path === '/api/leaderboard') return handleLeaderboard(env, cors);
      if (method === 'GET' && path === '/api/settings') {
        const [settingsRow, airdropConfig] = await Promise.all([
          getSettingsRow(env),
          getAirdropConfig(env)
        ]);
        return jsonResponse({ settings: mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN, false, airdropConfig) }, 200, cors, {
          'Cache-Control': 'public, max-age=120, s-maxage=120'
        });
      }

      // Authenticated User Routes
      if (method === 'GET' && path === '/api/me') {
        const ctx = await requireUser(request, env);
        if (!ctx) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
        const [settingsRow, airdropConfig] = await Promise.all([
          getSettingsRow(env),
          getAirdropConfig(env)
        ]);
        return jsonResponse({ user: mapUserRow(ctx.row), settings: mapSettingsRow(settingsRow, !!env.TG_BOT_TOKEN, false, airdropConfig) }, 200, cors);
      }
      if (method === 'POST' && path === '/api/sync') return handleSync(request, env, cors);
      if (method === 'POST' && path === '/api/action/level-up') return handleLevelUp(request, env, cors);
      if (method === 'POST' && path === '/api/action/buy-card') return handleBuyCard(request, env, cors);
      if (method === 'POST' && path === '/api/action/boost') return handleBoost(request, env, cors);
      if (method === 'POST' && path === '/api/action/daily-reward') return handleDailyReward(request, env, cors);
      if (method === 'POST' && path === '/api/action/cipher') return handleCipher(request, env, cors);
      if (method === 'POST' && path === '/api/action/combo') return handleCombo(request, env, cors);
      if (method === 'POST' && path === '/api/action/task') return handleTask(request, env, cors);
      if (method === 'POST' && path === '/api/action/ad') return handleAdReward(request, env, cors);
      if (method === 'POST' && path === '/api/action/verify-wallet') return handleVerifyWallet(request, env, cors);
      if (method === 'GET' && path === '/api/referrals') return handleReferrals(request, env, cors);

      // Admin Routes
      if (method === 'POST' && path === '/api/admin/login') return handleAdminLogin(request, env, cors);
      if (method === 'GET' && path === '/api/admin/stats') return handleAdminStats(request, env, cors);
      if (method === 'GET' && path === '/api/admin/users/search') return handleAdminSearch(request, env, cors);
      if (method === 'PUT' && path === '/api/admin/settings') return handleAdminSaveSettings(request, env, cors);
      if (method === 'POST' && path === '/api/admin/calculate-scores') return handleAdminCalculateScores(request, env, cors);
      if (method === 'GET' && path === '/api/admin/export-airdrop') return handleAdminExportAirdrop(request, env, cors, url);
      if (method === 'POST' && path === '/api/admin/import-users') return handleAdminImportUsers(request, env, cors);
      if (method === 'POST' && path === '/api/admin/telegram/set-webhook') {
        return handleAdminSetTelegramWebhook(request, env, cors, url.origin);
      }

      const banMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/ban$/);
      if (method === 'POST' && banMatch) {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
        const uid = decodeURIComponent(banMatch[1]);
        const body = await readJsonBody<{ status?: string }>(request);
        const newStatus = body.status === 'banned' ? 'banned' : 'active';
        await env.DB.prepare('UPDATE users SET status = ? WHERE uid = ?').bind(newStatus, uid).run();
        return jsonResponse({ ok: true, uid, status: newStatus }, 200, cors);
      }

      const verifyMatch = path.match(/^\/api\/admin\/users\/([^/]+)\/verify$/);
      if (method === 'POST' && verifyMatch) {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
        const uid = decodeURIComponent(verifyMatch[1]);
        await env.DB.prepare('UPDATE users SET is_verified = 1 WHERE uid = ?').bind(uid).run();
        return jsonResponse({ ok: true, uid, isVerified: true }, 200, cors);
      }

      const delMatch = path.match(/^\/api\/admin\/users\/([^/]+)$/);
      if (method === 'DELETE' && delMatch) {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({ error: 'Unauthorized' }, 401, cors);
        const uid = decodeURIComponent(delMatch[1]);
        await env.DB.prepare('DELETE FROM users WHERE uid = ?').bind(uid).run();
        return jsonResponse({ ok: true, uid }, 200, cors);
      }

      return jsonResponse({ error: 'Not Found' }, 404, cors);
    } catch (err: any) {
      console.error('Worker API error:', err);
      return jsonResponse({ error: err?.message || 'Internal Server Error' }, 500, cors);
    }
  }
};
