# Comparison: where PoD-lite fits

PoD-lite is not a replacement for logs, git, SLSA or Sigstore. It produces a
different object: a **portable, signed delivery receipt** for an agent task.
This page explains the boundary so you can decide whether you need it.

## At a glance

| Capability | Logs / observability | Signed git commit | in-toto / SLSA provenance | Sigstore cosign | **PoD-lite** |
| --- | --- | --- | --- | --- | --- |
| Proves a record was not changed | usually no | yes (tree + history) | yes (attestation) | yes (signature) | **yes (content id + Ed25519)** |
| Covers files outside git | no | no | build outputs | container/blob | **yes (artifact list)** |
| Records commands, exit codes, output hashes | partial | no | limited | no | **yes** |
| Human approvals with policy | no | review history | policy-dependent | no | **yes (hash-linked chain)** |
| Public append-only commitment | no | no | optional | Rekor/Fulcio | **optional Rekor anchor** |
| Independent witness co-signatures | no | no | no | no | **optional** |
| Offline verification | no | yes | yes | yes | **yes** |
| Agent session evidence | no | no | no | no | **yes (DSH plugin)** |
| Zero runtime dependencies | varies | n/a | n/a | n/a | **yes** |

## When to use what

### Plain logs

Use logs for debugging, monitoring and incident response. They are mutable,
high-volume and usually trusted because they live on infrastructure you control.
They do not give a third party a portable proof.

### Signed git commit

Use it for code history and review. A commit does not capture the test command
that ran, the agent's environment, or files outside the tree, and its signature
proves a committer key, not a delivery policy.

### in-toto / SLSA provenance

Use them for build/supply-chain provenance and policy: who built what, from
which source, with which builder. PoD-lite is complementary; a delivery receipt
can point at a commit/artifact that itself has SLSA provenance. PoD-lite does not
claim SLSA conformance.

### Sigstore cosign / Rekor

Use them for keyless signing and public transparency of artifacts. PoD-lite uses
Rekor for the same reason but anchors **delivery manifests**, and adds approvals,
witnesses and agent-session evidence. You can also use cosign for container
images alongside PoD receipts.

### PoD-lite

Use it when an agent (or automation) hands over work and a human or another
system needs to answer later:

- Was this exactly the delivered tree?
- Which commands/tests actually ran, and did they pass?
- Who approved it, under what policy?
- Can an independent party verify that without trusting the producer's logs?
- Is there a public commitment that this receipt existed at a point in time?

## Combining them

A typical stack:

```text
source commit (signed git)
  -> build provenance (SLSA/in-toto, optional)
  -> agent delivery receipt (PoD-lite)
       -> artifacts + commands + checks + approvals
       -> Rekor anchor (optional)
       -> independent witnesses (optional)
       -> review page (self-contained HTML)
```

PoD-lite does not replace the source-control or build systems; it records the
delivery that closes the loop.

## What PoD-lite deliberately does not do

- It does not run your tests or build your code.
- It does not host logs or provide a dashboard.
- It does not prove the work is correct, safe or compliant.
- It does not prove a human identity, only key possession.
- It does not sandbox `--replay`.
- It does not (yet) implement a full TUF trust root; see
  [RFC-0001](rfcs/0001-trust-root.md).
