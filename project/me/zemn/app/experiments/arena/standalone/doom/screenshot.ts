const svg = 'http://www.w3.org/2000/svg';

async function embeddedImage(url: string) {
	const blob = await (await fetch(url)).blob();
	return new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(String(reader.result));
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});
}

async function screenshot(viewport: SVGSVGElement) {
	// Freeze the displayed frame before the player reuses its hidden bank.
	const frame = viewport.cloneNode(true) as SVGSVGElement;
	for (const node of frame.querySelectorAll<SVGElement>(
		'[visibility="hidden"], [style]'
	)) {
		if (
			node.getAttribute('visibility') === 'hidden' ||
			node.style.display === 'none'
		)
			node.remove();
	}
	const defs = document.createElementNS(svg, 'defs');
	frame.prepend(defs);
	const sources = new Map<string, { id: string; ready: Promise<void> }>();
	for (const image of frame.querySelectorAll('image')) {
		const url = image.getAttribute('href')!;
		let source = sources.get(url);
		if (!source) {
			const asset = image.cloneNode(false) as SVGImageElement;
			asset.removeAttribute('x');
			asset.removeAttribute('y');
			asset.id = 'capture-image-' + sources.size;
			defs.append(asset);
			source = {
				id: asset.id,
				ready: embeddedImage(url).then(data =>
					asset.setAttribute('href', data)
				),
			};
			sources.set(url, source);
		}
		const use = document.createElementNS(svg, 'use');
		use.setAttribute('href', '#' + source.id);
		use.setAttribute('x', image.getAttribute('x') ?? '0');
		use.setAttribute('y', image.getAttribute('y') ?? '0');
		image.replaceWith(use);
	}
	await Promise.all([...sources.values()].map(source => source.ready));
	const blob = new Blob([new XMLSerializer().serializeToString(frame)], {
		type: 'image/svg+xml',
	});
	const url = URL.createObjectURL(blob);
	try {
		const image = new Image();
		image.src = url;
		await image.decode();
		// SVG renders the captured scene. The offscreen surface encodes its pixels as PNG.
		const output = new OffscreenCanvas(
			image.naturalWidth,
			image.naturalHeight
		);
		const context = output.getContext('2d');
		if (!context) throw new Error('Screenshot encoding is unavailable.');
		context.drawImage(image, 0, 0);
		return await output.convertToBlob({ type: 'image/png' });
	} finally {
		URL.revokeObjectURL(url);
	}
}

export function bindScreenshot(button: Element, viewport: SVGSVGElement) {
	let saving = false;
	async function save() {
		if (saving) return;
		saving = true;
		try {
			const png = await screenshot(viewport);
			const link = document.createElementNS(
				'http://www.w3.org/1999/xhtml',
				'a'
			) as HTMLAnchorElement;
			link.download =
				'doom-' +
				new Date().toISOString().replace(/[:.]/g, '-') +
				'.png';
			link.href = URL.createObjectURL(png);
			link.click();
			const url = link.href;
			setTimeout(() => URL.revokeObjectURL(url), 60000);
		} catch (error) {
			document.getElementById('status')!.textContent = String(error);
		} finally {
			saving = false;
		}
	}
	button.addEventListener('click', save);
	button.addEventListener('keydown', event => {
		const key = event as KeyboardEvent;
		if (key.key === 'Enter' || key.key === ' ') {
			key.preventDefault();
			key.stopPropagation();
			if (!key.repeat) void save();
		}
	});
	button.removeAttribute('visibility');
}
