"""No network or credentials needed."""
import hashlib
import unittest
from pathlib import Path
from unittest.mock import patch

import verify_release as release


class ReleaseTests(unittest.TestCase):
    def test_bundle(self):
        data = (b'--mail\r\nContent-Disposition: form-data; name="index.js"\r\n\r\n'
                b'export default {};\n\r\n--mail--\r\n')
        mime = 'multipart/form-data; boundary=mail'
        self.assertEqual(release.script_digest(mime, data), hashlib.sha256(b'export default {};\n').hexdigest())
        with self.assertRaises(ValueError):
            release.script_digest(mime, data.replace(b'index.js', b'other.js'))
        with self.assertRaises(ValueError):
            release.script_digest(mime, data.replace(b'--mail--', b'--mail\r\n\r\nextra\r\n--mail--'))

    def test_active_version(self):
        deployment = {'id': 'one', 'versions': [{'version_id': 'v1', 'percentage': 100}]}
        versions = [{'id': 'v1'}]
        api = {'/deployments': {'deployments': [deployment]}, '/versions': {'items': versions}}.__getitem__
        self.assertEqual(release.snapshot(api, 'v1'), 'one')
        with self.assertRaises(ValueError):
            release.snapshot(api, 'v2')
        versions.insert(0, {'id': 'newer'})
        with self.assertRaises(ValueError):
            release.snapshot(api, 'v1')
        versions.pop(0)
        deployment['versions'][0]['percentage'] = 90
        deployment['versions'].append({'version_id': 'v2', 'percentage': 10})
        with self.assertRaises(ValueError):
            release.snapshot(api, 'v1')

    def test_config_drift(self):
        config = dict(assets={'binding': 'FILES'}, vars={'X': 'one'}, compatibility_flags=[],
                      compatibility_date='2026-01-01', observability={'enabled': True},
                      d1_databases=[dict(binding='DB', database_id='original')], r2_buckets=[],
                      send_email=[dict(name='SEND')])
        remote = dict(config, bindings=[
            dict(type='assets', name='FILES'), dict(type='plain_text', name='X', text='one'),
            dict(type='d1', name='DB', database_id='original'), dict(type='send_email', name='SEND'),
            dict(type='secret_text', name='AUTH_ENCRYPTION_KEY')])
        self.assertTrue(all(release.settings_checks(config, remote).values()))
        remote['bindings'][2]['database_id'] = 'other'
        self.assertFalse(release.settings_checks(config, remote)['bindings'])
        remote['bindings'][2]['database_id'] = 'original'
        remote['bindings'][3]['destination_address'] = 'test@example.test'
        remote['bindings'][1]['text'] = 'different'
        remote['bindings'].pop()
        checks = release.settings_checks(config, remote)
        for key in ['bindings', 'variables', 'required secret names']:
            self.assertFalse(checks[key])

    @patch('verify_release.get')
    def test_static_file(self, get):
        path = Path('public/index.html')
        get.return_value = ('text/html', path.read_bytes())
        self.assertEqual(release.public_result(path), 'match')
        get.assert_called_once_with('https://mail.relnets.com/', {'Cache-Control': 'no-cache', 'User-Agent': 'RelNets-Mail-Release-Check/1.0'})
        get.return_value = ('text/html', b'different')
        self.assertEqual(release.public_result(path), 'different bytes')
        get.side_effect = TimeoutError()
        self.assertEqual(release.public_result(path), 'read failed')

    @patch('verify_release.get')
    def test_modified_html_is_still_unverified(self, get):
        path = Path('public/index.html')
        beacon = b'<script src="https://static.cloudflareinsights.com/beacon.min.js"></script>\n'
        get.return_value = ('text/html', beacon + path.read_bytes())
        self.assertEqual(release.public_result(path), 'HTML differs by one analytics script')
        get.return_value = ('text/html', beacon + b'changed' + path.read_bytes())
        self.assertEqual(release.public_result(path), 'different bytes')

    @patch('verify_release.get')
    def test_signup_uses_canonical_path(self, get):
        path = Path('public/signup.html')
        get.return_value = ('text/html', path.read_bytes())
        self.assertEqual(release.public_result(path), 'match')
        self.assertEqual(get.call_args.args[0], 'https://mail.relnets.com/signup')
        get.return_value = ('text/html', Path('public/index.html').read_bytes())
        self.assertEqual(release.public_result(path), 'different bytes')

    def test_redirect(self):
        self.assertIsNone(release.NoRedirect().redirect_request(None, None, 302, '', {}, 'https://example.test'))


if __name__ == '__main__':
    unittest.main()
