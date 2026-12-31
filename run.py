#!/usr/bin/env python3
"""Start Mezzoforte from a copy of the repository, without installing it."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent / "python"))
from grafite_mezzoforte.server import main  # noqa: E402

if __name__ == "__main__":
    main()
