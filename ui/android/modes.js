// Bloom — Android canvas modes shared between the gesture module and the chrome:
// "connect" (pick a second card) and "multi" (tap to toggle a selection).

export const modes = {
  connect: { active: false, from: null },
  multi: { active: false },
  onChange: () => {},
};

export function setConnect(from) {
  modes.connect = { active: Boolean(from), from: from || null };
  modes.onChange();
}

export function setMulti(active) {
  modes.multi = { active: Boolean(active) };
  modes.onChange();
}

export const inMode = () => modes.connect.active || modes.multi.active;
