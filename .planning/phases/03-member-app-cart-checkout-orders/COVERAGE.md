# API Coverage — Phase 3 external services (Expo push service, expo-notifications SDK, SMTP, Supabase Auth from the app and Admin API)

> Full coverage by default. Opt-outs are explicit, reasoned decisions.

| capability | decision | reason |
|---|---|---|
| expo_push.send_message | INTEGRATE | ExpoPushSender posts title, body, data and channelId per status change (Plan 03-04, NTF-01) |
| expo_push.send_batch_up_to_100 | INTEGRATE | Messages are sent as arrays of at most 100 (Plan 03-04) |
| expo_push.ticket_errors | INTEGRATE | DeviceNotRegistered tickets delete the token (Plan 03-04) |
| expo_push.get_receipts | OPT-OUT | not needed yet: receipts need a job about 15 minutes later; the first job runner arrives with PAY-05 in Phase 4 |
| expo_push.access_token_security | OPT-OUT | not needed yet: push security is off for a project the owner has not created; revisit when the EAS project exists |
| expo_push.priority_ttl_badge_sound_options | OPT-OUT | not needed: default priority and TTL suit order updates; no badge counts in the app |
| expo_notifications.get_expo_push_token | INTEGRATE | registerForPush in a development build with the EAS project id (Plan 03-17) |
| expo_notifications.request_permissions | INTEGRATE | asked after the Android channel exists (Plan 03-17) |
| expo_notifications.android_channel | INTEGRATE | channel "orders" created before the token request (Plan 03-17) |
| expo_notifications.notification_handler_foreground | INTEGRATE | setNotificationHandler shows the banner in the foreground (Plan 03-17) |
| expo_notifications.response_listener_and_last_response | INTEGRATE | taps and cold-start taps open the order (Plan 03-17) |
| expo_notifications.push_token_listener | OPT-OUT | not needed yet: the token is re-registered on every sign-in; the listener throws in Expo Go |
| expo_notifications.local_scheduling | OPT-OUT | not needed: the app sends no local reminders |
| expo_notifications.badge_count | OPT-OUT | not needed: no badge counts in the v5 design |
| smtp.starttls_587 | INTEGRATE | SmtpEmailSender with STARTTLS (Plan 03-04) |
| smtp.implicit_tls_465 | INTEGRATE | SMTP_SECURITY=ssl uses SMTP_SSL (Plan 03-04) |
| smtp.auth_login | INTEGRATE | username and app password or SMTP key from backend/.env (Plan 03-04) |
| smtp.send_plain_text_message | INTEGRATE | new-order alert and acceptance e-mail as EmailMessage (Plans 03-04, 03-06) |
| smtp.html_and_attachments | OPT-OUT | not needed yet: plain text is enough; invoice PDF attachments are Phase 4 |
| smtp.bounce_handling | OPT-OUT | not needed: very low volume to the owner and accepted retailers; failures are logged by class only |
| supabase.auth.token.password_grant_mobile | INTEGRATE | member login with username@members.invalid (Plan 03-12, AUTH-02) |
| supabase.auth.token.refresh_mobile | INTEGRATE | autoRefreshToken plus one refreshSession retry on 401 (Plan 03-12) |
| supabase.auth.start_stop_auto_refresh | INTEGRATE | AppState-driven auto refresh (Plan 03-12) |
| supabase.auth.session_storage_mobile | INTEGRATE | chunked expo-secure-store adapter (Plan 03-12, AUTH-06) |
| supabase.auth.on_auth_state_change_mobile | INTEGRATE | SIGNED_OUT ends the session and clears caches (Plan 03-12) |
| supabase.auth.logout_local_mobile | INTEGRATE | endSession signs out with scope local (Plan 03-12) |
| supabase.auth.admin.create_user_banned | INTEGRATE | account requests create the user with ban_duration in one call (Plan 03-05, AUTH-08) |
| supabase.auth.admin.update_user_ban | INTEGRATE | accept unbans the requester (Plan 03-06) |
| supabase.auth.admin.delete_user | INTEGRATE | reject deletes the requester; compensation on failed submit (Plans 03-05, 03-06) |
| supabase.auth.signup | OPT-OUT | explicitly out of scope: public sign-up stays disabled; requests go through the API (AUTH-08) |
| supabase.auth.password_recovery_email | OPT-OUT | explicitly out of scope: the admin resets passwords (AUTH-05) |
| supabase.auth.otp_magic_link_oauth_mfa | OPT-OUT | explicitly out of scope: username and password only in v1 |
| supabase.auth.get_user_mobile | OPT-OUT | not needed: the app asks GET /me; the API verifies JWTs |
| razorpay.orders_and_checkout | OPT-OUT | explicitly out of scope: Phase 4 (payment screen is a placeholder per D-08) |
