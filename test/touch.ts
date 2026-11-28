import { act, fireEvent } from '@testing-library/react-native';

/** A rendered element, as the testing library hands it out. */
type Element = Parameters<typeof fireEvent>[0];

/** The innermost element inside `control` that takes touches: Android hands a touch to the deepest one under the finger. */
function responder(control: Element): Element {
  let deepest = control;
  const inside = [control];
  while (inside.length) {
    const node = inside.shift()!;
    if (node.props.onResponderGrant) deepest = node;
    inside.push(...node.children.filter((child): child is Element => typeof child !== 'string'));
  }
  return deepest;
}

const touchEvent = () => {
  const touch = { pageX: 10, pageY: 10, locationX: 10, locationY: 10, timestamp: Date.now(), identifier: 0, target: 1 };
  return { nativeEvent: { ...touch, touches: [touch], changedTouches: [touch] }, persist() {}, currentTarget: { measure() {} } };
};

/** Whether Jest's timers are faked, as Expo Router's `renderRouter` leaves them. */
const timersFaked = () => 'clock' in setTimeout;

/** Lets `ms` pass, on faked timers or real ones. */
const wait = (ms: number) =>
  timersFaked() ? act(async () => jest.advanceTimersByTime(ms)) : act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));

/**
 * A finger lands on `control`, and the list or row it's in starts scrolling after `afterMs`: the scroll view takes the
 * gesture over, as a scroll does on a phone (FEE-147). `before` runs just before the scroll takes it.
 */
export async function touchThenScroll(control: Element, afterMs = 0, before?: () => void) {
  const target = responder(control);
  await fireEvent(target, 'responderGrant', touchEvent());
  if (afterMs > 0) await wait(afterMs);
  before?.();
  await fireEvent(target, 'responderTerminate', touchEvent());
}

/** A finger lands on `control` and stays down for `ms`, then lifts: `during` runs while it's still down. */
export async function touchAndHold(control: Element, ms: number, during: () => void) {
  const target = responder(control);
  await fireEvent(target, 'responderGrant', touchEvent());
  await wait(ms);
  during();
  await fireEvent(target, 'responderRelease', touchEvent());
}
