# Known issues / blocked work

- **Image hosting/upload is intentionally blocked.** No hosting provider, account, paid allowance, billing method, or upload API is configured. Canva ZIP handling only validates page mappings and downloads a renamed ZIP locally.
- A real Canva ZIP sample is still needed to confirm all filename conventions used by Canva exports. The current parser accepts a page number immediately before the file extension (for example `1.png`, `Page 12.png`).
- `npm audit` reports one high-severity transitive dependency advisory after adding pinned `jszip@3.10.1`; no automatic remediation was run because it could alter the pinned ZIP behavior.