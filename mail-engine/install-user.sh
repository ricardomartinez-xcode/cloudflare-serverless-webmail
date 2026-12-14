#!/bin/sh
# Run only from an authorized RelNets login. Does not enable or start anything.
set -eu
[ "$(id -un)" = relnets ] || { echo "Run this as relnets, not root or ubuntu."; exit 1; }
umask 077
cd "$(dirname "$0")"
python3 -c 'from PIL import Image'
python3 -B -m unittest -v test_engine
install -d -m 700 "$HOME/.local/share/relnets-mail-engine" "$HOME/.config/relnets-mail-engine" "$HOME/.config/systemd/user"
install -m 600 engine.py "$HOME/.local/share/relnets-mail-engine/engine.py"
install -m 600 relnets-mail-engine.service "$HOME/.config/systemd/user/relnets-mail-engine.service"
python3 - <<'PY2'
import os,secrets
from pathlib import Path
p=Path.home()/".config/relnets-mail-engine/engine.env"
try:
    fd=os.open(p,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600)
except FileExistsError:
    print("Existing environment retained.")
else:
    with os.fdopen(fd,"w") as f:
        f.write("MAIL_ENGINE_TOKEN="+secrets.token_urlsafe(48)+"\n")
PY2
systemctl --user daemon-reload
printf '%s\n' "Installed inactive. Configure the authenticated private transport and resource gates before enabling."
