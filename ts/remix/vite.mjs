import { execFile } from 'node:child_process';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { availableParallelism, tmpdir } from 'node:os';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { reactRouter } from '@react-router/dev/vite';
import { defineConfig } from 'vite';

const workspace = fileURLToPath(new URL('../../', import.meta.url));
// Only explicitly public variables are embedded in browser bundles.
const publicEnvironment = Object.fromEntries(
	[
		'PUBLIC_ZEMN_ME_API_BASE',
		'PUBLIC_ZEMN_TEST_OIDC_ISSUER',
		'PUBLIC_ZEMN_TEST_OIDC_CLIENT_ID',
		'PUBLIC_ZEMN_TEST_OIDC_NAME',
	].map(key => [
		`process.env.${key}`,
		JSON.stringify(process.env[key]) ?? 'undefined',
	])
);

// This hook runs after route splitting and linking, before content hashing.
// Vite composes the returned map with the linked modules' TypeScript maps.
async function optimizeChunk(code, properties) {
	const dir = await mkdtemp(resolve(tmpdir(), 'remix-closure-'));
	try {
		const output = await new Promise((accept, reject) => {
			const child = execFile(
				process.env.REMIX_ADAPTER,
				['chunk', process.env.REMIX_COMPILER, dir],
				{ maxBuffer: 256 * 1024 * 1024 },
				(error, stdout) => (error ? reject(error) : accept(stdout))
			);
			child.stdin.on('error', reject);
			child.stdin.end(
				JSON.stringify({ code, properties: [...properties] })
			);
		});
		return JSON.parse(output);
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
}

function* nodes(ast) {
	const pending = [ast];
	while (pending.length) {
		const node = pending.pop();
		yield node;
		for (const child of Object.values(node)) {
			if (Array.isArray(child)) {
				for (const item of child) if (item?.type) pending.push(item);
			} else if (child?.type) pending.push(child);
		}
	}
}

// React Router, JSX and the bundler introduce runtime property names after
// type checking. Protect their contracts as well as the TS public surface.
function runtimeProperties(ast, properties, privateNames) {
	for (const node of nodes(ast)) {
		const key = node.type === 'MemberExpression' ? node.property : node.key;
		// Only a class declaration and this.field can be evidence of an
		// internal access. Never undo an extern collected from another use.
		const internal =
			node.type === 'PropertyDefinition' ||
			node.type === 'MethodDefinition' ||
			node.object?.type === 'ThisExpression';
		if (
			key?.type === 'Identifier' &&
			!node.computed &&
			!(internal && privateNames.has(key.name))
		)
			properties.add(key.name);
		if (typeof node.value === 'string' && privateNames.has(node.value))
			properties.add(node.value);
		if (typeof key?.value === 'string') properties.add(key.value);
	}
}

function typedModules(worker = false) {
	const manifest = process.env.REMIX_TYPED_MODULES;
	if (!manifest)
		throw new Error('Missing production TypeScript module manifest');
	const project = process.env.REMIX_PROJECT;
	const { modules, properties, privateNames } = JSON.parse(
		readFileSync(manifest, 'utf8')
	);
	const annotated = new Set(Object.values(modules));
	const linked = new Set();
	const nativeDependencies = new Set();
	const root = resolve(manifest, '..', 'modules');
	const rootModule = project + '/app/root.js';
	if (!worker && !annotated.has(rootModule))
		throw new Error('Missing typed root module for ' + project);
	let app;
	let clientOutput;
	const roots = new Set();
	const optimized = new Set();
	const workers = Array.from(
		{ length: Math.min(4, availableParallelism()) },
		() => Promise.resolve()
	);
	return {
		name: 'typed-remix',
		apply: 'build',
		enforce: 'pre',
		configResolved(config) {
			app = resolve(config.root, 'app') + '/';
			clientOutput = resolve(
				config.root,
				config.environments.client.build.outDir
			);
		},
		load(id) {
			const original = id;
			// React Router reads route chunks through query-suffixed module IDs.
			id = id.split(
				/\?(?:route-chunk=|__react-router-build-client-route)/,
				1
			)[0];
			if (!id.endsWith('.js')) return;
			const path = id.startsWith(app)
				? project + '/app/' + id.slice(app.length)
				: relative(workspace, id);

			if (!annotated.has(path)) return;
			linked.add(original);
			if (path === rootModule) roots.add(original);
			const read = name => readFileSync(resolve(root, name), 'utf8');
			const map = JSON.parse(read(path + '.map'));
			const base = resolve(workspace, dirname(path));
			map.sources = map.sources.map(source => resolve(base, source));
			return { code: read(path), map };
		},
		moduleParsed({ id, code }) {
			// Preserve native private elements that Closure cannot parse.
			// Only inspect likely candidates, avoiding matches in CSS and docs.
			if (
				!id.includes('/node_modules/') ||
				!code?.includes('class') ||
				!code.includes('#')
			)
				return;
			for (const node of nodes(this.parse(code))) {
				if (node.type !== 'PrivateIdentifier') continue;
				nativeDependencies.add(id);
				break;
			}
		},
		outputOptions(options) {
			// Preserve JSDoc until Closure has consumed the typed declarations.
			return {
				...options,
				// Worker bundle.generate has no output directory by default.
				// Its maps ship beside client chunks and need the same base.
				...(worker ? { dir: clientOutput } : {}),
				comments: { legal: true, annotation: false, jsdoc: true },
				// Entry-aware group names can repeat dozens of route names
				// in every import. The content hash already distinguishes them.
				chunkFileNames(chunk) {
					const pattern =
						typeof options.chunkFileNames === 'function'
							? options.chunkFileNames(chunk)
							: options.chunkFileNames;
					return chunk.name.startsWith('vendor~')
						? pattern.replace('[name]', 'vendor')
						: pattern;
				},
				codeSplitting: {
					groups: [
						{
							name: 'vendor',
							test: id => nativeDependencies.has(id),
							entriesAware: true,
						},
					],
				},
			};
		},
		renderChunk(code, chunk) {
			// Leave framework-only and vendor-only chunks to Vite.
			const modules = chunk.moduleIds.filter(
				id =>
					linked.has(id) ||
					((id.startsWith(app) || id.startsWith(workspace)) &&
						!id.includes('/node_modules/') &&
						!id.startsWith('\0'))
			);
			if (!modules.length) return;
			// Bound concurrent compilers, including during large multi-route builds.
			const result = workers.shift().then(async () => {
				const reserved = new Set(properties);
				// A vendor or generated module could use the same name on
				// an unrelated object. Require a wholly typed chunk to rename it.
				const internal = chunk.moduleIds.every(id => linked.has(id))
					? new Set(privateNames)
					: new Set();
				runtimeProperties(this.parse(code), reserved, internal);
				const output = await optimizeChunk(code, reserved);
				for (const id of modules) optimized.add(id);
				return output;
			});
			workers.push(result);
			return result;
		},
		generateBundle(_, bundle) {
			if (!worker && ![...roots].some(id => optimized.has(id)))
				this.error('Closure did not compile the root for ' + project);
			for (const chunk of Object.values(bundle)) {
				if (chunk.type !== 'chunk') continue;
				if (
					worker &&
					chunk.isEntry &&
					!chunk.moduleIds.some(id => optimized.has(id))
				)
					this.error(
						'Closure did not compile worker ' + chunk.fileName
					);
				for (const id of chunk.moduleIds) {
					if (linked.has(id) && !optimized.has(id))
						this.error('Uncompiled TypeScript module: ' + id);
				}
			}
		},
	};
}

// Keep entry names for diagnostics. Shared chunk names are repeated in
// imports and the route manifest, where Vite's hash already identifies them.
function shortChunkNames() {
	return {
		name: 'short-shared-chunk-names',
		apply: 'build',
		outputOptions(options) {
			const { chunkFileNames } = options;
			if (!chunkFileNames) return;
			return {
				...options,
				chunkFileNames(chunk) {
					const pattern =
						typeof chunkFileNames === 'function'
							? chunkFileNames(chunk)
							: chunkFileNames;
					return chunk.isEntry || chunk.isDynamicEntry
						? pattern
						: pattern.replace('[name]-[hash]', '[hash]');
				},
			};
		},
	};
}

export default defineConfig(({ command }) => ({
	// Vite builds each worker in a separate client environment.
	worker:
		command === 'build'
			? { format: 'es', plugins: () => [typedModules(true)] }
			: undefined,
	plugins: [
		shortChunkNames(),
		command === 'build' && typedModules(),
		{
			name: 'bazel-npm-resolution',
			apply: 'build',
			enforce: 'pre',
			async resolveId(source, importer, options) {
				const resolved = await this.resolve(source, importer, {
					...options,
					skipSelf: true,
				});
				if (
					!resolved ||
					resolved.external ||
					!resolved.id.includes('/node_modules/') ||
					resolved.id.startsWith('\0')
				)
					return resolved;
				const [file, query] = resolved.id.split('?');
				if (!existsSync(file)) return resolved;
				return {
					...resolved,
					id: realpathSync(file) + (query ? `?${query}` : ''),
				};
			},
		},
		reactRouter(),
	],
	resolve: {
		// Keep route IDs in the sandbox; npm dependencies still use their real package scopes.
		preserveSymlinks: command === 'build',
		alias: {
			// Resolve local imports from the site directory. The Vite
			// config can live in a separate Bazel tool or snapshot tree.
			...(process.env.REMIX_PROJECT && {
				['#root/' + process.env.REMIX_PROJECT + '/app']: resolve('app'),
			}),
			// A trailing slash produces // in module IDs and duplicates
			// files that are also imported through relative paths.
			'#root': resolve(workspace),
		},
		// Route modules and shared code can resolve through different Bazel roots.
		// Context providers and consumers must still share one package instance.
		dedupe: ['react', 'react-dom', 'react-router', '@tanstack/react-query'],
	},
	// Concurrent integration services can share Bazel inputs but not optimizer output.
	cacheDir: `.react-router/vite-${process.pid}`,
	// These static routes are browser-safe. Discover their shared dependencies before hydration.
	optimizeDeps: {
		entries: ['app/root.js', 'app/**/page.js', 'app/**/layout.js'],
	},
	define: publicEnvironment,
	server: {
		host: 'localhost',
		fs: { allow: [workspace, process.cwd()] },
		// Bazel runfiles contain symlinks back to the workspace, not editable inputs.
		watch: {
			ignored: [
				'**/*.runfiles{,/**}',
				'**/.react-router/**',
				'**/build/**',
			],
		},
	},
}));
