"""Exercise the same complete cost plan as CI without contacting Geofabrik."""
import errno
import importlib.util
import socket
import unittest
from contextlib import closing
from unittest.mock import Mock, patch
from urllib.error import HTTPError, URLError

spec = importlib.util.spec_from_file_location('cost', 'scripts/plan-mainline-acquisition.py')
cost = importlib.util.module_from_spec(spec)
spec.loader.exec_module(cost)

DATE = '2026-11-02'
CHECKSUM = b'1abC' * 8 + b'  dated.osm.pbf\n'


class PlanTest(unittest.TestCase):
    def setUp(self):
        self.calls = []
        self.failures = {}
        self.size = 1000
        self.checksum = CHECKSUM
        self.addCleanup(patch.stopall)
        self.connect = patch('urllib.request.build_opener').start()
        self.connect.return_value.open.side_effect = self.open
        self.wait = patch('time.sleep').start()

    def open(self, request, timeout):
        self.assertEqual(timeout, 90)
        self.assertEqual(request.get_header('User-agent'), cost.acquire.UA)
        method = request.get_method()
        self.assertEqual(method, 'GET' if request.full_url.endswith('.md5') else 'HEAD')
        self.calls.append((method, request.full_url))
        if len(self.calls) in self.failures:
            raise self.failures[len(self.calls)]

        def read(limit):
            self.assertEqual(method, 'GET')
            self.assertEqual(limit, 4097)
            if isinstance(self.checksum, Exception):
                raise self.checksum
            return self.checksum

        return closing(Mock(headers={'Content-Length': str(self.size)}, read=read))

    def test_recovery_retries_only_failed_operation(self):
        self.failures = {3: URLError(OSError(errno.ENETUNREACH, 'network')),
                         15: URLError(socket.gaierror(socket.EAI_AGAIN, 'temporary DNS'))}
        recovered = cost.plan(DATE)
        self.connect.assert_called_with(cost.acquire.NoRedirect)
        self.assertEqual([c.args for c in self.wait.call_args_list], [(5,), (10,)])
        self.assertEqual(self.calls[2], self.calls[3])
        self.assertEqual(self.calls[14], self.calls[15])
        self.assertEqual(self.calls[2][0], 'HEAD')
        self.assertEqual(self.calls[14][0], 'GET')
        self.assertEqual(recovered['preflightRequests'], 18)
        self.assertEqual(len(self.calls), 18)
        successful = [c for i, c in enumerate(self.calls, 1) if i not in self.failures]
        self.failures.clear()
        self.calls.clear()
        normal = cost.plan(DATE)
        self.assertEqual(self.calls, successful)
        self.assertEqual(normal['preflightRequests'], 16)
        self.assertEqual(recovered, dict(normal, preflightRequests=18))
        self.assertEqual(normal['pbfBytes'], 8000)
        self.assertEqual(normal['sources'][-1]['sourceMd5'], '1abc' * 8)

    def test_budget_shared_even_between_continents(self):
        for attempts in ([1, 2, 3], [1, 10, 18]):
            with self.subTest(attempts=attempts):
                self.calls.clear()
                self.wait.reset_mock()
                self.failures = {n: URLError(OSError(errno.EHOSTUNREACH, 'down')) for n in attempts}
                with self.assertRaises(URLError) as caught:
                    cost.plan(DATE)
                self.assertIs(caught.exception, self.failures[attempts[-1]])
                self.assertEqual(len(self.calls), attempts[-1])
                self.assertEqual(self.wait.call_count, 2)

    def test_no_retry_on_response_or_other_errors(self):
        for error in [HTTPError('url', code, 'stop', {}, None) for code in (301, 404, 429, 503)] + [
                URLError('unknown'), URLError(TimeoutError()), URLError(ConnectionResetError()),
                URLError(socket.gaierror(socket.EAI_NONAME, 'invalid')), ValueError('redirect')]:
            with self.subTest(error=str(error)):
                self.calls.clear()
                self.failures = {1: error}
                with self.assertRaises(type(error)) as caught:
                    cost.plan(DATE)
                self.assertIs(caught.exception, error)
                self.assertEqual(len(self.calls), 1)
                self.wait.assert_not_called()

    def test_never_replay_sidecar_read(self):
        self.checksum = URLError(OSError(errno.ENETUNREACH, 'mid-stream'))
        with self.assertRaises(URLError):
            cost.plan(DATE)
        self.wait.assert_not_called()
        self.assertEqual(len(self.calls), 2)

    def test_all_original_validations_after_reconnect(self):
        self.failures = {1: URLError(OSError(errno.ENETUNREACH, 'network'))}
        for self.size, self.checksum, message, attempts in [
                (0, CHECKSUM, 'Unbounded', 2),
                (cost.acquire.MAX_PBF_BYTES + 1, CHECKSUM, 'oversized', 2),
                (100, b'invalid', 'Invalid dated', 3),
                (100, CHECKSUM + b' ' * 4097, 'Invalid dated', 3),
                (19 * 1024**3, CHECKSUM, 'Worldwide download budget', 17)]:
            with self.subTest(message=message):
                self.calls.clear()
                self.wait.reset_mock()
                with self.assertRaisesRegex(ValueError, message):
                    cost.plan(DATE)
                self.wait.assert_called_once_with(5)
                self.assertEqual(len(self.calls), attempts)


if __name__ == '__main__':
    unittest.main()
