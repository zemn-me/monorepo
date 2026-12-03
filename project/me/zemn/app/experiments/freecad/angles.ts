export function wrapYaw(deg: number) {
	const angle = ((((deg + 180) % 360) + 360) % 360) - 180;
	return angle === -180 && deg > 0 ? 180 : angle;
}
