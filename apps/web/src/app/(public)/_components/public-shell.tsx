import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./public.module.css";

export interface PublicShellProps {
  children: ReactNode;
}

export function PublicShell({ children }: PublicShellProps) {
  return (
    <div className={`${styles.page} font_body`}>
      <a href="#main-content" className={styles.skipLink}>
        Aller au contenu principal
      </a>
      <div className={styles.container}>
        <header className={styles.header}>
          <Link href="/" className={styles.brand}>
            Pekulo
          </Link>
          <nav aria-label="Navigation principale" className={styles.nav}>
            <Link href="/calculateur" className={styles.navLink}>
              Calculateur
            </Link>
            <Link href="/demo" className={styles.navLink}>
              Démo
            </Link>
            <Link href="/#tarifs" className={styles.navLink}>
              Tarifs
            </Link>
            <Link href="/securite" className={styles.navLink}>
              Sécurité
            </Link>
            <Link href="/login" className={styles.navLink}>
              Se connecter
            </Link>
            <Link href="/signup" className={styles.primaryPill}>
              Commencer gratuitement
            </Link>
          </nav>
        </header>

        <main id="main-content">{children}</main>

        <footer className={styles.footer}>
          <span>
            © {new Date().getFullYear()} Pekulo — Outil de suivi et de planification, sans conseil
            en investissement.
          </span>
          <nav aria-label="Liens de pied de page" className={styles.footerLinks}>
            <Link href="/securite" className={styles.navLink}>
              Sécurité &amp; neutralité
            </Link>
            <Link href="/privacy" className={styles.navLink}>
              Confidentialité
            </Link>
            <Link href="/terms" className={styles.navLink}>
              Conditions
            </Link>
            <Link href="/mentions-legales" className={styles.navLink}>
              Mentions légales
            </Link>
            <Link href="/cgv" className={styles.navLink}>
              CGV
            </Link>
            <Link href="/support" className={styles.navLink}>
              Support
            </Link>
          </nav>
        </footer>
      </div>
    </div>
  );
}
