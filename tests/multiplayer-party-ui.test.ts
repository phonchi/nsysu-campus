import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { partyConfirmationCopy } from '../src/app/walk-party-copy';
import { partyDisplayName, partyErrorMessage } from '../src/multiplayer/party-ui';

describe('同行顯示文字', () => {
  it('distinguishes creating and joining, and explains sharing before confirming either action', () => {
    const create = partyConfirmationCopy(false), join = partyConfirmationCopy(true);
    expect([create.title, create.confirm]).toEqual(['開啟同行房間', '確認開房']);
    expect([join.title, join.confirm]).toEqual(['加入同行房間', '確認加入']);
    expect(create.privacy).toBe(join.privacy);
    expect(Array.from(join.privacy).length).toBeLessThanOrEqual(60);
    for (const text of ['顯示名稱', '角色外觀', '虛擬校園位置', '同房', '劇情各自獨立']) expect(join.privacy).toContain(text);
    expect(join.storage).toBe(create.storage);
    expect(join.storage).toContain('不將這些資料寫入持久儲存');
    expect(join.storage).toContain('Cloudflare 平台可能保留一般連線紀錄');
    expect(join.label).toBe('顯示名稱');
    expect(join.placeholder).toContain('代稱');
    expect(join.nameHint).toContain('最多 8 字');
    expect([create.cancel, join.cancel]).toEqual(['先自己逛', '先自己逛']);
  });

  it('keeps the README privacy draft consistent with the confirmation and invitation controls', () => {
    const spec = readFileSync(new URL('../docs/spec-v13.md', import.meta.url), 'utf8');
    const appendix = spec.split('## 附錄　README 隱私說明定稿')[1];
    expect(appendix).toBeDefined();
    for (const text of [partyConfirmationCopy(false).confirm, partyConfirmationCopy(true).confirm,
      '每房最多 4 人', '持久儲存', 'Cloudflare 平台可能保留一般連線紀錄', '原地繼續單人導覽']) {
      expect(appendix).toContain(text);
    }
  });

  it('removes hidden formatting, direction overrides and controls before limiting length', () => {
    expect(partyDisplayName('\u202e海\u2066\u200b龜\u200d\u200f\u202c')).toBe('海龜');
    expect(partyDisplayName('\u0000山\n\t羌\u007f')).toBe('山羌');
    expect(partyDisplayName('\u200b'.repeat(12) + '學生甲乙丙丁戊己庚')).toBe('學生甲乙丙丁戊己');
    expect(partyDisplayName('🐢山羌')).toBe('🐢山羌');
    expect(partyDisplayName(' "阿<{雪}> " ')).toBe('阿雪');
    expect(partyDisplayName(' \ufeff\u2067\u2028\u034f')).toBe('同伴');
  });

  it('describes known room errors without treating network failures as quota exhaustion', () => {
    expect(partyErrorMessage('clock')).toContain('校時');
    expect(partyErrorMessage('full')).toContain('房間已滿');
    expect(partyErrorMessage('expired')).toContain('過期');
    expect(partyErrorMessage('invalid-invite')).toContain('不完整');
    expect(partyErrorMessage('quota')).toContain('今天');
    expect(partyErrorMessage('quota')).toContain('免費額度已用完');
    for (const error of ['disconnected', 'timeout']) {
      expect(partyErrorMessage(error)).toContain('可能是網路中斷或今日免費額度已滿');
      expect(partyErrorMessage(error)).toContain('單人');
    }
    for (const error of ['relay', undefined, 'unexpected']) {
      expect(partyErrorMessage(error)).toContain('單人');
      expect(partyErrorMessage(error)).not.toMatch(/額度|名額已用完/);
    }
  });
});
