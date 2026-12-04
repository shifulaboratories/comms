import { describe, it, expect } from 'vitest';
import { reservedImageBox, MAX_IMAGE_HEIGHT } from '../src/lib/image-box';

describe('reservedImageBox', () => {
  it('returns nothing when the size is unknown', () => {
    expect(reservedImageBox(null, null)).toBeUndefined();
    expect(reservedImageBox(800, 0)).toBeUndefined();
  });

  it('caps a tall photo at the thread maximum height', () => {
    // 3024x4032 portrait: drawn 288px tall, so 216px wide.
    expect(reservedImageBox(3024, 4032)).toEqual({
      width: '216px',
      aspectRatio: '3024 / 4032',
      height: 'auto',
    });
  });

  it('never draws a small photo larger than it is', () => {
    expect(reservedImageBox(120, 80)?.width).toBe('120px');
  });

  it('keeps wide photos at the height cap too', () => {
    const box = reservedImageBox(4000, 1000)!;
    expect(parseInt(box.width as string, 10)).toBe(MAX_IMAGE_HEIGHT * 4);
  });
});
