# Workflow package

This is the standard workflow for every GitHub repo Chris owns.

The package itself lives in The Helm (`GreatBrickLab/the-helm`, directory `workflow-package/`). Every GitHub repo Chris owns carries the same files so Cursor reads them as the rules for that repo.

Use the placeholders `[PRODUCT_NAME]` and `[REPO_NAME]`. Leave them as placeholders. Do not write a copy that names only one product.

## Files

| Path | Role |
| --- | --- |
| `workflow-package/HANDOFF.txt` | Handoff an agent reads before changing `[REPO_NAME]` |
| `workflow-package/README.md` | What the package is and how to copy it |
| `.cursor/rules/layout-preview.mdc` | Rule for checking layout and image changes |
| `.cursor/rules/agent-attribution.mdc` | Rule for saying when an agent wrote the change |
| `.cursor/agents/image-layout-specialist.md` | Agent that reviews layout and images |

## Copy the package into a repo

1. Put these five files into every GitHub repo Chris owns, at the same paths.
2. Keep `[PRODUCT_NAME]` and `[REPO_NAME]` as written. Do not substitute a single product or repository name.
3. Commit the files on that repo's working branch.

## Placeholders

- `[PRODUCT_NAME]` is the product the repo ships.
- `[REPO_NAME]` is the GitHub repository name, `owner/name`.
