/** v22.1 觀賞模式: when the page clears its interface for the fireworks. It is this player's own, never the room's.
 * A show clears it by itself, once: after 「顯示介面」 it stays until the next show. No DOM and no clock here. */
export class Watch {
  on = false;
  private manual = false;
  private zero?: number;
  private shown?: number;
  /** `possible`: 跨年 is on. `busy`: something needs its controls (a lift, a bus, the sea, a game). */
  update(zeroAt: number | undefined, possible: boolean, busy: boolean): boolean {
    if (!possible || this.zero !== undefined && zeroAt === undefined) this.manual = false;
    this.zero = zeroAt;
    return this.on = possible && !busy && (this.manual || zeroAt !== undefined && zeroAt !== this.shown);
  }
  start() { this.manual = true; this.shown = undefined; }
  /** Back to the interface. */
  stop() { this.manual = this.on = false; this.shown = this.zero; }
}
