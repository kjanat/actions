import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { nodePackageSpecifierOfDenoPackageSpecifier } from './triage.node.mjs';

test('maps Deno package specifiers to package names that Node resolves', () => {
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('npm:@octokit/rest@22.0.1'), '@octokit/rest');
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('jsr:@kjanat/dreamcli@^5'), '@kjanat/dreamcli');
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('npm:chalk'), 'chalk');
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('npm:@scope/name@1.2.3/sub/path'), '@scope/name/sub/path');
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('node:fs'), 'node:fs');
	assert.equal(nodePackageSpecifierOfDenoPackageSpecifier('./triage.ts'), './triage.ts');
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
