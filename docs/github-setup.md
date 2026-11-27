# GitHub setup checklist (founder, about 15 minutes)

Do these in the GitHub web UI. Engineering cannot create organizations.

1. Sign in with a company-controlled identity. Create an **organization** for HeyJambo Inc. (suggested names, if free: `heyjambo`, `heyjambo-inc`). Choose the Free plan; no purchase is needed.
2. Org settings: require **two-factor authentication** for all members; add **at least two owners**.
3. Create a **private** repository named `jambo`, **empty** (no README, no .gitignore, no license; the first push supplies them).
4. Repository settings after the first push:
   - Default branch `main`; **branch protection** on `main`: require pull request, 1 approval, status checks (`unit`, `database`, `secret-scan`), no force-push, no deletion.
   - Enable **secret scanning and push protection**, **Dependabot alerts**, and (if offered on the plan) code scanning.
   - Actions: allow GitHub-authored and verified actions only.
5. `.github/CODEOWNERS` names Owen (`@owen-introd`) for the whole repository. Replace or extend it when the HeyJambo organization and teams exist. Note: with a single owner who is also the author, requiring Code Owner review blocks merging your own pull requests unless an admin bypass is allowed; add a second reviewer before enabling that setting.
6. Give Claude Code (this session) access only to this repository through the Claude GitHub App: install it on the org and select **only** `jambo`.
7. Tell Claude the exact `org/jambo` name. Claude then attaches the repository and pushes the prepared first commit on a branch for review.

Do not store secrets in the repository. Do not reuse Introd, Elloe AI or personal-website repositories.
