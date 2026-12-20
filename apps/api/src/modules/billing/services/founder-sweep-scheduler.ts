// apps/api/src/modules/billing/services/founder-sweep-scheduler.ts
// Story 14-4 (ADR-0021). Periodic TTL sweep releasing abandoned Founder
// reservations so spots are freed even if Stripe never delivers
// `checkout.session.expired` or no new checkout triggers inline expiry.

export interface FounderSweepScheduler {
  start(): void;
  stop(): void;
}

export function createFounderSweepScheduler(args: {
  intervalMinutes: number;
  sweep: () => Promise<number>;
}): FounderSweepScheduler {
  const intervalMs = Math.max(1, args.intervalMinutes) * 60_000;
  let timer: ReturnType<typeof setInterval> | null = null;
  let running = false;

  async function runSweep(): Promise<void> {
    if (running) return;
    running = true;
    try {
      await args.sweep();
    } catch (err) {
      console.warn(
        `[billing] founder reservation sweep failed: ${
          err instanceof Error ? err.message : "unknown"
        }`,
      );
    } finally {
      running = false;
    }
  }

  return {
    start() {
      if (timer) return;
      timer = setInterval(() => {
        void runSweep();
      }, intervalMs);
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
