# Repository instructions

- Keep this repository public and limited to Reader application source, tests and documentation. Never commit actual subscriptions, feed data, personal state, tokens or old private history.
- Use native HTML/CSS/JavaScript, direct RSS/Atom XML plus a lightweight index, and the existing schema-v2 state protocol. Preserve Feed ID and Article Key compatibility and full favorite snapshots. No Projection, Metadata pages, Body Chunks or dynamic registration.
- Keep DOMPurify and safe link handling; missing sanitizer must not allow unsanitized HTML. Reuse existing implementations and make targeted fixes.
- Data target is `Grinch27/rss-data`, `reader/state.json`; only explicitly connected users may synchronize. Do not store tokens persistently. Never target the legacy data repository.
- Do not deploy from this repository or configure deployment credentials. Generator owns production publication. Native acceptance uses synthetic fixtures only unless separately authorized.
