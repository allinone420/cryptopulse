import React, { useState, useEffect } from 'react';
import { UserData } from '../types/game';
import { motion, AnimatePresence } from 'framer-motion';
import {
  Users,
  BarChart3,
  Trash2,
  X,
  Search,
  LogOut,
  ChevronRight,
  Lock,
  Mail,
  Zap,
  Wallet,
  Settings,
  Check,
  PlayCircle,
  RefreshCw,
  ShieldCheck,
  Coins,
  TrendingUp,
  Activity,
  Award,
  Plus,
  Ban,
  AlertCircle,
  Download
} from 'lucide-react';
import { MINE_CARDS } from '../lib/constants';
import { CF_API_URL, cfFetch, getCfAdminToken, setCfAdminToken } from '../lib/cfApi';

type AdminTab = 'dashboard' | 'users' | 'airdrop' | 'settings';

const TAB_META: Record<AdminTab, { label: string; shortLabel: string; subtitle: string }> = {
  dashboard: { label: 'Dashboard', shortLabel: 'Home', subtitle: 'Platform overview & economy' },
  users: { label: 'Users', shortLabel: 'Users', subtitle: 'Search, inspect & manage accounts' },
  airdrop: { label: 'Airdrop', shortLabel: 'Airdrop', subtitle: 'Verification queue & rankings' },
  settings: { label: 'Settings', shortLabel: 'Settings', subtitle: 'Rewards, tasks, ads & Telegram' }
};

export default function AdminPanel() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [adminUser, setAdminUser] = useState<any>(null);
  const [totalUsers, setTotalUsers] = useState(0);
  const [activeUsers, setActiveUsers] = useState(0);
  const [totalBalance, setTotalBalance] = useState(0);
  const [totalCoins, setTotalCoins] = useState(0);
  const [totalReferrals, setTotalReferrals] = useState(0);
  const [users, setUsers] = useState<UserData[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [activeTab, setActiveTab] = useState<AdminTab>('dashboard');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedUser, setSelectedUser] = useState<UserData | null>(null);

  // Settings State
  const [referrerReward, setReferrerReward] = useState(5000);
  const [refereeReward, setRefereeReward] = useState(2500);
  const [passiveCommission, setPassiveCommission] = useState(10);
  const [adsEnabled, setAdsEnabled] = useState(true);
  const [adTasks, setAdTasks] = useState<any[]>([]);
  const [tgChannelId, setTgChannelId] = useState('');
  const [dailyCipherWord, setDailyCipherWord] = useState('');
  const [dailyCipherReward, setDailyCipherReward] = useState(1000000);
  const [dailyComboCards, setDailyComboCards] = useState('');
  const [dailyComboReward, setDailyComboReward] = useState(5000000);
  const [savingSettings, setSavingSettings] = useState(false);
  const [airdropMessage, setAirdropMessage] = useState(
    'Airdrop eligibility depends on total coins, passive profit, and referrals. Verify your wallet to be eligible.'
  );
  const [airdropStatus, setAirdropStatus] = useState<'paused' | 'active' | 'completed'>('paused');
  const [verifiedMultiplier, setVerifiedMultiplier] = useState(1.5);
  const [unverifiedMultiplier, setUnverifiedMultiplier] = useState(0.8);
  const [airdropAdBonus, setAirdropAdBonus] = useState(15);
  const [calculatingScores, setCalculatingScores] = useState(false);
  const [settingWebhook, setSettingWebhook] = useState(false);
  const [tgBotConfigured, setTgBotConfigured] = useState(false);

  const [newAdTitle, setNewAdTitle] = useState('');
  const [newAdReward, setNewAdReward] = useState(10000);
  const [newAdType, setNewAdType] = useState<'video' | 'popup'>('video');

  const [checkingAuth, setCheckingAuth] = useState(true);

  const showToast = (text: string, type: 'success' | 'error' = 'success') => {
    setToast({ text, type });
    window.setTimeout(() => {
      setToast(prev => (prev?.text === text ? null : prev));
    }, 3000);
  };

  const addAdTask = () => {
    if (!newAdTitle.trim()) return;
    setAdTasks(prev => [
      ...prev,
      {
        id: 'ad_' + Date.now(),
        title: newAdTitle.trim(),
        reward: Number(newAdReward) || 0,
        type: newAdType
      }
    ]);
    setNewAdTitle('');
    setNewAdReward(10000);
    showToast('Ad slot added. Tap Save to apply.');
  };

  const removeAdTask = (id: string) => {
    setAdTasks(prev => prev.filter(t => t.id !== id));
  };

  useEffect(() => {
    const token = getCfAdminToken();
    if (!token) {
      setIsAuthenticated(false);
      setAdminUser(null);
      setCheckingAuth(false);
      return;
    }
    let decodedEmail = 'Administrator';
    try {
      const part = token.split('.')[1];
      if (part) {
        const payload = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
        if (payload?.email) decodedEmail = payload.email;
      }
    } catch {}
    setAdminUser({ email: decodedEmail, uid: decodedEmail });
    setIsAuthenticated(true);
    setCheckingAuth(false);
    fetchStats();
  }, []);

  const saveSettings = async () => {
    setSavingSettings(true);
    try {
      const parsedComboCards = dailyComboCards.split(',').map(s => s.trim()).filter(Boolean);
      await cfFetch('/api/admin/settings', {
        method: 'PUT',
        admin: true,
        body: {
          referrerReward,
          refereeReward,
          passiveCommission,
          adsEnabled,
          adTasks,
          tgChannelId,
          dailyCipherWord,
          dailyCipherReward,
          dailyComboCards: parsedComboCards,
          dailyComboReward,
          airdropMessage,
          airdropStatus,
          verifiedMultiplier,
          unverifiedMultiplier,
          airdropAdBonus
        }
      });
      showToast('Settings saved successfully!');
    } catch (err: any) {
      console.error('Failed to save settings:', err);
      showToast(err?.message || 'Failed to save settings', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const calculateAirdropScores = async () => {
    setCalculatingScores(true);
    try {
      const res = await cfFetch<{ ok: boolean; processed: number }>('/api/admin/calculate-scores', {
        method: 'POST',
        admin: true
      });
      showToast(`Scores updated for ${res.processed} users.`);
      fetchStats();
    } catch (err: any) {
      console.error('Scoring failed:', err);
      showToast(err?.message || 'Failed to calculate scores', 'error');
    } finally {
      setCalculatingScores(false);
    }
  };

  const [exportingCsv, setExportingCsv] = useState<'all' | 'verified' | null>(null);

  const exportAirdropCsv = async (verifiedOnly: boolean) => {
    setExportingCsv(verifiedOnly ? 'verified' : 'all');
    try {
      const token = getCfAdminToken();
      const res = await fetch(
        `${CF_API_URL}/api/admin/export-airdrop?verifiedOnly=${verifiedOnly ? '1' : '0'}`,
        {
          headers: token ? { Authorization: `Bearer ${token}` } : {}
        }
      );
      if (!res.ok) {
        const errBody = await res.json().catch(() => ({}));
        throw new Error(errBody?.error || `Export failed (${res.status})`);
      }
      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      const dateTag = new Date().toISOString().slice(0, 10);
      link.href = blobUrl;
      link.download = verifiedOnly
        ? `satocryp-airdrop-verified-${dateTag}.csv`
        : `satocryp-airdrop-all-${dateTag}.csv`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);
      showToast(verifiedOnly ? 'Verified users CSV downloaded!' : 'All users CSV downloaded!');
    } catch (err: any) {
      console.error('CSV export failed:', err);
      showToast(err?.message || 'Failed to export CSV', 'error');
    } finally {
      setExportingCsv(null);
    }
  };

  const activateBotWebhook = async () => {
    setSettingWebhook(true);
    try {
      const res = await cfFetch<{ ok: boolean; webhookUrl: string; welcomeBanner?: string }>('/api/admin/telegram/set-webhook', {
        method: 'POST',
        admin: true
      });
      if (res?.welcomeBanner?.includes('welcome-banner.jpg')) {
        showToast('Webhook active! 16:9 welcome banner confirmed.');
      } else {
        showToast('Webhook active, but satocryp-api needs redeploy for 16:9 banner.', 'error');
      }
      console.info('Telegram webhook registered:', res.webhookUrl, res.welcomeBanner);
    } catch (err: any) {
      showToast(err?.message || 'Failed to activate bot webhook.', 'error');
    } finally {
      setSettingWebhook(false);
    }
  };

  const approveVerification = async (userId: string) => {
    if (!window.confirm('Mark this user as verified?')) return;
    try {
      await cfFetch(`/api/admin/users/${encodeURIComponent(userId)}/verify`, {
        method: 'POST',
        admin: true
      });
      setUsers(prev => prev.map(u => (u.uid === userId ? { ...u, isVerified: true } : u)));
      if (selectedUser?.uid === userId) setSelectedUser({ ...selectedUser, isVerified: true });
      showToast('User marked as verified.');
    } catch (err: any) {
      showToast(err?.message || 'Verification failed.', 'error');
    }
  };

  const formatNumber = (num: number) => {
    const val = Number(num) || 0;
    if (val >= 1000000000) return (val / 1000000000).toFixed(2) + 'B';
    if (val >= 1000000) return (val / 1000000).toFixed(2) + 'M';
    if (val >= 1000) return (val / 1000).toFixed(2) + 'K';
    return Math.floor(val).toString();
  };

  const isUserOnline = (u: UserData) => !!u.lastActive && u.lastActive > Date.now() - 3600000;

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await cfFetch<{ token: string; admin: { email: string; uid: string } }>('/api/admin/login', {
        method: 'POST',
        token: null,
        body: { email: email.trim(), password }
      });
      setCfAdminToken(res.token);
      setAdminUser(res.admin);
      setIsAuthenticated(true);
      await fetchStats();
    } catch (err: any) {
      console.error('Login failed:', err);
      setError(err?.message || 'Invalid login credentials.');
    } finally {
      setLoading(false);
    }
  };

  const handleLogout = () => {
    if (!window.confirm('Sign out of Admin Panel?')) return;
    setCfAdminToken(null);
    setIsAuthenticated(false);
    setUsers([]);
    setAdminUser(null);
    setSelectedUser(null);
  };

  const fetchStats = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await cfFetch<{
        stats: { totalUsers: number; activeUsers: number; totalBalance?: number; totalCoins: number; totalReferrals: number };
        users: UserData[];
        settings: any;
      }>('/api/admin/stats', { admin: true });

      const s = res.settings || {};
      setReferrerReward(s.referrerReward ?? 5000);
      setRefereeReward(s.refereeReward ?? 2500);
      setPassiveCommission(s.passiveCommission ?? 10);
      setAdsEnabled(s.adsEnabled !== undefined ? s.adsEnabled : true);
      setAdTasks(s.adTasks || []);
      setTgChannelId(s.tgChannelId || '');
      setTgBotConfigured(!!s.tgBotConfigured);
      setDailyCipherWord(s.dailyCipherWord || '');
      setDailyCipherReward(s.dailyCipherReward ?? 1000000);
      setDailyComboCards((s.dailyComboCards || []).join(', '));
      setDailyComboReward(s.dailyComboReward ?? 5000000);
      if (s.airdropMessage) setAirdropMessage(s.airdropMessage);
      if (s.airdropStatus) setAirdropStatus(s.airdropStatus);
      if (s.verifiedMultiplier !== undefined) setVerifiedMultiplier(Number(s.verifiedMultiplier) || 1.5);
      if (s.unverifiedMultiplier !== undefined) setUnverifiedMultiplier(Number(s.unverifiedMultiplier) || 0.8);
      if (s.airdropAdBonus !== undefined) setAirdropAdBonus(Math.max(0, Math.floor(Number(s.airdropAdBonus))));

      setTotalUsers(res.stats?.totalUsers || 0);
      setActiveUsers(res.stats?.activeUsers || 0);
      setTotalBalance(res.stats?.totalBalance ?? 0);
      setTotalCoins(res.stats?.totalCoins || 0);
      setTotalReferrals(res.stats?.totalReferrals || 0);
      setUsers(res.users || []);
    } catch (err: any) {
      console.error('Failed to fetch admin data:', err);
      if (err?.status === 401) {
        setCfAdminToken(null);
        setIsAuthenticated(false);
        setAdminUser(null);
        setError('Session expired. Please sign in again.');
      } else {
        setError(err.message || 'Failed to load dashboard data');
      }
    } finally {
      setLoading(false);
    }
  };

  const performSearch = async () => {
    if (!searchTerm.trim()) {
      fetchStats();
      return;
    }
    setLoading(true);
    try {
      const res = await cfFetch<{ users: UserData[] }>(
        `/api/admin/users/search?q=${encodeURIComponent(searchTerm.trim())}`,
        { admin: true }
      );
      setUsers(res.users || []);
    } catch (err: any) {
      showToast(err?.message || 'Search failed.', 'error');
    } finally {
      setLoading(false);
    }
  };

  const toggleUserBan = async (userId: string, currentStatus: string) => {
    const newStatus = currentStatus === 'banned' ? 'active' : 'banned';
    if (!window.confirm(`Are you sure you want to ${newStatus === 'banned' ? 'BAN' : 'UNBAN'} this user?`)) return;
    try {
      await cfFetch(`/api/admin/users/${encodeURIComponent(userId)}/ban`, {
        method: 'POST',
        admin: true,
        body: { status: newStatus }
      });
      setUsers(prev => prev.map(u => (u.uid === userId ? { ...u, status: newStatus as any } : u)));
      if (selectedUser?.uid === userId) {
        setSelectedUser({ ...selectedUser, status: newStatus as any });
      }
      showToast(`User ${newStatus === 'banned' ? 'banned' : 'unbanned'}.`);
    } catch (err: any) {
      showToast(err?.message || 'Action failed.', 'error');
    }
  };

  const deleteUserAccount = async (userId: string) => {
    if (!window.confirm('Delete this user permanently? This cannot be undone.')) return;
    try {
      await cfFetch(`/api/admin/users/${encodeURIComponent(userId)}`, {
        method: 'DELETE',
        admin: true
      });
      setUsers(prev => prev.filter(u => u.uid !== userId));
      setTotalUsers(prev => Math.max(0, prev - 1));
      setSelectedUser(null);
      showToast('User deleted.');
    } catch (err: any) {
      showToast(err?.message || 'Delete failed.', 'error');
    }
  };

  const filteredUsers = users.filter(u => {
    if (!u) return false;
    const search = searchTerm.toLowerCase();
    return (
      (u.username || '').toLowerCase().includes(search) ||
      (u.uid || '').toLowerCase().includes(search) ||
      (u.telegramId || '').toString().includes(searchTerm)
    );
  });

  const pendingVerifications = users.filter(u => u.verificationTxHash && !u.isVerified);
  const spentCoins = Math.max(0, totalCoins - totalBalance);
  const heldPct = totalCoins > 0 ? Math.min(100, Math.round((totalBalance / totalCoins) * 100)) : 0;

  const navItems: { id: AdminTab; icon: React.ReactNode; badge?: number }[] = [
    { id: 'dashboard', icon: <BarChart3 size={19} /> },
    { id: 'users', icon: <Users size={19} /> },
    { id: 'airdrop', icon: <Zap size={19} />, badge: pendingVerifications.length || undefined },
    { id: 'settings', icon: <Settings size={19} /> }
  ];

  // --- Auth Screens ---
  if (checkingAuth) {
    return (
      <div className="min-h-[100dvh] bg-[#0b0e13] flex flex-col items-center justify-center gap-3">
        <div className="w-8 h-8 border-2 border-accent-gold border-t-transparent rounded-full animate-spin" />
        <p className="text-text-secondary text-xs font-medium">Verifying admin session...</p>
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-[100dvh] bg-[#0b0e13] flex items-center justify-center p-4 sm:p-6">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          className="w-full max-w-sm bg-[#161b25] rounded-2xl p-6 sm:p-7 border border-white/[0.08] shadow-2xl"
        >
          <div className="flex flex-col items-center gap-3 mb-6 text-center">
            <div className="w-12 h-12 bg-accent-gold/15 border border-accent-gold/30 rounded-xl flex items-center justify-center text-accent-gold">
              <ShieldCheck size={24} />
            </div>
            <div>
              <h1 className="text-xl font-bold text-white tracking-tight">SatoCryp Admin</h1>
              <p className="text-text-secondary text-xs mt-0.5">Sign in to manage your platform</p>
            </div>
          </div>

          {error && (
            <div className="mb-4 p-3 bg-red-500/10 border border-red-500/25 text-red-400 rounded-xl text-xs font-medium flex items-center gap-2">
              <AlertCircle size={15} className="shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="flex flex-col gap-3">
            <div className="relative">
              <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" size={16} />
              <input
                type="email"
                placeholder="Admin Email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full bg-[#0d1118] border border-white/10 pl-10 pr-4 py-3 rounded-xl text-sm text-white outline-none focus:border-accent-gold transition-colors"
                required
              />
            </div>
            <div className="relative">
              <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" size={16} />
              <input
                type="password"
                placeholder="Admin Password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-[#0d1118] border border-white/10 pl-10 pr-4 py-3 rounded-xl text-sm text-white outline-none focus:border-accent-gold transition-colors"
                required
              />
            </div>
            <button
              disabled={loading}
              className="w-full mt-1 bg-accent-gold text-black py-3 rounded-xl font-bold text-sm hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-50"
            >
              {loading ? 'Signing in...' : 'Sign In'}
            </button>
          </form>

          <p className="text-[10px] text-center text-text-secondary/70 mt-5">
            Secured by Cloudflare D1
          </p>
        </motion.div>
      </div>
    );
  }

  // --- Content Views ---
  const renderDashboard = () => (
    <div className="flex flex-col gap-4 sm:gap-5">
      {/* KPI Grid: 2-col mobile, 3-col tablet, 5-col desktop */}
      <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3 sm:gap-4">
        <StatCard
          label="Total Users"
          value={totalUsers.toLocaleString()}
          icon={<Users size={16} />}
          tone="blue"
        />
        <StatCard
          label="Active (24h)"
          value={activeUsers.toLocaleString()}
          icon={<Activity size={16} />}
          tone="green"
        />
        <StatCard
          label="Available Balance"
          value={formatNumber(totalBalance)}
          sub="Held by users now"
          title={Math.floor(totalBalance).toLocaleString()}
          icon={<Wallet size={16} />}
          tone="emerald"
          className="col-span-2 lg:col-span-1"
        />
        <StatCard
          label="Total Generated"
          value={formatNumber(totalCoins)}
          sub={`Spent: ${formatNumber(spentCoins)}`}
          title={Math.floor(totalCoins).toLocaleString()}
          icon={<Coins size={16} />}
          tone="gold"
        />
        <StatCard
          label="Total Referrals"
          value={formatNumber(totalReferrals)}
          title={totalReferrals.toLocaleString()}
          icon={<TrendingUp size={16} />}
          tone="purple"
        />
      </div>

      {/* Middle Row: Economy Health + Quick Actions */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <section className="lg:col-span-7 bg-[#161b25] rounded-2xl border border-white/[0.07] p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">Coin Economy</h2>
              <p className="text-[11px] text-text-secondary">Balance held vs spent on upgrades</p>
            </div>
            <span className="text-[11px] font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full">
              {heldPct}% Held
            </span>
          </div>

          <div className="w-full h-2.5 rounded-full bg-white/[0.06] overflow-hidden flex">
            <div
              className="h-full bg-emerald-400 transition-all duration-500"
              style={{ width: `${heldPct}%` }}
            />
            <div
              className="h-full bg-accent-gold transition-all duration-500"
              style={{ width: `${Math.max(0, 100 - heldPct)}%` }}
            />
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <div className="bg-[#0d1118] border border-white/[0.06] rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-text-secondary">
                <span className="w-2 h-2 rounded-full bg-emerald-400" />
                Held Balance
              </div>
              <p className="text-base font-bold text-white mt-1 font-mono">
                {Math.floor(totalBalance).toLocaleString()}
              </p>
            </div>
            <div className="bg-[#0d1118] border border-white/[0.06] rounded-xl p-3">
              <div className="flex items-center gap-1.5 text-[11px] text-text-secondary">
                <span className="w-2 h-2 rounded-full bg-accent-gold" />
                Spent in Game
              </div>
              <p className="text-base font-bold text-white mt-1 font-mono">
                {Math.floor(spentCoins).toLocaleString()}
              </p>
            </div>
          </div>
        </section>

        <section className="lg:col-span-5 bg-[#161b25] rounded-2xl border border-white/[0.07] p-4 sm:p-5 flex flex-col gap-3">
          <h2 className="text-sm font-semibold text-white">Quick Status</h2>
          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={() => setActiveTab('airdrop')}
              className="bg-[#0d1118] border border-white/[0.06] hover:border-white/15 rounded-xl p-3 text-left transition-colors"
            >
              <p className="text-[11px] text-text-secondary">Airdrop Mode</p>
              <p className="text-sm font-bold text-white capitalize mt-0.5">{airdropStatus}</p>
            </button>
            <button
              onClick={() => setActiveTab('airdrop')}
              className="bg-[#0d1118] border border-white/[0.06] hover:border-white/15 rounded-xl p-3 text-left transition-colors"
            >
              <p className="text-[11px] text-text-secondary">Pending Verify</p>
              <p className={`text-sm font-bold mt-0.5 ${pendingVerifications.length > 0 ? 'text-orange-400' : 'text-white'}`}>
                {pendingVerifications.length}
              </p>
            </button>
            <button
              onClick={() => setActiveTab('settings')}
              className="bg-[#0d1118] border border-white/[0.06] hover:border-white/15 rounded-xl p-3 text-left transition-colors"
            >
              <p className="text-[11px] text-text-secondary">Telegram Bot</p>
              <p className={`text-sm font-bold mt-0.5 ${tgBotConfigured ? 'text-emerald-400' : 'text-orange-400'}`}>
                {tgBotConfigured ? 'Connected' : 'Not Set'}
              </p>
            </button>
            <button
              onClick={() => setActiveTab('settings')}
              className="bg-[#0d1118] border border-white/[0.06] hover:border-white/15 rounded-xl p-3 text-left transition-colors"
            >
              <p className="text-[11px] text-text-secondary">Daily Cipher</p>
              <p className="text-sm font-bold text-accent-gold mt-0.5 truncate font-mono">
                {dailyCipherWord || '—'}
              </p>
            </button>
          </div>
        </section>
      </div>

      {/* Top Players Snapshot */}
      <section className="bg-[#161b25] rounded-2xl border border-white/[0.07] overflow-hidden">
        <div className="px-4 py-3.5 sm:px-5 border-b border-white/[0.07] flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">Top Players</h2>
          <button
            onClick={() => setActiveTab('users')}
            className="text-xs font-semibold text-accent-gold hover:underline flex items-center gap-0.5"
          >
            View all <ChevronRight size={14} />
          </button>
        </div>

        {users.length === 0 ? (
          <div className="p-8 text-center text-xs text-text-secondary">No users yet.</div>
        ) : (
          <div className="divide-y divide-white/[0.05]">
            {users.slice(0, 5).map((u, idx) => (
              <button
                key={u.uid}
                onClick={() => setSelectedUser(u)}
                className="w-full px-4 py-3 sm:px-5 flex items-center justify-between gap-3 hover:bg-white/[0.03] active:bg-white/[0.05] transition-colors text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-5 text-[11px] font-bold text-text-secondary tabular-nums text-center">
                    {idx + 1}
                  </span>
                  <div className="w-8 h-8 rounded-full bg-accent-gold/15 text-accent-gold flex items-center justify-center font-bold text-xs shrink-0">
                    {(u.username || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-white truncate">{u.username || 'Anonymous'}</p>
                    <p className="text-[11px] text-text-secondary">
                      Lvl {u.level || 1} · +{Math.floor((u.passiveIncomeRate || 0) * 3600).toLocaleString()}/h
                    </p>
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <p className="text-sm font-bold text-accent-gold font-mono">
                    {Math.floor(u.coins || 0).toLocaleString()}
                  </p>
                  <p className="text-[10px] text-text-secondary">Total {formatNumber(u.totalCoins || 0)}</p>
                </div>
              </button>
            ))}
          </div>
        )}
      </section>
    </div>
  );

  const renderUsers = () => (
    <div className="flex flex-col gap-3">
      {/* Fixed Search Bar below Top Header */}
      <div className="fixed top-[calc(3.5rem+env(safe-area-inset-top))] left-0 right-0 md:left-60 lg:left-64 z-30 bg-[#0b0e13]/95 backdrop-blur-md border-b border-white/[0.06]">
        <div className="w-full max-w-7xl mx-auto px-4 py-3 sm:px-6 flex gap-2">
          <div className="relative flex-1">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-text-secondary" size={16} />
            <input
              type="text"
              placeholder="Search username or ID..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && performSearch()}
              className="w-full bg-[#161b25] border border-white/10 pl-10 pr-9 py-2.5 rounded-xl text-sm text-white outline-none focus:border-accent-gold transition-colors"
            />
            {searchTerm && (
              <button
                onClick={() => { setSearchTerm(''); fetchStats(); }}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-text-secondary hover:text-white"
                aria-label="Clear search"
              >
                <X size={14} />
              </button>
            )}
          </div>
          <button
            onClick={performSearch}
            className="bg-accent-gold text-black px-4 sm:px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm hover:brightness-105 active:scale-95 transition-all shrink-0"
          >
            Search
          </button>
        </div>
      </div>

      {/* Spacer for fixed search bar */}
      <div className="h-[54px] sm:h-[46px] shrink-0" aria-hidden="true" />

      <p className="text-[11px] text-text-secondary px-0.5">
        Showing {filteredUsers.length} user{filteredUsers.length === 1 ? '' : 's'}
      </p>

      {/* Mobile Card List */}
      <div className="flex flex-col gap-2.5 md:hidden">
        {filteredUsers.map((u) => {
          const online = isUserOnline(u);
          return (
            <button
              key={u.uid}
              onClick={() => setSelectedUser(u)}
              className="bg-[#161b25] border border-white/[0.07] rounded-2xl p-3.5 flex items-center justify-between gap-3 text-left active:scale-[0.99] transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <div className="relative shrink-0">
                  <div className="w-10 h-10 rounded-xl bg-accent-gold/15 text-accent-gold flex items-center justify-center font-bold text-sm">
                    {(u.username || 'A').charAt(0).toUpperCase()}
                  </div>
                  <span
                    className={`absolute -bottom-0.5 -right-0.5 w-3 h-3 rounded-full border-2 border-[#161b25] ${
                      u.status === 'banned' ? 'bg-red-500' : online ? 'bg-emerald-400' : 'bg-white/25'
                    }`}
                  />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <p className="font-semibold text-sm text-white truncate">{u.username || 'Anonymous'}</p>
                    {u.status === 'banned' && (
                      <span className="text-[9px] font-bold uppercase px-1.5 py-0.5 rounded bg-red-500/20 text-red-400 shrink-0">
                        Ban
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-text-secondary font-mono truncate">
                    {u.telegramId || u.uid.slice(0, 12)} · Lvl {u.level || 1}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div className="text-right">
                  <p className="text-sm font-bold text-accent-gold font-mono">
                    {Math.floor(u.coins || 0).toLocaleString()}
                  </p>
                  <p className="text-[10px] text-text-secondary">
                    +{Math.floor((u.passiveIncomeRate || 0) * 3600).toLocaleString()}/h
                  </p>
                </div>
                <ChevronRight size={16} className="text-text-secondary" />
              </div>
            </button>
          );
        })}
        {filteredUsers.length === 0 && (
          <div className="bg-[#161b25] border border-dashed border-white/10 rounded-2xl p-10 text-center text-xs text-text-secondary">
            No users found matching your search.
          </div>
        )}
      </div>

      {/* Desktop Full Table */}
      <div className="hidden md:block bg-[#161b25] rounded-2xl border border-white/[0.07] overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-white/[0.03] text-[11px] font-semibold uppercase tracking-wider text-text-secondary border-b border-white/[0.07]">
                <th className="px-5 py-3.5">User</th>
                <th className="px-5 py-3.5">Balance</th>
                <th className="px-5 py-3.5">Total Earned</th>
                <th className="px-5 py-3.5">Profit / Hr</th>
                <th className="px-5 py-3.5">Level</th>
                <th className="px-5 py-3.5">Status</th>
                <th className="px-5 py-3.5 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.05]">
              {filteredUsers.map((u) => {
                const online = isUserOnline(u);
                return (
                  <tr
                    key={u.uid}
                    onClick={() => setSelectedUser(u)}
                    className="hover:bg-white/[0.03] transition-colors cursor-pointer"
                  >
                    <td className="px-5 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-accent-gold/15 text-accent-gold flex items-center justify-center font-bold text-xs shrink-0">
                          {(u.username || 'A').charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-white truncate max-w-[180px]">
                            {u.username || 'Anonymous'}
                          </p>
                          <p className="text-[11px] text-text-secondary font-mono">{u.telegramId || u.uid}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-5 py-3.5 font-mono text-sm font-bold text-accent-gold">
                      {Math.floor(u.coins || 0).toLocaleString()}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-sm text-white/80">
                      {formatNumber(u.totalCoins || 0)}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-sky-400">
                      +{Math.floor((u.passiveIncomeRate || 0) * 3600).toLocaleString()}/h
                    </td>
                    <td className="px-5 py-3.5">
                      <span className="bg-white/[0.07] px-2.5 py-1 rounded-full text-[11px] font-semibold">
                        Lvl {u.level || 1}
                      </span>
                    </td>
                    <td className="px-5 py-3.5">
                      {u.status === 'banned' ? (
                        <span className="bg-red-500/15 text-red-400 px-2.5 py-1 rounded-full text-[11px] font-semibold">
                          Banned
                        </span>
                      ) : online ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-400 text-xs font-medium">
                          <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" /> Online
                        </span>
                      ) : (
                        <span className="text-text-secondary text-xs">Offline</span>
                      )}
                    </td>
                    <td className="px-5 py-3.5 text-right">
                      <button
                        onClick={(e) => { e.stopPropagation(); setSelectedUser(u); }}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/10 text-xs font-semibold text-white transition-colors"
                      >
                        View <ChevronRight size={14} />
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {filteredUsers.length === 0 && (
          <div className="p-12 text-center text-sm text-text-secondary">
            No users found matching your search.
          </div>
        )}
      </div>
    </div>
  );

  const renderAirdrop = () => {
    const eligibleUsers = users
      .filter(u => (u.airdropScore || 0) > 0)
      .sort((a, b) => (b.airdropScore || 0) - (a.airdropScore || 0))
      .slice(0, 15);

    return (
      <div className="flex flex-col gap-4 sm:gap-5">
        {/* Action Strip */}
        <div className="bg-[#161b25] border border-white/[0.07] rounded-2xl p-4 flex flex-col gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-accent-gold/15 text-accent-gold flex items-center justify-center shrink-0">
                <Award size={19} />
              </div>
              <div>
                <p className="text-sm font-semibold text-white">
                  Airdrop Status:{' '}
                  <span className="capitalize text-accent-gold">{airdropStatus}</span>
                </p>
                <p className="text-[11px] text-text-secondary">
                  {pendingVerifications.length} pending verification{pendingVerifications.length === 1 ? '' : 's'} · Unified $SATO formula
                </p>
              </div>
            </div>
            <button
              onClick={calculateAirdropScores}
              disabled={calculatingScores}
              className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2.5 bg-accent-gold text-black rounded-xl font-bold text-xs sm:text-sm hover:brightness-105 active:scale-95 transition-all disabled:opacity-50"
            >
              {calculatingScores ? <RefreshCw className="animate-spin" size={15} /> : <Zap size={15} />}
              {calculatingScores ? 'Calculating...' : 'Recalculate Scores'}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-3 border-t border-white/[0.06]">
            <button
              onClick={() => exportAirdropCsv(false)}
              disabled={exportingCsv !== null}
              className="flex items-center justify-center gap-1.5 px-3 py-2 bg-white/[0.06] hover:bg-white/[0.1] active:scale-[0.98] text-white rounded-xl font-semibold text-xs transition-all disabled:opacity-50"
            >
              {exportingCsv === 'all' ? <RefreshCw className="animate-spin" size={13} /> : <Download size={13} />}
              <span>Export All CSV</span>
            </button>
            <button
              onClick={() => exportAirdropCsv(true)}
              disabled={exportingCsv !== null}
              className="flex items-center justify-center gap-1.5 px-3 py-2 bg-emerald-500/15 hover:bg-emerald-500/25 active:scale-[0.98] text-emerald-300 border border-emerald-500/25 rounded-xl font-semibold text-xs transition-all disabled:opacity-50"
            >
              {exportingCsv === 'verified' ? <RefreshCw className="animate-spin" size={13} /> : <Download size={13} />}
              <span>Verified CSV</span>
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          {/* Verification Queue */}
          <section className="lg:col-span-6 flex flex-col gap-3">
            <div className="flex items-center justify-between px-0.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-text-secondary">Verification Queue</h2>
              <span className="bg-orange-500/20 text-orange-400 text-[10px] font-bold px-2 py-0.5 rounded-full">
                {pendingVerifications.length}
              </span>
            </div>

            {pendingVerifications.length === 0 ? (
              <div className="bg-[#161b25] border border-dashed border-white/10 rounded-2xl p-8 text-center text-xs text-text-secondary">
                No pending verifications right now.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {pendingVerifications.map((u) => (
                  <div key={u.uid} className="bg-[#161b25] p-4 rounded-2xl border border-white/[0.07] flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="w-9 h-9 rounded-xl bg-accent-gold/15 text-accent-gold flex items-center justify-center font-bold text-xs shrink-0">
                          {(u.username || 'U').charAt(0).toUpperCase()}
                        </div>
                        <div className="min-w-0">
                          <p className="font-semibold text-sm text-white truncate">{u.username}</p>
                          <p className="text-[10px] text-text-secondary font-mono truncate">{u.uid}</p>
                        </div>
                      </div>
                      <span className="text-[10px] text-text-secondary font-mono shrink-0">
                        {u.lastActive ? new Date(u.lastActive).toLocaleDateString() : '—'}
                      </span>
                    </div>

                    <div className="bg-[#0d1118] p-2.5 rounded-xl border border-white/[0.06]">
                      <p className="text-[10px] font-semibold text-text-secondary mb-1">
                        {u.verificationTxHash?.startsWith('AUTO_TON_') ? 'Auto-Detected Proof' : 'TX Hash'}
                      </p>
                      <p className="text-[11px] font-mono break-all text-white/80">{u.verificationTxHash}</p>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => approveVerification(u.uid)}
                        className="flex-1 bg-emerald-500 text-black py-2.5 rounded-xl font-bold text-xs hover:brightness-105 active:scale-[0.98] transition-all"
                      >
                        Approve
                      </button>
                      <button
                        onClick={() => setSelectedUser(u)}
                        className="px-4 bg-white/[0.06] text-white py-2.5 rounded-xl font-semibold text-xs hover:bg-white/10 transition-colors"
                      >
                        Details
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Top Eligible Users */}
          <section className="lg:col-span-6 flex flex-col gap-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-text-secondary px-0.5">
              Top Eligible Users
            </h2>
            <div className="bg-[#161b25] rounded-2xl border border-white/[0.07] overflow-hidden">
              {eligibleUsers.length === 0 ? (
                <div className="p-8 text-center text-xs text-text-secondary">
                  Tap "Recalculate Scores" to generate eligibility rankings.
                </div>
              ) : (
                <div className="divide-y divide-white/[0.05]">
                  {eligibleUsers.map((u, idx) => (
                    <button
                      key={u.uid}
                      onClick={() => setSelectedUser(u)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-3 hover:bg-white/[0.03] text-left transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span className="w-5 text-[11px] font-bold text-text-secondary tabular-nums text-center">
                          {idx + 1}
                        </span>
                        <span className="text-sm font-semibold text-white truncate">{u.username}</span>
                      </div>
                      <div className="flex items-center gap-2.5 shrink-0">
                        <span className="text-xs font-mono font-bold text-accent-gold">
                          {(u.airdropScore || 0).toLocaleString()} $SATO
                        </span>
                        {u.isVerified ? (
                          <span className="text-[10px] bg-emerald-500/15 text-emerald-400 px-2 py-0.5 rounded-full font-semibold">
                            Verified
                          </span>
                        ) : (
                          <span className="text-[10px] bg-white/[0.07] text-text-secondary px-2 py-0.5 rounded-full font-semibold">
                            Pending
                          </span>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>
        </div>
      </div>
    );
  };

  const renderSettings = () => (
    <div className="flex flex-col gap-4 max-w-5xl">
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Referral & Commission */}
        <section className="bg-[#161b25] p-4 sm:p-5 rounded-2xl border border-white/[0.07] flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-accent-gold/15 text-accent-gold flex items-center justify-center">
              <Users size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Rewards & Commission</h2>
              <p className="text-[11px] text-text-secondary">Referral bonus amounts</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <Field label="Referrer Bonus">
              <input
                type="number"
                value={referrerReward}
                onChange={(e) => setReferrerReward(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-white outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="New User Bonus">
              <input
                type="number"
                value={refereeReward}
                onChange={(e) => setRefereeReward(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-white outline-none focus:border-accent-gold"
              />
            </Field>
          </div>

          <Field label={`Passive Commission (${passiveCommission}%)`}>
            <input
              type="range"
              min="0"
              max="100"
              value={passiveCommission}
              onChange={(e) => setPassiveCommission(Number(e.target.value))}
              className="w-full accent-accent-gold mt-1"
            />
          </Field>
        </section>

        {/* Telegram & Airdrop Config */}
        <section className="bg-[#161b25] p-4 sm:p-5 rounded-2xl border border-white/[0.07] flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-sky-500/15 text-sky-400 flex items-center justify-center">
              <ShieldCheck size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Telegram & Airdrop</h2>
              <p className="text-[11px] text-text-secondary">Channel check & launch status</p>
            </div>
          </div>

          <div className="bg-[#0d1118] border border-white/[0.08] px-3.5 py-2.5 rounded-xl flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white">TG_BOT_TOKEN</p>
              <p className="text-[10px] text-text-secondary truncate">Stored in Cloudflare Worker Secret</p>
            </div>
            <span
              className={`px-2 py-0.5 rounded-full text-[10px] font-bold shrink-0 ${
                tgBotConfigured ? 'bg-emerald-500/15 text-emerald-400' : 'bg-orange-500/15 text-orange-400'
              }`}
            >
              {tgBotConfigured ? 'Active' : 'Missing'}
            </span>
          </div>

          <button
            type="button"
            onClick={activateBotWebhook}
            disabled={settingWebhook || !tgBotConfigured}
            className="w-full py-2.5 px-3.5 rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-300 hover:bg-sky-500/20 text-xs font-bold flex items-center justify-center gap-2 transition-colors disabled:opacity-40"
          >
            {settingWebhook ? <RefreshCw size={14} className="animate-spin" /> : <Zap size={14} />}
            <span>{settingWebhook ? 'Activating Webhook...' : 'Activate Bot /start Welcome Webhook'}</span>
          </button>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Field label="Channel @Username">
              <input
                type="text"
                placeholder="@SatoCryp"
                value={tgChannelId}
                onChange={(e) => setTgChannelId(e.target.value)}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-white outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="Airdrop Status">
              <select
                value={airdropStatus}
                onChange={(e) => setAirdropStatus(e.target.value as any)}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-white outline-none focus:border-accent-gold"
              >
                <option value="paused">Paused</option>
                <option value="active">Active</option>
                <option value="completed">Completed</option>
              </select>
            </Field>
          </div>

          <Field label="Airdrop Notice">
            <textarea
              rows={2}
              value={airdropMessage}
              onChange={(e) => setAirdropMessage(e.target.value)}
              className="w-full bg-[#0d1118] border border-white/10 px-3 py-2 rounded-xl text-xs text-white outline-none focus:border-accent-gold resize-none"
            />
          </Field>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-white/[0.06]">
            <Field label="Verified Multiplier (x)">
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="10"
                value={verifiedMultiplier}
                onChange={(e) => setVerifiedMultiplier(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-emerald-400 outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="Unverified Multiplier (x)">
              <input
                type="number"
                step="0.1"
                min="0.1"
                max="10"
                value={unverifiedMultiplier}
                onChange={(e) => setUnverifiedMultiplier(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-amber-300 outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="Watch & Earn Bonus ($SATO/ad)">
              <input
                type="number"
                step="1"
                min="0"
                max="10000"
                value={airdropAdBonus}
                onChange={(e) => setAirdropAdBonus(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-semibold text-white outline-none focus:border-accent-gold"
              />
            </Field>
          </div>
        </section>

        {/* Daily Cipher & Combo */}
        <section className="lg:col-span-2 bg-[#161b25] p-4 sm:p-5 rounded-2xl border border-white/[0.07] flex flex-col gap-4">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-purple-500/15 text-purple-400 flex items-center justify-center">
              <Zap size={16} />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">Daily Cipher & Combo</h2>
              <p className="text-[11px] text-text-secondary">Hidden from public API · verified server-side</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Field label="Cipher Secret Word">
              <input
                type="text"
                placeholder="SATO"
                value={dailyCipherWord}
                onChange={(e) => setDailyCipherWord(e.target.value.toUpperCase())}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-bold text-white tracking-widest outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="Cipher Reward">
              <input
                type="number"
                value={dailyCipherReward}
                onChange={(e) => setDailyCipherReward(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-bold text-accent-gold outline-none focus:border-accent-gold"
              />
            </Field>
            <Field label="Combo Reward">
              <input
                type="number"
                value={dailyComboReward}
                onChange={(e) => setDailyComboReward(Number(e.target.value))}
                className="w-full bg-[#0d1118] border border-white/10 px-3 py-2.5 rounded-xl text-sm font-bold text-purple-400 outline-none focus:border-accent-gold"
              />
            </Field>
          </div>

          <div className="flex flex-col gap-2">
            <p className="text-[11px] font-semibold text-text-secondary">Daily Combo Cards (3 Required)</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {[0, 1, 2].map((index) => (
                <ComboSlot
                  key={index}
                  index={index}
                  dailyComboCards={dailyComboCards}
                  setDailyComboCards={setDailyComboCards}
                />
              ))}
            </div>
          </div>
        </section>

        {/* Ads Config */}
        <section className="lg:col-span-2 bg-[#161b25] p-4 sm:p-5 rounded-2xl border border-white/[0.07] flex flex-col gap-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-accent-gold/15 text-accent-gold flex items-center justify-center">
                <PlayCircle size={16} />
              </div>
              <div>
                <h2 className="text-sm font-semibold text-white">Ads Configuration</h2>
                <p className="text-[11px] text-text-secondary">Manage reward ad slots</p>
              </div>
            </div>
            <button
              onClick={() => setAdsEnabled(!adsEnabled)}
              className={`w-11 h-6 rounded-full transition-colors relative shrink-0 ${
                adsEnabled ? 'bg-emerald-500' : 'bg-white/20'
              }`}
              aria-label="Toggle ads"
            >
              <span
                className={`absolute top-1 w-4 h-4 bg-white rounded-full transition-all ${
                  adsEnabled ? 'right-1' : 'left-1'
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 flex flex-col gap-2">
              {adTasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 px-3.5 py-2.5 bg-[#0d1118] rounded-xl border border-white/[0.06]"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <p className="font-semibold text-sm text-white truncate">{task.title}</p>
                      <span className="text-[9px] bg-white/10 px-1.5 py-0.5 rounded font-bold uppercase text-text-secondary shrink-0">
                        {task.type || 'video'}
                      </span>
                    </div>
                    <p className="text-[11px] text-accent-gold font-semibold">
                      +{Number(task.reward || 0).toLocaleString()} coins
                    </p>
                  </div>
                  <button
                    onClick={() => removeAdTask(task.id)}
                    className="p-2 text-red-400 hover:bg-red-500/10 rounded-lg transition-colors shrink-0"
                    aria-label="Remove ad"
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
              {adTasks.length === 0 && (
                <p className="text-center py-6 text-xs text-text-secondary bg-[#0d1118] rounded-xl border border-dashed border-white/10">
                  No ad slots added yet.
                </p>
              )}
            </div>

            <div className="lg:col-span-5 bg-[#0d1118] border border-white/[0.07] rounded-xl p-3.5 flex flex-col gap-3">
              <p className="text-xs font-semibold text-accent-gold">Add Ad Slot</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => setNewAdType('video')}
                  className={`py-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                    newAdType === 'video'
                      ? 'bg-accent-gold/15 border-accent-gold text-accent-gold'
                      : 'bg-white/[0.03] border-white/10 text-text-secondary'
                  }`}
                >
                  Video
                </button>
                <button
                  onClick={() => setNewAdType('popup')}
                  className={`py-2 rounded-lg text-[11px] font-semibold border transition-colors ${
                    newAdType === 'popup'
                      ? 'bg-accent-gold/15 border-accent-gold text-accent-gold'
                      : 'bg-white/[0.03] border-white/10 text-text-secondary'
                  }`}
                >
                  Popup
                </button>
              </div>
              <input
                type="text"
                placeholder="Title (e.g. Watch Video for 10k)"
                value={newAdTitle}
                onChange={(e) => setNewAdTitle(e.target.value)}
                className="bg-[#161b25] border border-white/10 px-3 py-2 rounded-lg text-xs text-white outline-none focus:border-accent-gold"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  value={newAdReward}
                  onChange={(e) => setNewAdReward(Number(e.target.value))}
                  className="flex-1 bg-[#161b25] border border-white/10 px-3 py-2 rounded-lg text-xs font-semibold text-white outline-none focus:border-accent-gold min-w-0"
                />
                <button
                  onClick={addAdTask}
                  className="px-3.5 py-2 bg-white/10 hover:bg-accent-gold hover:text-black rounded-lg text-xs font-bold flex items-center gap-1 transition-colors shrink-0"
                >
                  <Plus size={14} /> Add
                </button>
              </div>
            </div>
          </div>
        </section>
      </div>

      {/* Save Button */}
      <div className="pt-1">
        <button
          onClick={saveSettings}
          disabled={savingSettings}
          className="w-full sm:w-auto sm:min-w-[220px] bg-accent-gold text-black px-6 py-3.5 rounded-xl font-bold text-sm hover:brightness-105 active:scale-[0.98] transition-all disabled:opacity-50 flex items-center justify-center gap-2 shadow-lg shadow-accent-gold/15"
        >
          {savingSettings ? <RefreshCw size={16} className="animate-spin" /> : <Check size={16} />}
          {savingSettings ? 'Saving...' : 'Save Settings'}
        </button>
      </div>
    </div>
  );

  const renderMainContent = () => {
    if (loading && !users.length && activeTab !== 'settings') {
      return (
        <div className="flex flex-col items-center justify-center h-64 gap-3">
          <div className="w-8 h-8 border-2 border-accent-gold border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-text-secondary">Loading data...</p>
        </div>
      );
    }

    switch (activeTab) {
      case 'dashboard':
        return renderDashboard();
      case 'users':
        return renderUsers();
      case 'airdrop':
        return renderAirdrop();
      case 'settings':
        return renderSettings();
    }
  };

  return (
    <div className="min-h-[100dvh] w-full bg-[#0b0e13] text-white font-sans">
      {/* Desktop Fixed Persistent Sidebar */}
      <aside className="hidden md:flex fixed inset-y-0 left-0 w-60 lg:w-64 flex-col bg-[#12161f] border-r border-white/[0.07] z-40">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-white/[0.07] shrink-0">
          <div className="w-8 h-8 rounded-lg bg-accent-gold text-black flex items-center justify-center font-black text-sm">
            S
          </div>
          <div className="min-w-0">
            <p className="font-bold text-sm leading-tight tracking-tight">SatoAdmin</p>
            <p className="text-[10px] text-accent-gold/80 font-medium">Cloudflare D1</p>
          </div>
        </div>

        <nav className="flex-1 p-3 flex flex-col gap-1 overflow-y-auto">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition-colors ${
                  active
                    ? 'bg-accent-gold text-black font-bold'
                    : 'text-text-secondary hover:text-white hover:bg-white/[0.05]'
                }`}
              >
                <span className="flex items-center gap-3">
                  {item.icon}
                  {TAB_META[item.id].label}
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                      active ? 'bg-black/20 text-black' : 'bg-orange-500/20 text-orange-400'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-white/[0.07] flex flex-col gap-2 shrink-0">
          <div className="px-3 py-2 rounded-xl bg-white/[0.03]">
            <p className="text-[10px] text-text-secondary">Signed in as</p>
            <p className="text-xs font-semibold text-white truncate">{adminUser?.email || 'Admin'}</p>
          </div>
          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 text-red-400 hover:bg-red-500/10 py-2 rounded-xl text-xs font-semibold transition-colors"
          >
            <LogOut size={15} /> Logout
          </button>
        </div>
      </aside>

      {/* Permanently Fixed Top Header */}
      <header className="fixed top-0 left-0 right-0 md:left-60 lg:left-64 h-[calc(3.5rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-4 sm:px-6 bg-[#12161f]/95 backdrop-blur-md border-b border-white/[0.07] flex items-center justify-between gap-3 z-40">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="md:hidden w-7 h-7 rounded-lg bg-accent-gold text-black flex items-center justify-center font-black text-xs shrink-0">
              S
            </div>
            <div className="min-w-0">
              <h1 className="text-base sm:text-lg font-bold tracking-tight text-white truncate leading-tight">
                {TAB_META[activeTab].label}
              </h1>
              <p className="hidden sm:block text-[11px] text-text-secondary truncate leading-tight">
                {TAB_META[activeTab].subtitle}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeTab === 'settings' && (
              <button
                onClick={saveSettings}
                disabled={savingSettings}
                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-accent-gold text-black text-xs font-bold hover:brightness-105 active:scale-95 transition-all disabled:opacity-50"
              >
                {savingSettings ? <RefreshCw size={13} className="animate-spin" /> : <Check size={13} />}
                <span>Save</span>
              </button>
            )}
            <button
              onClick={fetchStats}
              disabled={loading}
              className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/10 text-white transition-colors disabled:opacity-50"
              aria-label="Refresh"
            >
              <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
            </button>
            <button
              onClick={handleLogout}
              className="md:hidden p-2 rounded-lg bg-white/[0.06] hover:bg-red-500/15 text-red-400 transition-colors"
              aria-label="Logout"
            >
              <LogOut size={16} />
            </button>
          </div>
        </header>

      {/* Scrollable Content Area */}
      <main className="w-full min-h-[100dvh] pt-[calc(3.5rem+env(safe-area-inset-top))] pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-8 md:pl-60 lg:pl-64">
        <div className="w-full max-w-7xl mx-auto px-4 py-4 sm:px-6 sm:py-6">
            {error && (
              <div className="mb-4 p-3.5 bg-red-500/10 border border-red-500/25 text-red-400 rounded-xl flex items-center justify-between gap-3">
                <p className="text-xs font-medium truncate">{error}</p>
                <button
                  onClick={fetchStats}
                  className="text-[11px] font-bold bg-red-500 text-white px-3 py-1 rounded-lg shrink-0"
                >
                  Retry
                </button>
              </div>
            )}

            {renderMainContent()}
          </div>
        </main>

      {/* Permanently Fixed Mobile Bottom Navigation Bar */}
      <nav className="md:hidden fixed bottom-0 left-0 right-0 bg-[#12161f]/95 backdrop-blur-md border-t border-white/[0.07] px-2 pt-1.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] grid grid-cols-4 gap-1 z-40">
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`relative flex flex-col items-center justify-center gap-1 py-1.5 rounded-xl transition-colors ${
                  active ? 'text-accent-gold bg-accent-gold/10' : 'text-text-secondary'
                }`}
              >
                <span className="relative">
                  {item.icon}
                  {item.badge !== undefined && (
                    <span className="absolute -top-1 -right-2 min-w-[14px] h-[14px] px-1 rounded-full bg-orange-500 text-[9px] font-bold text-white flex items-center justify-center">
                      {item.badge}
                    </span>
                  )}
                </span>
                <span className="text-[10px] font-semibold leading-none">{TAB_META[item.id].shortLabel}</span>
              </button>
            );
          })}
      </nav>

      {/* Inline Toast */}
      <AnimatePresence>
        {toast && (
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            className={`fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] md:bottom-6 left-1/2 -translate-x-1/2 z-[120] px-4 py-2.5 rounded-xl text-xs font-semibold shadow-2xl border whitespace-nowrap max-w-[90vw] truncate ${
              toast.type === 'error'
                ? 'bg-red-950/95 border-red-500/40 text-red-200'
                : 'bg-[#1b2230]/95 border-emerald-500/40 text-emerald-300'
            }`}
          >
            {toast.text}
          </motion.div>
        )}
      </AnimatePresence>

      {/* User Details Modal (Bottom Sheet on Mobile, Centered Dialog on Desktop) */}
      <AnimatePresence>
        {selectedUser && (
          <div
            onClick={() => setSelectedUser(null)}
            className="fixed inset-0 z-[100] flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm"
          >
            <motion.div
              onClick={(e) => e.stopPropagation()}
              initial={{ opacity: 0, y: 30, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 30, scale: 0.98 }}
              className="bg-[#161b25] w-full sm:max-w-lg rounded-t-3xl sm:rounded-2xl border border-white/10 p-5 sm:p-6 relative shadow-2xl overflow-y-auto max-h-[88dvh] pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            >
              <button
                onClick={() => setSelectedUser(null)}
                className="absolute top-4 right-4 p-2 bg-white/[0.06] rounded-full hover:bg-white/10 transition-colors z-10"
                aria-label="Close"
              >
                <X size={18} />
              </button>

              <div className="flex flex-col gap-4">
                {/* User Header */}
                <div className="flex items-center gap-3.5 pr-10 min-w-0">
                  <div className="w-12 h-12 shrink-0 rounded-xl bg-accent-gold/15 text-accent-gold flex items-center justify-center font-bold text-xl border border-accent-gold/25">
                    {(selectedUser.username || 'U').charAt(0).toUpperCase()}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center flex-wrap gap-2">
                      <h2 className="text-base sm:text-lg font-bold text-white truncate max-w-full">
                        {selectedUser.username}
                      </h2>
                      <span className="bg-accent-gold text-black text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0">
                        Lvl {selectedUser.level}
                      </span>
                      {selectedUser.status === 'banned' && (
                        <span className="bg-red-500/20 text-red-400 text-[10px] font-bold px-2 py-0.5 rounded-full shrink-0">
                          Banned
                        </span>
                      )}
                    </div>
                    <p className="text-text-secondary font-mono text-[11px] mt-0.5 truncate">
                      UID: {selectedUser.uid}
                    </p>
                  </div>
                </div>

                {/* Stats Grid */}
                <div className="grid grid-cols-2 gap-2.5">
                  <div className="p-3.5 bg-[#0d1118] rounded-xl border border-white/[0.06] min-w-0">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Balance</p>
                    <p className="text-lg font-bold text-accent-gold truncate font-mono mt-0.5">
                      {Math.floor(selectedUser.coins || 0).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-text-secondary truncate">
                      Total: {formatNumber(selectedUser.totalCoins || 0)}
                    </p>
                  </div>

                  <div className="p-3.5 bg-[#0d1118] rounded-xl border border-white/[0.06] min-w-0">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Profit / Hour</p>
                    <p className="text-lg font-bold text-sky-400 truncate font-mono mt-0.5">
                      +{Math.floor((selectedUser.passiveIncomeRate || 0) * 3600).toLocaleString()}
                    </p>
                    <p className="text-[10px] text-text-secondary truncate">
                      +{(selectedUser.passiveIncomeRate || 0).toFixed(2)}/s
                    </p>
                  </div>

                  <div className="p-3 bg-[#0d1118] rounded-xl border border-white/[0.06]">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Referrals</p>
                    <p className="text-base font-bold text-white mt-0.5">{selectedUser.referralCount}</p>
                  </div>

                  <div className="p-3 bg-[#0d1118] rounded-xl border border-white/[0.06]">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Streak</p>
                    <p className="text-base font-bold text-white mt-0.5">{selectedUser.dailyStreak} Days</p>
                  </div>

                  <div className="p-3 bg-[#0d1118] rounded-xl border border-white/[0.06]">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Last Active</p>
                    <p className="text-xs font-semibold text-white/90 truncate mt-1">
                      {selectedUser.lastActive
                        ? new Date(selectedUser.lastActive).toLocaleString([], { dateStyle: 'short', timeStyle: 'short' })
                        : 'Never'}
                    </p>
                  </div>

                  <div className="p-3 bg-[#0d1118] rounded-xl border border-white/[0.06]">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider">Energy</p>
                    <p className="text-xs font-semibold text-white/90 font-mono mt-1">
                      {formatNumber(selectedUser.energy)} / {formatNumber(selectedUser.maxEnergy)}
                    </p>
                  </div>

                  <div className="p-3 bg-[#0d1118] rounded-xl border border-white/[0.06] col-span-2">
                    <p className="text-[10px] text-text-secondary uppercase font-semibold tracking-wider flex items-center gap-1.5 mb-1">
                      <Wallet size={11} /> Wallet Address
                    </p>
                    <p className="text-[11px] font-mono break-all text-white/80">
                      {selectedUser.walletAddress || 'No wallet connected'}
                    </p>
                  </div>
                </div>

                {/* Actions */}
                <div className="flex flex-col gap-2 pt-1">
                  {selectedUser.verificationTxHash && !selectedUser.isVerified && (
                    <button
                      onClick={() => approveVerification(selectedUser.uid)}
                      className="w-full flex items-center justify-center gap-2 bg-emerald-500 text-black py-3 rounded-xl font-bold text-xs hover:brightness-105 transition-all"
                    >
                      <Check size={15} /> Approve Wallet Verification
                    </button>
                  )}
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => toggleUserBan(selectedUser.uid, selectedUser.status)}
                      className={`flex items-center justify-center gap-1.5 py-3 rounded-xl font-bold text-xs transition-colors ${
                        selectedUser.status === 'banned'
                          ? 'bg-emerald-500/15 text-emerald-400 hover:bg-emerald-500 hover:text-black'
                          : 'bg-orange-500/15 text-orange-400 hover:bg-orange-500 hover:text-black'
                      }`}
                    >
                      {selectedUser.status === 'banned' ? <Check size={15} /> : <Ban size={15} />}
                      {selectedUser.status === 'banned' ? 'Unban' : 'Ban Account'}
                    </button>
                    <button
                      onClick={() => deleteUserAccount(selectedUser.uid)}
                      className="flex items-center justify-center gap-1.5 bg-red-500/15 text-red-400 py-3 rounded-xl font-bold text-xs hover:bg-red-500 hover:text-white transition-colors"
                    >
                      <Trash2 size={15} /> Delete
                    </button>
                  </div>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}

const STAT_TONES = {
  blue: 'bg-blue-500/15 text-blue-400',
  green: 'bg-green-500/15 text-green-400',
  emerald: 'bg-emerald-500/15 text-emerald-400',
  gold: 'bg-accent-gold/15 text-accent-gold',
  purple: 'bg-purple-500/15 text-purple-400'
};

const StatCard = ({
  label,
  value,
  sub,
  title,
  icon,
  tone,
  className = ''
}: {
  label: string;
  value: string;
  sub?: string;
  title?: string;
  icon: React.ReactNode;
  tone: keyof typeof STAT_TONES;
  className?: string;
}) => (
  <div className={`bg-[#161b25] p-3.5 sm:p-4 rounded-2xl border border-white/[0.07] flex flex-col gap-2 min-w-0 ${className}`}>
    <div className="flex items-center justify-between gap-2">
      <p className="text-[11px] font-medium text-text-secondary truncate">{label}</p>
      <div className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${STAT_TONES[tone]}`}>
        {icon}
      </div>
    </div>
    <div className="min-w-0">
      <p className="text-xl sm:text-2xl font-bold text-white tracking-tight truncate font-mono" title={title}>
        {value}
      </p>
      {sub && <p className="text-[10px] text-text-secondary truncate mt-0.5">{sub}</p>}
    </div>
  </div>
);

const Field = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="flex flex-col gap-1.5">
    <label className="text-[11px] font-medium text-text-secondary">{label}</label>
    {children}
  </div>
);

const ComboSlot = ({
  index,
  dailyComboCards,
  setDailyComboCards
}: {
  index: number;
  dailyComboCards: string;
  setDailyComboCards: (s: string) => void;
}) => {
  const currentCards = dailyComboCards.split(',').map(s => s.trim());
  const selectedCardId = currentCards[index] || '';
  const selectedCard = MINE_CARDS.find(c => c.id === selectedCardId);
  const [selectedCategory, setSelectedCategory] = useState(selectedCard?.category || 'Nodes');

  useEffect(() => {
    if (selectedCard?.category) {
      setSelectedCategory(selectedCard.category);
    }
  }, [selectedCard?.category]);

  return (
    <div className="bg-[#0d1118] border border-white/[0.08] p-3.5 rounded-xl flex flex-col gap-2.5">
      <p className="text-[10px] font-bold uppercase text-accent-gold tracking-wider">Card {index + 1}</p>
      <select
        value={selectedCategory}
        onChange={(e) => setSelectedCategory(e.target.value as any)}
        className="w-full bg-[#161b25] border border-white/10 px-2.5 py-2 rounded-lg text-xs font-semibold outline-none text-white"
      >
        <option value="Nodes">Nodes</option>
        <option value="DeFi">DeFi</option>
        <option value="CoreTech">Core Tech</option>
        <option value="Space">Space</option>
      </select>
      <select
        value={selectedCardId}
        onChange={(e) => {
          const newId = e.target.value;
          const cards = dailyComboCards.split(',').map(s => s.trim());
          const finalCards = [cards[0] || '', cards[1] || '', cards[2] || ''];
          finalCards[index] = newId;
          setDailyComboCards(finalCards.join(', '));
        }}
        className="w-full bg-[#161b25] border border-white/10 px-2.5 py-2 rounded-lg text-xs font-semibold outline-none text-white"
      >
        <option value="">Select a Card...</option>
        {MINE_CARDS.filter(c => c.category === selectedCategory).map(card => (
          <option key={card.id} value={card.id}>{card.name}</option>
        ))}
      </select>
    </div>
  );
};
