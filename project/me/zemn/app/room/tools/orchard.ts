// Convert the pinned orchard specimen to same-origin web assets at build time.
// Browsers download a mesh and its images without starting a transcoding worker.
import * as fs from 'node:fs';
import * as path from 'node:path';
import { createRequire } from 'node:module';
import sharp from 'sharp';

// Only the fields used by the transform are described here. All other glTF
// properties pass through unchanged, including quantization and wind weights.
interface Range { byteOffset: number; byteLength: number }
interface BufferView extends Range {
	extensions: { EXT_meshopt_compression: Range };
}
interface Model {
	materials: { normalTexture?: unknown; pbrMetallicRoughness: { metallicRoughnessTexture?: unknown; baseColorTexture: { index: number } } }[];
	textures: { sampler: number; source?: number; extensions?: { KHR_texture_basisu: { source: number } } }[];
	images: { name?: string; bufferView?: number; uri?: string }[];
	extensionsRequired: string[];
	extensionsUsed: string[];
	accessors: { bufferView: number }[];
	bufferViews: BufferView[];
	buffers: { byteLength: number }[];
}
interface Ktx {
	startTranscoding(): boolean;
	getImageTranscodedSizeInBytes(level: number, layer: number, face: number, format: number): number;
	transcodeImage(bytes: Uint8Array, level: number, layer: number, face: number, format: number,
		flags: number, firstChannel: number, secondChannel: number): boolean;
	getWidth(): number;
	getHeight(): number;
	close(): void;
	delete(): void;
}
type LoadBasis = (options: {wasmBinary: Uint8Array}) => Promise<{
	initializeBasis(): void;
	KTX2File: new (bytes: Uint8Array) => Ktx;
}>;

async function generate(input: string, library: string, wasm: string, out: string) {
	const source = fs.readFileSync(input);
	const jsonSize = source.readUInt32LE(12);
	const model: Model = JSON.parse(source.toString('utf8', 20, 20 + jsonSize));
	const binary = source.subarray(28 + jsonSize);
	const loadBasis = createRequire(library)(library) as LoadBasis;
	const basis = await loadBasis({ wasmBinary: fs.readFileSync(wasm) });
	basis.initializeBasis();
	const images: Model['images'] = [];
	const textures: Model['textures'] = [];
	const converted = new Map<number, number>();
	for (const material of model.materials) {
		delete material.normalTexture;
		delete material.pbrMetallicRoughness.metallicRoughnessTexture;
		const albedo = material.pbrMetallicRoughness.baseColorTexture;
		const index = albedo.index;
		if (!converted.has(index)) {
			const old = model.textures[index]!;
			const image = model.images[old.extensions!.KHR_texture_basisu.source]!;
			const view = model.bufferViews[image.bufferView!]!;
			const ktx = new basis.KTX2File(binary.subarray(view.byteOffset, view.byteOffset + view.byteLength));
			try {
				const pixels = Buffer.alloc(ktx.getImageTranscodedSizeInBytes(0, 0, 0, 13));
				if (!ktx.startTranscoding() || !ktx.transcodeImage(pixels, 0, 0, 0, 13, 0, -1, -1))
					throw Error('Cannot decode ' + image.name);
				if (!image.name || !/^[a-z0-9_-]+$/.test(image.name)) throw Error('Invalid specimen image name');
				const filename = image.name.replaceAll('-', '_') + '.webp';
				await sharp(pixels, { raw: { width: ktx.getWidth(), height: ktx.getHeight(), channels: 4 } })
					.webp({ quality: 89 }).toFile(path.join(out, filename));
				converted.set(index, textures.length);
				textures.push({ sampler: old.sampler, source: images.length });
				images.push({ uri: filename });
			} finally {
				ktx.close();
				ktx.delete();
			}
		}
		albedo.index = converted.get(index)!;
	}
	model.textures = textures;
	model.images = images;
	for (const key of ['extensionsRequired', 'extensionsUsed'] as const)
		model[key] = model[key].filter(name => name !== 'KHR_texture_basisu');
	// Only accessors now reference buffer views. Repack their compressed byte ranges.
	const views: BufferView[] = [], indices = new Map<number, number>(), pieces: Buffer[] = [];
	let offset = 0;
	for (const accessor of model.accessors) {
		const old = accessor.bufferView;
		if (!indices.has(old)) {
			const view = model.bufferViews[old]!;
			const packed = view.extensions.EXT_meshopt_compression;
			const end = packed.byteOffset + packed.byteLength;
			const bytes = binary.subarray(packed.byteOffset, end);
			indices.set(old, views.length);
			views.push(view);
			packed.byteOffset = offset;
			const padding = (4 - bytes.length % 4) % 4;
			pieces.push(bytes, Buffer.alloc(padding));
			offset += bytes.length + padding;
		}
		accessor.bufferView = indices.get(old)!;
	}
	model.bufferViews = views;
	model.buffers[0]!.byteLength = offset;
	const json = Buffer.from(JSON.stringify(model));
	const length = (json.length + 3) & ~3;
	const header = Buffer.alloc(20);
	header.write('glTF'); header.writeUInt32LE(2, 4); header.writeUInt32LE(28 + length + offset, 8);
	header.writeUInt32LE(length, 12); header.write('JSON', 16);
	const binHeader = Buffer.alloc(8);
	binHeader.writeUInt32LE(offset); binHeader.write('BIN', 4);
	fs.writeFileSync(path.join(out, path.basename(input).replace(/-v\d+\.glb$/,'.glb')), Buffer.concat([
		header, json, Buffer.alloc(length - json.length, 32), binHeader, ...pieces,
	]));
}

const [input, library, wasm, out] = process.argv.slice(2);
if (!input || !library || !wasm || !out) throw new Error('Expected model, decoder, WebAssembly and output directory');
await generate(input, library, wasm, out);
