# Pekulo — Plan: "50 Paying Clients by January 31, 2027"

**Date:** 2026-11-26 · **Horizon:** 9 weeks (Nov 26, 2026 → Jan 31, 2027)
**Complements:** `docs/gtm/2026-11-26-analyse-gtm-business-plan.md` · **Marketing context:** `.agents/product-marketing.md` (v2)

> Quantitative assumptions are tagged **[H]**. Every engineering change goes through an Cadenz story (proposed Epic 13 in §5).

---

## 1. Verdict

**Achievable, under three conditions:**

1. **Sell what already exists.** The product is ready: the Cap screen shows « Tu atteins ton cap en {year} » / « Il manque {amount} / mois ». Only the **buying path** is missing: landing page, payment, onboarding.
2. **A time-limited founding offer**, sold directly (web + Stripe), without waiting for mobile app stores.
3. **Ride the January reset:** New Year financial resolutions lift buying intent. The « Fixe ton cap 2027 » campaign targets that peak.

**What NOT to do before January:** new scope features (AV-detail, PER, scenarios, advisory LLM), app store publishing, paid ads.

**"Cash-flow positive":** 50 × €49 = **€2,450 incl. VAT (~€2,040 excl. VAT)**. That covers roughly 2 years of infrastructure (~€70–100/month) plus the Apple developer license. **Condition:** the production Bridge contract must not impose a monthly minimum that erodes margin (see §7).

---

## 2. Competition and white space

| Player                                                                                       | What they do well                                             | Where they leave a gap                                                                                                                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Finary** (Lite ~€55/yr, Plus ~€150/yr, Pro ~€350/yr)                                       | Broad aggregation, community, Monte Carlo "Predict" simulator | **Accumulation** projection yielding an age, not a **monthly gap to plan**. Recurring complaints: sync (Trade Republic, neobanks), silent price hikes, limited rental real estate. **Now sells its own financial products** (Finary Life with BlackRock/Generali, crypto fees 0.99–1.49%): neutrality conflict. |
| **Bankin'** (Plus ~€40/yr, Pro ~€100/yr)                                                     | Budgeting, categorization (same parent company as Bridge)     | No goal-based wealth steering.                                                                                                                                                                                                                                                                                  |
| **Free FIRE simulators** (S'investir, Invesse, France FIRE, Simulateur FIRE, MyFinanceTools) | Target capital computation, scenarios, tax modeling           | **Hypothetical:** zero real data, zero month-by-month tracking.                                                                                                                                                                                                                                                 |
| **Spreadsheets** (Avenue des Investisseurs, Sinvestir)                                       | Full control, free                                            | Manual entry, abandoned after a few months.                                                                                                                                                                                                                                                                     |
| **Open source** (Wealthfolio, FIRE Tracker)                                                  | Privacy                                                       | No French bank sync, technical setup.                                                                                                                                                                                                                                                                           |

**The white space:** nobody links **a FIRE target to your real accounts, month after month**, in a **neutral** way. Simulators have the target without the data. Finary has the data without the target, and sells investments.

---

## 3. Positioning

**Category:** your financial independence copilot (search shelf: « suivi FIRE », « simulateur indépendance financière », « alternative Finary »).

**Promise (FR product copy):**

> **« Fixe ton cap. Chaque mois, Pekulo te dit si tu es dans les temps — avec tes vrais comptes, et sans jamais te vendre un placement. »**

**Three differentiators, and nothing else:**

| #   | Differentiator                                                                                        | Proof in product                                        | Against whom                                        |
| --- | ----------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------- |
| 1   | **Real monthly verdict**: « Tu atteins ton cap en 2041 » / « Il manque 230 € / mois »                 | `hypothesis.verdict.*`, milestones, monthly sign-off    | Simulators (hypothetical), Finary (Monte Carlo age) |
| 2   | **Neutral by construction**: zero investments sold, zero commissions, on-device or self-hosted AI     | No investment sales module; opt-in LLM routing (Epic 6) | Finary Life, Finary crypto fees                     |
| 3   | **All of your wealth counts**, including net rental real estate after mortgage and Trade Republic CSV | Epics 3, 4, 5                                           | Known Finary weaknesses (rental, TR sync)           |

**"Remove the word AI" test passed:** AI appears in none of the three.

---

## 4. What to fix or add in the product

> **Triage addendum 2026-11-27 (`docs/triage-decision.md`):** before opening pre-sale, prepend **Lot A (hardening bugs)** to Epic 13 — hashed `userId` logs (NFR-25), dedicated `ADVISORY_ENCRYPTION_KEY`, strict EU advisory endpoint + opt-in check, global CORS + rate-limit on `apps/api`, DB persistence of Bridge webhook before `204`, FX accuracy on web/mobile Portfolio + `fxSource` badge, HMAC blind index on IBAN — plus **real-euros (inflation-adjusted) projection + pessimistic/realistic/optimistic range** (B2).

Ranked by impact on January sales. Sizes: S ≈ ½–1 day, M ≈ 2–3 days **[H]**.

### P0 — without this, nobody can pay (ship before Dec 14)

| Story                                                                                                                                                             | Why                                                                                                                                                 | Size |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---- |
| **13-1 Landing + pricing page** (replaces `/` → `/login` redirect)                                                                                                | No storefront = no sales. Structure: promise → old vs new way → 3 differentiators → verdict screenshot → pricing → FAQ (security, neutrality) → CTA | M    |
| **13-2 Stripe checkout + entitlements** (Checkout, webhook → `subscription` table, `plan` flag)                                                                   | Collect revenue. _No-code fallback for first 10 buyers: Stripe Payment Link + manual activation_                                                    | M    |
| **13-3 Onboarding to verdict**: target (with « calcule ton cap à partir de tes dépenses » helper, adjustable 25× rule) → 1 milestone → 1 account or CSV → verdict | "Aha" moment must happen in under 3 minutes; today the Cap screen stays empty until a milestone exists                                              | M    |
| **13-4 Legal notice, T&Cs (CGV), withdrawal right, invoices**                                                                                                     | Legally required to sell an online subscription (14-day withdrawal right, explicit waiver for immediate access)                                     | S    |
| **13-5 Funnel measurement** (EU analytics, consent)                                                                                                               | Without measurement, impossible to see where drop-off happens                                                                                       | S    |

### P1 — stand out and retain customers (before Jan 1)

| Story                                                                                                                                                      | Why                                                                                                  | Size |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---- |
| **13-6 Public « Quel est ton cap ? » calculator** (no account, same projection engine)                                                                     | Lead magnet + SEO + shareable content; converts visitors from free simulators                        | M    |
| **13-7 Monthly Cap digest email** (sent 1st of month: verdict, monthly gap, next milestone)                                                                | Solves low-frequency usage and brings users back monthly. First send on Jan 1 serves as launch event | M    |
| **13-8 Shareable card + referrals** (« Je suis à 34 % de mon cap 2045 », **zero amounts**) + 1 free month per referral                                     | Privacy-respecting viral loop                                                                        | S    |
| **13-9 Paywall**: Free = 1 target, 2 milestones, manual entry & CSV; Plus = bank sync, unlimited milestones, real estate, monthly digest, monthly sign-off | Puts variable cost (Bridge) behind the paywall. Shown after the verdict, never before                | S    |

### Quick copy/trust fixes

- Copy: « de votre cap » → « de ton cap » (consistent informal French _tutoiement_ throughout).
- "Security & neutrality" page: read-only access, ACPR-licensed aggregator, encryption, GDPR export & deletion, "zero investments sold". Answers objection #1.

### First-customer trust & security

A customer granting bank access to an unknown solo-founder app has three fears: **"is my data safe?"**, **"can I leave easily?"**, **"what if Pekulo shuts down?"**. Each needs a concrete answer **before** checkout.

**Already shipped (showcase, do not rebuild):** Bridge connection revocation, last-sync timestamp & expired-SCA alert, full JSON export, cascading account deletion, encryption at rest (AES-256), encrypted offline cache, per-user isolation (audited RLS), 12-char min passwords & login rate limiting, PII scrubbing in error logs, backup restore drill, AI transparency notice.

#### A. Legal obligations — blocking to take payments (in 13-2 / 13-4)

| Item                                                                                                                                                                       | Why                                                                                                                  | Where                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| **Online "3-click" cancellation**, permanently visible button                                                                                                              | Mandatory in France since 2023 for online subscriptions (Law 2022-1158, Decree 2023-417)                             | 13-2: Stripe Customer Portal + « Résilier » link in Settings |
| **Consumer mediator** designated and cited (website, CGV)                                                                                                                  | Mandatory in French B2C (Consumer Code art. L.612-1); paid pro membership                                            | 13-4                                                         |
| **14-day withdrawal right** + express waiver for immediate access                                                                                                          | Distance sale of digital services                                                                                    | 13-4 (30-day guarantee already covers this commercially)     |
| **Legal notice + CGV** (publisher, SIRET, hosts)                                                                                                                           | Mandatory                                                                                                            | 13-4                                                         |
| **Custom SMTP** (Brevo/Resend, SPF + DKIM domain)                                                                                                                          | **Without it, Supabase's built-in sender caps at 2 emails/hour and signups fail** (`docs/security.md`, "Auth flows") | Ops, before opening waitlist                                 |
| **Open GDPR items** from `docs/rgpd-readiness.md` — verified privacy policy, Supabase & Bridge DPAs, public subprocessor list, analytics consent (or cookieless analytics) | GDPR applies from the first user other than the founder                                                              | Ops + 13-4                                                   |

#### B. Account security — baseline expected of a financial app

| Story                              | Scope                                                                                                                                                                                     | Size | Target |
| ---------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------ |
| **13-10 Two-factor auth + alerts** | App-based TOTP 2FA (supported by Supabase Auth), prompted right after first bank link. Alert emails: new bank link, password change, expired SCA (90 days)                                | M    | Dec 21 |
| **13-11 Discreet mode**            | Eye toggle hiding amounts (total wealth only, or all), persisted. Finary already has it; essential for shareable cards and screenshots                                                    | S    | Dec 21 |
| **13-12 Perimeter hardening**      | Publish `/.well-known/security.txt` and vulnerability disclosure page; verify HSTS preload _(note 2026-11-27: nonce CSP already served in **enforced** mode in `headers.ts`, story 11-7)_ | S    | Dec 14 |

Later (after 50 clients): Face ID / PIN lock on mobile.

**Encryption and hardened security:** see `docs/spikes/2026-11-26-securite-chiffrement-rust.md`. That document adds 4 stories:

- 13-15: per-user encryption and crypto-shredding, before Jan 1 (supersedes standalone IBAN encryption);
- 13-16: cross-user isolation tests, before Dec 14;
- 13-17: CI security pipeline, before Dec 14;
- 13-18: visible security log, before Jan 1.

The same document rules out full E2EE and Rust for the launch window.

#### C. Pre-purchase trust

| Story                                                | Scope                                                                                                                                                                                                                                                                                                                                  | Size | Target         |
| ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | -------------- |
| **13-13 Demo mode**                                  | « Essaie avec un patrimoine fictif »: verdict, milestones, and monthly digest on sample data **without connecting anything**. Removes fear #1 before signup                                                                                                                                                                            | M    | Dec 14         |
| **13-14 "Security, neutrality, reversibility" page** | Lists the real measures above; read-only via Bridge (ACPR-licensed payment institution); hosting region (**verify in Supabase**); zero data resale; zero investments sold. **Reversibility commitment**: if Pekulo shuts down, 90-day notice, full export, prorated refund, open-source release (consistent with PRD open-source ramp) | S    | Dec 14         |
| Founder face                                         | Who is behind it, photo, direct contact, public roadmap and changelog                                                                                                                                                                                                                                                                  | —    | Landing (13-1) |

#### D. Reassurance during the first weeks (no code)

- **Free personal onboarding** for founding members: 15-min video call to set up their target together. Also the best source of customer verbatims.
- **Private founders channel** (Discord or WhatsApp) with a 24-business-hour response commitment.
- **Incident transparency:** in-app banner when Bridge is unavailable (already exists), email if an incident affects data.
- **« Comment c'est calculé »:** link under the verdict explaining assumptions (return rate, monthly contribution) and reminding users it is not financial advice. An opaque verdict creates anxiety.
- **Consistent tone:** the « Vos données » section in Settings uses formal _vouvoiement_ (« Saisissez… ») while the rest of the app uses informal _tutoiement_. Harmonize.

### Scope freeze until 50 clients

Advisory LLM (Epic 12), AV-detail, PER, multiple scenarios, crypto via API, app store publishing. Exception: in-progress Android parity (10-6) may finish, but does not gate sales.

---

## 5. Launch offer

|           | Founding Member 2027                                 | After Jan 31         |
| --------- | ---------------------------------------------------- | -------------------- |
| Price     | **€49/year**, locked while subscription stays active | €69/year or €7.99/mo |
| Seats     | **100**, with a real live counter                    | —                    |
| Guarantee | 30-day money-back guarantee                          | 14 days (statutory)  |
| Bonus     | Direct founder access (feedback), name in credits    | —                    |

- **No lifetime offer:** Bridge sync incurs recurring monthly cost forever.
- **Real urgency:** end date and 100-seat cap are genuine. No fake countdown timers.

---

## 6. Week-by-week plan

**Target funnel [H]:** ~5,000 visitors → ~600 signups (waitlist or account) → ~250 targets set → **50 paying** (≈ 8% of signups, realistic for a founding offer to a warm audience).

| Week          | Product (Cadenz)                                                                                              | Acquisition / sales                                                                                                                                                    | Measurable goal             |
| ------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| **Nov 26–30** | Decisions: pricing, Bridge status, Stripe account, consumer mediator, custom SMTP. `cadenz-epics` for Epic 13 | "Hero 100" list: 100 targeted people (network, FIRE communities, Discords, LinkedIn). First "building Pekulo in public" post                                           | 100 names listed            |
| **Dec 1–7**   | 13-1 landing with waitlist, 13-5 analytics                                                                    | 10 × 15-min interviews (verbatims for copy). LinkedIn & X posts; one high-value post on r/vosfinances **strictly respecting self-promo rules**                         | 150 waitlist signups        |
| **Dec 8–14**  | 13-2 payment + cancellation, 13-4 legal, 13-3 onboarding, 13-13 demo mode, 13-14 security page, 13-12 CSP     | **Open founding offer** to waitlist and personal network (1-on-1 messages, no mass blasts)                                                                             | **10 paying**               |
| **Dec 15–21** | 13-6 public calculator, 13-9 paywall, 13-10 2FA + alerts, 13-11 discreet mode                                 | Content series « Combien pour ton cap 2027 ? » (slide carousels). Outreach to 10 French personal-finance micro-creators (20–30% affiliate, influencer-law disclosures) | 300 signups · **20 paying** |
| **Dec 22–31** | 13-7 monthly digest (first send Jan 1), 13-8 shareable card                                                   | « Fixe ton cap 2027 » campaign: waitlist email (D-7, D-1)                                                                                                              | **30 paying**               |
| **Jan 1–7**   | Fixes                                                                                                         | **Public launch day**: monthly digest sent, posts, communities, Indie Hackers / LinkedIn                                                                               | 500 signups · **40 paying** |
| **Jan 8–31**  | Funnel-driven iterations                                                                                      | Personal follow-ups, referrals, **real** testimonials (with consent), "founding offer ends Jan 31" reminders                                                           | **50 paying**               |

**Warning signals & pivots:**

- Fewer than 150 signups by Dec 7 → channel problem: more direct outreach, fewer broadcast posts.
- Fewer than 10 paying by Dec 21 → offer problem: revisit promise or price (test €39), re-interview unconverted signups.
- Activation (target set) below 40% of signups → onboarding problem (13-3) before anything else.

**Founder rhythm (adapted from the video method):** 3-hour morning block for product, 1-hour afternoon block for acquisition (outreach, content). Measure every Monday.

---

## 7. Risks and open decisions

| Risk                                                            | Impact                                          | Mitigation                                                                                                                                                                       |
| --------------------------------------------------------------- | ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Production Bridge contract unsigned** or high monthly minimum | No real bank sync, or negative unit margin      | Sell founding offer on **target + CSV + real estate**, announce bank sync "upon activation", with refund if delayed. **Never** sell an unavailable feature without disclosing it |
| **GDPR with real users**                                        | Legal blocker (`v1-definition-of-done.md` l.37) | DPAs with Supabase, Bridge, host, email provider; up-to-date privacy policy (page already exists)                                                                                |
| **Legal entity**                                                | Cannot collect revenue                          | Registered entity with SIRET, VAT regime verified, Stripe account under entity name (founder action)                                                                             |
| **Community rules** (Reddit, forums)                            | Ban, spammer reputation                         | Contribute before promoting; frame as a "dev retrospective" rather than an ad                                                                                                    |
| **Financial regulation**                                        | AMF sanctions                                   | Zero return promises, zero investment advice, zero gain testimonials; mandatory disclosures with creators                                                                        |
| **Solo bandwidth** (dev + marketing)                            | Schedule slips                                  | Scope freeze (§4); manual Stripe Payment Link if 13-2 slips                                                                                                                      |

---

## 8. Marketing skills execution order

`copywriting` + `cro` (13-1) → `pricing` (founding offer) → `onboarding` (13-3) → `paywalls` (13-9) → `free-tools` (13-6) → `emails` (13-7, January campaign) → `referrals` (13-8) → `launch` (Jan 1) → `customer-research` (December interviews).

---

## Sources

- Finary pricing & complaints: https://www.noun-partners.com/analyses/avis-finary · https://magicienimpots.com/finary/finary-avis/ · https://community.finary.com/t/50-de-hausse-silencieuse-pour-un-service-non-tenu/40070
- Finary Predict: https://community.finary.com/t/predict-planifiez-votre-independance-financiere-exclu/4613 · https://sapians.com/blog/simulateur-independance-financiere
- French FIRE simulators: https://sinvestir.fr/simulateur-independance-financiere/ · https://invesse.fr/outils/simulateur-fire/ · https://myfinancetools.io/fr/suivi-independance-financiere/
- Spreadsheets: https://avenuedesinvestisseurs.fr/outils/ · https://sinvestir.fr/?p=31750
- Open source: https://korben.info/wealthfolio-suivi-portefeuille-bourse-crypto.html · https://github.com/funappi/Fire-tracker
- Bridge (no public per-user pricing): https://www.bridgeapi.io/solutions/rapprochement-bancaire-automatise-en-continu/agregateur-de-compte · https://get.bridgeapi.io/
- French online cancellation law: https://www.economie.gouv.fr/dgccrf/actualites/resilier-ses-contrats-conclus-sur-internet-est-desormais-plus-facile · https://www.inc-conso.fr/content/vous-pouvez-resilier-votre-contrat-dabonnement-en-quelques-clics
- Consumer mediation: https://entreprendre.service-public.gouv.fr/vosdroits/F33338?profil=societe · https://www.economie.gouv.fr/dgccrf/les-fiches-pratiques/la-mediation-de-la-consommation-ce-que-vous-devez-savoir
- Finary discreet mode: https://finary.com/fr/actualites-produit/mai-2021 · https://community.finary.com/t/fonctionalite-choix-masquer-total-patrimoine-seulement-tout-masquer/40227
- FIRE interest in France (OpinionWay, 18% of working adults): https://finalib.fr/blog/patrimoine-epargne/fire-mouvement-2026-independance-financiere-france-strategie
