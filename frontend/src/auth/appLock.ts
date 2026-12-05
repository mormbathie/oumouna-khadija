// Device-side state of the application lock (when the app was last used, whether it is locked).
const LAST_ACTIVE = 'oumouna.lock.lastActive';
const LOCKED = 'oumouna.lock.locked';
const DELAY = 'oumouna.lock.delayMinutes';
const RESET = 'oumouna.lock.pinReset';

export const LOCK_DELAYS = [1, 5, 15, 30, 60];
export const DEFAULT_LOCK_DELAY = 5;

export function lockDelayMinutes() {
  const value = Number(localStorage.getItem(DELAY));
  return LOCK_DELAYS.includes(value) ? value : DEFAULT_LOCK_DELAY;
}

export function setLockDelayMinutes(minutes: number) {
  localStorage.setItem(DELAY, String(LOCK_DELAYS.includes(minutes) ? minutes : DEFAULT_LOCK_DELAY));
}

export function markActive(now = Date.now()) {
  localStorage.setItem(LAST_ACTIVE, String(now));
}

export function lastActive() {
  return Number(localStorage.getItem(LAST_ACTIVE)) || 0;
}

export function isLocked() {
  return localStorage.getItem(LOCKED) === '1';
}

export function setLocked(locked: boolean) {
  if (locked) localStorage.setItem(LOCKED, '1');
  else localStorage.removeItem(LOCKED);
}

/** True when the app was left unused longer than the chosen delay. */
export function idleTooLong(now = Date.now()) {
  const last = lastActive();
  return Boolean(last) && now - last > lockDelayMinutes() * 60_000;
}

/** A password sign-in opens the app unlocked. */
export function startUnlockedSession() {
  setLocked(false);
  markActive();
}

/** "Forgotten code": after the next password sign-in, the account chooses a new code. */
export function requestPinReset() {
  localStorage.setItem(RESET, '1');
}

export function pinResetRequested() {
  return localStorage.getItem(RESET) === '1';
}

export function clearPinReset() {
  localStorage.removeItem(RESET);
}
