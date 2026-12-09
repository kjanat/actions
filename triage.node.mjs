#!/usr/bin/env node
import { registerHooks } from 'node:module';

const denoPackageSpecifierPattern = /^(?:npm|jsr):(?<name>(?:@[^/@]+\/)?[^/@]+)(?:@[^/]+)?(?<subpath>\/.*)?$/;

export function nodePackageSpecifierOfDenoPackageSpecifier(specifier) {
	const groups = denoPackageSpecifierPattern.exec(specifier)?.groups;
	return groups ? groups.name + (groups.subpath ?? '') : specifier;
}

registerHooks({
	resolve: (specifier, context, nextResolve) =>
		nextResolve(nodePackageSpecifierOfDenoPackageSpecifier(specifier), context),
});

if (import.meta.main) {
	const { program } = await import('./triage.ts');
	await program.run();
}
