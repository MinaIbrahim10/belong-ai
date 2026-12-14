# BELONG AI

Existing companion for a WhatsApp youth group. This branch adds **disabled-by-default consented group summaries**. No new group has been enrolled or contacted by this change; live deployment/source reconciliation is still pending. See the deployment guide before updating the running host.

Node 24 + Baileys 7.0.0-rc14 gateway; FastAPI backend; encrypted SQLite linked-device state; curated Arabic answers; configurable hosted inference.

## Safety defaults

- WhatsApp connection disabled, replies paused, group allowlist empty.
- Production IDs ignored unless `PRODUCTION_APPROVED=true` after explicit administrator approval.
- Only `/belong`, verified mentions, or replies to a recently sent bot message trigger responses or on-demand inference. Optional passive collection needs separate subgroup enrollment and informed consent.
- No conversation archive by default. Optional summaries retain encrypted text/captions only after consent; no historical sync, media downloads, view-once decoding, automatic invitations or group joining.
- Ordinary invoked chat has short-lived in-memory context. Group summary history is separately controlled and expires by retention policy.
- Baileys is unofficial: account restriction, logout and protocol breakage remain possible.

## Run tests

```sh
npm ci --prefix whatsapp-gateway
npm test --prefix whatsapp-gateway
python -m venv .venv
. .venv/bin/activate
pip install -r backend/requirements.txt
python -m pytest -q tests
python tests/smoke.py
python tests/summary_smoke.py
```

## Start on an authorized free VM

```sh
python deployment/init-secrets.py
# Privately edit .env: provider, allowed TEST_GROUP_IDS, CONNECT_WHATSAPP=true.
docker compose up -d --build
python deployment/admin.py qr
# Privately view /tmp/belong-link.png; scan from WhatsApp Linked devices. Delete the PNG.
python deployment/admin.py resume
```

Keep HTTP management bound to host loopback. Use authenticated SSH port forwarding or the provider's private console; never publish port 8080. Never paste a QR, session file, OTP or token in chat/GitHub.

See [deployment](docs/DEPLOYMENT.md), [architecture](docs/ARCHITECTURE.md), [privacy](docs/PRIVACY.md), [research](docs/RESEARCH.md), [QA](docs/QA.md) and [troubleshooting](docs/TROUBLESHOOTING.md).

## Optional consented group summarization

See [group summary deployment and privacy guide](docs/GROUP_SUMMARIES.md). This feature is off by default; legacy enrolled groups do not gain passive collection. Deployment must reconcile uncommitted live source first.
