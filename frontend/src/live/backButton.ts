/**
 * Phone "back" button: closes what is open on top of the page (window, form, menu) before leaving the page.
 *
 * Every window opened over a page adds one step to the browser history; "back" then closes the top window
 * instead of leaving the page. A window closed another way (its × button, saving) gives its step back.
 */
const LAYERS = '[role="dialog"], [aria-modal="true"], .fixed.inset-0, [data-back-layer]';
const closers = new Map<string, () => void>();

/** For an element marked data-back-layer="<id>": how to close it. Returns the function that forgets it. */
export function registerBackCloser(id: string, close: () => void) {
  closers.set(id, close);
  return () => { if (closers.get(id) === close) closers.delete(id); };
}

const visible = (element: Element) => (element as HTMLElement).getClientRects().length > 0;

/** Open windows, outermost first, ignoring those nested inside another one and the lock screen. */
export function openLayers(root: ParentNode = document) {
  const all = [...root.querySelectorAll(LAYERS)].filter(element => visible(element) && !element.closest('[data-back-ignore]'));
  return all.filter(element => !all.some(other => other !== element && other.contains(element)));
}

const label = (button: HTMLElement) => (button.getAttribute('aria-label') || button.getAttribute('title') || button.innerText || '').trim();
// Only plain closing controls: never a button such as « Annuler le paiement ».
const CLOSE_LABEL = /^(fermer|close)\b|^(annuler|cancel|retour|back)$/i;
const CLOSE_TEXT = /^(fermer|close|annuler|cancel|retour|×|✕)$/i;

/** Closes one window the way a person would: its own closing control, Escape, or a tap beside it. */
export function closeLayer(layer: Element) {
  const id = layer.getAttribute('data-back-layer');
  const closer = id ? closers.get(id) : undefined;
  if (closer) { closer(); return; }
  const buttons = [...layer.querySelectorAll<HTMLElement>('button, [role="button"]')].filter(button => visible(button) && !(button as HTMLButtonElement).disabled);
  const button = buttons.find(item => CLOSE_LABEL.test((item.getAttribute('aria-label') || item.getAttribute('title') || '').trim()))
    || buttons.find(item => CLOSE_TEXT.test(label(item)));
  if (button) { button.click(); return; }
  const escape = { key: 'Escape', code: 'Escape', keyCode: 27, bubbles: true, cancelable: true } as KeyboardEventInit;
  layer.dispatchEvent(new KeyboardEvent('keydown', escape));
  document.dispatchEvent(new KeyboardEvent('keydown', escape));
  // Windows that close when tapping the dark area around them.
  for (const type of ['mousedown', 'mouseup', 'click']) layer.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true }));
}

/** Installs the behaviour once for the whole application. Returns the uninstall function. */
export function installBackButton(win: Window = window) {
  const history = win.history;
  let steps = 0; // history steps added for the windows currently open
  let ignoredPops = 0;
  let frame = 0;

  const marked = () => Boolean(history.state && (history.state as any).__layer);
  const sync = () => {
    frame = 0;
    const open = openLayers(win.document).length;
    while (steps < open) { steps++; history.pushState({ ...(history.state || {}), __layer: steps }, '', win.location.href); }
    if (steps > open) {
      // Closed without "back": give the steps back, unless the window led to another page meanwhile.
      if (marked()) { ignoredPops++; history.go(open - steps); }
      steps = open;
    }
  };
  const schedule = () => { if (!frame) frame = win.requestAnimationFrame(sync); };
  const onPop = () => {
    if (ignoredPops) { ignoredPops--; return; }
    const layers = openLayers(win.document);
    if (steps > 0 && layers.length) {
      steps--;
      closeLayer(layers[layers.length - 1]);
      schedule();
      return;
    }
    steps = 0;
    // A step left by a window that led to another page: skip it, it would look like a dead "back".
    if (marked() && !layers.length) { ignoredPops++; history.back(); }
  };

  const observer = new MutationObserver(schedule);
  observer.observe(win.document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['class', 'role', 'aria-modal', 'data-back-layer', 'hidden', 'style'] });
  win.addEventListener('popstate', onPop);
  schedule();
  return () => { observer.disconnect(); win.removeEventListener('popstate', onPop); if (frame) win.cancelAnimationFrame(frame); };
}
