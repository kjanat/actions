# GitHub triage

`kjanat/actions@triage` classifies issues and pull requests with TypeSafe. It uses the target repository's label catalog and, for issues, can also suggest an issue type, priority, effort, start date, and target date when those fields are available. It prints the proposed changes as JSON and applies them by default. Set `apply: "false"` to preview them.

The action sends excerpts of the title, body, and pull request file paths to TypeSafe. It runs its bundled script and needs no checkout step in the caller workflow.

## Caller workflow

Save this as `.github/workflows/triage.yml` in the repository to triage.

```yaml
name: Triage issues and pull requests
on:
  issues:
    types: [opened, edited, reopened]
  pull_request_target:
    types: [opened, edited, reopened, synchronize]
  workflow_dispatch:
    inputs:
      number:
        description: Issue or pull request number
        required: true
        type: string

permissions:
  issues: write
  pull-requests: write

concurrency:
  group: triage-${{ github.repository }}-${{ github.event.issue.number || github.event.pull_request.number || inputs.number }}
  cancel-in-progress: false

jobs:
  triage:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: kjanat/actions@triage
        with:
          typesafe-api-key: ${{ secrets.TYPESAFE_API_KEY }}
          labels: ${{ vars.TRIAGE_LABELS }}
          target: ${{ inputs.number }}
```

| Input              | Default                                                        | Purpose                                                                                                                                                                                       |
| ------------------ | -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `typesafe-api-key` | `${{ env.TYPESAFE_API_KEY }}`                                  | Credential for the TypeSafe classifier. A nonempty input takes precedence.                                                                                                                    |
| `token`            | `${{ env.GITHUB_TOKEN \|\| env.GH_TOKEN \|\| github.token }}`  | A nonempty input takes precedence. Override when the target or its issue metadata requires a different token.                                                                                 |
| `target`           | Issue or PR that triggered the workflow                        | Accepts a GitHub issue or PR URL, `owner/repo#123`, `repo@123` or `123`. The workflow's repository supplies a missing owner or repository. Supply it explicitly for manual or scheduled runs. |
| `labels`           | All existing labels are candidates                             | Provide a JSON array such as `["bug","documentation"]` to limit classification to topical labels. The `other` fallback is handled separately.                                                 |
| `allowed-bots`     | Every bot, with [three exceptions](#bot-activity)              | Rules for bot accounts whose activity may trigger triage. See [Bot activity](#bot-activity).                                                                                                  |
| `apply`            | `"true"`                                                       | Set to `"false"` to preview. Preview still calls TypeSafe.                                                                                                                                    |

## Bot activity

`allowed-bots` decides which runs triggered by bot accounts reach triage. The action skips the other bot runs before any request to GitHub or TypeSafe. Separate entries with commas, spaces or newlines.

An entry starts with a bot account name. `*` matches any run of characters, case is ignored and the `[bot]` suffix is optional. Qualifiers follow the name, each after a colon, in any order:

| Qualifier                                          | The entry matches                                         |
| -------------------------------------------------- | --------------------------------------------------------- |
| `pr` or `issue`                                    | events on pull requests or on issues                      |
| `comment`                                          | comments                                                  |
| `opened`, `edited`, `synchronize`, `reopened`, ... | events with that activity type                            |
| `"Dependency Dashboard"`                           | items with that title. `*` matches any run of characters. |

An entry that starts with `!` disallows what it matches. The last matching entry decides. A bot that matches no entry skips triage.

The default is:

```yaml
with:
  allowed-bots: |
    *
    !*:comment
    !renovate:issue:"Dependency Dashboard"
    !beepboop-by-kjanat
```

These rules allow every bot, skip bot comments, skip Renovate's activity on its Dependency Dashboard issue and skip `beepboop-by-kjanat`. Set `allowed-bots: "!*"` to skip every bot.

## TypeSafe credential

Set `TYPESAFE_API_KEY` as a secret in the caller repository. Pass it through `typesafe-api-key` as above, or set `TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}` in the caller's `env`. If Beepboop already holds the key, use its repository-secret delivery for that repository. The Beepboop runtime credentials action requires an active release execution. See [Beepboop credential delivery](https://github.com/kjanat/beepboop/blob/master/docs/automation.md#credentials).
