**Handover file:** read `AGENTS.md` at the project root first (project summary, rules, current status). Update its "Current status" section at the end of every session.

<!-- GSD:project-start source:PROJECT.md -->

## Project

**Wholesale Ordering App**

A private, members-only wholesale ordering system for a wholesaler in India and about 50 retailer members. Retailers log in with a username and password that the owner gives them, browse a category → sub-category → product catalogue, add bulk quantities to a server-side cart, pay through Razorpay, and track their orders. The owner and staff manage products, stock, members, promotions, orders and GST invoices from a web admin panel.

**Core Value:** Approved retailers can place correct bulk orders from their phones. Nobody without a valid login can see or call anything.

### Constraints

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

<!-- GSD:project-end -->

<!-- GSD:stack-start source:STACK.md -->

## Technology Stack

Technology stack not yet documented. Will populate after codebase mapping or first phase.
<!-- GSD:stack-end -->

<!-- GSD:conventions-start source:CONVENTIONS.md -->

## Conventions

Conventions not yet established. Will populate as patterns emerge during development.
<!-- GSD:conventions-end -->

<!-- GSD:architecture-start source:ARCHITECTURE.md -->

## Architecture

Architecture not yet mapped. Follow existing patterns found in the codebase.
<!-- GSD:architecture-end -->

<!-- GSD:skills-start source:skills/ -->

## Project Skills

No project skills found. Add skills to any of: `.claude/skills/`, `.agents/skills/`, `.cursor/skills/`, `.github/skills/`, or `.codex/skills/` with a `SKILL.md` index file.
<!-- GSD:skills-end -->

<!-- GSD:workflow-start source:GSD defaults -->

## GSD Workflow Enforcement

Before using Edit, Write, or other file-changing tools, start work through a GSD command so planning artifacts and execution context stay in sync.

Use these entry points:
- `/gsd-fast` for a trivial task inline, with no subagents and no PLAN.md
- `/gsd-quick` for small fixes, doc updates, and ad-hoc tasks
- `/gsd-debug` for investigation and bug fixing
- `/gsd-execute-phase` for planned phase work

Do not make direct repo edits outside a GSD workflow unless the user explicitly asks to bypass it.
<!-- GSD:workflow-end -->

<!-- GSD:profile-start -->

## Developer Profile

> Profile not yet configured. Run `/gsd-profile-user` to generate your developer profile.
> This section is managed by `generate-claude-profile` -- do not edit manually.
<!-- GSD:profile-end -->
