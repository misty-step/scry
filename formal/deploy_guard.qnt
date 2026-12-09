// -*- mode: Bluespec; -*-
// Deploy-guard ledger high-water mark: the model the guards implement.
//
// Shared byte for byte by misty-step/overmind (scripts/deploy-guard.mjs, the
// "git" guard) and misty-step/scry (internal/deployguard, the "ledger" guard).
//
// A witness signs an attestation for a candidate SHA against the live base it
// diffed (base). Attestations never expire, so without a high-water mark an
// old, still-valid attestation can redeploy an older release after a newer one
// went live: a silent downgrade. The "buggy" guard is the pre-fix guards, whose
// ledger was write-only; Apalache finds the downgrade in 5 steps (6 states):
//   init, witnessAttests(1), deploy(1, -1), witnessAttests(2), deploy(2, 1), deploy(1, -1)
//
// The fixed guards read every ALLOW from the ledger first. The latest ALLOW is
// the high-water mark (hwm); every SHA it replaced is superseded. A deploy is
//   - bootstrap  when the ledger has no ALLOW yet,
//   - same       when it redeploys hwm (idempotent),
//   - rollback   when the owner signed {rollback: true, rollback_from: hwm} for
//                this SHA, used once,
//   - forward    when the SHA was never superseded and
//                 git:    hwm is an ancestor of the SHA and of base_sha
//                 ledger: the attested base_sha is hwm (no git on the host)
// and anything else is denied as a silent downgrade.
//
// Versions are commits in first-parent order: a larger version is newer.
// Assumption for the ledger guard only: a witness attests a candidate newer
// than the live base it diffed (scry's host has no git history to check it).
// HOST_REVERT models scry-deploy's health-gate revert and scry-rollback: the
// trusted host switches back to an earlier good build and records it.
module deploy_guard {
  const GUARD: str        // "buggy" | "git" | "ledger"
  const HOST_REVERT: bool

  pure val VERSIONS: Set[int] = 0.to(3)
  pure val BASES: Set[int] = (-1).to(3)
  pure val NONE: int = -1

  type Attestation = { sha: int, base: int }
  type Grant = { from: int, to: int }
  // kind: "deploy" | "rollback" | "revert"; from is hwm for a rollback or revert.
  type Entry = { sha: int, kind: str, from: int }

  var hwm: int                   // ledger high-water mark, NONE on an empty ledger
  var superseded: Set[int]        // SHAs an ALLOW (or host revert) replaced
  var deployed: Set[int]
  var attested: Set[Attestation]  // witness-signed, never expire
  var grants: Set[Grant]          // owner-signed rollback promotions
  var used: Set[Grant]            // a rollback promotion is single-use
  var history: List[Entry]        // the ledger's ALLOW entries, in order

  // The monotonic high-water check, before any rollback promotion.
  pure def forward(guard: str, mark: int, gone: Set[int], a: Attestation): bool =
    if (guard == "buggy") true
    else if (mark == NONE) true
    else if (a.sha == mark) true
    else if (gone.contains(a.sha)) false
    else if (guard == "git") a.sha > mark and a.base >= mark
    else a.base == mark

  action init = all {
    hwm' = NONE,
    superseded' = Set(),
    deployed' = Set(),
    attested' = Set(),
    grants' = Set(),
    used' = Set(),
    history' = List(),
  }

  action record(sha: int, kind: str, from: int): bool = all {
    hwm' = sha,
    superseded' = if (hwm == NONE or hwm == sha) superseded else superseded.union(Set(hwm)),
    deployed' = deployed.union(Set(sha)),
    history' = history.append({ sha: sha, kind: kind, from: from }),
  }

  // The witness walks a candidate newer than the live build and signs it.
  action witnessAttests(sha: int): bool = all {
    sha > hwm,
    attested' = attested.union(Set({ sha: sha, base: hwm })),
    hwm' = hwm, superseded' = superseded, deployed' = deployed,
    grants' = grants, used' = used, history' = history,
  }

  // The owner signs a rollback promotion away from the current high-water mark.
  action ownerSignsRollback(target: int): bool = all {
    hwm != NONE,
    target != hwm,
    grants' = grants.union(Set({ from: hwm, to: target })),
    hwm' = hwm, superseded' = superseded, deployed' = deployed,
    attested' = attested, used' = used, history' = history,
  }

  // What the guard decides for a replayed attestation, with no promotion.
  def canDeploy(sha: int, base: int): bool =
    attested.contains({ sha: sha, base: base }) and forward(GUARD, hwm, superseded, { sha: sha, base: base })
  // ... and with the owner's rollback promotion from the high-water mark.
  def canRollback(sha: int, base: int): bool =
    GUARD != "buggy" and hwm != NONE and attested.contains({ sha: sha, base: base }) and
      grants.contains({ from: hwm, to: sha }) and not(used.contains({ from: hwm, to: sha }))

  // Any still-valid attestation may be replayed at any time.
  action deploy(sha: int, base: int): bool = all {
    canDeploy(sha, base),
    record(sha, "deploy", NONE),
    attested' = attested, grants' = grants, used' = used,
  }

  action rollback(sha: int, base: int): bool = all {
    canRollback(sha, base),
    record(sha, "rollback", hwm),
    used' = used.union(Set({ from: hwm, to: sha })),
    attested' = attested, grants' = grants,
  }

  action hostRevert(target: int): bool = all {
    HOST_REVERT,
    hwm != NONE,
    target != hwm,
    deployed.contains(target),
    record(target, "revert", hwm),
    attested' = attested, grants' = grants, used' = used,
  }

  action step = {
    nondet sha = VERSIONS.oneOf()
    nondet base = BASES.oneOf()
    any {
      witnessAttests(sha),
      ownerSignsRollback(sha),
      deploy(sha, base),
      rollback(sha, base),
      hostRevert(sha),
    }
  }

  // Every ALLOW moves forward, redeploys hwm, or is an owner-signed rollback
  // from the high-water mark it replaced (or the trusted host's revert).
  val noSilentDowngrade: bool =
    history.indices().forall(i => i == 0 or {
      val prev = history[i - 1].sha
      val e = history[i]
      e.sha >= prev or e.kind == "revert" or
        (e.kind == "rollback" and e.from == prev and grants.contains({ from: prev, to: e.sha }))
    })

  // The high-water mark is the latest ALLOW.
  val headIsLatestAllow: bool =
    if (history.length() == 0) hwm == NONE else hwm == history[history.length() - 1].sha

  val safety: bool = noSilentDowngrade and headIsLatestAllow
}

// The pre-fix guards: Apalache must find the silent downgrade (negative control).
module overmind_buggy {
  import deploy_guard(GUARD = "buggy", HOST_REVERT = false).*

  run replayDowngradesSilentlyTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .then(deploy(1, -1)).expect(not(noSilentDowngrade))
}
module scry_buggy {
  import deploy_guard(GUARD = "buggy", HOST_REVERT = true).*

  run replayDowngradesSilentlyTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .then(deploy(1, -1)).expect(not(noSilentDowngrade))
}

// The fixed guards: Apalache finds no downgrade; the runs pin each decision.
module overmind_fixed {
  import deploy_guard(GUARD = "git", HOST_REVERT = false).*

  run forwardThenReplayIsDeniedTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .expect(not(canDeploy(1, -1))).then(deploy(2, 1)).expect(safety)
  run ownerSignedRollbackIsAllowedOnceTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .expect(not(canRollback(1, -1))).then(ownerSignsRollback(1)).then(rollback(1, -1))
      .then(deploy(1, -1)).then(witnessAttests(3)).then(deploy(3, 1))
      .then(ownerSignsRollback(2)).then(rollback(2, 1)).expect(not(canDeploy(3, 1))).expect(safety)
  run staleBaseIsDeniedTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(3)).then(witnessAttests(2))
      .then(deploy(2, 1)).expect(not(canDeploy(3, 1))).expect(safety)
}
module scry_fixed {
  import deploy_guard(GUARD = "ledger", HOST_REVERT = true).*

  run forwardThenReplayIsDeniedTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .expect(not(canDeploy(1, -1))).then(deploy(2, 1)).expect(safety)
  run staleBaseIsDeniedTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(3)).then(witnessAttests(2))
      .then(deploy(2, 1)).expect(not(canDeploy(3, 1))).expect(safety)
  run healthRevertThenFixDeploysForwardTest =
    init.then(witnessAttests(1)).then(deploy(1, -1)).then(witnessAttests(2)).then(deploy(2, 1))
      .then(hostRevert(1)).expect(not(canDeploy(2, 1))).then(witnessAttests(3)).then(deploy(3, 1)).expect(safety)
}
