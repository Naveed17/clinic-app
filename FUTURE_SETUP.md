# Future setup list

Things decided but left for later. Add new items at the bottom.

## 1. Separate public releases repo (keep source private, updates still work)

**Status:** pending (decided 2026-12-22, postponed)

**Problem**
- `Naveed17/clinic-app` is private. The installed app downloads updates from that repo's
  GitHub Releases. Without a token GitHub answers 404, so clinics cannot update.
- It only works on the developer PC, where `GH_TOKEN` is set in the Windows user environment.
- A client on v1.0.101 cannot update (big permission / 404 error).
- OmniPOS (`Naveed17/Omnipos`) has the same setup and the same problem.
- Making the repo public would fix updates but expose all source code (anyone could remove
  the license checks). GitHub has no "private code, public releases" option for one repo.

**Plan**
1. On GitHub, create a **public** repo `Naveed17/careflow-releases` (tick "Add a README").
   It holds only installer files, no source.
2. Create a fine-grained personal access token with access to `careflow-releases` only,
   permission **Contents: Read and write**. Save it in `clinic-app` → Settings → Secrets and
   variables → Actions as `RELEASES_TOKEN`.
3. Code changes:
   - `src/main/updater.ts`: feed `repo: 'careflow-releases'`, no token.
   - `package.json` → `build.publish.repo`: `careflow-releases`.
   - `.github/workflows/release.yml`: publish with `secrets.RELEASES_TOKEN` and
     `--repo Naveed17/careflow-releases`; verify with anonymous downloads (curl) of
     `latest.yml`, the blockmap and the installer.
4. Bump the version (next after the current one), tag and push. Check that the release appears
   in `careflow-releases`.
5. One time per client: old installs still look at the private repo. Download the new
   `CareFlow-Setup.exe` from `careflow-releases` Releases and install it over the old app.
   Data in `%APPDATA%\CareFlow` is kept. After that, updates are automatic.
6. Same for OmniPOS later: `omnipos-releases` repo (`src/shared/releaseRepo.ts`, its
   `package.json` publish config and `.github/workflows/release.yml`).

**Notes**
- Checked 2026-12-22: no tokens, private keys or `.env` files in either repo's git history.
- Extra hardening for later: keep license decisions on the server, obfuscate the bundled
  code, code-sign the installer.
