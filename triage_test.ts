import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { Octokit } from 'npm:@octokit/rest@22.0.1';
import {
	botAccountNameThatTriggeredGitHubActionsEvent,
	disallowedBotAccountNameThatTriggeredGitHubActionsEvent,
	issueOrPullRequestNumberFromGitHubActionsEventPayload,
	lookUpAuthenticatedGitHubUserLogin,
	parseAllowedBotAccountNames,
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

Deno.test('parses allowed bot account names from commas, whitespace and newlines', () => {
	assertEquals(parseAllowedBotAccountNames(undefined), new Set());
	assertEquals(parseAllowedBotAccountNames(''), new Set());
	assertEquals(
		parseAllowedBotAccountNames(' Renovate[bot], dependabot\ngithub-actions[BOT] '),
		new Set(['renovate', 'dependabot', 'github-actions']),
	);
});

Deno.test('names the bot account that triggered an event', () => {
	assertEquals(botAccountNameThatTriggeredGitHubActionsEvent(renovateEditedIssue), 'renovate[bot]');
	assertEquals(botAccountNameThatTriggeredGitHubActionsEvent({ sender: { type: 'Bot' } }), 'unnamed bot');
	for (const payload of [humanEditedIssue, {}, null, { sender: null }]) {
		assertEquals(botAccountNameThatTriggeredGitHubActionsEvent(payload), undefined);
	}
});

Deno.test('disallows bots that the allowed bot account names omit', () => {
	const disallowed = disallowedBotAccountNameThatTriggeredGitHubActionsEvent;
	assertEquals(disallowed(renovateEditedIssue, new Set()), 'renovate[bot]');
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccountNames('dependabot')), 'renovate[bot]');
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccountNames('Renovate')), undefined);
	assertEquals(disallowed(renovateEditedIssue, parseAllowedBotAccountNames('renovate[bot]')), undefined);
	assertEquals(disallowed(humanEditedIssue, new Set()), undefined);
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
	});
});

Deno.test('the action proceeds for an allowed bot and for a human', async () => {
	await withGitHubActionsEventPayload(renovateEditedIssue, async () => {
		await withTriageActionInputs({ 'allowed-bots': 'renovate' }, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
	await withGitHubActionsEventPayload(humanEditedIssue, async () => {
		await withTriageActionInputs({}, async () => {
			await assertRejects(() => runAction(), Error, 'Set the typesafe-api-key input');
		});
	});
});
