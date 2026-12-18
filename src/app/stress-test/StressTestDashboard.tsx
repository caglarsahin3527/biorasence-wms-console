'use client';

import React, { useState, useEffect, useRef, useMemo } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeft,
  CheckCircle2,
  Database,
  Download,
  FileText,
  Gauge,
  Layers,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Square,
  Trash2,
  XCircle,
  Zap,
  Info,
} from 'lucide-react';
import { WarehouseUser } from '@/data/mockData';
import {
  buildCsvReport,
  buildMarkdownReport,
  cleanupSimProducts,
  listExistingSimProducts,
  runStressTest,
} from './engine';
import {
  StressTestConfig,
  StressTestMetrics,
  StressTestPresetId,
  TestLogEntry,
} from './types';

interface StressTestDashboardProps {
  adminUser: WarehouseUser;
}

const PRESETS: Record<
  StressTestPresetId,
  { label: string; description: string; normal: number; bad: number; concurrency: number }
> = {
  quick: {
    label: 'Hızlı Kontrol',
    description: '10 Normal + 4 Kötü Durum + 1 Eşzamanlılık',
    normal: 10,
    bad: 4,
    concurrency: 1,
  },
  presentation: {
    label: 'Sunum Paketi (Önerilen)',
    description: '20 Normal + 6 Kötü Durum + 2 Eşzamanlılık',
    normal: 20,
    bad: 6,
    concurrency: 2,
  },
  heavy: {
    label: 'Yoğun Yük Testi',
    description: '45 Normal + 6 Kötü Durum + 3 Eşzamanlılık',
    normal: 45,
    bad: 6,
    concurrency: 3,
  },
};

const INITIAL_METRICS: StressTestMetrics = {
  status: 'idle',
  totalStepsPlanned: 0,
  completedSteps: 0,
  normalTotal: 0,
  normalPassed: 0,
  normalFailed: 0,
  badCaseTotal: 0,
  badCaseBlocked: 0,
  badCaseBypassed: 0,
  concurrencyTotal: 0,
  concurrencyPassed: 0,
  concurrencyFailed: 0,
  expectedStock: null,
  actualStock: null,
  reconciliationMatch: null,
  avgLatencyMs: 0,
  p95LatencyMs: 0,
  totalDurationMs: 0,
  startedAt: null,
  finishedAt: null,
};

type LogFilter = 'ALL' | 'NORMAL' | 'BAD_CASE' | 'CONCURRENCY' | 'FAILED';

export const StressTestDashboard: React.FC<StressTestDashboardProps> = ({
  adminUser,
}) => {
  const [preset, setPreset] = useState<StressTestPresetId>('presentation');
  const [config, setConfig] = useState<StressTestConfig>({
    normalCount: PRESETS.presentation.normal,
    badCaseCount: PRESETS.presentation.bad,
    concurrencyCount: PRESETS.presentation.concurrency,
    speed: 'presentation',
    writeTransactions: false,
  });

  const [metrics, setMetrics] = useState<StressTestMetrics>(INITIAL_METRICS);
  const [logs, setLogs] = useState<TestLogEntry[]>([]);
  const [logFilter, setLogFilter] = useState<LogFilter>('ALL');
  const [simCount, setSimCount] = useState<number>(0);
  const [cleanupNotice, setCleanupNotice] = useState<string | null>(null);
  const [isCleaning, setIsCleaning] = useState(false);

  const abortRef = useRef<AbortController | null>(null);

  const refreshSimCount = async () => {
    const res = await listExistingSimProducts();
    setSimCount(res.count);
  };

  useEffect(() => {
    refreshSimCount();
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  const handleSelectPreset = (id: StressTestPresetId) => {
    if (metrics.status === 'running') return;
    setPreset(id);
    setConfig((prev) => ({
      ...prev,
      normalCount: PRESETS[id].normal,
      badCaseCount: PRESETS[id].bad,
      concurrencyCount: PRESETS[id].concurrency,
    }));
  };

  const handleStart = async () => {
    if (metrics.status === 'running') return;
    setCleanupNotice(null);
    setLogs([]);

    const controller = new AbortController();
    abortRef.current = controller;

    const planned =
      1 + config.normalCount + config.badCaseCount + config.concurrencyCount + 1;
    setMetrics({
      ...INITIAL_METRICS,
      status: 'running',
      totalStepsPlanned: planned,
      normalTotal: config.normalCount,
      badCaseTotal: config.badCaseCount,
      concurrencyTotal: config.concurrencyCount,
      startedAt: new Date().toISOString(),
    });

    const finalMetrics = await runStressTest(
      config,
      adminUser,
      {
        onProgress: (entry, latestMetrics) => {
          setLogs((prev) => [entry, ...prev]);
          setMetrics(latestMetrics);
        },
      },
      controller.signal
    );

    setMetrics(finalMetrics);
    abortRef.current = null;
    await refreshSimCount();
  };

  const handleStop = () => {
    abortRef.current?.abort();
  };

  const handleCleanup = async () => {
    if (metrics.status === 'running' || isCleaning) return;
    setIsCleaning(true);
    setCleanupNotice(null);
    const res = await cleanupSimProducts();
    setIsCleaning(false);
    await refreshSimCount();

    if (res.error) {
      setCleanupNotice(`Temizleme hatası: ${res.error}`);
    } else if (res.deletedCount === 0) {
      setCleanupNotice('Temizlenecek SIM-TEST ürünü bulunamadı.');
    } else {
      setCleanupNotice(
        `${res.deletedCount} adet SIM-TEST ürünü ve bağlı stok partileri (CASCADE) temizlendi. Kalan: ${res.remainingCount}`
      );
    }
  };

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleDownloadMarkdown = () => {
    const md = buildMarkdownReport(metrics, [...logs].reverse(), config, adminUser);
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadFile(md, `biorasence-stres-testi-${stamp}.md`, 'text/markdown;charset=utf-8');
  };

  const handleDownloadCsv = () => {
    const csv = buildCsvReport([...logs].reverse());
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
    downloadFile(csv, `biorasence-stres-testi-${stamp}.csv`, 'text/csv;charset=utf-8');
  };

  const filteredLogs = useMemo(() => {
    return logs.filter((item) => {
      if (logFilter === 'ALL') return true;
      if (logFilter === 'FAILED') return !item.passed;
      return item.category === logFilter;
    });
  }, [logs, logFilter]);

  const progressPercent =
    metrics.totalStepsPlanned > 0
      ? Math.min(100, Math.round((metrics.completedSteps / metrics.totalStepsPlanned) * 100))
      : 0;

  const normalRate =
    metrics.normalTotal > 0 && (metrics.normalPassed + metrics.normalFailed) > 0
      ? (
          (metrics.normalPassed / (metrics.normalPassed + metrics.normalFailed)) *
          100
        ).toFixed(1)
      : '—';

  const badCaseRate =
    metrics.badCaseTotal > 0 && (metrics.badCaseBlocked + metrics.badCaseBypassed) > 0
      ? (
          (metrics.badCaseBlocked /
            (metrics.badCaseBlocked + metrics.badCaseBypassed)) *
          100
        ).toFixed(1)
      : '—';

  const isRunning = metrics.status === 'running';

  return (
    <div className="min-h-screen bg-[#F3F6F8] text-slate-900 pb-12">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 w-full bg-white/95 backdrop-blur-md border-b border-slate-200 shadow-2xs">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-14 sm:h-16 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Biorasence Logo"
              className="h-7 sm:h-9 w-auto object-contain shrink-0"
            />
            <div className="h-4 w-px bg-slate-200 hidden sm:block" />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs sm:text-sm font-bold text-slate-900 truncate">
                  Canlı Stres Testi &amp; Doğrulama Modülü
                </span>
                <span className="hidden md:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-900 text-white">
                  Admin İzole Modül
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-xl text-xs font-semibold bg-slate-900 text-white">
              {adminUser.name} ({adminUser.employeeCode})
            </span>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold text-slate-700 hover:text-slate-900 bg-slate-100 hover:bg-slate-200/80 border border-slate-200 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5 text-teal-700" />
              <span>Ana Uygulamaya Dön</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-3 sm:px-6 pt-6 space-y-5">
        {/* Control Panel */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 space-y-4">
          <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
            <div>
              <h1 className="text-base sm:text-lg font-bold text-slate-900 flex items-center gap-2">
                <Activity className="w-5 h-5 text-teal-700" />
                Sistem Başarı Ölçütü ve Dayanıklılık Simülasyonu
              </h1>
              <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
                Gerçek Supabase RLS ve PostgreSQL kısıtları altında izole{' '}
                <code className="font-mono text-xs bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                  SIM-TEST-*
                </code>{' '}
                ürünüyle uçtan uca doğrulama koşar.
              </p>
            </div>

            {/* Action Buttons */}
            <div className="flex flex-wrap items-center gap-2">
              {!isRunning ? (
                <button
                  type="button"
                  onClick={handleStart}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-teal-700 hover:bg-teal-800 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <Play className="w-4 h-4" />
                  <span>Testi Başlat</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleStop}
                  className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs sm:text-sm font-bold bg-rose-600 hover:bg-rose-700 text-white shadow-xs transition-colors cursor-pointer"
                >
                  <Square className="w-4 h-4" />
                  <span>Durdur</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleCleanup}
                disabled={isRunning || isCleaning}
                className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                <span>
                  SIM-TEST Ürünlerini Temizle ({simCount})
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadMarkdown}
                disabled={logs.length === 0 || isRunning}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <FileText className="w-3.5 h-3.5 text-teal-700" />
                <span>Markdown Rapor</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadCsv}
                disabled={logs.length === 0 || isRunning}
                className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl text-xs font-semibold bg-white hover:bg-slate-50 text-slate-700 border border-slate-200 disabled:opacity-50 transition-colors cursor-pointer"
              >
                <Download className="w-3.5 h-3.5 text-slate-600" />
                <span>CSV</span>
              </button>
            </div>
          </div>

          {/* Preset & Options Row */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-3 pt-3 border-t border-slate-100">
            {/* Presets */}
            <div className="lg:col-span-6 grid grid-cols-1 sm:grid-cols-3 gap-2">
              {(Object.keys(PRESETS) as StressTestPresetId[]).map((key) => {
                const item = PRESETS[key];
                const active = preset === key;
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={isRunning}
                    onClick={() => handleSelectPreset(key)}
                    className={`text-left p-2.5 rounded-xl border transition-all cursor-pointer disabled:opacity-60 ${
                      active
                        ? 'bg-teal-50 border-teal-400 ring-1 ring-teal-300'
                        : 'bg-slate-50/70 hover:bg-slate-100 border-slate-200'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">{item.label}</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">{item.description}</div>
                  </button>
                );
              })}
            </div>

            {/* Speed Mode */}
            <div className="lg:col-span-3 flex flex-col justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-[11px] font-semibold text-slate-600 uppercase tracking-wider">
                Akış Hızı
              </span>
              <div className="grid grid-cols-2 gap-1.5 mt-1.5">
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setConfig((p) => ({ ...p, speed: 'presentation' }))}
                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    config.speed === 'presentation'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Sunum (180ms)
                </button>
                <button
                  type="button"
                  disabled={isRunning}
                  onClick={() => setConfig((p) => ({ ...p, speed: 'fast' }))}
                  className={`py-1.5 px-2 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    config.speed === 'fast'
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  Yüksek Hız
                </button>
              </div>
            </div>

            {/* Write Transactions Toggle */}
            <div className="lg:col-span-3 flex flex-col justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <label className="flex items-start justify-between gap-2 cursor-pointer">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Hareket geçmişine (transactions) yaz
                  </div>
                  <div className="text-[10px] text-slate-500 leading-snug mt-0.5 flex items-start gap-1">
                    <Info className="w-3 h-3 shrink-0 mt-0.5 text-amber-600" />
                    <span>
                      RLS gereği <code className="font-mono">transactions</code> silinemez (kalıcı denetim izi).
                    </span>
                  </div>
                </div>
                <input
                  type="checkbox"
                  disabled={isRunning}
                  checked={config.writeTransactions}
                  onChange={(e) =>
                    setConfig((p) => ({ ...p, writeTransactions: e.target.checked }))
                  }
                  className="mt-0.5 h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600 cursor-pointer"
                />
              </label>
            </div>
          </div>

          {cleanupNotice && (
            <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs font-medium text-slate-700 flex items-center justify-between gap-2">
              <span>{cleanupNotice}</span>
              <button
                type="button"
                onClick={() => setCleanupNotice(null)}
                className="text-slate-400 hover:text-slate-700 text-xs font-bold cursor-pointer"
              >
                Kapat
              </button>
            </div>
          )}

          {metrics.errorMessage && (
            <div className="px-3.5 py-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
              Test Çalışma Hatası: {metrics.errorMessage}
            </div>
          )}
        </section>

        {/* 4 Live KPI Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {/* Card 1: Progress */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">İlerleme</span>
              <Layers className="w-4 h-4 text-teal-700" />
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-mono font-bold tabular-nums text-slate-900">
                {metrics.completedSteps} / {metrics.totalStepsPlanned || '—'}
              </span>
              <span className="text-xs font-mono font-bold text-teal-700 tabular-nums">
                %{progressPercent}
              </span>
            </div>
            <div className="mt-2.5 h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-teal-700 transition-all duration-200"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Card 2: Normal Success Rate */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                Normal İşlem Başarısı
              </span>
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-mono font-bold tabular-nums text-emerald-700">
                {normalRate === '—' ? '—' : `%${normalRate}`}
              </span>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {metrics.normalPassed} / {metrics.normalTotal}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              Hatalı işlem: <span className="font-mono font-bold text-rose-600">{metrics.normalFailed}</span>
            </div>
          </div>

          {/* Card 3: Bad Case / RLS Blocking */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                Kötü Durum &amp; RLS Engelleme
              </span>
              <ShieldCheck className="w-4 h-4 text-emerald-600" />
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-mono font-bold tabular-nums text-emerald-700">
                {badCaseRate === '—' ? '—' : `%${badCaseRate}`}
              </span>
              <span className="text-xs font-mono text-slate-500 tabular-nums">
                {metrics.badCaseBlocked} / {metrics.badCaseTotal}
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              Atlatılan kural: <span className="font-mono font-bold text-rose-600">{metrics.badCaseBypassed}</span>
            </div>
          </div>

          {/* Card 4: Latency */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-slate-500">
                Yanıt Süresi (Ortalama / p95)
              </span>
              <Gauge className="w-4 h-4 text-slate-700" />
            </div>
            <div className="mt-2 flex items-baseline justify-between">
              <span className="text-2xl font-mono font-bold tabular-nums text-slate-900">
                {metrics.avgLatencyMs} <span className="text-xs font-normal text-slate-500">ms</span>
              </span>
              <span className="text-xs font-mono text-slate-600 tabular-nums">
                p95: {metrics.p95LatencyMs} ms
              </span>
            </div>
            <div className="mt-2 text-[11px] text-slate-500">
              Toplam süre:{' '}
              <span className="font-mono font-semibold text-slate-700 tabular-nums">
                {(metrics.totalDurationMs / 1000).toFixed(2)} sn
              </span>
            </div>
          </div>
        </section>

        {/* Reconciliation & Concurrency Summary */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
          {/* Reconciliation Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Database className="w-4 h-4 text-teal-700" />
                <h2 className="text-sm font-bold text-slate-900">
                  Canlı Stok Mutabakatı (Veri Tutarlılığı)
                </h2>
              </div>
              {metrics.reconciliationMatch === true && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  %100 Doğrulandı
                </span>
              )}
              {metrics.reconciliationMatch === false && (
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-bold bg-rose-50 text-rose-700 border border-rose-200">
                  <XCircle className="w-3.5 h-3.5" />
                  Sapma Tespit Edildi
                </span>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2.5 text-center">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Bot Beklenen Stok</div>
                <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
                  {metrics.expectedStock ?? '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Supabase Gerçek Stok</div>
                <div className="text-lg font-mono font-bold tabular-nums text-slate-900 mt-1">
                  {metrics.actualStock ?? '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[11px] text-slate-500">Sapma (Fark)</div>
                <div
                  className={`text-lg font-mono font-bold tabular-nums mt-1 ${
                    metrics.actualStock === null || metrics.expectedStock === null
                      ? 'text-slate-400'
                      : metrics.actualStock - metrics.expectedStock === 0
                      ? 'text-emerald-700'
                      : 'text-rose-600'
                  }`}
                >
                  {metrics.actualStock !== null && metrics.expectedStock !== null
                    ? metrics.actualStock - metrics.expectedStock
                    : '—'}
                </div>
              </div>
            </div>
          </div>

          {/* Concurrency Summary Card */}
          <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-4 sm:p-5 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <Zap className="w-4 h-4 text-amber-600" />
                <h2 className="text-sm font-bold text-slate-900">
                  Eşzamanlılık (Race Condition) Kontrolü
                </h2>
              </div>
              <span className="text-xs font-mono font-bold text-slate-700 tabular-nums">
                {metrics.concurrencyPassed} / {metrics.concurrencyTotal} Tur Başarılı
              </span>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Her turda <code className="font-mono bg-slate-100 px-1 rounded">Promise.all</code>{' '}
              ile aynı milisaniyede 2 paralel iyimser kilitli çıkış isteği gönderilir. Yalnızca
              1 işlemin geçip diğerinin engellenmesiyle çift düşüm ve negatif stok oluşmadığı
              kanıtlanır.
            </p>
            <div className="mt-3 flex items-center gap-2 text-xs font-medium text-slate-500">
              {isRunning ? (
                <span className="inline-flex items-center gap-1.5 text-teal-700 font-semibold">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                  Simülasyon canlı akıyor...
                </span>
              ) : (
                <span>
                  Durum:{' '}
                  <strong className="text-slate-800 uppercase">{metrics.status}</strong>
                </span>
              )}
            </div>
          </div>
        </section>

        {/* Live Feed */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="px-4 sm:px-5 py-3.5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <div className="flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 text-teal-700" />
              <h2 className="text-sm font-bold text-slate-900">
                Canlı İşlem ve Doğrulama Akışı ({filteredLogs.length})
              </h2>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'ALL', label: 'Tümü' },
                  { id: 'NORMAL', label: 'Normal' },
                  { id: 'BAD_CASE', label: 'Kötü Durum' },
                  { id: 'CONCURRENCY', label: 'Eşzamanlılık' },
                  { id: 'FAILED', label: 'Başarısız' },
                ] as { id: LogFilter; label: string }[]
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setLogFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold border transition-colors cursor-pointer ${
                    logFilter === tab.id
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto">
            {filteredLogs.length === 0 ? (
              <div className="px-6 py-12 text-center text-xs sm:text-sm text-slate-500">
                Henüz kayıt yok. Canlı doğrulamayı başlatmak için{' '}
                <strong className="text-slate-800">Testi Başlat</strong> butonuna tıklayın.
              </div>
            ) : (
              filteredLogs.map((log) => (
                <div
                  key={log.id}
                  className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 hover:bg-slate-50/70 transition-colors"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <div className="mt-0.5 shrink-0">
                      {log.passed ? (
                        log.category === 'BAD_CASE' ? (
                          <ShieldCheck className="w-4 h-4 text-emerald-600" />
                        ) : (
                          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                        )
                      ) : (
                        <XCircle className="w-4 h-4 text-rose-600" />
                      )}
                    </div>

                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-mono text-[11px] font-bold text-slate-400 tabular-nums">
                          #{String(log.stepNumber).padStart(2, '0')}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold border ${
                            log.category === 'BAD_CASE'
                              ? 'bg-amber-50 text-amber-800 border-amber-200'
                              : log.category === 'CONCURRENCY'
                              ? 'bg-indigo-50 text-indigo-700 border-indigo-200'
                              : log.category === 'RECONCILIATION'
                              ? 'bg-teal-50 text-teal-800 border-teal-200'
                              : 'bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                        >
                          {log.category}
                        </span>
                        <span className="text-xs sm:text-sm font-bold text-slate-900">
                          {log.title}
                        </span>
                      </div>

                      <p className="text-xs text-slate-600">{log.detail}</p>
                      <p className="text-[11px] font-mono text-slate-500 break-all">
                        Sonuç:{' '}
                        <span
                          className={
                            log.passed ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-semibold'
                          }
                        >
                          {log.actualOutcome}
                        </span>
                      </p>
                    </div>
                  </div>

                  <div className="flex sm:flex-col items-center sm:items-end justify-between gap-1 shrink-0 pl-7 sm:pl-0">
                    <span className="text-[11px] font-mono font-bold text-slate-700 tabular-nums">
                      {log.durationMs} ms
                    </span>
                    <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                      {log.timestamp}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </main>
    </div>
  );
};
