"use client";

// apps/web/src/app/(cap)/dashboard/_security/_hooks/use-totp-mfa.ts
// Story 14-13 (ADR-0010): client hook orchestrating TOTP enrollment,
// verification, and unenrollment server actions plus RSC refresh.

import { useCallback, useState } from "react";
import { useRouter } from "next/navigation";
import {
  enrollTotpMfa,
  unenrollTotpMfa,
  verifyTotpEnrollment,
  type EnrollTotpResult,
  type UnenrollTotpResult,
  type VerifyTotpResult,
} from "../_actions/mfa-actions";
import { clearPendingMfaPrompt } from "../_components/mfa-post-bank-prompt";

export interface TotpEnrollmentPayload {
  factorId: string;
  qrCode: string;
  secret: string;
}

export function useTotpMfa() {
  const router = useRouter();
  const [enrolling, setEnrolling] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [unenrolling, setUnenrolling] = useState(false);

  const startEnrollment = useCallback(async (): Promise<EnrollTotpResult> => {
    setEnrolling(true);
    try {
      return await enrollTotpMfa();
    } finally {
      setEnrolling(false);
    }
  }, []);

  const confirmEnrollment = useCallback(
    async (factorId: string, code: string): Promise<VerifyTotpResult> => {
      setVerifying(true);
      try {
        const result = await verifyTotpEnrollment({ factorId, code });
        if (result.ok) {
          clearPendingMfaPrompt();
          router.refresh();
        }
        return result;
      } finally {
        setVerifying(false);
      }
    },
    [router],
  );

  const cancelEnrollment = useCallback(async (factorId: string): Promise<void> => {
    // Best-effort cleanup of an unverified factor when closing the dialog.
    await unenrollTotpMfa({ factorId }).catch(() => undefined);
  }, []);

  const disableFactor = useCallback(
    async (factorId: string): Promise<UnenrollTotpResult> => {
      setUnenrolling(true);
      try {
        const result = await unenrollTotpMfa({ factorId });
        if (result.ok) {
          router.refresh();
        }
        return result;
      } finally {
        setUnenrolling(false);
      }
    },
    [router],
  );

  return {
    enrolling,
    verifying,
    unenrolling,
    startEnrollment,
    confirmEnrollment,
    cancelEnrollment,
    disableFactor,
  };
}
