import React, { useState, useEffect, useRef } from 'react';
import { Coins, Users, CheckCircle2, Wallet, Pickaxe, ChevronDown, Copy, Check, LogOut } from 'lucide-react';
import { useTonConnectUI, useTonWallet, toUserFriendlyAddress } from '@tonconnect/ui-react';
import { motion, AnimatePresence } from 'framer-motion';
import { LEVELS } from '../lib/constants';
import { showToast } from './Toast';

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

const WalletButton = () => {
  const [tonConnectUI] = useTonConnectUI();
  const wallet = useTonWallet();
  const [isOpen, setIsOpen] = useState(false);
  const [copied, setCopied] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const friendlyAddress = wallet?.account?.address
    ? toUserFriendlyAddress(wallet.account.address, wallet.account.chain === '-3')
    : '';
  const shortAddress = friendlyAddress
    ? `${friendlyAddress.slice(0, 4)}…${friendlyAddress.slice(-4)}`
    : '';

  useEffect(() => {
    if (!wallet) setIsOpen(false);
  }, [wallet]);

  useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsOpen(false);
    };

    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  const handleCopy = async () => {
    if (!friendlyAddress) return;
    try {
      await navigator.clipboard.writeText(friendlyAddress);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = friendlyAddress;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      try {
        document.execCommand('copy');
      } finally {
        document.body.removeChild(textarea);
      }
    }
    setCopied(true);
    showToast('Wallet address copied!', 'success');
    if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    copyTimerRef.current = setTimeout(() => {
      setCopied(false);
      setIsOpen(false);
    }, 800);
  };

  const handleDisconnect = async () => {
    setIsOpen(false);
    try {
      await tonConnectUI.disconnect();
    } catch {
      showToast('Could not disconnect wallet.', 'error');
    }
  };

  if (!wallet) {
    return (
      <button
        type="button"
        onClick={() => tonConnectUI.openModal()}
        className="h-9 px-3.5 rounded-full bg-accent-blue hover:bg-accent-blue/90 active:scale-95 transition-all text-white text-xs font-bold flex items-center gap-1.5 whitespace-nowrap shrink-0 shadow-md shadow-accent-blue/20"
      >
        <Wallet size={14} />
        <span>Connect Wallet</span>
      </button>
    );
  }

  return (
    <div ref={menuRef} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        aria-haspopup="menu"
        className="h-9 px-3 rounded-full bg-[#1c212b] hover:bg-[#252b36] active:scale-95 transition-all border border-white/10 text-white text-xs font-semibold font-mono flex items-center gap-1.5 whitespace-nowrap shadow-md"
      >
        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
        <span>{shortAddress}</span>
        <ChevronDown
          size={14}
          className={`text-text-secondary transition-transform duration-150 ${isOpen ? 'rotate-180' : ''}`}
        />
      </button>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: -6, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.97 }}
            transition={{ duration: 0.14 }}
            className="absolute right-0 top-[calc(100%+8px)] w-48 bg-[#1c212b] border border-white/10 rounded-2xl shadow-2xl shadow-black/60 p-1.5 z-[60]"
          >
            <button
              type="button"
              role="menuitem"
              onClick={handleCopy}
              className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-xs font-semibold text-white hover:bg-white/10 active:bg-white/15 transition-colors text-left"
            >
              {copied ? (
                <Check size={15} className="text-emerald-400 shrink-0" />
              ) : (
                <Copy size={15} className="text-text-secondary shrink-0" />
              )}
              <span>{copied ? 'Address copied!' : 'Copy address'}</span>
            </button>

            <div className="my-1 border-t border-white/5" />

            <button
              type="button"
              role="menuitem"
              onClick={handleDisconnect}
              className="w-full px-3 py-2.5 rounded-xl flex items-center gap-2.5 text-xs font-semibold text-red-400 hover:bg-red-500/10 active:bg-red-500/20 transition-colors text-left"
            >
              <LogOut size={15} className="shrink-0" />
              <span>Disconnect</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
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
      
      <WalletButton />
    </header>
  );
};
