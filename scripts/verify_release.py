"""Read-only comparison of a trusted Wrangler dry-run with the live Mail Worker."""
import email.policy
import hashlib
import json
import re
import subprocess
import sys
from concurrent.futures import ThreadPoolExecutor
from email import message_from_bytes
from pathlib import Path
from urllib.error import URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None


def get(url, headers):
    for attempt in range(2):
        try:
            with build_opener(NoRedirect).open(Request(url, headers=headers), timeout=12) as r:
                if r.status != 200:
                    raise ValueError()
                data = r.read(8_388_609)
                if len(data) > 8_388_608:
                    raise ValueError()
                return r.headers['Content-Type'], data
        except (TimeoutError, URLError) as exc:
            if attempt or getattr(exc, 'code', 500) < 500:
                raise


def script_digest(content_type, data):
    message = message_from_bytes(b'Content-Type: ' + content_type.encode() + b'\r\n\r\n' + data,
                                 policy=email.policy.default)
    part, = message.iter_parts()
    if (message.defects or part.defects or message.get_content_type() != 'multipart/form-data'
            or part.get_param('name', header='Content-Disposition') != 'index.js'):
        raise ValueError()
    return hashlib.sha256(part.get_payload(decode=True)).hexdigest()


def settings_checks(config, remote):
    bindings = remote['bindings']
    expected = {('assets', config['assets']['binding']): {}}
    if config.get("ai"):
        expected["ai",config["ai"]["binding"]] = {}
    for item in config['d1_databases']:
        expected['d1', item['binding']] = {'database_id': item['database_id']}
    for item in config['r2_buckets']:
        expected['r2_bucket', item['binding']] = {'bucket_name': item['bucket_name']}
    for item in config['send_email']:
        expected['send_email', item['name']] = item
    actual = {(b['type'], b['name']): b for b in bindings if b['type'] not in ('plain_text', 'secret_text')}
    variables = {b['name']: b['text'] for b in bindings if b['type'] == 'plain_text'}
    secrets = {b['name'] for b in bindings if b['type'] == 'secret_text'}
    required = {'AUTH_ENCRYPTION_KEY'}
    if config['vars'].get('SMTP2GO_ENABLED') == 'true':
        required.add('SMTP2GO_API_KEY')
    if config['vars'].get('AUTH_TURNSTILE_ENABLED') == 'true' or config['vars'].get('NATIVE_SIGNUP_DOMAINS'):
        required.add('TURNSTILE_SECRET_KEY')
    if config['vars'].get('EMAIL_ROUTING_MODE') == 'explicit_rules':
        required.add('CLOUDFLARE_EMAIL_ROUTING_TOKEN')

    def matches(want, have):
        return all(k in have and (matches(v, have[k]) if isinstance(v, dict) else v == have[k])
                   for k, v in want.items())

    return {
        'runtime': config['compatibility_date'] == remote['compatibility_date']
                   and sorted(config['compatibility_flags']) == sorted(remote['compatibility_flags']),
        'bindings': actual.keys() == expected.keys() and all(
            matches(v, actual[k]) and (k[0] != 'send_email' or set(actual[k]) == set(v) | {'type'})
            for k, v in expected.items()),
        'variables': variables == config['vars'],
        'required secret names': required <= secrets,
        'observability': matches(config['observability'], remote['observability']),
    }


def snapshot(api, version):
    deployment = api('/deployments')['deployments'][0]
    if (deployment['versions'] != [{'version_id': version, 'percentage': 100}]
            or api('/versions')['items'][0]['id'] != version):
        raise ValueError()
    return deployment['id']


def public_result(path):
    try:
        name = path.relative_to('public').as_posix()
        if path.is_symlink() or not re.fullmatch(r'[A-Za-z0-9_./-]+', name):
            return 'invalid path'
        # Request known canonical HTML paths directly. Keep redirects disabled.
        route = {'index.html': '', 'signup.html': 'signup'}.get(name, name)
        url = 'https://mail.relnets.com/' + route
        headers = {'Cache-Control': 'no-cache', 'User-Agent': 'RelNets-Mail-Release-Check/1.0'}
        body = get(url, headers)[1]
        expected = path.read_bytes()
        if body == expected:
            return 'match'
        # Explain the observed edge injection without treating transformed HTML as verified.
        if name == 'index.html':
            beacon = rb'<script [^>]*src="https://static\.cloudflareinsights\.com/beacon\.min\.js[^"]*"[^>]*></script>\n'
            stripped, count = re.subn(beacon, b'', body)
            if count == 1 and stripped == expected:
                return 'HTML differs by one analytics script'
        return 'different bytes'
    except Exception:
        return 'read failed'


def verify(version, bundle):
    config = json.loads(Path('wrangler.jsonc').read_text())
    account = config['account_id']
    if config['name'] != 'webmail-relnets' or not re.fullmatch('[a-f0-9]{32}', account):
        raise ValueError()
    url = f'https://api.cloudflare.com/client/v4/accounts/{account}/workers/scripts/webmail-relnets'
    token = json.loads(subprocess.check_output(
        ['node_modules/.bin/wrangler', 'auth', 'token', '--json'],
        timeout=45, stderr=subprocess.DEVNULL))['token']
    headers = {'Authorization': 'Bearer ' + token}

    def api(path):
        return json.loads(get(url + path, headers)[1])['result']

    before = snapshot(api, version)
    digest = script_digest(*get(url, headers))
    checks = {'bundle': digest == hashlib.sha256(bundle.read_bytes()).hexdigest()}
    checks.update(settings_checks(config, api('/settings')))
    checks['schedules'] = sorted(config['triggers']['crons']) == sorted(
        s['cron'] for s in api('/schedules')['schedules'])
    files = sorted(p for p in Path('public').rglob('*') if p.is_file())
    with ThreadPoolExecutor(max_workers=3) as pool:
        results = list(pool.map(public_result, files))
    count = results.count('match')
    for reason in sorted(set(results) - {'match'}):
        print(reason, results.count(reason))
    checks['assets'] = count == len(files) and count > 0
    checks['stable deployment'] = before == snapshot(api, version)
    print('Version', version, 'SHA256', digest, 'assets', count, '/', len(files))
    for name, passed in checks.items():
        print(name, 'OK' if passed else 'UNVERIFIED')
    return all(checks.values())


if __name__ == '__main__':
    try:
        success = verify(str(UUID(sys.argv[1])), Path(sys.argv[2]))
    except Exception as error:
        print('Verification incomplete:', type(error).__name__, file=sys.stderr)
        sys.exit(2)
    sys.exit(0 if success else 1)
