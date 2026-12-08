"""Load the demo catalogue and the demo accounts (ramesh, admin).

Usage, from the repo root, the same in PowerShell and Git Bash:
    backend/.venv/Scripts/python backend/scripts/seed.py
    backend/.venv/Scripts/python backend/scripts/seed.py --reset-password ramesh

Generated passwords are appended to the passwords file outside the repository (see README).
"""

import sys
from pathlib import Path

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.seed.__main__ import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
