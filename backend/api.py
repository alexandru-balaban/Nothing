import argparse
from pathlib import Path

import uvicorn

from backend import app


def main() -> None:
    """Run the read-only registry API."""
    parser = argparse.ArgumentParser(description="Serve the local Zurich building registry")
    parser.add_argument("--database", type=Path, default=Path(".local/zurich/zurich.sqlite3"))
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8000)
    args = parser.parse_args()
    application = app.create_app(args.database)
    uvicorn.run(application, host=args.host, port=args.port)


if __name__ == "__main__":
    main()
