import type { Metadata } from "next";
import Link from "next/link";
import { getLegalEntity } from "@/lib/legal/legal-entity";
import { PublicShell } from "../_components/public-shell";
import styles from "../_components/public.module.css";

export const metadata: Metadata = {
  title: "Sécurité, neutralité et réversibilité — Pekulo",
  description:
    "Architecture de sécurité vérifiée de Pekulo : accès bancaire lecture seule ACPR via Bridge, chiffrement au repos, isolement par utilisateur, neutralité et engagement de réversibilité 90 jours.",
};

export default function SecurityPage() {
  const { securityEmail } = getLegalEntity();
  return (
    <PublicShell>
      <section className={styles.section} aria-labelledby="security-title">
        <h1 id="security-title" className={styles.heroTitle}>
          Sécurité, neutralité et réversibilité
        </h1>
        <p className={styles.heroSub}>
          Voici exactement ce que Pekulo fait aujourd&apos;hui pour protéger tes données — sans
          jargon marketing ni promesse impossible.
        </p>
      </section>

      <section className={styles.section} aria-labelledby="controls-title">
        <h2 id="controls-title" className={styles.sectionTitle}>
          Ce qui est en place dans le code
        </h2>
        <div className={styles.gridTwo}>
          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
              Accès bancaire en lecture seule (Bridge · ACPR)
            </h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              La synchronisation bancaire passe par Bridge, établissement de paiement agréé par
              l&apos;ACPR. Pekulo ne peut jamais initier de virement ni passer d&apos;ordre, ne
              stocke aucun identifiant bancaire ni token OAuth bancaire, et te laisse révoquer une
              connexion en un clic.
            </p>
          </div>

          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Chiffrement en transit et au repos</h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              Toutes les communications passent en TLS 1.2+. La base Postgres est chiffrée au repos
              (AES-256), les IBAN ne sont jamais stockés en clair (index aveugle HMAC-SHA-256 par
              utilisateur), et le cache hors-ligne de la PWA est chiffré localement puis effacé à la
              déconnexion.
            </p>
          </div>

          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>Isolement strict par utilisateur</h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              Chaque table contenant des données utilisateur applique le Row-Level Security (RLS)
              audité automatiquement en intégration continue, complété par des règles de lint
              imposant le filtrage par utilisateur sur chaque requête API et des journaux
              d&apos;erreurs purgés de toute donnée personnelle (PII).
            </p>
          </div>

          <div className={styles.card}>
            <h3 style={{ margin: "0 0 8px", fontSize: 16 }}>
              Ce que Pekulo n&apos;est pas (transparence)
            </h3>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
              Pekulo ne prétend pas au chiffrement de bout en bout (zero-knowledge) : les calculs de
              cap, la détection de virements internes et la synchronisation bancaire tournent côté
              serveur pour fonctionner même quand tu es hors ligne.
            </p>
          </div>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="neutrality-title">
        <div className={styles.gridTwo}>
          <div className={styles.card}>
            <h2 id="neutrality-title" className={styles.sectionTitle}>
              Neutralité totale
            </h2>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
              Pekulo ne vend aucun produit financier, ne touche aucune rétrocommission et ne revend
              jamais tes données. L&apos;application ne fournit aucun conseil en investissement et
              ne formule aucune promesse de rendement.
            </p>
          </div>

          <div className={styles.card}>
            <h2 className={styles.sectionTitle}>Engagement de réversibilité (90 jours)</h2>
            <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
              À tout moment, tu peux exporter l&apos;intégralité de tes données en JSON ou supprimer
              ton compte en cascade en moins de 60 secondes. Si Pekulo devait fermer un jour :
              préavis de 90 jours, export complet garanti, remboursement au prorata des abonnements
              annuels en cours, et publication du code source en open-source.
            </p>
          </div>
        </div>
      </section>

      <section className={styles.section} aria-labelledby="disclosure-title">
        <h2 id="disclosure-title" className={styles.sectionTitle}>
          Divulgation responsable
        </h2>
        <p className={styles.muted} style={{ margin: "0 0 12px", fontSize: 14, lineHeight: 1.65 }}>
          Si tu penses avoir découvert une vulnérabilité dans Pekulo, écris-nous à{" "}
          <a href={`mailto:${securityEmail}`} className={styles.inlineLink}>
            {securityEmail}
          </a>
          . Nous nous engageons à accuser réception sous 72 heures et à coordonner la divulgation
          dans un délai maximal de 90 jours, en travaillant de bonne foi avec toi pour corriger le
          problème avant toute publication.
        </p>
        <p className={styles.muted} style={{ margin: 0, fontSize: 14, lineHeight: 1.65 }}>
          Dans le cadre d&apos;une recherche de sécurité menée de bonne foi et sans nuire aux
          utilisateurs ni aux services, nous considérons tes tests comme autorisés et nous
          n&apos;engagerons pas de poursuites à ton encontre. Les détails de notre politique sont
          publiés dans{" "}
          {/* oxlint-disable-next-line nextjs/no-html-link-for-pages -- static text/plain asset, avoid RSC prefetch/navigation */}
          <a href="/.well-known/security.txt" className={styles.inlineLink}>
            /.well-known/security.txt
          </a>
          .
        </p>
      </section>

      <section className={styles.section}>
        <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
          <Link href="/signup" className={styles.primaryPill}>
            Commencer gratuitement
          </Link>
          <Link href="/#waitlist" className={styles.secondaryPill}>
            Rejoindre la liste d&apos;attente Fondateur
          </Link>
        </div>
      </section>
    </PublicShell>
  );
}
