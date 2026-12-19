import type { Metadata } from "next";
import Link from "next/link";
import { Text, View } from "@pekulo/ui/client";
import { getLegalEntity } from "@/lib/legal/legal-entity";

import styles from "../legal.module.css";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Mentions légales",
  description:
    "Mentions légales de Pekulo : éditeur, SIRET, hébergement, propriété intellectuelle, médiation de la consommation et mesure d'audience sans cookies.",
};

export default function MentionsLegalesPage() {
  const entity = getLegalEntity();
  return (
    <div lang="fr" style={{ display: "contents" }}>
      <View gap="$5">
        <View gap="$1">
          <Text render="h1" fontSize="$h1" fontWeight="600" color="$color">
            Mentions légales
          </Text>
          <Text render="p" fontSize="$xs" color="$colorTertiary">
            Dernière mise à jour : 2026-12-19
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            1. Éditeur du site
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            {entity.publisherName} — {entity.legalForm}. SIRET : {entity.siret}. Adresse :{" "}
            {entity.publisherAddress}. Responsable de la publication : {entity.publicationDirector}.
            Contact :{" "}
            <a href={`mailto:${entity.contactEmail}`} className={styles.inlineLink}>
              {entity.contactEmail}
            </a>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            2. Hébergement
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            {entity.hostName}. {entity.hostAddress}. Pour toute question relative à
            l&apos;hébergement ou aux données :{" "}
            <a href={`mailto:${entity.privacyEmail}`} className={styles.inlineLink}>
              {entity.privacyEmail}
            </a>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            3. Propriété intellectuelle
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            L&apos;ensemble des textes, interfaces, logos et éléments logiciels de Pekulo sont
            protégés par le droit de la propriété intellectuelle. Toute reproduction ou
            représentation non autorisée est interdite. Les données que tu saisis restent ta
            propriété et peuvent être exportées à tout moment en JSON.
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            4. Responsabilité et liens
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Pekulo est un outil de suivi et de planification financière, sans conseil en
            investissement, juridique ou fiscal. Les liens externes ne sauraient engager la
            responsabilité de l&apos;éditeur quant à leur contenu. Voir aussi les{" "}
            <Link href="/cgv" className={styles.inlineLink}>
              conditions générales de vente
            </Link>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            5. Données personnelles et mesure d&apos;audience
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Les données personnelles sont traitées conformément au RGPD et à la politique de{" "}
            <Link href="/privacy" className={styles.inlineLink}>
              confidentialité
            </Link>
            . La mesure du tunnel de conversion est sans cookie, sans traceur publicitaire et sans
            donnée personnelle : seuls des événements anonymes et agrégés sont enregistrés, et
            aucune information n&apos;est transmise à des tiers. Tu peux refuser cette mesure à tout
            moment via les signaux de confidentialité de ton navigateur (Do Not Track ou Global
            Privacy Control). Contact confidentialité :{" "}
            <a href={`mailto:${entity.privacyEmail}`} className={styles.inlineLink}>
              {entity.privacyEmail}
            </a>
            .
          </Text>
        </View>

        <View render="section" gap="$2">
          <Text render="h2" fontSize="$h3" fontWeight="600" color="$color">
            6. Médiation de la consommation
          </Text>
          <Text render="p" fontSize="$bodySm" color="$colorSecondary">
            Conformément à l&apos;article L.612-1 du Code de la consommation, tout consommateur peut
            recourir gratuitement à un médiateur de la consommation en cas de litige non résolu par
            une réclamation écrite préalable adressée à{" "}
            <a href={`mailto:${entity.contactEmail}`} className={styles.inlineLink}>
              {entity.contactEmail}
            </a>
            . Médiateur compétent : {entity.mediatorName}. {entity.mediatorAddress}. Site :{" "}
            <a href={entity.mediatorUrl} rel="noopener noreferrer" className={styles.inlineLink}>
              {entity.mediatorUrl}
            </a>
            .
          </Text>
        </View>
      </View>
    </div>
  );
}
