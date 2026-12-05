import sys
from pathlib import Path

# Make script-local imports available when preparation scripts are loaded by file path.
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "tools"))
