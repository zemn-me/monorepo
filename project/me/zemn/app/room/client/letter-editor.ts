import type * as T from 'three';
import { VisitorLetterDraft, type LetterDraft } from './letter-draft.js';
import { letterPaper } from './letter-paper.js';
import { createLetterKeyboard } from './letter-keyboard.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function mailDraft(recipient: string, draft: LetterDraft) {
	const address = recipient.split('@').map(encodeURIComponent).join('@');
	const encode = (s: string) => encodeURIComponent(s.toWellFormed());
	return 'mailto:' + address + '?subject=' + encode(draft.subject.replace(/[\r\n]+/g, ' ')) +
		'&body=' + encode(draft.body.replace(/\r\n|\r|\n/g, '\r\n'));
}

function manuscriptKey(e: KeyboardEvent, apple: boolean) {
	if (e.altKey || e.ctrlKey || e.isComposing) return;
	if (!e.metaKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) return e.key;
	if (!apple && !e.metaKey && (e.key === 'Home' || e.key === 'End')) return e.key;
	if (apple && e.metaKey) {
		if (e.key === 'ArrowLeft') return 'Home';
		if (e.key === 'ArrowRight') return 'End';
	}
}

export function createLetterEditor(w: SceneWorkshop, root: HTMLElement, draft: LetterDraft,
	recipient: string, session: XRSession | undefined) {
	let active = false, date = '';
	let invoker: HTMLElement | null = null;
	let keyboard: ReturnType<typeof createLetterKeyboard> | undefined;
	let paper: ReturnType<typeof letterPaper> | undefined;
	const dialog = document.createElement('dialog');
	dialog.dataset.roomLetter = '';
	dialog.setAttribute('aria-label', w.text('Write a letter'));
	const body = document.createElement('textarea');
	body.setAttribute('aria-label', w.text('Write a letter'));
	const back = document.createElement('button'), done = document.createElement('a');
	back.textContent = w.text('Lay aside');
	done.textContent = w.text('Seal letter');
	dialog.append(body, back, done);
	root.append(dialog);
	const nativeKeyboard = document.createElement('button');
	if (session?.domOverlayState) {
		nativeKeyboard.dataset.letterKeyboard = '';
		nativeKeyboard.hidden = true;
		nativeKeyboard.textContent = w.text('Use system keyboard');
		nativeKeyboard.onclick = () => body.focus({preventScroll: true});
		nativeKeyboard.addEventListener('beforexrselect', e => e.preventDefault());
		root.append(nativeKeyboard);
	}
	body.oninput = () => { paper?.resetColumn(); draft.body = body.value; updateAddress(); paper?.redraw(); };
	body.addEventListener('selectionchange', () => { if (active) paper?.redraw(); });
	const shortcut = document.createElement('button');
	shortcut.textContent = w.text('Write a letter');
	shortcut.dataset.letterShortcut = '';
	if (!session && recipient) root.append(shortcut);
	function close() {
		if (!active) return false;
		active = false;
		nativeKeyboard.hidden = true;
		keyboard?.hide();
		paper?.hide();
		dialog.open = false;
		if (invoker?.isConnected) invoker.focus({preventScroll: true});
		invoker = null;
		return true;
	}
	function reset() {
		close();
		date = '';
		body.value = '';
		paper?.redraw();
		done.removeAttribute('href');
		keyboard?.reset();
	}
	if (draft instanceof VisitorLetterDraft) draft.addEventListener('change', reset);
	function updateAddress() { done.href = mailDraft(recipient, { subject: draft.subject, body: date + '\n\n' + draft.body }); }
	function finish() {
		if (!active || !recipient) return;
		updateAddress();
		done.click();
	}
	back.onclick = close;
	done.onclick = () => { close(); };
	dialog.oncancel = e => { e.preventDefault(); close(); };
	dialog.addEventListener('focusin', () => paper?.redraw());
	dialog.addEventListener('focusout', () => paper?.redraw());
	const appleKeyboard = /^(Mac|iPhone|iPad|iPod)/.test(navigator.platform);
	dialog.addEventListener('keydown', e => {
		e.stopPropagation();
		const key = e.target === body ? manuscriptKey(e, appleKeyboard) : undefined;
		if (key && paper) {
			e.preventDefault();
			paper.moveCaret(key, e.shiftKey);
			return;
		}
		if (e.key === 'Tab' && !e.altKey && !e.ctrlKey && !e.metaKey && !e.isComposing) {
			const controls: HTMLElement[] = [body, back, done];
			const current = controls.indexOf(e.target as HTMLElement);
			e.preventDefault();
			controls[(current + (e.shiftKey ? -1 : 1) + controls.length) % controls.length]!.focus({preventScroll: true});
		}
		if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(); }
	});
	dialog.addEventListener('click', e => e.stopPropagation());
	dialog.addEventListener('beforexrselect', e => e.preventDefault());

	return {
		get active() { return active; },
		resize() { if (!session) paper?.place(); },
		onShortcut(open: () => void) { shortcut.onclick = e => { e.stopPropagation(); open(); }; },
		open(viewer: T.Object3D) {
			if (active || !recipient) return;
			active = true;
			const focused = document.activeElement;
			invoker = focused instanceof HTMLElement && focused !== document.body ? focused : root.querySelector('canvas');
			date ||= new Intl.DateTimeFormat(w.languages, {dateStyle: 'long'}).format(new Date());
			const greeting = w.text('Dear Thomas,') + '\n\n';
			if (!draft.body) draft.body = greeting + '\n\n' + w.text('Yours,') + '\n';
			body.value = draft.body;
			const insertion = body.value === greeting + '\n\n' + w.text('Yours,') + '\n' ? greeting.length : body.value.length;
			body.setSelectionRange(insertion, insertion);
			updateAddress();
			paper ??= letterPaper(w, body, back, done, close, finish);
			paper.show(viewer, !!session, date);
			if (session) {
				keyboard ??= createLetterKeyboard(w, body, close, finish);
				keyboard.show(viewer);
			}
			if (!session || session.domOverlayState) {
				nativeKeyboard.hidden = !session;
				dialog.open = true;
				body.focus({preventScroll: true});
			}
		},
		close,
		aim(index: number, ray?: T.Raycaster) { keyboard?.aim(index, ray); },
		beginPointer(ray: T.Raycaster, extend: boolean) { return paper?.beginPointer(ray, extend); },
		pick(ray: T.Raycaster) {
			const gesture = paper?.beginPointer(ray, false);
			if (gesture) gesture.release(ray);
			else keyboard?.pick(ray);
		},
		dispose() {
			if (draft instanceof VisitorLetterDraft) draft.removeEventListener('change', reset);
			close(); paper?.dispose(); keyboard?.dispose(); dialog.remove(); nativeKeyboard.remove(); shortcut.remove();
		},
	};
}
