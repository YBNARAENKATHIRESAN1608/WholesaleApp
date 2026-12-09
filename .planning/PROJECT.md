# Wholesale Ordering App

## What This Is

A private, members-only wholesale ordering system for a wholesaler in India and about 50 retailer members. Retailers log in with a username and password that the owner gives them, browse a category → sub-category → product catalogue, add bulk quantities to a server-side cart, pay through Razorpay, and track their orders. The owner and staff manage products, stock, members, promotions, orders and GST invoices from a web admin panel.

## Core Value

Approved retailers can place correct bulk orders from their phones. Nobody without a valid login can see or call anything.

## Business Context

- **Customer**: The wholesaler (owner) and about 50 existing retailer customers. Delivered through the user's mentor (Rakesh Sir) to a client.
- **Revenue model**: Digitises existing wholesale orders. Also meant to become a reusable framework to show other clients.
- **Success metric**: Retailers place orders through the app instead of phone or WhatsApp, with zero unauthorised API access.
- **Strategy notes**: PRD v1.0 at https://claude.ai/artifact/R9WhQDSzU6fTrmNNHCWaor. Approved build plan at `C:\Users\Y Naren\.claude\plans\iridescent-marinating-stonebraker-of-9dbb4110-f80a-4abe-a012-dc95e8ee0738.md`.

## Requirements

### Validated

(None yet — ship to validate)

### Active

- [ ] The admin creates member accounts (username + temporary password). There is no public sign-up, and members must change the password on first login.
- [ ] Every API route except `/health` and the signed Razorpay webhook rejects requests without a valid login (deny by default).
- [ ] Catalogue: category → sub-category → product, with paged lists, typo-tolerant search, MOQ, quantity step and stock.
- [ ] Server-side cart and checkout. The server computes all prices, GST and totals, and reserves stock when an order is placed.
- [ ] Razorpay online payment, verified by the server. A per-member "pay later on credit" switch exists but is off by default.
- [ ] GST invoice PDF for each order (CGST+SGST or IGST, HSN codes, sequential numbering per financial year).
- [ ] Order lifecycle (placed → confirmed → packed → dispatched → delivered / cancelled), with a push notification to the member and an email to the admin for each new order.
- [ ] Promotions: banners and product of the day, managed in the admin panel and shown on the app home screen.
- [ ] Admin panel (React web, built from scratch) with these screens:
  - dashboard
  - members
  - categories
  - products (including CSV import and export)
  - stock
  - promotions
  - orders
  - business settings
  - audit log
- [ ] The member app (React Native + Expo) visually follows prototype v5.
- [ ] Deployment to a Contabo VPS with HTTPS, firewall and nightly off-server backups.

### Out of Scope

- Public sign-up, Gmail or phone OTP login — the app is private and the user chose username and password only.
- Self-service password reset by email — the admin resets passwords.
- Marketplace (multiple sellers), reviews, wishlists, delivery-tracking maps — not needed for a B2B ordering tool.
- Per-member special prices in the admin UI — the table exists, but it stays off in v1.
- GST e-invoicing (IRN) integration — v1 produces only a PDF tax invoice.
- Certificate pinning — proposed off in v1 because of the risk of locking members out when certificates rotate.
- Delivery charge calculation — not calculated in the app (assumption).

## Context

- The user has no coding experience, and Claude writes all the code. Explain in simple English, even if the user writes in Tamil.
- The mentor's first rule is security: assume the app will be decompiled and its traffic intercepted, and no API may work without login. He will test this with an intercepting proxy and Android sandbox tools.
- Architecture is three-tier: app + admin → FastAPI → PostgreSQL. The mobile app and admin never touch the database directly.
- The UI reference is `C:\Users\Y Naren\Desktop\WholesaleApp_Prototype_v5.html`:
  - orange-red gradient header with a big white search bar
  - round category icons
  - product cards with a floating ADD button
  - floating green cart bar
  - peach product-detail screen
  - warm cream background
- Seed or demo data comes from the prototype: Premium Tea, Basmati Rice and others; 24 + 24 items = ₹4,680 + 5% GST = ₹4,914; demo member `ramesh`.
- Dev machine: Windows 11 with Python 3.12, Node 24 and Git. No Docker and no local PostgreSQL yet.

## Constraints

- **Tech stack**:
  - Member app: React Native + Expo + TypeScript.
  - Admin panel: React (Vite) + TypeScript, built from scratch, with no admin kit.
  - Backend: FastAPI + SQLAlchemy + Alembic + Pydantic.
  - Database: PostgreSQL.
  - Login: Supabase Auth (cloud free tier).
  - Payments: Razorpay.
  - Fixed by the user and mentor; the mentor explicitly rejected Django.
- **Budget**: development and hosting tooling must be free (₹0). Acceptable paid costs are payment fees, the Apple Developer account, Google Play and a domain.
- **Timeline**: the user wants it built in hours. The PRD target was 10 to 15 days.
- **Hosting**: one Contabo VPS for the API, database and images. It is unmanaged, so updates, firewall and backups are our job.
- **Security**: deny-by-default authorisation, server-authoritative prices and payment status, ownership checks on every member query, and no secrets in the app.
- **Locale**: India, so INR, GST and Razorpay.

## Key Decisions

| Decision | Rationale | Outcome |
|----------|-----------|---------|
| React Native + Expo over Flutter | Cloud iOS builds from Windows (EAS), over-the-air updates, TypeScript everywhere | — Pending |
| FastAPI over Django | Mentor said no Django | — Pending |
| Supabase cloud for login only | Free, nothing to maintain; the backend verifies its tokens | — Pending |
| Username + password only, admin-created | Private app for known retailers | — Pending |
| Forced password change on first login | Only the member knows the real password | — Pending |
| Admin panel built from scratch in React | User chose full control (Option 1) | — Pending |
| Razorpay only; credit switch off by default | Pay-later not yet confirmed by the mentor | — Pending |
| Stock tracking + GST invoice PDF in v1 | User requested both | — Pending |
| Contabo VPS hosting | Mentor's company provides it | — Pending |
| Email + dashboard counter for new-order alerts | Free and simple | — Pending |
| Prices exclude GST; stock reserved at order placement | Defaults until the mentor confirms | ⚠️ Revisit |
| Invoice number format PREFIX/YY-YY/NNNN (e.g. INV/26-27/0001), prefix 1–5 chars, ≤16 chars total (GST Rule 46) | Owner choice 2026-12-09 | ✓ Decided |
| Retailers may also request an account in the app; admin approves or rejects (with a reason, re-apply allowed); the retailer chooses their own password; an acceptance e-mail is sent; GSTIN is optional; admins can still add members directly; staff/admin accounts are created by an admin only | Owner decision 2026-12-09 (1a, 2b, 3a, 4a) | ✓ Decided (Phase 3) |
| Unpaid online orders expire after a payment timeout (default 10 min) and release stock | Owner decision 2026-12-09, so abandoned checkouts never hold stock | ✓ Decided |

## Evolution

This document evolves at phase transitions and milestone boundaries.

**After each phase transition** (via `/gsd-transition`):
1. Requirements invalidated? → Move to Out of Scope with reason
2. Requirements validated? → Move to Validated with phase reference
3. New requirements emerged? → Add to Active
4. Decisions to log? → Add to Key Decisions
5. "What This Is" still accurate? → Update if drifted

**After each milestone** (via `/gsd-complete-milestone`):
1. Full review of all sections
2. Core Value check — still the right priority?
3. Audit Out of Scope — reasons still valid?
4. Update Context with current state

---
*Last updated: 2026-12-08 after initialization*
