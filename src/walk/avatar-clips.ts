export type AvatarState = 'idle' | 'walk' | 'run' | 'jump' | 'fall' | 'land' | 'wave' | 'bow' | 'thumbsUp' | 'clap' | 'talk' | 'ride' | 'sit' | 'sitGround' | 'lie' | 'swim' | 'tread' | 'paddleStand' | 'paddleSit';

/** Clip names tried per state, first match wins (our Blender rigs and the CC0 packs differ). */
export const CLIPS: Record<AvatarState, string[]> = {
  idle: ['Idle', 'Idle_Neutral', 'Idle_Loop'],
  walk: ['Walk', 'Walk_Loop', 'Walking'],
  run: ['Run', 'Run_Loop', 'Running', 'Sprint'],
  jump: ['Jump', 'Jump_Start', 'Jump_Idle'],
  fall: ['Fall', 'Jump_Idle', 'Jump_Loop', 'Jump'],
  land: ['Land', 'Jump_Land'],
  wave: ['Wave', 'Wave_Loop'],
  bow: ['Bow'], thumbsUp: ['ThumbsUp'], clap: ['Clap'],
  talk: ['Talk', 'Talking', 'Idle'],
  ride: ['Ride'],
  sit: ['Sit','Sit_Idle','Sitting'],
  // v20 lasting poses on the ground. A model without them shows Idle (see Avatar.play).
  sitGround: ['SitGround'], lie: ['Lie'],
  swim:['Swim'],tread:['Tread'],paddleStand:['PaddleStand'],paddleSit:['PaddleSit'],
};
export const ONE_SHOT: AvatarState[] = ['jump', 'land', 'wave', 'bow', 'thumbsUp', 'clap'];

export function resolveAvatarClips<C extends {name: string}>(clips: readonly C[]): Map<AvatarState, C> {
  const matches = new Map<AvatarState, C>();
  for (const [state, names] of Object.entries(CLIPS) as [AvatarState, string[]][]) {
    const clip = names.map(name => clips.find(candidate => candidate.name === name)).find(candidate => candidate !== undefined);
    if (clip) matches.set(state, clip);
  }
  return matches;
}
