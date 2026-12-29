---
description: Require generating and using the Repomix codebase tree (repomix-tree.txt) before any file discovery or search in this repository.
---

# AgentCloud Repository Navigation Rule

## Mandatory Repomix Codebase Tree Workflow

Before searching, listing, or exploring files in this repository, you MUST generate and use the Repomix codebase tree (`repomix-tree.txt`) as the sole source of truth for file discovery.

### 1. Generate the Codebase Tree First
Before performing any file search or codebase exploration in a task:
- Run `make repomix-tree` (equivalent to `npx --yes repomix --no-files --no-file-summary --style plain -o repomix-tree.txt`).
- Re-run `make repomix-tree` whenever `repomix-tree.txt` is missing or after files are created, moved, renamed, or deleted.

### 2. Use Only `repomix-tree.txt` to Discover Files
- Read `repomix-tree.txt` to inspect the repository layout, locate directories/modules, and select relevant file paths.
- **Do not** run `find`, `ls`, `tree`, `list_dir`, `find_by_name`, or unguided repo-wide searches to discover which files exist in the project.
- Always derive target file paths from `repomix-tree.txt` first.

### 3. Targeted File Access After Tree Lookup
- After identifying the relevant file paths from `repomix-tree.txt`, read or edit only those specific files.
- If text/symbol search is needed, scope it strictly to the specific files or narrow subdirectories already chosen from `repomix-tree.txt`.
- If you need a structural overview of code signatures across a subset of files before reading them in full, use Repomix compression:
  `npx --yes repomix --compress --include "<glob>" --stdout` (or `make repomix-compress`).

### 4. Hygiene
- `repomix-tree.txt` respects `.gitignore` and `.repomixignore` (automatically excluding secrets, caches, build outputs, and agent skill bundles).
- Never commit `repomix-tree.txt` or any `repomix-output.*` files (they are gitignored).

# Production App Links

Never change the production link format `https://<slug>.kiitroboticsociety.in`, its domain or its URL settings.
The local dev stack uses `http://<slug>.localhost:18081`; say so when sharing a dev link, since it is not a production link.
