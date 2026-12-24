'use client';

import React, { useState, useRef, useEffect } from 'react';
import {
  Wifi,
  WifiOff,
  Home,
  LogOut,
  Settings,
  ShieldCheck,
  User,
  Bell,
  BellRing,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  ChevronRight,
  CheckCircle2,
  Lock,
  RefreshCw,
  ClipboardList,
  ClipboardCheck,
  AlertTriangle,
  Clock,
  CloudOff,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import { OperationRequest, UserRole, WarehouseUser, WorkOrder } from '../data/mockData';
import type { NetworkSimulationMode, OutboxItem } from '../lib/networkSync';

interface HeaderProps {
  currentRole: UserRole;
  currentUser?: WarehouseUser | null;
  onLogout?: () => void;
  isOnline: boolean;
  onToggleNetwork: () => void;
  pendingQueueCount: number;
  activeScreen: string;
  onGoHome: () => void;
  pendingRequests?: OperationRequest[];
  onNotificationClick?: (requestId?: string) => void;
  assignedWorkOrders?: WorkOrder[];
  onWorkOrderNotificationClick?: (workOrderId?: string) => void;
  onRefreshNotifications?: () => Promise<void> | void;
  simulationMode?: NetworkSimulationMode;
  onChangeSimulationMode?: (mode: NetworkSimulationMode) => void;
  outboxItems?: OutboxItem[];
  isSyncingOutbox?: boolean;
  isSlowNetwork?: boolean;
  onSyncNow?: () => void;
  onRetryOutboxItem?: (id: string) => void;
  onDiscardOutboxItem?: (id: string) => void;
}

const NOTIFICATION_TYPE_META = {
  STOK_GİRİŞİ: {
    label: 'Stok Girişi',
    icon: ArrowDownLeft,
    badgeClass: 'bg-blue-50 text-blue-700 border-blue-200',
  },
  STOK_ÇIKIŞI: {
    label: 'Stok Çıkışı',
    icon: ArrowUpRight,
    badgeClass: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  TRANSFER: {
    label: 'Transfer',
    icon: ArrowLeftRight,
    badgeClass: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  },
  SAYIM_KONTROLÜ: {
    label: 'Sayım Kontrolü',
    icon: ClipboardCheck,
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-200',
  },
};

export const Header: React.FC<HeaderProps> = ({
  currentRole,
  currentUser,
  onLogout,
  isOnline,
  onToggleNetwork,
  pendingQueueCount,
  activeScreen,
  onGoHome,
  pendingRequests = [],
  onNotificationClick,
  assignedWorkOrders = [],
  onWorkOrderNotificationClick,
  onRefreshNotifications,
  simulationMode = 'NORMAL',
  onChangeSimulationMode,
  outboxItems = [],
  isSyncingOutbox = false,
  isSlowNetwork = false,
  onSyncNow,
  onRetryOutboxItem,
  onDiscardOutboxItem,
}) => {
  const canReviewRequests =
    currentRole === 'Depo Sorumlusu' || currentRole === 'Admin';
  const isWorkerRole = currentRole === 'Depo Çalışanı';
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [isNetworkMenuOpen, setIsNetworkMenuOpen] = useState(false);
  const [isUserNameOpen, setIsUserNameOpen] = useState(false);
  const [isRefreshingNotifs, setIsRefreshingNotifs] = useState(false);
  const notifContainerRef = useRef<HTMLDivElement>(null);
  const networkContainerRef = useRef<HTMLDivElement>(null);
  const roleContainerRef = useRef<HTMLDivElement>(null);

  const pendingCount = pendingRequests.length;
  const activeWorkerOrderCount = assignedWorkOrders.length;
  const conflictCount = outboxItems.filter((item) => item.status === 'FAILED_CONFLICT').length;

  useEffect(() => {
    if (!isNotifOpen && !isNetworkMenuOpen && !isUserNameOpen) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (
        isNotifOpen &&
        notifContainerRef.current &&
        !notifContainerRef.current.contains(event.target as Node)
      ) {
        setIsNotifOpen(false);
      }
      if (
        isNetworkMenuOpen &&
        networkContainerRef.current &&
        !networkContainerRef.current.contains(event.target as Node)
      ) {
        setIsNetworkMenuOpen(false);
      }
      if (
        isUserNameOpen &&
        roleContainerRef.current &&
        !roleContainerRef.current.contains(event.target as Node)
      ) {
        setIsUserNameOpen(false);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setIsNotifOpen(false);
        setIsNetworkMenuOpen(false);
        setIsUserNameOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [isNotifOpen, isNetworkMenuOpen, isUserNameOpen]);

  const handleToggleNotifications = () => {
    const nextOpen = !isNotifOpen;
    setIsNotifOpen(nextOpen);
    if (nextOpen && onRefreshNotifications) {
      Promise.resolve(onRefreshNotifications()).catch(() => {});
    }
  };

  const handleManualRefresh = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!onRefreshNotifications || isRefreshingNotifs) return;
    setIsRefreshingNotifs(true);
    try {
      await onRefreshNotifications();
    } finally {
      setTimeout(() => setIsRefreshingNotifs(false), 300);
    }
  };

  const handleSelectNotification = (requestId?: string) => {
    setIsNotifOpen(false);
    onNotificationClick?.(requestId);
  };

  const handleSelectWorkOrderNotification = (workOrderId?: string) => {
    setIsNotifOpen(false);
    onWorkOrderNotificationClick?.(workOrderId);
  };
  return (
    <header className="sticky top-0 z-30 w-full bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-2xs">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-2 sm:gap-3">
        {/* Left: Brand Identity (Compact on mobile) */}
        <div
          onClick={onGoHome}
          className="flex items-center gap-2 cursor-pointer group shrink-0 select-none"
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src="/logo.png"
            alt="Biorasence Logo"
            className="h-7 sm:h-9 w-auto object-contain transition-transform duration-200 group-hover:scale-[1.03]"
          />
          <div className="h-4 w-px bg-slate-200 hidden md:block" />
          <span className="hidden md:inline-flex text-xs font-semibold px-2.5 py-0.5 rounded-full bg-emerald-50 text-emerald-800 border border-emerald-200/80 tracking-tight">
            WMS Depo Stok Takip Sistemi
          </span>
        </div>

        {/* Right: Navigation, Role Switcher, Network & Catalog */}
        <div className="flex items-center gap-1.5 sm:gap-2.5">
          {activeScreen !== 'HOME' && (
            <button
              onClick={onGoHome}
              aria-label="Ana Ekran"
              className="flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 transition-all cursor-pointer"
            >
              <Home className="w-4 h-4 text-teal-700" />
              <span className="hidden lg:inline">Ana Ekran</span>
            </button>
          )}

          {/* Network Status & Resilience Center */}
          <div ref={networkContainerRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (onChangeSimulationMode) {
                  setIsNetworkMenuOpen((prev) => !prev);
                } else {
                  onToggleNetwork();
                }
              }}
              aria-expanded={isNetworkMenuOpen}
              aria-haspopup="true"
              title={
                !isOnline || simulationMode === 'OFFLINE'
                  ? `Çevrimdışı: Kuyrukta ${pendingQueueCount} işlem var`
                  : conflictCount > 0
                  ? `${conflictCount} senkronizasyon çakışması var`
                  : isSlowNetwork || simulationMode === 'SLOW_SERVER'
                  ? 'Sunucu yanıtı gecikiyor (Yavaş Bağlantı)'
                  : simulationMode === 'DROP_ON_SAVE'
                  ? 'Test Modu: Kayıt Sırasında Bağlantı Kopması Aktif'
                  : pendingQueueCount > 0
                  ? `Kuyrukta ${pendingQueueCount} işlem bekliyor`
                  : 'Çevrimiçi (Bağlantı ve Senkronizasyon Merkezi)'
              }
              className={`flex items-center gap-1.5 px-2 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer ${
                !isOnline || simulationMode === 'OFFLINE'
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : conflictCount > 0
                  ? 'border-rose-300 bg-rose-50 text-rose-800'
                  : isSlowNetwork ||
                    simulationMode === 'SLOW_SERVER' ||
                    simulationMode === 'DROP_ON_SAVE' ||
                    pendingQueueCount > 0
                  ? 'border-amber-300 bg-amber-50 text-amber-800'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-700 hover:bg-emerald-100/70'
              }`}
            >
              {!isOnline || simulationMode === 'OFFLINE' ? (
                <>
                  <WifiOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="hidden sm:inline">Çevrimdışı ({pendingQueueCount})</span>
                  <span className="sm:hidden font-mono text-[10px]">{pendingQueueCount}</span>
                </>
              ) : conflictCount > 0 ? (
                <>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                  <span className="hidden sm:inline">Çakışma ({conflictCount})</span>
                  <span className="sm:hidden font-mono text-[10px]">{conflictCount}</span>
                </>
              ) : isSyncingOutbox ? (
                <>
                  <RefreshCw className="w-3.5 h-3.5 text-amber-600 animate-spin shrink-0" />
                  <span className="hidden sm:inline">Senkronize ({pendingQueueCount})</span>
                  <span className="sm:hidden font-mono text-[10px]">{pendingQueueCount}</span>
                </>
              ) : isSlowNetwork || simulationMode === 'SLOW_SERVER' ? (
                <>
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="hidden sm:inline">
                    Yavaş Ağ{pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''}
                  </span>
                </>
              ) : simulationMode === 'DROP_ON_SAVE' ? (
                <>
                  <CloudOff className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="hidden sm:inline">
                    Kopma Testi{pendingQueueCount > 0 ? ` (${pendingQueueCount})` : ''}
                  </span>
                </>
              ) : pendingQueueCount > 0 ? (
                <>
                  <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                  <span className="hidden sm:inline">Kuyruk ({pendingQueueCount})</span>
                  <span className="sm:hidden font-mono text-[10px]">{pendingQueueCount}</span>
                </>
              ) : (
                <>
                  <Wifi className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span className="hidden sm:inline">Çevrimiçi</span>
                </>
              )}
            </button>

            {isNetworkMenuOpen && onChangeSimulationMode && (
              <div
                role="dialog"
                aria-label="Bağlantı ve Senkronizasyon Merkezi"
                className="absolute right-0 mt-2 w-[min(94vw,24rem)] sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl ring-1 ring-slate-900/5 overflow-hidden z-50"
              >
                <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isOnline && simulationMode !== 'OFFLINE' ? (
                      <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : (
                      <WifiOff className="w-4 h-4 text-amber-600 shrink-0" />
                    )}
                    <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                      Bağlantı &amp; Senkronizasyon
                    </span>
                  </div>
                  <span
                    className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                      !isOnline || simulationMode === 'OFFLINE'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : conflictCount > 0
                        ? 'bg-rose-50 text-rose-700 border-rose-200'
                        : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    }`}
                  >
                    {!isOnline || simulationMode === 'OFFLINE'
                      ? 'Çevrimdışı'
                      : conflictCount > 0
                      ? `${conflictCount} Çakışma`
                      : pendingQueueCount > 0
                      ? `${pendingQueueCount} Bekliyor`
                      : 'Senkronize'}
                  </span>
                </div>

                {/* Ağ Simülasyon Modları */}
                <div className="p-3.5 border-b border-slate-100 space-y-2">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    Ağ Dayanıklılık Test Modu
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'NORMAL', label: 'Normal Bağlantı', desc: 'Canlı Supabase' },
                        { id: 'SLOW_SERVER', label: 'Yavaş Sunucu', desc: '3.2 sn gecikme' },
                        { id: 'DROP_ON_SAVE', label: 'Kayıtta Kopma', desc: '2.4 sn sonra düşer' },
                        { id: 'OFFLINE', label: 'Çevrimdışı Mod', desc: 'Yerel Outbox' },
                      ] as const
                    ).map((modeOpt) => {
                      const isActive = simulationMode === modeOpt.id;
                      return (
                        <button
                          key={modeOpt.id}
                          type="button"
                          onClick={() => onChangeSimulationMode(modeOpt.id)}
                          className={`text-left px-2.5 py-2 rounded-xl border text-xs transition-all cursor-pointer ${
                            isActive
                              ? 'bg-slate-900 text-white border-slate-900 shadow-2xs'
                              : 'bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          <div className="font-bold leading-tight">{modeOpt.label}</div>
                          <div
                            className={`text-[10px] mt-0.5 ${
                              isActive ? 'text-slate-300' : 'text-slate-500'
                            }`}
                          >
                            {modeOpt.desc}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Kalıcı Outbox Kuyruğu */}
                <div className="max-h-56 overflow-y-auto divide-y divide-slate-100">
                  {outboxItems.length === 0 ? (
                    <div className="px-4 py-5 text-center space-y-1">
                      <CheckCircle2 className="w-5 h-5 text-emerald-600 mx-auto" />
                      <p className="text-xs font-bold text-slate-800">
                        Tüm kayıtlar sunucu ile senkronize
                      </p>
                      <p className="text-[11px] text-slate-500">
                        Bağlantı kesilir veya sunucu gecikirse işlemler burada güvenle saklanır.
                      </p>
                    </div>
                  ) : (
                    outboxItems.map((item) => (
                      <div key={item.id} className="px-3.5 py-2.5 space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {item.label}
                            </div>
                            <div className="text-[10px] font-mono text-slate-400">
                              {item.createdAt} • Deneme: {item.attempts}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                              item.status === 'FAILED_CONFLICT'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : item.status === 'SYNCING'
                                ? 'bg-blue-50 text-blue-700 border-blue-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                            }`}
                          >
                            {item.status === 'FAILED_CONFLICT'
                              ? 'Çakışma'
                              : item.status === 'SYNCING'
                              ? 'Gönderiliyor'
                              : 'Bekliyor'}
                          </span>
                        </div>
                        {item.lastError && (
                          <p className="text-[11px] text-rose-700 bg-rose-50 border border-rose-100 rounded-lg px-2 py-1 leading-snug">
                            {item.lastError}
                          </p>
                        )}
                        {item.status === 'FAILED_CONFLICT' && (
                          <div className="flex items-center gap-1.5 pt-0.5">
                            {onRetryOutboxItem && (
                              <button
                                type="button"
                                onClick={() => onRetryOutboxItem(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-slate-900 text-white text-[10px] font-bold hover:bg-slate-800 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Tekrar Dene
                              </button>
                            )}
                            {onDiscardOutboxItem && (
                              <button
                                type="button"
                                onClick={() => onDiscardOutboxItem(item.id)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-bold hover:bg-rose-100 cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                                Kuyruktan Kaldır
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {/* Footer */}
                <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200 flex items-center gap-2">
                  {onSyncNow && (
                    <button
                      type="button"
                      disabled={isSyncingOutbox || outboxItems.length === 0 || !isOnline || simulationMode === 'OFFLINE'}
                      onClick={onSyncNow}
                      className="flex-1 py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isSyncingOutbox ? 'animate-spin' : ''}`} />
                      <span>Şimdi Senkronize Et</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onToggleNetwork}
                    className="py-2 px-3 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold transition-colors cursor-pointer"
                  >
                    {isOnline && simulationMode !== 'OFFLINE' ? 'Çevrimdışı Yap' : 'Çevrimiçi Yap'}
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Active Role & User Name Display */}
          <div ref={roleContainerRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => {
                if (currentUser?.name) {
                  setIsUserNameOpen((prev) => !prev);
                }
              }}
              aria-expanded={currentUser?.name ? isUserNameOpen : undefined}
              title={
                currentUser?.name
                  ? `${currentRole} / ${currentUser.name}`
                  : currentRole
              }
              className={`flex items-center gap-1.5 px-2.5 py-1.5 sm:px-3 sm:py-1.5 rounded-xl text-xs font-semibold border shadow-2xs shrink-0 ${
                currentUser?.name ? 'cursor-pointer sm:cursor-default' : ''
              } ${
                currentRole === 'Admin'
                  ? 'bg-slate-900 text-white border-slate-900'
                  : currentRole === 'Depo Sorumlusu'
                  ? 'bg-amber-50 text-amber-800 border-amber-200'
                  : 'bg-teal-50 text-teal-800 border-teal-200'
              }`}
            >
              {currentRole === 'Admin' ? (
                <Settings className="w-3.5 h-3.5 shrink-0" />
              ) : currentRole === 'Depo Sorumlusu' ? (
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
              ) : (
                <User className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{currentRole}</span>
              {currentUser?.name && (
                <>
                  <span className="hidden sm:inline opacity-50">/</span>
                  <span className="hidden sm:inline font-medium">
                    {currentUser.name}
                  </span>
                </>
              )}
            </button>

            {isUserNameOpen && currentUser?.name && (
              <div className="sm:hidden absolute left-1/2 -translate-x-1/2 top-full z-50 flex flex-col items-center">
                <span
                  aria-hidden="true"
                  className={`w-px h-2.5 ${
                    currentRole === 'Admin'
                      ? 'bg-slate-900'
                      : currentRole === 'Depo Sorumlusu'
                      ? 'bg-amber-300'
                      : 'bg-teal-300'
                  }`}
                />
                <div
                  className={`px-2.5 py-1 rounded-xl text-xs font-medium border shadow-md whitespace-nowrap max-w-[70vw] truncate ${
                    currentRole === 'Admin'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : currentRole === 'Depo Sorumlusu'
                      ? 'bg-amber-50 text-amber-800 border-amber-200'
                      : 'bg-teal-50 text-teal-800 border-teal-200'
                  }`}
                >
                  {currentUser.name}
                </div>
              </div>
            )}
          </div>

          {/* Worker Assigned Work Orders Notification Bell (Depo Çalışanı) */}
          {isWorkerRole && onWorkOrderNotificationClick && (
            <div ref={notifContainerRef} className="relative shrink-0">
              <button
                type="button"
                onClick={handleToggleNotifications}
                aria-label={
                  activeWorkerOrderCount > 0
                    ? `İş Emri Bildirimleri (${activeWorkerOrderCount} aktif görev)`
                    : 'İş Emri Bildirimleri (Aktif görev yok)'
                }
                aria-expanded={isNotifOpen}
                aria-haspopup="true"
                title={
                  activeWorkerOrderCount > 0
                    ? `Size atanmış ${activeWorkerOrderCount} aktif iş emri var`
                    : 'Size atanmış bekleyen iş emri yok'
                }
                className={`relative flex items-center justify-center p-2 rounded-xl border transition-all cursor-pointer ${
                  activeWorkerOrderCount > 0
                    ? isNotifOpen
                      ? 'bg-teal-100 border-teal-400 text-teal-900 shadow-xs'
                      : 'bg-teal-50 hover:bg-teal-100 border-teal-300 text-teal-800'
                    : isNotifOpen
                    ? 'bg-slate-200 border-slate-300 text-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                {activeWorkerOrderCount > 0 ? (
                  <BellRing className="w-4 h-4 shrink-0" />
                ) : (
                  <Bell className="w-4 h-4 shrink-0" />
                )}

                {activeWorkerOrderCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold leading-none flex items-center justify-center ring-2 ring-white shadow-xs tabular-nums">
                    {activeWorkerOrderCount > 99 ? '99+' : activeWorkerOrderCount}
                  </span>
                )}
              </button>

              {isNotifOpen && (
                <div
                  role="dialog"
                  aria-label="Atanan İş Emirleri Bildirimleri"
                  className="absolute right-0 mt-2 w-[min(92vw,23rem)] sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl ring-1 ring-slate-900/5 overflow-hidden z-50"
                >
                  <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <ClipboardList
                        className={`w-4 h-4 shrink-0 ${
                          activeWorkerOrderCount > 0 ? 'text-teal-700' : 'text-slate-500'
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        Bana Atanan İş Emirleri
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border tabular-nums ${
                          activeWorkerOrderCount > 0
                            ? 'bg-teal-50 text-teal-800 border-teal-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {activeWorkerOrderCount > 0
                          ? `${activeWorkerOrderCount} Aktif`
                          : 'Tamamlandı'}
                      </span>
                      {onRefreshNotifications && (
                        <button
                          type="button"
                          onClick={handleManualRefresh}
                          title="İş Emirlerini Yenile"
                          aria-label="İş Emirlerini Yenile"
                          className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition-colors cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              isRefreshingNotifs ? 'animate-spin' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
                    {activeWorkerOrderCount === 0 ? (
                      <div className="px-5 py-8 text-center space-y-2">
                        <div className="w-10 h-10 mx-auto rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                          <CheckCircle2 className="w-5 h-5" />
                        </div>
                        <p className="text-xs sm:text-sm font-bold text-slate-800">
                          Bekleyen iş emriniz bulunmuyor
                        </p>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          Depo Sorumlusu tarafından size yeni bir saha görevi atandığında burada listelenecektir.
                        </p>
                      </div>
                    ) : (
                      assignedWorkOrders.map((wo, index) => {
                        const typeMeta = NOTIFICATION_TYPE_META[wo.type];
                        const TypeIcon = typeMeta.icon;
                        const isUrgent = wo.priority === 'ACİL';

                        return (
                          <button
                            key={wo.id}
                            type="button"
                            onClick={() => handleSelectWorkOrderNotification(wo.id)}
                            className="w-full text-left px-3.5 py-3 hover:bg-teal-50/50 active:bg-teal-50 transition-colors flex items-start gap-3 group cursor-pointer"
                          >
                            <span
                              className={`mt-0.5 w-6 h-6 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 border tabular-nums ${
                                isUrgent
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : 'bg-teal-100 text-teal-900 border-teal-300'
                              }`}
                            >
                              {index + 1}
                            </span>

                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${typeMeta.badgeClass}`}
                                >
                                  <TypeIcon className="w-3 h-3" />
                                  {typeMeta.label}
                                </span>
                                <span className="font-mono text-[10px] font-semibold text-slate-500">
                                  {wo.id}
                                </span>
                                {isUrgent && (
                                  <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                                    <AlertTriangle className="w-2.5 h-2.5" />
                                    Acil
                                  </span>
                                )}
                              </div>

                              <div className="text-xs font-bold text-slate-900 group-hover:text-teal-800 transition-colors truncate">
                                {wo.productName}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                <span className="font-mono font-bold text-teal-700 tabular-nums">
                                  {wo.amount} Koli
                                </span>
                                <span className="text-slate-300">•</span>
                                <span className="truncate font-medium">
                                  Sorumlu: {wo.assignedByName}
                                </span>
                              </div>

                              <div className="text-[10px] font-mono text-slate-400">
                                {wo.sourceShelf} -&gt; {wo.targetShelf}
                              </div>
                            </div>

                            <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
                          </button>
                        );
                      })
                    )}
                  </div>

                  <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => handleSelectWorkOrderNotification()}
                      className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Tüm İş Emirlerime Git</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Approval Requests Notification Bell (Immediately left of Logout) */}
          {canReviewRequests && onNotificationClick && (
            <div ref={notifContainerRef} className="relative shrink-0">
              <button
                type="button"
                onClick={handleToggleNotifications}
                aria-label={
                  pendingCount > 0
                    ? `Onay Bildirimleri (${pendingCount} bekleyen talep)`
                    : 'Onay Bildirimleri (Bekleyen talep yok)'
                }
                aria-expanded={isNotifOpen}
                aria-haspopup="true"
                title={
                  pendingCount > 0
                    ? `${pendingCount} adet onay bekleyen talep var`
                    : 'Bekleyen onay talebi yok'
                }
                className={`relative flex items-center justify-center p-2 rounded-xl border transition-all cursor-pointer ${
                  pendingCount > 0
                    ? isNotifOpen
                      ? 'bg-amber-100 border-amber-400 text-amber-900 shadow-xs'
                      : 'bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-800'
                    : isNotifOpen
                    ? 'bg-slate-200 border-slate-300 text-slate-900'
                    : 'bg-slate-50 hover:bg-slate-100 border-slate-200 text-slate-600 hover:text-slate-900'
                }`}
              >
                {pendingCount > 0 ? (
                  <BellRing className="w-4 h-4 shrink-0" />
                ) : (
                  <Bell className="w-4 h-4 shrink-0" />
                )}

                {pendingCount > 0 && (
                  <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-600 text-white text-[10px] font-mono font-bold leading-none flex items-center justify-center ring-2 ring-white shadow-xs">
                    {pendingCount > 99 ? '99+' : pendingCount}
                  </span>
                )}
              </button>

              {isNotifOpen && (
                <div
                  role="dialog"
                  aria-label="Onay Talebi Bildirimleri"
                  className="absolute right-0 mt-2 w-[min(92vw,23rem)] sm:w-96 bg-white rounded-2xl border border-slate-200 shadow-xl ring-1 ring-slate-900/5 overflow-hidden z-50"
                >
                  {/* Popover Header */}
                  <div className="px-4 py-3 bg-slate-50/90 border-b border-slate-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <BellRing
                        className={`w-4 h-4 shrink-0 ${
                          pendingCount > 0 ? 'text-amber-700' : 'text-slate-500'
                        }`}
                      />
                      <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                        Onay Talebi Bildirimleri
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`text-[11px] font-mono font-bold px-2 py-0.5 rounded-full border ${
                          pendingCount > 0
                            ? 'bg-rose-50 text-rose-700 border-rose-200'
                            : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        }`}
                      >
                        {pendingCount > 0 ? `${pendingCount} Bekleyen` : 'Güncel'}
                      </span>
                      {onRefreshNotifications && (
                        <button
                          type="button"
                          onClick={handleManualRefresh}
                          title="Bildirimleri Yenile"
                          aria-label="Bildirimleri Yenile"
                          className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 transition-colors cursor-pointer"
                        >
                          <RefreshCw
                            className={`w-3.5 h-3.5 ${
                              isRefreshingNotifs ? 'animate-spin' : ''
                            }`}
                          />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Popover List */}
                  <div className="max-h-[60vh] overflow-y-auto divide-y divide-slate-100">
                    {pendingCount === 0 ? (
                      <div className="px-5 py-8 text-center space-y-2">
                        <div className="w-10 h-10 mx-auto rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-center text-emerald-600">
                          <CheckCircle2 className="w-5 h-5" />
                        </div>
                        <p className="text-xs sm:text-sm font-bold text-slate-800">
                          Bekleyen onay talebi yok
                        </p>
                        <p className="text-[11px] text-slate-500 leading-relaxed">
                          Tüm gelen personel talepleri sonuçlandırıldı. Yeni bir istek geldiğinde burada sıralanacaktır.
                        </p>
                      </div>
                    ) : (
                      pendingRequests.map((req, index) => {
                        const typeMeta = NOTIFICATION_TYPE_META[req.type];
                        const TypeIcon = typeMeta.icon;
                        const isExitLock = req.type === 'STOK_ÇIKIŞI';

                        return (
                          <button
                            key={req.id}
                            type="button"
                            onClick={() => handleSelectNotification(req.id)}
                            className="w-full text-left px-3.5 py-3 hover:bg-amber-50/60 active:bg-amber-50 transition-colors flex items-start gap-3 group cursor-pointer"
                          >
                            {/* Sequential Notification Number (1, 2, 3...) */}
                            <span
                              className={`mt-0.5 w-6 h-6 rounded-full font-mono text-xs font-bold flex items-center justify-center shrink-0 border ${
                                isExitLock
                                  ? 'bg-rose-100 text-rose-800 border-rose-300'
                                  : 'bg-amber-100 text-amber-900 border-amber-300'
                              }`}
                            >
                              {index + 1}
                            </span>

                            {/* Notification Content */}
                            <div className="flex-1 min-w-0 space-y-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[10px] font-bold border ${typeMeta.badgeClass}`}
                                >
                                  <TypeIcon className="w-3 h-3" />
                                  {typeMeta.label}
                                </span>
                                <span className="font-mono text-[10px] font-semibold text-slate-500">
                                  {req.id}
                                </span>
                                {isExitLock && (
                                  <span
                                    title="Ürün çıkış kilidinde"
                                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-200"
                                  >
                                    <Lock className="w-2.5 h-2.5" />
                                    Kilitli
                                  </span>
                                )}
                              </div>

                              <div className="text-xs font-bold text-slate-900 group-hover:text-teal-800 transition-colors truncate">
                                {req.productName}
                              </div>

                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-slate-600">
                                <span className="font-mono font-bold text-teal-700">
                                  {req.amount} Koli
                                </span>
                                <span className="text-slate-300">•</span>
                                <span className="truncate font-medium">
                                  {req.requestedByName}
                                </span>
                              </div>

                              <div className="text-[10px] font-mono text-slate-400">
                                {req.createdAt} • {req.sourceShelf} → {req.targetShelf}
                              </div>
                            </div>

                            <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-teal-700 group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
                          </button>
                        );
                      })
                    )}
                  </div>

                  {/* Popover Footer */}
                  <div className="px-3.5 py-2.5 bg-slate-50 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => handleSelectNotification()}
                      className="w-full py-2 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <span>Onay Talepleri Alanına Git</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* User Info & Logout Button */}
          {onLogout && (
            <button
              type="button"
              onClick={onLogout}
              aria-label="Oturumu Kapat"
              title="Oturumu Kapat"
              className="flex items-center gap-1 px-2.5 py-1.5 sm:px-3 sm:py-2 rounded-xl text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 transition-all cursor-pointer shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Çıkış</span>
            </button>
          )}
        </div>
      </div>
    </header>
  );
};
