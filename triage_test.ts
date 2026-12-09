import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { Octokit } from 'npm:@octokit/rest@22.0.1';
import {
	botAccountNameThatTriggeredGitHubActionsEvent,
	disallowedBotAccountNameThatTriggeredGitHubActionsEvent,
	issueOrPullRequestNumberFromGitHubActionsEventPayload,
	kindOfGitHubActionsEventPayload,
	lookUpAuthenticatedGitHubUserLogin,
	parseAllowedBotAccounts,
	parseLenientTriageTargetReference,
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

Deno.test('parses allowed bot accounts with and without a pull request or issue scope', () => {
	assertEquals(parseAllowedBotAccounts(undefined), new Map());
	assertEquals(parseAllowedBotAccounts(''), new Map());
	assertEquals(
		parseAllowedBotAccounts(' Renovate[bot]:issue, dependabot:PR\ngithub-actions[BOT] mergify:pull_request '),
		new Map([
			['renovate', new Set(['issue'])],
			['dependabot', new Set(['pull request'])],
			['github-actions', new Set(['issue', 'pull request', 'other event'])],
			['mergify', new Set(['pull request'])],
		]),
	);
	assertEquals(
		parseAllowedBotAccounts('renovate:pr renovate:issues'),
		new Map([['renovate', new Set(['pull request', 'issue'])]]),
	);
});

Deno.test('rejects allowed bot entries with an unknown scope, an empty name or surplus parts', () => {
	assertThrows(() => parseAllowedBotAccounts('renovate:discussion'), Error, "must end in ':pr' or ':issue'");
	assertThrows(() => parseAllowedBotAccounts('renovate:'), Error, "must end in ':pr' or ':issue'");
	assertThrows(() => parseAllowedBotAccounts(':pr'), Error, "must look like 'name', 'name:pr' or 'name:issue'");
	assertThrows(() => parseAllowedBotAccounts('a:pr:issue'), Error, "must look like 'name', 'name:pr' or 'name:issue'");
});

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

Deno.test('disallows bots that the allowed bot accounts omit', () => {
	const disallowed = disallowedBotAccountNameThatTriggeredGitHubActionsEvent;
	assertEquals(disallowed(renovateEditedIssue, new Map()), 'renovate[bot]');
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccounts('dependabot')), 'renovate[bot]');
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccounts('Renovate')), undefined);
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccounts('renovate[bot]')), undefined);
	assertEquals(disallowed(humanEditedIssue, new Map()), undefined);
});

Deno.test('allows a scoped bot only on events of that scope', () => {
	const disallowed = disallowedBotAccountNameThatTriggeredGitHubActionsEvent;
	const onPullRequests = parseAllowedBotAccounts('renovate:pr');
	const onIssues = parseAllowedBotAccounts('renovate:issue');
	assertEquals(disallowed(renovateSynchronizedPullRequest, onPullRequests), undefined);
	assertEquals(disallowed(renovateCommentedOnPullRequest, onPullRequests), undefined);
	assertEquals(disallowed(renovateEditedIssue, onPullRequests), 'renovate[bot]');
	assertEquals(disallowed(renovateDispatchedWorkflow, onPullRequests), 'renovate[bot]');
	assertEquals(disallowed(renovateEditedIssue, onIssues), undefined);
	assertEquals(disallowed(renovateSynchronizedPullRequest, onIssues), 'renovate[bot]');
	assertEquals(disallowed(renovateCommentedOnPullRequest, onIssues), 'renovate[bot]');
	assertEquals(disallowed(renovateDispatchedWorkflow, parseAllowedBotAccounts('renovate')), undefined);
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
