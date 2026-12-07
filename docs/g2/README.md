# Conviction G2 package (revision 3.1)

Read in this order:
1. G2-final-review-report.md      (section 0: what 3.1 corrected; recommendation; resolved/unresolved)
2. G2-revision-notes.md           (history: rev 2, rev 3, rev 3.1)
3. G2-canonical-terminology.md    (normative vocabulary; other documents defer to it)
4. G2-system-architecture.md
5. G2-data-model.md               (section 1a: role grant matrix)
6. G2-api-contracts.md
7. G2-security-and-threat-model.md (section 17: transaction validation; section 18: dependency findings)
8. G2-implementation-plan.md      (section 0: deadline conflict; S0 spikes and safety rules)
9. G2-traceability-matrix.md

evidence-repro/: reproducible G1 evidence. `./run.sh` (Node >= 20, network, read-only RPC) first asserts the helper and lockfile
hashes against expected.sha256, then runs both experiments and saves the npm audit to output/npm-audit.json.
G1 report and archive are unchanged in ~/conviction-g1/.

No implementation, G3, wallet creation, or signing is authorized by this package.
