// Bloom — Android Back.
// A registered handler replaces the activity default, so the listener exists only while
// something is open; at the Projects root with nothing open we detach and Back exits the app.

let listener = null;
let run = 0;
let consume = async () => false;
let captures = () => false;

const api = () => globalThis.__TAURI__?.app;

// Tauri 2 returns an unlisten function; some builds hand back an object with unregister().
function off(l) {
  try {
    if (typeof l === "function") l();
    else if (l && typeof l.unregister === "function") l.unregister();
  } catch (err) {
    console.warn("back button unlisten", err);
  }
}

async function attach() {
  const app = api();
  if (!app?.onBackButtonPress || listener) return;
  const mine = ++run;
  let l;
  try {
    l = await app.onBackButtonPress(async () => {
      const used = await consume();
      syncBack();
      return used;
    });
  } catch (err) {
    console.warn("back button listener", err);
    return;
  }
  if (!l) return;
  if (mine !== run) off(l);
  else listener = l;
}

function detach() {
  run++;
  off(listener);
  listener = null;
}

export function initBack({ onBack, shouldCapture }) {
  consume = onBack;
  captures = shouldCapture;
}

export function syncBack() {
  if (captures()) attach();
  else detach();
}
