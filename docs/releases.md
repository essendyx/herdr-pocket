# CI, releases and updates

[← README](../README.md)

## CI

Every push runs [`.github/workflows/ci.yml`](../.github/workflows/ci.yml): all unit and UI tests, shell tests for the installer and the control service (`tests/install.test.sh`, `tests/ctl.test.sh`, with fake `docker`), then the image and a complete Docker install on fresh runners (Ubuntu 24.04, 22.04 and arm64, `tests/e2e/docker-*.sh`): health, time zone, log rotation, health checks, restarts and updates through `ctl` without losing sessions, a second run that changes nothing. After green CI on `main` the image is built for amd64 and arm64 and pushed to GHCR as `sha-<commit>`.

## Releases

Updates are offered from releases. Every merge to `main` becomes a release automatically: once CI passed for the merge and its image is built, [`.github/workflows/release.yml`](../.github/workflows/release.yml) tags it `vX.Y.Z`, publishes a GitHub release with notes generated from the merged pull requests, and points the image tags `vX.Y.Z` and `latest` at that image. The version step comes from pull request labels since the last release: `release:major` or `release:minor`, otherwise patch. Several merges in quick succession end up in one release. A release can still be made by hand (*Actions > Release > Run workflow*, or `gh workflow run release.yml -f stufe=minor`). New installs pull `latest`, so they start on the latest release.

## Contributing

Pull requests merge themselves: `main` has a ruleset that requires the check `CI grün` (a summary job of `ci.yml`), and maintainers enable auto-merge (`gh pr merge --auto --squash`) right after opening a pull request. Pull requests from outside are never auto-merged; they wait for a maintainer. [`AGENTS.md`](../AGENTS.md) holds these rules for coding agents. [`.github/workflows/meldungen.yml`](../.github/workflows/meldungen.yml) reports failed runs and new outside pull requests via Telegram (secrets `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`).

[`.github/workflows/pr-waechter.yml`](../.github/workflows/pr-waechter.yml) looks after pull requests that got stuck. After every merge, after every CI run and every 30 minutes it checks all open ones for a merge conflict with `main`, a CI that never started or never ends, auto-merge that is off, or everything green and still open. Each reason is reported once via Telegram and kept as a label (`hängt: ...`), which goes away when the reason does. A red CI is restarted once; only if it stays red does the watcher report it. It never merges and skips forks, drafts and pull requests labelled `warten`. The rules are in [`scripts/pr-waechter.ts`](../scripts/pr-waechter.ts); `--probe` only prints what it would do.

## Updates in the app

The app looks for a new release every minute and whenever it is opened, by reading the small `latest.json` that the release workflow attaches to every release (`github.com/<repo>/releases/latest/download/latest.json`, not the GitHub API, so the API limit of 60 requests per hour does not apply). Only when that file names a different release does it run the full check through the API, which otherwise runs every 30 minutes as a fallback. It offers only the latest published release, with its version, date and release notes. There is no channel to pick and no list of commits. A version that is already newer than the latest release is never rolled back.

*Alle Versionen* in the settings opens the changelog: every release below each other, newest first, each with its version, date and notes (GitHub's generated text tidied up), and the installed one highlighted. The server fetches 30 releases per page from the API and the list loads older pages as you scroll. After an update each device shows a card *Aktualisiert auf vX.Y.Z* once; its *Was ist neu* opens the changelog at that version, and *Was ist neu* on the update card jumps to the offered one.

Without Docker the app always runs from its own folder, `~/herdr-pocket` (a separate clone, never the folder you work in). `install-legacy.sh` creates it, and when it finds an existing unit that points at another folder it moves the unit's `WorkingDirectory` to `~/herdr-pocket` (set `HERDR_POCKET_APP_DIR` for another path). It refuses a folder that is a Git worktree or has further worktrees. The running app refuses updates and PR testing from such a folder as well. Updates there fast-forward `main` to the latest release.

A new version shows up as a dot on the settings tab and installs with one tap. The update goes through `ctl`: it remembers the image ID the app is running, pulls the new image, starts only the `app` container (agents keep running) and waits up to two minutes for its health check. If the new app is unhealthy or keeps restarting, `ctl` puts the old image back and starts it again. After a good update it takes the compose files and `ctl.sh` from the new image and deletes old images (it keeps the current and the previous one). The session server picks up the new image when you restart the agents in the app.

## Testing a pull request

Maintainers can try an open pull request on their own install without Docker. *Settings > PR testen* appears only if `gh` on the machine is logged in with push rights on the repository of the app. Everyone else, and every Docker install, does not see it.

- **Switch:** the list shows open PRs with their test status (green, running, red, none). *Testen* is enabled only for PRs with green tests. The app first copies your data folder (`~/.config/herdr-app`; if the whole folder is over 200 MB, `uploads/` is left out, and a restore or fallback then keeps the live `uploads/`) to `~/.config/herdr-app.pr-backup`, checks out the PR head in the app folder and starts it once in a trial run; if the PR does not start there, the switch is refused and the app stays on production. Otherwise it restarts. PRs from forks or from authors without write access are marked as foreign code: it runs with your sign-ins (Claude, GitHub, Telegram and so on).
- **Banner:** while a PR runs, a bar at the top says *Testversion: PR #n*. It changes to *PR is closed* or *PR is merged* when that happens. *App-Ordner nicht auf Production* means the folder is neither on `main` nor on the tested PR.
- **Back:** *Zurück zu Production* returns to the commit you left and restarts. You choose *Zurückspielen* (put the backup of your data back, changes made during the test are lost) or *Behalten* (keep the data as it is now).
- **Automatic fallback:** `bin/pr-guard.sh` runs outside the app, set up by `bin/pr-guard-setup.sh` (called by `install-legacy.sh`) as a systemd drop-in on the app unit plus a timer. It counts starts and rolls back after three starts without a health report, or if the app is not healthy after three minutes (healthy means the app has been answering for a minute and the page has loaded once in the browser): the folder goes back to `main`, the data from the backup is restored (the broken state is kept in `herdr-app.pr-broken`), and the app tells you with a push message (and Telegram, if set up) and in the update status. The guard is a copy under `~/.local/share/herdr-pocket`, so a tested PR cannot change it.
- **Too old:** PRs that do not contain the guard script (opened before this feature) count as too old; update them on `main` first. A folder with several worktrees, or local changes, blocks switching.
