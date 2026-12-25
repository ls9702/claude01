import { describe, expect, it } from 'vitest';
import { SyncError } from './api';
import { accessMessage, parseInviteCode } from './access';

describe('parseInviteCode', () => {
  it('초대 링크의 코드를 읽는다', () => {
    expect(parseInviteCode('#code=abc-123')).toBe('abc-123');
    expect(parseInviteCode('#code=a%2Bb%2F%3D')).toBe('a+b/=');
  });

  it('탭 주소나 깨진 값은 코드가 아니다', () => {
    for (const hash of ['', '#/board', '#code=', '#code=%', '#/draw/code=1', '#code=%20']) {
      expect(parseInviteCode(hash)).toBeNull();
    }
  });
});

describe('accessMessage', () => {
  it('실패마다 할 수 있는 일을 말한다', () => {
    expect(accessMessage(new SyncError('auth', 'x', 401))).toContain('맞지 않아요');
    expect(accessMessage(new SyncError('server', 'x', 429))).toContain('15분');
    expect(accessMessage(new SyncError('server', 'x', 404))).toContain('주소');
    expect(accessMessage(new SyncError('network', 'x'))).toContain('인터넷');
    expect(accessMessage(new Error('?'))).toContain('다시 시도');
  });
});
