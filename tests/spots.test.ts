import { expect, test } from 'vitest';
import { undoOf } from '../src/view/attach';
import { anglesToMat, compose, translation } from '../src/core/math';
test('undoing a move brings everything back', () => {
  const m = compose(translation([10, -4, 7]), anglesToMat([20, 130, -40])), r = compose(m, undoOf(m));
  r.forEach((x, i) => expect(x).toBeCloseTo(i % 5 === 0 ? 1 : 0, 9));
});
