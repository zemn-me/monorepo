import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

const source = dirname(
	resolve(process.env.JS_BINARY__EXECROOT!, process.argv[2]!)
);
const alias = {
	'@wasmdoom/lib': resolve(source, 'lib'),
	'#root/ts': resolve(
		process.env.JS_BINARY__EXECROOT!,
		process.env.BAZEL_BINDIR!,
		'ts'
	),
};
const worklet = await build({
	entryPoints: [resolve(source, 'web/src/music/music-worklet.ts')],
	alias,
	bundle: true,
	write: false,
	minify: true,
});
const workletURL =
	'data:text/javascript;base64,' +
	Buffer.from(worklet.outputFiles[0]!.contents).toString('base64');
const player = fileURLToPath(new URL('./player.js', import.meta.url));
const geometry = process.argv[3] === 'geometry';
const geometryModule = fileURLToPath(new URL('./geometry.js', import.meta.url));
const result = await build({
	stdin: {
		resolveDir: source,
		contents: `
import { play } from ${JSON.stringify(player)};
${geometry ? 'import { geometryScene } from ' + JSON.stringify(geometryModule) + ';' : ''}
import { createDoomAudio } from './web/src/doom-audio.ts';
import { createDoomSaver } from './web/src/doom-save.ts';
import { createEventDispatcher, EVENT } from './lib/wasmdoom-events.ts';
import { stageArgv } from './lib/wasmdoom-host.ts';

play({
	stageArgv,
	attach(engine, music) {
		const events = createEventDispatcher(engine);
		const audio = createDoomAudio(${JSON.stringify(workletURL)}, music);
		audio.register(events, engine);
		events.register(EVENT.ERROR, view => { throw new Error(new TextDecoder().decode(view)); });
		try {
			const saver = createDoomSaver({ namespace: document.getElementById('campaign').getAttribute('data-save-id') });
			saver.installAll(engine);
			saver.register(events, engine);
		} catch (error) { console.warn('Persistent saves unavailable', error); }
		return { ...audio, drain: events.drain };
	}
}${geometry ? ', geometryScene' : ''}).catch(error => { document.getElementById('status').textContent = String(error); });
`,
	},
	alias,
	bundle: true,
	write: false,
	minify: true,
	format: 'iife',
	platform: 'browser',
});
process.stdout.write(result.outputFiles[0]!.contents);
