import { appendFileSync } from 'node:fs';
import process from 'node:process';

const pullRequest = {
	number: 7,
	node_id: 'PR_test7',
	title: 'Update the CI workflow',
	body: 'Moves the lint job to a newer runner.',
	html_url: 'https://github.com/octo/x/pull/7',
	labels: [],
	pull_request: { url: 'https://api.github.com/repos/octo/x/pulls/7' },
};
const issueWithLabels = {
	number: 8,
	title: 'Crash when the module has no memory',
	body: 'The runtime panics on instantiation.',
	html_url: 'https://github.com/octo/x/issues/8',
	labels: [{ name: 'ci' }, { name: 'wontfix' }, { name: 'docs' }],
};
const answersByTitle = {
	[pullRequest.title]: {
		label0: { type: 'noul', noul: 0.2 },
		label1: { type: 'noul', noul: 0.91 },
		label2: { type: 'noul', noul: 0.03 },
		label3: { type: 'noul', noul: 0.05 },
	},
	[issueWithLabels.title]: {
		label0: { type: 'noul', noul: 0.94 },
		label1: { type: 'noul', noul: 0.08 },
		label2: { type: 'noul', noul: 0.03 },
		label3: { type: 'noul', noul: 0.5 },
		decision1: { type: 'noul', noul: 0.06 },
		decision2: { type: 'noul', noul: 0.93 },
		decision3: { type: 'noul', noul: 0.04 },
	},
};
const responsesByUrlPrefix = [
	['https://api.github.com/repos/octo/x/issues/7', pullRequest],
	['https://api.github.com/repos/octo/x/issues/8/labels', [{ name: 'bug' }]],
	['https://api.github.com/repos/octo/x/issues/8', issueWithLabels],
	[
		'https://api.github.com/repos/octo/x/labels',
		[
			{ name: 'bug', description: "Something isn't working" },
			{ name: 'ci', description: 'CI workflows' },
			{ name: 'wontfix', description: 'This will not be worked on' },
			{ name: 'docs', description: 'Documentation' },
		],
	],
	[
		'https://api.github.com/repos/octo/x/pulls/7/files',
		[{
			filename: '.github/workflows/ci.yml',
			status: 'modified',
			additions: 1,
			deletions: 1,
			changes: 2,
			patch: '@@ -5 +5 @@\n-    runs-on: ubuntu-22.04\n+    runs-on: ubuntu-24.04',
		}],
	],
];

let issueDeletedDuringWrite = false;

globalThis.fetch = (input, init = {}) => {
	const url = typeof input === 'string' ? input : input.url;
	const method = init.method ?? 'GET';
	if (process.env.FETCH_STUB_REQUEST_LOG) appendFileSync(process.env.FETCH_STUB_REQUEST_LOG, `${method} ${url}\n`);
	const scenario = process.env.FETCH_STUB_SCENARIO;
	if (url === 'https://api.github.com/repos/octo/x/issues/9') {
		return Promise.resolve(Response.json({ message: 'Gone' }, { status: 410 }));
	}
	if (method === 'POST' && url === 'https://api.github.com/repos/octo/x/issues/8/labels' && scenario === 'deleted') {
		issueDeletedDuringWrite = true;
		return Promise.resolve(Response.json({ message: 'Not Found' }, { status: 404 }));
	}
	if (issueDeletedDuringWrite && url === 'https://api.github.com/repos/octo/x/issues/8') {
		return Promise.resolve(Response.json({ message: 'Not Found' }, { status: 404 }));
	}
	if (scenario && url.startsWith('https://api.github.com/repos/octo/x/pulls/7/files')) {
		return Promise.resolve(Response.json({ message: 'Not Found' }, { status: 404 }));
	}
	if (url === 'https://api.github.com/repos/octo/x/pulls/7' && scenario !== 'archived') {
		return Promise.resolve(Response.json(pullRequest));
	}
	if (method === 'POST' && url === 'https://api.github.com/repos/octo/x/issues/7/labels') {
		const node = scenario === 'pr-disappeared' ? pullRequest.node_id : 'PR_other';
		return Promise.resolve(Response.json(
			{
				message: 'Validation Failed',
				errors: [{
					resource: 'Label',
					code: 'unprocessable',
					field: 'data',
					message: `Could not resolve to a node with the global id of '${node}'.`,
				}],
			},
			{ status: 422 },
		));
	}
	if (url === 'https://api.typesafe.ai/v1/systemone') {
		const { state } = JSON.parse(init.body);
		if (process.env.FETCH_STUB_REQUEST_LOG) {
			appendFileSync(process.env.FETCH_STUB_REQUEST_LOG, `STATE ${JSON.stringify(state)}\n`);
		}
		return Promise.resolve(
			Response.json({
				model: 'jev-1.14.0',
				answers: answersByTitle[state.title],
				usage: { input_tokens: 1, output_tokens: 0 },
			}),
		);
	}
	const response = responsesByUrlPrefix.find(([prefix]) => url.startsWith(prefix))?.[1];
	return Promise.resolve(
		response === undefined ? Response.json({ message: 'Not Found' }, { status: 404 }) : Response.json(response),
	);
};
