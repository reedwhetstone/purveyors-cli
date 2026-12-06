import { describe, it, expect } from 'vitest';
import { createRoastSchema, updateRoastSchema } from '../src/lib/roast.js';

describe('updateRoastSchema', () => {
  it('accepts notes only', () => {
    const result = updateRoastSchema.safeParse({ notes: 'Great roast' });
    expect(result.success).toBe(true);
  });

  it('accepts ozOut only', () => {
    const result = updateRoastSchema.safeParse({ ozOut: 12.5 });
    expect(result.success).toBe(true);
  });

  it('accepts batchName only', () => {
    const result = updateRoastSchema.safeParse({ batchName: 'New Name' });
    expect(result.success).toBe(true);
  });

  it('accepts targets only', () => {
    const result = updateRoastSchema.safeParse({ targets: 'Aim for FC at 390F' });
    expect(result.success).toBe(true);
  });

  it('accepts notes + targets together', () => {
    const result = updateRoastSchema.safeParse({
      notes: 'Extended drying phase',
      targets: 'FC at 390F, 18% development',
    });
    expect(result.success).toBe(true);
  });

  it('accepts all fields together', () => {
    const result = updateRoastSchema.safeParse({
      notes: 'Updated notes',
      ozOut: 10.2,
      batchName: 'Updated Batch',
      targets: 'Medium roast target',
    });
    expect(result.success).toBe(true);
  });

  it('rejects empty object (no fields)', () => {
    const result = updateRoastSchema.safeParse({});
    expect(result.success).toBe(false);
  });

  it('rejects all-undefined fields', () => {
    const result = updateRoastSchema.safeParse({
      notes: undefined,
      ozOut: undefined,
      batchName: undefined,
    });
    expect(result.success).toBe(false);
  });

  it('rejects non-positive ozOut', () => {
    const result = updateRoastSchema.safeParse({ ozOut: 0 });
    expect(result.success).toBe(false);
  });

  it('rejects negative ozOut', () => {
    const result = updateRoastSchema.safeParse({ ozOut: -5 });
    expect(result.success).toBe(false);
  });
});

describe('roast blends', () => {
  it('accepts a blend on update, and null to clear it', () => {
    expect(
      updateRoastSchema.safeParse({
        blend: [
          { coffeeId: 7, percent: 75 },
          { coffeeId: 12, percent: 25 },
        ],
      }).success
    ).toBe(true);
    expect(updateRoastSchema.safeParse({ blend: null }).success).toBe(true);
  });

  it('rejects one-coffee, duplicate, partial, and off-total blends', () => {
    const bad = [
      [{ coffeeId: 7 }],
      [{ coffeeId: 7 }, { coffeeId: 7 }],
      [{ coffeeId: 7, percent: 50 }, { coffeeId: 12 }],
      [
        { coffeeId: 7, percent: 50 },
        { coffeeId: 12, percent: 40 },
      ],
    ];
    for (const blend of bad) expect(updateRoastSchema.safeParse({ blend }).success).toBe(false);
  });

  it('create takes a blend in place of a coffeeId, and needs one of them', () => {
    const blend = [{ coffeeId: 7 }, { coffeeId: 12 }, { coffeeId: 31 }];
    expect(createRoastSchema.safeParse({ blend }).success).toBe(true);
    expect(createRoastSchema.safeParse({ ozIn: 16 }).success).toBe(false);
  });
});
