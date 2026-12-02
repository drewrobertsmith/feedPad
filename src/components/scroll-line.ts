import { useRef, useState } from 'react';

/**
 * Whether a list's scroll offset is past a line (`isPast`), starting at `initial`: set only when the offset crosses
 * it, never on every scroll frame (FEE-102). `track` takes each offset the list reports.
 */
export function useScrollLine(initial: boolean, isPast: (offset: number) => boolean) {
  const [past, setPast] = useState(initial);
  const pastRef = useRef(past);
  const track = (offset: number) => {
    const now = isPast(offset);
    if (now === pastRef.current) return;
    pastRef.current = now;
    setPast(now);
  };
  return [past, track] as const;
}
