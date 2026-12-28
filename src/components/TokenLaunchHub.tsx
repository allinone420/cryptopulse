import React, { useState, useEffect } from 'react';
import {
  Rocket,
  PieChart,
  Coins,
  CheckCircle2,
  ShieldCheck,
  TrendingUp,
  Check,
  Calendar
} from 'lucide-react';
import { UserData } from '../types/game';
import { TOKEN_CONFIG } from '../lib/constants';
import WebApp from '@twa-dev/sdk';

interface TokenLaunchHubProps {
  user: UserData;
  onVerifyClick: () => void;
}

export default function TokenLaunchHub({
  user,
  onVerifyClick
}: TokenLaunchHubProps) {
  const [activeSubTab, setActiveSubTab] = useState<'allocation' | 'roadmap' | 'tokenomics'>('allocation');

  // Live Countdown State
  const [timeLeft, setTimeLeft] = useState<{ days: number; hours: number; minutes: number; seconds: number }>({
    days: 0,
    hours: 0,
    minutes: 0,
    seconds: 0
  });

  useEffect(() => {
    const updateCountdown = () => {
      const target = TOKEN_CONFIG.TGE_TARGET_TIMESTAMP;
      const now = Date.now();
      const diff = Math.max(0, target - now);

      const days = Math.floor(diff / (1000 * 60 * 60 * 24));
      const hours = Math.floor((diff % (1000 * 60 * 60 * 24)) / (1000 * 60 * 60));
      const minutes = Math.floor((diff % (1000 * 60 * 60)) / (1000 * 60));
      const seconds = Math.floor((diff % (1000 * 60)) / 1000);

      setTimeLeft({ days, hours, minutes, seconds });
    };

    updateCountdown();
    const timer = setInterval(updateCountdown, 1000);
    return () => clearInterval(timer);
  }, []);

  const haptic = () => {
    try {
      WebApp?.HapticFeedback?.impactOccurred('light');
    } catch (e) {}
  };

  // Dynamic Token Allocation Calculation
  const coinsWeight = (user.coins || 0) * 0.0001;
  const pphPerHour = Math.floor((user.passiveIncomeRate || 0) * 3600);
  const pphWeight = (pphPerHour / 1000) * 0.5;
  const referralBonus = (user.referralCount || 0) * 50;
  const taskBonus = (user.completedTasks?.length || 0) * 20;
  const streakBonus = (user.dailyStreak || 0) * 30;

  const rawScore = coinsWeight + pphWeight + referralBonus + taskBonus + streakBonus;
  const verificationMultiplier = user.isVerified ? 1.5 : 0.8;
  const estimatedSatoTokens = Math.max(500, Math.floor(rawScore * verificationMultiplier));
  const estimatedUsdVal = (estimatedSatoTokens * TOKEN_CONFIG.ESTIMATED_LISTING_PRICE_USD).toFixed(2);

  return (
    <div className="flex flex-col gap-5 w-full pb-6 pt-2">
      {/* Top Banner & Countdown Header */}
      <div className="bg-gradient-to-b from-[#1c212b] to-[#12161f] border border-white/10 rounded-3xl p-5 mx-4 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-48 h-48 bg-accent-gold/10 rounded-full blur-3xl pointer-events-none" />

        <div className="flex items-center justify-between mb-3 relative z-10">
          <div className="flex items-center gap-2">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-pulse" />
            <span className="text-[11px] font-mono tracking-wider uppercase text-emerald-400 font-bold">TGE Phase 2 Active</span>
          </div>
          <span className="text-[11px] text-text-secondary font-medium">{TOKEN_CONFIG.NETWORK}</span>
        </div>

        <div className="flex items-baseline justify-between mb-4 relative z-10">
          <div>
            <h2 className="text-2xl font-black text-white tracking-tight uppercase">{TOKEN_CONFIG.SYMBOL} Token Launch</h2>
            <p className="text-xs text-text-secondary mt-0.5">Official Token Generation Event & DEX Listing</p>
          </div>
        </div>

        {/* Live Countdown Grid */}
        <div className="grid grid-cols-4 gap-2 text-center bg-black/40 border border-white/5 p-3 rounded-2xl relative z-10">
          <div className="flex flex-col">
            <span className="text-xl font-black text-accent-gold font-mono">{String(timeLeft.days).padStart(2, '0')}</span>
            <span className="text-[9px] uppercase tracking-wider text-text-secondary font-semibold">Days</span>
          </div>
          <div className="flex flex-col border-l border-white/5">
            <span className="text-xl font-black text-white font-mono">{String(timeLeft.hours).padStart(2, '0')}</span>
            <span className="text-[9px] uppercase tracking-wider text-text-secondary font-semibold">Hours</span>
          </div>
          <div className="flex flex-col border-l border-white/5">
            <span className="text-xl font-black text-white font-mono">{String(timeLeft.minutes).padStart(2, '0')}</span>
            <span className="text-[9px] uppercase tracking-wider text-text-secondary font-semibold">Mins</span>
          </div>
          <div className="flex flex-col border-l border-white/5">
            <span className="text-xl font-black text-white font-mono">{String(timeLeft.seconds).padStart(2, '0')}</span>
            <span className="text-[9px] uppercase tracking-wider text-text-secondary font-semibold">Secs</span>
          </div>
        </div>

        {/* DEX Partners */}
        <div className="flex items-center justify-between text-[10px] text-text-secondary mt-3 pt-3 border-t border-white/5 relative z-10">
          <span>Target DEX Liquidity:</span>
          <span className="text-white font-bold tracking-wide">STON.fi · DeDust.io</span>
        </div>
      </div>

      {/* Segmented Sub-Tab Switcher */}
      <div className="grid grid-cols-3 bg-[#161a22] p-1.5 rounded-2xl border border-white/5 mx-4 gap-1">
        {[
          { id: 'allocation', label: 'My Allocation', icon: Coins },
          { id: 'roadmap', label: 'Roadmap', icon: Rocket },
          { id: 'tokenomics', label: 'Tokenomics', icon: PieChart },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setActiveSubTab(tab.id as 'allocation' | 'roadmap' | 'tokenomics');
              haptic();
            }}
            className={`py-2 px-2 rounded-xl text-[11px] font-bold tracking-tight transition-all flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeSubTab === tab.id
                ? 'bg-accent-gold text-black shadow-md'
                : 'text-text-secondary hover:text-white active:bg-white/5'
            }`}
          >
            <tab.icon size={13} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

      {/* Sub-Tab 1: MY ALLOCATION CALCULATOR */}
      {activeSubTab === 'allocation' && (
        <div className="flex flex-col gap-4 px-4">
          {/* Main Allocated Value Card */}
          <div className="bg-gradient-to-br from-[#1c212b] via-[#161b24] to-[#0f1218] border border-accent-gold/20 p-5 rounded-3xl relative overflow-hidden shadow-lg">
            <div className="flex justify-between items-start mb-3">
              <div>
                <span className="text-[10px] uppercase font-bold tracking-widest text-accent-gold">Estimated Balance</span>
                <div className="flex items-baseline gap-2 mt-1">
                  <h3 className="text-3xl font-black text-white tracking-tight">{estimatedSatoTokens.toLocaleString()}</h3>
                  <span className="text-accent-gold font-bold text-sm">$SATO</span>
                </div>
              </div>
              <div className="text-right">
                <span className="text-[10px] uppercase font-bold tracking-widest text-emerald-400">Target Value</span>
                <p className="text-xl font-black text-emerald-400 mt-1">~${estimatedUsdVal}</p>
                <span className="text-[9px] text-text-secondary font-mono">@ ${TOKEN_CONFIG.ESTIMATED_LISTING_PRICE_USD} TGE</span>
              </div>
            </div>

            {/* Verification Status Badge */}
            <div className={`p-3 rounded-2xl flex items-center justify-between border ${
              user.isVerified
                ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-300'
                : 'bg-amber-500/10 border-amber-500/20 text-amber-300'
            }`}>
              <div className="flex items-center gap-2">
                <ShieldCheck size={18} />
                <div className="text-left">
                  <p className="text-xs font-bold leading-tight">
                    {user.isVerified ? 'Sybil Verified: 1.5x Booster Applied' : 'Unverified: 0.8x Baseline Rate'}
                  </p>
                  <p className="text-[10px] opacity-80">
                    {user.isVerified
                      ? 'Your account is cleared for full TGE airdrop eligibility.'
                      : 'Complete 0.1 GRAM verification to unlock the +50% bonus.'}
                  </p>
                </div>
              </div>
              {!user.isVerified && (
                <button
                  onClick={onVerifyClick}
                  className="px-3 py-1.5 bg-accent-gold text-black rounded-xl text-[10px] font-black uppercase tracking-wider hover:opacity-90 active:scale-95 shrink-0 ml-2"
                >
                  Verify Now
                </button>
              )}
            </div>
          </div>

          {/* Allocation Breakdown Factors */}
          <div className="bg-card-bg border border-white/5 rounded-2xl p-4 flex flex-col gap-3">
            <h4 className="text-xs font-black uppercase tracking-wider text-white flex items-center justify-between">
              <span>Allocation Factors Breakdown</span>
              <span className="text-[10px] text-text-secondary font-normal font-mono">Transparent Weights</span>
            </h4>

            <div className="flex flex-col divide-y divide-white/5 text-xs">
              <div className="py-2.5 flex justify-between items-center">
                <div className="flex items-center gap-2 text-text-secondary">
                  <Coins size={14} className="text-accent-gold" />
                  <span>Tap & Coin Balance ({Math.floor(user.coins || 0).toLocaleString()})</span>
                </div>
                <span className="font-bold text-white font-mono">+{Math.floor(coinsWeight).toLocaleString()} $SATO</span>
              </div>

              <div className="py-2.5 flex justify-between items-center">
                <div className="flex items-center gap-2 text-text-secondary">
                  <TrendingUp size={14} className="text-accent-blue" />
                  <span>Profit Per Hour (+{pphPerHour.toLocaleString()}/h)</span>
                </div>
                <span className="font-bold text-white font-mono">+{Math.floor(pphWeight).toLocaleString()} $SATO</span>
              </div>

              <div className="py-2.5 flex justify-between items-center">
                <div className="flex items-center gap-2 text-text-secondary">
                  <Rocket size={14} className="text-purple-400" />
                  <span>Referrals ({user.referralCount || 0} miners invited)</span>
                </div>
                <span className="font-bold text-white font-mono">+{referralBonus.toLocaleString()} $SATO</span>
              </div>

              <div className="py-2.5 flex justify-between items-center">
                <div className="flex items-center gap-2 text-text-secondary">
                  <CheckCircle2 size={14} className="text-emerald-400" />
                  <span>Completed Tasks & Streaks</span>
                </div>
                <span className="font-bold text-white font-mono">+{(taskBonus + streakBonus).toLocaleString()} $SATO</span>
              </div>
            </div>
          </div>

          {/* TGE Distribution Notice */}
          <div className="bg-card-bg border border-white/10 rounded-2xl p-4 flex items-start gap-3">
            <div className="w-9 h-9 rounded-xl bg-accent-gold/10 flex items-center justify-center text-accent-gold shrink-0 mt-0.5">
              <Calendar size={18} />
            </div>
            <div className="flex flex-col gap-1">
              <h4 className="text-xs font-bold text-white">TGE Distribution Schedule</h4>
              <p className="text-[11px] text-text-secondary leading-relaxed">
                On-chain $SATO claims open at TGE (Feb 16, 2027) directly to your connected TON wallet. Keep your account verified to lock in the 1.5x booster multiplier.
              </p>
            </div>
          </div>
        </div>
      )}

      {/* Sub-Tab 2: ROADMAP */}
      {activeSubTab === 'roadmap' && (
        <div className="flex flex-col gap-4 px-4">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-black uppercase tracking-wider text-white">Official Launch Roadmap</h3>
            <span className="text-[10px] text-accent-gold font-bold">2027 TGE Cycle</span>
          </div>

          <div className="flex flex-col gap-3 relative">
            {TOKEN_CONFIG.ROADMAP.map((item) => {
              const isDone = item.status === 'completed';
              const isActive = item.status === 'active';
              return (
                <div
                  key={item.phase}
                  className={`p-4 rounded-2xl border transition-all ${
                    isActive
                      ? 'bg-[#1c212b] border-accent-gold shadow-lg shadow-accent-gold/5 ring-1 ring-accent-gold/20'
                      : isDone
                        ? 'bg-card-bg/60 border-white/5 opacity-80'
                        : 'bg-card-bg/30 border-white/5 opacity-60'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <div className={`w-6 h-6 rounded-full flex items-center justify-center text-xs font-black ${
                        isDone ? 'bg-emerald-500 text-black' : isActive ? 'bg-accent-gold text-black' : 'bg-white/10 text-white'
                      }`}>
                        {isDone ? <Check size={12} strokeWidth={4} /> : item.phase}
                      </div>
                      <h4 className="text-xs font-bold text-white">{item.title}</h4>
                    </div>
                    <span className={`text-[10px] font-bold uppercase tracking-wider ${
                      isActive ? 'text-accent-gold font-mono' : 'text-text-secondary'
                    }`}>
                      {item.period}
                    </span>
                  </div>

                  <ul className="grid grid-cols-1 gap-1.5 ml-8 mt-2">
                    {item.items.map((sub, i) => (
                      <li key={i} className="text-[11px] text-text-secondary flex items-center gap-2">
                        <span className={`w-1.5 h-1.5 rounded-full ${isDone ? 'bg-emerald-400' : isActive ? 'bg-accent-gold' : 'bg-white/20'}`} />
                        <span>{sub}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Sub-Tab 3: TOKENOMICS */}
      {activeSubTab === 'tokenomics' && (
        <div className="flex flex-col gap-4 px-4">
          <div className="bg-card-bg border border-white/5 rounded-3xl p-5">
            <div className="text-center mb-5">
              <span className="text-[10px] font-bold tracking-widest text-text-secondary uppercase">Total Fixed Supply</span>
              <h3 className="text-3xl font-black text-white font-mono mt-0.5">10,000,000,000</h3>
              <p className="text-xs text-accent-gold font-bold mt-0.5">{TOKEN_CONFIG.NAME} ({TOKEN_CONFIG.SYMBOL})</p>
            </div>

            {/* Visual Multi-Segment Bar */}
            <div className="w-full h-4 bg-black/60 rounded-full overflow-hidden flex mb-5 border border-white/10">
              {TOKEN_CONFIG.TOKENOMICS.map((item, idx) => (
                <div
                  key={idx}
                  style={{ width: `${item.percentage}%`, backgroundColor: item.color }}
                  className="h-full relative group transition-all"
                  title={`${item.label}: ${item.percentage}%`}
                />
              ))}
            </div>

            {/* Tokenomics Breakdown Cards */}
            <div className="flex flex-col gap-2.5">
              {TOKEN_CONFIG.TOKENOMICS.map((item, idx) => (
                <div key={idx} className="bg-white/5 border border-white/5 p-3 rounded-2xl flex items-center justify-between">
                  <div className="flex items-start gap-2.5">
                    <span
                      className="w-3.5 h-3.5 rounded-lg mt-0.5 shrink-0"
                      style={{ backgroundColor: item.color }}
                    />
                    <div>
                      <h4 className="text-xs font-bold text-white">{item.label}</h4>
                      <p className="text-[10px] text-text-secondary max-w-[200px] leading-tight mt-0.5">{item.desc}</p>
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <span className="text-sm font-black text-white font-mono">{item.percentage}%</span>
                    <p className="text-[10px] text-text-secondary font-mono">{(item.tokens / 1000000000).toFixed(1)}B</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white/5 border border-white/10 rounded-2xl p-4 text-xs text-text-secondary leading-relaxed">
            <p className="font-bold text-white mb-1 flex items-center gap-1.5">
              <ShieldCheck size={14} className="text-emerald-400" /> Transparent Community Fair Launch
            </p>
            No private pre-sale dumps. 60% of all tokens are directly reserved for active Telegram community miners.
          </div>
        </div>
      )}
    </div>
  );
}
