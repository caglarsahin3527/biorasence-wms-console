'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Lock,
  User,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
  ShieldCheck,
} from 'lucide-react';
import { WarehouseUser } from '@/data/mockData';
import {
  getSupabaseClient,
  resolveLoginEmail,
  getAuthenticatedWarehouseUser,
  fetchQuickLoginStaff,
} from '@/lib/supabase';

interface LoginScreenProps {
  onLoginSuccess: (user: WarehouseUser) => void;
}

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_SECONDS = 30;

export const LoginScreen: React.FC<LoginScreenProps> = ({ onLoginSuccess }) => {
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  // Hızlı Seçim Personel Listesi (Okul / Demo sunum kolaylığı)
  const [quickUsers, setQuickUsers] = useState<WarehouseUser[]>([]);
  const [selectedQuickUserId, setSelectedQuickUserId] = useState<string | null>(null);
  const passwordInputRef = useRef<HTMLInputElement | null>(null);

  // Brute-force koruması: Ardışık başarısız denemelerde geçici bekleme
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutRemaining, setLockoutRemaining] = useState(0);

  useEffect(() => {
    let active = true;
    fetchQuickLoginStaff().then((list) => {
      if (active) setQuickUsers(list);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleQuickSelect = (u: WarehouseUser) => {
    if (isLoading) return;
    if (!u.isActive) {
      setErrorMessage('Bu personel hesabı pasife alınmıştır. Lütfen ambar yöneticinizle görüşün.');
      return;
    }

    setSelectedQuickUserId(u.id);
    setIdentifier(u.email || u.employeeCode);
    setPassword('');
    setErrorMessage(null);
    setSuccessMessage(
      `${u.name} (${u.role}) seçildi. Güvenli oturum için şifrenizi girip Giriş Yap butonuna basın.`
    );
    window.setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 50);
  };

  useEffect(() => {
    if (lockoutRemaining <= 0) return;
    const timer = window.setInterval(() => {
      setLockoutRemaining((prev) => {
        if (prev <= 1) {
          setFailedAttempts(0);
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutRemaining]);

  const registerFailedAttempt = (message: string) => {
    setFailedAttempts((prev) => {
      const next = prev + 1;
      if (next >= MAX_FAILED_ATTEMPTS) {
        setLockoutRemaining(LOCKOUT_SECONDS);
        setErrorMessage(
          `Çok fazla başarısız giriş denemesi yapıldı. Güvenlik nedeniyle ${LOCKOUT_SECONDS} saniye bekleyiniz.`
        );
      } else {
        setErrorMessage(message);
      }
      return next;
    });
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (lockoutRemaining > 0 || isLoading) return;

    setErrorMessage(null);
    setSuccessMessage(null);

    const cleanId = identifier.trim();
    const cleanPw = password;

    if (!cleanId) {
      setErrorMessage('Lütfen e-posta adresinizi veya personel sicil kodunuzu giriniz.');
      return;
    }
    if (!cleanPw) {
      setErrorMessage('Lütfen şifrenizi giriniz.');
      return;
    }

    setIsLoading(true);

    try {
      const sb = getSupabaseClient();

      // 1. E-posta veya Sicil Kodunu güvenli RPC üzerinden çöz (tablo dökümü yapılmaz)
      const { email: targetEmail, rpcMissing } = await resolveLoginEmail(cleanId);

      if (!targetEmail) {
        if (rpcMissing && !cleanId.includes('@')) {
          setErrorMessage(
            'Sicil kodu ile giriş için lütfen e-posta adresinizi kullanınız.'
          );
        } else {
          registerFailedAttempt(
            'Hatalı giriş bilgileri. Lütfen e-posta/sicil kodu ve şifrenizi kontrol ediniz.'
          );
        }
        return;
      }

      // 2. Zorunlu Supabase Auth parola doğrulaması (şifresiz / bypass giriş tamamen kapalı)
      const { data: authData, error: authError } = await sb.auth.signInWithPassword({
        email: targetEmail,
        password: cleanPw,
      });

      if (authError || !authData?.user) {
        registerFailedAttempt(
          'Hatalı giriş bilgileri. Lütfen e-posta/sicil kodu ve şifrenizi kontrol ediniz.'
        );
        return;
      }

      // 3. Sunucu tarafında doğrulanmış JWT ile aktif personel profilini getir
      const { user: activeUser, inactive } = await getAuthenticatedWarehouseUser();

      if (inactive) {
        setErrorMessage(
          'Bu personel hesabı pasife alınmıştır. Lütfen ambar yöneticinizle görüşün.'
        );
        return;
      }

      if (!activeUser) {
        await sb.auth.signOut();
        setErrorMessage(
          'Hesabınız aktif bir depo personel profiliyle eşleştirilemedi. Lütfen yönetici ile görüşün.'
        );
        return;
      }

      setFailedAttempts(0);
      setPassword('');
      setSuccessMessage(`Giriş başarılı! Hoş geldiniz, ${activeUser.name}.`);
      setTimeout(() => {
        onLoginSuccess(activeUser);
      }, 400);
    } catch {
      setErrorMessage('Kimlik doğrulama servisine ulaşılamadı. Bağlantınızı kontrol ediniz.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex flex-col justify-center items-center bg-[#F3F6F8] p-3 sm:p-6 text-slate-900">
      <div className="w-full max-w-md space-y-4 sm:space-y-6">
        {/* Brand Card Header */}
        <div className="text-center space-y-3">
          <div className="inline-flex items-center justify-center px-6 py-3 sm:px-8 sm:py-4 rounded-2xl bg-white shadow-2xs border border-slate-200/90 mx-auto">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/logo.png"
              alt="Biorasence"
              className="h-12 sm:h-16 w-auto object-contain"
            />
          </div>
          <p className="text-xs sm:text-sm text-slate-500 font-medium">
            Mobil Depo ve Lot/SKT Operasyon Konsolu
          </p>
        </div>

        {/* Login Box */}
        <div className="bg-white border border-slate-200 rounded-2xl sm:rounded-3xl p-4 sm:p-8 shadow-xs space-y-5 sm:space-y-6">
          <div className="border-b border-slate-100 pb-3 sm:pb-4">
            <h2 className="text-base sm:text-lg font-bold text-slate-900">Personel Girişi</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Depo operasyonlarına erişmek için yetkili kimlik bilgilerinizle oturum açın.
            </p>
          </div>

          {/* Feedback Banners */}
          {errorMessage && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMessage}</span>
            </div>
          )}

          {successMessage && (
            <div className="p-3.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-800 text-xs font-semibold flex items-center gap-2.5">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
              <span>{successMessage}</span>
            </div>
          )}

          <form onSubmit={handleLogin} className="space-y-4" autoComplete="on">
            {/* Identifier Input */}
            <div className="space-y-1.5">
              <label htmlFor="login-identifier" className="block text-xs font-bold text-slate-700">
                E-posta veya Personel Sicil Kodu
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  id="login-identifier"
                  type="text"
                  required
                  autoComplete="username"
                  disabled={lockoutRemaining > 0}
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="E-posta adresi veya sicil kodu"
                  className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white transition-all font-medium disabled:opacity-60"
                />
              </div>
            </div>

            {/* Password Input */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label htmlFor="login-password" className="block text-xs font-bold text-slate-700">
                  Giriş Şifresi
                </label>
              </div>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3.5 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  ref={passwordInputRef}
                  id="login-password"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  disabled={lockoutRemaining > 0}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-10 pr-10 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white transition-all font-mono disabled:opacity-60"
                />
                <button
                  type="button"
                  aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute inset-y-0 right-0 pr-3.5 flex items-center text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit Button */}
            <button
              type="submit"
              disabled={isLoading || lockoutRemaining > 0}
              className="w-full py-3 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 text-white font-bold text-sm flex items-center justify-center gap-2 shadow-sm transition-all cursor-pointer disabled:opacity-60"
            >
              {lockoutRemaining > 0 ? (
                <span>Güvenlik Beklemesi ({lockoutRemaining} sn)</span>
              ) : isLoading ? (
                <span>Doğrulanıyor...</span>
              ) : (
                <>
                  <span>Oturum Aç</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          {/* Quick Staff Fast-Login List (If users are registered) */}
          {quickUsers.length > 0 && (
            <div className="pt-4 border-t border-slate-100 space-y-2.5">
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">
                Sistemde Kayıtlı Personeller (Hızlı Hesap Seçimi • Şifre Zorunlu)
              </span>
              <div className="space-y-1.5 max-h-44 overflow-y-auto pr-1">
                {quickUsers.map((u) => {
                  const isSelected = selectedQuickUserId === u.id;
                  return (
                    <button
                      key={u.id}
                      type="button"
                      onClick={() => handleQuickSelect(u)}
                      className={`w-full p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 transition-all cursor-pointer group ${
                        isSelected
                          ? 'border-teal-600 bg-teal-50/70'
                          : 'border-slate-200 hover:border-teal-500 hover:bg-teal-50/50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-700">
                            {u.employeeCode}
                          </span>
                          <span className="text-xs font-bold text-slate-900 group-hover:text-teal-800 truncate">
                            {u.name}
                          </span>
                        </div>
                        <span className="text-[11px] text-slate-500 block truncate">
                          {u.email || u.assignedZone}
                        </span>
                      </div>

                      <span
                        className={`text-[10px] font-bold px-2 py-0.5 rounded-md border shrink-0 ${
                          u.role === 'Admin'
                            ? 'bg-slate-900 text-white border-slate-900'
                            : u.role === 'Depo Sorumlusu'
                            ? 'bg-amber-50 text-amber-800 border-amber-300'
                            : 'bg-teal-50 text-teal-800 border-teal-200'
                        }`}
                      >
                        {u.role}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="pt-3 border-t border-slate-100 flex items-center gap-2 text-[11px] text-slate-500">
            <ShieldCheck className="w-4 h-4 text-teal-700 shrink-0" />
            <span>
              JWT tabanlı oturum ve satır düzeyinde yetki denetimi (RLS) ile korunmaktadır.
            </span>
          </div>
        </div>

        {/* Security Footer Note */}
        <div className="text-center text-[11px] text-slate-400 space-y-1">
          <p>CareUp WMS • 3 Kademeli Rol Bazlı Yetkilendirme (RBAC)</p>
          <p>Pamukkale Üniversitesi Endüstri Mühendisliği • CENG 409</p>
        </div>
      </div>
    </div>
  );
};
