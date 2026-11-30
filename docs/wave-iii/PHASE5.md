# Phase 5: accessibility, large-screen and native readiness, qualification, release gate

Delivered: real-browser qualification harness + evidence; accessibility repairs; native API inventory with anonymous-probe contract test; gates `native_api_contract` and `browser_qualification` (NOT_RUN when no Chromium); runbook; deployment checklist; physical qualification kit; known limitations; native roadmap.
Security defect found and fixed by the contract test: `GET /media/:id/metadata/search` and `POST /media/:id/metadata/match` had no authentication. Anonymous callers could query metadata providers and overwrite an item's metadata. Both now require an admin (regression test; mutation-checked).
User-facing defect fixed: sign-in crashed the web app for every user (name field mismatch).
Migrations: none.
