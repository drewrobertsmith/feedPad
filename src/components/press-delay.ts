/**
 * How long a control inside something that scrolls waits before it shows a press (FEE-147): Android's own tap timeout.
 * A scroll that starts on it takes the touch before then, so the row or chip under the thumb never lights up; a tap
 * still shows its press. Controls outside a scroller respond at once, as Android's do.
 */
export const IN_SCROLLER_PRESS_DELAY = 100;
