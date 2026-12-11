import { deepStrictEqual, rejects } from 'node:assert/strict';
import { readChangedFilesOfTriageTarget, readIssueOrPullRequestOfTriageTarget, triageEveryTarget } from './triage.ts';

const target = { owner: 'example', repo: 'repo', issue_number: 400 };
const next = { ...target, issue_number: 401 };
type GitHub = Parameters<typeof readChangedFilesOfTriageTarget>[0];

function github(status?: number): GitHub {
	const read = async () => {
		if (status !== undefined) throw Object.assign(new Error('API error'), { status });
		return [];
	};
	return {
		paginate: read,
		rest: { pulls: { listFiles: read }, issues: { get: read } },
	} as unknown as GitHub;
}

for (const status of [404, 410]) {
	Deno.test(`unavailable PR files (${status}) skip without processing later stages`, async () => {
		const records: unknown[] = [];
		const processed: number[] = [];
		await triageEveryTarget([target, next], async (item) => {
			await readChangedFilesOfTriageTarget(github(item === target ? status : undefined), item);
			processed.push(item.issue_number);
		}, { json: (record) => { records.push(record); } });
		deepStrictEqual(processed, [401]);
		deepStrictEqual(records, [{ mode: 'skip', target: 'example/repo#400', reason: 'no longer available' }]);
	});
	Deno.test(`missing single issue (${status}) skips`, async () => {
		const records: unknown[] = [];
		await triageEveryTarget([target], async (item) => {
			await readIssueOrPullRequestOfTriageTarget(github(status), item);
		}, { json: (record) => { records.push(record); } });
		deepStrictEqual(records, [{ mode: 'skip', target: 'example/repo#400', reason: status === 404 ? 'not found' : 'no longer available' }]);
	});
}

for (const status of [401, 403, 429, 500]) {
	Deno.test(`file listing error ${status} remains a failure`, async () => {
		await rejects(triageEveryTarget([target], async (item) => {
			await readChangedFilesOfTriageTarget(github(status), item);
		}, { json: () => {} }), /API error/);
	});
}

Deno.test('successful empty file listing is not a missing PR', async () => {
	deepStrictEqual(await readChangedFilesOfTriageTarget(github(), target), []);
});
