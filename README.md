# 阅流 / Yueliu

A lightweight RSS and Atom reader with offline caching and GitHub-backed reading state.

Static HTML, CSS and JavaScript; reads `index.json` and RSS/Atom XML from the same origin. The Generator assembles the published files under `/reader/`. No build framework or article projection is required. Reading state uses schema v2 and explicit user-authorized synchronization to `Grinch27/rss-data`; credentials stay in page memory. A repository Contents credential is repository-wide, not limited to the state file.

## Initialization candidate

This is an incomplete integration candidate, not a production release. Exact DOMPurify 3.4.17 and its accompanying license must be restored before production use. Missing sanitizer falls back to text-only rendering. See `vendor/README.md`. Native browser/IndexedDB/HTML acceptance is pending. No private subscriptions, real state, credentials or production endpoints belong in this repository.

## License

MIT; original copyright retained in `LICENSE`. DOMPurify is a separate third-party dependency (Apache-2.0 or MPL-2.0 as indicated by its upstream header); retain its original license and notices. Do not substitute a different release silently.
