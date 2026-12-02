# Current source of truth

- Repository: `https://github.com/Aliuliu001/Waywall-blucgim` (public).
- Base scope: Wayground, Wordwall, Blooket and Gimkit; MC and FITB only.
- Canonical row distinguishes MC wrong answers from FITB accepted alternatives.
- MC must have exactly one correct answer plus three wrong answers.
- Free-first policy: do not choose, activate or depend on paid Cloudflare/R2/Worker/Access/domain services. If dashboard requires a card, billing enrollment, upgrade or payment, stop and ask Ngọc before proceeding.
- Images are local IndexedDB previews until a separately verified R2 public URL exists. Never export a blob/data URL.
- Completed and pushed: canonical model/validation, browser paste editor and CSV/text exports. GitHub Pages is live at `https://aliuliu001.github.io/Waywall-blucgim/?v=c855ad5`.
- Verification: 14 Node tests passed; syntax checks passed; local browser successfully imported bilingual MC/FITB rows and downloaded Blooket CSV. GitHub Pages API reported `built` and live HTML contained the export control.
- Next implementation slice: Wayground XLSX export, actual Blooket bilingual import trial, then IndexedDB image preview/mapping. Cloudflare account/R2 provisioning is blocked pending owner login because dashboard presented anti-bot security verification in this environment; no Cloudflare resource was created.
