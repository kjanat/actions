import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { parse as parseYaml } from 'jsr:@std/yaml@1';
import { Octokit } from 'npm:@octokit/rest@22.0.1';
import {
	botAccountNameThatTriggeredGitHubActionsEvent,
	disallowedBotThatTriggeredGitHubActionsEvent,
	issueOrPullRequestNumberFromGitHubActionsEventPayload,
	kindOfGitHubActionsEventPayload,
	lookUpAuthenticatedGitHubUserLogin,
	parseAllowedBotRules,
	parseLenientTriageTargetReference,
	propertyOfUnknownObject,
	readGitHubActionsEventPayload,
	resolveTriageTargetReference,
	runAction,
	triageTargetOfTriggeringGitHubActionsEvent,
} from './triage.ts';

const ownerRepoAndNumber = { owner: 'octo', repo: 'hello.world', issueOrPullRequestNumber: 25 };
const repoAndNumber = { owner: undefined, repo: 'x', issueOrPullRequestNumber: 25 };
const numberOnly = { owner: undefined, repo: undefined, issueOrPullRequestNumber: 25 };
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
	) assertEquals(parseLenientTriageTargetReference(input), ownerRepoAndNumber, input);
});

Deno.test('parses references that name only a repository and number', () => {
	for (const input of ['x@25', 'x#25', 'x!25', 'x 25', 'x/25', 'x/issues/25', 'x.git@25']) {
		assertEquals(parseLenientTriageTargetReference(input), repoAndNumber, input);
	}
});

Deno.test('parses references that name only a number', () => {
	for (const input of ['25', '#25', '@25', '!25', ' 25 ']) {
		assertEquals(parseLenientTriageTargetReference(input), numberOnly, input);
	}
});

Deno.test('rejects references without a positive issue or pull request number', () => {
	for (const input of ['', 'x', 'octo/x', 'x@v25', 'x@25abc', 'x@0', '0', 'a/b/c/25', 'x@99999999999999999999']) {
		assertThrows(() => parseLenientTriageTargetReference(input), Error, 'Expected an issue or pull request', input);
	}
});

Deno.test('keeps an explicit owner and repository', async () => {
	assertEquals(
		await resolveTriageTargetReference(ownerRepoAndNumber, 'runner/workflow-repo', failingLogin),
		{ owner: 'octo', repo: 'hello.world', issue_number: 25 },
	);
});

Deno.test('takes a missing owner from the workflow run repository', async () => {
	assertEquals(
		await resolveTriageTargetReference(repoAndNumber, 'runner/workflow-repo', failingLogin),
		{ owner: 'runner', repo: 'x', issue_number: 25 },
	);
});

Deno.test('takes a missing owner from the authenticated GitHub user outside a workflow run', async () => {
	assertEquals(
		await resolveTriageTargetReference(repoAndNumber, undefined, () => Promise.resolve('kaj')),
		{ owner: 'kaj', repo: 'x', issue_number: 25 },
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
		await resolveTriageTargetReference(numberOnly, 'runner/workflow-repo', failingLogin),
		{ owner: 'runner', repo: 'workflow-repo', issue_number: 25 },
	);
});

Deno.test('rejects a bare number outside a workflow run', async () => {
	await assertRejects(
		() => resolveTriageTargetReference(numberOnly, undefined, failingLogin),
		Error,
		"Name the repository of #25, for example 'owner/repo#25'.",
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

Deno.test('asks for the target input on events without an issue or pull request', () => {
	assertThrows(() => triageTargetOfTriggeringGitHubActionsEvent({ inputs: {} }), Error, 'Set the target input.');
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

async function withTriageActionInputs(actionInputs: Record<string, string>, run: () => Promise<void>) {
	const previous = { inputs: Deno.env.get('TRIAGE_INPUTS'), apiKey: Deno.env.get('TYPESAFE_API_KEY') };
	Deno.env.set('TRIAGE_INPUTS', JSON.stringify(actionInputs));
	Deno.env.delete('TYPESAFE_API_KEY');
	try {
		await run();
	} finally {
		if (previous.inputs === undefined) Deno.env.delete('TRIAGE_INPUTS');
		else Deno.env.set('TRIAGE_INPUTS', previous.inputs);
		if (previous.apiKey !== undefined) Deno.env.set('TYPESAFE_API_KEY', previous.apiKey);
	}
}

Deno.test('the action skips a run that a bot triggered before any credential check or request', async () => {
	await withGitHubActionsEventPayload(renovateEditedIssue, async () => {
		await withTriageActionInputs({}, () => runAction());
		await withTriageActionInputs({ 'allowed-bots': 'renovate:pr' }, () => runAction());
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
	assertEquals(skipDecision(renovateSynchronizedPullRequest, defaultAllowedBots), undefined);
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
