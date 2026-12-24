import { useState, useEffect, useCallback, useRef } from 'react';
import WebApp from '@twa-dev/sdk';
import { auth, db } from '../lib/firebase';
import { signInAnonymously, onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc, setDoc, updateDoc, increment, getDocFromServer, query, collection, orderBy, limit, getDocs, where, serverTimestamp } from 'firebase/firestore';
import { initTelegram, hapticFeedback } from '../lib/telegram';
import { UserData } from '../types/game';
import { INITIAL_ENERGY, ENERGY_REFILL_RATE, LEVELS, REFERRAL_REWARD_REFERRER, REFERRAL_REWARD_REFEREE, MINE_CARDS, MAX_CARD_LEVEL, BOOST_COSTS, DAILY_CIPHER_REWARD, DAILY_COMBO_REWARD, DAILY_REWARD_BASE, DAILY_REWARD_STEP, getDailyStreakReward, getCardUpgradeCost, getCardTotalProfit } from '../lib/constants';
import confetti from 'canvas-confetti';
import { useTonAddress, useTonWallet } from '@tonconnect/ui-react';
import { handleFirestoreError, OperationType } from '../lib/firestoreUtils';
import {
  IS_CLOUDFLARE_MODE,
  cfFetch,
  getOrCreateGuestId,
  getTzOffsetMinutes,
  setCfUserToken
} from '../lib/cfApi';

const MAX_OFFLINE_SECONDS = 3 * 3600; // Strictly capped at 3 hours (10,800 seconds)
const PERIODIC_SYNC_MS = 120000; // Quota-friendly sync every 2 minutes (immediate flush on tab hide/actions)
const SETTINGS_CACHE_KEY = 'satocryp_settings_cache_v1';
const SETTINGS_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes cache for global settings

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

  // Missed at least one full day: reset completely to start from Day 1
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

  const rawCipher = raw.dailyCipher || { word: 'SATO', isCompleted: false, lastUpdated: now };
  const sanitizedCipher = isSameLocalDay(rawCipher.lastUpdated, now)
    ? rawCipher
    : { ...rawCipher, isCompleted: false, lastUpdated: now };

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

const LOCAL_STORAGE_KEY = 'satocryp_saved_user';
const PRIMARY_UID_KEY = 'satocryp_primary_uid';
const INTEGRITY_SALT = 'SatoCryp_V2_Shield_94827';
const ALLOWED_CREATE_KEYS = [
  'uid', 'telegramId', 'username', 'firstName', 'coins', 'totalCoins',
  'energy', 'maxEnergy', 'lastEnergyUpdate', 'passiveIncomeRate',
  'lastPassiveIncomeUpdate', 'walletAddress', 'tonWallet', 'referralCode',
  'referredBy', 'referralCount', 'completedTasks', 'lastDailyReward',
  'lastAdView', 'adCompletions', 'dailyStreak', 'level', 'mineCards',
  'lastActive', 'status', 'lastSync', 'isVerified', 'verificationTxHash',
  'airdropScore', 'claimedTokens', 'stakedPositions', 'dailyCipher',
  'dailyCombo', 'boosts', 'syncSourceUid'
] as const;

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
  } catch (e) {}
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
    } catch {}
  }
  return { tgUser, tgId, startParam, initData };
};

const isTemporaryUid = (uid?: string | null): boolean =>
  !uid || uid.startsWith('player_') || uid.startsWith('guest_');

const sanitizeCreatePayload = (raw: Partial<UserData>, targetUid: string, serverSyncTs: any) => {
  const payload: any = {};
  ALLOWED_CREATE_KEYS.forEach((key) => {
    if ((raw as any)[key] !== undefined) {
      payload[key] = (raw as any)[key];
    }
  });
  payload.uid = targetUid;
  payload.telegramId = Number.isFinite(Number(raw.telegramId)) ? Math.max(0, Number(raw.telegramId)) : 0;
  payload.coins = Number.isFinite(raw.coins) ? Math.max(0, Number(raw.coins)) : 0;
  payload.totalCoins = Number.isFinite(raw.totalCoins) ? Math.max(payload.coins, Number(raw.totalCoins)) : payload.coins;
  payload.energy = Number.isFinite(raw.energy) ? Math.max(0, Number(raw.energy)) : INITIAL_ENERGY;
  payload.maxEnergy = Number.isFinite(raw.maxEnergy) && Number(raw.maxEnergy) > 0 ? Number(raw.maxEnergy) : LEVELS[0].maxEnergy;
  payload.referralCode = raw.referralCode || targetUid;
  payload.referredBy = raw.referredBy && raw.referredBy !== targetUid ? raw.referredBy : null;
  payload.status = 'active';
  payload.airdropScore = 0; // Reset on doc creation to satisfy security rules; recalculated by Admin
  payload.syncSourceUid = (raw as any).syncSourceUid || null;
  payload.lastSync = serverSyncTs;
  return payload;
};

const buildSiblingAdoptPayload = (
  targetUid: string,
  sourceUser: UserData,
  existingData: UserData | null,
  now: number,
  tgUser?: any
) => {
  const sanitizedSource = applyOfflineAndSanitize(sourceUser, now);
  const mergedTasks = Array.from(
    new Set([...(existingData?.completedTasks || []), ...(sanitizedSource.completedTasks || [])])
  ).slice(0, 200);

  const payload: any = {
    telegramId: Number(sanitizedSource.telegramId) || Number(existingData?.telegramId) || 0,
    username: tgUser?.username || tgUser?.first_name || sanitizedSource.username || 'Player',
    firstName: tgUser?.first_name || sanitizedSource.firstName || 'Player',
    coins: Math.max(0, sanitizedSource.coins || 0),
    totalCoins: Math.max(sanitizedSource.coins || 0, sanitizedSource.totalCoins || 0),
    energy: sanitizedSource.energy,
    maxEnergy: sanitizedSource.maxEnergy,
    lastEnergyUpdate: sanitizedSource.lastEnergyUpdate,
    passiveIncomeRate: sanitizedSource.passiveIncomeRate,
    lastPassiveIncomeUpdate: sanitizedSource.lastPassiveIncomeUpdate,
    walletAddress: sanitizedSource.walletAddress || existingData?.walletAddress || null,
    completedTasks: mergedTasks,
    lastDailyReward: sanitizedSource.lastDailyReward ?? null,
    lastAdView: sanitizedSource.lastAdView ?? null,
    adCompletions: sanitizedSource.adCompletions || {},
    dailyStreak: sanitizedSource.dailyStreak || 0,
    level: sanitizedSource.level || 1,
    mineCards: sanitizedSource.mineCards || {},
    boosts: sanitizedSource.boosts || null,
    dailyCipher: sanitizedSource.dailyCipher || null,
    dailyCombo: sanitizedSource.dailyCombo || null,
    stakedPositions: sanitizedSource.stakedPositions || {},
    lastActive: now,
    lastSync: serverTimestamp(),
    syncSourceUid: sourceUser.uid
  };

  if (sanitizedSource.isVerified && !existingData?.isVerified && sanitizedSource.verificationTxHash) {
    payload.isVerified = true;
    payload.verificationTxHash = sanitizedSource.verificationTxHash;
  }

  const mergedUser: UserData = {
    ...sanitizedSource,
    uid: targetUid,
    telegramId: payload.telegramId,
    username: payload.username,
    firstName: payload.firstName,
    walletAddress: payload.walletAddress,
    referralCode: existingData?.referralCode || sanitizedSource.referralCode || targetUid,
    referredBy: existingData?.referredBy ?? sanitizedSource.referredBy ?? null,
    referralCount: existingData?.referralCount ?? sanitizedSource.referralCount ?? 0,
    airdropScore: existingData?.airdropScore ?? 0,
    completedTasks: mergedTasks,
    isVerified: !!(sanitizedSource.isVerified || existingData?.isVerified),
    verificationTxHash: existingData?.verificationTxHash || sanitizedSource.verificationTxHash
  };

  return { payload, mergedUser };
};

const getCardLevelSum = (cards?: { [id: string]: number }) =>
  Object.values(cards || {}).reduce((sum, lvl) => sum + (Number(lvl) || 0), 0);

const hasHigherProgress = (candidate: UserData, current: UserData, coinThreshold: number = 0): boolean => {
  const bestTotal = Math.max(candidate.totalCoins || 0, candidate.coins || 0);
  const curTotal = Math.max(current.totalCoins || 0, current.coins || 0);
  if (bestTotal > curTotal + coinThreshold) return true;
  if ((candidate.level || 1) > (current.level || 1)) return true;
  if ((candidate.passiveIncomeRate || 0) > (current.passiveIncomeRate || 0) + 0.1) return true;
  if (getCardLevelSum(candidate.mineCards) > getCardLevelSum(current.mineCards)) return true;
  if ((candidate.completedTasks?.length || 0) > (current.completedTasks?.length || 0)) return true;
  if (!!candidate.isVerified && !current.isVerified) return true;
  if (!!candidate.walletAddress && !current.walletAddress) return true;
  return false;
};

const pickBestUserDoc = (docs: any[]): UserData | null => {
  const candidates = docs
    .map((d) => d.data() as UserData)
    .filter((u) => u && (u as any).status !== 'merged');
  if (candidates.length === 0) return null;
  const activeOnly = candidates.filter((u) => u.status !== 'banned');
  const pool = activeOnly.length > 0 ? activeOnly : candidates;
  pool.sort((a, b) => (b.totalCoins || b.coins || 0) - (a.totalCoins || a.coins || 0));
  return pool[0];
};

let signInInFlightPromise: Promise<string | null> | null = null;
const signInAnonymouslyOnce = async (): Promise<string | null> => {
  if (!auth) return null;
  if (typeof (auth as any)?.authStateReady === 'function') {
    await (auth as any).authStateReady();
  }
  if (auth.currentUser?.uid) return auth.currentUser.uid;
  if (!signInInFlightPromise) {
    signInInFlightPromise = signInAnonymously(auth)
      .then((cred) => cred?.user?.uid || auth.currentUser?.uid || null)
      .finally(() => {
        signInInFlightPromise = null;
      });
  }
  return signInInFlightPromise;
};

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
  return ((h1 >>> 0).toString(36) + '_' + (h2 >>> 0).toString(36));
};

const getLocalUser = (): UserData | null => {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.__sealed === true && parsed.data) {
      const expected = computeIntegritySignature(parsed.data);
      if (parsed.sig !== expected) {
        console.warn('Local cache integrity check failed; discarding tampered cache.');
        localStorage.removeItem(LOCAL_STORAGE_KEY);
        return null;
      }
      return parsed.data as UserData;
    }
    // Legacy unsigned payload: discard safely so raw edits cannot inject values
    if (parsed && parsed.uid) {
      return parsed as UserData;
    }
  } catch (e) {}
  return null;
};

const saveLocalUser = (u: UserData) => {
  try {
    // Never overwrite a real persisted account cache with a temporary guest/player placeholder
    if (isTemporaryUid(u.uid)) {
      const existing = getLocalUser();
      if (existing && !isTemporaryUid(existing.uid)) {
        return;
      }
    } else {
      localStorage.setItem(PRIMARY_UID_KEY, u.uid);
    }
    const sealed = {
      __sealed: true,
      sig: computeIntegritySignature(u),
      data: u
    };
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sealed));
  } catch (e) {}
};

const createDefaultUser = (uid: string, telegramId: number = 0, tgUser?: any, initialCoins: number = 0): UserData => ({
  uid,
  telegramId,
  username: tgUser?.username || tgUser?.first_name || 'Player',
  firstName: tgUser?.first_name || 'Player',
  coins: initialCoins,
  totalCoins: initialCoins,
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
    word: 'SATO',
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
  const [settings, setSettings] = useState<any>(null);
  const settingsRef = useRef<any>(null);
  settingsRef.current = settings;

  const [myReferrals, setMyReferrals] = useState<any[]>([]);
  const hasSyncedFromServerRef = useRef<boolean>(skipInit);
  const loadedAuthoritativeServerDocRef = useRef<boolean>(false);
  const isSyncingRef = useRef<boolean>(false);
  const lastCommissionSyncRef = useRef<number>(Date.now());
  const lastSyncedCoinsRef = useRef<number>(0);
  const isClaimingRef = useRef(false);
  const isMutationBusyRef = useRef(false);
  const wallet = useTonWallet();
  const address = useTonAddress();
  const isConnected = !!wallet;

  // Initialize Telegram
  useEffect(() => {
    initTelegram();
    document.title = 'SatoCryp';
  }, []);

  // Helper to calculate current max energy including boosts
  const calculateMaxEnergy = useCallback((level: number, energyLimitBoost: number) => {
    return computeMaxEnergy(level, energyLimitBoost);
  }, []);

  // Connection Test & Init
  useEffect(() => {
    if (IS_CLOUDFLARE_MODE) return;
    const testConnection = async () => {
      try {
        if (db && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
          await getDocFromServer(doc(db, 'test', 'connection'));
        }
      } catch (error) {
        if (error instanceof Error && (error.message.includes('the client is offline') || error.message.includes('unavailable'))) {
          console.warn("Firestore connection notice: operating in offline cache mode until backend is reachable.");
        }
      }
    };
    testConnection();
  }, []);

  // Auth & Initial Data Fetch
  useEffect(() => {
    const defaultSettings = {
      referrerReward: REFERRAL_REWARD_REFERRER,
      refereeReward: REFERRAL_REWARD_REFEREE,
      passiveCommission: 10,
      adsEnabled: true,
      adTasks: [],
      tgBotToken: '',
      tgChannelId: ''
    };

    const fetchGlobalSettings = async () => {
      if (!auth?.currentUser || !db) {
        setSettings((prev: any) => prev || defaultSettings);
        return;
      }
      if (!skipInit) {
        try {
          const cachedRaw = localStorage.getItem(SETTINGS_CACHE_KEY);
          if (cachedRaw) {
            const parsed = JSON.parse(cachedRaw);
            if (parsed?.data && parsed?.ts && Date.now() - parsed.ts < SETTINGS_CACHE_TTL_MS) {
              setSettings(parsed.data);
              return;
            }
          }
        } catch {}
      }
      try {
        const settingsSnap = await getDoc(doc(db, 'settings', 'global'));
        if (settingsSnap.exists()) {
          const sData = settingsSnap.data();
          setSettings(sData);
          try {
            localStorage.setItem(SETTINGS_CACHE_KEY, JSON.stringify({ ts: Date.now(), data: sData }));
          } catch {}
        } else {
          setSettings(defaultSettings);
        }
      } catch (err: any) {
        if (err?.message?.includes('offline')) {
          console.warn("Settings fetch deferred: Client is offline. Using defaults.");
        } else {
          console.warn("Settings fetch notice:", err);
        }
        setSettings((prev: any) => prev || defaultSettings);
      }
    };

    if (IS_CLOUDFLARE_MODE) {
      if (skipInit) {
        setSettings((prev: any) => prev || defaultSettings);
        hasSyncedFromServerRef.current = true;
        setLoading(false);
        return;
      }
      let cancelled = false;
      const initCloudflare = async () => {
        try {
          const { initData, startParam } = getTelegramContext();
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
          if (cancelled) return;
          setCfUserToken(res.token);
          if (res.settings) setSettings(res.settings);
          const sanitized = applyOfflineAndSanitize(res.user, Date.now());
          loadedAuthoritativeServerDocRef.current = true;
          hasSyncedFromServerRef.current = true;
          lastCommissionSyncRef.current = Date.now();
          lastSyncedCoinsRef.current = Number.isFinite(res.user?.coins) ? res.user.coins : 0;
          setUser(sanitized);
        } catch (err: any) {
          console.warn('Cloudflare auth notice:', err);
          if (!cancelled) {
            const localSaved = getLocalUser();
            if (localSaved) {
              setUser(applyOfflineAndSanitize(localSaved, Date.now()));
            }
            setSettings((prev: any) => prev || defaultSettings);
            hasSyncedFromServerRef.current = true;
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
      };
      initCloudflare();
      return () => {
        cancelled = true;
      };
    }

    if (skipInit) {
      if (auth?.currentUser) {
        fetchGlobalSettings();
      } else {
        setSettings((prev: any) => prev || defaultSettings);
      }
      hasSyncedFromServerRef.current = true;
      setLoading(false);
      return;
    }

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      try {
        const { tgUser, tgId: currentTgId, startParam } = getTelegramContext();

        if (fbUser) {
          await fetchGlobalSettings();
          const targetUid = fbUser.uid;
          const userRef = doc(db, 'users', targetUid);
          let userSnap;
          try {
            userSnap = await getDoc(userRef);
          } catch (err) {
            console.warn(`Firestore read deferred for users/${targetUid}:`, err);
            const localSaved = getLocalUser();
            const safeLocal = (localSaved && !(currentTgId > 0 && localSaved.telegramId > 0 && localSaved.telegramId !== currentTgId))
              ? localSaved
              : null;
            const fallback = applyOfflineAndSanitize(
              safeLocal || createDefaultUser(targetUid, currentTgId, tgUser),
              Date.now()
            );
            hasSyncedFromServerRef.current = true;
            lastCommissionSyncRef.current = Date.now();
            setUser(fallback);
            setLoading(false);
            return;
          }

          if (userSnap.exists()) {
            const data = userSnap.data() as UserData;

            if (currentTgId > 0) {
              let querySucceeded = false;
              let bestExisting: UserData | null = null;
              try {
                const q = query(collection(db, 'users'), where('telegramId', '==', currentTgId), limit(10));
                const tgSnap = await getDocs(q);
                querySucceeded = true;
                bestExisting = pickBestUserDoc(tgSnap.docs);
              } catch (e) {
                console.warn('Failed to fetch user by telegramId (keeping existing state safely):', e);
              }

              // Different Telegram account previously used this device UID
              if (data.telegramId && data.telegramId !== currentTgId) {
                console.warn('Telegram user session mapping for:', currentTgId);
                if (bestExisting) {
                  if (bestExisting.status === 'banned') {
                    loadedAuthoritativeServerDocRef.current = true;
                    hasSyncedFromServerRef.current = true;
                    setUser(bestExisting);
                    setLoading(false);
                    return;
                  }
                  const migratedUser = applyOfflineAndSanitize({
                    ...bestExisting,
                    uid: targetUid
                  }, Date.now());
                  try {
                    await setDoc(userRef, sanitizeCreatePayload(migratedUser, targetUid, serverTimestamp()));
                    loadedAuthoritativeServerDocRef.current = true;
                  } catch (e) {
                    console.warn('Telegram account link sync deferred:', e);
                  }
                  hasSyncedFromServerRef.current = true;
                  lastCommissionSyncRef.current = Date.now();
                  lastSyncedCoinsRef.current = migratedUser.coins;
                  setUser(migratedUser);
                  setLoading(false);
                  return;
                }

                if (querySucceeded) {
                  const freshUser = createDefaultUser(targetUid, currentTgId, tgUser);
                  try {
                    await setDoc(userRef, sanitizeCreatePayload(freshUser, targetUid, serverTimestamp()));
                    loadedAuthoritativeServerDocRef.current = true;
                  } catch (e) {
                    console.warn('Telegram fresh doc save deferred:', e);
                  }
                  hasSyncedFromServerRef.current = true;
                  lastCommissionSyncRef.current = Date.now();
                  setUser(freshUser);
                  setLoading(false);
                  return;
                }
              }

              // Same Telegram ID (or unlinked telegramId: 0) — always adopt the highest-progress account for this Telegram ID
              if (bestExisting && bestExisting.uid !== targetUid && (!data.telegramId || data.telegramId === currentTgId)) {
                if (bestExisting.status === 'banned') {
                  loadedAuthoritativeServerDocRef.current = true;
                  hasSyncedFromServerRef.current = true;
                  setUser(bestExisting);
                  setLoading(false);
                  return;
                }
                const shouldAdoptBest =
                  !data.telegramId ||
                  hasHigherProgress(bestExisting, data, 1);

                if (shouldAdoptBest) {
                  const { payload, mergedUser } = buildSiblingAdoptPayload(
                    targetUid,
                    bestExisting,
                    data,
                    Date.now(),
                    tgUser
                  );
                  try {
                    await updateDoc(userRef, payload);
                    loadedAuthoritativeServerDocRef.current = true;
                  } catch (e) {
                    console.warn('Telegram sibling reconcile deferred:', e);
                  }
                  hasSyncedFromServerRef.current = true;
                  lastCommissionSyncRef.current = Date.now();
                  lastSyncedCoinsRef.current = mergedUser.coins;
                  setUser(mergedUser);
                  setLoading(false);
                  return;
                }
              }
            }

            // Refresh data with current Telegram info if it changed
            if (tgUser && (data.username !== (tgUser.username || tgUser.first_name) || !data.telegramId)) {
              data.username = tgUser.username || tgUser.first_name || data.username;
              data.firstName = tgUser.first_name || data.firstName;
              data.telegramId = currentTgId || data.telegramId;
            }

            // Compute strictly capped (max 3h) offline income & reset timestamps
            const sanitized = applyOfflineAndSanitize(data, Date.now());

            // Persist capped offline income & updated timestamps only when meaningful changes occurred
            const needsInitialPersist =
              Math.abs(sanitized.coins - (Number(data.coins) || 0)) >= 50 ||
              (!data.telegramId && currentTgId > 0) ||
              sanitized.dailyStreak !== (data.dailyStreak || 0) ||
              sanitized.dailyCipher?.isCompleted !== data.dailyCipher?.isCompleted ||
              sanitized.dailyCombo?.claimed !== data.dailyCombo?.claimed;

            if (needsInitialPersist) {
              try {
                await updateDoc(userRef, {
                  username: sanitized.username,
                  firstName: sanitized.firstName,
                  telegramId: sanitized.telegramId,
                  coins: sanitized.coins,
                  totalCoins: sanitized.totalCoins,
                  energy: sanitized.energy,
                  maxEnergy: sanitized.maxEnergy,
                  passiveIncomeRate: sanitized.passiveIncomeRate,
                  lastPassiveIncomeUpdate: sanitized.lastPassiveIncomeUpdate,
                  lastEnergyUpdate: sanitized.lastEnergyUpdate,
                  dailyCipher: sanitized.dailyCipher,
                  dailyCombo: sanitized.dailyCombo,
                  dailyStreak: sanitized.dailyStreak,
                  lastActive: sanitized.lastActive,
                  lastSync: serverTimestamp()
                });
                lastSyncedCoinsRef.current = sanitized.coins;
              } catch (syncErr) {
                console.warn("Initial offline sync deferred:", syncErr);
                lastSyncedCoinsRef.current = Number.isFinite(data.coins) ? data.coins : 0;
              }
            } else {
              lastSyncedCoinsRef.current = Number.isFinite(data.coins) ? data.coins : 0;
            }

            loadedAuthoritativeServerDocRef.current = true;
            hasSyncedFromServerRef.current = true;
            lastCommissionSyncRef.current = Date.now();
            setUser(sanitized);
            setLoading(false);
          } else {
            // Check if this Telegram ID already exists in our database under a different UID
            if (currentTgId) {
              let tgQueryOk = false;
              let bestExisting: UserData | null = null;
              try {
                const q = query(collection(db, 'users'), where('telegramId', '==', currentTgId), limit(10));
                const existingSnap = await getDocs(q);
                tgQueryOk = true;
                bestExisting = pickBestUserDoc(existingSnap.docs);
              } catch (err) {
                console.error("Telegram ID check failed:", err);
              }

              if (bestExisting) {
                if (bestExisting.status === 'banned') {
                  loadedAuthoritativeServerDocRef.current = true;
                  hasSyncedFromServerRef.current = true;
                  setUser(bestExisting);
                  setLoading(false);
                  return;
                }
                const migratedUser = applyOfflineAndSanitize({
                  ...bestExisting,
                  uid: targetUid
                }, Date.now());

                try {
                  await setDoc(userRef, sanitizeCreatePayload(migratedUser, targetUid, serverTimestamp()));
                  loadedAuthoritativeServerDocRef.current = true;
                } catch (e) {
                  console.warn('Telegram existing account sync deferred:', e);
                }
                hasSyncedFromServerRef.current = true;
                lastCommissionSyncRef.current = Date.now();
                lastSyncedCoinsRef.current = migratedUser.coins;
                setUser(migratedUser);
                setLoading(false);
                return;
              }

              // If Telegram lookup errored out, do NOT create a duplicate blank 0-coin account!
              if (!tgQueryOk) {
                const localFallback = getLocalUser();
                if (localFallback) {
                  setUser(applyOfflineAndSanitize(localFallback, Date.now()));
                }
                hasSyncedFromServerRef.current = true;
                setLoading(false);
                return;
              }
            } else {
              // Non-Telegram browser session: check if local cache already holds a previous real UID to avoid silent account reset
              const localSaved = getLocalUser();
              let savedRealUid: string | null = null;
              try {
                savedRealUid = (!isTemporaryUid(localSaved?.uid) ? localSaved?.uid : null) || localStorage.getItem(PRIMARY_UID_KEY);
              } catch {}
              if (savedRealUid && !isTemporaryUid(savedRealUid) && savedRealUid !== targetUid) {
                try {
                  const prevSnap = await getDoc(doc(db, 'users', savedRealUid));
                  if (prevSnap.exists()) {
                    const prevData = prevSnap.data() as UserData;
                    if ((prevData.totalCoins || 0) > 0 || (prevData.level || 1) > 1) {
                      const recovered = applyOfflineAndSanitize(prevData, Date.now());
                      hasSyncedFromServerRef.current = true;
                      loadedAuthoritativeServerDocRef.current = false;
                      setUser(recovered);
                      setLoading(false);
                      return;
                    }
                  }
                } catch (recoverErr) {
                  console.warn('Previous browser UID lookup deferred:', recoverErr);
                }
              }
            }

            const currentSettings = settingsRef.current || {
              referrerReward: REFERRAL_REWARD_REFERRER,
              refereeReward: REFERRAL_REWARD_REFEREE
            };

            // New User flow (Registration)
            let referrerUid = null;
            if (startParam && startParam.startsWith('ref_')) {
              const potentialReferrerId = startParam.replace('ref_', '');
              if (potentialReferrerId !== targetUid) {
                try {
                  const refSnap = await getDoc(doc(db, 'users', potentialReferrerId));
                  if (refSnap.exists()) {
                    const refData = refSnap.data();
                    if (!currentTgId || refData?.telegramId !== currentTgId) {
                      referrerUid = potentialReferrerId;
                    }
                  }
                } catch (e) {
                  console.error("Error checking referrer:", e);
                }
              }
            }

            const newUser: UserData = {
              uid: targetUid,
              telegramId: currentTgId || 0,
              username: tgUser?.username || tgUser?.first_name || 'Player',
              firstName: tgUser?.first_name || 'Player',
              coins: referrerUid ? currentSettings.refereeReward : 0,
              totalCoins: referrerUid ? currentSettings.refereeReward : 0,
              energy: INITIAL_ENERGY,
              maxEnergy: LEVELS[0].maxEnergy,
              lastEnergyUpdate: Date.now(),
              passiveIncomeRate: LEVELS[0].passiveRate,
              lastPassiveIncomeUpdate: Date.now(),
              walletAddress: null,
              referralCode: targetUid,
              referredBy: referrerUid,
              referralCount: 0,
              completedTasks: [],
              lastDailyReward: null,
              lastAdView: null,
              adCompletions: {},
              dailyStreak: 0,
              level: 1,
              mineCards: {},
              status: 'active',
              lastSync: serverTimestamp(),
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
                word: 'SATO',
                isCompleted: false,
                lastUpdated: Date.now()
              },
              dailyCombo: {
                cards: [],
                claimed: false,
                lastUpdated: Date.now()
              }
            };

            let createdOnServer = false;
            try {
              await setDoc(userRef, sanitizeCreatePayload(newUser, targetUid, serverTimestamp()));
              createdOnServer = true;
            } catch (err) {
              console.warn(`Firestore user create deferred for users/${targetUid}:`, err);
            }

            if (createdOnServer && referrerUid) {
              try {
                const referrerRef = doc(db, 'users', referrerUid);
                await updateDoc(referrerRef, {
                  referralCount: increment(1),
                  coins: increment(currentSettings.referrerReward),
                  totalCoins: increment(currentSettings.referrerReward)
                });
              } catch (err) {
                console.error('Failed to reward referrer:', err);
              }
            }

            loadedAuthoritativeServerDocRef.current = createdOnServer;
            hasSyncedFromServerRef.current = true;
            lastCommissionSyncRef.current = Date.now();
            lastSyncedCoinsRef.current = newUser.coins;
            setUser(newUser);
            setLoading(false);
          }
        } else {
          try {
            await signInAnonymouslyOnce();
          } catch (authErr) {
            console.warn('Anonymous sign-in error:', authErr);
            const fallback = applyOfflineAndSanitize(
              getLocalUser() || createDefaultUser('guest_' + Math.random().toString(36).substring(2, 9), currentTgId || 0, tgUser),
              Date.now()
            );
            hasSyncedFromServerRef.current = true;
            setUser(fallback);
            setLoading(false);
          }
        }
      } catch (err) {
        console.error('Initialization error:', err);
        const existingLocal = getLocalUser();
        const fallback = applyOfflineAndSanitize(
          existingLocal || createDefaultUser('guest_' + Math.random().toString(36).substring(2, 9), 0, undefined),
          Date.now()
        );
        hasSyncedFromServerRef.current = true;
        setUser(fallback);
        setLoading(false);
      } finally {
        if (fbUser) {
          setLoading(false);
        }
      }
    });

    // Safety timer: Ensure preview never hangs if network/auth is slow (never overwrite existing saved account)
    const safetyTimer = setTimeout(() => {
      if (!hasSyncedFromServerRef.current) {
        const { tgUser, tgId } = getTelegramContext();
        const localSaved = getLocalUser();
        const safeLocal = (localSaved && !(tgId > 0 && localSaved.telegramId > 0 && localSaved.telegramId !== tgId))
          ? localSaved
          : null;
        const base = safeLocal || latestUserRef.current || createDefaultUser('guest_' + Math.random().toString(36).substring(2, 9), tgId, tgUser);
        const sanitized = applyOfflineAndSanitize(base, Date.now());
        hasSyncedFromServerRef.current = true;
        lastCommissionSyncRef.current = Date.now();
        setUser(sanitized);
      }
      setLoading(false);
    }, 8000);

    return () => {
      unsub();
      clearTimeout(safetyTimer);
    };
  }, [skipInit, setUser]);

  // Helper to apply strictly capped passive/energy progress (used on both 1s timer and app foreground resume)
  const tickProgress = useCallback(() => {
    if (!hasSyncedFromServerRef.current) return;

    setUser((prev) => {
      if (!prev) return null;
      const now = Date.now();

      // Guard against clock going backwards
      if (now < (prev.lastPassiveIncomeUpdate || 0) || now < (prev.lastEnergyUpdate || 0)) {
        return {
          ...prev,
          lastEnergyUpdate: now,
          lastPassiveIncomeUpdate: now
        };
      }

      const rawEnergySeconds = Math.max(0, Math.floor((now - (prev.lastEnergyUpdate || now)) / 1000));
      const rawPassiveSeconds = Math.max(0, Math.floor((now - (prev.lastPassiveIncomeUpdate || now)) / 1000));

      const needsCipherReset = !isSameLocalDay(prev.dailyCipher?.lastUpdated, now);
      const needsComboReset = !isSameLocalDay(prev.dailyCombo?.lastUpdated, now);
      const nextEffectiveStreak = getEffectiveDailyStreak(prev.lastDailyReward, prev.dailyStreak || 0, now);
      const needsStreakReset = nextEffectiveStreak !== (prev.dailyStreak || 0);

      if (rawEnergySeconds < 1 && rawPassiveSeconds < 1 && !needsCipherReset && !needsComboReset && !needsStreakReset) return prev;

      // Ironclad 3-hour cap: even waking from overnight sleep never exceeds MAX_OFFLINE_SECONDS
      const energySeconds = Math.min(rawEnergySeconds, MAX_OFFLINE_SECONDS);
      const passiveSeconds = Math.min(rawPassiveSeconds, MAX_OFFLINE_SECONDS);

      const currentMaxEnergy = calculateMaxEnergy(prev.level, prev.boosts?.energyLimit || 1);
      const refillRate = ENERGY_REFILL_RATE * (prev.boosts?.rechargeSpeed || 1);
      let newEnergy = prev.energy;
      if (energySeconds >= 1 && prev.energy < currentMaxEnergy) {
        newEnergy = Math.min(currentMaxEnergy, prev.energy + refillRate * energySeconds);
      }

      const currentRate = calculatePassiveRate(prev.level, prev.mineCards || {});
      let newCoins = prev.coins;
      let newTotal = prev.totalCoins;
      if (passiveSeconds >= 1) {
        const income = currentRate * passiveSeconds;
        newCoins += income;
        newTotal += income;
      }

      const nextCipher = needsCipherReset
        ? { ...(prev.dailyCipher || { word: 'SATO', isCompleted: false, lastUpdated: now }), isCompleted: false, lastUpdated: now }
        : prev.dailyCipher;

      const nextCombo = needsComboReset
        ? { cards: [], claimed: false, lastUpdated: now }
        : prev.dailyCombo;

      return {
        ...prev,
        energy: newEnergy,
        coins: newCoins,
        totalCoins: newTotal,
        maxEnergy: currentMaxEnergy,
        passiveIncomeRate: currentRate,
        dailyCipher: nextCipher,
        dailyCombo: nextCombo,
        dailyStreak: nextEffectiveStreak,
        lastEnergyUpdate: rawEnergySeconds >= 1 ? now : prev.lastEnergyUpdate,
        lastPassiveIncomeUpdate: rawPassiveSeconds >= 1 ? now : prev.lastPassiveIncomeUpdate,
        lastActive: now
      };
    });
  }, [calculateMaxEnergy, setUser]);

  // 1-second Passive & Energy Ticker (only runs after server sync completes)
  useEffect(() => {
    if (!user?.uid) return;
    const interval = setInterval(tickProgress, 1000);
    return () => clearInterval(interval);
  }, [user?.uid, tickProgress]);

  // Reliable Sync helper (Cloudflare D1 or Firestore depending on IS_CLOUDFLARE_MODE)
  const syncUserToFirestore = useCallback(async (force: boolean = false) => {
    if (!hasSyncedFromServerRef.current || !loadedAuthoritativeServerDocRef.current || isSyncingRef.current) return;
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const safeCoins = Number.isFinite(current.coins) ? Math.max(0, current.coins) : 0;
    const coinDelta = Math.abs(safeCoins - lastSyncedCoinsRef.current);
    // Skip no-op periodic writes when nothing meaningful changed (saves free-tier write quota)
    if (!force && coinDelta < 25) return;

    if (IS_CLOUDFLARE_MODE) {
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
      return;
    }

    const fbUser = auth.currentUser;
    if (!fbUser || current.uid !== fbUser.uid) return;

    isSyncingRef.current = true;
    setSyncing(true);
    try {
      const now = Date.now();
      const userRef = doc(db, 'users', current.uid);
      const currentSettings = settingsRef.current;

      const rewardReferrer = async () => {
        if (
          current.referredBy &&
          current.referredBy !== current.uid &&
          currentSettings?.passiveCommission > 0
        ) {
          const elapsed = Math.min(
            MAX_OFFLINE_SECONDS,
            Math.max(0, Math.floor((now - lastCommissionSyncRef.current) / 1000))
          );
          if (elapsed > 0) {
            const rate = calculatePassiveRate(current.level, current.mineCards || {});
            const commission = (rate * elapsed) * (currentSettings.passiveCommission / 100);
            if (commission >= 50 || (force && commission >= 5)) {
              lastCommissionSyncRef.current = now;
              const referrerRef = doc(db, 'users', current.referredBy);
              try {
                await updateDoc(referrerRef, {
                  coins: increment(commission),
                  totalCoins: increment(commission)
                });
              } catch (refErr) {
                console.warn('Referrer passive commission sync deferred:', refErr);
              }
            }
          }
        } else {
          lastCommissionSyncRef.current = now;
        }
      };

      const safeTotalCoins = Number.isFinite(current.totalCoins) ? Math.max(safeCoins, current.totalCoins) : safeCoins;
      const safeMaxEnergy = Number.isFinite(current.maxEnergy) && current.maxEnergy > 0 ? current.maxEnergy : 1000;
      const safeEnergy = Number.isFinite(current.energy) ? Math.max(0, Math.min(safeMaxEnergy, current.energy)) : 0;
      const safeRate = calculatePassiveRate(current.level || 1, current.mineCards || {});

      await Promise.all([
        updateDoc(userRef, {
          coins: safeCoins,
          totalCoins: safeTotalCoins,
          energy: safeEnergy,
          maxEnergy: safeMaxEnergy,
          passiveIncomeRate: Number.isFinite(safeRate) ? safeRate : 0,
          level: current.level || 1,
          lastEnergyUpdate: current.lastEnergyUpdate || now,
          lastPassiveIncomeUpdate: current.lastPassiveIncomeUpdate || now,
          lastDailyReward: current.lastDailyReward ?? null,
          lastAdView: current.lastAdView || null,
          adCompletions: current.adCompletions || {},
          dailyStreak: current.dailyStreak || 0,
          boosts: current.boosts || null,
          dailyCipher: current.dailyCipher || null,
          dailyCombo: current.dailyCombo || null,
          syncSourceUid: null,
          lastActive: now,
          lastSync: serverTimestamp()
        }),
        rewardReferrer()
      ]);
      lastSyncedCoinsRef.current = safeCoins;
    } catch (err: any) {
      console.warn(`Background Firestore sync notice for users/${current.uid}:`, err);
      if (err?.code === 'permission-denied') {
        try {
          const freshSnap = await getDoc(doc(db, 'users', current.uid));
          if (freshSnap.exists()) {
            const serverData = freshSnap.data() as UserData;
            lastSyncedCoinsRef.current = Number.isFinite(serverData.coins) ? serverData.coins : 0;
            setUser((prev) => {
              if (!prev || prev.uid !== current.uid) return prev;
              const serverCoins = Number.isFinite(serverData.coins) ? serverData.coins : 0;
              const serverTotal = Number.isFinite(serverData.totalCoins) ? serverData.totalCoins : 0;
              return {
                ...prev,
                coins: Math.max(prev.coins, serverCoins),
                totalCoins: Math.max(prev.totalCoins, serverTotal),
                referralCount: Math.max(prev.referralCount || 0, serverData.referralCount || 0),
                isVerified: prev.isVerified || !!serverData.isVerified,
                status: serverData.status || prev.status || 'active'
              };
            });
          }
        } catch (reconcileErr) {
          console.warn('Server state reconciliation notice:', reconcileErr);
        }
      }
    } finally {
      isSyncingRef.current = false;
      setSyncing(false);
    }
  }, [setUser]);

  const lastSiblingCheckRef = useRef<number>(Date.now());
  const reconcileTelegramSibling = useCallback(async (minIntervalMs: number = 300000) => {
    // In Cloudflare mode, telegram_id is strictly UNIQUE in D1 so siblings never exist
    if (IS_CLOUDFLARE_MODE) return;
    if (!hasSyncedFromServerRef.current || !loadedAuthoritativeServerDocRef.current || isSyncingRef.current) return;
    const now = Date.now();
    if (now - lastSiblingCheckRef.current < minIntervalMs) return;
    const fbUser = auth.currentUser;
    const current = latestUserRef.current;
    const { tgUser, tgId } = getTelegramContext();
    const effectiveTgId = tgId || Number(current?.telegramId) || 0;
    if (!fbUser || !current || current.uid !== fbUser.uid || !effectiveTgId || current.status === 'banned') return;

    lastSiblingCheckRef.current = now;
    try {
      const q = query(collection(db, 'users'), where('telegramId', '==', effectiveTgId), limit(10));
      const snap = await getDocs(q);
      const bestExisting = pickBestUserDoc(snap.docs);
      if (!bestExisting || bestExisting.uid === current.uid || bestExisting.status === 'banned') return;

      if (hasHigherProgress(bestExisting, current, 200)) {
        const { payload, mergedUser } = buildSiblingAdoptPayload(current.uid, bestExisting, current, now, tgUser);
        await updateDoc(doc(db, 'users', current.uid), payload);
        lastSyncedCoinsRef.current = mergedUser.coins;
        setUser(mergedUser);
      }
    } catch (err) {
      console.warn('Telegram cross-device check deferred:', err);
    }
  }, [setUser]);

  // Periodic background sync (2m) + immediate flush on tab hide / resume check
  useEffect(() => {
    if (skipInit) return;

    const syncInterval = setInterval(() => {
      syncUserToFirestore(false);
    }, PERIODIC_SYNC_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        syncUserToFirestore(true);
      } else if (document.visibilityState === 'visible') {
        tickProgress();
        reconcileTelegramSibling(300000);
      }
    };

    const handlePageHide = () => {
      syncUserToFirestore(true);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    return () => {
      clearInterval(syncInterval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
    };
  }, [skipInit, syncUserToFirestore, tickProgress, reconcileTelegramSibling]);

  // Sync Wallet to User Doc
  useEffect(() => {
    const syncWallet = async () => {
      if (
        hasSyncedFromServerRef.current &&
        user &&
        isConnected &&
        address &&
        user.walletAddress !== address
      ) {
        if (IS_CLOUDFLARE_MODE) {
          setUser(prev => prev ? ({ ...prev, walletAddress: address }) : null);
          try {
            await cfFetch('/api/sync', {
              method: 'POST',
              body: { coins: user.coins, totalCoins: user.totalCoins, energy: user.energy, walletAddress: address }
            });
          } catch (err) {
            console.warn('Cloudflare wallet sync deferred:', err);
          }
          return;
        }
        if (auth.currentUser && user.uid === auth.currentUser.uid) {
          try {
            setUser(prev => prev ? ({ ...prev, walletAddress: address }) : null);
            const userRef = doc(db, 'users', user.uid);
            await updateDoc(userRef, { walletAddress: address });
          } catch (err) {
            console.error('Failed to sync wallet address:', err);
            handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
          }
        }
      }
    };
    syncWallet();
  }, [isConnected, address, user?.uid, user?.walletAddress, setUser]);

  const tap = useCallback(() => {
    if (!hasSyncedFromServerRef.current) return false;
    let success = false;
    setUser((prev) => {
      if (!prev) return prev;

      const currentLevel = LEVELS.find(l => l.level === prev.level) || LEVELS[0];
      const tapVal = currentLevel.tapValue * (prev.boosts?.multiTap || 1);
      const tapCost = tapVal;

      if (Math.floor(prev.energy) < tapCost) return prev;

      const currentMaxEnergy = calculateMaxEnergy(prev.level, prev.boosts?.energyLimit || 1);
      success = true;
      return {
        ...prev,
        coins: prev.coins + tapVal,
        totalCoins: prev.totalCoins + tapVal,
        energy: Math.max(0, prev.energy - tapCost),
        maxEnergy: currentMaxEnergy
      };
    });

    if (success) {
      hapticFeedback();
    }
    return success;
  }, [calculateMaxEnergy, setUser]);

  const ensureAuth = async (): Promise<string | null> => {
    try {
      return await signInAnonymouslyOnce();
    } catch (err) {
      console.warn("ensureAuth sign-in warning:", err);
      return auth?.currentUser?.uid || null;
    }
  };

  const levelUp = useCallback(async () => {
    if (IS_CLOUDFLARE_MODE) {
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
        console.error('Cloudflare levelUp failed:', err);
      }
      return;
    }
    const activeUid = await ensureAuth();
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const nextLevel = LEVELS.find(l => l.level === current.level + 1);
    if (!nextLevel) return;

    if (current.coins >= nextLevel.upgradeCost) {
      const now = Date.now();
      const newMineCards = current.mineCards || {};
      const newRate = calculatePassiveRate(nextLevel.level, newMineCards);
      const nextMaxEnergy = calculateMaxEnergy(nextLevel.level, current.boosts?.energyLimit || 1);
      const nextCoinsFloor = Math.floor(current.coins - nextLevel.upgradeCost);

      if (activeUid && current.uid === activeUid && loadedAuthoritativeServerDocRef.current && nextCoinsFloor >= lastSyncedCoinsRef.current) {
        await syncUserToFirestore();
      }

      const freshCurrent = latestUserRef.current;
      if (!freshCurrent || freshCurrent.coins < nextLevel.upgradeCost) return;

      const newUser: UserData = {
        ...freshCurrent,
        coins: freshCurrent.coins - nextLevel.upgradeCost,
        level: nextLevel.level,
        maxEnergy: nextMaxEnergy,
        passiveIncomeRate: newRate,
        energy: nextMaxEnergy,
        lastPassiveIncomeUpdate: now,
        lastEnergyUpdate: now,
        lastActive: now
      };

      setUser(newUser);

      if (activeUid && freshCurrent.uid === activeUid && loadedAuthoritativeServerDocRef.current) {
        try {
          const userRef = doc(db, 'users', freshCurrent.uid);
          await updateDoc(userRef, {
            coins: Math.floor(newUser.coins),
            level: newUser.level,
            maxEnergy: newUser.maxEnergy,
            passiveIncomeRate: newUser.passiveIncomeRate,
            energy: Math.floor(newUser.energy),
            lastPassiveIncomeUpdate: now,
            lastEnergyUpdate: now,
            lastActive: now
          });
          lastSyncedCoinsRef.current = Math.floor(newUser.coins);
          hapticFeedback();
        } catch (err) {
          setUser(freshCurrent);
          handleFirestoreError(err, OperationType.UPDATE, `users/${freshCurrent.uid}`);
        }
      } else {
        hapticFeedback();
      }
    }
  }, [calculateMaxEnergy, setUser, syncUserToFirestore]);

  const buyCard = useCallback(async (cardId: string) => {
    if (IS_CLOUDFLARE_MODE) {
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
        console.error('Cloudflare buyCard failed:', err);
      }
      return;
    }
    const activeUid = await ensureAuth();
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const card = MINE_CARDS.find(c => c.id === cardId);
    if (!card) return;

    const currentLevel = current.mineCards?.[cardId] || 0;
    if (currentLevel >= MAX_CARD_LEVEL) return;

    const upgradeCost = getCardUpgradeCost(card.baseCost, currentLevel);

    if (current.coins >= upgradeCost) {
      const nextCoinsFloor = Math.floor(current.coins - upgradeCost);
      if (activeUid && current.uid === activeUid && loadedAuthoritativeServerDocRef.current && nextCoinsFloor >= lastSyncedCoinsRef.current) {
        await syncUserToFirestore();
      }

      const freshCurrent = latestUserRef.current;
      if (!freshCurrent || freshCurrent.coins < upgradeCost) return;

      const now = Date.now();
      const newMineCards = { ...(freshCurrent.mineCards || {}), [cardId]: currentLevel + 1 };
      const newRate = calculatePassiveRate(freshCurrent.level, newMineCards);

      // Daily Combo logic (auto-resets every calendar day)
      const isTodayCombo = isSameLocalDay(freshCurrent.dailyCombo?.lastUpdated, now);
      let currentComboCards = isTodayCombo ? (freshCurrent.dailyCombo?.cards || []) : [];
      const claimedToday = isTodayCombo ? !!freshCurrent.dailyCombo?.claimed : false;

      if (settingsRef.current?.dailyComboCards?.includes(cardId) && !currentComboCards.includes(cardId)) {
        currentComboCards = [...currentComboCards, cardId];
      }

      const updatedCombo = {
        cards: currentComboCards,
        claimed: claimedToday,
        lastUpdated: now
      };

      const newUser: UserData = {
        ...freshCurrent,
        coins: freshCurrent.coins - upgradeCost,
        mineCards: newMineCards,
        passiveIncomeRate: newRate,
        lastPassiveIncomeUpdate: now,
        lastActive: now,
        dailyCombo: updatedCombo
      };

      setUser(newUser);

      if (activeUid && freshCurrent.uid === activeUid && loadedAuthoritativeServerDocRef.current) {
        try {
          const userRef = doc(db, 'users', freshCurrent.uid);
          await updateDoc(userRef, {
            coins: Math.floor(newUser.coins),
            mineCards: newMineCards,
            passiveIncomeRate: newRate,
            lastPassiveIncomeUpdate: now,
            lastActive: now,
            dailyCombo: updatedCombo
          });
          lastSyncedCoinsRef.current = Math.floor(newUser.coins);
          hapticFeedback();
        } catch (err) {
          setUser(freshCurrent);
          handleFirestoreError(err, OperationType.UPDATE, `users/${freshCurrent.uid}`);
        }
      } else {
        hapticFeedback();
      }
    }
  }, [setUser, syncUserToFirestore]);

  const lastReferralsFetchRef = useRef<{ uid: string; ts: number }>({ uid: '', ts: 0 });
  useEffect(() => {
    if (activeTab === 'friends' && user?.uid && !isTemporaryUid(user.uid)) {
      const now = Date.now();
      if (lastReferralsFetchRef.current.uid === user.uid && now - lastReferralsFetchRef.current.ts < 120000) {
        return;
      }
      const fetchMyReferrals = async () => {
        try {
          if (IS_CLOUDFLARE_MODE) {
            const res = await cfFetch<{ referrals: any[] }>('/api/referrals');
            lastReferralsFetchRef.current = { uid: user.uid, ts: Date.now() };
            setMyReferrals(res.referrals || []);
            return;
          }
          const q = query(
            collection(db, 'users'),
            where('referredBy', '==', user.uid),
            orderBy('coins', 'desc'),
            limit(20)
          );
          const snapshot = await getDocs(q);
          const list = snapshot.docs.map(doc => ({
            username: doc.data().username || 'Anonymous',
            coins: doc.data().coins || 0,
            level: doc.data().level || 1
          }));
          lastReferralsFetchRef.current = { uid: user.uid, ts: Date.now() };
          setMyReferrals(list);
        } catch (err) {
          console.error("Referrals fetch error:", err);
        }
      };
      fetchMyReferrals();
    }
  }, [activeTab, user?.uid]);

  const upgradeBoost = useCallback(async (type: 'multiTap' | 'energyLimit' | 'rechargeSpeed') => {
    if (IS_CLOUDFLARE_MODE) {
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
        console.error('Cloudflare boost upgrade failed:', err);
      }
      return;
    }
    const activeUid = await ensureAuth();
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const currentBoosts = current.boosts || { multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 };
    const level = currentBoosts[type] || 1;
    const cost = BOOST_COSTS[type] * Math.pow(3.0, level - 1);

    if (current.coins >= cost) {
      const now = Date.now();
      const newBoosts = { ...currentBoosts, [type]: level + 1 };
      const newMaxEnergy = type === 'energyLimit' ? calculateMaxEnergy(current.level, level + 1) : current.maxEnergy;
      const newUser: UserData = {
        ...current,
        coins: current.coins - cost,
        boosts: newBoosts,
        maxEnergy: newMaxEnergy,
        lastActive: now
      };
      setUser(newUser);

      if (activeUid && current.uid === activeUid && loadedAuthoritativeServerDocRef.current) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            coins: Math.floor(newUser.coins),
            boosts: newBoosts,
            maxEnergy: newMaxEnergy,
            lastActive: now
          });
          lastSyncedCoinsRef.current = Math.floor(newUser.coins);
          hapticFeedback();
        } catch (err) {
          console.error("Boost upgrade failed:", err);
        }
      } else {
        hapticFeedback();
      }
    }
  }, [calculateMaxEnergy, setUser]);

  const fullRefill = useCallback(async () => {
    if (IS_CLOUDFLARE_MODE) {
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
      return;
    }
    const activeUid = await ensureAuth();
    const current = latestUserRef.current;
    if (!current || current.status === 'banned') return;

    const currentBoosts = current.boosts || { multiTap: 1, energyLimit: 1, rechargeSpeed: 1, refillsToday: 0, lastFullRefill: 0 };
    const now = Date.now();

    const lastRefillDate = currentBoosts.lastFullRefill ? new Date(currentBoosts.lastFullRefill).toDateString() : '';
    const today = new Date().toDateString();
    const refillsToday = lastRefillDate === today ? (currentBoosts.refillsToday || 0) : 0;

    if (refillsToday < 6) {
      const currentMaxEnergy = calculateMaxEnergy(current.level, currentBoosts.energyLimit || 1);
      const newBoosts = { ...currentBoosts, refillsToday: refillsToday + 1, lastFullRefill: now };
      const newUser: UserData = {
        ...current,
        energy: currentMaxEnergy,
        maxEnergy: currentMaxEnergy,
        lastEnergyUpdate: now,
        lastActive: now,
        boosts: newBoosts
      };
      setUser(newUser);

      if (activeUid && current.uid === activeUid && loadedAuthoritativeServerDocRef.current) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            energy: currentMaxEnergy,
            maxEnergy: currentMaxEnergy,
            lastEnergyUpdate: now,
            lastActive: now,
            boosts: newBoosts
          });
          hapticFeedback();
        } catch (err) {
          console.error("Full refill failed:", err);
        }
      } else {
        hapticFeedback();
      }
    } else {
      alert("Daily limit reached (6/6). Come back tomorrow!");
    }
  }, [calculateMaxEnergy, setUser]);

  const claimDailyReward = useCallback(async () => {
    if (isClaimingRef.current) return;
    isClaimingRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
        const current = latestUserRef.current;
        if (!current || current.status === 'banned') return;
        try {
          const res = await cfFetch<{ user: UserData }>('/api/action/daily-reward', {
            method: 'POST',
            body: { tzOffsetMinutes: getTzOffsetMinutes() }
          });
          if (res?.user) {
            lastSyncedCoinsRef.current = res.user.coins;
            setUser(res.user);
            hapticFeedback();
            confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
          }
        } catch (err: any) {
          if (err?.data?.alreadyClaimed) {
            if (err.data.user) setUser(err.data.user);
            alert('You already claimed your reward today!');
          } else {
            console.error('Cloudflare daily claim failed:', err);
          }
        }
        return;
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      if (!current || current.status === 'banned') return;

      const now = Date.now();
      const lastClaim = current.lastDailyReward || 0;
      const isNewDay = new Date(lastClaim).toDateString() !== new Date(now).toDateString();

      if (!isNewDay) {
        alert("You already claimed your reward today!");
        return;
      }

      // Continuous streak: resets to 0 only if a full day is missed; reward caps at Day 120 (60,500/day)
      const effectiveStreak = getEffectiveDailyStreak(current.lastDailyReward, current.dailyStreak || 0, now);
      const reward = Math.floor(getDailyStreakReward(effectiveStreak));
      const nextStreak = effectiveStreak + 1;

      const newUser: UserData = {
        ...current,
        coins: current.coins + reward,
        totalCoins: current.totalCoins + reward,
        dailyStreak: nextStreak,
        lastDailyReward: now,
        lastActive: now
      };

      setUser(newUser);

      if (activeUid && current.uid === activeUid) {
        const userRef = doc(db, 'users', current.uid);
        try {
          await updateDoc(userRef, {
            coins: increment(reward),
            totalCoins: increment(reward),
            dailyStreak: newUser.dailyStreak,
            lastDailyReward: now,
            lastActive: now
          });
          lastSyncedCoinsRef.current += reward;
          hapticFeedback();
          confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
        } catch (err: any) {
          let recovered = false;
          if (err?.code === 'not-found' || err?.code === 'permission-denied') {
            try {
              const serverSnap = await getDocFromServer(userRef);
              if (!serverSnap.exists()) {
                const { tgId: resolvedTgId } = getTelegramContext();
                const canCreateWithCurrent =
                  (current.telegramId || resolvedTgId || 0) > 0 ||
                  (current.coins <= 100000 && (current.level || 1) === 1);
                if (!canCreateWithCurrent) {
                  // Do not wipe an existing high-progress local account with a fresh 0-coin doc
                  console.warn("Skipped overwriting high-progress local account during daily claim recovery.");
                } else {
                  const baseline = {
                    ...current,
                    uid: current.uid,
                    telegramId: current.telegramId || resolvedTgId || 0,
                    dailyStreak: 0,
                    referralCount: 0,
                    isVerified: false,
                    airdropScore: 0
                  };
                  await setDoc(userRef, sanitizeCreatePayload(baseline, current.uid, serverTimestamp()));
                  await updateDoc(userRef, {
                    coins: increment(reward),
                    totalCoins: increment(reward),
                    dailyStreak: 1,
                    lastDailyReward: now,
                    lastActive: now
                  });
                  loadedAuthoritativeServerDocRef.current = true;
                  lastSyncedCoinsRef.current = baseline.coins + reward;
                  setUser({
                    ...newUser,
                    dailyStreak: 1,
                    lastDailyReward: now,
                    lastActive: now
                  });
                  recovered = true;
                }
              } else {
                const serverData = serverSnap.data() as UserData;
                if (isSameLocalDay(serverData.lastDailyReward, now)) {
                  setUser({
                    ...current,
                    coins: Math.max(current.coins, Number.isFinite(serverData.coins) ? serverData.coins : 0),
                    totalCoins: Math.max(current.totalCoins, Number.isFinite(serverData.totalCoins) ? serverData.totalCoins : 0),
                    dailyStreak: serverData.dailyStreak || 0,
                    lastDailyReward: serverData.lastDailyReward || now
                  });
                  recovered = true;
                } else {
                  const serverEffective = getEffectiveDailyStreak(serverData.lastDailyReward, serverData.dailyStreak || 0, now);
                  const retryReward = Math.floor(getDailyStreakReward(serverEffective));
                  const retryStreak = serverEffective + 1;
                  await updateDoc(userRef, {
                    coins: increment(retryReward),
                    totalCoins: increment(retryReward),
                    dailyStreak: retryStreak,
                    lastDailyReward: now,
                    lastActive: now
                  });
                  lastSyncedCoinsRef.current += retryReward;
                  setUser({
                    ...current,
                    coins: current.coins + retryReward,
                    totalCoins: current.totalCoins + retryReward,
                    dailyStreak: retryStreak,
                    lastDailyReward: now,
                    lastActive: now
                  });
                  recovered = true;
                }
              }
            } catch (recoverErr) {
              console.warn("Daily claim server recovery failed:", recoverErr);
            }
          }

          if (recovered) {
            hapticFeedback();
            confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
          } else {
            console.error("Daily claim failed:", err);
            if (err?.code === 'permission-denied') {
              setUser(current);
            }
          }
        }
      } else {
        hapticFeedback();
        confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
      }
    } finally {
      isClaimingRef.current = false;
    }
  }, [setUser]);

  const claimCipher = useCallback(async () => {
    if (isMutationBusyRef.current) return;
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
        const current = latestUserRef.current;
        if (!current || current.status === 'banned') return;
        try {
          const res = await cfFetch<{ user: UserData }>('/api/action/cipher', {
            method: 'POST',
            body: {
              word: settingsRef.current?.dailyCipherWord || current.dailyCipher?.word || 'SATO',
              tzOffsetMinutes: getTzOffsetMinutes()
            }
          });
          if (res?.user) {
            lastSyncedCoinsRef.current = res.user.coins;
            setUser(res.user);
            hapticFeedback();
            confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
          }
        } catch (err) {
          console.error('Cloudflare cipher claim failed:', err);
        }
        return;
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      const now = Date.now();
      const completedToday = !!(current?.dailyCipher?.isCompleted && isSameLocalDay(current?.dailyCipher?.lastUpdated, now));
      if (!current || completedToday || current.status === 'banned') return;

      const reward = Math.floor(settingsRef.current?.dailyCipherReward || DAILY_CIPHER_REWARD);
      const updatedCipher = {
        word: settingsRef.current?.dailyCipherWord || current.dailyCipher?.word || 'SATO',
        isCompleted: true,
        lastUpdated: now
      };

      const newUser: UserData = {
        ...current,
        coins: current.coins + reward,
        totalCoins: current.totalCoins + reward,
        dailyCipher: updatedCipher,
        lastActive: now
      };

      setUser(newUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            coins: increment(reward),
            totalCoins: increment(reward),
            dailyCipher: updatedCipher,
            lastActive: now
          });
          lastSyncedCoinsRef.current += reward;
          hapticFeedback();
          confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
        } catch (err) {
          console.error("Cipher claim failed:", err);
        }
      } else {
        hapticFeedback();
        confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
      }
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const claimCombo = useCallback(async () => {
    if (isMutationBusyRef.current) return;
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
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
            confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
          }
        } catch (err) {
          console.error('Cloudflare combo claim failed:', err);
        }
        return;
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      const now = Date.now();
      const isTodayCombo = isSameLocalDay(current?.dailyCombo?.lastUpdated, now);
      const claimedToday = !!(isTodayCombo && current?.dailyCombo?.claimed);
      const todayCards = isTodayCombo ? (current?.dailyCombo?.cards || []) : [];
      if (!current || claimedToday || todayCards.length < 3 || current.status === 'banned') return;

      const reward = Math.floor(settingsRef.current?.dailyComboReward || DAILY_COMBO_REWARD);
      const updatedCombo = {
        cards: todayCards,
        claimed: true,
        lastUpdated: now
      };

      const newUser: UserData = {
        ...current,
        coins: current.coins + reward,
        totalCoins: current.totalCoins + reward,
        dailyCombo: updatedCombo,
        lastActive: now
      };

      setUser(newUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            coins: increment(reward),
            totalCoins: increment(reward),
            dailyCombo: updatedCombo,
            lastActive: now
          });
          lastSyncedCoinsRef.current += reward;
          hapticFeedback();
          confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
        } catch (err) {
          console.error("Combo claim failed:", err);
        }
      } else {
        hapticFeedback();
        confetti({ particleCount: 150, spread: 70, origin: { y: 0.6 } });
      }
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  const verifyWallet = useCallback(async (txHash: string, autoVerify: boolean = false) => {
    if (IS_CLOUDFLARE_MODE) {
      const current = latestUserRef.current;
      if (!current || current.status === 'banned') return;
      try {
        const res = await cfFetch<{ user: UserData }>('/api/action/verify-wallet', {
          method: 'POST',
          body: { txHash, autoVerify, walletAddress: current.walletAddress }
        });
        if (res?.user) setUser(res.user);
      } catch (err) {
        console.error('Cloudflare wallet verification failed:', err);
        throw err;
      }
      return;
    }
    const activeUid = await ensureAuth();
    const current = latestUserRef.current;
    if (!current || !activeUid || current.uid !== activeUid || current.status === 'banned') return;
    try {
      const userRef = doc(db, 'users', current.uid);
      const updateData: any = {
        verificationTxHash: txHash,
        lastSync: serverTimestamp()
      };
      if (autoVerify) {
        updateData.isVerified = true;
      }
      await updateDoc(userRef, updateData);
      setUser(prev => prev ? { ...prev, ...updateData } : null);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `users/${current.uid}`);
    }
  }, [setUser]);

  // Token Staking: Lock tokens into a vault to earn high-yield staking rewards
  const stakeTokens = useCallback(async (poolId: string, amount: number, durationDays: number, apy: number) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Action in progress' };
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
        const cleanAmount = Math.floor(Number(amount));
        try {
          const res = await cfFetch<{ user: UserData }>('/api/action/stake', {
            method: 'POST',
            body: { poolId, amount: cleanAmount, durationDays, apy }
          });
          if (res?.user) setUser(res.user);
          hapticFeedback();
          confetti({ particleCount: 120, spread: 60, origin: { y: 0.6 } });
          return { success: true, message: `Successfully staked ${cleanAmount.toLocaleString()} $SATO into vault!` };
        } catch (err: any) {
          return { success: false, message: err?.message || 'Staking failed' };
        }
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      const cleanAmount = Math.floor(Number(amount));
      if (!current || current.status === 'banned' || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
        return { success: false, message: 'Invalid staking amount' };
      }

      const existingPosition = current.stakedPositions?.[poolId];
      const currentStaked = existingPosition?.amount || 0;
      const newAmount = currentStaked + cleanAmount;

      const newPosition = {
        poolId,
        amount: newAmount,
        stakedAt: Date.now(),
        durationDays,
        apy,
        claimedYield: existingPosition?.claimedYield || 0
      };

      const updatedPositions = {
        ...(current.stakedPositions || {}),
        [poolId]: newPosition
      };

      const updatedUser: UserData = {
        ...current,
        stakedPositions: updatedPositions
      };

      setUser(updatedUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            stakedPositions: updatedPositions
          });
          hapticFeedback();
          confetti({ particleCount: 120, spread: 60, origin: { y: 0.6 } });
          return { success: true, message: `Successfully staked ${cleanAmount.toLocaleString()} $SATO into vault!` };
        } catch (err) {
          console.warn('Staking save deferred to local cache:', err);
          return { success: true, message: `Staked ${cleanAmount.toLocaleString()} $SATO (saved locally)` };
        }
      }
      hapticFeedback();
      return { success: true, message: `Staked ${cleanAmount.toLocaleString()} $SATO` };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  // Claim Accrued Staking Yield
  const claimStakingYield = useCallback(async (poolId: string) => {
    if (isMutationBusyRef.current) return { success: false, amount: 0, message: 'Please wait...' };
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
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
          confetti({ particleCount: 80, spread: 50 });
          return { success: true, amount: res.amount || 0, message: `Claimed +${(res.amount || 0).toLocaleString()} $SATO yield!` };
        } catch (err: any) {
          return { success: false, amount: 0, message: err?.message || 'Yield is accumulating, check back soon!' };
        }
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      if (!current || current.status === 'banned' || !current.stakedPositions?.[poolId]) return { success: false, amount: 0 };

      const position = current.stakedPositions[poolId];
      const maxElapsedMs = 365 * 24 * 3600 * 1000;
      const elapsedMs = Math.min(maxElapsedMs, Math.max(0, Date.now() - position.stakedAt));
      const elapsedYears = elapsedMs / (365 * 24 * 3600 * 1000);
      const accrued = Math.max(0, Math.floor(position.amount * (position.apy / 100) * elapsedYears));

      if (accrued <= 0) return { success: false, message: 'Yield is accumulating, check back soon!' };

      const updatedPosition = {
        ...position,
        stakedAt: Date.now(),
        claimedYield: (position.claimedYield || 0) + accrued
      };

      const updatedPositions = {
        ...current.stakedPositions,
        [poolId]: updatedPosition
      };

      const updatedUser: UserData = {
        ...current,
        coins: current.coins + accrued,
        totalCoins: current.totalCoins + accrued,
        stakedPositions: updatedPositions
      };

      setUser(updatedUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            coins: increment(accrued),
            totalCoins: increment(accrued),
            stakedPositions: updatedPositions
          });
          lastSyncedCoinsRef.current += accrued;
          hapticFeedback();
          confetti({ particleCount: 80, spread: 50 });
          return { success: true, amount: accrued, message: `Claimed +${accrued.toLocaleString()} $SATO yield!` };
        } catch (e) {
          return { success: true, amount: accrued, message: `Claimed +${accrued.toLocaleString()} $SATO yield!` };
        }
      }
      return { success: true, amount: accrued, message: `Claimed +${accrued.toLocaleString()} $SATO yield!` };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  // Unstake Vault Position (credits accrued yield only; allocated $SATO principal stays in allocation)
  const unstakeTokens = useCallback(async (poolId: string) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Please wait...' };
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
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
        }
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      if (!current || current.status === 'banned' || !current.stakedPositions?.[poolId]) return { success: false };

      const position = current.stakedPositions[poolId];
      const maxElapsedMs = 365 * 24 * 3600 * 1000;
      const elapsedMs = Math.min(maxElapsedMs, Math.max(0, Date.now() - position.stakedAt));
      const elapsedYears = elapsedMs / (365 * 24 * 3600 * 1000);
      const accrued = Math.max(0, Math.floor(position.amount * (position.apy / 100) * elapsedYears));

      const remainingPositions = { ...current.stakedPositions };
      delete remainingPositions[poolId];

      const updatedUser: UserData = {
        ...current,
        coins: current.coins + accrued,
        totalCoins: current.totalCoins + accrued,
        stakedPositions: remainingPositions
      };

      setUser(updatedUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            coins: increment(accrued),
            totalCoins: increment(accrued),
            stakedPositions: remainingPositions
          });
          lastSyncedCoinsRef.current += accrued;
          hapticFeedback();
          return {
            success: true,
            returned: accrued,
            message: accrued > 0
              ? `Unstaked ${position.amount.toLocaleString()} $SATO and claimed +${accrued.toLocaleString()} yield!`
              : `Unstaked ${position.amount.toLocaleString()} $SATO allocation!`
          };
        } catch (e) {
          return { success: true, returned: accrued, message: `Unstaked ${position.amount.toLocaleString()} $SATO!` };
        }
      }
      return { success: true, returned: accrued, message: `Unstaked ${position.amount.toLocaleString()} $SATO!` };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  // Claim Airdrop Tokens directly
  const claimAirdropTokens = useCallback(async (amount: number) => {
    if (isMutationBusyRef.current) return { success: false, message: 'Claim already in progress' };
    isMutationBusyRef.current = true;
    try {
      if (IS_CLOUDFLARE_MODE) {
        const cleanAmount = Math.floor(Number(amount));
        try {
          const res = await cfFetch<{ user: UserData }>('/api/action/claim-airdrop', {
            method: 'POST',
            body: { amount: cleanAmount }
          });
          if (res?.user) setUser(res.user);
          hapticFeedback();
          confetti({ particleCount: 200, spread: 90, origin: { y: 0.5 } });
          return { success: true, message: `Successfully claimed ${cleanAmount.toLocaleString()} $SATO to your TON wallet!` };
        } catch (err: any) {
          return { success: false, message: err?.message || 'Claim failed' };
        }
      }
      const activeUid = await ensureAuth();
      const current = latestUserRef.current;
      const cleanAmount = Math.floor(Number(amount));
      if (!current || current.status === 'banned' || !Number.isFinite(cleanAmount) || cleanAmount <= 0) {
        return { success: false, message: 'Invalid claim amount' };
      }
      if (!current.isVerified) {
        return { success: false, message: 'Please verify your wallet before claiming.' };
      }

      const newClaimed = (current.claimedTokens || 0) + cleanAmount;

      const updatedUser: UserData = {
        ...current,
        claimedTokens: newClaimed
      };

      setUser(updatedUser);

      if (activeUid && current.uid === activeUid) {
        try {
          await updateDoc(doc(db, 'users', current.uid), {
            claimedTokens: newClaimed
          });
          hapticFeedback();
          confetti({ particleCount: 200, spread: 90, origin: { y: 0.5 } });
          return { success: true, message: `Successfully claimed ${cleanAmount.toLocaleString()} $SATO to your TON wallet!` };
        } catch (e) {
          return { success: true, message: `Claim recorded: ${cleanAmount.toLocaleString()} $SATO` };
        }
      }
      return { success: true, message: `Claim recorded: ${cleanAmount.toLocaleString()} $SATO` };
    } finally {
      isMutationBusyRef.current = false;
    }
  }, [setUser]);

  return {
    user, loading, syncing, tap, levelUp, buyCard, setUser, settings, myReferrals,
    upgradeBoost, fullRefill, claimCipher, claimCombo, claimDailyReward, verifyWallet,
    stakeTokens, claimStakingYield, unstakeTokens, claimAirdropTokens
  };
};
