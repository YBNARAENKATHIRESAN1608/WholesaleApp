# Deferred items (Phase 02)

## From plan 02-14

- `backend/scripts/write_admin_env.py` lines 7, 9, 31, 60, 77: ruff E501 (line too long, 101 to 104 characters against a limit of 100), so `ruff check backend --no-cache` exits non-zero. Pre-existing, outside the files this plan changed, and the script handles admin credentials, so it was not opened. Shorten those lines (or wrap them) in a small fix before the phase gate is called green.
