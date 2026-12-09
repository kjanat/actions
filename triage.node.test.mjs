import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nodePackageSpecifierOfEsmShPackageUrl } from './triage.node.mjs';

test('maps esm.sh package URLs to package names that Node resolves', () => {
	const packageSpecifier = nodePackageSpecifierOfEsmShPackageUrl;
	assert.equal(packageSpecifier('https://esm.sh/@octokit/rest@22?bundle'), '@octokit/rest');
	assert.equal(packageSpecifier('https://esm.sh/jsr/@kjanat/dreamcli@5?bundle'), '@kjanat/dreamcli');
	assert.equal(packageSpecifier('https://esm.sh/@typesafe-ai/sdk@0?bundle'), '@typesafe-ai/sdk');
	assert.equal(packageSpecifier('https://esm.sh/chalk'), 'chalk');
	assert.equal(packageSpecifier('https://esm.sh/@scope/name@1.2.3/sub/path?bundle'), '@scope/name/sub/path');
	assert.equal(packageSpecifier('node:fs'), 'node:fs');
	assert.equal(packageSpecifier('./triage.ts'), './triage.ts');
	assert.equal(packageSpecifier('https://example.com/@octokit/rest'), 'https://example.com/@octokit/rest');
});

function runTriageWithNode(commandLineArguments, standardInput = '') {
	const { TYPESAFE_API_KEY: _classifierKey, ...environmentWithoutClassifierKey } = process.env;
	return spawnSync(
		process.execPath,
		[fileURLToPath(new URL('./triage.node.mjs', import.meta.url)), ...commandLineArguments],
		{ encoding: 'utf8', env: environmentWithoutClassifierKey, input: standardInput },
	);
}

test('prints the command help under Node', () => {
	const result = runTriageWithNode(['--help']);
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Usage: triage \[flags\] <targets>\.\.\./);
});

test('parses targets under Node and stops at the missing classifier key', () => {
	const result = runTriageWithNode(['--apply=false', 'wazero', '1', '2', '3']);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Set the typesafe-api-key input or the TYPESAFE_API_KEY environment variable\./);
});

test('reads piped targets under Node and rejects an unknown one', () => {
	const result = runTriageWithNode(['--apply=false'], 'bogus words\n');
	assert.equal(result.status, 1);
	assert.match(result.stderr, /Expected an issue or pull request reference/);
});
