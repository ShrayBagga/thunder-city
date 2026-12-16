/**
 * The garage doors in the rebuilt blocks' street photos (besides the hand-made garages in garages.ts): the block and which
 * of its walls (as in its file), the wall's ends, and each door as v from, v to, top (metres along the wall and over its
 * foot), read off the photos. Made again with the blocks: a wall that has moved drops its garage.
 */
export type PhotoDoor = [block: string, wall: number, ax: number, ay: number, cx: number, cy: number, doors: number[]];
export const PHOTO_DOORS: PhotoDoor[] = []; // (the rebuilt blocks are not part of the public copy)
