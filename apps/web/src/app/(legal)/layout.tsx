import Link from "next/link";
import type { ReactNode } from "react";
import { Text, View } from "@pekulo/ui/client";

import styles from "./legal.module.css";

const NAV_ITEMS = [
  { href: "/mentions-legales", label: "Mentions légales", lang: "fr" },
  { href: "/cgv", label: "CGV", lang: "fr" },
  { href: "/privacy", label: "Privacy Policy", lang: "en" },
  { href: "/terms", label: "Terms & Accessibility", lang: "en" },
  { href: "/support", label: "Support", lang: "en" },
  { href: "/account-deletion", label: "Account Deletion", lang: "en" },
] as const;

export default function LegalLayout({ children }: { children: ReactNode }) {
  return (
    <View
      minHeight="100dvh"
      backgroundColor="$background"
      paddingHorizontal="$6"
      paddingVertical="$8"
      alignItems="center"
    >
      <View width="100%" maxWidth={760} gap="$6">
        <View
          render="header"
          flexDirection="row"
          flexWrap="wrap"
          alignItems="center"
          justifyContent="space-between"
          gap="$3"
        >
          <Link href="/" className={styles.brandLink}>
            <Text fontSize="$h2" fontWeight="600" color="$color">
              Pekulo
            </Text>
          </Link>
          <View
            render="nav"
            aria-label="Legal navigation"
            flexDirection="row"
            flexWrap="wrap"
            gap="$4"
          >
            {NAV_ITEMS.map((item) => (
              <Link key={item.href} href={item.href} lang={item.lang} className={styles.navLink}>
                <Text fontSize="$xs" color="$colorSecondary">
                  {item.label}
                </Text>
              </Link>
            ))}
          </View>
        </View>
        <View
          render="main"
          backgroundColor="$backgroundCard"
          borderRadius="$xl"
          padding="$6"
          gap="$5"
        >
          {children}
        </View>
      </View>
    </View>
  );
}
