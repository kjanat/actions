# GitHub triage

`kjanat/actions@triage` classifies issues and pull requests with TypeSafe. It uses the target repository's label catalog and, for issues, can also suggest an issue type, priority, effort, start date, and target date when those fields are available. It prints the proposed changes as JSON and applies them by default. Set `apply: "false"` to preview them.

The action sends excerpts of the title and body to TypeSafe. For a pull request it also sends the changed file paths, one line per changed file with its added and removed line counts, the changed lines that repeat across files, and the diff, all read through the GitHub API with the action's token. A diff over 24,000 characters is reduced to its core parts: hunks of source files first, then tests, documentation and configuration, one hunk of every file before a second hunk of any file. A file that repeats one mechanical edit gets one hunk. The reduced diff names the lockfiles, generated and vendored files, binary files and data files over 400 changed lines that it leaves out. Set `diff: "false"` to send only the title, body and file paths. It runs its bundled script on the runner's Node 24 and needs no checkout or setup step in the caller workflow.

If GitHub withholds a pull request's file list, the action logs a warning, classifies the title and body, and preserves existing topical labels. If GitHub returns 404 for the file list, the action first checks the pull request itself and skips it when GitHub responds with 404 or 410.

## Repository setup

To set up triage in a public repository, run [setup.sh](./setup.sh) with `OWNER/REPO [ENVIRONMENT]`. You need Bash, `jq`, and an authenticated `gh` with permission to manage environments, Actions policies and environment secrets. Export `TYPESAFE_API_KEY` in your shell first.

Replace `<YOUR REPO>` with the repository you want to configure. Run either command from any directory.

```sh
# replace YOUR REPO with e.g. kjanat/actions
curl -fsSL https://raw.githubusercontent.com/kjanat/actions/refs/heads/triage/setup.sh |
  bash -s -- "<YOUR REPO>"
```

Or fetch the same script through GitHub CLI.

```sh
# replace YOUR REPO with e.g. kjanat/actions
gh api 'repos/kjanat/actions/contents/setup.sh?ref=triage' \
  --header 'Accept: application/vnd.github.raw+json' |
  bash -s -- "<YOUR REPO>"
```

The script creates an Actions policy named after the environment. It allows events including `pull_request_target` for `.github/workflows/triage.yml` only. It creates the environment if needed and sets the `TYPESAFE_API_KEY` environment secret.

You can rerun the same command after a partial setup or to rotate the secret. The script reuses a matching policy. It activates an inactive policy and adds any missing caller events (`issues`, `pull_request_target` and `workflow_dispatch`), preserving existing events. If the name conflicts with another workflow or additional rules, setup stops before writing the secret. GitHub API failures include the response body.

Add the [caller workflow](#caller-workflow) to the target repository's default branch separately. To use a different environment, pass its name as the second argument (for example, `bash -s -- kjanat/micro509 staging`) and change `jobs.triage.environment.name` to match.

## Caller workflow

Save this as `.github/workflows/triage.yml` in the repository to triage.

```yaml
name: Triage issues and pull requests
on:
  issues:
    types: [opened, edited, reopened, reopened]
  pull_request_target:
    types: [opened, edited, reopened, synchronize, reopened, ready_for_review]
  workflow_dispatch:
    inputs:
      target:
        description: Issues or pull requests to triage. Empty triages every unlabeled one.
        required: false
        type: string

concurrency:
  group: triage-${{ github.repository }}-${{ github.event.issue.number || github.event.pull_request.number || inputs.target }}
  cancel-in-progress: true
permissions: {}

jobs:
  triage:
    runs-on: ubuntu-slim
    timeout-minutes: 5
    cancel-timeout-minutes: 1
    environment: { deployment: false, name: triage }
    permissions: { issues: write, pull-requests: write }
    steps:
      - uses: kjanat/actions@triage
        with:
          ${{ insert }}: ${{ inputs }}
          typesafe-api-key: ${{ secrets.TYPESAFE_API_KEY }}
```

| Input              | Default                                                            | Purpose                                                                                                                                       |
| ------------------ | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `typesafe-api-key` | `${{ env.TYPESAFE_API_KEY }}`                                      | Credential for the TypeSafe classifier. A nonempty input takes precedence.                                                                    |
| `token`            | `${{ github.token }}`                                              | Override when the target or its issue metadata requires a different token.                                                                    |
| `target`           | The triggering issue or PR, otherwise every unlabeled issue and PR | One or more issues and PRs. See [Targets](#targets).                                                                                          |
| `labels`           | All existing labels are candidates                                 | Provide a JSON array such as `["bug","documentation"]` to limit classification to topical labels. The `other` fallback is handled separately. |
| `allowed-bots`     | Every bot, with [exceptions](#bot-activity)                        | Rules for bot accounts whose activity may trigger triage. See [Bot activity](#bot-activity).                                                  |
| `apply`            | `"true"`                                                           | Set to `"false"` to preview. Preview still calls TypeSafe.                                                                                    |
| `diff`             | `"true"`                                                           | Set to `"false"` to send a pull request without its changed files, repeated changed lines and diff.                                           |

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

An event without an issue or PR, such as `workflow_dispatch` with an empty `target` or `schedule`, triages `unlabeled:all`: every issue and PR without a label, open or closed.

```sh
gh workflow run triage.yml
gh workflow run triage.yml --raw-field target=all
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

## Checkbox edits

The action skips an `edited` event that only ticks or clears task list checkboxes in the body of the issue or PR. It prints `{"mode":"skip","reason":"only task list checkboxes changed"}` and sends no request to GitHub or TypeSafe. A tick on Renovate's Dependency Dashboard is such an edit.

## Label removal

The action asks the classifier about every topical label, including the labels the item already carries. It removes a label from the item when both of these hold:

- The label scores below 0.50 for the item.
- The label scores below 0.50 as a maintainer decision, approval, workflow state or automation command.

The second question keeps labels such as `wontfix`, `duplicate` and `good first issue`, which the classifier never assigns. A score of at least 0.50 and below 0.80 leaves the label unchanged. The action adds a label when it scores at least 0.80. Labels outside the `labels` input stay untouched.

`removeLabels` in the JSON record lists the removed labels, and the score listing marks them with `-`.

## Low triage value

`other` is the fallback label for an item where every label stayed below the classifier's 80% level. After a run that fell back to `other`, the action counts the items with that label. It opens one issue titled "Triage adds little value in this repository" when either of these holds:

- The repository has zero labels besides `other`.
- At least 10 items carry `other`, and they make up at least half of all issues and PRs.

The issue lists the labels with their descriptions and the most recent items with `other`. It carries the label `triage-report`, which the action creates and which the classifier skips. The action opens the report once per repository, so a closed report stays dismissed. With `apply: "false"` the action prints the report title and opens nothing.

The check costs one label listing and one GraphQL request, and only in runs that fell back to `other`.

## Command line

The script runs under Deno and under Node. Both read `TYPESAFE_API_KEY` from the environment and take the GitHub token from `gh auth token`. `--apply=false` previews the changes. `--diff=false`, or `TRIAGE_DIFF=false` in the environment, sends a pull request without its changed files, repeated changed lines and diff. `--verbose` prints, for every item, the probability of each label and option, the 0.80 cutoff and the pick, to standard error. The action prints the same scores in a folded log group per item.

Deno runs it straight from the branch:

```sh
deno run -A https://raw.githubusercontent.com/kjanat/actions/refs/heads/triage/triage.ts wazero@1..27
```

Deno caches the script after the first run. Add `--reload` to fetch the current version.

Node runs it from a clone, through an entry file that downloads the same `esm.sh` imports on each run. Node 22.18 or 24.2 and newer run TypeScript files directly.

```sh
git clone --branch triage https://github.com/kjanat/actions
node actions/triage.node.mjs wazero@1..27
```

Deno, Node and the action load one set of dependency URLs, the three `esm.sh` imports at the top of `triage.ts`.

## TypeSafe credential

Set `TYPESAFE_API_KEY` as a secret in the caller repository. Pass it through `typesafe-api-key` as above, or set `TYPESAFE_API_KEY: ${{ secrets.TYPESAFE_API_KEY }}` in the caller's `env`. If Beepboop already holds the key, use its repository-secret delivery for that repository. The Beepboop runtime credentials action requires an active release execution. See [Beepboop credential delivery](https://github.com/kjanat/beepboop/blob/master/docs/automation.md#credentials).

## Getting started

Paste this prompt into a coding agent that has the `gh` CLI and a checkout of the repository to triage.

<details>
<summary>Prompt for a coding agent</summary>

````markdown
Set up automatic issue and pull request triage in this repository with `kjanat/actions@triage`.

Work through the steps in order. Run every `gh` command from the root of this repository and show me its output.

GitHub serves its documentation as markdown at `https://docs.github.com/api/article/body?pathname=PATH`. Read these three pages with `curl --silent --location` before step 4:

- `https://docs.github.com/api/article/body?pathname=/en/actions/reference/workflows-and-actions/events-that-trigger-workflows` lists the triggers and their activity types.
- `https://docs.github.com/api/article/body?pathname=/en/actions/reference/security/securely-using-pull_request_target` describes the default policy for `pull_request_target`.
- `https://docs.github.com/api/article/body?pathname=/en/rest/actions/policies` describes the policy endpoints and their body.

1. **Workflow.** Create `.github/workflows/triage.yml` with exactly this content:

   ```yaml
   name: Triage issues and pull requests
   on:
     issues:
       types: [opened, edited, reopened, reopened]
     pull_request_target:
       types: [opened, edited, reopened, synchronize, reopened, ready_for_review]
     workflow_dispatch:
       inputs:
         target:
           description: Issues or pull requests to triage. Empty triages every unlabeled one.
           required: false
           type: string

   concurrency:
     group: triage-${{ github.repository }}-${{ github.event.issue.number || github.event.pull_request.number || inputs.target }}
     cancel-in-progress: true
   permissions: {}

   jobs:
     triage:
       runs-on: ubuntu-slim
       timeout-minutes: 5
       cancel-timeout-minutes: 1
       environment: { deployment: false, name: triage }
       permissions: { issues: write, pull-requests: write }
       steps:
         - uses: kjanat/actions@triage
           with:
             ${{ insert }}: ${{ inputs }}
             typesafe-api-key: ${{ secrets.TYPESAFE_API_KEY }}
   ```

2. **Environment.** The job reads its classifier key from an environment named `triage`. Create it:

   ```sh
   gh api --method PUT "repos/{owner}/{repo}/environments/triage"
   ```

3. **Classifier key.** Ask me to run this command myself and to paste my TypeSafe API key at its prompt. Wait for my confirmation. The key stays out of this conversation, out of files and out of command arguments.

   ```sh
   gh secret set TYPESAFE_API_KEY --env triage
   ```

   Then confirm that the secret exists:

   ```sh
   gh secret list --env triage
   ```

4. **Actions policy, for a public repository.** Read the visibility:

   ```sh
   gh repo view --json visibility --jq .visibility
   ```

   Skip this step when the answer is `PRIVATE` or `INTERNAL`.

   GitHub blocks the `pull_request_target` trigger in public repositories by default. A blocked run ends as "Startup failure" with the annotation "GitHub restricts `pull_request_target` on public repositories by default." GitHub offers an allowlist of events as the only way to lift the block, so the policy below allows every event for the triage workflow. List the policies:

   ```sh
   gh api "repos/{owner}/{repo}/actions/policies" --header "X-GitHub-Api-Version: 2026-03-10"
   ```

   When the list holds a policy for `.github/workflows/triage.yml`, read it with `gh api "repos/{owner}/{repo}/actions/policies/POLICY_ID"` and check that its `rules` hold a `restrict_action_events` rule that allows `pull_request_target`. Send the body below with `--method PUT` to that policy when the rule is missing. Otherwise create the policy:

   ```sh
   gh api --method POST "repos/{owner}/{repo}/actions/policies" \
     --header "X-GitHub-Api-Version: 2026-03-10" --input - <<'JSON'
   {
     "name": "triage",
     "enforcement": "active",
     "conditions": {
       "workflow_path": { "include": [".github/workflows/triage.yml"], "exclude": [] }
     },
     "rules": [
       {
         "type": "restrict_action_events",
         "parameters": {
           "allowed_events": [
             "branch_protection_rule", "check_run", "check_suite", "create", "delete",
             "deployment", "deployment_status", "discussion", "discussion_comment", "fork",
             "gollum", "image_version", "issue_comment", "issues", "label", "merge_group",
             "milestone", "page_build", "project", "project_card", "project_column", "public",
             "pull_request", "pull_request_review", "pull_request_review_comment",
             "pull_request_target", "push", "registry_package", "release",
             "repository_dispatch", "schedule", "status", "watch", "workflow_call",
             "workflow_dispatch", "workflow_run"
           ]
         }
       }
     ]
   }
   JSON
   ```

   Ask me whether the policy covers the triage workflow or every workflow in the repository. Leave out `conditions` for every workflow. Compare the event list with the `allowed_events` values in the policy reference and add the events that the reference lists and the body lacks.

   The triage action checks out and runs nothing from the pull request. It reads the title, the body, the changed files and their patches through the GitHub API. Tell me this before you create the policy, and wait for my approval.

5. **Labels.** The classifier judges each label by its name and its description. List the labels:

   ```sh
   gh label list --limit 200 --json name,description
   ```

   If the catalog is empty or consists mostly of GitHub's default labels, read the repository's README, source layout, and recent issues and pull requests. Propose a small set of topical labels specific to this repository, with a description for each label that tells the classifier when it applies. Preserve existing labels and create the new ones I approve with `gh label create NAME --description TEXT`.

   Show me existing labels with empty descriptions and propose one sentence for each. Apply the edits I approve with `gh label edit NAME --description TEXT`.

6. **Default branch.** GitHub runs `issues` and `pull_request_target` workflows from the default branch. Land the workflow file there the way this repository takes changes, and ask me before you push or open a pull request.

7. **Verify.** Ask me for the number of one existing issue. Run the workflow for it and watch the run. A run without `target` triages every unlabeled issue and pull request instead:

   ```sh
   gh workflow run triage.yml --raw-field target=NUMBER
   gh run watch "$(gh run list --workflow triage.yml --limit 1 --json databaseId --jq '.[0].databaseId')"
   ```

   Show me the JSON record that the triage step printed. In a public repository, also show me the newest pull request run after the next pull request event:

   ```sh
   gh run list --workflow triage.yml --event pull_request_target --limit 1
   ```

   Report a `startup_failure` conclusion together with the output of the policy list from step 4.
````

</details>
