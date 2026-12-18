# Repository Rules

## Sync Changes with GitHub

Whenever changes are made in this repository:

1. Verify the working tree (`git status` and `git diff`) and ensure no secrets, `.env*` files, or local state files (such as `.cyberxcape-state.json`) are staged.
2. Run relevant tests/checks for the modified code before committing.
3. Stage and commit the changes with a clear commit message.
4. Push the commit(s) to the GitHub remote (`origin`, currently `main`) so that all changes made in this repository are reflected on GitHub.
5. If `git push` fails (for example due to authentication, network access, or remote conflicts), report the failure immediately and do not treat the changes as synced.
