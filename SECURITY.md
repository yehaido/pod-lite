# Security Policy

PoD-lite exists to make agent deliveries verifiable. Its own security
properties therefore matter: a receipt that can be silently rewritten, an
anchor that can be swapped, or a private key that leaks would undermine every
claim the project makes.

This policy covers the PoD-lite CLI, the manifest format and schema, the DSH
plugin, and the CI workflows in this repository.

The system-level analysis — assets, actors, trust boundaries, threat catalogue
and residual risks — is in [`docs/THREAT-MODEL.md`](docs/THREAT-MODEL.md).

## Supported versions

PoD-lite is pre-1.0 and moves fast. Security fixes are provided for the latest
release line only; there are no long-term backports.

| Version | Supported | Notes |
| --- | --- | --- |
| `0.1.x` | :white_check_mark: | Current release line; receives security fixes. |
| `< 0.1` | :x: | Superseded. |
| `main` (unreleased) | Best effort | Fixes land here first and are released as soon as practical. |

The DSH plugin ships its own `0.1.x` version line and is supported together with
the matching CLI release. `podVersion` in a manifest is a **format** version,
not a software version — see [docs/MANIFEST.md](docs/MANIFEST.md).

## Reporting a vulnerability

**Please do not open a public issue, pull request, discussion or social-media
post for a suspected vulnerability.**

Report it privately through [GitHub Security Advisories](https://docs.github.com/en/code-security/security-advisories/guidance-on-reporting-and-writing-information-about-vulnerabilities/privately-reporting-a-security-vulnerability):

1. Open the repository on GitHub.
2. Go to **Security** → **Report a vulnerability**.
3. Describe the issue in the private advisory draft.

This keeps the report visible only to you and the maintainers. If the repository
mirror you use has advisories disabled, contact the maintainers listed in
[`.github/CODEOWNERS`](.github/CODEOWNERS) through a private channel; do not fall
back to a public issue.

A useful report includes:

- affected component (CLI, manifest/canonicalization, signing/verification, Rekor
  anchoring, trust pinning, approvals, witness, DSH plugin, CI, review page);
- affected version, tag or commit;
- impact and the security property that is broken (forgery, replay, privacy,
  key exposure, split view, ...);
- minimal reproduction steps or a proof of concept;
- environment (OS, Node.js version, DSH version) and any relevant logs with
  secrets redacted;
- whether a fix is already known, and any disclosure constraints.

Never include live private keys, production manifests or customer data in a
report. A synthetic fixture is almost always enough.

## What to expect

This is a volunteer-maintained project, so these are targets rather than
guarantees:

- acknowledgement within **5 business days**;
- an initial triage and severity assessment within **10 business days**;
- a fix or concrete mitigation plan within **30 days** for confirmed issues,
  with a coordinated advisory when a release containing the fix is available;
- a default disclosure window of **90 days**, shortened by agreement when a fix
  ships sooner or a vulnerability is already public.

We will keep you informed in the advisory thread and credit reporters by name
or handle unless asked to stay anonymous. There is no paid bug-bounty program.

## Scope

In scope:

| Area | Examples of issues we want to hear about |
| --- | --- |
| Manifest integrity | A receipt can be modified without `id` or signature verification failing; canonical JSON ambiguities; signature payload disagreements between implementations. |
| Signing and keys | Signature forgeries, public-key substitution, Ed25519 usage errors, weak key generation or storage, fingerprint checks that can be bypassed. |
| Canonicalization | Hash collisions or inconsistencies caused by ambiguous normalization (key ordering, Unicode, numbers, duplicate keys) or cross-platform differences. |
| Verification | Checks that can be skipped or short-circuited, artifact/diff hash bypasses, replay that reports success when it should not. |
| Rekor anchoring | Forged or replayed anchors; failures to validate the entry digest, SET, checkpoint, or RFC 6962 inclusion proof; online re-query bypasses. |
| Trust pinning | Pinned-log checks that can be bypassed, confused by URL normalization, or silently downgraded to "no pin". |
| Multi-signature approvals | Reordering, inserting or transplanting approvals; policy-hash tampering; registry/public-key mismatches that verify anyway. |
| Witness co-signatures | Threshold bypasses, checkpoint binding errors, witness-key substitution. |
| DSH plugin | Writing outside the workspace, path traversal, unbounded or unhashed payload retention, capture interfering with sessions, locale/metadata injection. |
| CI workflows and secrets | Secret exposure in logs or artifacts, workflow injection, untrusted PR code gaining access to `POD_ANCHOR_KEY` / `POD_WITNESS_KEY`, artifact upload of private material. |
| Review page | XSS or HTML injection in the generated self-contained review page, or unexpected network requests from it. |
| Localization | Malicious plugin locale metadata that could mislead users about what is captured. |

## Out of scope

The following are **not** vulnerabilities in PoD-lite itself:

- the quality, safety or correctness of the work a receipt describes — a receipt
  is evidence, not an endorsement;
- whether the human/agent behind a signing key is who they claim to be (the
  signature only binds a key to a record);
- upstream issues in Node.js, Git, GitHub Actions, DSH, Sigstore/Rekor, or the
  Rekor deployment you anchor to (report those upstream; we will coordinate);
- a compromised or malicious Rekor server combined with an attacker who already
  controls the local filesystem or the first HTTPS trust decision (see known
  limitations below);
- lost or forgotten keys with no exploit path;
- social-engineering attempts, spam, or abuse in issue threads (use GitHub's
  moderation tools);
- missing features such as key revocation, TUF, or a networked witness service
  (these are documented limitations, not secrets).

## Known limitations

We document these openly because hiding them would be the real vulnerability.
Treat them as threat-model inputs:

- **No Sigstore TUF trust root.** Anchoring fetches the Rekor log public key over
  HTTPS on first use. `.pod/trust/rekor.json` pins that key per URL (TOFU), which
  detects later substitution but cannot fix a poisoned first fetch. Pin the log
  deliberately and commit the pin (see [docs/CI.md](docs/CI.md)).
- **No log-key rotation support.** If a Rekor log rotates keys, you must re-pin
  after verifying the rotation out of band.
- **Witnesses are local records.** Co-signatures defend against a single-log
  split view, but witness keys and records are not a networked witness service
  and must be operated by an independent party to add real assurance.
- **No key revocation or expiry.** Rotating a key changes future receipts and
  requires re-approval/re-anchoring; old records remain in git and public logs.
- **Preview text is stored in clear text.** Evidence files hash full payloads
  but keep bounded previews (2 KiB by default) that may contain secrets. Keep
  `.pod/` out of version control and archives.
- **Coverage is exactly what was listed.** Only the artifacts, diff and commands
  recorded in the manifest are covered. Absence of a file from the receipt is
  not proof that it was untouched.
- **`pod-lite verify --replay` executes recorded commands.** It is safe only for
  receipts you trust or inside an isolated environment. Plain `pod-lite verify` does
  not execute anything.
- **Verification reads manifest-named paths.** Hash verification resolves
  artifact/diff paths against a workspace root, so treat receipts from untrusted
  sources as untrusted input for the verifier too.

## If a key or secret leaks

Rotate first, investigate second, and publish when users need to act. The
public-key registries and Rekor entries are append-only evidence, so assume that
anything already signed or published stays public.

### Receipt identity key (`.pod/keys/ed25519.pem`)

An attacker with this key can create valid new receipts claiming to be you.

1. Stop sealing receipts until the key is replaced.
2. Rotate: `pod-lite init --force` regenerates the key pair and updates the key
   fingerprint in `.pod/config.json`.
3. Re-seal the affected deliveries and publish the new receipts.
4. Treat every receipt signed by the exposed key as untrusted, including ones
   from before the exposure window if you cannot prove when the key leaked.
5. Open a private security advisory so downstream consumers can pin the new
   fingerprint and ignore the old one.

### Rekor anchor key (`.pod/keys/rekor-anchor.pem`, CI secret `POD_ANCHOR_KEY`)

This ECDSA P-256 key signs manifest bytes for `hashedrekord` entries. It cannot
forge receipts, but it can publish arbitrary existing manifest bytes.

1. Remove or rotate the `POD_ANCHOR_KEY` repository secret and delete the local
   anchor key file.
2. Re-run `pod-lite anchor` — a new anchor key is generated automatically — and
   commit the new `.pod/anchors/*.json` file.
3. Leave historical Rekor entries in place: they are public and cannot be
   deleted; note the old anchor fingerprint in the advisory.
4. Keep the pinned Rekor **log** key unchanged; the anchor key and the log key
   are separate.

### Approver key (`.pod/approvers/<name>.pem`)

An approval signed by a compromised approver can no longer be trusted, and the
approver can mint new approvals.

1. Rotate the approver key:
   `pod-lite keygen --name <name> --role <role> --force`.
2. Because verification requires the registry public key to match each approval
   entry, old approvals by that key become invalid. Rebuild the affected
   approval chain from uncompromised participants and re-run
   `pod-lite verify <manifest> --require-approvals`.
3. Review who can modify `.pod/approvers/registry.json`; that registry is the
   team's identity governance and must go through code review.

### Witness key (`.pod/witnesses/<name>.pem`, CI secret `POD_WITNESS_KEY`)

1. Rotate the witness key:
   `pod-lite witness keygen --name <name> --role witness --force`.
2. Old co-signatures no longer match the registry; delete the affected
   `.pod/anchors/<manifest>.witness.json` record and re-sign the checkpoint with
   the new key.
3. Raise `--witness-threshold` if the compromised witness was one of two.

### Other secrets (tokens, cloud credentials, service accounts)

Revoke and rotate at the provider, then audit CI logs and `.pod/` contents for
exposure. If a secret was committed to git history, rotation is mandatory;
history rewriting alone is not sufficient.

## Dependency and supply-chain notes

- The CLI and plugin have **zero runtime dependencies**; they use Node.js
  built-in modules only. This is a deliberate security property — keep it.
- CI pins GitHub Actions to full commit SHAs (with a version comment) and runs
  with read-only default token permissions. Dependabot proposes weekly updates
  for those actions and for any future npm dependencies; review the SHA change
  rather than merging on the version comment alone.
- Workflow inputs are passed through environment variables rather than
  interpolated into shell scripts, checkout credentials are not persisted, and
  release anchoring runs in a protected `release` environment.
- Anchoring secrets are restored only for release jobs and written with mode
  `0600`; they are never uploaded as artifacts.
- A CodeQL workflow analyzes the JavaScript sources for common vulnerability
  classes. It complements, but does not replace, review of the
  security-sensitive modules.

## Safe harbor

We welcome good-faith security research. If you follow this policy, avoid
privacy violations, service disruption, or data destruction, and give us a
reasonable opportunity to fix the issue before disclosure, we will not pursue
legal action or report you to platform authorities for your research. If you are
unsure whether something is in scope, report it privately and ask.

---

*This policy is reviewed when the project changes its threat model, its key
handling, or its logging and trust integration. Please report policy gaps too.*
