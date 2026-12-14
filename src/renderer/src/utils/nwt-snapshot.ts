import { computed } from 'vue'

// IPC 每次都会克隆对象。只比较快照中的普通数据（含群成员、图片和文件状态），
// 不能只按 ID 或消息版本判断，避免吞掉同一联系人的资料更新、同一消息的回执。
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((v, i) => sameValue(v, b[i]))
  const keys = Object.keys(a)
  if (Array.isArray(b) || keys.length !== Object.keys(b).length) return false
  const left = a as Record<string, unknown>, right = b as Record<string, unknown>
  return keys.every(k => Object.hasOwn(right, k) && sameValue(left[k], right[k]))
}

/** 仅保留当前结果，数据和顺序未变时不触发后续排序、搜索与渲染。 */
export function snapshotList<T>(select: () => T[]) {
  return computed<T[]>(previous => {
    const next = select()
    return previous && sameValue(previous, next) ? previous : next
  })
}
