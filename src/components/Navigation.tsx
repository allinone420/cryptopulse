import React, { useState } from 'react';
import { Coins, Zap, Trophy, Users, CheckCircle2, Wallet, RefreshCw, Settings, Pickaxe } from 'lucide-react';
import { TonConnectButton } from '@tonconnect/ui-react';
import { motion, AnimatePresence } from 'framer-motion';
import { LEVELS } from '../lib/constants';

interface TabProps {
  active: string;
  setActive: (t: string) => void;
}

export const Navigation = ({ active, setActive }: TabProps) => {
  const tabs = [
    { id: 'home', icon: Coins, label: 'Exchange' },
    { id: 'mine', icon: Pickaxe, label: 'Mine' },
    { id: 'friends', icon: Users, label: 'Friends' },
    { id: 'tasks', icon: CheckCircle2, label: 'Earn' },
    { id: 'airdrop', icon: Wallet, label: 'Airdrop' },
  ];

  return (
    <nav className="fixed bottom-0 left-0 right-0 max-w-md mx-auto bg-card-bg/95 backdrop-blur-md border-t border-white/5 px-2 pt-2.5 pb-[max(0.75rem,env(safe-area-inset-bottom))] flex justify-around items-center z-50">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          onClick={() => setActive(tab.id)}
          className={`flex flex-col items-center gap-1 transition-colors ${
            active === tab.id ? 'text-text-primary' : 'text-text-secondary hover:text-gray-400'
          }`}
        >
          <div className={`w-8 h-8 rounded-lg flex items-center justify-center mb-0.5 transition-colors ${active === tab.id ? 'bg-accent-gold text-black' : 'bg-[#363d4a]'}`}>
            <tab.icon size={18} />
          </div>
          <span className="text-[10px] font-medium tracking-wider uppercase">{tab.label}</span>
        </button>
      ))}
    </nav>
  );
};

export const Header = ({ user }: { user: any; syncing: boolean; setUser: React.Dispatch<React.SetStateAction<any>> }) => {
  const currentLevelInfo = LEVELS.find(l => l.level === (user?.level || 1)) || LEVELS[0];
  
  return (
    <header className="fixed top-0 left-0 right-0 max-w-md mx-auto h-[calc(64px+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] px-5 flex justify-between items-center bg-bg-main/95 backdrop-blur-md border-b border-white/5 z-50">
      <div className="flex items-center gap-2.5 min-w-0">
        <div className="w-9 h-9 rounded-[10px] bg-accent-blue flex items-center justify-center font-bold text-white text-sm shrink-0">
          {user?.username?.[0]?.toUpperCase() || 'P'}
        </div>
        <div className="min-w-0">
          <strong className="text-sm block leading-tight truncate">{user?.username || '@player'}</strong>
          <span className="text-xs text-text-secondary block truncate">{currentLevelInfo.name} — Lvl {user?.level || 1}</span>
        </div>
      </div>
      
      <div className="flex items-center gap-2 shrink-0">
        <TonConnectButton />
      </div>
    </header>
  );
};
