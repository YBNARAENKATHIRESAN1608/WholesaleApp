# API Coverage — Supabase Auth (admin panel login + account administration) for Phase 2

> Full coverage by default. Opt-outs are explicit, reasoned decisions.

| capability | decision | reason |
|---|---|---|
| supabase.auth.admin.create_user | INTEGRATE | POST /admin/members creates member and admin accounts (Plan 02-02) |
| supabase.auth.admin.update_user_password | INTEGRATE | Password reset and orphan adoption (Plan 02-02) |
| supabase.auth.admin.update_user_ban | INTEGRATE | Deactivate bans and reactivate unbans the user (Plan 02, D-14) |
| supabase.auth.admin.delete_user | INTEGRATE | Compensation when a create fails after the auth user exists (Plan 02-02) |
| supabase.auth.admin.list_users | INTEGRATE | find_user_id for orphan adoption (Plan 02; existing adapter) |
| supabase.auth.admin.get_user | OPT-OUT | not needed: profiles table holds account data; lookup by e-mail uses list_users |
| supabase.auth.admin.sign_out_user | OPT-OUT | not offered by Supabase; replaced by password grant with the new temporary password plus logout scope=global (Plan 02-02) |
| supabase.auth.admin.invite_or_generate_link | OPT-OUT | explicitly out of scope: members have no e-mail; the owner creates accounts |
| supabase.auth.token.password_grant | INTEGRATE | Admin panel sign-in via supabase-js (Plan 02-06); server-side session revoke after reset (Plan 02-02) |
| supabase.auth.token.refresh | INTEGRATE | supabase-js autoRefreshToken and one refreshSession retry on 401 (Plan 02-06) |
| supabase.auth.logout | INTEGRATE | Panel sign-out scope=local (Plan 02-06); scope=global after an admin reset (Plan 02-02) |
| supabase.auth.session_storage | INTEGRATE | supabase-js session kept in sessionStorage under wholesale-admin-auth (Plan 02-06) |
| supabase.auth.on_auth_state_change | INTEGRATE | Panel drops to the login page on SIGNED_OUT (Plan 02-06) |
| supabase.auth.get_user | OPT-OUT | not needed: the backend verifies JWTs locally against JWKS; the panel asks GET /admin/session |
| supabase.auth.signup | OPT-OUT | explicitly out of scope: no public sign-up (AUTH-01); stays disabled and checked live |
| supabase.auth.otp_magic_link | OPT-OUT | explicitly out of scope: username and password only |
| supabase.auth.oauth_providers | OPT-OUT | explicitly out of scope: no social login |
| supabase.auth.password_recovery_email | OPT-OUT | explicitly out of scope: members have no e-mail; the admin resets passwords (AUTH-05) |
| supabase.auth.mfa | OPT-OUT | not needed yet: not in v1 requirements |
| supabase.auth.anonymous_sign_in | OPT-OUT | explicitly out of scope: disabled and checked live by check_supabase.py |
| supabase.storage | OPT-OUT | not needed: product photos live on our server and are served by the authenticated /media route (D-19) |
| supabase.data_api.postgrest | OPT-OUT | explicitly out of scope: tables stay RLS-locked; FastAPI is the only API |
| supabase.realtime | OPT-OUT | not needed: no live updates in the admin panel this phase |
| supabase.edge_functions | OPT-OUT | not needed: all server logic lives in FastAPI |
