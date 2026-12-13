#!/usr/bin/env bash
set -euo pipefail

readonly repo="${1:?Usage: ${0##*/} OWNER/REPO [ENVIRONMENT]}"
readonly environment="${2:-triage}"

: "${TYPESAFE_API_KEY:?TYPESAFE_API_KEY must be set}"

api() {
	gh api --silent \
		--header 'Accept: application/vnd.github+json' \
		--header 'X-GitHub-Api-Version: 2026-03-10' \
		"$@"
}

readonly events=(
	branch_protection_rule check_run check_suite create delete
	deployment deployment_status discussion discussion_comment fork
	gollum image_version issue_comment issues label merge_group
	milestone page_build project project_card project_column public
	pull_request pull_request_review pull_request_review_comment
	pull_request_target push registry_package release
	repository_dispatch schedule status watch workflow_call
	workflow_dispatch workflow_run
)

encoded_environment="$(jq -rn --arg name "${environment}" '$name | @uri')"
readonly encoded_environment

api --method PUT "repos/${repo}/environments/${encoded_environment}"

jq -n --arg name "${environment}" --args '
  {
    name: $name,
    enforcement: "active",
    conditions: {
      workflow_path: {
        include: [".github/workflows/triage.yml"],
        exclude: []
      }
    },
    rules: [{
      type: "restrict_action_events",
      parameters: {
        allowed_events: $ARGS.positional
      }
    }]
  }
' "${events[@]}" \
	| api --method POST "repos/${repo}/actions/policies" --input -

printf '%s' "${TYPESAFE_API_KEY}" \
	| gh secret set TYPESAFE_API_KEY \
		--repo "${repo}" \
		--env "${environment}"
