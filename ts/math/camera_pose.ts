import { Point3D, point, sub, x, y, z } from '#root/ts/math/cartesian.js';
import { defaultUp } from '#root/ts/math/lookAt.js';
import * as Quaternion from '#root/ts/math/quaternion.js';
import {
	and_then,
	and_then_flatten,
	type Result,
} from '#root/ts/result/result.js';

export interface YawPitchPose {
	readonly position: Point3D;
	readonly yaw: number;
	readonly pitch: number;
	readonly verticalVelocity?: number;
}

const DEFAULT_FORWARD = point<3>(0, 0, 1);
const DEFAULT_RIGHT = point<3>(1, 0, 0);

export function orientationFromYawPitch(
	yaw: number,
	pitch: number
): Result<Quaternion.Quaternion, Error> {
	return and_then_flatten(
		Quaternion.fromAxisAngle(defaultUp, yaw),
		yawRotation =>
			and_then_flatten(
				Quaternion.rotateVector(yawRotation, DEFAULT_RIGHT),
				rightAxis =>
					and_then_flatten(
						Quaternion.fromAxisAngle(rightAxis, pitch),
						pitchRotation =>
							Quaternion.normalize(
								Quaternion.multiply(pitchRotation, yawRotation)
							)
					)
			)
	);
}

export function inverseOrientationFromYawPitch(
	yaw: number,
	pitch: number
): Result<Quaternion.Quaternion, Error> {
	return and_then_flatten(orientationFromYawPitch(yaw, pitch), orientation =>
		Quaternion.inverse(orientation)
	);
}

export function forwardFromYawPitch(
	yaw: number,
	pitch: number
): Result<Point3D, Error> {
	return and_then_flatten(orientationFromYawPitch(yaw, pitch), orientation =>
		Quaternion.rotateVector(orientation, DEFAULT_FORWARD)
	);
}

export function forwardFromPose(
	pose: Pick<YawPitchPose, 'yaw' | 'pitch'>
): Result<Point3D, Error> {
	return forwardFromYawPitch(pose.yaw, pose.pitch);
}

export function cameraSpacePointFromPose(
	point3d: Point3D,
	pose: YawPitchPose
): Result<Point3D, Error> {
	return and_then_flatten(
		inverseOrientationFromYawPitch(pose.yaw, pose.pitch),
		orientation =>
			Quaternion.rotateVector(
				orientation,
				sub<1, 3>(point3d, pose.position)
			)
	);
}

/** Compile the camera rotation once when projecting a whole scene. */
export function cameraSpaceTransformFromPose(
	pose: YawPitchPose
): Result<(world: Point3D, out?: Point3D) => Point3D, Error> {
	return cameraSpaceTransform(pose.position, pose.yaw, pose.pitch);
}

export function cameraSpaceTransform(
	position: Point3D,
	yaw: number,
	pitch: number
): Result<(world: Point3D, out?: Point3D) => Point3D, Error> {
	return and_then(inverseOrientationFromYawPitch(yaw, pitch), q => {
		const qx = Quaternion.x(q),
			qy = Quaternion.y(q),
			qz = Quaternion.z(q),
			qw = Quaternion.w(q);
		const xx = 1 - 2 * (qy * qy + qz * qz),
			xy = 2 * (qx * qy - qz * qw),
			xz = 2 * (qx * qz + qy * qw);
		const yx = 2 * (qx * qy + qz * qw),
			yy = 1 - 2 * (qx * qx + qz * qz),
			yz = 2 * (qy * qz - qx * qw);
		const zx = 2 * (qx * qz - qy * qw),
			zy = 2 * (qy * qz + qx * qw),
			zz = 1 - 2 * (qx * qx + qy * qy);
		return (world, out: Point3D = [[0], [0], [0]]) => {
			const dx = x(world) - x(position),
				dy = y(world) - y(position),
				dz = z(world) - z(position);
			out[0][0] = xx * dx + xy * dy + xz * dz;
			out[1][0] = yx * dx + yy * dy + yz * dz;
			out[2][0] = zx * dx + zy * dy + zz * dz;
			return out;
		};
	});
}
