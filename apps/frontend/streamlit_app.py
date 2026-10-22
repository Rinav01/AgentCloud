"""Compatibility entrypoint redirecting to app.py for AgentCloud Streamlit Control Plane."""

import sys
from pathlib import Path

frontend_dir = Path(__file__).resolve().parent
if str(frontend_dir) not in sys.path:
    sys.path.insert(0, str(frontend_dir))

from app import main

if __name__ == "__main__":
    main()
    