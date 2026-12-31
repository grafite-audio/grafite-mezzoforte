#!/usr/bin/env python3
"""Prepare the folder for a web server: the pages of web/ and an .htaccess for Apache.

    python3 tools/build_site.py [FOLDER]

It writes dist/site when no folder is given. The folder must be new, empty, or made by this tool.
See docs/guides/web-server.md.
"""
import shutil
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "python"))
from grafite_mezzoforte import __version__  # noqa: E402
from grafite_mezzoforte.server import MEDIA, PROTECTIONS, WEB  # noqa: E402

STAMP = "version.txt"


def htaccess():
    types = "\n".join(f"AddType {media.split(';')[0]} {suffix}" for suffix, media in MEDIA.items())
    texts = " ".join(suffix for suffix, media in MEDIA.items() if "charset" in media)
    headers = "\n".join(f'Header always set {name} "{value}"' for name, value in PROTECTIONS.items())
    return f"""# Mezzoforte {__version__}, made by tools/build_site.py. It needs mod_headers.
Options -Indexes -MultiViews
DirectoryIndex index.html
{types}
AddCharset utf-8 {texts}

# The same protections as on the user's computer. Without mod_headers the site does not start:
# better than running without them.
{headers}

# Browsers keep the files but ask if they changed: after an update nobody mixes two versions.
Header always set Cache-Control "no-cache"

<IfModule mod_deflate.c>
AddOutputFilterByType DEFLATE text/html text/css text/javascript application/json image/svg+xml font/ttf
</IfModule>
"""


def main():
    site = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / "dist/site"
    if site.exists():
        if any(site.iterdir()) and not (site / STAMP).is_file():
            sys.exit(f"{site} holds something else: choose another folder.")
        shutil.rmtree(site)
    shutil.copytree(WEB, site, ignore=shutil.ignore_patterns(".*", "__pycache__"))
    shutil.copy(ROOT / "LICENSE", site / "LICENSE.txt")
    (site / ".htaccess").write_text(htaccess(), "utf-8")
    (site / STAMP).write_text(f"{__version__}\n", "utf-8")
    # The web server runs as another user and has to read them, whatever the copy here allows.
    for path in (site, *site.rglob("*")):
        path.chmod(0o755 if path.is_dir() else 0o644)
    print(f"Mezzoforte {__version__}: {sum(file.is_file() for file in site.rglob('*'))} files in {site}")


if __name__ == "__main__":
    main()
