import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "./(public)/_components/public-shell";
import { WaitlistForm } from "./(public)/_components/waitlist-form";
import styles from "./(public)/_components/public.module.css";
import { FunnelPageView } from "@/components/funnel-page-view";

export const metadata: Metadata = {
  title: "Pekulo — Fixe ton cap financier",
  description:
    "Fixe ton cap. Chaque mois, Pekulo te dit si tu es dans les temps — avec tes vrais comptes, et sans jamais te vendre un placement.",
};

const FAQ_ITEMS = [
  {
    q: "Pekulo peut-il déplacer mon argent ou passer des ordres ?",
    a: "Non, jamais. Pekulo est un outil de suivi et de planification uniquement. La connexion bancaire passe par Bridge (établissement de paiement agréé ACPR) en lecture seule.",
  },
  {
    q: "Comment Pekulo gagne-t-il sa vie ?",
    a: "Uniquement grâce aux abonnements. Zéro placement vendu, zéro rétrocommission, zéro revente de données. Ton intérêt et le nôtre restent alignés.",
  },
  {
    q: "Mes données sont-elles chiffrées ?",
    a: "Tes données transitent en TLS et sont chiffrées au repos (AES-256 sur Postgres, blind index HMAC sur les IBAN, cache hors-ligne chiffré). Les calculs de trajectoire tournant côté serveur, Pekulo n'est pas zero-knowledge — tout est détaillé sur la page Sécurité.",
  },
  {
    q: "Puis-je partir facilement si j'arrête Pekulo ?",
    a: "Oui. Export JSON complet et suppression en cascade de ton compte en un clic depuis les paramètres, en moins de 60 secondes.",
  },
] as const;

export default function LandingPage() {
  return (
    <PublicShell>
      <FunnelPageView event="landing_view" />
      {/* 1. Promise / Hero */}
      <section className={styles.section} aria-labelledby="hero-title">
        <h1 id="hero-title" className={styles.heroTitle}>
          Fixe ton cap. Chaque mois, sache si tu es dans les temps.
        </h1>
        <p className={styles.heroSub}>
          Pekulo relie ton objectif d&apos;indépendance financière à tes vrais comptes — épargne,
          bourse, crypto et immobilier net — sans jamais te vendre un placement.
        </p>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 28 }}>
          <Link href="/signup" className={styles.primaryPill}>
            Commencer gratuitement
          </Link>
          <Link href="/calculateur" className={styles.secondaryPill}>
            Calculer mon cap
          </Link>
          <Link href="/demo" className={styles.secondaryPill}>
            Essayer la démo
          </Link>
          <Link href="#waitlist" className={styles.secondaryPill}>
            Offre Fondateur — 49 €/an
          </Link>
        </div>
      </section>

      {/* 2. Old vs New way */}
      <section className={styles.section} aria-labelledby="compare-title">
        <h2 id="compare-title" className={styles.sectionTitle}>
          Pourquoi les outils existants laissent un vide
        </h2>
        <div className={styles.gridTwo}>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Avant Pekulo</h3>
            <p className={styles.muted} style={{ margin: 0, lineHeight: 1.6, fontSize: 14 }}>
              Les simulateurs FIRE gratuits calculent un objectif sans jamais voir tes vrais
              comptes. Les agrégateurs affichent ton patrimoine sans te dire si tu tiens ton cap —
              et finissent par te vendre leurs propres placements. Les tableurs finissent abandonnés
              au bout de trois mois.
            </p>
          </div>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 10px", fontSize: 16 }}>Avec Pekulo</h3>
            <p
              style={{
                margin: 0,
                lineHeight: 1.6,
                fontSize: 14,
                color: "var(--colorSecondary)",
              }}
            >
              Ton cap structure chaque écran. Chaque mois, tes comptes, tes lignes d&apos;actifs et
              ton immobilier net mettent à jour un verdict clair : dans les temps, ou l&apos;écart
              mensuel exact à combler — selon tes propres hypothèses.
            </p>
          </div>
        </div>
      </section>

      {/* 3. Three differentiators (zero AI mention) */}
      <section className={styles.section} aria-labelledby="diff-title">
        <h2 id="diff-title" className={styles.sectionTitle}>
          Trois engagements, rien de superflu
        </h2>
        <div className={styles.gridThree}>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Un vrai verdict mensuel</h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
              « Tu atteins ton cap en 2041 » ou « Il manque 230 € / mois ». Des paliers
              intermédiaires et une clôture mensuelle pour garder le rythme.
            </p>
          </div>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Neutre par construction</h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
              Zéro placement vendu, zéro commission d&apos;affiliation, zéro conseil
              d&apos;investissement. Pekulo est financé uniquement par ses utilisateurs.
            </p>
          </div>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Tout ton patrimoine compte</h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.55 }}>
              Comptes bancaires, PEA, CTO, crypto, import CSV (dont Trade Republic) et immobilier
              net après crédit restant dû.
            </p>
          </div>
        </div>
      </section>

      {/* 4. Verdict preview (illustrative example, DR-1..DR-3 safe) */}
      <section className={styles.section} aria-labelledby="verdict-title">
        <h2 id="verdict-title" className={styles.sectionTitle}>
          Ton cap lisible en 5 secondes
        </h2>
        <p className={styles.sectionSub}>
          Exemple illustratif basé sur des hypothèses saisies par l&apos;utilisateur (ceci ne
          constitue pas un conseil en investissement ni une promesse de rendement).
        </p>
        <div className={styles.card}>
          <div className={styles.gridThree}>
            <div>
              <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                Patrimoine net suivi
              </p>
              <p className={styles.tabular} style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>
                180 400 €
              </p>
              <p
                className={`${styles.gain} ${styles.tabular}`}
                style={{ margin: "6px 0 0", fontSize: 13 }}
              >
                +2 781 € vs plan 12 mois
              </p>
            </div>
            <div>
              <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                Progression vers le cap
              </p>
              <p className={styles.tabular} style={{ margin: 0, fontSize: 28, fontWeight: 600 }}>
                36,1 %
              </p>
              <p className={styles.muted} style={{ margin: "6px 0 0", fontSize: 13 }}>
                Cap 500 000 € · Horizon 2042
              </p>
            </div>
            <div>
              <p className={styles.muted} style={{ margin: "0 0 4px", fontSize: 13 }}>
                Verdict mensuel
              </p>
              <p className={styles.gain} style={{ margin: 0, fontSize: 18, fontWeight: 600 }}>
                Tu atteins ton cap en 2041
              </p>
              <p className={styles.muted} style={{ margin: "6px 0 0", fontSize: 13 }}>
                Prochain palier : 250 000 € en 2031
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* 5. Pricing */}
      <section id="tarifs" className={styles.section} aria-labelledby="pricing-title">
        <h2 id="pricing-title" className={styles.sectionTitle}>
          Tarifs simples et transparents
        </h2>
        <p className={styles.sectionSub}>
          Commence gratuitement. L&apos;offre Fondateur est limitée aux 100 premiers abonnés — tarif
          garanti tant que ton abonnement reste actif.
        </p>
        <div className={styles.gridThree}>
          <div className={styles.card}>
            <p className={styles.muted} style={{ margin: "0 0 6px", fontSize: 13 }}>
              Gratuit
            </p>
            <p
              className={styles.tabular}
              style={{ margin: "0 0 16px", fontSize: 32, fontWeight: 600 }}
            >
              0 €
            </p>
            <ul
              style={{
                margin: "0 0 24px",
                paddingLeft: 18,
                color: "var(--colorSecondary)",
                fontSize: 14,
                lineHeight: 1.7,
              }}
            >
              <li>1 cap financier et 2 paliers</li>
              <li>Saisie manuelle et import CSV</li>
              <li>Suivi portefeuille &amp; comptes</li>
              <li>Export JSON RGPD complet</li>
            </ul>
            <Link href="/signup" className={styles.secondaryPill} style={{ width: "100%" }}>
              Créer un compte gratuit
            </Link>
          </div>

          <div className={styles.cardElevated}>
            <p style={{ margin: "0 0 6px", fontSize: 13, fontWeight: 600 }}>
              Fondateur · 100 places
            </p>
            <p
              className={styles.tabular}
              style={{ margin: "0 0 4px", fontSize: 32, fontWeight: 600 }}
            >
              49 €{" "}
              <span className={styles.muted} style={{ fontSize: 15, fontWeight: 400 }}>
                / an
              </span>
            </p>
            <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 12 }}>
              Tarif garanti à vie tant que l&apos;abonnement reste actif · Garantie 30 jours
            </p>
            <ul
              style={{
                margin: "0 0 24px",
                paddingLeft: 18,
                color: "var(--colorSecondary)",
                fontSize: 14,
                lineHeight: 1.7,
              }}
            >
              <li>Tout Pekulo Plus inclus</li>
              <li>Synchronisation bancaire Bridge</li>
              <li>Paliers illimités &amp; immobilier net</li>
              <li>Clôture &amp; digest mensuel du cap</li>
              <li>Accès direct au fondateur</li>
            </ul>
            <Link href="#waitlist" className={styles.primaryPill} style={{ width: "100%" }}>
              Réserver ma place Fondateur
            </Link>
          </div>

          <div className={styles.card}>
            <p className={styles.muted} style={{ margin: "0 0 6px", fontSize: 13 }}>
              Plus
            </p>
            <p
              className={styles.tabular}
              style={{ margin: "0 0 4px", fontSize: 32, fontWeight: 600 }}
            >
              69 €{" "}
              <span className={styles.muted} style={{ fontSize: 15, fontWeight: 400 }}>
                / an
              </span>
            </p>
            <p className={styles.muted} style={{ margin: "0 0 16px", fontSize: 12 }}>
              ou 7,99 € / mois · résiliation en 3 clics
            </p>
            <ul
              style={{
                margin: "0 0 24px",
                paddingLeft: 18,
                color: "var(--colorSecondary)",
                fontSize: 14,
                lineHeight: 1.7,
              }}
            >
              <li>Synchronisation bancaire Bridge</li>
              <li>Paliers illimités &amp; immobilier net</li>
              <li>Clôture mensuelle &amp; digest du 1er</li>
              <li>Export JSON &amp; réversibilité totale</li>
            </ul>
            <Link href="#waitlist" className={styles.secondaryPill} style={{ width: "100%" }}>
              Rejoindre la liste d&apos;attente
            </Link>
          </div>
        </div>
      </section>

      {/* 6. Waitlist capture */}
      <section id="waitlist" className={styles.section} aria-labelledby="waitlist-title">
        <div className={styles.card}>
          <h2 id="waitlist-title" className={styles.sectionTitle}>
            Rejoins la liste d&apos;attente Fondateur
          </h2>
          <p className={styles.sectionSub}>
            Laisse ton e-mail pour être prévenu à l&apos;ouverture des 100 places à 49 €/an. Zéro
            spam, désinscription en un clic.
          </p>
          <WaitlistForm source="landing_waitlist" />
        </div>
      </section>

      {/* 7. FAQ */}
      <section className={styles.section} aria-labelledby="faq-title">
        <h2 id="faq-title" className={styles.sectionTitle}>
          Questions fréquentes
        </h2>
        <div className={styles.gridTwo}>
          {FAQ_ITEMS.map((item) => (
            <div key={item.q} className={styles.card}>
              <h3 style={{ margin: "0 0 8px", fontSize: 15 }}>{item.q}</h3>
              <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                {item.a}
              </p>
            </div>
          ))}
        </div>
        <p style={{ marginTop: 20, fontSize: 14 }}>
          <Link href="/securite" className={styles.inlineLink}>
            Lire la page Sécurité, neutralité et réversibilité →
          </Link>
        </p>
      </section>

      {/* 8. Founder */}
      <section className={styles.section} aria-labelledby="founder-title">
        <div className={styles.card}>
          <h2 id="founder-title" className={styles.sectionTitle}>
            Qui est derrière Pekulo ?
          </h2>
          <p style={{ margin: 0, color: "var(--colorSecondary)", fontSize: 15, lineHeight: 1.65 }}>
            Je m&apos;appelle Alex, développeur indépendant en France. J&apos;ai construit Pekulo
            d&apos;abord pour suivre mon propre cap financier sans tableur bricolé et sans me faire
            démarcher des placements. Si tu as une question ou un retour, écris-moi directement à{" "}
            <a href="mailto:contact@pekulo.app" className={styles.inlineLink}>
              contact@pekulo.app
            </a>
            .
          </p>
        </div>
      </section>
    </PublicShell>
  );
}
