import type * as T from 'three';
import { VisitorLetterDraft, type LetterDraft } from './letter-draft.js';
import { createLetterKeyboard } from './letter-keyboard.js';
import type { SceneWorkshop } from './scene-workshop.js';

export function mailDraft(recipient: string, draft: LetterDraft) {
	const address = recipient.split('@').map(encodeURIComponent).join('@');
	const encode = (s: string) => encodeURIComponent(s.toWellFormed());
	return 'mailto:' + address + '?subject=' + encode(draft.subject.replace(/[\r\n]+/g, ' ')) +
		'&body=' + encode(draft.body.replace(/\r\n|\r|\n/g, '\r\n'));
}

export function createLetterEditor(w: SceneWorkshop, root: HTMLElement, draft: LetterDraft,
	recipient: string, session: XRSession | undefined) {
	let active = false;
	let writingFrom: T.Object3D;
	let keyboard: ReturnType<typeof createLetterKeyboard> | undefined;
	const dialog = document.createElement('dialog');
	dialog.dataset.roomLetter = '';
	dialog.setAttribute('aria-label', w.text('Write a letter'));
	const address = document.createElement('p');
	address.textContent = recipient;
	dialog.append(address);
	const subject = document.createElement('input'), body = document.createElement('textarea');
	for (const [control, field] of [[subject, 'subject'], [body, 'body']] as const) {
		const label = document.createElement('label');
		label.textContent = w.text(field === 'subject' ? 'Subject' : 'Message');
		label.append(control);
		dialog.append(label);
		control.oninput = () => { draft[field] = control.value; updateAddress(); };
	}
	const back = document.createElement('button'), done = document.createElement('a');
	back.textContent = w.text('Return to desk');
	done.textContent = w.text('Finish in mail app');
	dialog.append(back, done);
	root.append(dialog);
	const shortcut = document.createElement('button');
	shortcut.textContent = w.text('Write a letter');
	shortcut.dataset.letterShortcut = '';
	if (!session && recipient) root.append(shortcut);
	function close() {
		if (!active) return false;
		active = false;
		keyboard?.hide();
		if (dialog.open) dialog.close();
		return true;
	}
	function reset() {
		close();
		subject.value = body.value = '';
		done.removeAttribute('href');
		keyboard?.reset();
	}
	if (draft instanceof VisitorLetterDraft) draft.addEventListener('change', reset);
	function updateAddress() { done.href = mailDraft(recipient, draft); }
	function finish() {
		if (!active || !recipient) return;
		updateAddress();
		done.click();
	}
	back.onclick = close;
	done.onclick = () => { close(); };
	dialog.oncancel = e => { e.preventDefault(); close(); };
	dialog.addEventListener('keydown', e => {
		e.stopPropagation();
		if (e.key === 'Escape' && !e.isComposing) { e.preventDefault(); close(); }
	});
	dialog.addEventListener('click', e => e.stopPropagation());
	dialog.addEventListener('beforexrselect', e => e.preventDefault());
	function showKeyboard() {
		if (dialog.open) dialog.close();
		keyboard ??= createLetterKeyboard(w, draft, recipient, close, finish);
		keyboard.show(writingFrom);
	}
	if (session?.domOverlayState) {
		const keys = document.createElement('button');
		keys.textContent = w.text('Use controller keyboard');
		keys.onclick = showKeyboard;
		dialog.insertBefore(keys, back);
	}
	return {
		get active() { return active; },
		onShortcut(open: () => void) { shortcut.onclick = e => { e.stopPropagation(); open(); }; },
		open(viewer: T.Object3D) {
			if (active || !recipient) return;
			active = true;
			writingFrom = viewer;
			if (session && !session.domOverlayState) {
				showKeyboard();
				return;
			}
			updateAddress();
			subject.value = draft.subject;
			body.value = draft.body;
			if (session) dialog.show(); else dialog.showModal();
			body.focus();
		},
		close,
		aim(index: number, ray?: T.Raycaster) { keyboard?.aim(index, ray); },
		pick(ray: T.Raycaster) { keyboard?.pick(ray); },
		dispose() {
			if (draft instanceof VisitorLetterDraft) draft.removeEventListener('change', reset);
			close(); dialog.remove(); shortcut.remove();
		},
	};
}
