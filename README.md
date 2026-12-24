# FairSplit

Snap a restaurant bill. AI reads every line (items, quantities, prices, GST, VAT, service charge, discounts) and the app checks it against the printed total before anyone splits it.

Built for Indian restaurant bills: alcohol VAT is kept separate from food GST, and every bill is verified against its own printed total.

## How it works

- **Frontend:** React + TypeScript (Vite), served by Cloudflare Pages. Photos are resized in the browser.
- **API:** Cloudflare Pages Functions under `/api`.
- **Data:** Cloudflare D1 (bills, items, charges, AI call log) and Workers KV (photos, auto-deleted after 30 days).
- **AI:** Gemini Flash behind a swappable adapter (`functions/_lib/ai`). The AI only reads; all arithmetic lives in `core/`, which is unit-tested and shared by the browser and the server.

Everything runs on free tiers with nothing that pauses when idle.

## Project docs

- [PRD](https://claude.ai/artifact/WChXtVn9LKf5qRS3ia4Kou)
- [Backend architecture](https://claude.ai/artifact/KXssqSkkhcy4SbXQUwLtQ3)
- [Frontend technical doc](https://claude.ai/artifact/DSLhy8U14t9Qi58DRUZwBe)

## Local development

```sh
npm install
npm run build
npm run migrate:local
npm run pages:dev        # API with the mock AI on http://127.0.0.1:8788
npm test                 # core unit tests
```

## Layout

| Folder | Contents |
| --- | --- |
| `app/` | Web app |
| `functions/api/` | API routes |
| `core/` | Money in paise, normalisation, reconciliation |
| `migrations/` | D1 schema |
| `prompts/` | Versioned extraction prompts |
| `evals/` | Golden set and scoring (block 4) |
