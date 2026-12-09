import process from 'node:process';
import './triage.node.mjs';

try {
	const { runAction } = await import('./triage.ts');
	await runAction();
} catch (error) {
	console.error(error instanceof Error ? error.message : String(error));
	process.exitCode = 1;
}
