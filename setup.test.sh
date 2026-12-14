#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"
export TYPESAFE_API_KEY=fake-test-key
export scenario environment

gh() {
	local policies_url=repos/example/project/actions/policies environments_url=repos/example/project/environments
	if [[ $1 == secret ]]; then
		[[ $* == "secret set TYPESAFE_API_KEY --repo example/project --env $environment" ]] || return 1
		[[ $(cat) == fake-test-key ]] || return 1
		echo secret >&2
		return
	fi
	[[ $1 == api && $2 == --header && $4 == --header ]] || return 1
	shift 5
	case "$*" in
	"--paginate $policies_url?has_parents=false")
		echo '{"policies":[{"id":1,"name":"other"}]}'
		case $scenario in
		first | rejected) ;;
		duplicate) echo '{"policies":[{"id":2,"name":"triage"},{"id":3,"name":"triage"}]}' ;;
		denied)
			echo '{"message":"No access"}'
			return 1
			;;
		*) echo '{"policies":[{"id":2,"name":"triage"}]}' ;;
		esac
		;;
	"$policies_url/2")
		jq -n --arg scenario "$scenario" '
		  {source_type:"Repository", source:"example/project", name:"triage", enforcement:"active",
		   conditions:{workflow_path:{include:[".github/workflows/triage.yml"],exclude:[]}},
		   rules:[{type:"restrict_action_events", parameters:{allowed_events:["workflow_dispatch","issues","pull_request_target","push"]}}]}
		  | if $scenario=="stale" then .rules[0].parameters.allowed_events=["push"]
		    elif $scenario=="disabled" then .enforcement="disabled"
		    elif $scenario=="conflict" then .conditions.workflow_path.include=["another.yml"]
		    elif $scenario=="extra" then .rules+=[{type:"other"}]
		    elif $scenario=="inherited" then .source_type="Organization"
		    elif $scenario=="empty" then .rules=[]
		    else . end'
		;;
	"--method POST $policies_url --input -" | "--method PUT $policies_url/2 --input -")
		jq -e --arg name "$environment" --arg scenario "$scenario" '
		  .name == $name and .enforcement=="active" and
		  .conditions == {workflow_path:{include:[".github/workflows/triage.yml"],exclude:[]}} and
		  .rules[0].type == "restrict_action_events" and
		  (.rules[0].parameters.allowed_events | sort |
		    if $scenario=="stale" or $scenario=="disabled" then . == ["issues","pull_request_target","push","workflow_dispatch"]
		    else length==36 and contains(["issues","pull_request_target","workflow_dispatch"]) end)
		' >/dev/null || return 1
		echo "$2" >&2
		if [[ $scenario == rejected ]]; then
			echo '{"message":"Validation Failed","errors":["name already exists"]}'
			echo 'gh: Validation Failed (HTTP 422)' >&2
			return 1
		fi
		;;
	"--paginate $environments_url")
		echo '{"environments":[{"name":"other"}]}'
		if [[ $scenario != first ]]; then echo '{"environments":[{"name":"Triage"}]}'; fi
		;;
	"--method PUT $environments_url/test%2Fenv") echo environment >&2 ;;
	*)
		echo "Unexpected gh api $*" >&2
		return 1
		;;
	esac
}
export -f gh

check() {
	scenario=$1
	environment=${4:-triage}
	local output status=0
	output="$({
		echo 'declare -F gh >/dev/null || exit 99'
		cat setup.sh
	} |
		bash -s -- example/project "${@:4}" 2>&1)" || status=$?
	if [[ $status != "$2" || $output == *fake-test-key* ]] ||
		[[ $status == 0 && $output != "$3" ]] ||
		[[ $status != 0 && ($output != *"$3"* || $output == *secret*) ]]; then
		printf '%s failed with status %s and output %s\n' "$scenario" "$status" "$output" >&2
		exit 1
	fi
	echo "PASS $scenario"
}

check first 0 $'POST\nenvironment\nsecret' 'test/env'
check rerun 0 secret
check stale 0 $'PUT\nsecret'
check disabled 0 $'PUT\nsecret'
check empty 0 $'PUT\nsecret'
check duplicate 5 'Cannot identify a unique Actions policy'
for conflict in conflict extra inherited; do
	check "$conflict" 5 'Refusing to overwrite an unrelated Actions policy'
done
check rejected 1 $'POST\ngh: Validation Failed (HTTP 422)\n{"message":"Validation Failed","errors":["name already exists"]}'
check denied 1 '{"message":"No access"}'
