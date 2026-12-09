#!/usr/bin/env node
import { registerHooks } from 'node:module';

const esmShPackageUrlPattern =
	/^https:\/\/esm\.sh\/(?:jsr\/)?(?<name>(?:@[^/@?]+\/)?[^/@?]+)(?:@[^/?]+)?(?<subpath>\/[^?]*)?(?:\?.*)?$/;

export function nodePackageSpecifierOfEsmShPackageUrl(specifier) {
	const groups = esmShPackageUrlPattern.exec(specifier)?.groups;
	return groups ? groups.name + (groups.subpath ?? '') : specifier;
}

registerHooks({
	resolve: (specifier, context, nextResolve) => nextResolve(nodePackageSpecifierOfEsmShPackageUrl(specifier), context),
});

if (import.meta.main) {
	const { program } = await import('./triage.ts');
	await program.run();
}
