import { LatheGeometry, Vector2 } from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

// In metres, with the foot of the dish on the supporting surface.
export const soapDish=new LatheGeometry([
	[0,0],[.045,0],[.047,.004],[.063,.009],[.073,.019],
	[.074,.021],[.072,.023],[.068,.022],[.058,.014],[.044,.010],[0,.010],
].map(([r,y])=>new Vector2(r,y)),40).scale(1,1,.72);
export const soapBar=new RoundedBoxGeometry(.088,.031,.054,3,.013).translate(0,.0255,0);
