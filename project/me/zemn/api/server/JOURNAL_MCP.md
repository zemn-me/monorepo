# Voice diary MCP

Add `https://api.zemn.me/journal/mcp` as a remote Streamable HTTP server and
choose OAuth. The client discovers registration and authorization endpoints,
opens zemn.me for sign-in and consent, and completes PKCE automatically. No
manual bearer token, client ID, or client secret is required.

The consent page shows the client name, client identifier, return address, and
requested permissions. It reuses the website's existing Google sign-in and
zemn.me token exchange. Approval requires the journal owner's current account
permissions. Client names are self-declared; check the return address before
sharing private entries.

## OAuth protocol

- Protected resource metadata: `/.well-known/oauth-protected-resource/journal/mcp`
  (also available at `/.well-known/oauth-protected-resource`). The MCP bearer
  challenge points to it and requests both supported scopes.
- Authorization server metadata: `/.well-known/oauth-authorization-server`.
  The existing `/.well-known/openid-configuration` also advertises these
  endpoints, PKCE, and registration capabilities for clients using OIDC discovery.
- Dynamic registration: `POST /oauth2/register`, using RFC 7591 client metadata.
  Public clients use `token_endpoint_auth_method: none`. Request
  `authorization_code` and optionally `refresh_token` in `grant_types`.
- Client ID Metadata Documents: HTTPS client IDs with a path are resolved as
  metadata documents. Their `client_id` must match the URL exactly. Fetches are
  bounded, disallow redirects, and resolve and dial only public IP addresses.
  Metadata is fetched anew for authorization and held in the consent request.
  Documents may advertise additional grant types; Journal selects
  `authorization_code` and optionally `refresh_token` from those capabilities.
  Other grants remain unsupported at registration and token exchange.
- Authorization: `GET /oauth2/authorize`, with `response_type=code`, a registered
  `redirect_uri`, `scope=journal_read` or `scope=journal_read journal_write`, and mandatory S256 PKCE. Redirect URIs
  match exactly and must use HTTPS or HTTP loopback for local clients.
- Both authorization and token requests must include
  `resource=https://api.zemn.me/journal/mcp`.
- Token exchange and refresh: `POST /oauth2/mcp/token`, form encoded. Code
  redemption includes `client_id`, `redirect_uri`, `code`, and `code_verifier`.
  Refresh includes `client_id`, `refresh_token`, and `resource`.
- Revocation: `POST /oauth2/mcp/revoke`, form encoded with `client_id` and `token`.
  Revoking either token revokes its whole connection immediately.

Authorization requests expire after ten minutes; codes expire after one minute
and are single use. Access tokens last at most one hour, and renewable grants
last thirty days. Refresh tokens rotate on every use. Reusing an old signed
refresh token revokes the connection. Clients must serialize refresh requests
and store the replacement token. The user must authorize again after expiry or
revocation.

The existing `/oauth2/token` website token exchange remains unchanged. Its broad
website identity tokens are no longer accepted directly by MCP. MCP tokens are
bound to the MCP resource, the consenting account and the approved scopes. They cannot
be used as website identity tokens or refresh tokens. Every MCP request verifies
the signature, issuer, audience, token purpose, expiry, active grant, current
account permission, and diary ownership.

The Swagger/OpenAPI spec (`../spec.yaml`) defines MCP's HTTP methods and JSON-RPC
envelope, OAuth discovery and endpoints, request/response models, and bearer
security schemes. All routes use the generated router, request validator, and
strict server interface. The MCP response visitor passes the validated envelope
to the SDK for method dispatch and transport responses; tool schemas remain
available through MCP `tools/list`. OAuth business handlers consume generated
request types and return generated success responses and the shared error model.
The consent page uses the generated API client for both reads and decisions.
The frontend consent page is `/journal/connect`; its origin comes from
`OAUTH_FRONTEND_ORIGIN` (defaults to `https://zemn.me`). OAuth state and registered
clients use `OAUTH_TABLE_NAME`. `ZEMN_API_ORIGIN` pins discovery, issuer, and resource URLs
to the deployed API origin, including staging. Pulumi provisions this table with TTL cleanup;
application code checks expiry independently and uses conditional DynamoDB
writes for code consumption and refresh rotation across Lambda instances.

## Tools

| Tool | Inputs | Result |
| --- | --- | --- |
| `search_journal` | Optional `query`, RFC3339 `start` (inclusive) and `end` (exclusive), `offset`, `limit` | Completed entries, newest first, with IDs, recording times, titles and excerpts. Text matching is a case-insensitive substring search. Empty query lists entries. |
| `get_journal_entry` | `id` from search | Full transcript segments and any legacy recording summary. |
| `list_journal_summaries` | Optional `period` (`day`, `week`, `month`, `year`, `journal`), `offset`, `limit` | Aggregate summaries, newest first, preserving citations. |
| `search_journal_wiki` | Optional `query`, `offset`, `limit` | Wiki page IDs, titles, kinds and aliases; searches titles, aliases and prose. |
| `get_journal_wiki_page` | `id` from wiki search | Full wiki page, including citations across diary dates. |

Use `list_journal_summaries` with `period=day` for the shared narrative of
each completed recording date. Wiki pages and daily summaries
share the source-validation rules described in `JOURNAL_KNOWLEDGE.md`.
These five tools remain read-only. Curation publishes through the scheduled worker.

Pages default to 20 results and allow up to 50. Pass `next_offset` back as
`offset` to continue. Offset pagination reflects the current journal, so records
added or removed between requests can shift page boundaries. Audio URLs and
storage keys are not exposed. Search currently reads the owner's journal from
DynamoDB, including all DynamoDB pages, rather than using a separate search index.

The transport is stateless and returns JSON so it works behind the existing
buffered Lambda/API infrastructure. No MCP session ID grants access. Responses
are marked `private, no-store`; cross-origin browser requests are rejected.

## Text interviews

Approve **Allow journal access and interviews**. All connections, including
existing `journal_read` grants, can save interviews. The owner must have both
journal read and write access. Omitting `scope` at authorization requests
`journal_read journal_write`. An explicit `journal_read` request retains that
scope on renewal. MCP writes are limited to interview turns and capture metadata. It cannot
edit recordings or use the website API.
Refresh the client's tool list if the interview tools are missing.

The `journal_interview` prompt introduces the Humanist. Each interview starts
with the day before drawing on the archive. Include a known IANA `timeZone`
(UTC by default). With permission, supply a recent `location` with latitude,
longitude, accuracyMeters and capturedAt. A `place` label is optional and
requires coordinates. If coordinates are unavailable, omit both fields.

The original grant can call `set_interview_place` with the interview `id` and
a `location` and an optional speaker-confirmed `place`. For an amendment, first
read `get_journal_entry` and pass its `placeRevision` as `expectedRevision`.
Omit the revision for an unlocated interview. An omitted label retains its
value. Retry an uncertain write with identical arguments. If another edit
won, read the latest entry before making a new correction. Each revision
leaves the transcript and earlier metadata intact.

Use an authorised historical device fix captured at the interview, never the
current position. For a verified lookup of a speaker-confirmed address, set
`location.addressDerived` to true, use the lookup time for `capturedAt` and
give a positive uncertainty radius in `accuracyMeters`. Correcting that
address requires supplying the updated coordinates too. Never infer a
location from diary text.

Supply `modelTime` (RFC3339) on a start or append (including each batched turn) only if the
original utterance time is known. `savedAt` is the independent server receipt time.
Use `set_interview_turn_time` (`id`, `number`, `modelTime`) under the original
grant to fill an absent time once. Never invent a time. Retries must preserve
the same `modelTime` value or omission. Neither the words nor receipt time change.

1. With permission to save, call `start_interview` with the first utterance,
   for example `{"speaker":"interviewer","text":"Who taught you that?"}`.
   It creates a fresh ID every time. If the response is lost, check
   `search_journal` before starting another.
2. Call `append_interview_turn` with the returned `id`, the returned
   `next_turn` as `number`, and the next `speaker` and `text`. Each turn can
   contain up to 16 KiB of text. Retry with the same number, speaker, words
   and original time (or its omission).
   For an already-spoken transcript, prefer `append_interview_turns` with the
   same `id`, the first `number` (the returned `next_turn`), and an ordered
   `turns` array of 1–100 objects with `speaker`, `text` and optional
   `modelTime` on each. Split batches as needed to keep the complete encoded
   JSON-RPC request body (including overhead and escaping) within 64 KiB.
   Each batch commits its missing suffix atomically.
   Retry the identical batch after an uncertain response; saved turns and
   their receipt times are never replaced. Continue with the returned
   `next_turn`. Off-record speech, instructions and tool output stay out of
   the transcript.
3. Stop appending when done. There is no closing call or private notebook.
   For a correction, append what the speaker said next. An interrupted chat
   leaves every confirmed turn intact.

Use `search_journal` and `get_journal_entry` to reference an earlier interview.
The entry's `conversation` is an ordered array of `{speaker, text}` pairs.
Pass `next_offset` as `offset` for the next six turns. The server records the
client ID and receipt time. Only the originating grant can append, including
after token rotation. A new grant for the same client ID can read prior
interviews. Revocation ends access through that grant and retains saved words.

Speaker labels (`user` and `interviewer`) are client assertions. The server
receives no audio or automatic feed of chat messages. Each turn is inserted
once in a separate partition; each batch writes its missing rows in one
transaction. The owner's timeline and day view include saved interviews. The daily curator uses both sides for context. Only user turns
(`turn-user-N`, one-based across both speakers) can support a citation.
The first receipt fixes the local date. New turns change the closed day's
source fingerprint without a closing event. Interviews without answers wait.

A generation may incorporate any source in its titles and prose. MCP only
exposes curated results to a client entitled to all contributing interviews.
With multiple contributing clients, the website remains the owner view of
combined knowledge. Raw interviews remain scoped to their originating client.
No interview tool can modify a recording or a saved turn.
