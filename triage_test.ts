import { assertEquals, assertRejects, assertThrows } from 'jsr:@std/assert@1';
import { Octokit } from 'npm:@octokit/rest@22.0.1';
import {
	issueOrPullRequestNumberFromGitHubActionsEventPayload,
	lookUpAuthenticatedGitHubUserLogin,
	parseLenientTriageTargetReference,
	resolveTriageTargetReference,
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
		assertEquals(await triageTargetOfTriggeringGitHubActionsEvent(), '42');
	});
});

Deno.test('asks for the target input on events without an issue or pull request', async () => {
	await withGitHubActionsEventPayload({ inputs: {} }, async () => {
		await assertRejects(() => triageTargetOfTriggeringGitHubActionsEvent(), Error, 'Set the target input.');
	});
});

Deno.test('reports a missing GITHUB_EVENT_PATH', async () => {
	const previousEventPayloadPath = Deno.env.get('GITHUB_EVENT_PATH');
	Deno.env.delete('GITHUB_EVENT_PATH');
	try {
		await assertRejects(() => triageTargetOfTriggeringGitHubActionsEvent(), Error, 'GITHUB_EVENT_PATH is missing.');
	} finally {
		if (previousEventPayloadPath !== undefined) Deno.env.set('GITHUB_EVENT_PATH', previousEventPayloadPath);
	}
});
