'use client';

import {
	type PointerEvent as ReactPointerEvent,
	useEffect,
	useMemo,
	useRef,
	useState,
} from 'react';

import {
	createArenaScene,
	DEFAULT_POSE,
	EYE_HEIGHT,
	forwardFromPose,
	type PlayerPose,
	type RenderedSegment,
	renderScene,
	stepPlayer,
} from '#root/project/me/zemn/app/experiments/arena/scene.js';
import { NumericSlideRule } from '#root/project/me/zemn/app/experiments/slide_rule/numeric_slide_rule.js';
import study from '#root/project/me/zemn/app/experiments/study.module.css';
import style from '#root/project/me/zemn/app/experiments/wireframe.module.css';
import { is_err, unwrap, unwrap_err } from '#root/ts/result/result.js';

const scene = createArenaScene();
const LOOK_SENSITIVITY = 0.0025;
const MAX_PITCH_DEGREES = 81;
const PITCH_LIMIT = (MAX_PITCH_DEGREES * Math.PI) / 180;
const SVG_WIDTH = 1200;
const SVG_HEIGHT = 800;
const MOTION_YAW_SENSITIVITY = Math.PI / 180;
const MOTION_PITCH_SENSITIVITY = Math.PI / 270;

interface MotionBaseline {
	beta: number;
	gamma: number;
	yaw: number;
	pitch: number;
}

interface KeyState {
	KeyW: boolean;
	KeyA: boolean;
	KeyS: boolean;
	KeyD: boolean;
	Space: boolean;
	ShiftLeft: boolean;
	ShiftRight: boolean;
}

function initialKeys(): KeyState {
	return {
		KeyW: false,
		KeyA: false,
		KeyS: false,
		KeyD: false,
		Space: false,
		ShiftLeft: false,
		ShiftRight: false,
	};
}

function clampPitch(pitch: number): number {
	return Math.max(-PITCH_LIMIT, Math.min(PITCH_LIMIT, pitch));
}

function wrapRadians(angle: number): number {
	return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function normalizeDegrees(angle: number): number {
	return ((angle + 540) % 360) - 180;
}

function movementFromKeys(keys: KeyState) {
	return {
		forward: Number(keys.KeyW) - Number(keys.KeyS),
		strafe: Number(keys.KeyD) - Number(keys.KeyA),
		sprint: keys.ShiftLeft || keys.ShiftRight,
		jump: false,
	};
}

export function ArenaClient() {
	const viewportRef = useRef<SVGSVGElement | null>(null);
	const frameRef = useRef<number | null>(null);
	const poseRef = useRef<PlayerPose>(DEFAULT_POSE);
	const keysRef = useRef<KeyState>(initialKeys());
	const jumpRequestedRef = useRef(false);
	const draggingPointerIdRef = useRef<number | null>(null);
	const lastDragPositionRef = useRef<{ x: number; y: number } | null>(null);
	const lastAnimationTimeRef = useRef<number | null>(null);
	const motionBaselineRef = useRef<MotionBaseline | null>(null);

	const [locked, setLocked] = useState(false);
	const [pose, setPose] = useState<PlayerPose>(DEFAULT_POSE);
	const [motionAvailable, setMotionAvailable] = useState(false);
	const [motionEnabled, setMotionEnabled] = useState(false);

	useEffect(() => {
		const supportsMotion = typeof DeviceOrientationEvent !== 'undefined';
		setMotionAvailable(supportsMotion);

		function onPointerLockChange() {
			setLocked(document.pointerLockElement === viewportRef.current);
		}

		function onKeyDown(event: KeyboardEvent) {
			if (
				event.target instanceof HTMLElement &&
				event.target.closest('button, input, summary')
			)
				return;
			if (event.code in keysRef.current) {
				keysRef.current = {
					...keysRef.current,
					[event.code]: true,
				};
				if (event.code === 'Space' && !event.repeat) {
					jumpRequestedRef.current = true;
				}
				event.preventDefault();
			}
		}

		function onKeyUp(event: KeyboardEvent) {
			if (event.code in keysRef.current) {
				keysRef.current = {
					...keysRef.current,
					[event.code]: false,
				};
			}
		}

		function onMouseMove(event: MouseEvent) {
			if (document.pointerLockElement !== viewportRef.current) {
				return;
			}

			const next = {
				...poseRef.current,
				yaw: poseRef.current.yaw + event.movementX * LOOK_SENSITIVITY,
				pitch: clampPitch(
					poseRef.current.pitch + event.movementY * LOOK_SENSITIVITY
				),
			};

			poseRef.current = next;
			setPose(next);
		}

		function onDeviceOrientation(event: DeviceOrientationEvent) {
			if (!motionEnabled || locked) {
				return;
			}

			const beta = event.beta;
			const gamma = event.gamma;

			if (beta == null || gamma == null) {
				return;
			}

			const baseline = motionBaselineRef.current ?? {
				beta,
				gamma,
				yaw: poseRef.current.yaw,
				pitch: poseRef.current.pitch,
			};
			motionBaselineRef.current = baseline;

			const yawDelta =
				normalizeDegrees(gamma - baseline.gamma) *
				MOTION_YAW_SENSITIVITY;
			const pitchDelta =
				normalizeDegrees(beta - baseline.beta) *
				MOTION_PITCH_SENSITIVITY;
			const next = {
				...poseRef.current,
				yaw: wrapRadians(baseline.yaw + yawDelta),
				pitch: clampPitch(baseline.pitch - pitchDelta),
			};

			poseRef.current = next;
			setPose(next);
		}

		function animate(timestamp: number) {
			const previous = lastAnimationTimeRef.current ?? timestamp;
			lastAnimationTimeRef.current = timestamp;
			const deltaSeconds = Math.min((timestamp - previous) / 1000, 0.05);
			const input = {
				...movementFromKeys(keysRef.current),
				jump: jumpRequestedRef.current,
			};
			jumpRequestedRef.current = false;

			if (
				input.forward !== 0 ||
				input.strafe !== 0 ||
				input.jump ||
				poseRef.current.position[1]![0]! > EYE_HEIGHT ||
				poseRef.current.verticalVelocity !== 0
			) {
				const next = stepPlayer(poseRef.current, input, deltaSeconds);
				poseRef.current = next;
				setPose(next);
			}

			frameRef.current = window.requestAnimationFrame(animate);
		}

		document.addEventListener('pointerlockchange', onPointerLockChange);
		window.addEventListener('keydown', onKeyDown);
		window.addEventListener('keyup', onKeyUp);
		window.addEventListener('mousemove', onMouseMove);
		window.addEventListener('deviceorientation', onDeviceOrientation);
		frameRef.current = window.requestAnimationFrame(animate);

		return () => {
			document.removeEventListener(
				'pointerlockchange',
				onPointerLockChange
			);
			window.removeEventListener('keydown', onKeyDown);
			window.removeEventListener('keyup', onKeyUp);
			window.removeEventListener('mousemove', onMouseMove);
			window.removeEventListener(
				'deviceorientation',
				onDeviceOrientation
			);
			if (frameRef.current != null) {
				window.cancelAnimationFrame(frameRef.current);
			}
		};
	}, [locked, motionEnabled]);

	function lockPointer() {
		void viewportRef.current?.requestPointerLock();
		viewportRef.current?.focus();
	}

	async function enableMotionLook() {
		if (typeof DeviceOrientationEvent === 'undefined') {
			return;
		}

		const eventType =
			DeviceOrientationEvent as typeof DeviceOrientationEvent & {
				requestPermission?: () => Promise<'granted' | 'denied'>;
			};
		if (typeof eventType.requestPermission === 'function') {
			const permission = await eventType.requestPermission();
			if (permission !== 'granted') {
				return;
			}
		}

		motionBaselineRef.current = null;
		setMotionEnabled(true);
	}

	function handlePointerDown(event: ReactPointerEvent<SVGSVGElement>) {
		viewportRef.current?.focus();

		if (event.pointerType === 'mouse') {
			lockPointer();
			return;
		}

		draggingPointerIdRef.current = event.pointerId;
		lastDragPositionRef.current = {
			x: event.clientX,
			y: event.clientY,
		};
		event.currentTarget.setPointerCapture(event.pointerId);
	}

	function handlePointerMove(event: ReactPointerEvent<SVGSVGElement>) {
		if (
			draggingPointerIdRef.current !== event.pointerId ||
			locked ||
			motionEnabled
		) {
			return;
		}
		const last = lastDragPositionRef.current;
		if (last == null) {
			lastDragPositionRef.current = {
				x: event.clientX,
				y: event.clientY,
			};
			return;
		}
		const deltaX = event.clientX - last.x;
		const deltaY = event.clientY - last.y;
		lastDragPositionRef.current = {
			x: event.clientX,
			y: event.clientY,
		};

		const next = {
			...poseRef.current,
			yaw: poseRef.current.yaw + deltaX * LOOK_SENSITIVITY * 1.4,
			pitch: clampPitch(
				poseRef.current.pitch + deltaY * LOOK_SENSITIVITY * 1.4
			),
		};
		poseRef.current = next;
		setPose(next);
	}

	function handlePointerUp(event: ReactPointerEvent<SVGSVGElement>) {
		if (draggingPointerIdRef.current === event.pointerId) {
			draggingPointerIdRef.current = null;
			lastDragPositionRef.current = null;
		}
	}

	const { setYaw, setPitch } = useMemo(() => {
		function setAngle(axis: 'yaw' | 'pitch', degrees: number) {
			motionBaselineRef.current = null;
			const next = {
				...poseRef.current,
				[axis]: (degrees * Math.PI) / 180,
			};
			poseRef.current = next;
			setPose(next);
		}
		return {
			setYaw: (degrees: number) => setAngle('yaw', degrees),
			setPitch: (degrees: number) => setAngle('pitch', degrees),
		};
	}, []);

	const segmentsResult = renderScene(scene, pose, SVG_WIDTH, SVG_HEIGHT);
	const forwardResult = forwardFromPose(pose);
	const renderError = is_err(segmentsResult)
		? unwrap_err(segmentsResult)
		: is_err(forwardResult)
			? unwrap_err(forwardResult)
			: null;
	const segments: RenderedSegment[] = is_err(segmentsResult)
		? []
		: unwrap(segmentsResult);
	const forward = is_err(forwardResult) ? null : unwrap(forwardResult);

	return (
		<article className={study.page}>
			<h1>SVG Arena</h1>
			<svg
				aria-label="Wireframe arena viewport"
				className={style.viewport}
				data-testid="arena-svg"
				onPointerDown={handlePointerDown}
				onPointerMove={handlePointerMove}
				onPointerUp={handlePointerUp}
				onPointerCancel={handlePointerUp}
				ref={viewportRef}
				tabIndex={0}
				viewBox={`0 0 ${SVG_WIDTH} ${SVG_HEIGHT}`}
			>
				{segments.map((segment, index) => (
					<line
						key={`${index}:${segment.depth.toFixed(3)}`}
						opacity={segment.opacity}
						stroke={segment.stroke}
						strokeLinecap="round"
						strokeWidth={segment.width}
						x1={segment.x1}
						x2={segment.x2}
						y1={segment.y1}
						y2={segment.y2}
					/>
				))}
				<line
					className={style.crosshair}
					x1={585}
					x2={615}
					y1={400}
					y2={400}
				/>
				<line
					className={style.crosshair}
					x1={600}
					x2={600}
					y1={385}
					y2={415}
				/>
			</svg>
			<NumericSlideRule
				label="Yaw"
				value={Math.round((wrapRadians(pose.yaw) * 180) / Math.PI)}
				min={-180}
				max={180}
				pitch={2.5}
				tick={5}
				major={30}
				unit="°"
				onChange={setYaw}
			/>
			<NumericSlideRule
				label="Pitch"
				value={Math.round((pose.pitch * 180) / Math.PI)}
				min={-MAX_PITCH_DEGREES}
				max={MAX_PITCH_DEGREES}
				pitch={2.5}
				tick={5}
				major={30}
				unit="°"
				onChange={setPitch}
			/>
			<div className={style.actions}>
				<button type="button" onClick={lockPointer}>
					{locked ? 'Pointer locked' : 'Enter arena'}
				</button>
				{motionAvailable && (
					<button
						type="button"
						title="Hold your phone at a comfortable angle to calibrate"
						onClick={() => void enableMotionLook()}
					>
						{motionEnabled ? 'Recalibrate tilt' : 'Enable tilt'}
					</button>
				)}
			</div>
			<details className={style.details}>
				<summary>Controls &amp; readings</summary>
				<p>
					WASD to move · Shift to sprint · Space to jump · Drag to
					look
				</p>
				<dl className={style.telemetry} data-testid="arena-status">
					<div>
						<dt>position</dt>
						<dd>
							{pose.position[0]![0]!.toFixed(1)},{' '}
							{pose.position[1]![0]!.toFixed(1)},{' '}
							{pose.position[2]![0]!.toFixed(1)}
						</dd>
					</div>
					<div>
						<dt>forward</dt>
						<dd>
							{forward == null
								? 'unavailable'
								: `${forward[0]![0]!.toFixed(2)}, ${forward[1]![0]!.toFixed(2)}, ${forward[2]![0]!.toFixed(2)}`}
						</dd>
					</div>
				</dl>
			</details>
			{renderError != null ? (
				<p role="alert">Render degraded: {renderError.message}</p>
			) : null}
		</article>
	);
}
