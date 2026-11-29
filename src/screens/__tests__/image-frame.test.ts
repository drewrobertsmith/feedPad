import { imageFrame, LEAD_CAP } from '@/screens/reading/image-frame';

/** How wide and tall an image is drawn in a column `column` wide, from its frame. */
function drawn(frame: ReturnType<typeof imageFrame>, column: number) {
  const width = Math.min(column, frame.maxWidth);
  return { width, height: width / frame.aspectRatio };
}

const VISIBLE = 800;
const COLUMN = 360;

test('an image keeps its own shape, across the column, when that fits', () => {
  expect(drawn(imageFrame({ width: 1600, height: 900 }, VISIBLE, false), COLUMN)).toEqual({ width: 360, height: 202.5 });
});

test('an image without a size is drawn at 16:9', () => {
  expect(imageFrame(undefined, VISIBLE, false).aspectRatio).toBe(16 / 9);
  expect(imageFrame({ width: 0, height: 0 }, VISIBLE, false).aspectRatio).toBe(16 / 9);
});

test(`the lead is never taller than ${LEAD_CAP * 100}% of the visible height: a tall one is narrower, whole`, () => {
  const { width, height } = drawn(imageFrame({ width: 600, height: 900 }, VISIBLE, true), COLUMN);
  expect(height).toBeCloseTo(VISIBLE * LEAD_CAP);
  expect(width).toBeCloseTo(VISIBLE * LEAD_CAP * (600 / 900));
});

test('a body image is never taller than the visible height: a tall one is narrower, whole', () => {
  const { width, height } = drawn(imageFrame({ width: 300, height: 1500 }, VISIBLE, false), COLUMN);
  expect(height).toBeCloseTo(VISIBLE);
  expect(width).toBeCloseTo(VISIBLE / 5);
});

test('the same portrait image, short enough for the body, is capped only as the lead', () => {
  const portrait = { width: 600, height: 900 };
  expect(drawn(imageFrame(portrait, VISIBLE, false), COLUMN)).toEqual({ width: 360, height: 540 });
  expect(drawn(imageFrame(portrait, VISIBLE, true), COLUMN).height).toBeCloseTo(480);
});
