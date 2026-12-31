import { existsSync, readFileSync, realpathSync } from 'node:fs';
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

function typedModules() {
	const manifest = process.env.REMIX_TYPED_MODULES;
	if (!manifest)
		throw new Error('Missing production TypeScript module manifest');
	const { project, modules, sources, directory } = JSON.parse(
		readFileSync(manifest, 'utf8')
	);
	const annotated = new Set(sources);
	const root = resolve(manifest, '..', directory, 'modules');
	const rootModule = project + '/app/root.js';
	if (!annotated.has(rootModule))
		throw new Error('Missing typed root module for ' + project);
	let app;
	let loadedRoot = false;
	return {
		name: 'typed-remix',
		apply: 'build',
		enforce: 'pre',
		configResolved(config) {
			app = resolve(config.root, 'app') + '/';
		},
		load(id) {
			// React Router reads route chunks through query-suffixed module IDs.
			id = id.split(
				/\?(?:route-chunk=|__react-router-build-client-route)/,
				1
			)[0];
			if (!id.endsWith('.js')) return;
			const path = id.startsWith(app)
				? project + '/app/' + id.slice(app.length)
				: relative(workspace, id);
			if (path === rootModule) loadedRoot = true;
			if (!annotated.has(path)) return;
			const optimized = Object.hasOwn(modules, path);
			const read = name =>
				optimized
					? modules[name]
					: readFileSync(resolve(root, name), 'utf8');
			const map = JSON.parse(read(path + '.map'));
			const base = resolve(workspace, dirname(path));
			map.sources = map.sources.map(source => resolve(base, source));
			return { code: read(path), map };
		},
		generateBundle() {
			if (!loadedRoot)
				this.error('Vite did not load the typed root for ' + project);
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
