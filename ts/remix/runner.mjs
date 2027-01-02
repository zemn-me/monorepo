import { spawn } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import {
	access,
	cp,
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as bundle } from 'esbuild';
import serve from 'serve-handler';
import { createNodeListener } from '#root/ts/remix/server.mjs';

let [command, project, ...args] = process.argv.slice(2);
let root = path.resolve(project);
// A build-start child receives an absolute snapshot path as its project.
process.env.REMIX_PROJECT ??= project;
// build-start snapshots the app under .react-router after service ports are assigned.
if (
	command === 'build-start' ||
	(command === 'build' && !process.env.REMIX_TYPED_MODULES)
) {
	process.env.REMIX_TYPED_MODULES = path.join(
		root,
		'annotated/manifest.json'
	);
	// Tool runfiles can be in the execution configuration, separately from site inputs.
	const toolRoot = fileURLToPath(new URL('../../', import.meta.url));
	const tools = JSON.parse(
		await readFile(
			path.resolve(toolRoot, 'js/npm/bundle/remix_tools.json'),
			'utf8'
		)
	);
	process.env.REMIX_ADAPTER = path.resolve(toolRoot, tools.adapter);
	process.env.REMIX_COMPILER = path.resolve(toolRoot, tools.compiler);
}
if (command === 'dev' || command === 'build-start') {
	const compiledRoot = path.dirname(
		path.dirname(realpathSync(path.join(root, 'app/root.js')))
	);
	const temporary = path.join(
		process.env.TEST_TMPDIR ?? compiledRoot,
		'.react-router'
	);
	await mkdir(temporary, { recursive: true });
	const snapshot = await mkdtemp(path.join(temporary, `${command}-`));
	// A sandboxed test cannot write to the real Bazel output directory.
	// Keep package imports and dependency lookup rooted in its runfiles.
	if (process.env.TEST_TMPDIR) {
		for (const name of [
			'node_modules',
			'package.json',
			'ts',
			'project',
			'js',
		]) {
			const input = path.resolve(name);
			if (existsSync(input))
				await symlink(input, path.join(snapshot, name));
		}
	}
	// Isolate generated files between services and keep stable route paths. Dev
	// watchers must not follow Bazel runfiles back into the entire workspace.
	await cp(path.join(root, 'app'), path.join(snapshot, 'app'), {
		recursive: true,
		dereference: true,
	});
	for (const file of ['vite.config.mjs', 'react-router.config.mjs'])
		await cp(path.join(root, file), path.join(snapshot, file));
	if (
		await access(path.join(root, 'public')).then(
			() => true,
			() => false
		)
	)
		await symlink(path.join(root, 'public'), path.join(snapshot, 'public'));
	root = snapshot;
	if (command === 'build-start') {
		// Service ports are allocated at test startup. Bundle with those public
		// settings using the same build pipeline as the deployment artifact.
		const child = spawn(
			process.execPath,
			[fileURLToPath(import.meta.url), 'build', root, ...args],
			{ stdio: 'inherit', env: process.env }
		);
		const finished = new Promise((resolve, reject) => {
			child.once('error', reject);
			child.once('exit', resolve);
		});
		for (const signal of ['SIGINT', 'SIGTERM'])
			process.once(signal, async () => {
				child.kill(signal);
				await finished;
				await rm(root, { recursive: true, force: true });
				process.exit(0);
			});
		const code = await finished;
		if (code !== 0) {
			await rm(root, { recursive: true, force: true });
			process.exit(code ?? 1);
		}
		command = 'start';
	}
}
const portIndex = args.lastIndexOf('--port');
const port = portIndex < 0 ? 3000 : Number(args[portIndex + 1]);
if (command === 'start') process.setSourceMapsEnabled(true);
if (command === 'start' && args.includes('--server')) {
	const { handleRequest, staticPaths } = await import(
		pathToFileURL(path.join(root, 'server/handler.mjs')).href
	);
	const listener = createNodeListener(handleRequest);
	createServer(async (request, response) => {
		const url = new URL(request.url, 'http://localhost');
		if (staticPaths.includes(url.pathname))
			return serve(request, response, {
				public: path.join(root, 'build'),
				cleanUrls: false,
			});
		return listener(request, response);
	}).listen(port, 'localhost', () => console.log(`http://localhost:${port}`));
} else if (command === 'start') {
	const serverFile = path.join(root, 'server_build/handler.mjs');
	const renderer = existsSync(serverFile)
		? await import(pathToFileURL(serverFile))
		: undefined;
	createServer(async (request, response) => {
		if (!renderer || request.url.startsWith('/assets/')) {
			return serve(request, response, {
				public: path.join(root, 'build'),
				cleanUrls: true,
			});
		}
		try {
			const result = await renderer.fetchPage(
				new Request(
					new URL(request.url, `http://${request.headers.host}`),
					{ method: request.method }
				),
				{ apiOrigin: process.env.API_ORIGIN }
			);
			response.writeHead(
				result.status,
				Object.fromEntries(result.headers)
			);
			response.end(Buffer.from(await result.arrayBuffer()));
		} catch (error) {
			console.error(error);
			response.writeHead(500);
			response.end('Unable to render page');
		}
	}).listen(port, 'localhost', () => console.log(`http://localhost:${port}`));
} else {
	const require = createRequire(import.meta.url);
	const cli = path.join(
		path.dirname(require.resolve('@react-router/dev/package.json')),
		'bin.cjs'
	);
	const child = spawn(
		process.execPath,
		[
			cli,
			command,
			...(command === 'dev'
				? ['--port', String(port), '--strictPort']
				: ['--sourcemapClient=hidden', '--sourcemapServer']),
		],
		{
			cwd: root,
			stdio: 'inherit',
			env: process.env,
		}
	);
	for (const signal of ['SIGINT', 'SIGTERM'])
		process.on(signal, () => child.kill(signal));
	child.on('exit', async code => {
		if (command === 'dev') await rm(root, { recursive: true, force: true });
		if (code !== 0) {
			process.exitCode = code ?? 1;
			return;
		}
		if (command !== 'build') return;
		const output = path.join(root, 'build');
		await mkdir(output, { recursive: true });
		// Symlinked dependencies and Vite config can live in another Bazel
		// execroot. Keep the final map relative to its packaged location.
		async function packageMap(file, dest) {
			const map = JSON.parse(await readFile(file, 'utf8'));
			map.sources = map.sources.map(source => {
				const local = source.replace(
					/^.*\/bazel-out\/[^/]+\/bin\//,
					''
				);
				if (local !== source)
					return path.relative(
						path.dirname(dest),
						path.resolve(local)
					);
				if (dest === file || source.includes('://')) return source;
				return path.relative(
					path.dirname(dest),
					path.resolve(path.dirname(file), source)
				);
			});
			await writeFile(dest, JSON.stringify(map));
		}
		// Keep private source content out of the static site and its asset list.
		const client = path.join(root, '.react-router-build/client');
		const maps = path.join(root, 'sourcemaps');
		await mkdir(maps, { recursive: true });
		await cp(client, output, {
			recursive: true,
			async filter(file) {
				if (!file.endsWith('.js.map')) return true;
				const name = path.relative(client, file);
				if (existsSync(path.join(root, 'public', name))) return true;
				const dest = path.join(maps, name);
				await mkdir(path.dirname(dest), { recursive: true });
				await packageMap(file, dest);
				return false;
			},
		});
		const serverEntryIndex = args.indexOf('--server-entry');
		if (serverEntryIndex !== -1) {
			const { build } = await import('esbuild');
			await build({
				stdin: {
					contents: `import {createHandler} from ${JSON.stringify('./' + args[serverEntryIndex + 1])}; import * as build from './.react-router-build/server/index.js'; export const {handler, fetchPage} = createHandler(build);`,
					resolveDir: root,
					sourcefile: 'server-entry.mjs',
				},
				outfile: path.join(root, 'server_build/handler.mjs'),
				bundle: true,
				platform: 'node',
				sourcemap: true,
				format: 'esm',
				target: 'node24',
				banner: {
					js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
				},
				define: { 'process.env.NODE_ENV': '"production"' },
			});
		}
		// CloudFront stores extensionless page keys; preserve the existing export contract.
		async function flatten(directory) {
			for (const entry of await readdir(directory, {
				withFileTypes: true,
			})) {
				if (entry.isDirectory())
					await flatten(path.join(directory, entry.name));
				else if (entry.name === 'index.html' && directory !== output) {
					const publicFile = path.join(
						root,
						'public',
						path.relative(output, directory),
						entry.name
					);
					if (
						await access(publicFile).then(
							() => true,
							() => false
						)
					)
						continue;
					await rename(
						path.join(directory, entry.name),
						`${directory}.html`
					);
				}
			}
		}
		await flatten(output);
		if (args.includes('--server')) {
			const server = path.join(root, 'server');
			await mkdir(server, { recursive: true });
			const prerendered = {};
			const staticPaths = [];
			async function collect(directory) {
				for (const entry of await readdir(directory, {
					withFileTypes: true,
				})) {
					const file = path.join(directory, entry.name);
					if (entry.isDirectory()) {
						await collect(file);
						continue;
					}
					const relative = path.relative(output, file);
					const isPublic = await access(
						path.join(root, 'public', relative)
					).then(
						() => true,
						() => false
					);
					if (
						!isPublic &&
						/\.(html|data)$/.test(relative) &&
						!['404.html', '__spa-fallback.html'].includes(relative)
					) {
						const route =
							relative === 'index.html'
								? '/'
								: '/' + relative.replace(/\.html$/, '');
						prerendered[route] = relative;
						await mkdir(
							path.dirname(
								path.join(server, 'prerendered', relative)
							),
							{ recursive: true }
						);
						await cp(
							file,
							path.join(server, 'prerendered', relative)
						);
					} else if (
						!relative.startsWith('.vite/') &&
						relative !== '404.html'
					)
						staticPaths.push('/' + relative);
				}
			}
			await collect(output);
			// Public directories are reserved asset namespaces in CloudFront.
			const assetPatterns = [
				...new Set(
					staticPaths.map(value => {
						const slash = value.indexOf('/', 1);
						return slash < 0 ? value : value.slice(0, slash) + '/*';
					})
				),
			];
			await writeFile(
				path.join(server, 'assets.json'),
				JSON.stringify(assetPatterns)
			);
			await bundle({
				stdin: {
					contents: `import * as build from './.react-router-build/server/index.js';
import { createApp, createLambdaHandler } from '#root/ts/remix/server.mjs';
export { createNodeListener } from '#root/ts/remix/server.mjs';
export const staticPaths = ${JSON.stringify(staticPaths)};
export const handleRequest = createApp(build, ${JSON.stringify(prerendered)}, new URL('./prerendered/', import.meta.url));
export const handler = createLambdaHandler(handleRequest);`,
					resolveDir: root,
				},
				outfile: path.join(server, 'handler.mjs'),
				bundle: true,
				platform: 'node',
				sourcemap: true,
				target: 'node24',
				format: 'esm',
				define: { 'process.env.NODE_ENV': '"production"' },
				banner: {
					js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
				},
			});
		}
		if (serverEntryIndex !== -1 || args.includes('--server')) {
			const file = path.join(
				root,
				serverEntryIndex !== -1 ? 'server_build' : 'server',
				'handler.mjs.map'
			);
			await packageMap(file, file);
		}
		await rm(path.join(output, '__spa-fallback.html'), { force: true });
		await rm(path.join(output, '.vite'), { recursive: true, force: true });
	});
}
