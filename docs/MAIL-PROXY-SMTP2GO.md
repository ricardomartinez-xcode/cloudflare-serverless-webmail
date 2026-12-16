# Image proxy and SMTP2GO activation (14 December 2026)

Both flags remain off. Migration 0013 adds only bounded usage counters and an administrative diagnostic throttle. No new subscriptions, public origins, or paid services.

## Image proxy

- POST /api/messages/:id/remote-image requires an authenticated active mailbox membership, same-origin CSRF, explicit consent, and an exact HTTPS img src in the stored message, not an arbitrary supplied URL. Deleted/spam messages are excluded. URLs are bounded, obvious tracking paths and IP literals rejected, exact operator-approved hostnames only. Worker verifies response MIME, PNG signature, and 2 MiB limit. User quota 12/day; shared quota 60/day. Each viewer action handles at most eight images and 4 MiB of decoded response bytes; no persisted URL or public cache.
- When MAIL_IMAGE_PROXY_ENABLED=true, parent CSP prohibits direct external images, including for stale clients. The reader embeds returned PNG as data URLs and never falls back to an external request. When off, the old explicit-consent direct load remains available. Proxying hides the device IP from the origin but cannot prevent a unique URL from reporting an open.
- Set MAIL_IMAGE_PROXY_HOSTS only to operator-approved image hosts. Origin must be updated and independently restricted by MAIL_IMAGE_HOST_ALLOWLIST, with MAIL_IMAGE_EGRESS_VERIFIED initially unset. Do not enable the latter based solely on DNS/IP validation; require an OS-enforced restricted egress design, deny internal/local/private and organization-owned destinations (including globally numbered internal routes), verify DNS, NAT/hairpin, routing and redirect behavior; keep the loopback listener and Cloudflare Access private. Never permit user-controlled host allowlists. On Hermes the existing engine and clamd share a non-admin user; install isolation with an authorized administrator, review current routes, test using synthetic fixtures, and do not change shared GNOME/Tailscale connectivity. Verify image-library security updates before activation. No real mail or arbitrary external hosts should be used during tests. Origin policy denies before DNS when unconfigured.
- Rollback by turning the flag off and disabling origin egress; this returns to the old direct-consent behavior unless direct rendering is independently disabled. Do not represent the disabled mode as proxied.

## SMTP2GO

- Dedicated API key must be supplied through Cloudflare Dashboard -> webmail-relnets -> Variables and Secrets -> SMTP2GO_API_KEY. Existing Astraea reference smtp2go.mail.api_key is request-scoped and should not be extracted or logged. Keep separate from a general administrator token.
- Administracion -> Resumen del servicio -> Comprobar SMTP2GO queries only the fixed cycle stats endpoint. Requires admin session and CSRF; globally throttled to one attempt per minute; emits only validated counters. No messages sent.
- Actual outgoing mail uses the existing provider adapter, atomic rolling 180-recipient daily and 900-recipient 31-day budget, and additionally requires explicit recipient consent/relationship attestation and a valid current provider cycle with at least 100 recipients remaining after the requested send. No bulk unsolicited delivery, automatic forwarding of third-party mail, automatic retries or fallback after an uncertain response. Shared account activity can still race with the stats read: the provider free-plan cap is the final limit. Provider acceptance is not final delivery. Verify outbound bounce/complaint and suppression controls, provider suitability for hosted user-to-user mail, and test a user-owned destination before enabling. No billing or plan change authorized.
- SMTP2GO_ENABLED defaults off; SMTP2GO_SENDER_DOMAINS must explicitly list verified domains. Existing Cloudflare delivery path stays unchanged when disabled. Never enable merely because a secret exists.

## Dedicated Hermes image worker (isolation rollout)
The image route delegates to a private AF_UNIX socket instead of directly downloading or decoding untrusted images inside the credential-bearing process. A socket-activated system service uses the dedicated non-login UID `relnets-image`, never receives the Mail Engine or Access credentials, and reads root-owned exact hostname-to-IPv4 pins. The helper never resolves DNS at runtime. It validates the TLS hostname, uses the pinned numeric destination and rejects redirects. Each request gets a bounded process; memory 192 MiB, runtime 18 s, one active connection, no access to user home directories or capabilities.

`mail-engine/install-image-isolation.sh` is an initial **administrator-only** installer for Hermes. It creates a separate UID, root-owned service files, an independent nftables output table scoped to that UID and a private socket accessible to the existing `relnets` group. It refuses existing installations. It does not edit the general firewall, the GNOME session, Tailscale or the existing antivirus service. It starts with an empty IP set, empty pin file and systemd IPAddressDeny=any. Tests prove a local TCP service is inaccessible to the new UID and the private socket rejects unapproved hosts. A failed installation stops the new socket and retains deny rules; no production flags are changed.

Before activation, the operator must review exact hostnames and vetted public IPv4 pins (no organization-owned addresses, no private or hairpin routes), review package security updates, generate matching nftables set and systemd IPAddressAllow drop-in, verify kernel enforcement including non-443 and private destinations, verify one public synthetic image through the authenticated Worker, and update the two independent hostname allowlists. Only then set MAIL_IMAGE_EGRESS_VERIFIED and MAIL_IMAGE_PROXY_ENABLED. DNS changes require review and pin rotation. Do not configure a wildcard, unrestricted DNS, or an allow-all firewall. The firewall service intentionally does not delete its table on stop; stop the socket before changing policy. Initial installation alone is not certification.

### Synthetic pilot
`enable-image-pilot.sh` is an administrator-only, single-use pilot for `httpbin.org/image/png`, pinned to a verified IPv4 address. It validates the installed root-owned code, current DNS and public route, applies the dedicated firewall and cgroup allowlist, confirms local and non-443 denial, verifies an actual PNG through the socket, then updates the unprivileged Mail Engine with only that host enabled. Failure stops the socket and restores the initial deny rules; an engine failure restores its previous files. The Cloudflare user-mail feature remains off. The admin-only "Comprobar proxy de imágenes" button performs a fixed synthetic test, capped at three per UTC day. No private message, user URL, or secret is returned. Do not rely on the pilot host as a production image service; broader hostname approval and pin rotation are separate operational tasks.


### Pilot retry after a refused connection
On 15 December the first pilot reached the socket, but systemd reported
`Too many incoming connections (1), dropping connection` on a subsequent
synthetic request before the preceding service instance had deactivated.
The rollback restored an empty allowlist and stopped the socket. The corrected
installer accepts that safe stopped state and polls systemd's NConnections
before and after each synthetic request, with an eight-second deadline.
MaxConnections=1, UID firewall, IP pin, port restrictions and resource limits
are unchanged. Do not raise the connection cap to work around this race.
No private content is retried automatically.

### Diagnóstico y selección de destinos
El lector muestra el nombre exacto del dominio incluso cuando solo hay uno,
sin consultar servidores externos ni exponer parámetros de URL. La confirmación
del proxy enumera los dominios seleccionados. El panel distingue el piloto
sintético de la activación para correos reales, indica el número de dominios
configurados en el Worker y fecha la consulta. Mail Engine identifica resultados
anteriores reutilizados por la limitación de frecuencia y el estado del análisis
de adjuntos. Estos cambios no autorizan nuevos destinos ni activan el proxy,
no inspeccionan buzones desde administración y no requieren migración.

### Expansion candidate (16 December 2026 UTC)
Public DNS, TLS, route and bounded image-header checks from Hermes succeeded for
eleven additional corporate hosts (Oracle, Google, GitHub, PayPal, AWS, two
Microsoft hosts, Zoom, LinkedIn, Apple and Dropbox). Header checks do not prove
successful decoding or trust of all resources. Salesforce, Outlook and
Photoshop remain pending a working raster fixture; Adobe login is excluded
from the first expansion despite a valid PNG because it is auth-related.
The administrator-only expand-image-allowlist.py retains the working pilot,
checks the exact installed hashes and currently reviewed DNS pins, applies
only the existing dedicated UID firewall and service drop-in, verifies each
public fixture inside the isolated process, and updates the local engine
allowlist as its owner only on success. No Worker feature activation.
On failure restore original policy and preserve the backups; do not add
wildcards or bypass failed DNS, routing, decoding or firewall checks.

### CDN rotation during the explicit expansion
The first expansion stopped in preflight on res.cdn.office.net because the
previous IP was absent from the DNS answer at execution time. No rules were
modified. The corrected installer resolves the fixed reviewed host catalog
once during the administrator operation, rejects mixed/private/reserved
answers, prefers the old address when still in DNS, and chooses at most one
current public IPv4 per hostname after route and certificate validation.
Only these numeric /32 pins enter nftables, systemd and the root-owned pin
file. Every image still must pass the isolated decoder; failures restore the
pilot. Runtime DNS remains prohibited. This is not an automatic refresh
service, and shared CDN IPs are not exclusive to a hostname; TLS and the
application allowlist remain necessary. Future pin changes need a separately
reviewed maintenance procedure.
