import { describe, expect, it } from 'vitest';
import { PROFILES, resolveProfile, rosterOf } from './profile';

/**
 * 세션마다 다른 두 사람 (M47).
 *
 * The rule this whole feature rests on is the *negative* one: with no overrides
 * — which is every install that existed before this milestone, and every session
 * nobody has edited — the built-in definition must come back unchanged. If that
 * ever stops being true, thousands of existing screens change for no reason, so
 * it is the first thing asserted here and it is asserted by identity.
 */

describe('resolveProfile', () => {
  it('오버라이드가 없으면 기본 정의 **그 객체**를 준다', () => {
    expect(resolveProfile('song', null)).toBe(PROFILES.song);
    expect(resolveProfile('song', undefined)).toBe(PROFILES.song);
    expect(resolveProfile('hoyabom', {})).toBe(PROFILES.hoyabom);
  });

  it('빈 값만 든 오버라이드도 기본 그대로다', () => {
    // 관리자가 칸을 지운 것은 「기본으로 돌려 달라」는 뜻이다.
    expect(resolveProfile('song', { song: {} })).toBe(PROFILES.song);
    expect(resolveProfile('song', { song: { label: '   ', avatar: '' } })).toBe(PROFILES.song);
  });

  it('이름을 바꾸면 이름과 동그라미의 글자가 바뀐다', () => {
    const resolved = resolveProfile('song', { song: { label: '민수' } });
    expect(resolved.label).toBe('민수');
    expect(resolved.initials).toBe('민');
    expect(resolveProfile('song', { song: { label: 'minsu' } }).initials).toBe('M');
    // id는 카드와 코멘트에 이미 박혀 있고, 색은 그 id의 것이다 — 건드리지 않는다.
    expect(resolved.id).toBe('song');
    expect(resolved.colorToken).toBe(PROFILES.song.colorToken);
    expect(resolved.avatar).toBeUndefined();
  });

  it('이모지를 주면 아바타가 생긴다', () => {
    const resolved = resolveProfile('hoyabom', { hoyabom: { avatar: '🐻' } });
    expect(resolved.avatar).toBe('🐻');
    expect(resolved.label).toBe(PROFILES.hoyabom.label);
    expect(resolveProfile('song', { song: { label: 'songlee' } }).initials).toBe('S');
  });

  it('앞뒤 공백은 다듬는다', () => {
    expect(resolveProfile('song', { song: { label: '  민수  ' } }).label).toBe('민수');
  });

  it('다른 사람의 오버라이드는 이 사람에게 오지 않는다', () => {
    expect(resolveProfile('song', { hoyabom: { label: '지연' } })).toBe(PROFILES.song);
  });

  it('오버라이드는 원본을 고치지 않는다', () => {
    resolveProfile('song', { song: { label: '민수', avatar: '🙂' } });
    expect(PROFILES.song.label).toBe('songlee');
    expect(PROFILES.song.avatar).toBeUndefined();
  });
});

describe('rosterOf — 이 여행에 누가 있는가 (M61)', () => {
  it('아무것도 정하지 않은 여행은 예전 그대로 두 사람이다', () => {
    for (const none of [null, undefined, {}]) expect(rosterOf(none)).toEqual(['song', 'hoyabom']);
    expect(rosterOf({ song: { label: '하나' } })).toEqual(['song', 'hoyabom']);
  });

  it('이름이 적힌 자리가 순서대로 붙는다', () => {
    expect(rosterOf({ p5: { label: '다섯' }, p3: { label: '세찬' } })).toEqual(['song', 'hoyabom', 'p3', 'p5']);
  });

  it('빠진 사람은 목록에 없지만 이름은 남는다', () => {
    const overrides = { hoyabom: { left: true as const }, p3: { label: '세찬', left: true as const }, p4: { label: '네모' } };
    expect(rosterOf(overrides)).toEqual(['song', 'p4']);
    expect(resolveProfile('p3', overrides).label).toBe('세찬');
  });

  it('모두 빠졌으면 고를 것이 없는 화면 대신 처음 두 자리다', () => {
    expect(rosterOf({ song: { left: true }, hoyabom: { left: true } })).toEqual(['song', 'hoyabom']);
  });

  it('모르는 자리는 세지 않는다', () => {
    expect(rosterOf({ p9: { label: '아홉' } })).toEqual(['song', 'hoyabom']);
  });
});
