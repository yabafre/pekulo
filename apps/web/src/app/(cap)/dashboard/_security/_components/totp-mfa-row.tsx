"use client";

import { useEffect, useRef, useState, type ComponentRef } from "react";
import { ShieldCheck, ShieldOff } from "lucide-react";
import { useTranslations } from "next-intl";
import { PekuloSettingRow } from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import { TotpEnrollDialog } from "./totp-enroll-dialog";
import { TotpDisableConfirm } from "./totp-disable-confirm";

const FOCUS_RING = {
  outlineWidth: 2,
  outlineColor: "$color",
  outlineStyle: "solid",
  outlineOffset: 2,
} as const;

export interface ActiveTotpFactor {
  id: string;
  friendlyName: string;
}

export interface TotpMfaRowProps {
  initialFactor: ActiveTotpFactor | null;
}

export function TotpMfaRow({ initialFactor }: TotpMfaRowProps) {
  const t = useTranslations("settings.security");
  const [factor, setFactor] = useState<ActiveTotpFactor | null>(initialFactor);
  useEffect(() => {
    setFactor(initialFactor);
  }, [initialFactor]);
  const [enrollOpen, setEnrollOpen] = useState(false);
  const [disableOpen, setDisableOpen] = useState(false);
  const triggerRef = useRef<ComponentRef<typeof View>>(null);

  const restoreFocus = () => {
    requestAnimationFrame(() => triggerRef.current?.focus());
  };

  const handleEnrollOpenChange = (next: boolean) => {
    setEnrollOpen(next);
    if (!next) restoreFocus();
  };

  const handleDisableOpenChange = (next: boolean) => {
    setDisableOpen(next);
    if (!next) restoreFocus();
  };

  const isActive = factor !== null;

  return (
    <>
      <PekuloSettingRow
        label={t("totpLabel")}
        sub={isActive ? t("totpActiveSub") : t("totpInactiveSub")}
        destructive={isActive}
        action={
          <View
            ref={triggerRef}
            render="button"
            onPress={() => (isActive ? setDisableOpen(true) : setEnrollOpen(true))}
            aria-label={isActive ? t("disableAria") : t("enableAria")}
            cursor="pointer"
            backgroundColor="transparent"
            borderWidth={0}
            padding={0}
            style={{ minHeight: 24 }}
            hoverStyle={{ opacity: 0.8 }}
            pressStyle={{ opacity: 0.6 }}
            focusVisibleStyle={FOCUS_RING}
          >
            <Text
              display="flex"
              flexDirection="row"
              alignItems="center"
              gap="$2"
              color={(isActive ? "$danger" : "$colorSecondary") as never}
              fontSize="$caption"
              hoverStyle={isActive ? undefined : { color: "$color" }}
            >
              {isActive ? (
                <ShieldOff size={14} strokeWidth={2} color="currentColor" aria-hidden />
              ) : (
                <ShieldCheck size={14} strokeWidth={2} color="currentColor" aria-hidden />
              )}
              {isActive ? t("disableAction") : t("enableAction")}
            </Text>
          </View>
        }
      />

      <TotpEnrollDialog
        open={enrollOpen}
        onOpenChange={handleEnrollOpenChange}
        onEnrolled={(factorId) => setFactor({ id: factorId, friendlyName: "Pekulo" })}
      />

      {factor && (
        <TotpDisableConfirm
          factorId={factor.id}
          open={disableOpen}
          onOpenChange={handleDisableOpenChange}
          onDisabled={() => setFactor(null)}
        />
      )}
    </>
  );
}
