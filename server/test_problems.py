"""What goes wrong is named in one list, hooks/problems.ts: the service, the installer, the README and the issue form keep to it.

    python3 -m unittest discover -s server -p 'test_*.py'
"""

from __future__ import annotations

import re
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# What the service says that is no problem to tell: the plugin deals with each by itself.
HANDLED = {'mic', 'not-heard', 'token', 'loading', 'no-model', 'unknown-sound', 'unknown-clip', 'unknown-play', 'unknown-language'}
# How many places in the plugin drop an error without a word. It may only go down: an error is told, or logged.
DROPPED = 32


def text(path: str) -> str:
    return (ROOT / path).read_text(encoding='utf-8')


class ProblemsTest(unittest.TestCase):
    def setUp(self) -> None:
        found = re.findall(r"^  '?([a-z-]+)'?: \{ code: '(RA-\d\d)', what: (?:'([^']+)'|\"([^\"]+)\")", text('hooks/problems.ts'), re.MULTILINE)
        self.problems = {name: (code, what or other) for name, code, what, other in found}
        self.assertEqual(len(self.problems), text('hooks/problems.ts').count("code: 'RA-"))

    def test_each_name_the_service_and_the_installer_send_is_in_the_list(self) -> None:
        sent: set[str] = set()
        for path in ('server/serve.py', 'server/install.py'):
            for call in re.findall(r'raise (?:Refused|Stop)\(.*|\bcode = .*|self\.fail\(.*', text(path)):
                sent |= set(re.findall(r"'([a-z]+(?:-[a-z]+)*)'(?=\)| if | else|$)", call))
        sent |= set(re.findall(r'run this again" \'?([a-z-]+)', text('server/bootstrap.sh') + text('server/bootstrap.ps1')))
        self.assertLessEqual({'mic', 'no-model', 'no-player', 'port-taken', 'download-failed', 'server-down'}, sent, 'the names are no longer found')
        self.assertEqual(sent - HANDLED - set(self.problems), set())

    def test_the_readme_lists_each_number_with_what_it_means(self) -> None:
        self.assertEqual([code for code, what in self.problems.values() if f'| {code} | {what} |' not in text('README.md')], [])

    def test_the_issue_form_has_the_field_the_report_goes_in(self) -> None:
        self.assertIn('&report=${encodeURIComponent(report)}', text('hooks/report.ts'))
        self.assertIn('id: report\n', text('.github/ISSUE_TEMPLATE/problem.yml'))

    def test_no_more_errors_are_dropped_without_a_word(self) -> None:
        dropped = sum(path.read_text(encoding='utf-8').count('.catch(() => undefined)') for path in (ROOT / 'hooks').glob('*.ts*'))
        self.assertLessEqual(dropped, DROPPED, 'tell it, or log it: see "When something can fail" in CONTRIBUTING.md')


if __name__ == '__main__':
    unittest.main()
