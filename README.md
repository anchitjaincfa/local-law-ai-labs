# Time & Tokens Law OS

A private-by-design legal AI workspace for law firms. The app demonstrates:

- Per-firm onboarding and user scoping
- Encrypted/local-first data handling with optional passphrase lock
- Matter-scoped document ingestion (PDF/DOCX/TXT)
- Citation-aware retrieval + explainable answers
- Per-matter remote connector opt-in
- Immutable audit ledger with hash chain
- Security controls, maintenance jobs, and exportable audit bundles

## Stack

- Next.js (App Router)
- TypeScript
- React
- Tailwind CSS
- In-browser storage model (local-first)
- Optional `pdfjs-dist` + `mammoth` ingestion helpers

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Test / verification

```bash
npm run lint
npm run build
```

## Privacy notes

- This scaffold stores data in browser localStorage; passphrase mode stores an encrypted JSON payload for the whole workspace in-browser.
- Do not upload production legal files until you add explicit tenant isolation and secure backend persistence.

