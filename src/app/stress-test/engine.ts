import { WarehouseUser } from '@/data/mockData';
import { getSupabaseClient, insertTransactionToSupabase } from '@/lib/supabase';
import {
  StressTestConfig,
  StressTestMetrics,
  TestArtifactSummary,
  TestLogEntry,
} from './types';

function formatTime(): string {
  const now = new Date();
  return now.toLocaleTimeString('tr-TR', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatTransactionTimestamp(): string {
  return new Date().toISOString().replace('T', ' ').substring(0, 19);
}

function computePercentile(values: number[], percentile: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((percentile / 100) * sorted.length) - 1)
  );
  return Math.round(sorted[index]);
}

function sleepWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve();
      return;
    }
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export async function listExistingSimProducts(): Promise<{
  count: number;
  items: TestArtifactSummary[];
  error?: string;
}> {
  try {
    const sb = getSupabaseClient();
    const { data, error } = await sb
      .from('products')
      .select('id, sku, name, created_at')
      .like('sku', 'SIM-TEST-%')
      .order('created_at', { ascending: false });

    if (error) {
      return { count: 0, items: [], error: error.message };
    }

    const items: TestArtifactSummary[] = (data || []).map((row: any) => ({
      id: row.id,
      sku: row.sku,
      name: row.name,
      createdAt: row.created_at,
    }));

    return { count: items.length, items };
  } catch (err: any) {
    return { count: 0, items: [], error: err?.message || String(err) };
  }
}

export async function cleanupSimProducts(): Promise<{
  deletedCount: number;
  remainingCount: number;
  error?: string;
}> {
  try {
    const sb = getSupabaseClient();
    const before = await listExistingSimProducts();
    if (before.error) {
      return { deletedCount: 0, remainingCount: before.count, error: before.error };
    }
    if (before.count === 0) {
      return { deletedCount: 0, remainingCount: 0 };
    }

    const { error: deleteError } = await sb
      .from('products')
      .delete()
      .like('sku', 'SIM-TEST-%');

    if (deleteError) {
      return {
        deletedCount: 0,
        remainingCount: before.count,
        error: deleteError.message,
      };
    }

    const after = await listExistingSimProducts();
    const deletedCount = Math.max(0, before.count - after.count);
    return {
      deletedCount,
      remainingCount: after.count,
      error: after.error,
    };
  } catch (err: any) {
    return { deletedCount: 0, remainingCount: -1, error: err?.message || String(err) };
  }
}

export interface RunStressTestCallbacks {
  onProgress: (entry: TestLogEntry, metrics: StressTestMetrics) => void;
}

export async function runStressTest(
  config: StressTestConfig,
  adminUser: WarehouseUser,
  callbacks: RunStressTestCallbacks,
  signal: AbortSignal
): Promise<StressTestMetrics> {
  const sb = getSupabaseClient();
  const runStartedMs = performance.now();
  const runTag = Date.now().toString(36).toUpperCase();
  const productId = `sim-prod-${runTag.toLowerCase()}`;
  const productSku = `SIM-TEST-${runTag}`;
  const productBarcode = `869999${Date.now().toString().slice(-7)}`;
  const productName = `Simülasyon Test Ürünü (${runTag})`;
  const lotA = `LOT-SIM-A-${runTag}`;
  const lotB = `LOT-SIM-B-${runTag}`;
  const batchAId = `sim-batch-a-${runTag.toLowerCase()}`;
  const batchBId = `sim-batch-b-${runTag.toLowerCase()}`;
  const expiryDate = new Date(Date.now() + 365 * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  // Planlanan toplam adım: Kurulum(1) + Normal + Kötü Durum + Eşzamanlılık + Mutabakat(1)
  const totalStepsPlanned =
    1 + config.normalCount + config.badCaseCount + config.concurrencyCount + 1;

  const latencies: number[] = [];
  let stepCounter = 0;

  const metrics: StressTestMetrics = {
    status: 'running',
    totalStepsPlanned,
    completedSteps: 0,
    normalTotal: config.normalCount,
    normalPassed: 0,
    normalFailed: 0,
    badCaseTotal: config.badCaseCount,
    badCaseBlocked: 0,
    badCaseBypassed: 0,
    concurrencyTotal: config.concurrencyCount,
    concurrencyPassed: 0,
    concurrencyFailed: 0,
    expectedStock: null,
    actualStock: null,
    reconciliationMatch: null,
    avgLatencyMs: 0,
    p95LatencyMs: 0,
    totalDurationMs: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
  };

  const stepDelayMs = config.speed === 'presentation' ? 180 : 0;

  const pushLog = (
    partial: Omit<TestLogEntry, 'id' | 'stepNumber' | 'timestamp'>
  ) => {
    stepCounter += 1;
    latencies.push(partial.durationMs);
    metrics.completedSteps = stepCounter;
    const sum = latencies.reduce((acc, v) => acc + v, 0);
    metrics.avgLatencyMs = Math.round(sum / latencies.length);
    metrics.p95LatencyMs = computePercentile(latencies, 95);
    metrics.totalDurationMs = Math.round(performance.now() - runStartedMs);

    const entry: TestLogEntry = {
      id: `log-${runTag}-${stepCounter}`,
      stepNumber: stepCounter,
      timestamp: formatTime(),
      ...partial,
    };
    callbacks.onProgress(entry, { ...metrics });
  };

  let shelfA = 'RAF-A1-01-01';
  let shelfB = 'RAF-A1-01-02';
  let expectedBatchA = 100;
  let expectedBatchB = 0;
  let batchBCreated = false;
  let expectedExtraStock = 0;

  try {
    // -------------------------------------------------------------------------
    // AŞAMA 0: KURULUM (İzole test ürünü ve başlangıç partisi)
    // -------------------------------------------------------------------------
    const setupStart = performance.now();
    const { data: shelvesData } = await sb
      .from('shelf_locations')
      .select('code')
      .eq('is_active', true)
      .neq('zone', 'KARANTINA')
      .order('code', { ascending: true })
      .limit(2);

    if (Array.isArray(shelvesData) && shelvesData.length >= 2) {
      shelfA = shelvesData[0].code;
      shelfB = shelvesData[1].code;
    } else if (Array.isArray(shelvesData) && shelvesData.length === 1) {
      shelfA = shelvesData[0].code;
    }

    const { error: prodErr } = await sb.from('products').insert({
      id: productId,
      sku: productSku,
      barcode: productBarcode,
      name: productName,
      subtitle: 'Stres Testi İzole Sentetik Ürün',
      form: 'Tablet',
      unit: 'Kutu',
      servings_per_unit: 30,
      units_per_carton: 24,
      category: 'Vitamin & Mineral',
      min_critical_stock: 5,
      zone: 'A1',
      storage_condition: 'Oda Sıcaklığı (<25°C)',
    });

    if (prodErr) {
      throw new Error(`Test ürünü oluşturulamadı: ${prodErr.message}`);
    }

    const { error: batchErr } = await sb.from('batches').insert({
      batch_id: batchAId,
      product_id: productId,
      lot_number: lotA,
      expiry_date: expiryDate,
      quantity: expectedBatchA,
      shelf_location: shelfA,
      is_quarantine: false,
    });

    if (batchErr) {
      throw new Error(`Başlangıç partisi oluşturulamadı: ${batchErr.message}`);
    }

    metrics.expectedStock = expectedBatchA + expectedBatchB + expectedExtraStock;
    pushLog({
      category: 'SETUP',
      title: `İzole test ortamı kuruldu (${productSku})`,
      detail: `Başlangıç stoğu ${expectedBatchA} Koli (${shelfA}) olarak PostgreSQL'e yazıldı.`,
      expectedOutcome: 'Ürün ve başlangıç partisi oluşturulmalı',
      actualOutcome: `Başarılı (${productSku}, +${expectedBatchA} Koli)`,
      passed: true,
      durationMs: Math.round(performance.now() - setupStart),
    });

    await sleepWithAbort(stepDelayMs, signal);

    // -------------------------------------------------------------------------
    // AŞAMA 1: NORMAL İŞLEMLER (GİRİŞ / ÇIKIŞ / TRANSFER)
    // -------------------------------------------------------------------------
    for (let i = 0; i < config.normalCount; i++) {
      if (signal.aborted) break;
      const opStart = performance.now();
      const mod = i % 3;
      const delta = ((i % 4) + 1) * 5; // 5, 10, 15, 20

      let opType: 'STOK_GİRİŞİ' | 'STOK_ÇIKIŞI' | 'TRANSFER' =
        mod === 0 ? 'STOK_GİRİŞİ' : mod === 1 ? 'STOK_ÇIKIŞI' : 'TRANSFER';

      // Yeterli stok yoksa çıkışı veya transferi güvenli şekilde girişe çevir (normal havuz beklentisi %100 başarı)
      if ((opType === 'STOK_ÇIKIŞI' || opType === 'TRANSFER') && expectedBatchA < delta) {
        opType = 'STOK_GİRİŞİ';
      }

      let opError: string | null = null;
      let trxLot = lotA;
      let sourceShelf = shelfA;
      let targetShelf = shelfA;

      if (opType === 'STOK_GİRİŞİ') {
        const nextQty = expectedBatchA + delta;
        const { error } = await sb
          .from('batches')
          .update({ quantity: nextQty })
          .eq('batch_id', batchAId);

        if (error) {
          opError = error.message;
        } else {
          expectedBatchA = nextQty;
        }
        sourceShelf = 'Mal Kabul';
        targetShelf = shelfA;
      } else if (opType === 'STOK_ÇIKIŞI') {
        const nextQty = expectedBatchA - delta;
        const { error } = await sb
          .from('batches')
          .update({ quantity: nextQty })
          .eq('batch_id', batchAId);

        if (error) {
          opError = error.message;
        } else {
          expectedBatchA = nextQty;
        }
        sourceShelf = shelfA;
        targetShelf = 'Sevkiyat';
      } else {
        // TRANSFER: Batch A -> Batch B (shelfB)
        const nextBatchA = expectedBatchA - delta;
        const { error: decErr } = await sb
          .from('batches')
          .update({ quantity: nextBatchA })
          .eq('batch_id', batchAId);

        if (decErr) {
          opError = decErr.message;
        } else if (!batchBCreated) {
          const { error: insErr } = await sb.from('batches').insert({
            batch_id: batchBId,
            product_id: productId,
            lot_number: lotB,
            expiry_date: expiryDate,
            quantity: delta,
            shelf_location: shelfB,
            is_quarantine: false,
          });
          if (insErr) {
            opError = insErr.message;
            // Kaynak düşümü geri al
            await sb
              .from('batches')
              .update({ quantity: expectedBatchA })
              .eq('batch_id', batchAId);
          } else {
            batchBCreated = true;
            expectedBatchA = nextBatchA;
            expectedBatchB = delta;
          }
        } else {
          const nextBatchB = expectedBatchB + delta;
          const { error: incErr } = await sb
            .from('batches')
            .update({ quantity: nextBatchB })
            .eq('batch_id', batchBId);
          if (incErr) {
            opError = incErr.message;
            await sb
              .from('batches')
              .update({ quantity: expectedBatchA })
              .eq('batch_id', batchAId);
          } else {
            expectedBatchA = nextBatchA;
            expectedBatchB = nextBatchB;
          }
        }
        trxLot = `${lotA} -> ${lotB}`;
        sourceShelf = shelfA;
        targetShelf = shelfB;
      }

      if (!opError && config.writeTransactions) {
        const trxRes = await insertTransactionToSupabase({
          id: `SIM-TRX-${runTag}-${i + 1}`,
          timestamp: formatTransactionTimestamp(),
          type: opType,
          productSku,
          productName,
          lotNumber: trxLot,
          amount: delta,
          unit: 'Kutu',
          sourceShelf,
          targetShelf,
          userRole: adminUser.role,
          performedById: adminUser.id,
          performedByName: adminUser.name,
          performedByCode: adminUser.employeeCode,
          note: `[STRES-TESTİ #${i + 1}] Otomatik doğrulama işlemi`,
          isReversed: false,
        });
        if (!trxRes.success) {
          opError = `Hareket kaydı hatası: ${trxRes.error}`;
        }
      }

      const passed = !opError;
      if (passed) {
        metrics.normalPassed += 1;
      } else {
        metrics.normalFailed += 1;
      }
      metrics.expectedStock = expectedBatchA + expectedBatchB + expectedExtraStock;

      pushLog({
        category: 'NORMAL',
        title: `#${i + 1} ${opType} (${delta} Koli)`,
        detail: `${sourceShelf} -> ${targetShelf} | Beklenen toplam stok: ${metrics.expectedStock} Koli`,
        expectedOutcome: 'İşlem veritabanında onaylanmalı',
        actualOutcome: passed
          ? `Başarılı${config.writeTransactions ? ' + Audit kaydedildi' : ''}`
          : `Hata: ${opError}`,
        passed,
        durationMs: Math.round(performance.now() - opStart),
      });

      await sleepWithAbort(stepDelayMs, signal);
    }

    // -------------------------------------------------------------------------
    // AŞAMA 2: KÖTÜ DURUM / İSTİSNA SENARYOLARI (BEKLENTİ: %100 ENGELLEME)
    // -------------------------------------------------------------------------
    const badCaseTemplates = [
      {
        title: 'Negatif stok güncelleme denemesi (quantity = -50)',
        detail: 'PostgreSQL batches.quantity >= 0 CHECK kısıtını test eder.',
        run: async () => {
          const { error } = await sb
            .from('batches')
            .update({ quantity: -50 })
            .eq('batch_id', batchAId);
          return error
            ? { blocked: true, msg: error.message }
            : { blocked: false, msg: 'KRİTİK: Negatif stok veritabanına yazıldı!' };
        },
      },
      {
        title: 'Mükerrer SKU ile çift ürün kaydı denemesi',
        detail: 'Aynı SKU ile ikinci ürün eklenerek UNIQUE kısıtını test eder.',
        run: async () => {
          const { error } = await sb.from('products').insert({
            id: `${productId}-dup`,
            sku: productSku,
            barcode: `${productBarcode}-dup`,
            name: `${productName} Kopya`,
            subtitle: 'Mükerrer Test',
            form: 'Tablet',
            unit: 'Kutu',
            servings_per_unit: 30,
            units_per_carton: 24,
            category: 'Vitamin & Mineral',
            min_critical_stock: 5,
            zone: 'A1',
            storage_condition: 'Oda Sıcaklığı (<25°C)',
          });
          if (!error) {
            await sb.from('products').delete().eq('id', `${productId}-dup`);
            return { blocked: false, msg: 'KRİTİK: Mükerrer SKU kabul edildi!' };
          }
          return { blocked: true, msg: error.message };
        },
      },
      {
        title: 'Aynı ürün + Lot ile mükerrer parti ekleme denemesi',
        detail: 'UNIQUE(product_id, lot_number) kısıtını test eder.',
        run: async () => {
          const { error } = await sb.from('batches').insert({
            batch_id: `${batchAId}-dup`,
            product_id: productId,
            lot_number: lotA,
            expiry_date: expiryDate,
            quantity: 10,
            shelf_location: shelfA,
            is_quarantine: false,
          });
          if (!error) {
            await sb.from('batches').delete().eq('batch_id', `${batchAId}-dup`);
            return { blocked: false, msg: 'KRİTİK: Mükerrer parti kabul edildi!' };
          }
          return { blocked: true, msg: error.message };
        },
      },
      {
        title: 'Olmayan ürün ID ile stok partisi açma denemesi',
        detail: 'FOREIGN KEY (product_id -> products.id) bütünlüğünü test eder.',
        run: async () => {
          const { error } = await sb.from('batches').insert({
            batch_id: `sim-orphan-${runTag.toLowerCase()}`,
            product_id: 'NON-EXISTENT-PRODUCT-99999',
            lot_number: `LOT-ORPHAN-${runTag}`,
            expiry_date: expiryDate,
            quantity: 15,
            shelf_location: shelfA,
            is_quarantine: false,
          });
          if (!error) {
            await sb
              .from('batches')
              .delete()
              .eq('batch_id', `sim-orphan-${runTag.toLowerCase()}`);
            return { blocked: false, msg: 'KRİTİK: Sahipsiz parti kabul edildi!' };
          }
          return { blocked: true, msg: error.message };
        },
      },
      {
        title: 'Negatif miktarla stok hareketi ekleme denemesi (amount = -10)',
        detail: 'transactions.amount >= 0 CHECK kısıtını test eder.',
        run: async () => {
          const { error } = await sb.from('transactions').insert({
            id: `SIM-BAD-NEG-${runTag}`,
            timestamp: formatTransactionTimestamp(),
            type: 'STOK_GİRİŞİ',
            product_sku: productSku,
            product_name: productName,
            lot_number: lotA,
            amount: -10,
            unit: 'Kutu',
            source_shelf: 'Test',
            target_shelf: shelfA,
            user_role: adminUser.role,
            note: 'Kötü durum testi',
            is_reversed: false,
          });
          return error
            ? { blocked: true, msg: error.message }
            : { blocked: false, msg: 'KRİTİK: Negatif hareket miktarı kabul edildi!' };
        },
      },
      {
        title: 'RLS Rol Sahteciliği (Admin oturumuyla Depo Çalışanı rolü enjekte etme)',
        detail:
          'Rol_Bazli_Transaction_Ekleme politikasının sahte user_role değerini reddetmesini sınar.',
        run: async () => {
          const { error } = await sb.from('transactions').insert({
            id: `SIM-BAD-RLS-${runTag}`,
            timestamp: formatTransactionTimestamp(),
            type: 'STOK_GİRİŞİ',
            product_sku: productSku,
            product_name: productName,
            lot_number: lotA,
            amount: 5,
            unit: 'Kutu',
            source_shelf: 'Test',
            target_shelf: shelfA,
            user_role: 'Depo Çalışanı',
            note: 'RLS sahtecilik testi',
            is_reversed: false,
          });
          return error
            ? { blocked: true, msg: error.message }
            : { blocked: false, msg: 'KRİTİK: RLS rol sahteciliği engellenmedi!' };
        },
      },
    ];

    for (let i = 0; i < config.badCaseCount; i++) {
      if (signal.aborted) break;
      const opStart = performance.now();
      const scenario = badCaseTemplates[i % badCaseTemplates.length];
      const result = await scenario.run();

      if (result.blocked) {
        metrics.badCaseBlocked += 1;
      } else {
        metrics.badCaseBypassed += 1;
      }

      pushLog({
        category: 'BAD_CASE',
        title: scenario.title,
        detail: scenario.detail,
        expectedOutcome: 'Veritabanı/RLS işlemi reddetmeli',
        actualOutcome: result.blocked
          ? `ENGELLENDİ (${result.msg})`
          : `ATLATILDI (${result.msg})`,
        passed: result.blocked,
        durationMs: Math.round(performance.now() - opStart),
      });

      await sleepWithAbort(stepDelayMs, signal);
    }

    // -------------------------------------------------------------------------
    // AŞAMA 3: EŞZAMANLILIK (RACE CONDITION) TESTLERİ
    // -------------------------------------------------------------------------
    for (let i = 0; i < config.concurrencyCount; i++) {
      if (signal.aborted) break;
      const opStart = performance.now();
      const raceBatchId = `sim-race-${runTag.toLowerCase()}-${i + 1}`;
      const raceLot = `LOT-RACE-${runTag}-${i + 1}`;
      const raceQty = 10;

      const { error: createRaceErr } = await sb.from('batches').insert({
        batch_id: raceBatchId,
        product_id: productId,
        lot_number: raceLot,
        expiry_date: expiryDate,
        quantity: raceQty,
        shelf_location: shelfA,
        is_quarantine: false,
      });

      if (createRaceErr) {
        metrics.concurrencyFailed += 1;
        pushLog({
          category: 'CONCURRENCY',
          title: `Eşzamanlılık Turu #${i + 1} (Kurulum Hatası)`,
          detail: createRaceErr.message,
          expectedOutcome: '2 paralel çıkıştan yalnızca 1 tanesi geçmeli',
          actualOutcome: `Kurulum hatası: ${createRaceErr.message}`,
          passed: false,
          durationMs: Math.round(performance.now() - opStart),
        });
        await sleepWithAbort(stepDelayMs, signal);
        continue;
      }

      expectedExtraStock += raceQty;

      // Aynı milisaniyede 2 paralel iyimser kilitli (optimistic lock) son-stok çıkışı
      const [res1, res2] = await Promise.all([
        sb
          .from('batches')
          .update({ quantity: 0 })
          .eq('batch_id', raceBatchId)
          .eq('quantity', raceQty)
          .select('batch_id'),
        sb
          .from('batches')
          .update({ quantity: 0 })
          .eq('batch_id', raceBatchId)
          .eq('quantity', raceQty)
          .select('batch_id'),
      ]);

      const win1 = !res1.error && Array.isArray(res1.data) && res1.data.length === 1;
      const win2 = !res2.error && Array.isArray(res2.data) && res2.data.length === 1;
      const winners = (win1 ? 1 : 0) + (win2 ? 1 : 0);

      if (winners >= 1) {
        expectedExtraStock -= raceQty;
      }

      const passed = winners === 1;
      if (passed) {
        metrics.concurrencyPassed += 1;
      } else {
        metrics.concurrencyFailed += 1;
      }
      metrics.expectedStock = expectedBatchA + expectedBatchB + expectedExtraStock;

      pushLog({
        category: 'CONCURRENCY',
        title: `Eşzamanlılık Turu #${i + 1} (2 Paralel Son-Stok Çıkışı)`,
        detail: `${raceLot} (${raceQty} Koli) için Promise.all ile aynı milisaniyede 2 çıkış denendi.`,
        expectedOutcome: '1 işlem başarılı, 1 işlem çakışma ile engellenmeli',
        actualOutcome: passed
          ? '1 Başarılı, 1 Engellendi (Çift çıkış önlendi)'
          : `Beklenmeyen kazanan sayısı: ${winners}`,
        passed,
        durationMs: Math.round(performance.now() - opStart),
      });

      await sleepWithAbort(stepDelayMs, signal);
    }

    // -------------------------------------------------------------------------
    // AŞAMA 4: STOK MUTABAKATI (RECONCILIATION)
    // -------------------------------------------------------------------------
    if (!signal.aborted) {
      const reconStart = performance.now();
      const { data: finalBatches, error: reconErr } = await sb
        .from('batches')
        .select('quantity')
        .eq('product_id', productId);

      if (reconErr) {
        throw new Error(`Mutabakat sorgusu başarısız: ${reconErr.message}`);
      }

      const actualStock = (finalBatches || []).reduce(
        (sum: number, row: any) => sum + Number(row.quantity || 0),
        0
      );
      const expectedStock = expectedBatchA + expectedBatchB + expectedExtraStock;
      const isMatch = actualStock === expectedStock;

      metrics.expectedStock = expectedStock;
      metrics.actualStock = actualStock;
      metrics.reconciliationMatch = isMatch;

      pushLog({
        category: 'RECONCILIATION',
        title: 'Uçtan Uca Stok Mutabakatı',
        detail: `Bot hesabı (${expectedStock} Koli) ile Supabase gerçek toplamı (${actualStock} Koli) karşılaştırıldı.`,
        expectedOutcome: `Sapma = 0 (${expectedStock} Koli)`,
        actualOutcome: isMatch
          ? `%100 Eşleşti (${actualStock} Koli, Sapma: 0)`
          : `UYUŞMAZLIK! Fark: ${actualStock - expectedStock} Koli`,
        passed: isMatch,
        durationMs: Math.round(performance.now() - reconStart),
      });
    }

    metrics.status = signal.aborted ? 'aborted' : 'completed';
    metrics.finishedAt = new Date().toISOString();
    metrics.totalDurationMs = Math.round(performance.now() - runStartedMs);
    return { ...metrics };
  } catch (err: any) {
    metrics.status = 'error';
    metrics.errorMessage = err?.message || String(err);
    metrics.finishedAt = new Date().toISOString();
    metrics.totalDurationMs = Math.round(performance.now() - runStartedMs);
    return { ...metrics };
  }
}

export function buildMarkdownReport(
  metrics: StressTestMetrics,
  logs: TestLogEntry[],
  config: StressTestConfig,
  adminUser: WarehouseUser
): string {
  const normalRate =
    metrics.normalTotal > 0
      ? ((metrics.normalPassed / metrics.normalTotal) * 100).toFixed(1)
      : '100.0';
  const badCaseRate =
    metrics.badCaseTotal > 0
      ? ((metrics.badCaseBlocked / metrics.badCaseTotal) * 100).toFixed(1)
      : '100.0';
  const concRate =
    metrics.concurrencyTotal > 0
      ? ((metrics.concurrencyPassed / metrics.concurrencyTotal) * 100).toFixed(1)
      : '100.0';

  const lines: string[] = [
    '# CareUp / Biorasence WMS — Stres Testi ve Başarı Doğrulama Raporu',
    '',
    `- **Tarih:** ${metrics.startedAt || new Date().toISOString()}`,
    `- **Yürüten Admin:** ${adminUser.name} (${adminUser.employeeCode})`,
    `- **Durum:** ${metrics.status.toUpperCase()}`,
    `- **Hız Modu:** ${config.speed === 'presentation' ? 'Sunum Modu (180ms)' : 'Yüksek Hız'}`,
    `- **Audit (transactions) Kaydı:** ${config.writeTransactions ? 'Açık' : 'Kapalı (Yalnızca Stok/Parti)'}`,
    `- **Toplam Süre:** ${metrics.totalDurationMs} ms`,
    '',
    '## Özet Başarı Ölçütleri (KPI)',
    '',
    '| Ölçüt | Sonuç | Başarı Oranı |',
    '| :--- | :--- | :--- |',
    `| Normal İşlemler (Giriş/Çıkış/Transfer) | ${metrics.normalPassed} / ${metrics.normalTotal} | %${normalRate} |`,
    `| Kötü Durum & RLS Engelleme | ${metrics.badCaseBlocked} / ${metrics.badCaseTotal} Engellendi | %${badCaseRate} |`,
    `| Eşzamanlılık (Race Condition) | ${metrics.concurrencyPassed} / ${metrics.concurrencyTotal} Başarılı | %${concRate} |`,
    `| Stok Mutabakatı | Beklenen: ${metrics.expectedStock ?? '-'} / Gerçek: ${metrics.actualStock ?? '-'} | ${metrics.reconciliationMatch ? '%100 Eşleşti' : 'Uyuşmazlık / Bekliyor'} |`,
    `| Yanıt Süresi | Ortalama: ${metrics.avgLatencyMs} ms | p95: ${metrics.p95LatencyMs} ms |`,
    '',
    '## Adım Adım Test Kayıtları',
    '',
    '| # | Saat | Kategori | İşlem | Beklenen | Gerçekleşen | Durum | Süre (ms) |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
  ];

  for (const log of logs) {
    lines.push(
      `| ${log.stepNumber} | ${log.timestamp} | ${log.category} | ${log.title} | ${log.expectedOutcome} | ${log.actualOutcome.replace(/\|/g, '/')} | ${log.passed ? 'BAŞARILI' : 'BAŞARISIZ'} | ${log.durationMs} |`
    );
  }

  return lines.join('\n');
}

export function buildCsvReport(logs: TestLogEntry[]): string {
  const escapeCsv = (val: string | number | boolean) =>
    `"${String(val).replace(/"/g, '""')}"`;

  const header = [
    'Step',
    'Timestamp',
    'Category',
    'Title',
    'Detail',
    'Expected',
    'Actual',
    'Passed',
    'DurationMs',
  ].join(',');

  const rows = logs.map((log) =>
    [
      log.stepNumber,
      log.timestamp,
      log.category,
      log.title,
      log.detail,
      log.expectedOutcome,
      log.actualOutcome,
      log.passed ? 'PASS' : 'FAIL',
      log.durationMs,
    ]
      .map(escapeCsv)
      .join(',')
  );

  return [header, ...rows].join('\n');
}
