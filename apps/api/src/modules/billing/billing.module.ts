// apps/api/src/modules/billing/billing.module.ts
// Story 14-4 (ADR-0009, ADR-0021, ADR-0022). Module factory assembling:
//   - repository (Prisma + pg_advisory_xact_lock)
//   - stripeClient (native fetch REST API v1)
//   - service (entitlements, Checkout, Portal, 3-click cancel, webhooks, FR-50 cleanup)
//   - router (oRPC /rpc/v1/billing)
//   - webhookRouter (Elysia POST /internal/stripe/webhook -> webhook_inbox)
//   - founderSweepScheduler (TTL sweep registered in bootstrap/schedulers.ts)

import type { Env } from "../../config/env";
import type { PrismaService } from "../../database";
import type { WebhookInboxEnqueuer } from "../../platform/webhooks";
import { createBillingRepository } from "./billing.repository";
import { createBillingRouter } from "./billing.routes";
import { createBillingService, type BillingService } from "./billing.service";
import {
  createFounderSweepScheduler,
  type FounderSweepScheduler,
} from "./services/founder-sweep-scheduler";
import { createStripeClient, type StripeClient } from "./services/stripe-client";
import { createStripeWebhookRouter } from "./services/stripe-webhook-router";

export interface BillingModule {
  service: BillingService;
  router: ReturnType<typeof createBillingRouter>;
  webhookRouter: ReturnType<typeof createStripeWebhookRouter>;
  founderSweepScheduler: FounderSweepScheduler;
}

export function createBillingModule(deps: {
  prismaService: PrismaService;
  env: Env;
  webhookInbox: WebhookInboxEnqueuer;
  onWebhookEnqueued?: () => void;
  stripeClient?: StripeClient;
}): BillingModule {
  const repository = createBillingRepository({ prismaService: deps.prismaService });
  const stripeClient = deps.stripeClient ?? createStripeClient({ env: deps.env });
  const service = createBillingService({
    repository,
    stripeClient,
    pastDueGraceDays: deps.env.STRIPE_PAST_DUE_GRACE_DAYS,
  });
  const router = createBillingRouter({ service });
  const webhookRouter = createStripeWebhookRouter({
    env: deps.env,
    inbox: deps.webhookInbox,
    onEnqueued: deps.onWebhookEnqueued,
  });
  const founderSweepScheduler = createFounderSweepScheduler({
    intervalMinutes: deps.env.FOUNDER_RESERVATION_SWEEP_MINUTES,
    sweep: () => service.sweepExpiredFounderReservations(),
  });

  return { service, router, webhookRouter, founderSweepScheduler };
}
