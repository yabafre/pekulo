import type { PrismaService } from "../../database";
import type { WaitlistSource } from "@pekulo/validators";

export interface WaitlistCreateResult {
  status: "created" | "already_registered";
}

export interface WaitlistRepository {
  register(input: {
    email: string;
    consentedAt: Date;
    source: WaitlistSource;
  }): Promise<WaitlistCreateResult>;
}

export function createWaitlistRepository(deps: {
  prismaService: PrismaService;
}): WaitlistRepository {
  return {
    async register(input) {
      // Idempotent insert: unique constraint on email guarantees concurrent
      // duplicate submissions never create duplicate rows or 500.
      const existing = await deps.prismaService.client.waitlistEntry.findUnique({
        where: { email: input.email },
        select: { id: true },
      });
      if (existing) {
        return { status: "already_registered" };
      }
      try {
        await deps.prismaService.client.waitlistEntry.create({
          // `id` is injected at runtime by the prefixed-ids Prisma extension ("wle_<base62>").
          data: {
            email: input.email,
            consentedAt: input.consentedAt,
            source: input.source,
          } as unknown as Parameters<
            typeof deps.prismaService.client.waitlistEntry.create
          >[0]["data"],
          select: { id: true },
        });
        return { status: "created" };
      } catch (err) {
        // Handle race condition where two identical requests pass findUnique simultaneously.
        if (
          typeof err === "object" &&
          err !== null &&
          "code" in err &&
          (err as { code?: unknown }).code === "P2002"
        ) {
          return { status: "already_registered" };
        }
        throw err;
      }
    },
  };
}
