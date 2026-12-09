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

| Input              | Default                                                       | Purpose                                                                                                                                       |
| ------------------ | ------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `typesafe-api-key` | `${{ env.TYPESAFE_API_KEY }}`                                 | Credential for the TypeSafe classifier. A nonempty input takes precedence.                                                                    |
| `token`            | `${{ env.GITHUB_TOKEN \|\| env.GH_TOKEN \|\| github.token }}` | A nonempty input takes precedence. Override when the target or its issue metadata requires a different token.                                 |
| `target`           | Issue or PR that triggered the workflow                       | One or more issues and PRs. See [Targets](#targets). Supply it explicitly for manual or scheduled runs.                                       |
| `labels`           | All existing labels are candidates                            | Provide a JSON array such as `["bug","documentation"]` to limit classification to topical labels. The `other` fallback is handled separately. |
| `allowed-bots`     | Every bot, with [exceptions](#bot-activity)                   | Rules for bot accounts whose activity may trigger triage. See [Bot activity](#bot-activity).                                                  |
| `apply`            | `"true"`                                                      | Set to `"false"` to preview. Preview still calls TypeSafe.                                                                                    |

## Targets

A target names a repository and what to triage in it. `#`, `@`, `!`, `:`, `/` or a space separates the two. The workflow's repository supplies a missing owner or repository. Outside a workflow, the authenticated GitHub user supplies a missing owner.

| Target                              | Triage covers                                    |
| ----------------------------------- | ------------------------------------------------ |
| `owner/repo#123`, `repo@123`, `123` | one issue or PR                                  |
| a GitHub issue or PR URL            | one issue or PR                                  |
| `repo@1..27`, `repo@1-27`           | every number in the range                        |
| `repo@1,3,5-9`                      | the listed numbers and ranges                    |
| `repo@open`, `repo@*`               | every open issue and PR                          |
| `repo@closed`, `repo@all`           | every closed issue and PR, or every issue and PR |

Qualifiers follow the numbers or stand alone, each after a colon, in any order:

| Qualifier                 | Triage keeps            |
| ------------------------- | ----------------------- |
| `pr` or `issue`           | pull requests or issues |
| `open`, `closed` or `all` | items in that state     |
| `unlabeled`               | items without a label   |

Spaces, commas, semicolons and newlines separate targets. On one line, a target without a repository takes the repository of the target before it. `pr 25` and `issue 25` read as `pr:25` and `issue:25`.

```sh
triage wazero@1..27
triage wazero 1 2 3
triage wazero@unlabeled
triage wazero@open:pr octo/hello@12,15 https://github.com/octo/hello/issues/3
gh issue list --repo kjanat/wazero --json number --jq '.[].number' | triage wazero -
```

Each of these `target` inputs names the issues or PRs 1, 2 and 3 of the workflow's repository:

```yaml
target: 1, 2, 3
target: 1 2 3
target: 1,2,3
target: 1;2;3
target: |
  1
  2
  3
```

```yaml
with:
  target: |
    wazero@open:issue:unlabeled
    wazero@1..27:pr
```

A run with several targets triages up to eight at the same time and prints one JSON record per target. A number that names no issue or PR prints a `skip` record. A failed target prints a `fail` record, the other targets continue and the run exits with an error at the end. One target can name at most 1000 numbers.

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
    !*:pr:edited
    !*:pr:synchronize
    !renovate:issue:"Dependency Dashboard"
    !beepboop-by-kjanat
```

These rules allow every bot, skip bot comments, skip bot edits of and pushes to pull requests, skip Renovate's activity on its Dependency Dashboard issue and skip `beepboop-by-kjanat`. Set `allowed-bots: "!*"` to skip every bot.

## TypeSafe credential

Set `TYPESAFE_API_KEY` as a secret in the caller repository. Pass it through `typesafe-api-key` as above, or set `TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}` in the caller's `env`. If Beepboop already holds the key, use its repository-secret delivery for that repository. The Beepboop runtime credentials action requires an active release execution. See [Beepboop credential delivery](https://github.com/kjanat/beepboop/blob/master/docs/automation.md#credentials).
