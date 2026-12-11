export type ReceiptDocument = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  /** 下载信封顶层的接班交接 id，用于把复核意见精确回写到那笔原事项。 */
  handoverId?: string
  materialId?: string
  kind?: string
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function optionalString(value: unknown, max = 120): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined
}

export async function readReceipt(file: File): Promise<ReceiptDocument> {
  if (file.size > 1024 * 1024) throw new Error('回执文件不能超过 1 MiB')
  let value: unknown
  try { value = JSON.parse(await file.text()) }
  catch { throw new Error('回执文件内容无法读取为 JSON') }
  if (!record(value) || value.version !== 1 || !record(value.receipt)) throw new Error('未识别的回执格式')
  const { materialTitle, body, revision, receivedAt } = value.receipt
  if (typeof materialTitle !== 'string' || !materialTitle.trim() || materialTitle.length > 80
      || typeof body !== 'string' || !body.trim() || body.length > 60000
      || typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 1
      || typeof receivedAt !== 'string' || !Number.isFinite(Date.parse(receivedAt))) {
    throw new Error('回执缺少有效标题、正文、版本或领取时间')
  }
  return {
    materialTitle,
    body,
    revision,
    receivedAt,
    // 内部回执下载的是 { version, ...handover, receipt } 信封；旧版文件没有这些字段时保持可选。
    handoverId: optionalString(value.id),
    materialId: optionalString(value.materialId),
    kind: optionalString(value.receipt.kind, 20),
  }
}
