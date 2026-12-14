# Consented group summaries (deployment candidate)

This feature extends the existing Baileys gateway, encrypted SQLite database and
FastAPI/Cloudflare provider. It does not create another WhatsApp account, migrate a
community, fetch old history, add a vector database, or introduce dependencies.

**Default: off. No group has been enrolled by this change.** An ordinary Vivo
subgroup may be enrolled; the community parent and announcement channel cannot.
Each subgroup needs its own authorization and consent. Existing environment
allowlisted groups keep ordinary invocation/reply functionality; they do not
silently acquire message collection.

## Before deployment

The repository main is older than the code previously edited inside the live
Codespace. The live Codespace currently requires sign-in. This branch is based on
main commit `3cbd113`; it must **not** be blindly pulled/reset over uncommitted live
personality, Arabic Bible, model routing or gateway changes. Reconcile and commit
those live source changes first, then apply this branch's additive feature diff.
Do not copy `.env`, session databases, WhatsApp credentials or private logs into git.

Use the existing private Docker host and persistent `wa-state` volume. Cloudflare
hosts inference, not this persistent Baileys gateway. Codespaces is temporary
hosting with idle/quota limits, not guaranteed 24/7 service. Do not enable billing
or keep-alive workarounds. No production migration/deployment has been executed.

1. Stop the gateway briefly using `docker compose stop gateway` before a consistent
   private backup of its existing SQLite volume. Keep the backup and encryption key
   private, separately protected; apply a backup expiry policy. Never use
   `docker compose down -v` or change `SESSION_KEY`.
2. Reconcile source as above, review the diff and run CI. The migration only adds
   `summary_*` tables and indexes to the existing encrypted database. It does not
   rewrite WhatsApp authentication, `seen`, `sent`, `control`, or legacy allowlists.
3. In the existing private `.env`, set:

   ```dotenv
   SUMMARIES_ENABLED=true
   SUMMARY_RETENTION_DAYS=7
   SUMMARY_MAX_PER_GROUP=10000
   SUMMARY_TIMEZONE=Asia/Damascus
   SUMMARY_ADMIN_IDS=
   ```

   `SUMMARY_ADMIN_IDS` is an optional extra list of permitted admin PN/LID JIDs;
   keep real values private. Even if it is empty, the sender must be a **current
   admin of that exact subgroup**, verified by fresh Baileys group metadata.
4. Run `docker compose build backend gateway` and `docker compose up -d`.
   Check `/healthz` through the existing private administration path. Both
   services need the same feature flag. Keep the management port loopback/private.
   The existing linked session must be connected and globally resumed. No relink
   should be needed. This deploy enables capability, not collection for any group.

## Exact registration workflow

An authorized administrator must first arrange informed member consent, including
new members who join later. Keep the privacy notice pinned. Disabling summaries is
appropriate if members do not consent; an admin cannot silently imply consent.

The bot account must already have been added by an authorized subgroup admin.
The operator runs this **on the existing Docker host**:

```sh
docker compose exec -T gateway node summary-admin.mjs enroll
```

It prints the **exact fresh command** `/belong enroll <24-hex-code>`.
Do not type the angle-bracket placeholder literally. There is deliberately no
static registration code: it expires after five minutes and is single-use.
The private management API checks the existing `ADMIN_TOKEN`; the token itself is
never echoed or placed in shell arguments. No global pause is required for this
new purpose; the old `/enroll` pause-based chat enrollment remains unchanged.

1. The subgroup admin posts that printed `/belong enroll ...` command **only in
   the Secret Santa subgroup**. A non-admin cannot redeem it. The group is now
   enrolled but collection is still off.
2. The bot posts a privacy notice explaining text/caption/sender/time retention,
   encryption, Cloudflare processing, no historical backfill and withdrawal.
3. **Only after members have been informed and consent obtained**, the same
   current subgroup admin posts the exact fresh `/belong consent ...` command
   printed in the group notice. This attests informed group consent; the software
   cannot independently verify every member's real-world agreement.
4. Recording starts at that moment, for that subgroup only. Old messages are not
   recoverable from this feature. After restart enabled groups remain enrolled.

If needed, the operator can retrieve the current consent command privately:

```sh
docker compose exec -T gateway node summary-admin.mjs status
```

Expired/interrupted enrollment must be restarted. No OTP, QR credential or API key
is needed in WhatsApp or ChatGPT. Enrollment nonces are scoped one-time workflow
challenges, not WhatsApp account login credentials.

## Member requests

Mention the bot, reply directly to its message, or use `/belong`:

```text
/belong لخصلي شو صار اليوم
/belong لخصلي اخر 500 رسالة
/belong شو فاتني من مبارح
/belong عشو اتفقوا بالنهاية
/belong Summarize the last 24 hours
```

Today/yesterday use `SUMMARY_TIMEZONE` (Damascus by default). Explicit counts are
1–1000, hour ranges 1–168. Retention, enrollment time and stored row caps can make
history incomplete. Every response reports its actual available count and warns
that coverage can be partial. Decisions are distinguished from proposals through
the summary prompt; generated summaries can still make mistakes and need review.

## Administrative commands (subgroup admins only)

```text
/belong summary status
/belong summary off
/belong summary delete
/belong summary unenroll
```

- `off`: stops collection/summaries and deletes that group's archive/cache.
  Re-enabling requires fresh enrollment and informed consent.
- `delete`: deletes that group's archive/cache; future collection remains enabled
  if it was enabled. Does not delete messages from WhatsApp itself.
- `unenroll`: stops and purges summaries, removes a dynamically added group's
  allowlist entry. A pre-existing environment-allowlisted group's ordinary bot
  functionality remains intact. No other group or account auth is deleted.
- Global emergency pause/disconnect still works through the existing protected
  management API. Setting `SUMMARIES_ENABLED=false` disables the feature globally;
  use per-group `off` first if stored data should be purged immediately.

## Storage, safety, cost and limitations

- Supported: new `messages.upsert` **notify** text/extended-text and image/video
  captions. No media download/transcription, ephemeral/view-once/protocol content,
  historical append sync, private conversations or own-bot messages.
- Group ID, message ID, sender, timestamp and text are AES-GCM encrypted in the
  same database/key infrastructure. Queries use hashed group/message indexes.
  The index retains timestamps/expiry for efficient ordering/pruning. Secure
  delete is enabled. Logical deletion cannot remove copies in private backups.
- Unique `(group_hash,message_hash)` deduplicates reconnect redelivery. Timestamp
  plus hashed ID orders equal-time messages deterministically; it cannot infer
  their true sub-second send order. Queries and caches are group scoped.
- Default seven-day retention, hard configurable range 1–30 days, capped rows per
  group (default 10,000). The retention ceiling agreed at enrollment is pinned per group; raising the global setting cannot silently extend it. An increase needs fresh enrollment/consent; lowering it prunes earlier. Expired rows/cache are swept each minute and on reads.
  Consent approver identity is removed on disable/unenroll; the encrypted group registration row and disabled marker remain for administration. No chat text is
  copied to backend persistent history or application logs.
- Text bodies only are sent for on-demand inference. No raw sender JIDs or group
  JIDs are sent. Whole messages mentioning assignments/identities/guesses or obvious
  injection are withheld; contact numbers, mentions and URLs are redacted.
  Requests to identify/guess a Secret Santa are refused without AI. No private
  draw/assignment database or guessing tool is connected.
- Prompts treat all records and partial summaries as untrusted. Every generated
  item must carry existing evidence IDs. Output schema/privacy checks fail closed.
  This is defense in depth, **not a formal proof against all obfuscated identities,
  coded messages, hallucinations or prompt injection**. Do not put draw results or
  exceptionally sensitive material in a group archive; disable collection if
  that risk is unacceptable. Summaries intentionally omit names and attribution.
- Chunking uses bounded character budgets, hierarchical reduction and evidence
  validation, maximum 48 calls/235 seconds per request. Up to 180,000 source
  characters are sent; otherwise the newest fitting subset is used and partial
  coverage is reported. No inference is called for passive traffic.
- Identical selections cache for two minutes in encrypted SQLite. New/deleted
  messages, disabling or consent changes invalidate results. Withdrawal/deletion
  during an in-flight job suppresses the reply. Source expiry suppresses it too.
- 2 summaries/member/10 minutes, 4/group/10 minutes, 20 globally/day, one summary
  job at a time. Generic invocation/admin notice throttles also apply. These
  process-local rate counters reset on restart (as existing gateway counters do).
- Uses the existing provider credentials/free quota. No new paid service or
  subscription is activated. A large summary may consume meaningful free quota;
  free-tier exhaustion and model outages return a safe failure. Free inference
  is not unlimited or guaranteed available.

## Validation performed

Run from the repository root:

```sh
npm ci --prefix whatsapp-gateway
npm test --prefix whatsapp-gateway
python -m pip install -r backend/requirements.txt
python -m pytest -q tests
python tests/smoke.py
python tests/summary_smoke.py
```

The second smoke test runs real Node/SQLite, FastAPI/HTTP and a local fake provider
with 501 synthetic incoming messages, a 500-message hierarchical summary and
scoped unenrollment/deletion. It never accesses live group content or API keys.
Live WhatsApp delivery, real Cloudflare summary quality/latency and the production
volume migration still need an authorized staging run after live-source recovery.


### Sender attribution (optional per group)
A current subgroup administrator enables it with:

display command: /belong summary attribution on
Disable display with: /belong summary attribution off

Only after opt-in, new supported messages retain a bounded, sanitized WhatsApp display name and a reply message ID inside the existing encrypted archive. Display names are user-controlled labels, not verified identities. Earlier unnamed records use local member aliases. The model receives sanitized text and hashed evidence IDs, never sender IDs or display-name metadata. Verified evidence IDs are mapped locally to message authors. A direct reply is attributed only when its target is a safe retained message in the same selected group/window. Otherwise the target is explicitly unavailable. Names appearing in prose are not used to identify an author or recipient. Secret Santa identity/assignment filters remain enforced. Attribution may fail closed; coded identities and every adversarial wording cannot be guaranteed detectable. Group members must be informed before an administrator opts in.

### Summary budgets
Gateway environment variables: SUMMARY_USER_LIMIT=4 and SUMMARY_GROUP_LIMIT=8 per ten minutes, SUMMARY_DAILY_LIMIT=100 across the bot per rolling 24 hours. These are internal ceilings, not Cloudflare entitlements or guaranteed free inference capacity. Validation bounds are 1–10, 1–20, and 1–100 respectively. Budget reservations are atomic and persisted in encrypted-session SQLite control state; restarting does not reset them. The response identifies the blocked scope and approximate retry interval. Cached summaries and insufficient-history requests do not spend model-request budget. One model summary job at a time remains enforced. Existing Cloudflare account quotas and backend call/time budgets continue to apply; no billing plan is changed. A single summary can require multiple inference calls when chunking. A budget rejection can therefore occur independently of provider quota errors.


### Literal search of the consented archive
`/belong search "فيفو" | "الاخت فيفيان"` searches the **entire retained post-consent history of the invoking group**, not just the latest 1,000 records. Up to six literal aliases of at most 60 characters each are supported. Arabic normalization handles diacritics, hamzas and whitespace; this is substring matching, not fuzzy identity resolution. Natural requests such as `هل في ذكر لاسمي؟ بقولولي فيفو او الاخت فيفيان` are routed to search; missing aliases prompt clarification. `مختصر` is also recognized as summary intent, so a combined summary-and-search request returns both sections. Explicit today/yesterday/hour windows constrain search; otherwise it starts at consent. Summary generation retains its independent 1,000-message/context bounds.

Indexed 200-row keyset pages are decrypted locally, yielding between pages. No model or external inference call is used for search. Search is invoked only by the existing mention/reply/command gate, scoped to the current enrolled group and existing consent/retention/deletion rules. No historical WhatsApp fetch or new enrollment occurs. Requests are limited to 4/member and 12/group per ten minutes, in addition to the existing invocation guard. Model request budgets are not consumed by search. Current query messages are excluded from their own search.

The response gives a matching-record count, at most five bounded redacted literal excerpts and coverage limitations. Names are shown only when attribution was enabled and a sanitized display label exists. Names in message content are literal text hits, never proof of identity or what was said about a particular person. Sensitive Secret Santa/injection records remain excluded; absence of a match never proves that no mention occurred. Disabling/deleting during pagination suppresses the stale result.


### Partial validated model output
A generated unsafe or malformed-content bullet is independently discarded while other strictly validated bullets remain usable. The reply discloses that points were omitted. An all-filtered response says verification left no usable points; it does not claim no history exists. Invalid overall JSON, malformed item structure and unknown evidence IDs still fail closed. Rejected text never enters reduction prompts or local attribution. This recovery makes no extra inference calls. Uncached requests with more than 50 safe records receive a short in-progress acknowledgement before generation; cache hits remain immediate.
