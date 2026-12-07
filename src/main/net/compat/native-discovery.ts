/** UDP discovery of the classic 3.4.3055 client. The public device ID is also
 * present in its IP Messenger entry. Neither packet proves group membership. */
export const NWT_DISCOVERY_PORT = 9011

export function nativePresenceId(packet: Buffer): string | undefined {
  if (packet.length !== 304 || packet.readUInt32BE(0) !== 304) return
  const kind = packet.readUInt32BE(4)
  if ((kind !== 1 && kind !== 2) || packet.readUInt32BE(8) !== 1 || packet.readUInt32BE(12) !== 0x5fc1d8ec ||
      packet.readUInt16BE(24) !== NWT_DISCOVERY_PORT || packet.readUInt16BE(26) !== 9012 ||
      packet.readUInt16BE(28) !== 9012 || packet[62] !== 0) return
  const id = packet.toString('latin1', 30, 62)
  return /^[0-9a-f]{32}$/i.test(id) ? id.toLowerCase() : undefined
}
