/**
 * Shard assignment for the mirror. One definition: the pusher and the
 * worker must agree, or a lookup reads a shard that never received the key.
 */
export const SHARD_COUNT = 16;

export function shardOf(name: string, shards = SHARD_COUNT): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
  return h % shards;
}
