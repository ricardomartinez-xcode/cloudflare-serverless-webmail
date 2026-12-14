"""Read-only restore drill for the two pinned release cuts. Never log mail or credentials."""
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import zipfile

from verify_release import get

ROOT = Path(__file__).resolve().parents[1]
BASE_HASH = "482679fe8ea61ddf7b12f36096a9e7ada83a219734a14a80e4d91b899db5ebdf"
CUTS = {
    "0010": ("pre0010-5658b12e0958-", "588bcbb40271e8ec85d89d2335154494a20241fe9cebc4eac6958cae3546a0a9"),
    "0011": ("pre0011-5723e097ddc4-", "74e81ccd20e3cf203779e78c773d34a9515bccb34f93b55ded3eed6dd8fccfd3"),
}


def require(valid):
    if not valid:
        raise ValueError("Integrity check failed")


def verified(data, expected):
    require(hashlib.sha256(data).hexdigest() == expected)
    return data


def inventory(fetch):
    manifest = json.loads(verified(fetch("manifest.json"), BASE_HASH))
    keys = set()
    for name, checksum in manifest["files"].items():
        if not name.endswith(".zip"):
            continue
        content = verified(fetch(name), checksum)
        with zipfile.ZipFile(io.BytesIO(content)) as archive:
            rows = json.loads(archive.read("inventory.json"))
            for i, row in enumerate(rows):
                meta = row["meta"]
                require(meta["key"] not in keys)
                require(archive.getinfo(str(i)).file_size == meta["size"])
                verified(archive.read(str(i)), row["sha256"])
                keys.add(meta["key"])
    require(len(keys) == manifest["objects"])
    return keys


def restore(fetch, keys, cut):
    prefix, checksum = CUTS[cut]
    manifest = json.loads(verified(fetch(prefix + "manifest.json"), checksum))
    require(manifest["version"] == 2 and manifest["parent"] == BASE_HASH)
    # Both pinned exports reuse precisely the base object set.
    require(not manifest["removed"] and manifest["objects"] == len(keys))
    require(set(manifest["files"]) == {"database.sql"})
    sql = verified(fetch(prefix + "database.sql"), manifest["files"]["database.sql"])
    db = sqlite3.connect(":memory:")
    try:
        db.execute("PRAGMA temp_store=MEMORY")
        db.execute("PRAGMA trusted_schema=OFF")
        db.set_authorizer(lambda op, *_: sqlite3.SQLITE_DENY if op in (
            sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH
        ) else sqlite3.SQLITE_OK)
        db.executescript(sql.decode())
        require(db.execute("SELECT count(*) FROM d1_migrations").fetchone()[0] == int(cut) - 1)
        for phase in ("base", "migration"):
            if phase == "migration":
                migration, = (ROOT / "migrations").glob(cut + "_*.sql")
                db.executescript(migration.read_text())
            require(db.execute("PRAGMA integrity_check").fetchall() == [("ok",)])
            require(not db.execute("PRAGMA foreign_key_check").fetchall())
            refs = {r[0] for r in db.execute(
                "SELECT body_key FROM messages UNION SELECT source_key FROM messages "
                "UNION SELECT object_key FROM attachments"
            ) if r[0]}
            require(refs <= keys)
        print(cut, "OK, objects", len(keys), "references", len(refs))
    finally:
        db.close()


def main():
    if sys.argv[1:] != ["--verify-private-cuts"]:
        raise SystemExit("Use --verify-private-cuts in a trusted operator session only")
    config = json.loads((ROOT / "wrangler.jsonc").read_text())
    require(config["name"] == "webmail-relnets")
    account = config["account_id"]
    require(len(account) == 32 and all(ch in "0123456789abcdef" for ch in account))
    token = json.loads(subprocess.check_output(
        [ROOT / "node_modules/.bin/wrangler", "auth", "token", "--json"],
        stderr=subprocess.DEVNULL, timeout=45
    ))["token"]
    base = f"https://api.cloudflare.com/client/v4/accounts/{account}/r2/buckets/relnets-mail-recovery-20261214"

    def read(path):
        return get(base + path, {"Authorization": "Bearer " + token})[1]

    require(not json.loads(read("/domains/managed"))["result"]["enabled"])
    require(not json.loads(read("/domains/custom"))["result"]["domains"])

    def fetch(name):
        return read("/objects/" + name)

    keys = inventory(fetch)
    for cut in CUTS:
        restore(fetch, keys, cut)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print("Verification incomplete", type(error).__name__, file=sys.stderr)
        sys.exit(1)
