/** @jest-environment jsdom */
import { expect, test } from '@jest/globals';

import {
	appendMesh,
	cube,
	cylinder,
	sphere,
	type OrbitCamera,
} from '#root/ts/3d/low_poly.js';
import {
	createSVGRenderer,
	renderSVGSnapshot,
	svgSnapshotPaths,
} from '#root/ts/3d/svg_scene.js';
import { point } from '#root/ts/math/cartesian.js';
import {
	perspective,
	type StyledFace3D,
	styledFace,
} from '#root/ts/math/wireframe_render.js';

const camera: OrbitCamera = {
	yaw: 0,
	pitch: 0,
	distance: 10,
	target: [0, 0, 0],
};
function quad(fill: string, depth: number): StyledFace3D {
	return styledFace(
		[
			point<3>(-2, -1, depth),
			point<3>(2, -1, depth),
			point<3>(2, 1, depth),
			point<3>(-2, 1, depth),
		],
		fill,
		0,
		true
	);
}

test('moving geometry keeps the static SVG paths intact and preserves front/back paint order', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	let width = 800,
		height = 600;
	Object.defineProperties(svg, {
		clientWidth: { get: () => width },
		clientHeight: { get: () => height },
	});
	document.body.append(svg);
	const renderer = createSVGRenderer(svg);
	renderer.setWorld([quad('green', 0)]);
	renderer.render(camera, [quad('red', 1)]);
	const lawn = svg.querySelector('path[fill="green"]')!;
	const outline = lawn.getAttribute('d');
	const observer = new MutationObserver(() => {
		/* Inspect queued records synchronously below. */
	});
	observer.observe(svg, { subtree: true, attributes: true });
	for (let i = 0; i < 20; i++) {
		const depth = i % 2 ? 1 : -1;
		renderer.render(camera, [quad('red', depth)]);
		const paths = [...svg.querySelectorAll('path:not([display="none"])')];
		expect(paths.map(path => path.getAttribute('fill'))).toEqual(
			depth > 0 ? ['green', 'red'] : ['red', 'green']
		);
		expect(svg.querySelector('path[fill="green"]')).toBe(lawn);
		expect(lawn.getAttribute('d')).toBe(outline);
	}
	expect(
		observer.takeRecords().filter(record => record.target === lawn)
	).toHaveLength(0);
	// Camera/theme changes must still invalidate static projections and paint.
	renderer.render({ ...camera, yaw: 0.5 }, []);
	expect(svg.querySelector('path[fill="green"]')?.getAttribute('d')).not.toBe(
		outline
	);
	expect(
		observer.takeRecords().filter(record => record.target === svg)
	).toHaveLength(0);
	width = 640;
	height = 480;
	renderer.render(camera, []);
	expect(svg.getAttribute('viewBox')).toBe('0 0 640 480');
	observer.disconnect();
	renderer.setWorld([quad('blue', 0)]);
	renderer.render(camera, []);
	expect(
		[...svg.querySelectorAll('path:not([display="none"])')].map(path =>
			path.getAttribute('fill')
		)
	).toEqual(['blue']);
	renderer.dispose();
	expect(svg.children).toHaveLength(0);
	svg.remove();
});

test('a fixed SVG viewport uses its own lens and clipping on each draw', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const renderer = createSVGRenderer(svg);
	renderer.setWorld([quad('blue', 0)]);
	const lens = perspective(400, 300, { focalScale: 1 });
	renderer.render(camera, [], lens);
	const path = svg.querySelector('path')!;
	expect(svg.getAttribute('viewBox')).toBe('0 0 400 300');
	const original = path.getAttribute('d');
	expect(original).toBeTruthy();
	renderer.render(camera, [], { ...lens, focalScale: 0.5 });
	expect(path.getAttribute('d')).not.toBe(original);
	renderer.render(camera, [], { ...lens, farPlane: 5 });
	expect(path.getAttribute('display')).toBe('none');
	renderer.render(camera, [], lens);
	expect(path.hasAttribute('display')).toBe(false);
	expect(path.getAttribute('d')).toBe(original);
	renderer.dispose();
});

test('adopts the serialized frame without replacing its groups or paths', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const host = document.createElementNS('http://www.w3.org/2000/svg', 'g');
	const world = [quad('green', 0)];
	const actors = [quad('red', 1)];
	const markup = renderSVGSnapshot(world, actors, camera, 800, 600);
	host.innerHTML = markup;
	svg.append(host);
	svg.setAttribute('viewBox', '0 0 800 600');
	Object.defineProperties(svg, {
		clientWidth: { value: 800 },
		clientHeight: { value: 600 },
	});
	const group = host.firstElementChild;
	const paths = [...host.querySelectorAll('path')];
	const observer = new MutationObserver(() => {
		/* Records are inspected synchronously below. */
	});
	observer.observe(host, {
		subtree: true,
		childList: true,
		attributes: true,
	});
	const renderer = createSVGRenderer(svg, host);
	renderer.setWorld(world);
	renderer.render(camera, actors);
	expect(host.firstElementChild).toBe(group);
	expect([...host.querySelectorAll('path')]).toEqual(paths);
	expect(host.innerHTML).toBe(markup);
	expect(
		observer.takeRecords().filter(record => record.type === 'childList')
	).toHaveLength(0);
	// Subsequent live geometry still updates adopted nodes.
	renderer.render(camera, [quad('blue', 1)]);
	expect(paths[1]!.getAttribute('fill')).toBe('blue');
	observer.disconnect();
	renderer.dispose(true);
	expect(host.firstElementChild).toBe(group);
	// A retained pool can contain hidden paths that the next frame needs again.
	paths[1]!.setAttribute('display', 'none');
	const restarted = createSVGRenderer(svg, host);
	restarted.setWorld(world);
	restarted.render(camera, actors);
	expect([...host.querySelectorAll('path')]).toEqual(paths);
	expect(paths[1]!.hasAttribute('display')).toBe(false);
	restarted.dispose();
	expect(host.children).toHaveLength(0);
});

test('snapshot serialization escapes paint attributes instead of accepting markup', () => {
	const fill = 'red"/><script>alert(1)</script><path fill="blue&';
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	svg.innerHTML = renderSVGSnapshot([quad(fill, 0)], [], camera, 800, 600);
	expect(svg.querySelector('script')).toBeNull();
	expect(svg.querySelectorAll('path')).toHaveLength(1);
	expect(svg.querySelector('path')!.getAttribute('fill')).toBe(fill);
});

test('orbit batching keeps overlapping opaque colors in camera order and honors clipping', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const renderer = createSVGRenderer(svg);
	const lens = perspective(400, 300);
	const colors = () =>
		[...svg.querySelectorAll('path')].map(path =>
			path.getAttribute('color')
		);
	renderer.setWorld([quad('#228844', 0), quad('#bb5533', 1)]);
	renderer.render({ ...camera, yaw: 0.1 }, [], lens);
	renderer.render(camera, [], lens);
	expect(colors()).toEqual(['#228844', '#bb5533']);
	renderer.render({ ...camera, yaw: Math.PI }, [], lens);
	expect(colors()).toEqual(['#bb5533', '#228844']);
	renderer.render(camera, [], { ...lens, farPlane: 5 });
	expect(colors()).toEqual([]);
	renderer.render(camera, [quad('blue', 2)], lens);
	expect(svg.querySelector('path[fill="blue"]')).toBeTruthy();
	renderer.render(camera, [], lens);
	expect(colors()).toEqual(['#228844', '#bb5533']);
	renderer.dispose();
});

test('opaque actors pass behind and in front of the world during camera motion', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const renderer = createSVGRenderer(svg);
	renderer.setWorld([quad('#284', 0)]);
	const lens = perspective(400, 300);
	renderer.render(camera, [], lens);
	const colors = () =>
		[...svg.querySelectorAll('path')].map(path =>
			path.getAttribute('color')
		);
	renderer.render({ ...camera, yaw: 0.1 }, [quad('#b53', -1)], lens);
	expect(colors()).toEqual(['#b53', '#284']);
	renderer.render(camera, [quad('#b53', 1)], lens);
	expect(colors()).toEqual(['#284', '#b53']);
	renderer.render(camera, [], lens);
	expect(colors()).toEqual(['#284']);
	renderer.dispose();
});

test('a fixed camera follows actors appearing and disappearing in an empty world', () => {
	const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
	const renderer = createSVGRenderer(svg);
	const lens = perspective(400, 300);
	renderer.render(camera, [], lens);
	renderer.render(camera, [quad('#abc', 0)], lens);
	expect(svg.querySelector('path[color="#abc"]')).toBeTruthy();
	renderer.render(camera, [], lens);
	expect(svg.querySelector('path')).toBeNull();
	renderer.render(camera, [quad('#def', 1)], lens);
	expect(svg.querySelector('path[color="#def"]')).toBeTruthy();
	renderer.dispose();
});

test.each([
	['curved shell', sphere(12, 8)],
	['thin cylinder', cylinder(12)],
	['intersecting boxes', cube],
] as const)(
	'camera motion preserves the projected faces of a %s with and without actors',
	(_name, geometry) => {
		const faces: StyledFace3D[] = [];
		appendMesh(faces, geometry, [0.72, 0.46, 0.29], {
			position: [0, 0, 0],
			scale: [1, 0.2, 0.87],
			roll: 0.41,
			yaw: 0.63,
		});
		appendMesh(faces, geometry, [0.23, 0.48, 0.76], {
			position: [0.3, 0, 0.2],
			scale: [0.5, 1, 0.2],
			roll: -0.57,
			yaw: 0.91,
		});
		const svg = document.createElementNS(
			'http://www.w3.org/2000/svg',
			'svg'
		);
		const renderer = createSVGRenderer(svg);
		renderer.setWorld(faces);
		const lens = perspective(320, 240, { nearPlane: 0.8 });
		renderer.render(camera, [], lens);
		for (const angle of [0.32, 1.7]) {
			const eye = { ...camera, yaw: angle, distance: 1.5, pitch: 0.27 };
			const actors = angle === 0.32 ? [] : [quad('#b53', 0.2)];
			renderer.render(eye, actors, lens);
			// Splitting and traversal match the shared snapshot renderer. Batching
			// can change subpath winding and paint nodes, but every polygon survives.
			function polygons(runs: [string, string][], scale: number) {
				return runs
					.flatMap(([paint, path]) =>
						path
							.split('M')
							.slice(1)
							.map(poly => {
								const vertices = [
									...poly.matchAll(/(-?[\d.]+),(-?[\d.]+)/g),
								].map(([, sx, sy]) =>
									[
										Math.round(Number(sx) * scale),
										Math.round(Number(sy) * scale),
									].join(',')
								);
								return paint + ' ' + vertices.sort().join(' ');
							})
					)
					.sort();
			}
			const reference = svgSnapshotPaths(faces, actors, eye, lens)
				.flat()
				.map(([d, fill]): [string, string] => [fill, d]);
			const actual = [...svg.querySelectorAll('path')].map(
				(path): [string, string] => [
					path.getAttribute('color')!,
					path.getAttribute('d')!,
				]
			);
			expect(polygons(actual, 1)).toEqual(polygons(reference, 100));
		}
		renderer.dispose();
	}
);
