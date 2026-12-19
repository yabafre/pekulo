import type { Metadata } from "next";
import Link from "next/link";
import { Text, View } from "@pekulo/ui/client";
import { getLegalEntity } from "@/lib/legal/legal-entity";

import styles from "../legal.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Conditions générales de vente",
  description:
    "Conditions générales de vente de Pekulo : tarifs, paiement Stripe, droit de rétractation de 14 jours, médiateur de la consommation et sous-traitants.",
};

export default function CgvPage() {
  const entity = getLegalEntity();
  return (
    <div lang="fr" style={{ display: "contents" }}>
      <View gap="$5">
        <View gap="$1">
          <Text render="h1" fontSize="$h1" fontWeight="600" color="$color">
            Conditions générales de vente
          </Text>
          <Text render="p" fontSize="$xs" color="$colorTertiary">
            Dernière mise à jour : 2026-12-19
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            1. Objet et champ d&apos;application
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Les présentes conditions régissent la vente des abonnements à la plateforme Pekulo,
            éditée par {entity.publisherName} ({entity.legalForm}, SIRET {entity.siret}). Toute
            souscription vaut acceptation sans réserve des présentes CGV. Pekulo est un outil de
            suivi et de planification financière et ne fournit aucun conseil en investissement.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            2. Prix et abonnements
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Offre Gratuite : 0 € (1 cap, 2 paliers, suivi manuel et import CSV). Offre Plus : 69 €
            par an ou 7,99 € par mois (paliers illimités, immobilier net, synchronisation bancaire
            Bridge). Offre Fondateur : 49 € par an, réservée aux 100 premiers abonnés actifs, tarif
            garanti tant que l&apos;abonnement reste actif, avec garantie de remboursement de 30
            jours. Les prix sont indiqués en euros toutes taxes comprises. Toute évolution tarifaire
            est notifiée avant son application et n&apos;affecte pas un tarif Fondateur garanti tant
            que l&apos;abonnement reste actif.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            3. Commande et paiement
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Le paiement est réalisé par carte bancaire via notre prestataire de paiement Stripe
            Payments Europe, Ltd., qui traite les données de paiement en qualité de sous-traitant et
            ne reçoit aucune donnée financière saisie dans Pekulo. L&apos;abonnement est reconduit
            tacitement à l&apos;échéance annuelle ou mensuelle sauf résiliation avant le terme.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            4. Droit de rétractation de 14 jours
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Conformément à l&apos;article L.221-18 du Code de la consommation, tu disposes d&apos;un
            droit de rétractation de 14 jours à compter de la souscription, sans avoir à motiver ta
            décision. En demandant un accès immédiat à l&apos;abonnement, tu reconnais renoncer
            expressément et préalablement à ton droit de rétractation pour le contenu numérique
            fourni immédiatement, conformément à l&apos;article L.221-28 13° du Code de la
            consommation ; cette renonciation est recueillie lors du parcours de paiement et
            confirmée sur support durable conformément à l&apos;article L.221-13 alinéa 2. Pour
            exercer ton droit lorsque la renonciation ne s&apos;applique pas, écris à{" "}
            <a href={`mailto:${entity.contactEmail}`} className={styles.inlineLink}>
              {entity.contactEmail}
            </a>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            5. Résiliation et remboursement
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Tu peux résilier ton abonnement à tout moment depuis les paramètres ; la résiliation
            prend effet à la fin de la période en cours. L&apos;offre Fondateur bénéficie en outre
            d&apos;une garantie de remboursement de 30 jours. Les données restent exportables en
            JSON et supprimables à tout moment.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            6. Médiateur de la consommation
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Conformément à l&apos;article L.612-1 du Code de la consommation, en cas de litige non
            résolu par une réclamation écrite préalable adressée à{" "}
            <a href={`mailto:${entity.contactEmail}`} className={styles.inlineLink}>
              {entity.contactEmail}
            </a>
            , tu peux saisir gratuitement le médiateur de la consommation compétent :{" "}
            {entity.mediatorName}. {entity.mediatorAddress}. Site :{" "}
            <a href={entity.mediatorUrl} rel="noopener noreferrer" className={styles.inlineLink}>
              {entity.mediatorUrl}
            </a>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            7. Données personnelles et sous-traitants
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Les données sont hébergées et traitées avec les sous-traitants suivants : Supabase (base
            de données et authentification), Bridge (agrégation bancaire en lecture seule,
            établissement de paiement agréé ACPR), Vercel (hébergement web), Dokploy (hébergement
            API sur VPS), Stripe (paiement des abonnements) et, uniquement si tu l&apos;actives,
            Mistral AI (catégorisation par IA). Aucune donnée n&apos;est vendue. Voir la politique
            de{" "}
            <Link href="/privacy" className={styles.inlineLink}>
              confidentialité
            </Link>{" "}
            pour l&apos;ensemble des droits RGPD.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            8. Droit applicable
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Les présentes CGV sont soumises au droit français. En cas de litige, une solution
            amiable sera recherchée avant toute action judiciaire, sans préjudice des règles
            impératives de compétence applicables aux consommateurs.
          </Text>
        </View>
      </View>
    </div>
  );
}
