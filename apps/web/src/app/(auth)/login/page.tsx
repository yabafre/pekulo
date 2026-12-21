import { createClient } from "@/lib/supabase/server";
import { getVerifiedTotpFactors, isMfaChallengeRequired } from "@/lib/auth/mfa-aal";
import { AuthForm } from "@/components/auth-form";

export default async function LoginPage() {
  let initialMfaFactorId: string | null = null;
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user && (await isMfaChallengeRequired(supabase, user))) {
    initialMfaFactorId = getVerifiedTotpFactors(user)[0]?.id ?? null;
  }

  return <AuthForm mode="login" initialMfaFactorId={initialMfaFactorId} />;
}
