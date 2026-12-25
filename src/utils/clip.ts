/**
 * 앞에서 `max`자까지만.
 *
 * 이모지 하나는 자바스크립트에서 두 글자라 그 한가운데서 끊길 수 있다. 남은 반쪽은
 * 화면에서 깨져 보이고, JSON으로 보내면 서버가 읽지 못한다. 그래서 반쪽은 버린다.
 */
export const clip = (text: string, max: number): string =>
  text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
