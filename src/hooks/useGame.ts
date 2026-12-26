import { useState, useEffect, useCallback, useRef } from 'react';
import WebApp from '@twa-dev/sdk';
import { initTelegram, hapticFeedback } from '../lib/telegram';
import { UserData } from '../types/game';
import {
  INITIAL_ENERGY,
  ENERGY_REFILL_RATE,
  LEVELS,
  REFERRAL_REWARD_REFERRER,
  REFERRAL_REWARD_REFEREE,
  MINE_CARDS,
  MAX_CARD_LEVEL,
  getCardUpgradeCost,
  getCardTotalProfit
} from '../lib/constants';
import { fireConfetti } from '../lib/confetti';
import { useTonAddress, useTonWallet } from '@tonconnect/ui-react';
import {
  cfFetch,
  getCfUserToken,
  getOrCreateGuestId,
  getTzOffsetMinutes,
  setCfUserToken
} from '../lib/cfApi';

const MAX_OFFLINE_SECONDS = 3 * 3600; // Strictly capped at 3 hours (10,800 seconds)
const PERIODIC_SYNC_MS = 120000; // Sync every 2 minutes (immediate flush on tab hide/actions)
const LOCAL_STORAGE_KEY = 'satocryp_saved_user';
const INTEGRITY_SALT = 'SatoCryp_V2_Shield_94827';

const calculatePassiveRate = (level: number, mineCards: { [id: string]: number } = {}) => {
  const currentLevel = LEVELS.find(l => l.level === level) || LEVELS[0];
  let cardIncomePerHour = 0;

  Object.entries(mineCards).forEach(([id, cardLevel]) => {
    const card = MINE_CARDS.find(c => c.id === id);
    if (card && cardLevel > 0) {
      cardIncomePerHour += getCardTotalProfit(card.baseProfit, cardLevel);
    }
  });

  return currentLevel.passiveRate + (cardIncomePerHour / 3600);
};

const computeMaxEnergy = (level: number, energyLimitBoost: number) => {
  const baseEnergy = LEVELS.find(l => l.level === level)?.maxEnergy || 1000;
  return baseEnergy + Math.max(0, (energyLimitBoost || 1) - 1) * 500;
};

const isSameLocalDay = (ts1?: number | null, ts2: number = Date.now()): boolean => {
  if (!ts1) return false;
  return new Date(ts1).toDateString() === new Date(ts2).toDateString();
};

const getEffectiveDailyStreak = (lastDailyReward?: number | null, savedStreak: number = 0, now: number = Date.now()): number => {
  if (!lastDailyReward) return 0;
  if (isSameLocalDay(lastDailyReward, now)) return savedStreak;

  const yesterday = new Date(now);
  yesterday.setDate(yesterday.getDate() - 1);
  if (isSameLocalDay(lastDailyReward, yesterday.getTime())) {
    return savedStreak;
  }

  return 0;
};

const applyOfflineAndSanitize = (raw: UserData, now: number): UserData => {
  const level = raw.level || 1;
  const mineCards = raw.mineCards || {};
  const boosts = raw.boosts || {
    multiTap: 1,
    energyLimit: 1,
    rechargeSpeed: 1,
    refillsToday: 0,
    lastFullRefill: 0
  };

  const currentRate = calculatePassiveRate(level, mineCards);
  const currentMaxEnergy = computeMaxEnergy(level, boosts.energyLimit || 1);

  const lastPassiveTs = raw.lastPassiveIncomeUpdate || raw.lastActive || now;
  const rawPassiveSeconds = now > lastPassiveTs ? Math.floor((now - lastPassiveTs) / 1000) : 0;
  const effectivePassiveSeconds = Math.min(rawPassiveSeconds, MAX_OFFLINE_SECONDS);
  const offlineIncome = effectivePassiveSeconds >= 1 ? currentRate * effectivePassiveSeconds : 0;

  const lastEnergyTs = raw.lastEnergyUpdate || raw.lastActive || now;
  const rawEnergySeconds = now > lastEnergyTs ? Math.floor((now - lastEnergyTs) / 1000) : 0;
  const effectiveEnergySeconds = Math.min(rawEnergySeconds, MAX_OFFLINE_SECONDS);
  const refillRate = ENERGY_REFILL_RATE * (boosts.rechargeSpeed || 1);
  const nextEnergy = Math.min(currentMaxEnergy, Math.max(0, raw.energy ?? 0) + refillRate * effectiveEnergySeconds);

  const rawCipher = raw.dailyCipher || { word: '', isCompleted: false, lastUpdated: now };
  const sanitizedCipher = isSameLocalDay(rawCipher.lastUpdated, now)
    ? { ...rawCipher, word: '' }
    : { word: '', isCompleted: false, lastUpdated: now };

  const rawCombo = raw.dailyCombo || { cards: [], claimed: false, lastUpdated: now };
  const sanitizedCombo = isSameLocalDay(rawCombo.lastUpdated, now)
    ? rawCombo
    : { cards: [], claimed: false, lastUpdated: now };

  const sanitizedStreak = getEffectiveDailyStreak(raw.lastDailyReward, raw.dailyStreak || 0, now);

  return {
    ...raw,
    level,
    mineCards,
    boosts,
    dailyCipher: sanitizedCipher,
    dailyCombo: sanitizedCombo,
    dailyStreak: sanitizedStreak,
    coins: Math.max(0, (raw.coins || 0) + offlineIncome),
    totalCoins: Math.max(0, (raw.totalCoins || 0) + offlineIncome),
    energy: nextEnergy,
    maxEnergy: currentMaxEnergy,
    passiveIncomeRate: currentRate,
    lastPassiveIncomeUpdate: now,
    lastEnergyUpdate: now,
    lastActive: now
  };
};

const parseTgWebAppDataFromUrl = (): { user?: any; start_param?: string } => {
  if (typeof window === 'undefined') return {};
  try {
    const sources = [window.location.hash, window.location.search];
    for (const src of sources) {
      if (!src) continue;
      const clean = src.startsWith('#') || src.startsWith('?') ? src.slice(1) : src;
      const params = new URLSearchParams(clean);
      const rawWebAppData = params.get('tgWebAppData');
      if (rawWebAppData) {
        const tgParams = new URLSearchParams(rawWebAppData);
        const rawUser = tgParams.get('user');
        const parsedUser = rawUser ? JSON.parse(rawUser) : undefined;
        return {
          user: parsedUser,
          start_param: tgParams.get('start_param') || undefined
        };
      }
    }
  } catch {}
  return {};
};

const getTelegramContext = () => {
  const winTg = typeof window !== 'undefined' ? (window as any).Telegram?.WebApp : undefined;
  const urlTg = parseTgWebAppDataFromUrl();
  const tgUser = winTg?.initDataUnsafe?.user || WebApp?.initDataUnsafe?.user || urlTg.user;
  const tgId = Number(tgUser?.id) || 0;
  const startParam = winTg?.initDataUnsafe?.start_param || WebApp?.initDataUnsafe?.start_param || urlTg.start_param;
  let initData: string = winTg?.initData || WebApp?.initData || '';
  if (!initData && typeof window !== 'undefined') {
    try {
      for (const src of [window.location.hash, window.location.search]) {
        if (!src) continue;
        const clean = src.startsWith('#') || src.startsWith('?') ? src.slice(1) : src;
        const rawWebAppData = new URLSearchParams(clean).get('tgWebAppData');
        if (rawWebAppData) {
          initData = rawWebAppData;
          break;
        }
      }
      if (!initData) {
        initData = sessionStorage.getItem('satocryp_tg_init_data') || '';
      }
    } catch {}
  }
  if (initData && typeof window !== 'undefined') {
    try {
      sessionStorage.setItem('satocryp_tg_init_data', initData);
    } catch {}
  }
  return { tgUser, tgId, startParam, initData };
};

const isTemporaryUid = (uid?: string | null): boolean =>
  !uid || uid.startsWith('player_') || uid.startsWith('guest_');

const computeIntegritySignature = (u: UserData): string => {
  const payload = `${u.uid}|${u.telegramId}|${Math.floor(u.coins || 0)}|${Math.floor(u.totalCoins || 0)}|${u.level || 1}|${u.dailyStreak || 0}|${JSON.stringify(u.mineCards || {})}|${INTEGRITY_SALT}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < payload.length; i++) {
    const ch = payload.charCodeAt(i);
    h1 ^= ch;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= ch + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return (h1 >>> 0).toString(36) + '_' + (h2 >>> 0).toString(36);
};

const getLocalUser = (): UserData | null => {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.__sealed === true && parsed.data) {
      if (parsed.sig !== computeIntegritySignature(parsed.data)) {
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        return null;
      }
      return parsed.data as UserData;
    }
    if (parsed && parsed.uid) {
      return parsed as UserData;
    }
  } catch {}
  return null;
};

const saveLocalUser = (u: UserData) => {
  try {
    if (isTemporaryUid(u.uid)) {
      const existing = getLocalUser();
      if (existing && !isTemporaryUid(existing.uid)) {
        return;
      }
    }
    const sealed = {
      __sealed: true,
      sig: computeIntegritySignature(u),
      data: u
    };
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sealed));
  } catch {}
};

const createDefaultUser = (uid: string, telegramId: number = 0, tgUser?: any): UserData => ({
  uid,
  telegramId,
  username: tgUser?.username || tgUser?.first_name || 'Player',
  firstName: tgUser?.first_name || 'Player',
  coins: 0,
  totalCoins: 0,
  energy: INITIAL_ENERGY,
  maxEnergy: LEVELS[0].maxEnergy,
  lastEnergyUpdate: Date.now(),
  passiveIncomeRate: LEVELS[0].passiveRate,
  lastPassiveIncomeUpdate: Date.now(),
  walletAddress: null,
  referralCode: uid,
  referredBy: null,
  referralCount: 0,
  completedTasks: [],
  lastDailyReward: null,
  lastAdView: null,
  adCompletions: {},
  dailyStreak: 0,
  level: 1,
  mineCards: {},
  status: 'active',
  lastSync: null,
  isVerified: false,
  airdropScore: 0,
  boosts: {
    multiTap: 1,
    energyLimit: 1,
    rechargeSpeed: 1,
    refillsToday: 0,
    lastFullRefill: 0
  },
  dailyCipher: {
    word: '',
    isCompleted: false,
    lastUpdated: Date.now()
  },
  dailyCombo: {
    cards: [],
    claimed: false,
    lastUpdated: Date.now()
  }
});

export const useGame = (activeTab?: string, skipInit: boolean = false) => {
  const [user, setUserState] = useState<UserData>(() => {
    const { tgUser, tgId } = getTelegramContext();
    const local = getLocalUser();
    if (local && !(tgId > 0 && local.telegramId > 0 && local.telegramId !== tgId)) {
      return local;
    }
    const initial = createDefaultUser('player_' + Math.random().toString(36).substring(2, 9), tgId, tgUser);
    saveLocalUser(initial);
    return initial;
  });

  const latestUserRef = useRef<UserData>(user);
  latestUserRef.current = user;

  const setUser = useCallback((valOrFn: UserData | null | ((prev: UserData) => UserData)) => {
    setUserState(prev => {
      const next = typeof valOrFn === 'function' ? (valOrFn as any)(prev) : valOrFn;
      if (next) {
        latestUserRef.current = next;
        saveLocalUser(next);
      }
      return next || prev;
    });
  }, []);

  const [loading, setLoading] = useState(!skipInit);
  const [syncing, setSyncing] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [authAttempt, setAuthAttempt] = useState(0);
  const [settings, setSettings] = useState<any>(null);
  const [myReferrals, setMyReferrals] = useState<any[]>([]);

  const hasSyncedFromServerRef = useRef<boolean>(skipInit);
  const loadedAuthoritativeServerDocRef = useRef<boolean>(false);
  const isSyncingRef = useRef<boolean>(false);
  const lastSyncedCoinsRef = useRef<number>(0);
  const isClaimingRef = useRef(false);
  const isMutationBusyRef = useRef(false);
  const lastReferralsFetchRef = useRef<{ uid: string; ts: number }>({ uid: '', ts: 0 });

  const wallet = useTonWallet();
  const address = useTonAddress();
  const isConnected = !!wallet;

  useEffect(() => {
    initTelegram();
    document.title = 'SatoCryp';
  }, []);

  const calculateMaxEnergy = useCallback((level: number, energyLimitBoost: number) => {
    return computeMaxEnergy(level, energyLimitBoost);
  }, []);

  // Cloudflare Worker Telegram Auth & Initial Data Load
  useEffect(() => {
    const defaultSettings = {
      referrerReward: REFERRAL_REWARD_REFERRER,
      refereeReward: REFERRAL_REWARD_REFEREE,
      passiveCommission: 10,
      adsEnabled: true,
      adTasks: [],
      tgChannelId: '@SatoCryp'
    };

    if (skipInit) {
      setSettings((prev: any) => prev || defaultSettings);
      hasSyncedFromServerRef.current = true;
      setLoading(false);
      return;
    }

    let cancelled = false;
    const waitForInitData = async () => {
      let ctx = getTelegramContext();
      if (ctx.initData) return ctx;
      for (let i = 0; i < 4; i++) {
        await new Promise(resolve => setTimeout(resolve, 150));
        if (cancelled) return ctx;
        ctx = getTelegramContext();
        if (ctx.initData) return ctx;
      }
      return ctx;
    };

    const initCloudflare = async () => {
      setLoading(true);
      setAuthError(null);
      try {
        const { initData, startParam } = await waitForInitData();
        if (cancelled) return;

        let nextToken: string | null = null;
        let serverUser: UserData | null = null;
        let serverSettings: any = null;

        if (initData) {
          const res = await cfFetch<{ token: string; user: UserData; settings: any }>('/api/auth/telegram', {
            method: 'POST',
            token: null,
            body: {
              initData,
              startParam,
              tzOffsetMinutes: getTzOffsetMinutes(),
              guestId: getOrCreateGuestId()
            }
          });
          nextToken = res.token;
          serverUser = res.user;
          serverSettings = res.settings;
        } else {
          // Reload fallback: keep signed-in users logged in using their verified 7-day JWT
          const existingToken = getCfUserToken();
          if (existingToken) {
            const me = await cfFetch<{ user: UserData; settings: any }>('/api/me', {
              method: 'GET',
              token: existingToken
            });
            nextToken = existingToken;
            serverUser = me.user;
            serverSettings = me.settings;
          } else {
            throw new Error('Valid Telegram initData is required to sign in.');
          }
        }

        if (cancelled || !serverUser) return;
        if (nextToken) setCfUserToken(nextToken);
        if (serverSettings) setSettings(serverSettings);
        const sanitized = applyOfflineAndSanitize(serverUser, Date.now());
        loadedAuthoritativeServerDocRef.current = true;
        hasSyncedFromServerRef.current = true;
        setIsAuthenticated(true);
        setAuthError(null);
        lastSyncedCoinsRef.current = Number.isFinite(serverUser?.coins) ? serverUser.coins : 0;
        setUser(sanitized);
      } catch (err: any) {
        console.warn('Cloudflare auth notice:', err);
        if (!cancelled) {
          setCfUserToken(null);
          loadedAuthoritativeServerDocRef.current = false;
          hasSyncedFromServerRef.current = false;
          setIsAuthenticated(false);
          setSettings((prev: any) => prev || defaultSettings);
          setAuthError(err?.message || 'Could not sign in with Telegram. Please reopen from the bot.');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    initCloudflare();
    return () => {
      cancelled = true;
    };
  }, [skipInit, setUser, authAttempt]);

  const retryAuth = useCallback(() => {
    setAuthAttempt(n => n + 1);
  }, []);

  // 1-second local passive income & energy regeneration ticker
  const tickProgress = useCallback(() => {
    if (!hasSyncedFromServerRef.current) return;
    setUser((prev) => {
      if (!prev || prev.status === 'banned') return prev;
      const now = Date.now();
      const prevEnergyTs = prev.lastEnergyUpdate || now;
      const prevPassiveTs = prev.lastPassiveIncomeUpdate || now;

      const energyDeltaSec = Math.min(MAX_OFFLINE_SECONDS, Math.max(0, (now - prevEnergyTs) / 1000));
      const passiveDeltaSec = Math.min(MAX_OFFLINE_SECONDS, Math.max(0, (now - prevPassiveTs) / 1000));
      if (energyDeltaSec < 0.5 && passiveDeltaSec < 0.5) return prev;

      const maxEnergy = calculateMaxEnergy(prev.level, prev.boosts?.energyLimit || 1);
      const refillRate = ENERGY_REFILL_RATE * (prev.boosts?.rechargeSpeed || 1);
      const nextEnergy = Math.min(maxEnergy, Math.max(0, (prev.energy || 0) + refillRate * energyDeltaSec));

      const rate = calculatePassiveRate(prev.level, prev.mineCards || {});
      const passiveGain = rate * passiveDeltaSec;

      return {
        ...prev,
        coins: (prev.coins || 0) + passiveGain,
        totalCoins: (prev.totalCoins || 0) + passiveGain,
        energy: nextEnergy,
        maxEnergy,
        passiveIncomeRate: rate,
        lastEnergyUpdate: now,
        lastPassiveIncomeUpdate: now,
        lastActive: now
      };
    });
  }, [calculateMaxEnergy, setUser]);

  useEffect(() => {
    if (!user?.uid) return;
    const interval = setInterval(tickProgress, 1000);
    return () => clearInterval(interval);
  }, [user?.uid, tickProgress]);

  // Background Sync to Cloudflare D1
  const syncUser = useCallback(async (force: boolean = false) => {
    if (!hasSyncedFromServerRef.current || !loadedAuthoritativeServerDocRef.current || isSyncingRef.current) return;
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const safeCoins = Number.isFinite(current.coins) ? Math.max(0, current.coins) : 0;
    const coinDelta = Math.abs(safeCoins - lastSyncedCoinsRef.current);
    if (!force && coinDelta < 25) return;

    isSyncingRef.current = true;
    setSyncing(true);
    try {
      const res = await cfFetch<{ user: UserData }>('/api/sync', {
        method: 'POST',
        body: {
          coins: safeCoins,
          totalCoins: Number.isFinite(current.totalCoins) ? Math.max(safeCoins, current.totalCoins) : safeCoins,
          energy: current.energy,
          walletAddress: current.walletAddress || null
        }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = Number.isFinite(res.user.coins) ? res.user.coins : safeCoins;
      } else {
        lastSyncedCoinsRef.current = safeCoins;
      }
    } catch (err) {
      console.warn('Cloudflare background sync deferred:', err);
    } finally {
      isSyncingRef.current = false;
      setSyncing(false);
    }
  }, []);

  useEffect(() => {
    if (skipInit) return;

    const syncInterval = setInterval(() => {
      syncUser(false);
    }, PERIODIC_SYNC_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        syncUser(true);
      } else if (document.visibilityState === 'visible') {
        tickProgress();
      }
    };

    const handlePageHide = () => {
      syncUser(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(syncInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [skipInit, syncUser, tickProgress]);

  // Sync TON Wallet Address to Cloudflare D1
  useEffect(() => {
    const syncWallet = async () => {
      if (
        hasSyncedFromServerRef.current &&
        loadedAuthoritativeServerDocRef.current &&
        user &&
        isConnected &&
        address &&
        user.walletAddress !== address
      ) {
        setUser(prev => prev ? ({ ...prev, walletAddress: address }) : null);
        try {
          await cfFetch('/api/sync', {
            method: 'POST',
            body: { coins: user.coins, totalCoins: user.totalCoins, energy: user.energy, walletAddress: address }
          });
        } catch (err) {
          console.warn('Cloudflare wallet sync deferred:', err);
        }
      }
    };
    syncWallet();
  }, [isConnected, address, user?.uid, user?.walletAddress, setUser]);

  // Load referrals (2-minute client cache)
  useEffect(() => {
    if (activeTab === 'friends' && user?.uid && !isTemporaryUid(user.uid)) {
      const now = Date.now();
      if (lastReferralsFetchRef.current.uid === user.uid && now - lastReferralsFetchRef.current.ts < 120000) {
        return;
      }
      const fetchMyReferrals = async () => {
        try {
          const res = await cfFetch<{ referrals: any[] }>('/api/referrals');
          lastReferralsFetchRef.current = { uid: user.uid, ts: Date.now() };
          setMyReferrals(res.referrals || []);
        } catch (err) {
          console.error('Referrals fetch error:', err);
        }
      };
      fetchMyReferrals();
    }
  }, [activeTab, user?.uid]);

  const tap = useCallback(() => {
    if (!hasSyncedFromServerRef.current) return false;
    let success = false;
    setUser((prev) => {
      if (!prev) return prev;
      const currentLevel = LEVELS.find(l => l.level === prev.level) || LEVELS[0];
      const tapVal = currentLevel.tapValue * (prev.boosts?.multiTap || 1);
      if (Math.floor(prev.energy) < tapVal) return prev;

      const currentMaxEnergy = calculateMaxEnergy(prev.level, prev.boosts?.energyLimit || 1);
      success = true;
      return {
        ...prev,
        coins: prev.coins + tapVal,
        totalCoins: prev.totalCoins + tapVal,
        energy: Math.max(0, prev.energy - tapVal),
        maxEnergy: currentMaxEnergy
      };
    });

    if (success) hapticFeedback();
    return success;
  }, [calculateMaxEnergy, setUser]);

  const levelUp = useCallback(async () => {
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;
    const nextLevel = LEVELS.find(l => l.level === current.level + 1);
    if (!nextLevel || current.coins < nextLevel.upgradeCost) return;
    try {
      const res = await cfFetch<{ user: UserData }>('/api/action/level-up', {
        method: 'POST',
        body: { clientCoins: Math.floor(current.coins) }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
        hapticFeedback();
      }
    } catch (err) {
      console.error('Level up failed:', err);
    }
  }, [setUser]);

  const buyCard = useCallback(async (cardId: string) => {
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;
    const card = MINE_CARDS.find(c => c.id === cardId);
    if (!card) return;
    const currentLevel = current.mineCards?.[cardId] || 0;
    if (currentLevel >= MAX_CARD_LEVEL) return;
    if (current.coins < getCardUpgradeCost(card.baseCost, currentLevel)) return;
    try {
      const res = await cfFetch<{ user: UserData }>('/api/action/buy-card', {
        method: 'POST',
        body: { cardId, clientCoins: Math.floor(current.coins), tzOffsetMinutes: getTzOffsetMinutes() }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
        hapticFeedback();
      }
    } catch (err) {
      console.error('Card upgrade failed:', err);
    }
  }, [setUser]);

  const upgradeBoost = useCallback(async (type: 'multiTap' | 'energyLimit' | 'rechargeSpeed') => {
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;
    try {
      const res = await cfFetch<{ user: UserData }>('/api/action/boost', {
        method: 'POST',
        body: { type, clientCoins: Math.floor(current.coins), tzOffsetMinutes: getTzOffsetMinutes() }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
        hapticFeedback();
      }
    } catch (err) {
      console.error('Boost upgrade failed:', err);
    }
  }, [setUser]);

  const fullRefill = useCallback(async () => {
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;
    try {
      const res = await cfFetch<{ user: UserData }>('/api/action/boost', {
        method: 'POST',
        body: { type: 'fullRefill', tzOffsetMinutes: getTzOffsetMinutes() }
      });
      if (res?.user) {
        setUser(res.user);
        hapticFeedback();
      }
    } catch (err: any) {
      alert(err?.message || 'Daily limit reached (6/6). Come back tomorrow!');
    }
  }, [setUser]);

  const claimDailyReward = useCallback(async (): Promise<boolean> => {
    if (isClaimingRef.current) return false;
    isClaimingRef.current = true;
    try {
      const current = latestUserRef.current;
      if (!current || current.status === 'banned') return false;
      try {
        const res = await cfFetch<{ user: UserData }>('/api/action/daily-reward', {
          method: 'POST',
          body: { tzOffsetMinutes: getTzOffsetMinutes() }
        });
        if (res?.user) {
          lastSyncedCoinsRef.current = res.user.coins;
          setUser(res.user);
          hapticFeedback();
          fireConfetti({ particleCount: 60, spread: 65, origin: { y: 0.6 } });
          return true;
        }
        return false;
      } catch (err: any) {
        if (err?.data?.alreadyClaimed) {
          if (err.data.user) setUser(err.data.user);
          alert('You already claimed your reward today!');
          return true;
        } else {
          console.error('Daily claim failed:', err);
          alert(err?.message || 'Failed to claim daily reward. Please reopen the app and try again.');
          return false;
        }
      }
    } finally {
      isClaimingRef.current = false;
    }
  }, [setUser]);

  const claimCipher = useCallback(async (submittedWord: string): Promise<{ ok: boolean; error?: string }> => {
    if (isMutationBusyRef.current) return { ok: false, error: 'Please wait...' };
    isMutationBusyRef.current = true;
    try {
      const current = latestUserRef.current;
      if (!current || current.status === 'banned') return { ok: false, error: 'Unavailable' };
      const word = submittedWord.trim().toUpperCase();
      if (!word) return { ok: false, error: 'Please enter a word' };
      const res = await cfFetch<{ user: UserData }>('/api/action/cipher', {
        method: 'POST',
        body: { word, tzOffsetMinutes: getTzOffsetMinutes() }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
        hapticFeedback();
        fireConfetti({ particleCount: 60, spread: 65, origin: { y: 0.6 }, colors: ['#00a3ff', '#ffffff'] });
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Incorrect cipher word' };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const claimCombo = useCallback(async () => {
    if (isMutationBusyRef.current) return;
    isMutationBusyRef.current = true;
    try {
      const current = latestUserRef.current;
      if (!current || current.status === 'banned') return;
      try {
        const res = await cfFetch<{ user: UserData }>('/api/action/combo', {
          method: 'POST',
          body: { tzOffsetMinutes: getTzOffsetMinutes() }
        });
        if (res?.user) {
          lastSyncedCoinsRef.current = res.user.coins;
          setUser(res.user);
          hapticFeedback();
          fireConfetti({ particleCount: 60, spread: 65, origin: { y: 0.6 } });
        }
      } catch (err) {
        console.error('Combo claim failed:', err);
      }
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const verifyWallet = useCallback(async (txHash: string, walletAddress?: string) => {
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') {
      return { verified: false, pending: false, error: 'Account unavailable' };
    }
    const res = await cfFetch<{ verified?: boolean; pending?: boolean; error?: string; user?: UserData }>(
      '/api/action/verify-wallet',
      {
        method: 'POST',
        body: { txHash, walletAddress: walletAddress || current.walletAddress }
      }
    );
    if (res?.user) setUser(res.user);
    return {
      verified: !!res?.verified || !!res?.user?.isVerified,
      pending: !!res?.pending,
      error: res?.error,
      user: res?.user
    };
  }, [setUser]);

  const stakeTokens = useCallback(async (poolId: string, amount: number, durationDays: number, apy: number) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Action in progress' };
    isMutationBusyRef.current = true;
    try {
      const cleanAmount = Math.floor(Number(amount));
      const res = await cfFetch<{ user: UserData }>('/api/action/stake', {
        method: 'POST',
        body: { poolId, amount: cleanAmount, durationDays, apy }
      });
      if (res?.user) setUser(res.user);
      hapticFeedback();
      fireConfetti({ particleCount: 55, spread: 60, origin: { y: 0.6 } });
      return { success: true, message: `Successfully staked ${cleanAmount.toLocaleString()} $SATO into vault!` };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Staking failed' };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const claimStakingYield = useCallback(async (poolId: string) => {
    if (isMutationBusyRef.current) return { success: false, amount: 0, message: 'Please wait...' };
    isMutationBusyRef.current = true;
    try {
      const res = await cfFetch<{ amount: number; user: UserData }>('/api/action/claim-yield', {
        method: 'POST',
        body: { poolId }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
      }
      hapticFeedback();
      fireConfetti({ particleCount: 45, spread: 50 });
      return { success: true, amount: res.amount || 0, message: `Claimed +${(res.amount || 0).toLocaleString()} $SATO yield!` };
    } catch (err: any) {
      return { success: false, amount: 0, message: err?.message || 'Yield is accumulating, check back soon!' };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const unstakeTokens = useCallback(async (poolId: string) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Please wait...' };
    isMutationBusyRef.current = true;
    try {
      const res = await cfFetch<{ amount: number; user: UserData }>('/api/action/unstake', {
        method: 'POST',
        body: { poolId }
      });
      if (res?.user) {
        lastSyncedCoinsRef.current = res.user.coins;
        setUser(res.user);
      }
      hapticFeedback();
      return {
        success: true,
        returned: res.amount || 0,
        message: res.amount > 0
          ? `Unstaked and claimed +${res.amount.toLocaleString()} yield!`
          : 'Unstaked allocation!'
      };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Unstake failed' };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const claimAirdropTokens = useCallback(async (amount: number) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Claim already in progress' };
    isMutationBusyRef.current = true;
    try {
      const cleanAmount = Math.floor(Number(amount));
      const res = await cfFetch<{ user: UserData }>('/api/action/claim-airdrop', {
        method: 'POST',
        body: { amount: cleanAmount }
      });
      if (res?.user) setUser(res.user);
      hapticFeedback();
      fireConfetti({ particleCount: 70, spread: 75, origin: { y: 0.5 } });
      return { success: true, message: `Successfully claimed ${cleanAmount.toLocaleString()} $SATO to your TON wallet!` };
    } catch (err: any) {
      return { success: false, message: err?.message || 'Claim failed' };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  return {
    user, loading, syncing, authError, isAuthenticated, retryAuth,
    tap, levelUp, buyCard, setUser, settings, myReferrals,
    upgradeBoost, fullRefill, claimCipher, claimCombo, claimDailyReward, verifyWallet,
    stakeTokens, claimStakingYield, unstakeTokens, claimAirdropTokens
  };
};
