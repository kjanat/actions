#!/usr/bin/env bash
set -euo pipefail

readonly repo="${1:?Usage: ${0##*/} OWNER/REPO [ENVIRONMENT]}"
readonly environment="${2:-triage}"

: "${TYPESAFE_API_KEY:?TYPESAFE_API_KEY must be set}"

api() {
	local response
	response="$(gh api \
		--header 'Accept: application/vnd.github+json' \
		--header 'X-GitHub-Api-Version: 2026-03-10' \
		"$@")" || {
		printf '%s\n' "$response" >&2
		return 1
	}
	printf '%s\n' "$response"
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

readonly policies="repos/${repo}/actions/policies"
desired="$(jq -n --arg name "${environment}" --args '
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
' "${events[@]}")"

policy_id="$(api --paginate "$policies?has_parents=false" | jq -sr --arg name "$environment" '
  [.[] | .policies[] | select((.name | ascii_downcase) == ($name | ascii_downcase))]
  | if length == 0 then empty
    elif length == 1 and (.[0].id | type == "number") then .[0].id
    else error("Cannot identify a unique Actions policy for \($name)")
    end
')"

if [[ -z "$policy_id" ]]; then
	api --method POST "$policies" --input - <<<"$desired" >/dev/null
else
	update="$(api "$policies/$policy_id" | jq -er --arg repo "$repo" --argjson desired "$desired" '
	  if .source_type != "Repository" or (.source | ascii_downcase) != ($repo | ascii_downcase)
	    or .name != $desired.name or .conditions != $desired.conditions
	    or (.rules | map(.type) | . != [] and . != ["restrict_action_events"])
	  then error("Refusing to overwrite an unrelated Actions policy named \($desired.name)")
	  elif .rules == [] then $desired
	  else
	    .rules[0].parameters.allowed_events as $allowed
	    | (["issues", "pull_request_target", "workflow_dispatch"] - $allowed) as $missing
	    | if .enforcement == "active" and $missing == [] then "match"
	      else $desired | .rules[0].parameters.allowed_events = ($allowed + $missing)
	      end
	  end
	')"
	if [[ "$update" != match ]]; then
		api --method PUT "$policies/$policy_id" --input - <<<"$update" >/dev/null
	fi
fi

readonly environments="repos/${repo}/environments"
exists="$(api --paginate "$environments" | jq -s --arg name "$environment" '
  any(.[] | .environments[]; (.name | ascii_downcase) == ($name | ascii_downcase))
')"
if [[ "$exists" == false ]]; then
	encoded_environment="$(jq -rn --arg name "$environment" '$name | @uri')"
	api --method PUT "$environments/$encoded_environment" >/dev/null
fi

printf '%s' "${TYPESAFE_API_KEY}" |
	gh secret set TYPESAFE_API_KEY \
		--repo "${repo}" \
		--env "${environment}"
