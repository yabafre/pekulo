// apps/web/src/app/(cap)/dashboard/_security/_components/security-section.tsx
// Story 14-13 (FR-46 / NFR-11 / AC-1). Server Component: reads verified TOTP
// factors from Supabase Auth behind the httpOnly session guard and renders the
// Settings → Sécurité section.

import { getTranslations } from "next-intl/server";
import { Section } from "@pekulo/ui";
import { View } from "@pekulo/ui/client";
import { createClient } from "@/lib/supabase/server";
import { getVerifiedTotpFactors } from "@/lib/auth/mfa-aal";
import { TotpMfaRow } from "./totp-mfa-row";

export async function SecuritySection() {
  const t = await getTranslations("settings.security");
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const verifiedFactor = getVerifiedTotpFactors(user)[0] ?? null;

  return (
    <div id="securite">
      <Section ariaLabel={t("title")} title={t("title")}>
        <View flexDirection="column">
          <TotpMfaRow
            initialFactor={
              verifiedFactor
                ? {
                    id: verifiedFactor.id,
                    friendlyName: verifiedFactor.friendly_name ?? "Pekulo",
                  }
                : null
            }
          />
        </View>
      </Section>
    </div>
  );
}
