# expiry-actions

Reusable GitHub Actions to monitor expiration dates of standard security and trust artifacts — from local repository files, globs, or live HTTP(S) URLs — with automatic GitHub Issue lifecycle management.

## Why `expiry-actions`?

Security and trust artifacts like `security.txt` (RFC 9116), OpenPGP public keys, W3C Verifiable Credentials / Presentations / StatusLists, and DIF `did-configuration.json` all carry expiration timestamps that silently break trust when forgotten.

Instead of duplicating brittle shell scripts across repositories:

- **One Action per artifact type** (`security-txt/`, `pgp-key/`, `verifiable-credential/`, `did-configuration/`) with typed inputs and minimal standalone bundles (e.g. `security-txt` never bundles `openpgp`).
- **Step Actions, not Reusable Workflows**: each consumer keeps its own `runs-on`, schedules, triggers, and permissions.
- **Local files, globs, and live URLs**: check files in your repo before/after deploy, or monitor published production endpoints (`https://.../.well-known/...`) from a single scheduled workflow.
- **Zero opinionated defaults on windows**: every project sets its own `warn-days` (and optional `critical-days`).
- **Non-failing by default**: opening or updating a tracking Issue is a successful check (`fail-on: none`), avoiding noisy red CI badges and duplicate failure emails while an Issue is already open. Technical errors (HTTP 404, missing files, invalid syntax) always fail the step.

---

## Available Actions

| Action | Path | Standard / Format |
| --- | --- | --- |
| **security.txt** | `security-txt/` | RFC 9116 `Expires:` (RFC 3339, plain text or PGP clearsigned) |
| **PGP Key** | `pgp-key/` | ASCII-armored OpenPGP public keys (primary + subkeys) via pure-JS `openpgp` |
| **Verifiable Credential** | `verifiable-credential/` | W3C VC v1.1 (`expirationDate`), VC v2.0 (`validUntil`), `proof.expires`, VPs (recursive `verifiableCredential`), StatusLists, JWT / VC-JWT / SD-JWT (`exp`, `vc.*`) |
| **DID Configuration** | `did-configuration/` | DIF Well-Known DID Configuration (`did-configuration.json`) Domain Linkage Credentials inside `linked_dids` (JWT and JSON-LD) |

> Cryptographic signature verification is intentionally out of scope — these Actions focus strictly on expiration monitoring and alerting.

---

## GitHub Issues Lifecycle

When `github-token` is provided (requiring `issues: write` permission):

1. Queries **only open issues** tagged with `issue-label` (default: `expiry-warning`).
2. Matches each tracked artifact via an HTML comment marker in the issue body.
3. **Approaching expiration (`WARNING` / `CRITICAL` / `EXPIRED`)**:
   - Creates a new issue if none is open.
   - If an issue is already open at the **same severity**, edits the body/table silently (no comment spam as days tick down).
   - If severity **escalates** (`WARNING → CRITICAL/EXPIRED`, `CRITICAL → EXPIRED`), updates the issue **and posts an escalation comment** to trigger GitHub notifications.
4. **Renewed (`OK`)**: posts a closing comment with the new expiration date and closes the issue (`completed`).
5. **Next expiration cycle**: because closed issues are never reopened, a future renewal cycle opens a clean new issue instead of accumulating years of history in one thread.

### PGP Key Rotation Behavior (`pgp-key`)

Real-world PGP public keys often retain historical expired subkeys (for verifying old signatures or decrypting archived mail). To avoid permanent false alarms:

- **Per-fingerprint issue tracking**: each key/subkey is tracked independently by fingerprint.
- **Active keys/subkeys** are always monitored and open an issue when entering `warn-days`.
- **Already-expired subkeys**:
  - If an **open issue already exists** for that fingerprint, it is updated to `EXPIRED` until you rotate/close it.
  - If **no open issue exists** (historical rotated subkeys, or a subkey you already rotated and closed the issue for), it is silently skipped — as long as at least one active subkey exists.
- **Safety nets**: an expired **primary key** always alerts, and if **all** subkeys are expired (zero active subkeys), it alerts as well.
- If you pass `fingerprints`, only those specific keys/subkeys are evaluated and they **always alert if expired** (skipping historical expired subkeys does not apply).

---

## Usage Examples

### 1. Monitor local files in a repository

```yaml
name: Check Artifact Expirations

on:
  schedule:
    - cron: '0 9 * * 1' # Mondays at 09:00 UTC

permissions:
  contents: read
  issues: write

jobs:
  expirations:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4

      - name: Check security.txt
        uses: gonzalob/expiry-actions/security-txt@v1
        with:
          source: public/.well-known/security.txt
          warn-days: 30
          critical-days: 7
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Check PGP public key
        uses: gonzalob/expiry-actions/pgp-key@v1
        with:
          source: public/.well-known/pgp-key.txt
          warn-days: 45
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Check Verifiable Credentials & Presentations
        uses: gonzalob/expiry-actions/verifiable-credential@v1
        with:
          source: |
            public/.well-known/whois.vp
            public/status/*.json
          warn-days: 30
          critical-days: 7
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Check DID Configuration
        uses: gonzalob/expiry-actions/did-configuration@v1
        with:
          source: public/.well-known/did-configuration.json
          warn-days: 30
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

### 2. Monitor live production endpoints across multiple projects

```yaml
      - name: Check live security.txt endpoints
        uses: gonzalob/expiry-actions/security-txt@v1
        with:
          source: |
            https://example.org/.well-known/security.txt
            https://app.example.org/.well-known/security.txt
          warn-days: 30
          github-token: ${{ secrets.GITHUB_TOKEN }}
```

### 3. Fail the step or chain external alerts (Sentry, Slack, webhooks)

Each Action sets structured outputs (`status`, `results-json`, `ok-count`, `warning-count`, `critical-count`, `expired-count`), so you can either fail the step directly via `fail-on` or trigger downstream notifications:

```yaml
      - name: Check VCs
        id: vc-check
        uses: gonzalob/expiry-actions/verifiable-credential@v1
        with:
          source: https://example.org/whois.vp
          warn-days: 30
          critical-days: 7
          fail-on: expired
          github-token: ${{ secrets.GITHUB_TOKEN }}

      - name: Notify webhook on CRITICAL or EXPIRED
        if: always() && (steps.vc-check.outputs.status == 'CRITICAL' || steps.vc-check.outputs.status == 'EXPIRED')
        env:
          RESULTS: ${{ steps.vc-check.outputs.results-json }}
        run: |
          echo "Trigger custom notification with $RESULTS"
```

---

## Inputs & Outputs Reference

### Common Inputs (all Actions)

| Input | Required | Default | Description |
| --- | --- | --- | --- |
| `source` | Yes | — | Local file path, glob pattern, or HTTP(S) URL (newline-separated for multiple; `#` comments ignored). |
| `warn-days` | Yes | — | Days before expiration to trigger `WARNING`. |
| `critical-days` | No | — | Optional days before expiration to escalate to `CRITICAL` (must be `<= warn-days`). |
| `fail-on` | No | `none` | Minimum status that fails the step: `none`, `expired`, `critical`, or `warning`. |
| `github-token` | No | — | Token with `issues: write` to create, update, and auto-close GitHub Issues. |
| `issue-label` | No | `expiry-warning` | Label used to tag and query open tracking issues. |
| `issue-title-prefix` | No | `[expiry]` | Prefix added to created/updated issue titles. |
| `fetch-timeout-ms` | No | `15000` | HTTP timeout in milliseconds when fetching remote URLs. |

### Action-Specific Inputs

- **`pgp-key/`**:
  - `key-scope` (default `all`): `all`, `primary`, or `subkeys`.
  - `fingerprints` (optional): comma- or newline-separated fingerprints or key IDs to check exclusively.
  - `include-revoked` (default `false`): include revoked keys/subkeys.
  - `require-expiration` (default `false`): fail if a checked key/subkey has no expiration date.
- **`verifiable-credential/` & `did-configuration/`**:
  - `require-expiration` (default `true`): fail if a credential/presentation/`linked_dids` contains no expiration field.

### Outputs (all Actions)

| Output | Description |
| --- | --- |
| `status` | Overall worst status across all checked sources (`OK`, `WARNING`, `CRITICAL`, `EXPIRED`). |
| `results-json` | JSON array with per-source and per-item evaluation results. |
| `ok-count` | Count of sources with `OK` status. |
| `warning-count` | Count of sources with `WARNING` status. |
| `critical-count` | Count of sources with `CRITICAL` status. |
| `expired-count` | Count of sources with `EXPIRED` status. |

---

## Development & Releases

```bash
npm ci
npm run check   # typecheck + esbuild bundles + unit & bundle tests
```

Releases are published via [`.github/workflows/release.yml`](./.github/workflows/release.yml), which builds the bundles, creates an immutable release commit with `*/dist/index.cjs`, pushes tags (`vX.Y.Z` and `vX`), and creates the GitHub Release.
