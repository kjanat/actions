#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { registerHooks } from 'node:module';
import process from 'node:process';

const esmShOrigin = 'https://esm.sh';
const programThatPrintsTheBodyOfTheUrlInItsFirstArgument = `
	const response = await fetch(process.argv[1]);
	if (!response.ok) throw new Error(response.status + ' ' + response.statusText);
	process.stdout.write(await response.text());
`;

export function esmShUrlOfImport(specifier, urlOfImportingModule) {
	if (specifier.startsWith(`${esmShOrigin}/`)) {
		const url = new URL(specifier);
		url.searchParams.set('target', 'node');
		return url.href;
	}
	if (urlOfImportingModule?.startsWith(`${esmShOrigin}/`) && /^\.{0,2}\//.test(specifier)) {
		return new URL(specifier, urlOfImportingModule).href;
	}
}

export function downloadModuleSource(url) {
	const download = spawnSync(
		process.execPath,
		['--input-type=module', '--eval', programThatPrintsTheBodyOfTheUrlInItsFirstArgument, url],
		{ encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 },
	);
	if (download.status !== 0) throw new Error(`Download of ${url} failed.\n${download.stderr}`);
	return download.stdout;
}

registerHooks({
	resolve(specifier, context, nextResolve) {
		const url = esmShUrlOfImport(specifier, context.parentURL);
		return url ? { url, shortCircuit: true } : nextResolve(specifier, context);
	},
	load: (url, context, nextLoad) =>
		url.startsWith(`${esmShOrigin}/`)
			? { format: 'module', source: downloadModuleSource(url), shortCircuit: true }
			: nextLoad(url, context),
});

if (import.meta.main) {
	const { program } = await import('./triage.ts');
	await program.run();
}
