import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import {
	createArenaScene,
	DEFAULT_POSE,
	renderScene,
} from '#root/project/me/zemn/app/experiments/arena/scene.js';
import { unwrap } from '#root/ts/result/result.js';

const bundle = await build({
	entryPoints: [fileURLToPath(new URL('./controls.js', import.meta.url))],
	bundle: true,
	write: false,
	format: 'iife',
	platform: 'browser',
	minify: true,
	legalComments: 'inline',
});
const paths = unwrap(renderScene(createArenaScene(), DEFAULT_POSE, 1200, 800))
	.map(
		line =>
			`<path d="M${line.x1} ${line.y1}L${line.x2} ${line.y2}" stroke-width="${line.width}" opacity="${line.opacity}"/>`
	)
	.join('\n');
const buttons = [
	['KeyA', 'Left'],
	['KeyW', 'Forward'],
	['KeyS', 'Back'],
	['KeyD', 'Right'],
	['Space', 'Jump'],
]
	.map(
		([key, label], index) =>
			`<g role="button" aria-label="${label}" tabindex="0" data-key="${key}" transform="translate(${index * 126 + 8} 487)"><rect width="120" height="84"/><text x="60" y="48" text-anchor="middle">${label}</text></g>`
	)
	.join('\n');

process.stdout.write(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 578" aria-labelledby="title" aria-describedby="info">
<title id="title">SVG Arena</title>
<desc id="info">Explore a wireframe arena. Move with WASD, sprint with Shift and jump with Space. Click for mouse look, drag to look, or use the arrow keys. Hold the controls below to move on a touchscreen.</desc>
<style>
:root { color: #1b525e; background: #fff; color-scheme: light dark; }
.paper { fill: #fff; }
@media (prefers-color-scheme: dark) { :root { color: #8ca6a2; background: #00130e; } .paper { fill: #00130e; } }
text { fill: currentColor; font: 16px system-ui, sans-serif; }
.heading { font: 30px Georgia,serif; }
#view, [role="button"] { touch-action: none; user-select: none; }
#view { cursor: crosshair; }
[role="button"] { cursor: pointer; }
[role="button"] rect { fill: transparent; stroke: currentColor; stroke-opacity: .3; }
[role="button"]:is(:hover,:focus-visible,:active) rect { fill: currentColor; fill-opacity: .12; stroke-opacity: 1; }
:focus-visible { outline: 2px solid currentColor; outline-offset: -3px; }
</style>
<rect width="640" height="578" class="paper"/>
<text class="heading" x="10" y="33">SVG Arena</text>
<g id="motion" display="none" role="button" tabindex="0" transform="translate(462 1)"><title>Hold the device at a comfortable angle to calibrate tilt look</title><rect width="169" height="43"/><text x="85" y="29" text-anchor="middle">Enable tilt</text></g>
<text x="10" y="60">WASD to move · Space to jump · Drag or use arrows to look</text>
<svg id="view" tabindex="0" aria-label="Arena viewport" x="8" y="70" width="624" height="408" viewBox="0 0 1200 800">
<rect width="1200" height="800" class="paper"/>
<g id="drawing" stroke="currentColor" stroke-linecap="round" fill="none">${paths}</g>
<path stroke="currentColor" opacity=".65" stroke-width="1.5" d="M585 400h30M600 385v30"/>
</svg>
${buttons}
<script><![CDATA[${bundle.outputFiles[0]!.text.replaceAll(']]>', ']]]]><![CDATA[>')}]]></script>
</svg>\n`);
