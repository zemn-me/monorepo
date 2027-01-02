import { spawn } from 'node:child_process';
import { createReadStream, createWriteStream, existsSync, realpathSync } from 'node:fs';
import {
	access,
	cp,
	mkdir,
	mkdtemp,
	readdir,
	rename,
	rm,
	stat,
	symlink,
	writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build as bundle } from 'esbuild';
import serve from 'serve-handler';
import { pipeline } from 'node:stream/promises';
import { constants, createBrotliCompress, createGzip } from 'node:zlib';
import { assetEncoding, contentAddressedAsset, precompressAsset, createNodeListener } from '#root/ts/remix/server.mjs';

let [command, project, ...args] = process.argv.slice(2);
let root = path.resolve(project);
// A build-start child receives an absolute snapshot path as its project.
process.env.REMIX_PROJECT ??= project;
if (command === 'dev' || command === 'build-start') {
	const compiledRoot = path.dirname(
		path.dirname(realpathSync(path.join(root, 'app/root.js')))
	);
	const temporary = path.join(compiledRoot, '.react-router');
	await mkdir(temporary, { recursive: true });
	const snapshot = await mkdtemp(path.join(temporary, `${command}-`));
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
if (command === 'start' && args.includes('--server')) {
	const { handleRequest, staticPaths, immutablePaths = [], brotliPaths = [] } = await import(
		pathToFileURL(path.join(root, 'server/handler.mjs')).href
	);
	const listener = createNodeListener(handleRequest);
	const files = new Set(staticPaths);
	const precompressed = new Set(brotliPaths);
	const immutable = new Set(immutablePaths);
	const types = new Map([
		['.js', 'text/javascript'], ['.css', 'text/css'],
		['.bin', 'application/octet-stream'], ['.protobuf', 'application/octet-stream'],
		['.glb', 'model/gltf-binary'], ['.geojson', 'application/geo+json'],
	]);
	createServer(async (request, response) => {
		const url = new URL(request.url, 'http://localhost');
		if (files.has(url.pathname)) {
			if (immutable.has(url.pathname))
				response.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
			const type = types.get(path.extname(url.pathname));
			if (type && immutable.has(url.pathname)) {
				response.setHeader('Vary', 'Accept-Encoding');
				const encoding = assetEncoding(request.headers['accept-encoding']);
				if (!encoding) {
					response.writeHead(406, { 'Cache-Control': 'no-store' });
					return response.end();
				}
				if (encoding !== 'identity' && !request.headers.range &&
					(request.method === 'GET' || request.method === 'HEAD')) {
					response.setHeader('Content-Type', type);
					response.setHeader('Content-Encoding', encoding);
					if (request.method === 'HEAD') return response.end();
					try {
						if (encoding === 'br' && precompressed.has(url.pathname)) {
							const file = path.join(root, 'server', 'br', url.pathname);
							await pipeline(createReadStream(file), response);
						} else {
							const encoder = encoding === 'br' ? createBrotliCompress({
								params: { [constants.BROTLI_PARAM_QUALITY]: 6 },
							}) : createGzip();
							const file = path.join(root, 'build', url.pathname);
							await pipeline(createReadStream(file), encoder, response);
						}
					} catch (error) {
						if (error.code !== 'ERR_STREAM_PREMATURE_CLOSE') console.error(error);
					}
					return;
				}
			}
			return serve(request, response, {
				public: path.join(root, 'build'),
				cleanUrls: false,
			});
		}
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
				: []),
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
		await cp(path.join(root, '.react-router-build/client'), output, {
			recursive: true,
		});
		const serverEntryIndex = args.indexOf('--server-entry');
		if (serverEntryIndex !== -1) {
			const { build } = await import('esbuild');
			await build({
				stdin: {
					contents: `import {createHandler} from ${JSON.stringify(path.join(root, args[serverEntryIndex + 1]))}; import * as build from ${JSON.stringify(path.join(root, '.react-router-build/server/index.js'))}; export const {handler, fetchPage} = createHandler(build);`,
					resolveDir: root,
					sourcefile: 'server-entry.mjs',
				},
				outfile: path.join(root, 'server_build/handler.mjs'),
				bundle: true,
				platform: 'node',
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
			const immutablePaths = [], brotliPaths = [];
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
					) {
						const pathname = '/' + relative;
						staticPaths.push(pathname);
						if (contentAddressedAsset(pathname, isPublic))
							immutablePaths.push(pathname);
					}
				}
			}
			await collect(output);
			// Keep encoded variants outside the public tree. Compress large
			// bundles once, sequentially to bound build memory.
			for (const pathname of immutablePaths) {
				if (!/\.(js|bin|protobuf)$/.test(pathname)) continue;
				const source = path.join(output, pathname);
				const { size } = await stat(source);
				if (!precompressAsset(pathname, size)) continue;
				// Reserve the slowest encoder for large, startup-critical scripts.
				const quality = pathname.endsWith('.js') && size >= 1024 * 1024 ? 11 : 10;
				const target = path.join(server, 'br', pathname);
				await mkdir(path.dirname(target), { recursive: true });
				await pipeline(
					createReadStream(source),
					createBrotliCompress({ params: { [constants.BROTLI_PARAM_QUALITY]: quality } }),
					createWriteStream(target)
				);
				brotliPaths.push(pathname);
			}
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
					contents: `import * as build from ${JSON.stringify(path.join(root, '.react-router-build/server/index.js'))};
import { createApp, createLambdaHandler } from ${JSON.stringify(path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs'))};
export { createNodeListener } from ${JSON.stringify(path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs'))};
export const staticPaths = ${JSON.stringify(staticPaths)};
export const brotliPaths = ${JSON.stringify(brotliPaths)};
export const immutablePaths = ${JSON.stringify(immutablePaths)};
export const handleRequest = createApp(build, ${JSON.stringify(prerendered)}, new URL('./prerendered/', import.meta.url));
export const handler = createLambdaHandler(handleRequest);`,
					resolveDir: root,
				},
				outfile: path.join(server, 'handler.mjs'),
				bundle: true,
				platform: 'node',
				target: 'node24',
				format: 'esm',
				define: { 'process.env.NODE_ENV': '"production"' },
				banner: {
					js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);',
				},
			});
		}
		await rm(path.join(output, '__spa-fallback.html'), { force: true });
		await rm(path.join(output, '.vite'), { recursive: true, force: true });
	});
}
