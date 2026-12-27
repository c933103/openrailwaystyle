# Installed Atlas: concurrent page navigations

A worker serializes shell writes, but fetches navigation HTML before taking that lock. The replay starts an older navigation, holds its server response, opens a newer edition from another tab, then lets the held response arrive. It checks the document, the module that actually executes, the order recorded in Cache Storage, and a third native navigation whose loopback origin connection is deliberately dropped. No external map providers, production requests, or real map data are involved.

| Exact worker | Older request arriving last | Installed order | Origin-disconnected reopen |
| --- | --- | --- | --- |
| Main `e19f125f83b04d1b8e2dd7698c5554a243925be1` | Edition 1 HTML and module | 1, 2 | Edition 1 HTML and module |
| Candidate | Edition 2 HTML and module | 2, 1 | Edition 2 HTML and module |

The Node suite repeats with the root and explicit index URLs in both orderings, and with the app hosted at the domain root or below `/maps/`. Controls allow a later intentional rollback and keep an older in-flight response eligible when the newer attempt cannot complete. These tests check the installed shell independently of map rendering, bulk tile retention, and process/worker restarts; they do not resolve those separate #588 cases.

To repeat, create a scratch directory with the original worker at `base/styles/sw.js` and the proposed worker at `next/styles/sw.js`. Run the following from that directory using a local Playwright install and Firefox:

```sh
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost \
  -addext subjectAltName=IP:127.0.0.1,DNS:localhost -keyout key.pem -out cert.pem
ENGINE=firefox node /path/to/replay.mjs
```

The loopback test certificate and key are scratch files, not part of this record. Set `PLAYWRIGHT_PATH` and `REAL_BROWSER` only if using a non-default Playwright install or browser binary.
