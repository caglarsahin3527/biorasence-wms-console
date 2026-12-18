export type StressTestSpeed = 'presentation' | 'fast';

export type StressTestPresetId = 'quick' | 'presentation' | 'heavy';

export interface StressTestConfig {
  normalCount: number;
  badCaseCount: number;
  concurrencyCount: number;
  speed: StressTestSpeed;
  writeTransactions: boolean;
}

export type LogCategory =
  | 'SETUP'
  | 'NORMAL'
  | 'BAD_CASE'
  | 'CONCURRENCY'
  | 'RECONCILIATION'
  | 'CLEANUP';

export interface TestLogEntry {
  id: string;
  stepNumber: number;
  timestamp: string;
  category: LogCategory;
  title: string;
  detail: string;
  expectedOutcome: string;
  actualOutcome: string;
  passed: boolean;
  durationMs: number;
}

export interface StressTestMetrics {
  status: 'idle' | 'running' | 'completed' | 'aborted' | 'error';
  totalStepsPlanned: number;
  completedSteps: number;
  normalTotal: number;
  normalPassed: number;
  normalFailed: number;
  badCaseTotal: number;
  badCaseBlocked: number;
  badCaseBypassed: number;
  concurrencyTotal: number;
  concurrencyPassed: number;
  concurrencyFailed: number;
  expectedStock: number | null;
  actualStock: number | null;
  reconciliationMatch: boolean | null;
  avgLatencyMs: number;
  p95LatencyMs: number;
  totalDurationMs: number;
  startedAt: string | null;
  finishedAt: string | null;
  errorMessage?: string;
}

export interface TestArtifactSummary {
  id: string;
  sku: string;
  name: string;
  createdAt?: string;
}
