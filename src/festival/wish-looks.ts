/** v22.2: the wishing board has two dresses, 聖誕 and 跨年. Everything that differs between them, except the colours, is
 * here. Nothing new goes over the wire: a wish still carries one `index` below 10. 0–4 are the campus pictures of v22.1,
 * 5–8 belong to one of the festivals, so every wish hung before still reads; an older page shows index % 5. */
import type { Theme } from './state';
import { WISH_ART } from './wish-art';

export type Look = Exclude<Theme, 'off'>;
interface LookText { readonly wishes: readonly string[]; readonly art: readonly number[]; readonly seal: (year: number) => string; readonly back: string; readonly title: string; readonly example: string; readonly drawn: string; readonly drawAction: string; readonly again: string; readonly slip: string; readonly own: readonly number[] }
const CAMPUS = [0, 1, 2, 3, 4];
export const LOOKS: Record<Look, LookText> = {
  xmas: {
    wishes: ['願你身邊有人一起看燈、一起取暖。', '謝謝那個在你迷路時，陪你走一段的人。', '願想家的夜晚，總有人陪你說說話。', '願每一句沒說出口的謝謝，今晚都能送到。', '願你把溫暖分給別人，也有人為你留一份。', '願剛認識的同學，成為陪你很久的朋友。', '西灣不下雪，但願你心裡有一盞不滅的燈。', '願遠方的家人，也收到你今晚的祝福。', '謝謝一起趕報告、一起吃宵夜的你們。', '願你今晚放下課本，好好擁抱這一年。'],
    art: [5, 1, 6, 5, 3, 6, 5, 0, 2, 6], own: [5, 6, ...CAMPUS],
    seal: () => '聖誕\n祝福', back: '祝', title: '想對朋友說的話', example: '例如：謝謝你陪我找到第一間教室。', drawn: '抽到的聖誕祝福', drawAction: '抽一張聖誕祝福卡', again: '再抽一張', slip: '抽到聖誕祝福',
  },
  newyear: {
    wishes: ['願新的一年，每個早晨都像海上日出一樣明亮。', '願你新學期選到喜歡的課，每一堂都趕得上。', '願你的報告準時交出，靈感比海風先到。', '願新的一年平安健康，家人朋友都安好。', '願你勇敢開始那件一直想做的事。', '願期末平安，每一分努力都有好結果。', '願去年的遺憾，都隨煙火留在海上。', '願你把陌生的校園，走成熟悉的家。', '願忙碌的日子裡，仍記得抬頭看海。', '願新的一年，山與海都站在你這邊。'],
    art: [7, 1, 2, 8, 7, 8, 4, 1, 0, 3], own: [7, 8, ...CAMPUS],
    seal: year => `${year}\n祈願`, back: '福', title: '我的新年新希望', example: '例如：願我們四年後還能一起看海。', drawn: '抽到的新年祈願', drawAction: '抽一張新年祈願牌', again: '再抽一張', slip: '抽到新年祈願',
  },
};
/** A festival picture keeps its own dress whatever the theme is now; a campus picture wears that of the moment. */
export const lookOf = (index: number, now: Look): Look => index === 5 || index === 6 ? 'xmas' : index === 7 || index === 8 ? 'newyear' : now;
export const picture = (index: number) => WISH_ART[index] ?? WISH_ART[index % CAMPUS.length];
/** The picture chosen when the page to write opens: the one of the wish being rewritten if this festival has it. */
export const firstPicture = (look: Look, own?: number) => own !== undefined && LOOKS[look].own.includes(own) ? own : LOOKS[look].own[0];
