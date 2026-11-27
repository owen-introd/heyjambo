# ADR-007: Dedicated GitHub organization, a single monorepo, and the Free-plan limits

**Founder directive:** D-7  
**Status:** Accepted by founder directive (D-7). Organization not created. One conflict needs a founder decision.

## 1. Context

The founder directed (D-7) a dedicated GitHub organization `heyjambo` on the Free plan with private repositories, MFA, branch protection, pull-request reviews, tests, dependency monitoring, secrets, CI/CD, AWS OIDC and deployment approvals. The existing website codebase was to be audited first (none exists: the founder confirmed it is not built). Candidate repositories are `heyjambo/jambo-platform`, `jambo-infrastructure`, `jambo-design-system` and `jambo-docs`; a monorepo is acceptable and redundant repositories are not. No JAMBO code may live in Introd or Elloe AI repositories, and the founder creates the organization.

**Current state.** The repository exists at `https://github.com/owen-introd/heyjambo`, which is **public** and under an account linked to Introd. The founder approved pushing to it. The organization `heyjambo` does not exist yet, and its name could not be checked because the GitHub API was blocked (HTTP 403). There is no existing website repository: the storefront was built new in this monorepo as `apps/storefront`.

**Conflict found.** GitHub's documentation (read during this work) lists protected branches and code owners among the Team-plan features for private repositories, and says Free users can configure environments (and so required reviewers) only for public repositories. So the Free plan, with private repositories, cannot enforce branch protection, required reviews or deployment approvals as D-7 asks. The documentation does not say whether branch protection rules are enforced or ignored on private repositories under a Free organization, whether secret scanning or push protection is free, or how many Actions minutes are included; these must be checked in the live organization.

## 2. Decision

1. One organization, `heyjambo`, created by the founder, with two-factor authentication required and at least two owners.
2. **One monorepo**, `jambo-platform`, holding `apps/`, `packages/`, `infra/` and `docs/`. A design system becomes a package inside it. The storefront lives in this monorepo as `apps/storefront`, because no separate website repository exists.
3. The repository starts **private**. The current public repository is moved or transferred only with the founder's authorisation, and the public copy is then archived.
4. Until the plan question below is decided, controls that do not depend on plan tier are in force: CI on every pull request, a history secret scan, Dependabot, CODEOWNERS file, OIDC roles that trust one repository and one environment, a manual-only deploy workflow gated by a `DEPLOY_ENABLED` variable, and a diff step before every deploy.
5. **Decision needed from the founder** (see Alternatives): how to obtain enforced approvals before the first production deploy.

## 3. Alternatives considered

**A. Stay on Free with private repositories, using procedural controls.** Costs nothing. Approvals are by convention, not enforced. Acceptable while one person commits, weak once others do.
**B. Make the repository public on Free.** Branch protection and environment reviewers are available on public repositories. The code is then readable by everyone. The founder chose private, and the ADRs and infrastructure detail are better kept private.
**C. Upgrade to the Team plan.** Enforces protected branches, required reviews, code owners and environment approvals on private repositories. It is a per-seat monthly charge (about $4 per user per month at the time of writing; unverified, check https://github.com/pricing) and needs the founder's approval.
**Recommendation:** A now; C approved before the first production deploy, because "deployment approvals" is a stated D-7 requirement.
**Repository count.** Four repositories as listed in D-7 versus one. One, because a single operator, shared types and one CI pipeline are worth more than separation today. `jambo-infrastructure` is split out only if different people need different access.

## 4. Rationale

A dedicated organization removes the ownership tie to Introd and makes the company the owner of its code. A monorepo keeps one review, one CI and one version history while the team is small. Naming the Free-plan gap now prevents a false assurance: a rule that looks configured but is not enforced is worse than a documented gap.

## 5. Technical consequences

- CI runs unit tests, database tests against PostgreSQL 16, brand and catalog checks, an offline CDK synth with cfn-lint, and a gitleaks history scan. The gitleaks command-line tool is used, because the packaged action needs a paid licence on organization repositories.
- Deployment authenticates with short-lived OIDC tokens, so no AWS key exists in GitHub. Trust is scoped to `repo:<org>/<repo>:environment:<env>`.
- If the repository moves to a new organization, the OIDC trust subject changes with it, and the foundation stack is redeployed with the new value.
- The workflow files have never run on GitHub. The first execution is their test, and action versions should be pinned by commit SHA before production use.

## 6. Commercial implications

Ownership and continuity: the code belongs to the company's organization and survives any single person. A paid plan is a small cost for enforced approvals and should be bought when the second person gets write access or when production is deployed, whichever is first.

## 7. Security implications

MFA is enforced for all members. Secrets are never committed (history scan on every change) and AWS keys do not exist (OIDC). Dependabot raises dependency updates. The deploy role can only assume CDK bootstrap roles. Making a repository public exposes its history permanently, so anything sensitive must stay out of the public repository, including financial, supplier and identity information.

## 8. Estimated costs

Free plan: $0. Team plan: a per-seat monthly charge to be confirmed, only with approval. Actions: the Free organization plan includes a dollar amount of compute credit per month for private repositories (the documentation gives no minute count); these jobs are small. All dollar figures below are planning estimates from published list prices as the author understands them. They are NOT verified against the provider's current price page or any account, and no spend has occurred.

## 9. Dependencies

- Founder: create the organization, enforce MFA, add a second owner, authorise the repository transfer or recreation, and decide the plan question.
- GitHub App permission for Claude on only the chosen repository, if continued access is wanted.
- None: no separate website repository exists.

## 10. Implementation requirements

1. Create the organization and repository (founder).
2. Move the code with history, and archive the public copy once the new one is verified.
3. Turn on Dependabot alerts and check, in the live settings, whether secret scanning and push protection are available.
4. Try to create a branch protection rule and a `prod` environment with a required reviewer; record whether each is enforced or refused.
5. Set the repository variables for the deploy workflow only when the AWS account is ready.
6. Run CI on `main` and fix whatever the first real run finds.

## 11. Acceptance criteria

1. The organization exists, MFA is required, and at least two owners are listed.
2. The repository is private and the public copy is archived or deleted.
3. CI is green on `main`, including the secret scan.
4. The branch-protection and environment-approval question has a recorded result: enforced, or documented as unavailable with the compensating controls and the founder's decision on the upgrade.
5. A deploy attempted with `DEPLOY_ENABLED` unset is refused; with it set and an unapproved branch, a production deploy is refused.

## 12. Current status

**Architecture selected:** yes. **Designed:** yes. **Implemented:** the repository and its workflows exist on GitHub in the founder's personal-organisation repository, public. `main` carries the scaffold (commit 4d7a767); `chore/codeowners-owen` carries a CODEOWNERS change (no pull request opened). The workflows are **written and linted (actionlint clean) but have not been shown to run**: the only CI run on `main` was still queued when last checked. **Configured:** no branch protection, no secret scanning, no organization. **Production:** not applicable.

## 13. Outstanding founder actions

- Create the organization at https://github.com/organizations/new (name `heyjambo` if free), enforce MFA, add a second owner.
- Authorise moving `owen-introd/heyjambo` into the organization and making it private.
- **Decide** the Free-plan conflict: stay on Free with procedural controls (recommended until production), or approve the Team plan's per-seat cost before the first production deploy.
- None for the website: no separate repository exists.
