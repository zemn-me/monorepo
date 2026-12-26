import type { Material } from 'three';

export type ContactMaterial =
	| 'wood'
	| 'metal'
	| 'glass'
	| 'plaster'
	| 'fabric'
	| 'drapery'
	| 'leather'
	| 'paper'
	| 'stone'
	| 'solid';

export function soundsLike<M extends Material>(
	material: M,
	surface: ContactMaterial
): M {
	material.userData.contactMaterial = surface;
	return material;
}

export function contactMaterial(material: Material): ContactMaterial {
	return material.userData.contactMaterial ?? 'solid';
}
