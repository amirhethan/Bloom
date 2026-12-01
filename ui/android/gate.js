// Bloom — platform gate. Android-only behaviour keys off this, never off window width:
// a landscape phone and a tablet are Android too, and a narrow desktop window is not.

export const IS_ANDROID =
  /Android/i.test(navigator.userAgent) || new URLSearchParams(location.search).get("platform") === "android";

// Tools the desktop pointer code already drives correctly with a finger. Everything else
// on touch is the Android gesture module's business — the engine returns early for those.
export const TOUCH_ENGINE_TOOLS = new Set(["pen", "eraser", "rect", "ellipse", "arrow"]);

export const androidOwnsTouch = (tool) => IS_ANDROID && !TOUCH_ENGINE_TOOLS.has(tool);
