"""RelNets Mail Connect. Run locally with Python 3.10+. Never upload passwords."""
import contextlib
import getpass
import imaplib
import os
from pathlib import Path
import poplib
import re
import ssl
import sys
import tempfile
import warnings

LIMIT = 2 * 1024 * 1024
SERVERS = {
    "1": ("Gmail IMAP", "imap.gmail.com", 993, ("gmail.com", "googlemail.com")),
    "2": ("iCloud IMAP", "imap.mail.me.com", 993, ("icloud.com", "me.com", "mac.com")),
    "3": ("Gmail POP", "pop.gmail.com", 995, ("gmail.com", "googlemail.com")),
}


def window(count, skip):
    end = max(count - skip, 0)
    return range(end, max(0, end - 10), -1)


def imap_messages(client, skip):
    # EXAMINE, never SELECT for writing. No STORE, MOVE, EXPUNGE or CLOSE.
    status, sizes = client.select("INBOX", readonly=True)
    if status != "OK":
        raise ValueError()
    for index in window(int(sizes[0]), skip):
        status, parts = client.fetch(str(index), f"(BODY.PEEK[]<0.{LIMIT + 1}>)")
        if status != "OK":
            raise ValueError()
        payloads = [p[1] for p in parts if isinstance(p, tuple) and isinstance(p[1], bytes)]
        if len(payloads) != 1:
            raise ValueError()
        yield payloads[0] if len(payloads[0]) <= LIMIT else None


def pop_messages(client, skip):
    count, _ = client.stat()
    for index in window(count, skip):
        response = client.list(index).split()
        if len(response) != 3 or int(response[1]) != index:
            raise ValueError()
        if int(response[2]) > LIMIT:
            yield None
            continue
        _, lines, _ = client.retr(index)
        data = b"\r\n".join(lines) + b"\r\n"
        yield data if len(data) <= LIMIT else None


def save(folder, messages):
    copied = skipped = 0
    for i, raw in enumerate(messages, 1):
        if not raw or len(raw) > LIMIT:
            skipped += 1
            continue
        path = folder / f"mensaje-{i:02}.eml"
        with os.fdopen(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "wb") as out:
            out.write(raw)
        copied += 1
    return copied, skipped


def main():
    if not sys.stdin.isatty():
        raise ValueError()
    warnings.simplefilter("error", getpass.GetPassWarning)
    print("Solo cuentas propias. Se guardarán hasta 10 EML sin cifrar en una carpeta nueva del directorio actual.")
    for key, (name, *_) in SERVERS.items():
        print(key, name)
    _, host, port, domains = SERVERS[input("Proveedor y protocolo [1/2/3] ").strip()]
    if port == 995:
        print("POP puede modificar la disponibilidad o el estado del correo en Gmail.")
        if input("Configura Gmail para conservar los originales. Escribe CONSERVAR para continuar. ") != "CONSERVAR":
            return
    address = input("Cuenta de origen ").strip()
    if not re.fullmatch(r"[a-zA-Z0-9._+-]{1,64}@[a-zA-Z0-9.-]+", address) or address.split("@")[1].lower() not in domains:
        raise ValueError()
    skip = int(input("Mensajes recientes que deseas omitir [0] ") or "0")
    if not 0 <= skip <= 1000000:
        raise ValueError()
    password = getpass.getpass("Contraseña de aplicación del proveedor (nunca la de Mail) ")
    if not password or len(password) > 256 or not password.isascii() or not password.isprintable():
        raise ValueError()
    context = ssl.create_default_context()
    context.minimum_version = ssl.TLSVersion.TLSv1_2
    folder = Path(tempfile.mkdtemp(prefix="RelNets-EML-", dir=Path.cwd()))
    print("Carpeta privada creada en el directorio actual", folder.name)
    if port == 993:
        with imaplib.IMAP4_SSL(host, port, ssl_context=context, timeout=25) as client:
            client.login(address, password)
            del password
            counts = save(folder, imap_messages(client, skip))
    else:
        with contextlib.closing(poplib.POP3_SSL(host, port, context=context, timeout=25)) as client:
            client.user(address)
            client.pass_(password)
            del password
            counts = save(folder, pop_messages(client, skip))
            client.quit()
    print("Copiados", counts[0], "· Omitidos por tamaño o vacíos", counts[1])
    print("En mail.relnets.com abre Mi cuenta → Transferir correo. Selecciona los EML y confirma el buzón.")
    print("Protege las copias locales y revoca la contraseña de aplicación cuando termines.")


if __name__ == "__main__":
    try:
        main()
    except (Exception, KeyboardInterrupt):
        sys.exit("Transferencia detenida. Comprueba el proveedor, la contraseña de aplicación y la carpeta local. Revisa las copias parciales.")
