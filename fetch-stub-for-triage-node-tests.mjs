const responsesByUrlPrefix = [
	[
		'https://api.github.com/repos/octo/x/issues/7',
		{
			number: 7,
			title: 'Update the CI workflow',
			body: 'Moves the lint job to a newer runner.',
			html_url: 'https://github.com/octo/x/pull/7',
			labels: [],
			pull_request: { url: 'https://api.github.com/repos/octo/x/pulls/7' },
		},
	],
	[
		'https://api.github.com/repos/octo/x/labels',
		[{ name: 'bug', description: "Something isn't working" }, { name: 'ci', description: 'CI workflows' }],
	],
	['https://api.github.com/repos/octo/x/pulls/7/files', [{ filename: '.github/workflows/ci.yml' }]],
	[
		'https://api.typesafe.ai/v1/systemone',
		{
			model: 'jev-1.14.0',
			answers: { label0: { type: 'noul', noul: 0.2 }, label1: { type: 'noul', noul: 0.91 } },
			usage: { input_tokens: 1, output_tokens: 0 },
		},
	],
];

globalThis.fetch = (input) => {
	const url = typeof input === 'string' ? input : input.url;
	const response = responsesByUrlPrefix.find(([prefix]) => url.startsWith(prefix))?.[1];
	return Promise.resolve(
		response === undefined ? Response.json({ message: 'Not Found' }, { status: 404 }) : Response.json(response),
	);
};
