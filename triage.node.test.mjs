import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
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
		Object.entries(process.env).filter(([name]) => name !== 'TYPESAFE_API_KEY' && !name.startsWith('INPUT_')),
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

function runActionWithEventPayload(eventPayload, actionInputs, nodeArguments = []) {
	const directory = mkdtempSync(join(tmpdir(), 'triage-action-test-'));
	try {
		const eventPayloadPath = join(directory, 'event.json');
		writeFileSync(eventPayloadPath, JSON.stringify(eventPayload));
		return runWithNode('./triage.action.mjs', [], {
			nodeArguments,
			environment: {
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
	'labels: every label at or above 0.80 is assigned. Picked: ci',
	'  0.910 + ci',
	'  0.200   bug',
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
