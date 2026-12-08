# API Coverage — Supabase (Auth, Postgres, Data API) and Razorpay webhook

> Full coverage by default. Opt-outs are explicit, reasoned decisions.

| capability | decision | reason |
|---|---|---|
| supabase.auth.jwks | INTEGRATE | TokenVerifier reads SUPABASE_JWKS_URL (Plan 01-01) |
| supabase.auth.admin.create_user | INTEGRATE | SupabaseAuthAdmin.create_user; seed creates ramesh and admin (Plans 01-01, 01-02) |
| supabase.auth.admin.update_user_password | INTEGRATE | POST /me/password forced change (adapter Plan 01-01, route Plan 01-03) |
| supabase.auth.admin.list_users | INTEGRATE | find_user_id for idempotent seeding; check_supabase admin_api check |
| supabase.auth.admin.delete_user | INTEGRATE | check_supabase removes its temporary smoke user (Plan 01-02) |
| supabase.auth.admin.get_user | OPT-OUT | not needed: profiles table holds member data; lookup by email uses list_users |
| supabase.auth.admin.ban_user | OPT-OUT | not needed: deactivation is enforced on every API call via profiles.is_active (AUTH-04, Phase 2) |
| supabase.auth.admin.invite_or_generate_link | OPT-OUT | explicitly out of scope: members have no email; the owner creates accounts |
| supabase.auth.token.password_grant | INTEGRATE | check_supabase real_token round trip; app login uses it from Phase 2/3 clients |
| supabase.auth.token.refresh | OPT-OUT | not needed yet: client-side session refresh arrives with the mobile/admin apps (Phases 2-3) |
| supabase.auth.logout | OPT-OUT | not needed yet: client-side sign-out arrives with the mobile/admin apps (Phases 2-3) |
| supabase.auth.get_user | OPT-OUT | not needed: backend verifies JWTs locally against JWKS instead of a network call per request |
| supabase.auth.settings | INTEGRATE | check_supabase signup_disabled check |
| supabase.auth.signup | OPT-OUT | explicitly out of scope: no public sign-up (AUTH-01); disabled in the project |
| supabase.auth.otp_magic_link | OPT-OUT | explicitly out of scope: username and password only (REQUIREMENTS Out of Scope) |
| supabase.auth.oauth_providers | OPT-OUT | explicitly out of scope: no Gmail or social login (REQUIREMENTS Out of Scope) |
| supabase.auth.password_recovery_email | OPT-OUT | explicitly out of scope: the admin resets passwords (AUTH-05) |
| supabase.auth.mfa | OPT-OUT | not needed yet: not in v1 requirements |
| supabase.auth.anonymous_sign_in | OPT-OUT | explicitly out of scope: every caller must be a known member; check_supabase verifies it is disabled |
| supabase.auth.sso_saml | OPT-OUT | explicitly out of scope: single-business private app |
| supabase.postgres.session_pooler | INTEGRATE | DATABASE_URL for the app, Alembic, seed and tests (test_ schemas) |
| supabase.postgres.transaction_pooler | OPT-OUT | not needed: app sets search_path per connection; session mode serves about 50 members |
| supabase.data_api.postgrest | OPT-OUT | explicitly out of scope: all tables RLS-locked with no policies; FastAPI is the only API (verified by check_supabase) |
| supabase.data_api.graphql | OPT-OUT | explicitly out of scope: same lock-down as PostgREST; FastAPI is the only API |
| supabase.realtime | OPT-OUT | not needed: order alerts use Expo push and e-mail (NTF-01, NTF-02) |
| supabase.storage | OPT-OUT | not needed: product images live on the VPS and are served by Caddy (approved plan) |
| supabase.edge_functions | OPT-OUT | not needed: all server logic lives in FastAPI |
| supabase.management_api | OPT-OUT | not needed: project settings were configured by the owner in the dashboard |
| razorpay.webhook_signature | INTEGRATE | POST /webhooks/razorpay HMAC stub rejects unsigned requests (Plan 01-03) |
| razorpay.orders_payments_refunds | OPT-OUT | not needed yet: Razorpay payments are Phase 4 scope (PAY-01 to PAY-04) |
