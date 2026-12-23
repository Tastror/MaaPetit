import { useEffect } from 'react';
import { useAppStore } from '@/stores/appStore';
import type { AggregatorSource } from '@/types/config';
import type { SubscriptionResult } from '@/aggregator/subscriptionSettlement';
import { beginSubscriptionNotification } from '@/services/subscriptionNotification';
import { loggers } from '@/utils/logger';
import { isTauri } from '@/utils/paths';
import { captureMarketBatch, marketWindow } from './marketBatch';

const endpoints = { shopping: 'shop_items', vegetablePrice: 'vegetable_prices' } as const;
type Kind = keyof typeof endpoints;
type Plan = NonNullable<Awaited<ReturnType<typeof beginSubscriptionNotification>>>;

// Match the host's pre-submission lease: ten sequential 20s lookups plus IPC overhead.
// Once the host has the request it owns delivery and the original receipt still settles.
const LOOKUP_BUDGET_MS = 4 * 60_000;
// After submission the host keeps its slot for 120s. Detach the waiter at
// expiry, but let even a late receipt settle against the original request ID.
const SUBMISSION_LIFETIME_MS = 120_000;
const RETRY_MS = 5 * 60_000;

interface Check {
  source: AggregatorSource;
  checkedAt: number;
  requestId: string;
  current(): boolean;
  submit(title: string, content: string): Promise<SubscriptionResult>;
}

export interface MarketPolicy<T> {
  kind: Kind;
  intervalMs: number;
  minWakeMs?: number;
  due(now: number): T | undefined;
  run(input: T, check: Check): Promise<'retry' | 'done'>;
}

async function release(plan: Plan) {
  try {
    await plan.cancel();
  } catch (error) {
    loggers.app.warn('聚合站通知计划暂时无法释放:', error);
  }
}

function startCheck<T>(policy: MarketPolicy<T>, input: T, checkedAt: number) {
  const batch = captureMarketBatch(endpoints[policy.kind], checkedAt);
  const controller = new AbortController();
  const { signal } = controller;
  let deadline = checkedAt + LOOKUP_BUDGET_MS;
  const current = () => !signal.aborted && batch.current() && Date.now() < deadline;
  let plan: Plan | undefined;
  let submitted = false;
  function relinquish() {
    if (plan) void release(plan);
    plan = undefined;
  }
  const stopped = new Promise<'retry' | 'done'>(resolve => {
    signal.addEventListener('abort', () => {
      batch.release();
      if (!submitted) relinquish();
      resolve(submitted ? 'done' : 'retry');
    }, { once: true });
  });
  let timer = setTimeout(() => controller.abort(), LOOKUP_BUDGET_MS);

  async function run() {
    const grant = await beginSubscriptionNotification(policy.kind);
    if (!grant) return 'unavailable' as const;
    plan = grant;
    if (!current()) return 'retry' as const;
    const result = await policy.run(input, {
      source: batch.source, checkedAt, requestId: grant.requestId, current,
      async submit(title, content) {
        if (!current() || submitted) return false;
        submitted = true;
        clearTimeout(timer);
        deadline = Date.now() + SUBMISSION_LIFETIME_MS;
        timer = setTimeout(() => controller.abort(), SUBMISSION_LIFETIME_MS);
        const { outcome } = await grant.submit(title, content);
        return outcome === 'unconfirmed' ? outcome : outcome === 'accepted';
      },
    });
    return !submitted && !current() ? 'retry' as const : result;
  }

  async function complete() {
    try {
      // A grant can arrive after cleanup. Its owner still releases it exactly once.
      return await Promise.race([run().finally(relinquish), stopped]);
    } catch (error) {
      loggers.app.warn('聚合站提醒暂时无法发送:', policy.kind, error);
      return 'retry' as const;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  return {
    result: complete(),
    sameWindow: batch.current,
    stop: () => controller.abort(),
    // A suspended page can receive focus before its timeout fires.
    wake: () => {
      if (Date.now() >= deadline || (!submitted && !batch.current())) controller.abort();
    },
  };
}

export function useMarketPolling<T>(policy: MarketPolicy<T>) {
  // The initial store has a temporary CN source until the host and saved settings load.
  const ready = useAppStore(state => state.configPersistenceReady);
  useEffect(() => {
    if (!ready || !isTauri()) return;
    const endpoint = endpoints[policy.kind];
    let active = true;
    let running: ReturnType<typeof startCheck> | undefined;
    let nextCheck = 0;
    let lastWindow = marketWindow(endpoint);
    async function check() {
      if (!active) return;
      if (running) {
        running.wake();
        return;
      }
      const now = Date.now();
      const stamp = marketWindow(endpoint, now);
      if (stamp !== lastWindow) nextCheck = 0;
      lastWindow = stamp;
      if (now < nextCheck) return;
      const input = policy.due(now);
      if (input === undefined) return;
      const checkInFlight = startCheck(policy, input, now);
      running = checkInFlight;
      const result = await checkInFlight.result;
      running = undefined;
      if (!active) return;
      if (!checkInFlight.sameWindow()) {
        nextCheck = 0;
        void check();
      } else if (result !== 'unavailable') {
        nextCheck = Date.now() + (result === 'retry' ? RETRY_MS : policy.minWakeMs ?? 0);
      }
    }

    const onWake = () => { void check(); };
    const onVisible = () => { if (document.visibilityState === 'visible') onWake(); };
    // A Strict Mode mount may be cleaned up synchronously.
    queueMicrotask(onWake);
    const timer = window.setInterval(onWake, policy.intervalMs);
    window.addEventListener('focus', onWake);
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      active = false;
      running?.stop();
      window.clearInterval(timer);
      window.removeEventListener('focus', onWake);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [policy, ready]);
}
