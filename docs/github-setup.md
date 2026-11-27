# GitHub setup (founder, about 20 minutes)

The authoritative decision and the open question are in `docs/adr/ADR-007-github-organization.md`. Do these in the GitHub web UI; engineering cannot create organizations.

1. Create the organization: https://github.com/organizations/new. Name `heyjambo` if free. Choose the Free plan.
2. Organization settings: require two-factor authentication; add a second owner.
3. Authorise moving this repository into the organization and making it **private** (Settings, Transfer, then Change visibility), or create an empty private `jambo-platform` and let engineering push the history. Archive the public copy afterwards.
4. In the new repository, **try** to create: a branch protection rule on `main` (require a pull request, one approval, the `unit`, `database`, `infra` and `secret-scan` checks), a `prod` environment with a required reviewer, and secret scanning with push protection. **Record which are refused or not enforced on the Free plan.** GitHub's documentation lists protected branches, code owners and private-repository environments as Team-plan features.
5. Decide: stay on Free with the compensating controls (recommended until production), or approve the Team plan's per-seat cost before the first production deploy.
6. Turn on Dependabot alerts. Set `.github/CODEOWNERS` to real handles.
7. Do **not** set the `DEPLOY_ENABLED` variable until the AWS account, the foundation stack and CDK bootstrap exist.

Do not store secrets in the repository. Do not reuse Introd, Elloe AI or personal-website repositories.
