import type { Object3D } from 'three';
import { buildBureauLight } from './bureau-light.js';
import { buildHearth } from './hearth.js';
import { buildPanelLight } from './panel-light.js';
import { buildReadingLights } from './reading-lights.js';
import type { StudyAudio } from './room-audio.js';
import type { SceneWorkshop } from './scene-workshop.js';
import { hangSeasonalGallery } from './seasonal-gallery.js';

// The renderer and the visibility bake assemble exactly the same emitters.
// The baker keeps lamp housings separate from opaque fireplace masonry.
export async function buildStudyFittings(workshop:SceneWorkshop, targets:Object3D[],
	prints:Parameters<typeof hangSeasonalGallery>[2], sound:StudyAudio,
	yieldDuringLoad?:()=>Promise<void>, housings=workshop) {
	const hearth=buildHearth(workshop,targets);
	await yieldDuringLoad?.();
	hangSeasonalGallery(housings,targets,prints);
	buildPanelLight(housings,targets);
	await yieldDuringLoad?.();
	const lighting=buildReadingLights(housings,targets,sound);
	const bureauLight=buildBureauLight(housings,targets);
	return {hearth,lighting,bureauLight};
}
