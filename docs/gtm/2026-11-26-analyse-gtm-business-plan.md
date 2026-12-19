# Pekulo — Go-to-Market Analysis & Business Plan

**Date:** 2026-11-26 · **Sources:** video « Comment faire 1M€ en ligne avec l'IA » (Louis Key, 4h56, 2026-09-20) analyzed with ffmpeg + transcript; `coreyhaines31/marketingskills` repo (52 skills); `docs/prd.md`, `docs/grill-summary.md`, `docs/epics.md`, ADR-0015; web research (competitors, market).

> Status: **analysis validated for archiving (2026-11-26)** — open hypotheses remain. Terminology: this report uses "compass" / "milestone" (PRD terms); the app and French copy use **« cap » / « palier »** — see `.agents/product-marketing.md`. Quantitative assumptions tagged **[H]** require validation.

---

## 1. What the video says (and what ffmpeg reveals)

### 1.1 Technical breakdown (ffmpeg / ffprobe)

| Metric                         | Result                                    | Reading                                                                          |
| ------------------------------ | ----------------------------------------- | -------------------------------------------------------------------------------- |
| Duration                       | 17,757 s (4h56)                           | "Bible" format designed for authority, not completion                            |
| Scene changes (threshold 0.30) | 334 total, ≈ 1.1/min                      | Minimalist edit: slides + webcam PiP + Claude/Google Docs screencasts            |
| Intro (0–4 min)                | **5.7 cuts/min**                          | Hook is edited 5× denser than the rest (Stripe proof, promise, "99% will leave") |
| "First €1,000"                 | 124 min = **42% of runtime**, 55% of cuts | The real core of the video: niche, offer, landing, pricing, outreach, content    |
| "10k → 100k"                   | Only 22 min                               | The "scale" section is thin — acts as a teaser for paid coaching                 |
| Silences > 1.5 s               | 32, 118 s total over 5 h                  | Tight jump-cut edit (silences stripped)                                          |
| Integrated loudness            | −24.7 LUFS, LRA 9 LU                      | Calm, uncompressed voice (YouTube normalizes to −14)                             |

Contact sheet (1 frame / 10 min): **lemon yellow / black** palette, one idea per slide ("Pick your vehicle", "A hungry crowd", "The free trap", "Remove · Delegate · Automate", "Theory of constraints"). Low-cost repeatable format for Pekulo content.

### 1.2 Useful frameworks (condensed)

1. **Hungry crowd + "the credit card never lies"**: start from a problem people _already pay for_; competition proves demand.
2. **4 pillars of a profitable model**: scalable · high margins (price 3–10× cost) · urgent problem · high perceived value.
3. **"Remove the word AI" test**: the offer must remain desirable without the tech. Sell the outcome, not the mechanism.
4. **One product, one avatar** before €1M.
5. **Beliefs & awareness levels** (unaware → most aware); **TOFU / MOFU / BOFU**; the more sophisticated the market, the more BOFU you need.
6. **Pricing**: 3 tiers with anchoring, margin ≥ 60–70%, upsell/downsell.
7. **"Hero 100"**: list 20–100 ideal targets, reach out manually for **feedback before money**.
8. **Content**: copy-and-improve viral formats in the niche; structure hook → story → 3 values → CTA; "dream outcome" hook.
9. **Theory of constraints**: the bottleneck is either front-end (acquisition) or back-end (delivery) — exhaust volume then quality before inventing a new strategy.

### 1.3 What does NOT apply to Pekulo

- The entire **B2B drop-servicing** model (€280–1,780 packages, Upwork outsourcing, closing calls). Pekulo is **low-ARPU B2C**: "10 sales × €450 = €5k" becomes "~1,200 paying subscribers".
- **Fake social proof** and outcome promises: **illegal** in personal finance (AMF, 2023 French influencer law, deceptive commercial practices).
- "Post 5–10 times/day": calibrated for a media founder, not a solo developer.
- Zero SaaS metrics (activation, retention, churn, freemium conversion): must source these elsewhere (→ `marketingskills`).

### 1.4 The warning worth taking seriously

> "99% of SaaS will disappear, replaced by Claude" (unsubstantiated opinion).

For Pekulo: a standalone **projection calculator** can be replaced by any LLM in 30 seconds. What cannot: **real synced data** (Bridge), month-by-month history, trust (GDPR, encryption, zero data resale), and the ongoing loop "am I on track?". AI categorization itself is a commodity (Bridge already categorizes) → **do not lead with it as the promise**.

---

## 2. Does Pekulo solve a real problem?

### 2.1 The problem

"I know how much I have, but **I don't know whether I'm on track** to hit my goal (e.g., €500k by 2045 / financial independence). I calculate it in a spreadsheet I never keep up to date."

### 2.2 Tests

| Test                                        | Verdict                           | Rationale                                                                                                                                                       |
| ------------------------------------------- | --------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Credit card (do people already pay?)        | ✅ Yes                            | Finary Plus ~€120–150/yr, Bankin' Plus ~€40/yr and Pro ~€100/yr, ProjectionLab (US FIRE planner) ~$100–130/yr                                                   |
| Identifiable hungry crowd                   | ✅ Yes                            | ~7.3M PEAs (Banque de France, end-2025), ~1.2M active retail investors per quarter and record new ETF investors (AMF, H1 2026)                                  |
| Problem size × frequency (`marketing-plan`) | ⚠️ **Big problem, low frequency** | Users check trajectory 1×/month, not 1×/day → churn risk; requires a recurring loop (bank sync, milestone alerts, monthly sign-off)                             |
| "Remove the word AI"                        | ✅ Passes                         | "Know in 5 seconds if you'll reach €500k by 2045" stands without AI                                                                                             |
| Differentiation                             | ⚠️ Fragile                        | Finary already covers "see everything in one place" + goals; the differentiator (compass + milestones as primary axis) is real but must be **the sole promise** |
| AI moat                                     | ⚠️ Medium                         | Holds via real synced data + trust, not via UI or AI                                                                                                            |

**Verdict:** yes, Pekulo solves a real, monetizable problem — **but a "Finary-class" scope (budget + stocks + crypto + real estate) dilutes the promise**. Both the video and `product-marketing` converge: one promise, one avatar.

---

## 3. Done vs remaining

### 3.1 Product (done — solid)

Compass + milestones (Epic 1), accounts, portfolio with lots and 4 price tiers, crypto, real estate + mortgage + rental, transactions + CSV import, Bridge bank sync (Epic 5), routed LLM categorization (Epic 6), dashboard + projection (Epic 7), encrypted offline PWA (Epic 9), GDPR export/deletion (Epic 11), iOS/Android mobile app in progress (Epic 10).

### 3.2 Go-to-market (nothing exists yet)

| Item                       | Current repo state                                        | `marketingskills` skill                                        |
| -------------------------- | --------------------------------------------------------- | -------------------------------------------------------------- |
| Written positioning / ICP  | ❌ No `.agents/product-marketing.md`                      | `product-marketing` (foundation read by all others)            |
| Landing page               | ❌ `apps/web/src/app/page.tsx` redirects to `/login`      | `copywriting`, `cro`, `site-architecture`                      |
| Waitlist / email capture   | ❌                                                        | `lead-magnets`, `signup`                                       |
| Product analytics          | ❌ No analytics dependency installed                      | `analytics`, `conversion-tracking`                             |
| Pricing / billing          | ❌ Neither Stripe nor RevenueCat; pricing deferred in PRD | `pricing`, `paywalls`                                          |
| Customer research          | ❌ Persona #1 = founder only                              | `customer-research`                                            |
| Content / SEO              | ❌                                                        | `content-strategy`, `free-tools`, `programmatic-seo`, `ai-seo` |
| Store listings             | ❌ (Epic 10 in progress)                                  | `aso`                                                          |
| Launch                     | ❌                                                        | `launch`, `directory-submissions`                              |
| Referrals / retention      | ❌                                                        | `referrals`, `churn-prevention`, `emails`                      |
| Production Bridge contract | ⏳ Blocker (ADR-0015) — per-user cost unknown             | —                                                              |

---

## 4. Target audience & prospects

### 4.1 ICP (single starting avatar)

**"The methodical investor with a number in mind"** — age 25–40, white-collar/tech/freelance, income €35–80k, already investing (PEA ETFs, Trade Republic, some crypto, sometimes rental property), interested in FIRE, maintains a **projection spreadsheet** that goes stale. Awareness level: _problem aware_ (knows they want a goal), low _solution awareness_ for a dedicated compass tool.

**Anti-persona:** beginner with no savings (needs budgeting, not a compass), active day trader, net worth > €2M (wants a human wealth advisor).

### 4.2 Where to find them

- Communities: `r/vosfinances`, French-speaking FIRE communities, personal-finance Discords, Finary forum (with tact).
- French personal-finance YouTube / podcasts (partnerships, niche sponsorships later).
- FIRE spreadsheet users: offering **spreadsheet import** = switching hook.
- Search: « calcul indépendance financière », « combien pour vivre de ses rentes », « simulateur FIRE France » → free tool.

### 4.3 B2B2C option ("hungry crowd with purchasing power" from the video)

Independent financial advisors (CGP) and personal-finance coaches: a shared compass with clients (cf. ProjectionLab Pro ~$549/yr/advisor). 10× higher ticket, but **out of scope today** (single-user RLS; multi-user excluded from PRD until V3). Keep as a pivot if B2C stalls.

---

## 5. Offer & pricing

### 5.1 Principles retained (`pricing` skill + video)

- Prosumer → **~€10/month** band; avoid the "€2.99 trap" (false traction, impossible to raise later).
- Anchor **between the next-best alternative and perceived value**: below Finary Plus, above Bankin' Plus.
- **Variable cost (Bridge) sits behind the paywall**: free costs near zero, paid covers sync.
- Show the paywall **after the "aha" moment** (compass set + first progress percentage), never during onboarding.

### 5.2 Proposal [H]

| Tier                                                                                                                                         | Price                                                                                                       | Included                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| **Free**                                                                                                                                     | €0                                                                                                          | 1 compass, 2 milestones, manual entry + CSV import, simple projection                                                           |
| **Plus** _(recommended)_                                                                                                                     | **€7.99/mo or €69/yr**                                                                                      | Bridge bank sync, unlimited milestones, real estate + mortgage, crypto, auto-categorization, monthly sign-off, milestone alerts |
| **Founding Member** _(pre-sale, **100 seats** — aligned 2026-11-27 with `plan-50-clients-janvier-2027.md`, replaces "200 seats / lifetime")_ | **€49/yr** _(rate locked while subscription stays active — no lifetime offer due to recurring Bridge cost)_ | Full Plus — serves as the **"credit card" test** before public launch                                                           |

Later: scenarios (optimistic/realistic/pessimistic, PRD Phase 3) as a "Pro" tier ~€12.99/mo or upsell.

---

## 6. Business plan & profitability

### 6.1 Costs [H]

| Line item                              | Amount                                                    | Source                                     |
| -------------------------------------- | --------------------------------------------------------- | ------------------------------------------ |
| Infra (Dokploy VPS + Supabase)         | ~€25–50/month                                             | PRD B3 (< €25/month for 100 users)         |
| Store developer accounts               | Apple €99/yr + Google $25 one-time                        | —                                          |
| Domain, transactional email, analytics | ~€20/month                                                | —                                          |
| **Bridge**                             | **unknown — assumption €0.50–1/synced user/month**        | ADR-0015: quote required from Bridge sales |
| Payment processing fees                | Stripe ~1.5% + €0.25; stores 15% (Small Business Program) | —                                          |

### 6.2 Unit economics (annual Plus subscriber)

- €69 incl. VAT → ~€57.50 excl. VAT (20% VAT) → net of fees (50% web / 50% stores mix) ≈ **€52/yr ≈ €4.35/month**
- − Bridge [H] €1/month → **contribution ≈ €3.35/month/subscriber** (~77% gross margin, above the video's 60–70% floor)
- Free user (no sync): a few cents/month

### 6.3 Thresholds

| Net monthly target             | Paying subscribers needed | Free users at 2.1% (RevenueCat freemium median) | Trials at 10.7% (hard-paywall trial → paid median) |
| ------------------------------ | ------------------------- | ----------------------------------------------- | -------------------------------------------------- |
| Cover infra (~€100)            | **~30**                   | ~1,400                                          | ~280                                               |
| €1,000 (video milestone 1)     | **~300**                  | ~14,300                                         | ~2,800                                             |
| €3,000 (modest founder salary) | **~900**                  | ~43,000                                         | ~8,400                                             |
| €10,000 (video milestone 2)    | **~3,000**                | ~143,000                                        | ~28,000                                            |

**Conclusion:** Pekulo can break even **quickly** (tiny fixed costs, ~30 paying users), but **supporting a founder takes ~1,000 paying users** — a **distribution** problem, not a product problem. Theory of constraints: the bottleneck is 100% front-end.

Levers ordered by impact: (1) **14-day free Plus trial with a hard paywall on sync** rather than pure freemium (~5× median conversion), (2) annual default, (3) referrals, (4) price — raise once conversion > 40% or monthly churn < 3%.

---

## 7. How to sell it

### 7.1 Messaging

- **Promise (FR):** « Sache en 5 secondes si tu es dans les temps pour ton objectif. »
- **Old way / new way:** the spreadsheet you forget → a compass that updates itself from your accounts.
- **Belief chain to establish** (video method): "I want financial freedom" → "I need a number and a date" → "I must measure my gap every month" → "a spreadsheet doesn't stick" → "Pekulo does it automatically without selling my data."
- **Never say:** return promises, "get rich", buy recommendations, gain testimonials.

### 7.2 Channels (€0 budget → organic first)

| Stage      | Channel                                                                                                     | Mechanism                                               | Skill                            |
| ---------- | ----------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------- |
| TOFU       | **Free « Calculateur de boussole » tool** without signup (target capital, horizon, required monthly effort) | SEO + sharing; CTA « suis ta boussole automatiquement » | `free-tools`, `programmatic-seo` |
| TOFU       | "Yellow slide" carousels / shorts (1 idea = 1 slide): « Combien pour être rentier à 45 ans ? »              | "Dream outcome" hook (no return promises)               | `social`, `video`                |
| MOFU       | "Month-end close" newsletter (method, not advice)                                                           | Retention + trust                                       | `emails`                         |
| BOFU       | Landing + honest comparison vs spreadsheet / Finary                                                         | Conversion                                              | `copywriting`, `competitors`     |
| Activation | 3-step onboarding (compass → milestone → 1 account) = PRD J1                                                | Aha moment                                              | `onboarding`, `paywalls`         |
| Referral   | 1 free month per paying referral                                                                            | Viral loop                                              | `referrals`                      |
| Stores     | Optimized App Store / Google Play listing                                                                   | ASO                                                     | `aso`                            |

### 7.3 "Hero 100" adapted

Recruit **100 beta testers by hand** (`r/vosfinances`, FIRE Discords): goal = feedback + customer verbatims (for `product-marketing`), then offer them the Founding Member plan.

---

## 8. 90-day plan (AARRR)

| Weeks                 | Actions                                                                                                         | Exit criterion                       |
| --------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| **1–2 · Unblock**     | Sign Bridge and get **per-user cost**; write `.agents/product-marketing.md`; install analytics (EU, consent)    | Unit cost known; positioning written |
| **3–4 · Foundations** | Landing + waitlist (replaces `/login` redirect); public free calculator; 15–20 interviews (`customer-research`) | 300 waitlist signups                 |
| **5–8 · Velocity**    | 3 content pieces/week (TOFU/BOFU); Hero 100 private beta; **Founding Member €49/yr pre-sale** (Stripe)          | **≥ 50 pre-sales**                   |
| **9–12 · Compound**   | Public opening (ramp b); 14-day trial + sync paywall; referrals; store launch (`launch`, `aso`)                 | ≥ 150 paying, monthly churn < 5%     |

**Stop / pivot trigger:** fewer than 20 pre-sales from 1,000+ landing visitors → rework the promise, or explore the B2B2C advisor pivot.

---

## 9. Non-negotiable regulatory guardrails

- Pekulo remains a **tracking + planning tool**, never investment advice (CIF/AMF status); Epic 12 "advisory" stays internal.
- Zero return promises, zero gain testimonials, zero artificial urgency.
- Mandatory disclosures for creator promotions (2023 French influencer law).
- Bridge agent relationship formalized contractually before any production traffic (DR-9 / ADR-0015).
- GDPR: analytics consent, EU-hosted data, export/deletion already shipped (highlight as proof of trust).

---

## 10. `marketingskills` execution order

`product-marketing` → `customer-research` → `competitors` → `pricing` → `free-tools` → `copywriting` + `cro` (landing) → `analytics` → `onboarding` + `paywalls` → `launch` + `aso` → `referrals` → `churn-prevention` → `marketing-plan` (12-month consolidation).

On the Cadenz side: every engineering deliverable (landing, calculator, paywall, Stripe/RevenueCat) goes through a story. Formalize an **Epic 13 "Go-to-market"** via `cadenz-course`/`cadenz-epics`.

---

## Sources

- Video: https://youtu.be/Uh9A_E4ik-0 (Louis Key)
- https://github.com/coreyhaines31/marketingskills
- Finary: https://finary.com/en/pricing · https://lemediadelinvestisseur.fr/avis-et-test/finary-reduction-et-avis-sur-les-abonnements/ · https://community.finary.com/t/finary-trop-cher/29930/64
- Bankin': https://apps.apple.com/fr/app/id447040033 · https://www.moneyvox.fr/epargne/bankin
- ProjectionLab: https://projectionlab.com/pricing · https://robberger.com/projectionlab-review
- RevenueCat, State of Subscription Apps 2026: https://www.revenuecat.com/state-of-subscription-apps-2026/
- Banque de France, PEA 2025: https://www.banque-france.fr/fr/statistiques/epargne/plan-depargne-en-actions-2025
- AMF, retail investors: https://www.amf-france.org/fr/actualites-publications/actualites/le-nombre-dinvestisseurs-particuliers-sur-les-marches-atteint-un-nouveau-record-au-premier-semestre
