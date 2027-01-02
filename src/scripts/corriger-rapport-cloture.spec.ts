import { splitCents } from './corriger-rapport-cloture';

describe('splitCents', () => {
  it('partage selon le départ, sans perdre de centime', () => {
    expect(splitCents(100, [1, 1, 1, 0])).toEqual([33.34, 33.33, 33.33, 0]);
    expect(splitCents(10, [300, 100])).toEqual([7.5, 2.5]);
    expect(splitCents(0, [1, 2])).toEqual([0, 0]);
  });
});
