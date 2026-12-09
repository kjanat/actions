import { Octokit } from 'https://esm.sh/@octokit/rest@22?bundle';
import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { parse as parseYaml } from 'jsr:@std/yaml@1';
import {
	bodyOfLowTriageValueReport,
	botAccountNameThatTriggeredGitHubActionsEvent,
	disallowedBotThatTriggeredGitHubActionsEvent,
	gitHubActionsEventOnlyChangedTaskListCheckboxes,
	gitHubActionsLogGroup,
	issueOrPullRequestMatchesTriageTargetSelection,
	IssueOrPullRequestNotFoundError,
	issueOrPullRequestNumberFromGitHubActionsEventPayload,
	issueOrPullRequestNumbersOfTriageTargetSelection,
	kindOfGitHubActionsEventPayload,
	linesOfTriageScores,
	lookUpAuthenticatedGitHubUserLogin,
	parseAllowedBotRules,
	parseTriageTargetSelection,
	parseTriageTargetSelections,
	propertyOfUnknownObject,
	readGitHubActionsEventPayload,
	readIssueOrPullRequestOfTriageTarget,
	reportLowTriageValueOfRepository,
	resolveRepositoryOfTriageTargetSelection,
	runAction,
	scoresOfTriageAnswers,
	topicalLabelIsRemoved,
	triageAddsLittleValue,
	triageEveryTarget,
	triageEveryTargetThenReportLowTriageValue,
	triageTargetOfTriggeringGitHubActionsEvent,
	triageTargetsOfSelections,
} from './triage.ts';

const ownerRepoAndNumber = {
	owner: 'octo',
	repo: 'hello.world',
	issueOrPullRequestNumbers: [25],
	onlyUnlabeled: false,
};
const repoAndNumber = { owner: undefined, repo: 'x', issueOrPullRequestNumbers: [25], onlyUnlabeled: false };
const numberOnly = { issueOrPullRequestNumbers: [25], onlyUnlabeled: false };
const failingLogin = () => Promise.reject(new Error('unexpected login lookup'));

Deno.test('parses references that name owner, repository and number', () => {
	for (
		const input of [
			'octo/hello.world#25',
			'octo/hello.world@25',
			'octo/hello.world!25',
			'octo/hello.world:25',
			'octo/hello.world 25',
			'octo/hello.world/25',
			'  octo/hello.world # 25  ',
			'octo/hello.world/issues/25',
			'octo/hello.world/pull/25',
			'octo/hello.world/pulls/25',
			'https://github.com/octo/hello.world/issues/25',
			'https://github.com/octo/hello.world/pull/25/files?w=1#diff-abc',
			'http://www.github.com/octo/hello.world/issues/25#issuecomment-9',
			'github.com/octo/hello.world/pull/25/',
			'https://api.github.com/repos/octo/hello.world/issues/25',
			'git@github.com:octo/hello.world.git#25',
			'ssh://git@github.com/octo/hello.world.git@25',
		]
	) assertEquals(parseTriageTargetSelection(input), { ...ownerRepoAndNumber, entry: input.trim() }, input);
});

Deno.test('parses references that name only a repository and number', () => {
	for (const input of ['x@25', 'x#25', 'x!25', 'x 25', 'x/25', 'x/issues/25', 'x.git@25']) {
		assertEquals(parseTriageTargetSelection(input), { ...repoAndNumber, entry: input.trim() }, input);
	}
});

Deno.test('parses references that name only a number', () => {
	for (const input of ['25', '#25', '@25', '!25', ' 25 ']) {
		assertEquals(parseTriageTargetSelection(input), { ...numberOnly, entry: input.trim() }, input);
	}
});

Deno.test('rejects references without a positive issue or pull request number', () => {
	for (const input of ['', 'x', 'octo/x', 'x@v25', 'x@25abc', 'x@0', '0', 'a/b/c/25', 'x@99999999999999999999']) {
		assertThrows(() => parseTriageTargetSelection(input), Error, 'Expected an issue or pull request', input);
	}
});

Deno.test('keeps an explicit owner and repository', async () => {
	assertEquals(
		await resolveRepositoryOfTriageTargetSelection(
			{ ...ownerRepoAndNumber, entry: '25' },
			'runner/workflow-repo',
			failingLogin,
		),
		{ owner: 'octo', repo: 'hello.world' },
	);
});

Deno.test('takes a missing owner from the workflow run repository', async () => {
	assertEquals(
		await resolveRepositoryOfTriageTargetSelection(
			{ ...repoAndNumber, entry: '25' },
			'runner/workflow-repo',
			failingLogin,
		),
		{ owner: 'runner', repo: 'x' },
	);
});

Deno.test('takes a missing owner from the authenticated GitHub user outside a workflow run', async () => {
	assertEquals(
		await resolveRepositoryOfTriageTargetSelection(
			{ ...repoAndNumber, entry: 'x@25' },
			undefined,
			() => Promise.resolve('kaj'),
		),
		{ owner: 'kaj', repo: 'x' },
	);
});

Deno.test('looks up the login of the authenticated GitHub user', async () => {
	const requestedUrls: string[] = [];
	const gh = new Octokit({
		request: {
			fetch: (url: string) => {
				requestedUrls.push(url);
				return Promise.resolve(Response.json({ login: 'kaj' }));
			},
		},
	});
	assertEquals(await lookUpAuthenticatedGitHubUserLogin(gh), 'kaj');
	assertEquals(requestedUrls, ['https://api.github.com/user']);
});

Deno.test('takes a missing repository from the workflow run repository', async () => {
	assertEquals(
		await resolveRepositoryOfTriageTargetSelection(
			{ ...numberOnly, entry: '25' },
			'runner/workflow-repo',
			failingLogin,
		),
		{ owner: 'runner', repo: 'workflow-repo' },
	);
});

Deno.test('rejects a bare number outside a workflow run', async () => {
	await assertRejects(
		() => resolveRepositoryOfTriageTargetSelection({ ...numberOnly, entry: '1..27' }, undefined, failingLogin),
		Error,
		"Name the repository of '1..27', for example 'owner/repo#123'.",
	);
});

Deno.test('reads the number from issue, issue comment and pull request event payloads', () => {
	assertEquals(issueOrPullRequestNumberFromGitHubActionsEventPayload({ issue: { number: 7 } }), 7);
	assertEquals(issueOrPullRequestNumberFromGitHubActionsEventPayload({ comment: {}, issue: { number: 8 } }), 8);
	assertEquals(issueOrPullRequestNumberFromGitHubActionsEventPayload({ number: 9, pull_request: { number: 9 } }), 9);
	for (const payload of [{}, null, 'text', { inputs: { number: '7' } }, { issue: { number: '7' } }]) {
		assertEquals(issueOrPullRequestNumberFromGitHubActionsEventPayload(payload), undefined);
	}
});

async function withGitHubActionsEventPayload(eventPayload: unknown, run: () => Promise<void>) {
	const eventPayloadPath = await Deno.makeTempFile({ suffix: '.json' });
	const previousEventPayloadPath = Deno.env.get('GITHUB_EVENT_PATH');
	try {
		await Deno.writeTextFile(eventPayloadPath, JSON.stringify(eventPayload));
		Deno.env.set('GITHUB_EVENT_PATH', eventPayloadPath);
		await run();
	} finally {
		if (previousEventPayloadPath === undefined) Deno.env.delete('GITHUB_EVENT_PATH');
		else Deno.env.set('GITHUB_EVENT_PATH', previousEventPayloadPath);
		await Deno.remove(eventPayloadPath);
	}
}

Deno.test('detects the triggering pull request from GITHUB_EVENT_PATH', async () => {
	await withGitHubActionsEventPayload({ pull_request: { number: 42 } }, async () => {
		assertEquals(triageTargetOfTriggeringGitHubActionsEvent(await readGitHubActionsEventPayload()), '42');
	});
});

Deno.test('targets every unlabeled item on events without an issue or pull request', () => {
	assertEquals(triageTargetOfTriggeringGitHubActionsEvent({ inputs: {} }), 'unlabeled:all');
	assertEquals(triageTargetOfTriggeringGitHubActionsEvent(null), 'unlabeled:all');
	assertEquals(parseTriageTargetSelections(['unlabeled:all']), [{
		entry: 'unlabeled:all',
		state: 'all',
		onlyUnlabeled: true,
	}]);
});

Deno.test('reports a missing GITHUB_EVENT_PATH', async () => {
	const previousEventPayloadPath = Deno.env.get('GITHUB_EVENT_PATH');
	Deno.env.delete('GITHUB_EVENT_PATH');
	try {
		await assertRejects(() => readGitHubActionsEventPayload(), Error, 'GITHUB_EVENT_PATH is missing.');
	} finally {
		if (previousEventPayloadPath !== undefined) Deno.env.set('GITHUB_EVENT_PATH', previousEventPayloadPath);
	}
});

const renovateEditedIssue = {
	action: 'edited',
	issue: { number: 631 },
	sender: { login: 'renovate[bot]', type: 'Bot' },
};
const humanEditedIssue = { action: 'edited', issue: { number: 631 }, sender: { login: 'kaj', type: 'User' } };

const renovateSynchronizedPullRequest = {
	action: 'synchronize',
	pull_request: { number: 7 },
	sender: { login: 'renovate[bot]', type: 'Bot' },
};
const renovateCommentedOnPullRequest = {
	action: 'created',
	issue: { number: 7, pull_request: { url: 'https://api.github.com/repos/octo/x/pulls/7' } },
	sender: { login: 'renovate[bot]', type: 'Bot' },
};
const renovateDispatchedWorkflow = { inputs: {}, sender: { login: 'renovate[bot]', type: 'Bot' } };

Deno.test('classifies event payloads as issue, pull request or other event', () => {
	assertEquals(kindOfGitHubActionsEventPayload(renovateEditedIssue), 'issue');
	assertEquals(kindOfGitHubActionsEventPayload(renovateSynchronizedPullRequest), 'pull request');
	assertEquals(kindOfGitHubActionsEventPayload(renovateCommentedOnPullRequest), 'pull request');
	assertEquals(kindOfGitHubActionsEventPayload(renovateDispatchedWorkflow), 'other event');
	assertEquals(kindOfGitHubActionsEventPayload(null), 'other event');
});

Deno.test('names the bot account that triggered an event', () => {
	assertEquals(botAccountNameThatTriggeredGitHubActionsEvent(renovateEditedIssue), 'renovate[bot]');
	assertEquals(botAccountNameThatTriggeredGitHubActionsEvent({ sender: { type: 'Bot' } }), 'unnamed bot');
	for (const payload of [humanEditedIssue, {}, null, { sender: null }]) {
		assertEquals(botAccountNameThatTriggeredGitHubActionsEvent(payload), undefined);
	}
});

const renovateEditedDependencyDashboard = {
	action: 'edited',
	issue: { number: 631, title: 'Dependency Dashboard' },
	sender: { login: 'renovate[bot]', type: 'Bot' },
};
const dependabotOpenedPullRequest = {
	action: 'opened',
	pull_request: { number: 9, title: 'Bump deno from 2.9.7 to 2.9.8' },
	sender: { login: 'dependabot[bot]', type: 'Bot' },
};
const renovateCommentedOnIssue = {
	action: 'created',
	comment: { id: 1 },
	issue: { number: 12, title: 'Crash on startup' },
	sender: { login: 'renovate[bot]', type: 'Bot' },
};

function skipDecision(eventPayload: unknown, allowedBots: string | undefined) {
	return disallowedBotThatTriggeredGitHubActionsEvent(eventPayload, parseAllowedBotRules(allowedBots));
}

Deno.test('disallows every bot by default and names the default as the decision', () => {
	assertEquals(skipDecision(renovateEditedIssue, undefined), {
		botAccountName: 'renovate[bot]',
		decidingAllowedBotsEntry: undefined,
	});
	assertEquals(skipDecision(renovateEditedIssue, ''), {
		botAccountName: 'renovate[bot]',
		decidingAllowedBotsEntry: undefined,
	});
	assertEquals(skipDecision(renovateEditedIssue, 'dependabot')?.botAccountName, 'renovate[bot]');
	assertEquals(skipDecision(humanEditedIssue, undefined), undefined);
});

Deno.test('matches bot account names without case, without the bot suffix and with wildcards', () => {
	for (
		const allowedBots of ['Renovate', 'renovate[bot]', 'RENOVATE[BOT]', '*', 'reno*', '*vate', ' dependabot,renovate ']
	) {
		assertEquals(skipDecision(renovateEditedIssue, allowedBots), undefined, allowedBots);
	}
	for (const allowedBots of ['renovat', 'renovate-pro', 'r.novate', 'depend*']) {
		assertEquals(skipDecision(renovateEditedIssue, allowedBots)?.botAccountName, 'renovate[bot]', allowedBots);
	}
});

Deno.test('limits an entry to pull requests or issues', () => {
	for (const scope of ['pr', 'PRs', 'pull', 'pull_request', 'pull-requests']) {
		assertEquals(skipDecision(renovateSynchronizedPullRequest, `renovate:${scope}`), undefined, scope);
		assertEquals(skipDecision(renovateCommentedOnPullRequest, `renovate:${scope}`), undefined, scope);
		assertEquals(skipDecision(renovateEditedIssue, `renovate:${scope}`)?.botAccountName, 'renovate[bot]', scope);
		assertEquals(skipDecision(renovateDispatchedWorkflow, `renovate:${scope}`)?.botAccountName, 'renovate[bot]', scope);
	}
	for (const scope of ['issue', 'Issues']) {
		assertEquals(skipDecision(renovateEditedIssue, `renovate:${scope}`), undefined, scope);
		assertEquals(skipDecision(renovateSynchronizedPullRequest, `renovate:${scope}`)?.botAccountName, 'renovate[bot]');
		assertEquals(skipDecision(renovateCommentedOnPullRequest, `renovate:${scope}`)?.botAccountName, 'renovate[bot]');
	}
	assertEquals(skipDecision(renovateDispatchedWorkflow, 'renovate'), undefined);
});

Deno.test('limits an entry to comments or to one activity type', () => {
	assertEquals(skipDecision(renovateCommentedOnIssue, 'renovate:comment'), undefined);
	assertEquals(skipDecision(renovateCommentedOnIssue, 'renovate:comments:issue'), undefined);
	assertEquals(skipDecision(renovateCommentedOnIssue, 'renovate:created'), undefined);
	assertEquals(skipDecision(renovateEditedIssue, 'renovate:comment')?.botAccountName, 'renovate[bot]');
	assertEquals(skipDecision(renovateEditedIssue, 'renovate:Edited'), undefined);
	assertEquals(skipDecision(renovateEditedIssue, 'renovate:opened')?.botAccountName, 'renovate[bot]');
	assertEquals(skipDecision(dependabotOpenedPullRequest, 'dependabot:opened:pr'), undefined);
	assertEquals(skipDecision(dependabotOpenedPullRequest, 'dependabot:issue:opened')?.botAccountName, 'dependabot[bot]');
});

Deno.test('limits an entry to items with a matching title', () => {
	assertEquals(skipDecision(renovateEditedDependencyDashboard, 'renovate:"Dependency Dashboard"'), undefined);
	assertEquals(skipDecision(renovateEditedDependencyDashboard, 'renovate:"dependency*"'), undefined);
	assertEquals(skipDecision(renovateEditedDependencyDashboard, 'renovate:issue:"*Dashboard":edited'), undefined);
	assertEquals(
		skipDecision(renovateEditedDependencyDashboard, 'renovate:"Dependency"')?.botAccountName,
		'renovate[bot]',
	);
	assertEquals(skipDecision(dependabotOpenedPullRequest, 'dependabot:"Bump deno from 2.9.7 to 2.9.8"'), undefined);
	assertEquals(skipDecision(dependabotOpenedPullRequest, 'dependabot:"Bump: a, b"')?.botAccountName, 'dependabot[bot]');
	assertEquals(skipDecision(renovateDispatchedWorkflow, 'renovate:"*"'), undefined);
	assertEquals(skipDecision(renovateDispatchedWorkflow, 'renovate:"x"')?.botAccountName, 'renovate[bot]');
});

Deno.test('keeps colons, commas and spaces inside a quoted title', () => {
	const colonAndCommaTitle = {
		action: 'opened',
		pull_request: { number: 3, title: 'chore(deps): update a, b' },
		sender: { login: 'renovate[bot]', type: 'Bot' },
	};
	assertEquals(skipDecision(colonAndCommaTitle, 'x renovate:"chore(deps): update a, b":pr y'), undefined);
	assertEquals(skipDecision(colonAndCommaTitle, 'renovate:"chore(deps): *"'), undefined);
	assertEquals(skipDecision(colonAndCommaTitle, 'renovate:"chore.deps.: *"')?.botAccountName, 'renovate[bot]');
});

Deno.test('lets the last matching entry decide', () => {
	const policy = `
		*
		!*:comment
		!renovate:issue:"Dependency Dashboard"
		dependabot:pr:opened
	`;
	assertEquals(skipDecision(renovateEditedIssue, policy), undefined);
	assertEquals(skipDecision(renovateSynchronizedPullRequest, policy), undefined);
	assertEquals(skipDecision(dependabotOpenedPullRequest, policy), undefined);
	assertEquals(skipDecision(renovateCommentedOnIssue, policy), {
		botAccountName: 'renovate[bot]',
		decidingAllowedBotsEntry: '!*:comment',
	});
	assertEquals(skipDecision(renovateEditedDependencyDashboard, policy), {
		botAccountName: 'renovate[bot]',
		decidingAllowedBotsEntry: '!renovate:issue:"Dependency Dashboard"',
	});
	assertEquals(skipDecision(renovateEditedDependencyDashboard, '!renovate:"Dependency Dashboard" *'), undefined);
	assertEquals(skipDecision(humanEditedIssue, '!*'), undefined);
});

Deno.test('rejects malformed allowed bot entries', () => {
	const rejects = (allowedBots: string, problem: string) =>
		assertThrows(() => parseAllowedBotRules(allowedBots), Error, problem, allowedBots);
	rejects('renovate:discussion', "has the unknown qualifier 'discussion'");
	rejects('renovate:', "has the unknown qualifier ''");
	rejects('renovate:isue', "has the unknown qualifier 'isue'");
	rejects(':pr', "must start with a bot account name or '*'");
	rejects('!', "must start with a bot account name or '*'");
	rejects('"Dependency Dashboard"', "must start with a bot account name or '*'");
	rejects('renovate:pr:issue', "names both ':pr' and ':issue' or one of them twice");
	rejects('renovate:pr:pr', "names both ':pr' and ':issue' or one of them twice");
	rejects('renovate:edited:opened', 'names two activities');
	rejects('renovate:"a":"b"', 'names two titles');
	rejects('renovate:"Dependency Dashboard', 'has an unclosed double quote');
});

const namesOfEnvironmentVariablesThatTheActionReads = [
	'INPUT_TYPESAFE-API-KEY',
	'INPUT_TOKEN',
	'INPUT_TARGET',
	'INPUT_LABELS',
	'INPUT_ALLOWED-BOTS',
	'INPUT_APPLY',
	'TYPESAFE_API_KEY',
];

async function withTriageActionInputs(actionInputs: Record<string, string>, run: () => Promise<void>) {
	const previousValues = namesOfEnvironmentVariablesThatTheActionReads.map((name) => Deno.env.get(name));
	for (const name of namesOfEnvironmentVariablesThatTheActionReads) Deno.env.delete(name);
	for (const [name, value] of Object.entries(actionInputs)) Deno.env.set(`INPUT_${name.toUpperCase()}`, value);
	try {
		await run();
	} finally {
		namesOfEnvironmentVariablesThatTheActionReads.forEach((name, index) => {
			const previousValue = previousValues[index];
			if (previousValue === undefined) Deno.env.delete(name);
			else Deno.env.set(name, previousValue);
		});
	}
}

Deno.test('the action skips a run that a bot triggered before any credential check or request', async () => {
	await withGitHubActionsEventPayload(renovateEditedIssue, async () => {
		await withTriageActionInputs({}, () => runAction());
		await withTriageActionInputs({ 'allowed-bots': 'renovate:pr' }, () => runAction());
	});
});

Deno.test('the action rejects an apply input other than true or false', async () => {
	await withGitHubActionsEventPayload(humanEditedIssue, async () => {
		await withTriageActionInputs({ apply: 'yes' }, async () => {
			await assertRejects(() => runAction(), Error, 'The apply input must be true or false.');
		});
		await withTriageActionInputs({ apply: ' false ', target: 'x@open:stale' }, async () => {
			await assertRejects(() => runAction(), Error, 'Expected an issue or pull request');
		});
	});
});

Deno.test('the action proceeds for an allowed bot and for a human', async () => {
	await withGitHubActionsEventPayload(renovateEditedIssue, async () => {
		await withTriageActionInputs({ 'allowed-bots': 'renovate:issue' }, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
	await withGitHubActionsEventPayload(humanEditedIssue, async () => {
		await withTriageActionInputs({}, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
});

async function defaultAllowedBotsInputOfActionMetadata(): Promise<string> {
	const actionMetadata = parseYaml(await Deno.readTextFile(new URL('./action.yml', import.meta.url)));
	const defaultAllowedBots = propertyOfUnknownObject(
		propertyOfUnknownObject(propertyOfUnknownObject(actionMetadata, 'inputs'), 'allowed-bots'),
		'default',
	);
	if (typeof defaultAllowedBots !== 'string') throw new Error('action.yml has no default for allowed-bots.');
	return defaultAllowedBots;
}

Deno.test('the default allowed-bots input allows bots except comments and the Dependency Dashboard', async () => {
	const defaultAllowedBots = await defaultAllowedBotsInputOfActionMetadata();
	assertEquals(skipDecision(dependabotOpenedPullRequest, defaultAllowedBots), undefined);
	assertEquals(
		skipDecision(renovateSynchronizedPullRequest, defaultAllowedBots)?.decidingAllowedBotsEntry,
		'!*:pr:synchronize',
	);
	assertEquals(
		skipDecision({ ...dependabotOpenedPullRequest, action: 'edited' }, defaultAllowedBots)?.decidingAllowedBotsEntry,
		'!*:pr:edited',
	);
	assertEquals(skipDecision({ ...dependabotOpenedPullRequest, action: 'reopened' }, defaultAllowedBots), undefined);
	assertEquals(skipDecision(renovateEditedIssue, defaultAllowedBots), undefined);
	assertEquals(skipDecision(renovateCommentedOnIssue, defaultAllowedBots)?.decidingAllowedBotsEntry, '!*:comment');
	assertEquals(
		skipDecision(renovateEditedDependencyDashboard, defaultAllowedBots)?.decidingAllowedBotsEntry,
		'!renovate:issue:"Dependency Dashboard"',
	);
	assertEquals(
		skipDecision(
			{ action: 'opened', pull_request: { number: 4 }, sender: { login: 'beepboop-by-kjanat[bot]', type: 'Bot' } },
			defaultAllowedBots,
		)?.decidingAllowedBotsEntry,
		'!beepboop-by-kjanat',
	);
	const actionInputs = { 'allowed-bots': defaultAllowedBots };
	await withGitHubActionsEventPayload(renovateEditedDependencyDashboard, async () => {
		await withTriageActionInputs(actionInputs, () => runAction());
	});
	await withGitHubActionsEventPayload(dependabotOpenedPullRequest, async () => {
		await withTriageActionInputs(actionInputs, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
});

Deno.test('parses sets of numbers as ranges and lists', () => {
	const oneToFive = [1, 2, 3, 4, 5];
	for (const input of ['x@1..5', 'x@1...5', 'x@1-5', 'x#5..1', 'x 1,2,3-5', 'x/1..3,2..5', 'x:1,2,3,4,5,5']) {
		assertEquals(parseTriageTargetSelection(input).issueOrPullRequestNumbers, oneToFive, input);
		assertEquals(parseTriageTargetSelection(input).repo, 'x', input);
	}
	for (const input of ['1..5', '#1-5', ' 1,2,3,4,5 ']) {
		assertEquals(parseTriageTargetSelection(input), {
			entry: input.trim(),
			issueOrPullRequestNumbers: oneToFive,
			onlyUnlabeled: false,
		}, input);
	}
	assertEquals(parseTriageTargetSelection('octo/hello.world@7,9').owner, 'octo');
	assertEquals(parseTriageTargetSelection('my-repo@1-2').repo, 'my-repo');
	assertThrows(() => parseTriageTargetSelection('x@1..1001'), Error, "The target 'x@1..1001' names more than 1000");
	for (const input of ['x@0..5', 'x@1..', 'x@1,,2', 'x@1..5..9']) {
		assertThrows(() => parseTriageTargetSelection(input), Error, 'Expected an issue or pull request', input);
	}
});

Deno.test('parses repository listings and qualifiers', () => {
	assertEquals(parseTriageTargetSelection('wazero@open'), {
		entry: 'wazero@open',
		owner: undefined,
		repo: 'wazero',
		state: 'open',
		onlyUnlabeled: false,
	});
	assertEquals(parseTriageTargetSelection('octo/x@*:PRs:Closed:unlabeled'), {
		entry: 'octo/x@*:PRs:Closed:unlabeled',
		owner: 'octo',
		repo: 'x',
		kind: 'pull request',
		state: 'closed',
		onlyUnlabeled: true,
	});
	assertEquals(parseTriageTargetSelection('x:issue:all'), {
		entry: 'x:issue:all',
		owner: undefined,
		repo: 'x',
		kind: 'issue',
		state: 'all',
		onlyUnlabeled: false,
	});
	assertEquals(parseTriageTargetSelection('unlabeled:pr'), {
		entry: 'unlabeled:pr',
		kind: 'pull request',
		onlyUnlabeled: true,
	});
	assertEquals(parseTriageTargetSelection('x@1..3:issue:open'), {
		entry: 'x@1..3:issue:open',
		owner: undefined,
		repo: 'x',
		issueOrPullRequestNumbers: [1, 2, 3],
		kind: 'issue',
		state: 'open',
		onlyUnlabeled: false,
	});
	const rejects = (input: string, problem: string) =>
		assertThrows(() => parseTriageTargetSelection(input), Error, problem, input);
	rejects('x@1..3:5', 'names two sets of numbers');
	rejects('x@pr:issue', "names both ':pr' and ':issue' or one of them twice");
	rejects('x@open:closed', 'names two states');
	rejects('x@open:stale', 'Expected an issue or pull request');
	rejects('wazero', 'Expected an issue or pull request');
});

Deno.test('reads one target per line and per argument', () => {
	assertEquals(
		parseTriageTargetSelections(['x@1..2\n\n  y@open  ', 'z#3']).map((selection) => selection.entry),
		['x@1..2', 'y@open', 'z#3'],
	);
	assertThrows(() => parseTriageTargetSelections([' \n ']), Error, 'Expected an issue or pull request');
});

Deno.test('matches issues and pull requests against the qualifiers of a target', () => {
	const openLabeledIssue = { state: 'open', labels: ['bug'] };
	const closedUnlabeledPullRequest = { state: 'closed', labels: [], pull_request: {} };
	const everything = { onlyUnlabeled: false };
	for (const item of [openLabeledIssue, closedUnlabeledPullRequest]) {
		assertEquals(issueOrPullRequestMatchesTriageTargetSelection(item, everything), true);
		assertEquals(issueOrPullRequestMatchesTriageTargetSelection(item, { ...everything, state: 'all' }), true);
	}
	const matches = (selection: Parameters<typeof issueOrPullRequestMatchesTriageTargetSelection>[1]) => [
		issueOrPullRequestMatchesTriageTargetSelection(openLabeledIssue, selection),
		issueOrPullRequestMatchesTriageTargetSelection(closedUnlabeledPullRequest, selection),
	];
	assertEquals(matches({ ...everything, kind: 'issue' }), [true, false]);
	assertEquals(matches({ ...everything, kind: 'pull request' }), [false, true]);
	assertEquals(matches({ ...everything, state: 'open' }), [true, false]);
	assertEquals(matches({ ...everything, state: 'closed' }), [false, true]);
	assertEquals(matches({ onlyUnlabeled: true }), [false, true]);
});

type RequestToGitHub = { method: string; url: string; body: unknown };

function gitHubClientAnsweringFrom(answer: (url: URL, request: RequestToGitHub) => Response) {
	const requestedUrls: string[] = [];
	const requests: RequestToGitHub[] = [];
	const gh = new Octokit({
		request: {
			fetch: (url: string, options: { method?: string; body?: string }) => {
				const request = {
					method: options.method ?? 'GET',
					url,
					body: options.body === undefined ? undefined : JSON.parse(options.body),
				};
				requestedUrls.push(url);
				requests.push(request);
				return Promise.resolve(answer(new URL(url), request));
			},
		},
	});
	return { gh, requestedUrls, requests };
}

const issuesAndPullRequestsOfOctoX = [
	{ number: 1, state: 'open', labels: [] },
	{ number: 2, state: 'open', labels: [{ name: 'bug' }], pull_request: {} },
	{ number: 3, state: 'closed', labels: [], pull_request: {} },
];

function answerForOctoX(url: URL): Response {
	const number = /\/issues\/(\d+)$/.exec(url.pathname)?.[1];
	if (!number) return Response.json(issuesAndPullRequestsOfOctoX);
	const issueOrPullRequest = issuesAndPullRequestsOfOctoX.find((item) => item.number === Number(number));
	return issueOrPullRequest
		? Response.json(issueOrPullRequest)
		: Response.json({ message: 'Not Found' }, { status: 404 });
}

Deno.test('lists a repository for a target without numbers', async () => {
	const { gh, requestedUrls } = gitHubClientAnsweringFrom(answerForOctoX);
	const repository = { owner: 'octo', repo: 'x' };
	assertEquals(
		await issueOrPullRequestNumbersOfTriageTargetSelection(gh, repository, { onlyUnlabeled: false }),
		[1, 2, 3],
	);
	assertEquals(
		await issueOrPullRequestNumbersOfTriageTargetSelection(gh, repository, {
			kind: 'pull request',
			state: 'all',
			onlyUnlabeled: true,
		}),
		[3],
	);
	assertEquals(requestedUrls, [
		'https://api.github.com/repos/octo/x/issues?state=open&sort=created&direction=asc&per_page=100',
		'https://api.github.com/repos/octo/x/issues?state=all&sort=created&direction=asc&per_page=100',
	]);
});

Deno.test('keeps named numbers without a request and filters them when qualifiers follow', async () => {
	const { gh, requestedUrls } = gitHubClientAnsweringFrom(answerForOctoX);
	const repository = { owner: 'octo', repo: 'x' };
	assertEquals(
		await issueOrPullRequestNumbersOfTriageTargetSelection(gh, repository, {
			issueOrPullRequestNumbers: [1, 2, 9],
			onlyUnlabeled: false,
		}),
		[1, 2, 9],
	);
	assertEquals(requestedUrls, []);
	assertEquals(
		await issueOrPullRequestNumbersOfTriageTargetSelection(gh, repository, {
			issueOrPullRequestNumbers: [1, 2, 3, 9],
			kind: 'pull request',
			onlyUnlabeled: false,
		}),
		[2, 3],
	);
	assertEquals(requestedUrls.length, 4);
});

Deno.test('reports a missing issue or pull request and passes other failures through', async () => {
	const { gh } = gitHubClientAnsweringFrom(answerForOctoX);
	await assertRejects(
		() => readIssueOrPullRequestOfTriageTarget(gh, { owner: 'octo', repo: 'x', issue_number: 9 }),
		IssueOrPullRequestNotFoundError,
		'octo/x#9 was not found.',
	);
	const failing = gitHubClientAnsweringFrom(() => Response.json({ message: 'Bad credentials' }, { status: 401 }));
	const failure = await assertRejects(
		() => readIssueOrPullRequestOfTriageTarget(failing.gh, { owner: 'octo', repo: 'x', issue_number: 1 }),
		Error,
		'Bad credentials',
	);
	assertEquals(failure instanceof IssueOrPullRequestNotFoundError, false);
	await assertRejects(
		() =>
			issueOrPullRequestNumbersOfTriageTargetSelection(
				failing.gh,
				{ owner: 'octo', repo: 'x' },
				{ issueOrPullRequestNumbers: [1], state: 'open', onlyUnlabeled: false },
			),
		Error,
		'Bad credentials',
	);
});

Deno.test('collects the targets of every selection once', async () => {
	const { gh } = gitHubClientAnsweringFrom(answerForOctoX);
	assertEquals(
		await triageTargetsOfSelections(
			gh,
			parseTriageTargetSelections(['octo/x@all', 'Octo/X@1..2\n7']),
			'runner/workflow-repo',
		),
		[
			{ owner: 'Octo', repo: 'X', issue_number: 1 },
			{ owner: 'Octo', repo: 'X', issue_number: 2 },
			{ owner: 'octo', repo: 'x', issue_number: 3 },
			{ owner: 'runner', repo: 'workflow-repo', issue_number: 7 },
		],
	);
});

function recordedOutput() {
	const records: unknown[] = [];
	return { records, out: { json: (record: unknown) => void records.push(record) } };
}

const targetsOfOctoX = (...numbers: number[]) =>
	numbers.map((issue_number) => ({ owner: 'octo', repo: 'x', issue_number }));

Deno.test('triages several targets at the same time, at most eight', async () => {
	const { records, out } = recordedOutput();
	const triagedNumbers: number[] = [];
	let countOfRunningTriages = 0;
	let largestCountOfRunningTriages = 0;
	await triageEveryTarget(targetsOfOctoX(...Array.from({ length: 20 }, (_, index) => index + 1)), async (target) => {
		largestCountOfRunningTriages = Math.max(largestCountOfRunningTriages, ++countOfRunningTriages);
		await new Promise((resolve) => setTimeout(resolve, 1));
		countOfRunningTriages--;
		triagedNumbers.push(target.issue_number);
	}, out);
	assertEquals(largestCountOfRunningTriages, 8);
	assertEquals(triagedNumbers.toSorted((smaller, larger) => smaller - larger).length, 20);
	assertEquals(new Set(triagedNumbers).size, 20);
	assertEquals(records, []);
});

Deno.test('continues past failed and missing targets and fails at the end', async () => {
	const { records, out } = recordedOutput();
	const triagedNumbers: number[] = [];
	await assertRejects(
		() =>
			triageEveryTarget(targetsOfOctoX(1, 2, 3, 4), (target) => {
				if (target.issue_number === 2) return Promise.reject(new Error('Item edited during triage. Run again.'));
				if (target.issue_number === 3) return Promise.reject(new IssueOrPullRequestNotFoundError('gone'));
				triagedNumbers.push(target.issue_number);
				return Promise.resolve();
			}, out),
		Error,
		'Triage failed for octo/x#2.',
	);
	assertEquals(triagedNumbers, [1, 4]);
	assertEquals(records, [
		{ mode: 'fail', target: 'octo/x#2', error: 'Item edited during triage. Run again.' },
		{ mode: 'skip', target: 'octo/x#3', reason: 'not found' },
	]);
});

Deno.test('skips missing targets of a batch without failing', async () => {
	const { records, out } = recordedOutput();
	await triageEveryTarget(
		targetsOfOctoX(1, 2),
		() => Promise.reject(new IssueOrPullRequestNotFoundError('gone')),
		out,
	);
	assertEquals(records.length, 2);
});

Deno.test('passes the failure of a single target through and reports an empty selection', async () => {
	const { records, out } = recordedOutput();
	await assertRejects(
		() => triageEveryTarget(targetsOfOctoX(1), () => Promise.reject(new Error('Item edited during triage.')), out),
		Error,
		'Item edited during triage.',
	);
	assertEquals(records, []);
	await triageEveryTarget([], () => Promise.reject(new Error('unexpected triage')), out);
	assertEquals(records, [{ mode: 'skip', reason: 'no issue or pull request matched' }]);
});

Deno.test('separates targets by spaces, commas, semicolons and newlines', () => {
	const numbersOfEveryTarget = (...rawTargets: string[]) =>
		parseTriageTargetSelections(rawTargets).map((selection) => selection.issueOrPullRequestNumbers);
	for (const rawTarget of ['1, 2, 3', '1 2 3', '1;2;3', '1\n2\n3', ' 1 ,2 ;; 3, ', '#1 #2 #3', '1; 2\n3,']) {
		assertEquals(numbersOfEveryTarget(rawTarget), [[1], [2], [3]], rawTarget);
	}
	assertEquals(numbersOfEveryTarget('1', '2', '3'), [[1], [2], [3]]);
	assertEquals(numbersOfEveryTarget('1,2,3'), [[1, 2, 3]]);
	assertEquals(numbersOfEveryTarget('1..3, 7'), [[1, 2, 3], [7]]);
});

Deno.test('keeps a repository and its number together when a space separates them', () => {
	const repositoryAndNumbers = (...rawTargets: string[]) =>
		parseTriageTargetSelections(rawTargets).map((
			selection,
		) => [selection.owner, selection.repo, selection.issueOrPullRequestNumbers, selection.kind]);
	assertEquals(repositoryAndNumbers('x 25'), [[undefined, 'x', [25], undefined]]);
	assertEquals(repositoryAndNumbers('octo/hello.world # 25'), [['octo', 'hello.world', [25], undefined]]);
	assertEquals(repositoryAndNumbers('wazero', '1', '2'), [
		[undefined, 'wazero', [1], undefined],
		[undefined, 'wazero', [2], undefined],
	]);
	assertEquals(repositoryAndNumbers('octo/x@1, 3 y#4 5; 6\n7'), [
		['octo', 'x', [1], undefined],
		['octo', 'x', [3], undefined],
		[undefined, 'y', [4], undefined],
		[undefined, 'y', [5], undefined],
		[undefined, undefined, [6], undefined],
		[undefined, undefined, [7], undefined],
	]);
	assertEquals(repositoryAndNumbers('wazero open:pr'), [[undefined, 'wazero', undefined, 'pull request']]);
	assertEquals(repositoryAndNumbers('pr 25, issue #26', 'wazero PRs 3'), [
		[undefined, undefined, [25], 'pull request'],
		[undefined, undefined, [26], 'issue'],
		[undefined, 'wazero', [3], 'pull request'],
	]);
	assertThrows(() => parseTriageTargetSelections(['1 wazero']), Error, 'Expected an issue or pull request');
	assertThrows(() => parseTriageTargetSelections(['x@open:closed 2']), Error, 'names two states');
});

const dependencyDashboardBody = [
	'This issue lists Renovate updates.',
	'',
	' - [ ] <!-- rebase-branch=renovate/go-1.x -->chore(deps): update go',
	'* [x] <!-- approve-branch=renovate/deno-2.x -->chore(deps): update deno',
	'1. [ ] Check this box to trigger a request for Renovate to run again',
].join('\n');

function humanEditedIssueBody(previousBody: string, currentBody: string) {
	return {
		action: 'edited',
		changes: { body: { from: previousBody } },
		issue: { number: 18, title: 'Dependency Dashboard', body: currentBody },
		sender: { login: 'kaj', type: 'User' },
	};
}

Deno.test('recognises an edit that only ticks or clears task list checkboxes', () => {
	const ticked = dependencyDashboardBody.replace('- [ ] <!-- rebase', '- [x] <!-- rebase');
	const cleared = dependencyDashboardBody.replace('* [x]', '* [ ]');
	const tickedNumbered = dependencyDashboardBody.replace('1. [ ]', '1. [X]').replaceAll('\n', '\r\n');
	for (const currentBody of [ticked, cleared, tickedNumbered]) {
		assertEquals(
			gitHubActionsEventOnlyChangedTaskListCheckboxes(humanEditedIssueBody(dependencyDashboardBody, currentBody)),
			true,
			currentBody,
		);
	}
	assertEquals(
		gitHubActionsEventOnlyChangedTaskListCheckboxes({
			action: 'edited',
			changes: { body: { from: dependencyDashboardBody } },
			pull_request: { number: 7, body: ticked },
		}),
		true,
	);
});

Deno.test('treats every other edit as a change to triage', () => {
	const ticked = dependencyDashboardBody.replace('- [ ] <!-- rebase', '- [x] <!-- rebase');
	const unchanged = humanEditedIssueBody(dependencyDashboardBody, dependencyDashboardBody);
	const reworded = humanEditedIssueBody(dependencyDashboardBody, ticked.replace('update go', 'update golang'));
	const inlineBrackets = humanEditedIssueBody('See [ ] here', 'See [x] here');
	const retitled = { ...humanEditedIssueBody(dependencyDashboardBody, ticked), changes: { title: { from: 'Old' } } };
	const retitledAndTicked = {
		...humanEditedIssueBody(dependencyDashboardBody, ticked),
		changes: { title: { from: 'Old' }, body: { from: dependencyDashboardBody } },
	};
	const opened = { ...humanEditedIssueBody(dependencyDashboardBody, ticked), action: 'opened' };
	const editedComment = { ...humanEditedIssueBody(dependencyDashboardBody, ticked), comment: { id: 1 } };
	const emptyBody = { action: 'edited', changes: { body: { from: '- [ ] a' } }, issue: { number: 1, body: null } };
	for (
		const eventPayload of [
			unchanged,
			reworded,
			inlineBrackets,
			retitled,
			retitledAndTicked,
			opened,
			editedComment,
			emptyBody,
			humanEditedIssue,
			{},
			null,
		]
	) {
		assertEquals(gitHubActionsEventOnlyChangedTaskListCheckboxes(eventPayload), false, JSON.stringify(eventPayload));
	}
});

Deno.test('the action skips an edit that only ticks a task list checkbox', async () => {
	const ticked = dependencyDashboardBody.replace('- [ ] <!-- rebase', '- [x] <!-- rebase');
	await withGitHubActionsEventPayload(humanEditedIssueBody(dependencyDashboardBody, ticked), async () => {
		await withTriageActionInputs({}, () => runAction());
	});
	const reworded = humanEditedIssueBody(dependencyDashboardBody, `${ticked}\nMore text.`);
	await withGitHubActionsEventPayload(reworded, async () => {
		await withTriageActionInputs({}, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
});

const bugLabel = { name: 'bug', description: "Something isn't working" };
const lowTriageValueEvidence = {
	countOfItems: 31,
	countOfItemsWithTheFallbackLabel: 24,
	topicalLabels: [bugLabel, { name: 'a|b', description: null }],
	recentItemsWithTheFallbackLabel: [{ number: 31, title: 'chore(deps): update go' }, { number: 30, title: 'Triage' }],
};

Deno.test('sees little triage value in a mostly fallback repository and in an empty catalog', () => {
	const valueWith = (countOfItemsWithTheFallbackLabel: number, countOfItems: number, topicalLabels = [bugLabel]) =>
		triageAddsLittleValue({ ...lowTriageValueEvidence, countOfItems, countOfItemsWithTheFallbackLabel, topicalLabels });
	assertEquals(valueWith(24, 31), true);
	assertEquals(valueWith(10, 20), true);
	assertEquals(valueWith(9, 9), false);
	assertEquals(valueWith(10, 21), false);
	assertEquals(valueWith(0, 100), false);
	assertEquals(valueWith(1, 1, []), true);
});

Deno.test('writes the low triage value report', () => {
	assertEquals(
		bodyOfLowTriageValueReport(lowTriageValueEvidence),
		[
			'The triage action gave the fallback label `other` to 24 of 31 issues and pull requests in this repository. The classifier assigns a label when it is at least 80% sure that the label fits. `other` marks an item where every label stayed below that level.',
			'',
			'## Labels the classifier chooses from',
			'',
			'| Label | Description |',
			'| --- | --- |',
			"| `bug` | Something isn't working |",
			'| `a\\|b` |  |',
			'',
			'## Recent items with `other`',
			'',
			'- #31 chore(deps): update go',
			'- #30 Triage',
			'',
			'## What raises the value',
			'',
			'- Add labels for the kinds of work in the list above.',
			'- Give every label a description. The classifier reads the name and the description of a label.',
			'- Run the triage workflow with the target `all` to relabel the existing items.',
			'',
			'The action opens this report once per repository. Close it to dismiss it.',
		].join('\n'),
	);
	assertEquals(
		bodyOfLowTriageValueReport({ ...lowTriageValueEvidence, topicalLabels: [] }).split('\n')[4],
		'The repository has zero labels for the classifier to choose from.',
	);
});

function gitHubClientOfRepositoryWithFallbackCounts(
	counts: { withFallback: number; reports: number; createdLabelExists?: boolean },
) {
	return gitHubClientAnsweringFrom((url, request) => {
		if (url.pathname === '/graphql') {
			return Response.json({
				data: {
					repository: {
						issues: { totalCount: 4 },
						pullRequests: { totalCount: 27 },
						issuesWithFallback: { totalCount: 1, nodes: [{ number: 18, title: 'Dependency Dashboard' }] },
						pullRequestsWithFallback: {
							totalCount: counts.withFallback - 1,
							nodes: [{ number: 31, title: 'chore(deps): update go' }, null],
						},
						reports: { totalCount: counts.reports },
					},
				},
			});
		}
		if (request.method === 'POST' && url.pathname === '/repos/octo/x/labels') {
			return counts.createdLabelExists
				? Response.json({ message: 'Validation Failed' }, { status: 422 })
				: Response.json({ name: 'triage-report' }, { status: 201 });
		}
		if (request.method === 'POST' && url.pathname === '/repos/octo/x/issues') {
			return Response.json({ html_url: 'https://github.com/octo/x/issues/32' }, { status: 201 });
		}
		if (url.pathname === '/repos/octo/x/labels/triage-report') return Response.json({ name: 'triage-report' });
		return Response.json([
			{ name: 'bug', description: "Something isn't working" },
			{ name: 'Other' },
			{ name: 'triage-report' },
		]);
	});
}

Deno.test('opens one labelled report in a repository with little triage value', async () => {
	const { gh, requests } = gitHubClientOfRepositoryWithFallbackCounts({ withFallback: 24, reports: 0 });
	const { records, out } = recordedOutput();
	await reportLowTriageValueOfRepository(gh, { owner: 'octo', repo: 'x' }, true, out);
	assertEquals(records, [{
		mode: 'report',
		repository: 'octo/x',
		report: 'Triage adds little value in this repository',
		url: 'https://github.com/octo/x/issues/32',
	}]);
	assertEquals(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`), [
		'GET /repos/octo/x/labels',
		'POST /graphql',
		'POST /repos/octo/x/labels',
		'POST /repos/octo/x/issues',
	]);
	assertEquals(propertyOfUnknownObject(propertyOfUnknownObject(requests[1].body, 'variables'), 'fallback'), 'Other');
	const createdIssue = requests[3].body;
	assertEquals(propertyOfUnknownObject(createdIssue, 'title'), 'Triage adds little value in this repository');
	assertEquals(propertyOfUnknownObject(createdIssue, 'labels'), ['triage-report']);
	const body = propertyOfUnknownObject(createdIssue, 'body');
	assertEquals(typeof body === 'string' && body.includes('to 24 of 31 issues and pull requests'), true);
	assertEquals(
		typeof body === 'string' && body.includes('- #31 chore(deps): update go\n- #18 Dependency Dashboard'),
		true,
	);
	assertEquals(typeof body === 'string' && body.includes('triage-report'), false);
});

Deno.test('uses the report label that another run created', async () => {
	const { gh, requests } = gitHubClientOfRepositoryWithFallbackCounts({
		withFallback: 24,
		reports: 0,
		createdLabelExists: true,
	});
	await reportLowTriageValueOfRepository(gh, { owner: 'octo', repo: 'x' }, true, recordedOutput().out);
	assertEquals(requests.map((request) => `${request.method} ${new URL(request.url).pathname}`).slice(2), [
		'POST /repos/octo/x/labels',
		'GET /repos/octo/x/labels/triage-report',
		'POST /repos/octo/x/issues',
	]);
});

Deno.test('writes nothing for an existing report, for enough triage value and in a preview', async () => {
	const repository = { owner: 'octo', repo: 'x' };
	for (const counts of [{ withFallback: 24, reports: 1 }, { withFallback: 9, reports: 0 }]) {
		const { gh, requests } = gitHubClientOfRepositoryWithFallbackCounts(counts);
		const { records, out } = recordedOutput();
		await reportLowTriageValueOfRepository(gh, repository, true, out);
		assertEquals(records, []);
		assertEquals(requests.length, 2);
	}
	const { gh, requests } = gitHubClientOfRepositoryWithFallbackCounts({ withFallback: 24, reports: 0 });
	const { records, out } = recordedOutput();
	await reportLowTriageValueOfRepository(gh, repository, false, out);
	assertEquals(records, [{
		mode: 'preview',
		repository: 'octo/x',
		report: 'Triage adds little value in this repository',
	}]);
	assertEquals(requests.length, 2);
});

Deno.test('reports each repository once after the targets, also when a target failed', async () => {
	const { out } = recordedOutput();
	const reportedRepositories: string[] = [];
	const report = (repository: { owner: string; repo: string }) => {
		reportedRepositories.push(`${repository.owner}/${repository.repo}`);
		return Promise.resolve();
	};
	const targets = [
		...targetsOfOctoX(1, 2, 3),
		{ owner: 'Octo', repo: 'X', issue_number: 4 },
		{ owner: 'octo', repo: 'y', issue_number: 1 },
	];
	await triageEveryTargetThenReportLowTriageValue(
		targets,
		(target) => Promise.resolve(target.repo !== 'y' && target.issue_number !== 2),
		report,
		out,
	);
	assertEquals(reportedRepositories, ['Octo/X']);
	await assertRejects(
		() =>
			triageEveryTargetThenReportLowTriageValue(
				targetsOfOctoX(5, 6),
				(target) => target.issue_number === 5 ? Promise.resolve(true) : Promise.reject(new Error('edited')),
				report,
				out,
			),
		Error,
		'Triage failed for octo/x#6.',
	);
	assertEquals(reportedRepositories, ['Octo/X', 'octo/x']);
	await triageEveryTargetThenReportLowTriageValue(targetsOfOctoX(7), () => Promise.resolve(false), report, out);
	assertEquals(reportedRepositories.length, 2);
});

Deno.test('lists the probability of every label and option with the cutoff and the pick', () => {
	const scores = scoresOfTriageAnswers(
		[{ name: 'ci' }, { name: 'dependencies' }, { name: 'bug' }],
		[
			{ key: 'issueType', subject: 'issue type', options: [{ name: 'Task' }, { name: 'Bug' }] },
			{ key: 'field7', subject: 'field Priority', options: [{ name: 'Low' }, { name: 'High' }] },
			{ key: 'field8', subject: 'field Effort', options: [{ name: 'Low' }] },
			{ key: 'field9', subject: 'field Start date', options: [{ name: '2026-12-09' }] },
		],
		{
			label0: { type: 'noul', noul: 0.8 },
			label1: { type: 'noul', noul: 0.97 },
			label2: { type: 'noul', noul: 0.12 },
			issueType: { type: 'choice', choice: 'v0', confidence: 0.9, probabilities: { abstain: 0.05, v0: 0.9, v1: 0.05 } },
			field7: { type: 'choice', choice: 'v1', confidence: 0.6, probabilities: { abstain: 0.3, v0: 0.1, v1: 0.6 } },
			field8: { type: 'choice', choice: 'abstain', confidence: 0.95, probabilities: { abstain: 0.95 } },
		},
	);
	assertEquals(linesOfTriageScores(scores), [
		'labels: every label at or above 0.80 is assigned, and an assigned label below 0.30 is removed when it also scores below 0.30 as a maintainer decision. Picked: dependencies, ci',
		'  0.970 + dependencies',
		'  0.800 + ci',
		'  0.120   bug',
		'issue type: the most probable option is picked at or above 0.80, unless it is abstain. Picked: Task',
		'  0.900 + Task',
		'  0.050   Bug',
		'  0.050   abstain',
		'field Priority: the most probable option is picked at or above 0.80, unless it is abstain. Picked: none',
		'  0.600   High',
		'  0.300   abstain',
		'  0.100   Low',
		'field Effort: the most probable option is picked at or above 0.80, unless it is abstain. Picked: none',
		'  0.950   abstain',
		'  NaN   Low',
	]);
	assertEquals(
		linesOfTriageScores(scoresOfTriageAnswers([{ name: 'ci' }], [], {})),
		[
			'labels: every label at or above 0.80 is assigned, and an assigned label below 0.30 is removed when it also scores below 0.30 as a maintainer decision. Picked: none',
			'  NaN   ci',
		],
	);
});

Deno.test('folds lines into a GitHub Actions log group', () => {
	assertEquals(
		gitHubActionsLogGroup('Scores of octo/x#7', ['a', 'b']),
		'::group::Scores of octo/x#7\na\nb\n::endgroup::\n',
	);
});

Deno.test('removes an assigned label only when it scores low as a topic and as a maintainer decision', () => {
	const noulOf = (noul: number) => ({ type: 'noul' as const, noul });
	assertEquals(topicalLabelIsRemoved(noulOf(0.18), noulOf(0.05)), true);
	assertEquals(topicalLabelIsRemoved(noulOf(0.29), noulOf(0.29)), true);
	assertEquals(topicalLabelIsRemoved(noulOf(0.30), noulOf(0.05)), false);
	assertEquals(topicalLabelIsRemoved(noulOf(0.05), noulOf(0.30)), false);
	assertEquals(topicalLabelIsRemoved(noulOf(0.05), undefined), false);
	assertEquals(topicalLabelIsRemoved(undefined, noulOf(0.05)), false);
	assertEquals(
		topicalLabelIsRemoved(noulOf(0.05), { type: 'choice', choice: 'v0', confidence: 1, probabilities: { v0: 1 } }),
		false,
	);
});

Deno.test('marks removed labels and lists assigned labels as maintainer decisions', () => {
	const scores = scoresOfTriageAnswers(
		[{ name: 'bug' }, { name: 'wontfix' }, { name: 'ci' }, { name: 'dependencies' }],
		[],
		{
			label0: { type: 'noul', noul: 0.18 },
			label1: { type: 'noul', noul: 0.05 },
			label2: { type: 'noul', noul: 0.9 },
			label3: { type: 'noul', noul: 0.5 },
			decision0: { type: 'noul', noul: 0.04 },
			decision1: { type: 'noul', noul: 0.92 },
			decision3: { type: 'noul', noul: 0.1 },
		},
		['Bug', 'wontfix', 'dependencies'],
	);
	assertEquals(linesOfTriageScores(scores), [
		'labels: every label at or above 0.80 is assigned, and an assigned label below 0.30 is removed when it also scores below 0.30 as a maintainer decision. Picked: ci. Removed: bug',
		'  0.900 + ci',
		'  0.500   dependencies',
		'  0.180 - bug',
		'  0.050   wontfix',
		'assigned labels as maintainer decisions: a label at or above 0.30 records a maintainer decision and stays. Picked: none',
		'  0.920   wontfix',
		'  0.100   dependencies',
		'  0.040   bug',
	]);
});
