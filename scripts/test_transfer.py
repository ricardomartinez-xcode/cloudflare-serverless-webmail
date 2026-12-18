import runpy
import stat
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

transfer = runpy.run_path(str(Path(__file__).resolve().parents[1]/"public/relnets-transfer.py"))
LIMIT = transfer["LIMIT"]
EML = b"From: mail@example.test\r\n\r\nhello\r\n"


class Transfer(unittest.TestCase):
    def test_imap(self):
        imap = Mock(spec=["select", "fetch"])
        imap.select.return_value = ("OK", [b"12"])
        imap.fetch.return_value = ("OK", [(b"body", EML), b")"])
        self.assertEqual(list(transfer["imap_messages"](imap, 2)), [EML]*10)
        imap.select.assert_called_once_with("INBOX", readonly=True)
        self.assertEqual(imap.fetch.call_args_list[0].args, ("10", "(BODY.PEEK[]<0.2097153>)"))
        imap.fetch.return_value = ("OK", [(b"body", b"x"*(LIMIT+1))])
        self.assertEqual(list(transfer["imap_messages"](imap, 11)), [None])

    def test_pop(self):
        client = Mock(spec=["stat","list","retr"])
        client.stat.return_value = (2, 100)
        client.list.side_effect = [b"+OK 2 2097153", b"+OK 1 50"]
        client.retr.return_value = (b"+OK", EML.splitlines(), len(EML))
        self.assertEqual(list(transfer["pop_messages"](client, 0)), [None, EML])
        client.retr.assert_called_once_with(1)

    def test_private_files(self):
        with tempfile.TemporaryDirectory() as root:
            folder = Path(root)
            self.assertEqual(transfer["save"](folder, [EML, None]), (1, 1))
            path = folder/"mensaje-01.eml"
            self.assertEqual(path.read_bytes(), EML)
            self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
            with self.assertRaises(FileExistsError):
                transfer["save"](folder, [EML])


if __name__ == "__main__":
    unittest.main()
