import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { downloadModuleSource, esmShUrlOfImport } from './triage.node.mjs';

test('adds the node target to the esm.sh imports of the script', () => {
	assert.equal(
		esmShUrlOfImport('https://esm.sh/@octokit/rest@22?bundle', 'file:///triage.ts'),
		'https://esm.sh/@octokit/rest@22?bundle=&target=node',
	);
	assert.equal(
		esmShUrlOfImport('https://esm.sh/jsr/@kjanat/dreamcli@5?bundle', undefined),
		'https://esm.sh/jsr/@kjanat/dreamcli@5?bundle=&target=node',
	);
});

test('resolves the imports of an esm.sh module against that module', () => {
	const urlOfImportingModule = 'https://esm.sh/@octokit/rest@22?bundle=&target=node';
	assert.equal(
		esmShUrlOfImport('/@octokit/rest@22.0.1/node/rest.bundle.mjs', urlOfImportingModule),
		'https://esm.sh/@octokit/rest@22.0.1/node/rest.bundle.mjs',
	);
	assert.equal(
		esmShUrlOfImport('./chunk.mjs', 'https://esm.sh/x@1/node/x.mjs'),
		'https://esm.sh/x@1/node/chunk.mjs',
	);
});

test('leaves every other import to Node', () => {
	assert.equal(esmShUrlOfImport('node:fs', 'https://esm.sh/x@1/node/x.mjs'), undefined);
	assert.equal(esmShUrlOfImport('./triage.ts', 'file:///triage.node.mjs'), undefined);
	assert.equal(esmShUrlOfImport('/absolute/path.mjs', 'file:///triage.ts'), undefined);
	assert.equal(esmShUrlOfImport('https://example.com/x.mjs', undefined), undefined);
});

test('downloads a module and reports a failed download', () => {
	assert.match(downloadModuleSource('https://esm.sh/@typesafe-ai/sdk@0?bundle=&target=node'), /^\/\* esm\.sh - /);
	assert.throws(
		() => downloadModuleSource('https://esm.sh/@kjanat/this-package-does-not-exist@0'),
		/Download of https:\/\/esm\.sh\/@kjanat\/this-package-does-not-exist@0 failed\./,
	);
});

function runWithNode(
	entryFile,
	commandLineArguments,
	{ standardInput = '', environment = {}, nodeArguments = [] } = {},
) {
	const inheritedEnvironment = Object.fromEntries(
		Object.entries(process.env).filter(([name]) =>
			name !== 'TYPESAFE_API_KEY' && name !== 'TRIAGE_DIFF' && !name.startsWith('INPUT_')
		),
	);
	return spawnSync(
		process.execPath,
		[...nodeArguments, fileURLToPath(new URL(entryFile, import.meta.url)), ...commandLineArguments],
		{ encoding: 'utf8', env: { ...inheritedEnvironment, ...environment }, input: standardInput },
	);
}

test('prints the command help under Node', () => {
	const result = runWithNode('./triage.node.mjs', ['--help']);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage: triage \[flags\] <targets>\.\.\./);
});

test('parses targets under Node and stops at the missing classifier key', () => {
	const result = runWithNode('./triage.node.mjs', ['--apply=false', 'wazero', '1', '2', '3']);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Set the typesafe-api-key input or the TYPESAFE_API_KEY environment variable\./);
});

test('reads piped targets under Node and rejects an unknown one', () => {
	const result = runWithNode('./triage.node.mjs', ['--apply=false'], { standardInput: 'bogus words\n' });
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Expected an issue or pull request reference/);
});

function runActionWithEventPayload(eventPayload, actionInputs, nodeArguments = [], environment = {}) {
	const directory = mkdtempSync(join(tmpdir(), 'triage-action-test-'));
	try {
		const eventPayloadPath = join(directory, 'event.json');
		writeFileSync(eventPayloadPath, JSON.stringify(eventPayload));
		return runWithNode('./triage.action.mjs', [], {
			nodeArguments,
			environment: {
				...environment,
				GITHUB_EVENT_PATH: eventPayloadPath,
				GITHUB_REPOSITORY: 'octo/x',
				...Object.fromEntries(
					Object.entries(actionInputs).map(([name, value]) => [`INPUT_${name.toUpperCase()}`, value]),
				),
			},
		});
	} finally {
		rmSync(directory, { recursive: true });
	}
}

test('the action entry skips a disallowed bot and exits with success', () => {
	const result = runActionWithEventPayload(
		{ action: 'created', comment: { id: 1 }, issue: { number: 12 }, sender: { login: 'renovate[bot]', type: 'Bot' } },
		{ 'allowed-bots': '*\n!*:comment\n', token: 'unused', apply: 'true' },
	);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(result.stdout), {
		mode: 'skip',
		triggeredByBot: 'renovate[bot]',
		on: 'issue',
		decidedBy: '!*:comment',
	});
});

test('the action entry reports a failure and exits with an error', () => {
	const result = runActionWithEventPayload(
		{ action: 'opened', issue: { number: 12 }, sender: { login: 'kaj', type: 'User' } },
		{ token: 'unused', apply: 'true' },
	);
	assert.equal(result.status, 1);
	assert.equal(result.stderr, 'Set the typesafe-api-key input or the TYPESAFE_API_KEY environment variable.\n');
});

const nodeArgumentsThatStubTheNetwork = [
	'--import',
	fileURLToPath(new URL('./fetch-stub-for-triage-node-tests.mjs', import.meta.url)),
];
const scoresOfStubbedPullRequest = [
	'labels: every label at or above 0.40 is assigned, and an assigned label below 0.30 is removed when it also scores below 0.30 as a maintainer decision. Picked: ci',
	'  0.910 + ci',
	'  0.200   bug',
	'  0.050   docs',
	'  0.030   wontfix',
];
const previewOfStubbedPullRequest = {
	mode: 'preview',
	url: 'https://github.com/octo/x/pull/7',
	addLabels: ['ci'],
	removeLabels: [],
	fields: {},
};

test('the verbose flag prints the score of every label and the cutoff to standard error', () => {
	const result = runWithNode('./triage.node.mjs', ['--verbose', '--apply=false', 'octo/x#7'], {
		nodeArguments: nodeArgumentsThatStubTheNetwork,
		environment: { TYPESAFE_API_KEY: 'stub', GITHUB_ACTIONS: 'true', GITHUB_TOKEN: 'stub' },
	});
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, ['Scores of octo/x#7', ...scoresOfStubbedPullRequest, ''].join('\n'));
	assert.deepEqual(JSON.parse(result.stdout), previewOfStubbedPullRequest);
});

test('the command prints no scores without the verbose flag', () => {
	const result = runWithNode('./triage.node.mjs', ['--apply=false', 'octo/x#7'], {
		nodeArguments: nodeArgumentsThatStubTheNetwork,
		environment: { TYPESAFE_API_KEY: 'stub', GITHUB_ACTIONS: 'true', GITHUB_TOKEN: 'stub' },
	});
	assert.equal(result.status, 0, result.stderr);
	assert.equal(result.stderr, '');
	assert.deepEqual(JSON.parse(result.stdout), previewOfStubbedPullRequest);
});

test('the action prints the scores of every target in a folded log group', () => {
	const result = runActionWithEventPayload(
		{ action: 'opened', issue: { number: 7 }, sender: { login: 'kaj', type: 'User' } },
		{ target: 'octo/x#7', token: 'stub', 'typesafe-api-key': 'stub', apply: 'false' },
		nodeArgumentsThatStubTheNetwork,
	);
	assert.equal(result.status, 0, result.stderr);
	const [group, record] = result.stdout.split('::endgroup::\n');
	assert.equal(group, ['::group::Scores of octo/x#7', ...scoresOfStubbedPullRequest, ''].join('\n'));
	assert.deepEqual(JSON.parse(record), previewOfStubbedPullRequest);
});

test('the action skips unavailable targets without hiding an unrelated label error', () => {
	for (
		const [number, scenario] of [
			[7, 'archived'],
			[7, 'pr-disappeared'],
			[8, 'deleted'],
			[9, 'gone'],
			[7, 'unrelated'],
		]
	) {
		const result = runActionWithEventPayload(
			{ action: 'opened', issue: { number }, sender: { login: 'kaj', type: 'User' } },
			{ token: 'stub', 'typesafe-api-key': 'stub', apply: 'true' },
			nodeArgumentsThatStubTheNetwork,
			{ FETCH_STUB_SCENARIO: scenario },
		);
		if (scenario === 'unrelated') {
			assert.equal(result.status, 1, result.stdout);
			assert.match(result.stderr, /PR_other/);
			continue;
		}
		assert.equal(result.status, 0, result.stderr);
		if (scenario === 'archived' || scenario === 'gone') {
			assert.doesNotMatch(result.stdout, /Scores of|"mode":"apply"/);
		}
		assert.deepEqual(JSON.parse(result.stdout.trim().split('\n').at(-1)), {
			mode: 'skip',
			target: `octo/x#${number}`,
			reason: 'no longer available',
		});
	}
});

test('a queued event skips a deleted issue but a missing explicit target still fails', () => {
	const event = { action: 'opened', issue: { number: 10 }, sender: { login: 'kaj', type: 'User' } };
	const inputs = { token: 'stub', 'typesafe-api-key': 'stub', apply: 'true' };
	const queued = runActionWithEventPayload(event, inputs, nodeArgumentsThatStubTheNetwork);
	assert.equal(queued.status, 0, queued.stderr);
	assert.deepEqual(JSON.parse(queued.stdout), { mode: 'skip', target: 'octo/x#10', reason: 'not found' });
	const explicit = runActionWithEventPayload(event, { ...inputs, target: '10' }, nodeArgumentsThatStubTheNetwork);
	assert.equal(explicit.status, 1, explicit.stdout);
	assert.match(explicit.stderr, /octo\/x#10 was not found/);
});

const scoresOfStubbedIssueWithLabels = [
	'labels: every label at or above 0.40 is assigned, and an assigned label below 0.30 is removed when it also scores below 0.30 as a maintainer decision. Picked: bug, docs. Removed: ci',
	'  0.940 + bug',
	'  0.500 + docs',
	'  0.080 - ci',
	'  0.030   wontfix',
	'assigned labels as maintainer decisions: a label at or above 0.30 records a maintainer decision and stays. Picked: none',
	'  0.930   wontfix',
	'  0.060   ci',
	'  0.040   docs',
];

test('the command previews the removal of an assigned topical label that scores low', () => {
	const result = runWithNode('./triage.node.mjs', ['--verbose', '--apply=false', 'octo/x#8'], {
		nodeArguments: nodeArgumentsThatStubTheNetwork,
		environment: { TYPESAFE_API_KEY: 'stub', GITHUB_ACTIONS: 'true', GITHUB_TOKEN: 'stub' },
	});
	assert.equal(result.status, 0, result.stderr);
	assert.match(
		result.stderr,
		new RegExp(
			['Scores of octo/x#8', ...scoresOfStubbedIssueWithLabels].join('\\n').replace(/[.*+?^${}()|[\]]/g, '\\$&'),
		),
	);
	assert.deepEqual(JSON.parse(result.stdout), {
		mode: 'preview',
		url: 'https://github.com/octo/x/issues/8',
		addLabels: ['bug'],
		removeLabels: ['ci'],
		fields: {},
	});
});

test('the command removes an assigned topical label that scores low', () => {
	const directory = mkdtempSync(join(tmpdir(), 'triage-removal-test-'));
	try {
		const requestLog = join(directory, 'requests.log');
		const result = runWithNode('./triage.node.mjs', ['octo/x#8'], {
			nodeArguments: nodeArgumentsThatStubTheNetwork,
			environment: {
				TYPESAFE_API_KEY: 'stub',
				GITHUB_ACTIONS: 'true',
				GITHUB_TOKEN: 'stub',
				FETCH_STUB_REQUEST_LOG: requestLog,
			},
		});
		assert.equal(result.status, 0, result.stderr);
		assert.deepEqual(JSON.parse(result.stdout).removeLabels, ['ci']);
		const writes = readFileSync(requestLog, 'utf8').split('\n').filter((line) =>
			/^(POST|DELETE) https:\/\/api\.github/.test(line)
		);
		assert.deepEqual(writes.filter((line) => !line.includes('/graphql')), [
			'POST https://api.github.com/repos/octo/x/issues/8/labels',
			'DELETE https://api.github.com/repos/octo/x/issues/8/labels/ci',
		]);
	} finally {
		rmSync(directory, { recursive: true });
	}
});

function statesSentToTypeSafeByTheCommand(commandLineArguments, environment = {}) {
	const directory = mkdtempSync(join(tmpdir(), 'triage-diff-test-'));
	try {
		const requestLog = join(directory, 'requests.log');
		const result = runWithNode('./triage.node.mjs', commandLineArguments, {
			nodeArguments: nodeArgumentsThatStubTheNetwork,
			environment: {
				TYPESAFE_API_KEY: 'stub',
				GITHUB_ACTIONS: 'true',
				GITHUB_TOKEN: 'stub',
				FETCH_STUB_REQUEST_LOG: requestLog,
				...environment,
			},
		});
		assert.equal(result.status, 0, result.stderr);
		return readFileSync(requestLog, 'utf8').split('\n').filter((line) => line.startsWith('STATE '))
			.map((line) => JSON.parse(line.slice('STATE '.length)));
	} finally {
		rmSync(directory, { recursive: true });
	}
}

const stateOfStubbedPullRequestWithoutChanges = {
	repository: 'octo/x',
	kind: 'pull request',
	title: 'Update the CI workflow',
	body: 'Moves the lint job to a newer runner.',
	changedPaths: '.github/workflows/ci.yml',
};

test('the command sends the changed files and the diff of a pull request', () => {
	assert.deepEqual(statesSentToTypeSafeByTheCommand(['--apply=false', 'octo/x#7']), [{
		...stateOfStubbedPullRequestWithoutChanges,
		changedFiles: 'modified +1 −1 .github/workflows/ci.yml',
		diff: [
			'--- .github/workflows/ci.yml',
			'@@ -5 +5 @@',
			'-    runs-on: ubuntu-22.04',
			'+    runs-on: ubuntu-24.04',
		].join('\n'),
	}]);
});

test('the command leaves the changes of a pull request out with --diff=false or TRIAGE_DIFF=false', () => {
	assert.deepEqual(statesSentToTypeSafeByTheCommand(['--apply=false', '--diff=false', 'octo/x#7']), [
		stateOfStubbedPullRequestWithoutChanges,
	]);
	assert.deepEqual(
		statesSentToTypeSafeByTheCommand(['--apply=false', 'octo/x#7'], { TRIAGE_DIFF: 'false' }),
		[stateOfStubbedPullRequestWithoutChanges],
	);
});
