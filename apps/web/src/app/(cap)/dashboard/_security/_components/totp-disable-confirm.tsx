"use client";

import { useState, type CSSProperties } from "react";
import { Loader2, ShieldOff } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  PekuloDialog,
  PekuloDialogCloseX as DialogCloseX,
  pekuloFontSizes,
  pekuloRadius,
  useToast,
} from "@pekulo/ui";
import { Text, View } from "@pekulo/ui/client";
import { useTotpMfa } from "../_hooks/use-totp-mfa";
import styles from "./security-controls.module.css";

const FOCUS_RING = {
  outlineWidth: 2,
  outlineColor: "$color",
  outlineStyle: "solid",
  outlineOffset: 2,
} as const;

const dangerBtn = (disabled: boolean): CSSProperties => ({
  alignSelf: "flex-start",
  display: "inline-flex",
  alignItems: "center",
  gap: 8,
  backgroundColor: "var(--danger)",
  color: "var(--colorOnAccent)",
  height: 40,
  padding: "0 16px",
  borderRadius: pekuloRadius.full,
  border: "none",
  cursor: disabled ? "not-allowed" : "pointer",
  opacity: disabled ? 0.5 : 1,
  fontSize: pekuloFontSizes.bodySm,
  fontWeight: 500,
});

export interface TotpDisableConfirmProps {
  factorId: string;
  open: boolean;
  onOpenChange: (next: boolean) => void;
  onDisabled: () => void;
}

export function TotpDisableConfirm({
  factorId,
  open,
  onOpenChange,
  onDisabled,
}: TotpDisableConfirmProps) {
  const t = useTranslations("settings.security");
  const tCommon = useTranslations("common");
  const toast = useToast();
  const { unenrolling, disableFactor } = useTotpMfa();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const handleClose = (next: boolean) => {
    if (!next) setErrorMessage(null);
    onOpenChange(next);
  };

  const handleConfirm = async () => {
    if (unenrolling) return;
    setErrorMessage(null);
    const res = await disableFactor(factorId);
    if (!res.ok) {
      setErrorMessage(res.message);
      return;
    }
    toast.success(t("disabledToastTitle"), t("disabledToastBody"));
    onDisabled();
    onOpenChange(false);
  };

  return (
    <PekuloDialog open={open} onOpenChange={handleClose}>
      <PekuloDialog.Portal>
        <PekuloDialog.Overlay />
        <PekuloDialog.Content>
          <DialogCloseX />
          <View flexDirection="column" gap="$3" padding="$4">
            <PekuloDialog.Title>{t("disableTitle")}</PekuloDialog.Title>
            <PekuloDialog.Description>{t("disableDescription")}</PekuloDialog.Description>

            {errorMessage && (
              <Text role="alert" color="$danger" fontSize="$caption">
                {errorMessage}
              </Text>
            )}

            <View flexDirection="row" gap="$3" alignItems="center">
              <button
                type="button"
                className={`${styles.focusable} font_body`}
                onClick={() => void handleConfirm()}
                disabled={unenrolling}
                aria-busy={unenrolling}
                style={dangerBtn(unenrolling)}
              >
                {unenrolling ? (
                  <Loader2 size={14} strokeWidth={2} color="currentColor" aria-hidden />
                ) : (
                  <ShieldOff size={14} strokeWidth={2} color="currentColor" aria-hidden />
                )}
                {unenrolling ? t("disabling") : t("confirmDisable")}
              </button>
              <PekuloDialog.Close asChild>
                <View
                  render="button"
                  aria-label={tCommon("cancel")}
                  paddingVertical="$2"
                  cursor="pointer"
                  backgroundColor="transparent"
                  borderWidth={0}
                  style={{ minHeight: 24 }}
                  focusVisibleStyle={FOCUS_RING}
                >
                  <Text
                    color="$colorSecondary"
                    fontSize="$caption"
                    hoverStyle={{ color: "$color" }}
                  >
                    {tCommon("cancel")}
                  </Text>
                </View>
              </PekuloDialog.Close>
            </View>
          </View>
        </PekuloDialog.Content>
      </PekuloDialog.Portal>
    </PekuloDialog>
  );
}
