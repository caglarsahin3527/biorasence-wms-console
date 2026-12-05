'use client';

import React, { useState, useEffect } from 'react';
import {
  ArrowLeft,
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  CheckCircle2,
  XCircle,
  Clock,
  Lock,
  ShieldCheck,
  User,
  RefreshCw,
  AlertCircle,
  MapPin,
  Package,
  Calendar,
} from 'lucide-react';
import {
  OperationRequest,
  OperationRequestStatus,
  UserRole,
  WarehouseUser,
} from '../data/mockData';

interface ApprovalRequestsPanelProps {
  requests: OperationRequest[];
  currentUser: WarehouseUser;
  currentRole: UserRole;
  onApproveRequest: (
    requestId: string,
    reviewNote?: string
  ) => { success: boolean; error?: string };
  onRejectRequest: (
    requestId: string,
    reviewNote?: string
  ) => { success: boolean; error?: string };
  onRefresh?: () => Promise<void> | void;
  onBackHome: () => void;
  focusedRequestId?: string | null;
  onClearFocusedRequest?: () => void;
}

const TYPE_META = {
  STOK_GİRİŞİ: {
    label: 'Stok Girişi',
    icon: ArrowDownLeft,
    badgeClass: 'bg-blue-50 text-blue-800 border-blue-200',
  },
  STOK_ÇIKIŞI: {
    label: 'Stok Çıkışı (FEFO)',
    icon: ArrowUpRight,
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  },
  TRANSFER: {
    label: 'Raf / Ambar Transferi',
    icon: ArrowLeftRight,
    badgeClass: 'bg-indigo-50 text-indigo-800 border-indigo-200',
  },
};

const STATUS_META: Record<
  OperationRequestStatus,
  { label: string; badgeClass: string; icon: React.ComponentType<{ className?: string }> }
> = {
  BEKLEMEDE: {
    label: 'Onay Bekliyor',
    badgeClass: 'bg-amber-50 text-amber-800 border-amber-300',
    icon: Clock,
  },
  ONAYLANDI: {
    label: 'Onaylandı',
    badgeClass: 'bg-emerald-50 text-emerald-800 border-emerald-200',
    icon: CheckCircle2,
  },
  REDDEDİLDİ: {
    label: 'Reddedildi',
    badgeClass: 'bg-rose-50 text-rose-800 border-rose-200',
    icon: XCircle,
  },
};

export const ApprovalRequestsPanel: React.FC<ApprovalRequestsPanelProps> = ({
  requests,
  currentUser,
  currentRole,
  onApproveRequest,
  onRejectRequest,
  onRefresh,
  onBackHome,
  focusedRequestId,
  onClearFocusedRequest,
}) => {
  const canReview = currentRole === 'Depo Sorumlusu' || currentRole === 'Admin';
  const [filter, setFilter] = useState<'BEKLEMEDE' | 'ONAYLANDI' | 'REDDEDİLDİ' | 'TÜMÜ'>(
    'BEKLEMEDE'
  );
  const [highlightedId, setHighlightedId] = useState<string | null>(null);
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const [isRefreshing, setIsRefreshing] = useState(false);

  // Bildirim kutusundan belirli bir talebe tıklandığında ilgili sekmeye geç ve kartı vurgula
  useEffect(() => {
    if (!focusedRequestId) return;
    const targetReq = requests.find((r) => r.id === focusedRequestId);
    if (targetReq) {
      setFilter(targetReq.status === 'BEKLEMEDE' ? 'BEKLEMEDE' : 'TÜMÜ');
    } else {
      setFilter('BEKLEMEDE');
    }
    setHighlightedId(focusedRequestId);

    const scrollTimer = window.setTimeout(() => {
      const el = document.getElementById(`approval-req-${focusedRequestId}`);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 80);

    const clearTimer = window.setTimeout(() => {
      setHighlightedId(null);
      onClearFocusedRequest?.();
    }, 3200);

    return () => {
      window.clearTimeout(scrollTimer);
      window.clearTimeout(clearTimer);
    };
  }, [focusedRequestId]);

  // Depo Çalışanı yalnızca kendi gönderdiği talepleri takip eder; Sorumlu & Admin tüm talepleri görür.
  const visibleRequests = canReview
    ? requests
    : requests.filter((r) => r.requestedById === currentUser.id);

  const pendingCount = visibleRequests.filter((r) => r.status === 'BEKLEMEDE').length;
  const approvedCount = visibleRequests.filter((r) => r.status === 'ONAYLANDI').length;
  const rejectedCount = visibleRequests.filter((r) => r.status === 'REDDEDİLDİ').length;
  const activeExitLocksCount = requests.filter(
    (r) => r.status === 'BEKLEMEDE' && r.type === 'STOK_ÇIKIŞI'
  ).length;

  const filteredRequests =
    filter === 'TÜMÜ'
      ? visibleRequests
      : visibleRequests.filter((r) => r.status === filter);

  const handleRefresh = async () => {
    if (!onRefresh || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefresh();
    } finally {
      setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  const handleApprove = (req: OperationRequest) => {
    setFeedback(null);
    const note = (reviewNotes[req.id] || '').trim();
    const res = onApproveRequest(req.id, note || undefined);
    if (res.success) {
      setFeedback({
        type: 'success',
        message: `${req.id} numaralı ${TYPE_META[req.type].label} talebi onaylandı ve stok hareketi başarıyla gerçekleştirildi.`,
      });
      setReviewNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
    } else {
      setFeedback({
        type: 'error',
        message: res.error || 'Talep onaylanırken bir hata oluştu.',
      });
    }
  };

  const handleReject = (req: OperationRequest) => {
    setFeedback(null);
    const note = (reviewNotes[req.id] || '').trim();
    const res = onRejectRequest(req.id, note || undefined);
    if (res.success) {
      setFeedback({
        type: 'success',
        message: `${req.id} numaralı talep reddedildi.${
          req.type === 'STOK_ÇIKIŞI'
            ? ' Ürün üzerindeki çıkış kilidi kaldırıldı.'
            : ''
        }`,
      });
      setReviewNotes((prev) => {
        const next = { ...prev };
        delete next[req.id];
        return next;
      });
    } else {
      setFeedback({
        type: 'error',
        message: res.error || 'Talep reddedilirken bir hata oluştu.',
      });
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Bar */}
      <div className="w-full bg-white border border-slate-200 rounded-2xl p-3.5 sm:p-5 shadow-2xs flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
        <div className="flex items-start sm:items-center gap-3">
          <button
            type="button"
            onClick={onBackHome}
            className="flex items-center gap-1.5 px-3 py-2 sm:px-3.5 sm:py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs sm:text-sm font-semibold transition-all cursor-pointer shrink-0 active:scale-95"
          >
            <ArrowLeft className="w-4 h-4 text-teal-700" />
            <span>Ana Ekran</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">
              {canReview
                ? 'Onay Talepleri & Hiyerarşik Kontrol Merkezi'
                : 'Gönderdiğim Onay Talepleri'}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {canReview
                ? 'Depo çalışanlarının gönderdiği stok giriş, çıkış ve transfer taleplerini onaylayın veya reddedin.'
                : 'Depo Sorumlusu onayına gönderdiğiniz stok giriş, çıkış ve transfer taleplerinin güncel durumunu izleyin.'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto shrink-0">
          {onRefresh && (
            <button
              type="button"
              onClick={handleRefresh}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 text-xs font-semibold transition-all cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
              <span>Yenile</span>
            </button>
          )}
          <span
            className={`px-2.5 py-1 sm:px-3 sm:py-1 rounded-lg text-xs font-semibold border ${
              canReview
                ? 'bg-amber-50 text-amber-800 border-amber-300'
                : 'bg-teal-50 text-teal-800 border-teal-200'
            }`}
          >
            Rol: {currentRole}
          </span>
        </div>
      </div>

      {/* Summary KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
        <div className="p-3.5 rounded-xl bg-white border border-amber-200 shadow-2xs flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-amber-50 text-amber-700 border border-amber-200 shrink-0">
            <Clock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-slate-500 block truncate">
              Onay Bekleyen
            </span>
            <strong className="text-base sm:text-lg font-bold text-amber-800 font-mono">
              {pendingCount} Talep
            </strong>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white border border-rose-200 shadow-2xs flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-rose-50 text-rose-700 border border-rose-200 shrink-0">
            <Lock className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-slate-500 block truncate">
              Aktif Çıkış Kilidi
            </span>
            <strong className="text-base sm:text-lg font-bold text-rose-700 font-mono">
              {activeExitLocksCount} Ürün
            </strong>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white border border-emerald-200 shadow-2xs flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-emerald-50 text-emerald-700 border border-emerald-200 shrink-0">
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-slate-500 block truncate">
              Onaylanan
            </span>
            <strong className="text-base sm:text-lg font-bold text-emerald-800 font-mono">
              {approvedCount} Talep
            </strong>
          </div>
        </div>

        <div className="p-3.5 rounded-xl bg-white border border-slate-200 shadow-2xs flex items-center gap-3">
          <div className="p-2.5 rounded-xl bg-slate-100 text-slate-700 border border-slate-200 shrink-0">
            <XCircle className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] sm:text-xs text-slate-500 block truncate">
              Reddedilen
            </span>
            <strong className="text-base sm:text-lg font-bold text-slate-800 font-mono">
              {rejectedCount} Talep
            </strong>
          </div>
        </div>
      </div>

      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`p-3.5 sm:p-4 rounded-xl border text-xs sm:text-sm font-medium flex items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-rose-50 border-rose-200 text-rose-900'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            )}
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-xs font-bold hover:underline cursor-pointer shrink-0"
          >
            Kapat
          </button>
        </div>
      )}

      {/* Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2 bg-white border border-slate-200 rounded-2xl p-2 shadow-2xs">
        {(
          [
            { key: 'BEKLEMEDE', label: `Onay Bekleyenler (${pendingCount})` },
            { key: 'ONAYLANDI', label: `Onaylananlar (${approvedCount})` },
            { key: 'REDDEDİLDİ', label: `Reddedilenler (${rejectedCount})` },
            { key: 'TÜMÜ', label: `Tümü (${visibleRequests.length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setFilter(tab.key)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
              filter === tab.key
                ? 'bg-slate-900 text-white shadow-xs'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Request Cards List */}
      {filteredRequests.length === 0 ? (
        <div className="bg-white border border-slate-200 rounded-2xl p-8 sm:p-12 text-center space-y-3 shadow-2xs">
          <div className="w-12 h-12 mx-auto rounded-2xl bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-400">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <h3 className="text-sm sm:text-base font-bold text-slate-800">
            Bu kategoride onay talebi bulunmuyor
          </h3>
          <p className="text-xs text-slate-500 max-w-md mx-auto">
            {canReview
              ? 'Depo çalışanları stok girişi, çıkışı veya transfer talebi gönderdiğinde bu ekranda listelenecektir.'
              : 'Stok girişi, çıkışı veya transfer işlemi başlattığınızda talepleriniz burada takip edilebilir.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredRequests.map((req) => {
            const typeMeta = TYPE_META[req.type];
            const statusMeta = STATUS_META[req.status];
            const TypeIcon = typeMeta.icon;
            const StatusIcon = statusMeta.icon;
            const isLockingProduct =
              req.status === 'BEKLEMEDE' && req.type === 'STOK_ÇIKIŞI';

            return (
              <div
                key={req.id}
                id={`approval-req-${req.id}`}
                className={`bg-white rounded-2xl border p-4 sm:p-5 shadow-2xs space-y-4 transition-all duration-300 ${
                  highlightedId === req.id
                    ? 'border-teal-500 ring-2 ring-teal-400/70 shadow-md'
                    : req.status === 'BEKLEMEDE'
                    ? isLockingProduct
                      ? 'border-rose-300 ring-1 ring-rose-100'
                      : 'border-amber-300 ring-1 ring-amber-100'
                    : 'border-slate-200'
                }`}
              >
                {/* Header Row */}
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-xs font-bold text-slate-900 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200">
                      {req.id}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold border ${typeMeta.badgeClass}`}
                    >
                      <TypeIcon className="w-3.5 h-3.5" />
                      {typeMeta.label}
                    </span>
                    {isLockingProduct && (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-bold bg-rose-50 text-rose-700 border border-rose-200">
                        <Lock className="w-3 h-3" />
                        Ürün Diğer Çalışanlara Kilitli
                      </span>
                    )}
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border ${statusMeta.badgeClass}`}
                  >
                    <StatusIcon className="w-3.5 h-3.5" />
                    {statusMeta.label}
                  </span>
                </div>

                {/* Details Grid */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                      <Package className="w-3.5 h-3.5 text-teal-700" />
                      Ürün &amp; Parti Bilgisi
                    </span>
                    <div className="font-bold text-slate-900 text-sm">{req.productName}</div>
                    <div className="font-mono text-slate-600">
                      SKU: <strong>{req.productSku}</strong> • Lot: <strong>{req.lotNumber}</strong>
                    </div>
                    {req.expiryDate && (
                      <div className="font-mono text-slate-500 flex items-center gap-1">
                        <Calendar className="w-3 h-3" />
                        SKT: {req.expiryDate}
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-indigo-600" />
                      Miktar &amp; Konum Hareketi
                    </span>
                    <div className="font-mono font-bold text-teal-800 text-sm">
                      {req.amount} Koli ({req.productUnit})
                    </div>
                    <div className="font-mono text-slate-700">
                      {req.sourceShelf} → <strong>{req.targetShelf}</strong>
                    </div>
                    {req.allocations && req.allocations.length > 1 && (
                      <div className="text-[11px] text-emerald-800 font-mono pt-0.5">
                        FEFO Planı:{' '}
                        {req.allocations
                          .map((a) => `${a.lotNumber} (-${a.amount})`)
                          .join(' + ')}
                      </div>
                    )}
                  </div>

                  <div className="p-3 rounded-xl bg-slate-50 border border-slate-200/80 space-y-1">
                    <span className="text-[11px] font-semibold text-slate-500 flex items-center gap-1">
                      <User className="w-3.5 h-3.5 text-slate-600" />
                      Talep Eden Personel
                    </span>
                    <div className="font-bold text-slate-900">{req.requestedByName}</div>
                    <div className="font-mono text-slate-600">
                      {req.requestedByCode} • {req.requestedByRole}
                    </div>
                    <div className="font-mono text-[11px] text-slate-500">{req.createdAt}</div>
                  </div>
                </div>

                {/* Requester Note */}
                {req.note && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs text-slate-700">
                    <span className="font-semibold text-slate-500">İşlem Açıklaması: </span>
                    {req.note}
                  </div>
                )}

                {/* Reopened after rollback info */}
                {req.status === 'BEKLEMEDE' && req.reviewNote && (
                  <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start gap-2">
                    <RefreshCw className="w-3.5 h-3.5 text-amber-700 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block text-amber-900">
                        Ters Kayıt Sonrası Tekrar Değerlendirmede
                      </strong>
                      <span>{req.reviewNote}</span>
                    </div>
                  </div>
                )}

                {/* Reviewed Info (if already approved or rejected) */}
                {req.status !== 'BEKLEMEDE' && req.reviewedByName && (
                  <div
                    className={`px-3.5 py-2.5 rounded-xl border text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
                      req.status === 'ONAYLANDI'
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50/70 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div>
                      <span className="font-bold">
                        {req.status === 'ONAYLANDI' ? 'Onaylayan:' : 'Reddeden:'}{' '}
                        {req.reviewedByName}
                      </span>{' '}
                      ({req.reviewedByRole})
                      {req.reviewNote && (
                        <span className="block mt-0.5 opacity-90">Not: {req.reviewNote}</span>
                      )}
                    </div>
                    {req.reviewedAt && (
                      <span className="font-mono text-[11px] opacity-80 shrink-0">
                        {req.reviewedAt}
                      </span>
                    )}
                  </div>
                )}

                {/* Supervisor Approval / Rejection Controls */}
                {canReview && req.status === 'BEKLEMEDE' && (
                  <div className="pt-3 border-t border-slate-100 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                    <input
                      type="text"
                      value={reviewNotes[req.id] || ''}
                      onChange={(e) =>
                        setReviewNotes((prev) => ({ ...prev, [req.id]: e.target.value }))
                      }
                      placeholder="Onay veya ret açıklaması (isteğe bağlı)..."
                      className="flex-1 px-3.5 py-2 rounded-xl bg-slate-50 border border-slate-300 text-xs sm:text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white"
                    />
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleReject(req)}
                        className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <XCircle className="w-4 h-4" />
                        <span>Reddet</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleApprove(req)}
                        className="flex-1 sm:flex-none px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center justify-center gap-1.5"
                      >
                        <CheckCircle2 className="w-4 h-4" />
                        <span>Onayla ve Gerçekleştir</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
