import { describe, expect, it } from 'vitest';
import { clip } from './clip';

describe('clip', () => {
  it('이모지 한가운데서 끊지 않는다', () => {
    expect(clip('가나😀다', 3)).toBe('가나');
    expect(clip('가나😀다', 4)).toBe('가나😀');
    expect(clip('가나', 9)).toBe('가나');
  });
});
