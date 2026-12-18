'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle,
  ArrowLeft,
  Eye,
  EyeOff,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  User,
} from 'lucide-react';
import { WarehouseUser } from '@/data/mockData';
import {
  getAuthenticatedWarehouseUser,
  getSupabaseClient,
  resolveLoginEmail,
} from '@/lib/supabase';
import { StressTestDashboard } from './StressTestDashboard';

export default function StressTestPage() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<WarehouseUser | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Admin Supabase Auth login state
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [loginError, setLoginError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;

    async function verifySession() {
      try {
        const res = await getAuthenticatedWarehouseUser();
        if (!active) return;
        setUser(res.user);
      } catch (err: any) {
        if (!active) return;
        setErrorMsg(err?.message || 'Oturum doğrulanırken hata oluştu.');
      } finally {
        if (active) setLoading(false);
      }
    }

    verifySession();
    return () => {
      active = false;
    };
  }, []);

  const handleAdminLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isLoggingIn) return;

    setLoginError(null);
    const cleanId = identifier.trim();
    if (!cleanId) {
      setLoginError('Lütfen Admin e-posta adresinizi veya sicil kodunuzu giriniz.');
      return;
    }
    if (!password) {
      setLoginError('Lütfen şifrenizi giriniz.');
      return;
    }

    setIsLoggingIn(true);
    try {
      const sb = getSupabaseClient();
      const { email: targetEmail, rpcMissing } = await resolveLoginEmail(cleanId);

      if (!targetEmail) {
        setLoginError(
          rpcMissing && !cleanId.includes('@')
            ? 'Sicil kodu çözümlenemedi. Lütfen Admin e-posta adresinizi kullanınız.'
            : 'E-posta/sicil kodu bulunamadı veya hesap aktif değil.'
        );
        return;
      }

      const { data: authData, error: authError } = await sb.auth.signInWithPassword({
        email: targetEmail,
        password,
      });

      if (authError || !authData?.user) {
        setLoginError('Hatalı e-posta/sicil kodu veya şifre.');
        return;
      }

      const { user: activeUser, inactive } = await getAuthenticatedWarehouseUser();

      if (inactive) {
        setLoginError('Bu personel hesabı pasife alınmıştır.');
        return;
      }

      if (!activeUser) {
        await sb.auth.signOut();
        setLoginError('Hesabınız aktif bir depo profiliyle eşleştirilemedi.');
        return;
      }

      if (activeUser.role !== 'Admin') {
        setLoginError(
          `Bu hesap (${activeUser.role}) yetkili değildir. Stres testi için Admin rolü gereklidir.`
        );
        return;
      }

      setPassword('');
      setUser(activeUser);
    } catch {
      setLoginError('Kimlik doğrulama servisine ulaşılamadı. Bağlantınızı kontrol ediniz.');
    } finally {
      setIsLoggingIn(false);
    }
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F3F6F8] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs px-6 py-8 text-center space-y-3 max-w-sm w-full">
          <RefreshCw className="w-6 h-6 text-teal-700 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-800">
            Admin oturumu doğrulanıyor...
          </p>
        </div>
      </div>
    );
  }

  if (errorMsg || !user || user.role !== 'Admin') {
    return (
      <div className="min-h-screen bg-[#F3F6F8] flex items-center justify-center p-4">
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-6 sm:p-8 max-w-md w-full space-y-5">
          <div className="text-center space-y-2.5">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 border border-rose-200 text-rose-600 flex items-center justify-center mx-auto">
              {user ? <ShieldAlert className="w-6 h-6" /> : <Lock className="w-6 h-6" />}
            </div>
            <h1 className="text-base sm:text-lg font-bold text-slate-900">
              Doğrulanmış Admin Oturumu Gerekli
            </h1>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
              {errorMsg
                ? errorMsg
                : user
                ? `Aktif oturumunuz "${user.role}" rolündedir. Gerçek Supabase RLS ve veritabanı kısıtlarını sınamak için Admin hesabıyla giriş yapmalısınız.`
                : 'Gerçek Supabase RLS ve veritabanı kısıtlarını sınamak için e-posta/sicil kodu ve şifre ile doğrulanmış Admin oturumu gereklidir. Ana ekrandaki "Hızlı Seçim" yalnızca arayüz oturumu açar.'}
            </p>
          </div>

          {loginError && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{loginError}</span>
            </div>
          )}

          <form onSubmit={handleAdminLogin} className="space-y-3.5">
            <div className="space-y-1">
              <label
                htmlFor="stress-admin-id"
                className="block text-xs font-bold text-slate-700"
              >
                Admin E-posta veya Sicil Kodu
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <User className="w-4 h-4" />
                </div>
                <input
                  id="stress-admin-id"
                  type="text"
                  required
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="admin@biorasence.com veya sicil kodu"
                  className="w-full pl-9 pr-3 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white transition-all"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label
                htmlFor="stress-admin-pw"
                className="block text-xs font-bold text-slate-700"
              >
                Şifre
              </label>
              <div className="relative">
                <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                  <Lock className="w-4 h-4" />
                </div>
                <input
                  id="stress-admin-pw"
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••"
                  className="w-full pl-9 pr-10 py-2.5 rounded-xl bg-slate-50 border border-slate-300 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:border-teal-600 focus:bg-white transition-all"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Şifreyi gizle' : 'Şifreyi göster'}
                  className="absolute inset-y-0 right-0 pr-3 flex items-center text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={isLoggingIn}
              className="w-full py-2.5 px-4 rounded-xl bg-teal-700 hover:bg-teal-800 disabled:opacity-60 text-white text-xs sm:text-sm font-bold transition-colors flex items-center justify-center gap-2 cursor-pointer"
            >
              {isLoggingIn ? (
                <>
                  <RefreshCw className="w-4 h-4 animate-spin" />
                  <span>Doğrulanıyor...</span>
                </>
              ) : (
                <>
                  <ShieldCheck className="w-4 h-4" />
                  <span>Admin Oturumu ile Doğrula ve Aç</span>
                </>
              )}
            </button>
          </form>

          <Link
            href="/"
            className="inline-flex items-center justify-center gap-2 w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-800 text-xs sm:text-sm font-bold transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Ana Uygulamaya Dön</span>
          </Link>
        </div>
      </div>
    );
  }

  return <StressTestDashboard adminUser={user} />;
}
