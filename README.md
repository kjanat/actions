# actions

Some of my convenience actions. Memorable branch names.

| Action                  | Purpose                                                  | Documentation           |
| ----------------------- | -------------------------------------------------------- | ----------------------- |
| `kjanat/actions@fmt`    | Formats the checked-out repository with [`@kjanat/fmt`]. | [fmt README][fmt]       |
| `kjanat/actions@triage` | Classifies issues and pull requests with [Jev].          | [triage README][triage] |

## fmt

```yaml
steps:
  - uses: actions/checkout@v7
  - uses: kjanat/actions@fmt
```

The [fmt README][fmt] shows the autofix.ci workflow.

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

[fmt]: https://github.com/kjanat/actions/tree/fmt#readme
[triage]: https://github.com/kjanat/actions/tree/triage#readme
[`@kjanat/fmt`]: https://npm.im/@kjanat/fmt
[Jev]: https://docs.typesafe.ai/introduction
