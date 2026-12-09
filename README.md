# kjanat/actions

Each action lives on its own branch. Reference an action by its branch name, for example `kjanat/actions@triage`.

| Action                  | Purpose                                                                                                                                          | Documentation                                                            |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------ |
| `kjanat/actions@triage` | Classifies issues and pull requests with TypeSafe. Applies labels and, for issues, the issue type, priority, effort, start date and target date. | [triage README](https://github.com/kjanat/actions/blob/triage/README.md) |
| `kjanat/actions@fmt`    | Formats the checked-out repository with [`@kjanat/fmt`](https://www.npmjs.com/package/@kjanat/fmt).                                              | [fmt README](https://github.com/kjanat/actions/blob/fmt/README.md)       |

## triage

```yaml
on:
  issues:
    types: [opened, edited, reopened]
  pull_request_target:
    types: [opened, edited, reopened, synchronize]

permissions:
  issues: write
  pull-requests: write

jobs:
  triage:
    runs-on: ubuntu-latest
    steps:
      - uses: kjanat/actions@triage
```

The action detects the issue or pull request that triggered the workflow. It requires a TypeSafe API key. The [triage README](https://github.com/kjanat/actions/blob/triage/README.md) lists every input and the complete caller workflow.

## fmt

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: kjanat/actions@fmt
```

The [fmt README](https://github.com/kjanat/actions/blob/fmt/README.md) shows the autofix.ci workflow.
