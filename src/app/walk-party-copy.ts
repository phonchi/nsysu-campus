/** The confirmation appears before loading or connecting the multiplayer client. */
export function partyConfirmationCopy(joining: boolean) {
  return {
    title: joining ? '加入同行房間' : '開啟同行房間',
    privacy: '確認後，你的顯示名稱、角色外觀與虛擬校園位置會經中繼傳給同房同學。劇情各自獨立。',
    storage: '中繼程式不將這些資料寫入持久儲存。Cloudflare 平台可能保留一般連線紀錄。',
    label: '顯示名稱',
    placeholder: '留空會改用代稱（如海龜、山羌）',
    nameHint: '最多 8 字，只在本次房間顯示。',
    confirm: joining ? '確認加入' : '確認開房',
    cancel: '先自己逛',
  };
}
