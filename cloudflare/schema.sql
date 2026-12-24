-- SatoCryp Cloudflare D1 Schema (SQLite)
-- Guarantees 1 Telegram ID = 1 Single Account at the database level.

CREATE TABLE IF NOT EXISTS users (
  uid TEXT PRIMARY KEY,
  telegram_id INTEGER NOT NULL DEFAULT 0,
  username TEXT NOT NULL DEFAULT 'Player',
  first_name TEXT NOT NULL DEFAULT 'Player',
  coins REAL NOT NULL DEFAULT 0 CHECK (coins >= 0),
  total_coins REAL NOT NULL DEFAULT 0 CHECK (total_coins >= 0),
  energy REAL NOT NULL DEFAULT 1000 CHECK (energy >= 0),
  max_energy REAL NOT NULL DEFAULT 1000 CHECK (max_energy > 0),
  last_energy_update INTEGER NOT NULL DEFAULT 0,
  passive_income_rate REAL NOT NULL DEFAULT 0.25 CHECK (passive_income_rate >= 0),
  last_passive_income_update INTEGER NOT NULL DEFAULT 0,
  wallet_address TEXT,
  ton_wallet TEXT,
  referral_code TEXT NOT NULL,
  referred_by TEXT,
  referral_count INTEGER NOT NULL DEFAULT 0 CHECK (referral_count >= 0),
  completed_tasks_json TEXT NOT NULL DEFAULT '[]',
  last_daily_reward INTEGER,
  last_ad_view INTEGER,
  ad_completions_json TEXT NOT NULL DEFAULT '{}',
  daily_streak INTEGER NOT NULL DEFAULT 0 CHECK (daily_streak >= 0),
  level INTEGER NOT NULL DEFAULT 1 CHECK (level >= 1 AND level <= 20),
  mine_cards_json TEXT NOT NULL DEFAULT '{}',
  last_active INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'banned')),
  last_sync INTEGER NOT NULL DEFAULT 0,
  is_verified INTEGER NOT NULL DEFAULT 0 CHECK (is_verified IN (0, 1)),
  verification_tx_hash TEXT,
  airdrop_score REAL NOT NULL DEFAULT 0 CHECK (airdrop_score >= 0),
  claimed_tokens REAL NOT NULL DEFAULT 0 CHECK (claimed_tokens >= 0),
  staked_positions_json TEXT NOT NULL DEFAULT '{}',
  daily_cipher_json TEXT NOT NULL DEFAULT '{"word":"SATO","isCompleted":false,"lastUpdated":0}',
  daily_combo_json TEXT NOT NULL DEFAULT '{"cards":[],"claimed":false,"lastUpdated":0}',
  boosts_json TEXT NOT NULL DEFAULT '{"multiTap":1,"energyLimit":1,"rechargeSpeed":1,"refillsToday":0,"lastFullRefill":0}',
  created_at INTEGER NOT NULL DEFAULT 0
);

-- Enforce unique positive Telegram ID so duplicates are impossible
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id_unique
  ON users (telegram_id)
  WHERE telegram_id > 0;

-- Indexes to avoid full-table scans on D1 (keeps daily row reads ultra low)
CREATE INDEX IF NOT EXISTS idx_users_coins_desc ON users (coins DESC);
CREATE INDEX IF NOT EXISTS idx_users_total_coins_desc ON users (total_coins DESC);
CREATE INDEX IF NOT EXISTS idx_users_referred_by ON users (referred_by);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);
CREATE INDEX IF NOT EXISTS idx_users_wallet_address ON users (wallet_address);
CREATE INDEX IF NOT EXISTS idx_users_last_active ON users (last_active DESC);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  referrer_reward REAL NOT NULL DEFAULT 5000,
  referee_reward REAL NOT NULL DEFAULT 2500,
  passive_commission REAL NOT NULL DEFAULT 10,
  ads_enabled INTEGER NOT NULL DEFAULT 1,
  ad_tasks_json TEXT NOT NULL DEFAULT '[]',
  tg_channel_id TEXT NOT NULL DEFAULT '@SatoCryp',
  daily_cipher_word TEXT NOT NULL DEFAULT 'SATO',
  daily_cipher_reward REAL NOT NULL DEFAULT 1000000,
  daily_combo_cards_json TEXT NOT NULL DEFAULT '[]',
  daily_combo_reward REAL NOT NULL DEFAULT 5000000,
  airdrop_message TEXT NOT NULL DEFAULT 'Airdrop eligibility depends on total coins, passive profit, and referrals. Verify your wallet to be eligible.',
  airdrop_status TEXT NOT NULL DEFAULT 'paused',
  updated_at INTEGER NOT NULL DEFAULT 0,
  updated_by TEXT
);

-- Seed default global settings (safe to re-run)
INSERT OR IGNORE INTO settings (
  id, referrer_reward, referee_reward, passive_commission, ads_enabled,
  ad_tasks_json, tg_channel_id, daily_cipher_word, daily_cipher_reward,
  daily_combo_cards_json, daily_combo_reward, updated_at, updated_by
) VALUES (
  'global', 5000, 2500, 10, 1,
  '[]', '@SatoCryp', 'SATO', 1000000,
  '[]', 5000000, 0, 'system'
);
