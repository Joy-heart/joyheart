# JoyHeart Membership Feature Matrix

**Status:** Product proposal for review — not a published offer  
**Scope:** Free, Premium, and Elite membership packaging  
**Rule:** This document does not activate paid plans, set live prices, or grant entitlements.

## Product principles

1. Free members must be able to create a complete profile, discover people, match, communicate, and use essential safety controls.
2. Paid plans sell convenience, discovery depth, visibility, and richer personalisation — never safety, consent, privacy, or the ability to form a genuine connection.
3. A paid feature must be enforced by a server-authoritative entitlement. Hiding a button is not access control.
4. Avoid pay-to-win ranking that silently suppresses Free members or makes matching feel dishonest.
5. Do not promise a match, reply, date, relationship, or outcome in exchange for payment.
6. Keep existing matching, messaging, calls, and the approved mobile inbox experience stable while monetisation is introduced.

## Proposed tier positioning

| Tier | Role | Value promise |
| --- | --- | --- |
| Free | Core membership | Meet people and build genuine connections without paying. |
| Premium | More control | Discover more efficiently and understand interest in your profile. |
| Elite | High-touch discovery | Advanced discovery tools and additional visibility controls for highly engaged members. |

## Proposed feature matrix

| Capability | Free | Premium | Elite |
| --- | --- | --- | --- |
| Create and edit profile | Included | Included | Included |
| Profile photos and interests | Included | Included | Included |
| Core discovery and matching | Included | Included | Included |
| Like and match interactions | Fair-use baseline | Higher allowance, subject to abuse controls | Highest allowance, subject to abuse controls |
| Messaging after a valid match | Included | Included | Included |
| Voice notes and calls where available | Included | Included | Included |
| Block, report, unmatch, and safety tools | Always included | Always included | Always included |
| Privacy and consent controls | Always included | Always included | Always included |
| Advanced discovery filters | Basic filters | Expanded filters | Expanded filters |
| See members who liked you | Limited preview only if privacy-safe | Full list | Full list plus prioritisation tools |
| Discovery visibility controls | Standard | Optional profile highlight credits | Expanded highlight credits |
| Profile insights | Basic profile status | Engagement insights | Expanded profile insights |
| AI assistant Joy | Core assistant | Enhanced assistance allowance | Highest assistance allowance |
| Priority support | Standard support | Priority queue | Highest priority queue |

**Important:** Rows marked as proposed require product, engineering, safety, and commercial validation. The current product may not yet implement every capability. Do not display or sell a feature until it exists, is tested, and has a matching server-side entitlement.

## Feature definitions and guardrails

### Discovery allowances
- Start with generous, measurable Free allowances; avoid arbitrary daily friction that makes the app unusable.
- Paid allowances must be rate-limited and abuse-monitored.
- Do not allow paid members to bypass blocks, reports, age/safety restrictions, or consent requirements.
- Exact limits should be selected after measuring real usage and infrastructure cost.

### Likes and interest visibility
- Never expose a member who has blocked the viewer, is ineligible to be discovered, or has withdrawn visibility.
- Do not reveal hidden/private profile data through a paid preview.
- A blurred preview must not leak names, photos, location, or other identifying details through HTML, API responses, or image URLs.

### Profile visibility
- Boosts must be clearly labelled as paid visibility, time-limited, and bounded.
- Do not promise top placement or guaranteed impressions.
- Preserve relevance and safety ranking. Payment must not override eligibility, blocks, moderation, or member preferences.

### Joy assistant
- Keep core Joy useful to all members.
- Premium/Elite may receive higher usage limits or additional convenience features only after cost, privacy, and safety evaluation.
- Do not use private conversations or sensitive profile data for advertising or unrelated targeting.

## Pricing and experiment rules

Recommended Kenya launch pricing — accepted as the current proposal for review, but not published or activated:

| Tier | Weekly | Monthly | 3 months |
| --- | ---: | ---: | ---: |
| Free | KSh 0 | KSh 0 | KSh 0 |
| Premium | KSh 199 | KSh 599 | KSh 1,499 |
| Elite | KSh 400 | KSh 999 | KSh 2,499 |

Each paid billing period must become a separate price record only after a later release approval. No price rows are currently seeded. Premium and Elite remain inactive. These figures are not checkout amounts and do not authorise collection, recurring billing, or public advertising. Validate willingness to pay, provider fees, renewal behaviour, refunds, and churn before publishing any offer.

Before publishing prices:
- Validate willingness to pay with Kenyan members and a small controlled experiment.
- Test monthly and multi-month price points without misleading crossed-out prices.
- Show the total amount, currency, billing period, renewal terms, cancellation method, and refund policy before checkout.
- Localise currency and tax treatment for each supported market.
- Keep M-Pesa manual renewal if safe recurring billing is not supported by the chosen provider.
- Do not enable automatic renewal without explicit, informed consent and a reliable cancellation path.

## Launch sequencing

1. Instrument baseline product metrics before paywalls: profile completion, discovery sessions, likes, matches, first messages, replies, and member retention.
2. Validate that the free connection journey is healthy.
3. Launch a small, clearly labelled Premium pilot after payment and entitlement security review.
4. Add Elite only after Premium value and support burden are understood.
5. Run experiments with holdouts and monitor conversion alongside safety, match quality, retention, complaints, refunds, and churn.
6. Roll back a paid feature if it degrades trust, safety, or the core connection experience.

## Required implementation checks

- Every paid capability maps to a named entitlement key and server-side check.
- No client can grant, extend, or reactivate an entitlement.
- Expired, cancelled, refunded, or reversed subscriptions lose the relevant paid access at the correct effective time.
- Feature flags can disable paid functionality without breaking Free membership.
- Tests cover Free, Premium, Elite, expired, cancelled, refunded, blocked, and restricted-member scenarios.
- The UI clearly distinguishes unavailable, not-yet-launched, and included features.

## Approval gates

This matrix is a proposal. It does not approve:
- Publication or activation of the proposed prices.
- Exact daily or monthly usage limits.
- Launching or advertising any paid feature.
- Payment provider selection or merchant onboarding.
- Production migrations, secrets, activation, merge, or deployment.

## Current review decision

The recommended price matrix above is the selected proposal for JoyHeart's Kenya launch. It is prepared for product and engineering review only. No payment provider has been selected, no checkout or renewal flow is enabled, no member is charged, and no production database or deployment change is authorised.
