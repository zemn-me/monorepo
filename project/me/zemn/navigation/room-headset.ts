// Suppress automatic re-entry for this browser's current headset connection.
// The homepage clears the flag when the headset disconnects.
export const enteredRoomHeadsets = new WeakSet<EventTarget>();
