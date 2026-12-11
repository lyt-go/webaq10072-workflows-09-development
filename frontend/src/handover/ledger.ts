import { listRows } from '@/data/local-store'
import { MODULE_BY_KEY } from '@/data/modules'

export const materialKinds = ['简报正文', '离线摘录', '发布清单'] as const
export const receivingDesks = ['早班', '晚班', '发布值守'] as const
export const deskFilters = ['全部', ...receivingDesks] as const
export type MaterialKind = typeof materialKinds[number]
export type Desk = typeof receivingDesks[number]
export type DeskFilter = typeof deskFilters[number]

type Source = { module: string; row: number; title: string; state: string }
type Material = { id: string; title: string; kind: MaterialKind; revisions: Revision[] }
type Revision = { number: number; body: string; createdAt: string; state: '草稿' | '已核发' | '已撤回'; source?: Source }
export type HandoverState = '待领取' | '已领取' | '已暂停' | '已办结' | '已退回'
type Handover = {
  id: string
  materialId: string
  revision: number
  desk: Desk
  state: HandoverState
  createdAt: string
  receipt?: Receipt
  pauseNote?: string
  pausedAt?: string
  closure?: ClosureRecord
}
type Receipt = { materialTitle: string; body: string; kind: MaterialKind; revision: number; source?: Source; receivedAt: string; resolution?: string }
type Event = { id: string; at: string; action: string; target: string; desk?: Desk }

/** 复核时实际打开的那笔实收快照（来自下载的内部回执），保证意见可回溯到具体凭据。 */
export type ReceiptSnapshot = {
  handoverId: string
  materialId: string
  title: string
  kind: MaterialKind
  revision: number
  body: string
  receivedAt: string
}

/** 复核时所选参照版本（发布目录中的某一版）及其正文。 */
export type ReferenceSnapshot = {
  materialId: string
  title: string
  version: number
  body: string
}

/** 下一班（或后续值班）对已登记意见提交的复核结论。 */
export type CheckFollowUp = { verdict: string; note: string; at: string }

export type ReceiptCheck = {
  id: string
  /** 回执材料标题（兼容旧记录与交接核对展示）。 */
  title: string
  /** 实收自身的版本号（回执快照里的 revision，例如周三第 1 版）。 */
  revision: number
  result: '相符' | '有出入'
  /** 核对说明，即这条正式意见的正文。 */
  note: string
  checkedAt: string
  /** 精确关联到哪一笔接班交接（哪一份实收）；同名事项靠它隔离。 */
  handoverId?: string
  materialId?: string
  receipt?: ReceiptSnapshot
  reference?: ReferenceSnapshot
  followUp?: CheckFollowUp
}

export type ClosureRecord = {
  adoptedCheckId?: string
  note: string
  at: string
  conflict: boolean
  pendingDiscrepancyIds: string[]
}

type Ledger = { version: 1; materials: Material[]; handovers: Handover[]; events: Event[]; checks: ReceiptCheck[] }

/** 回执复核页面读入的回执文档（fileReceipt.readReceipt 的结构化结果）。 */
export type ReceiptInput = {
  materialTitle: string
  body: string
  revision: number
  receivedAt: string
  handoverId?: string
  materialId?: string
  kind?: string
}

export type RecordCheckInput = {
  receipt: ReceiptInput
  reference?: ReferenceSnapshot
  result: ReceiptCheck['result']
  note: string
}

export type CatalogItem = { materialId: string; title: string; kind: MaterialKind; version: number; body: string }

const storageKey = 'inject-filter-desk:handover:v1'
const now = () => new Date().toISOString()
const id = () => globalThis.crypto?.randomUUID?.() ?? `local-${Date.now()}-${Math.random().toString(36).slice(2)}`

export function readLedger(): Ledger {
  const data = localStorage.getItem(storageKey)
  if (!data) return { version: 1, materials: [], handovers: [], events: [], checks: [] }
  const loaded = JSON.parse(data) as Partial<Ledger>
  if (loaded.version !== 1 || !Array.isArray(loaded.materials) || !Array.isArray(loaded.handovers) || !Array.isArray(loaded.events)) {
    throw new Error('交接台账格式无法读取')
  }
  return { version: 1, materials: loaded.materials, handovers: loaded.handovers, events: loaded.events,
    checks: Array.isArray(loaded.checks) ? loaded.checks : [] }
}

function update<T>(operation: (ledger: Ledger) => T): T {
  const ledger = readLedger()
  const result = operation(ledger)
  localStorage.setItem(storageKey, JSON.stringify(ledger))
  return result
}

function append(ledger: Ledger, action: string, target: string, desk?: Desk) {
  ledger.events.push({ id: id(), at: now(), action, target, desk })
}

function materialAt(ledger: Ledger, key: string) {
  const item = ledger.materials.find(r => r.id === key)
  if (!item) throw new Error('没有找到此材料')
  return item
}

function revisionAt(item: Material, number: number) {
  const revision = item.revisions.find(r => r.number === number)
  if (!revision) throw new Error('没有找到此材料版本')
  return revision
}

function handoverAt(ledger: Ledger, key: string) {
  const item = ledger.handovers.find(r => r.id === key)
  if (!item) throw new Error('没有找到此交接')
  return item
}

export function listSourceRecords() {
  return ['filter', 'whitelist', 'sanitize', 'batch'].flatMap(module => {
    const info = MODULE_BY_KEY.get(module)
    return info ? listRows(module).map(row => ({ module, row: row.id, title: `${info.name} · ${row[info.fields[0]]}`, state: row.status })) : []
  })
}

function makeRevision(number: number, body: string, source?: Source): Revision {
  const text = body.trim()
  if (!text || text.length > 60000) throw new Error('正文须为 1 至 60000 字符')
  return { number, body: text, createdAt: now(), state: '草稿', source }
}

export function registerMaterial(title: string, kind: MaterialKind, body: string, source?: Source) {
  const label = title.trim()
  if (!label || label.length > 80) throw new Error('标题须为 1 至 80 字符')
  if (!materialKinds.includes(kind)) throw new Error('材料类别无效')
  return update(ledger => {
    const item = { id: id(), title: label, kind, revisions: [makeRevision(1, body, source)] }
    ledger.materials.push(item)
    append(ledger, '登记材料', item.id)
    return item.id
  })
}

export function reviseMaterial(key: string, body: string, source?: Source) {
  return update(ledger => {
    const item = materialAt(ledger, key)
    const number = item.revisions[item.revisions.length - 1].number + 1
    item.revisions.push(makeRevision(number, body, source))
    append(ledger, '登记修订', item.id)
  })
}

export function changeRelease(key: string, number: number, next: '已核发' | '已撤回') {
  return update(ledger => {
    const revision = revisionAt(materialAt(ledger, key), number)
    if (next === '已核发' && revision.state !== '草稿') throw new Error('只能核发草稿版本')
    if (next === '已撤回' && revision.state !== '已核发') throw new Error('只能撤回已核发版本')
    revision.state = next
    append(ledger, next === '已核发' ? '核发材料' : '撤回核发', key)
  })
}

export function dispatchMaterial(key: string, number: number, desk: Desk) {
  if (!receivingDesks.includes(desk)) throw new Error('接班席无效')
  return update(ledger => {
    const item = materialAt(ledger, key)
    const revision = revisionAt(item, number)
    if (revision.state !== '已核发') throw new Error('该版本当前未核发')
    const transfer: Handover = { id: id(), materialId: key, revision: number, desk, state: '待领取', createdAt: now() }
    ledger.handovers.push(transfer)
    append(ledger, '送交接班席', transfer.id, desk)
    return transfer.id
  })
}

export function receiveHandover(key: string) {
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '待领取') throw new Error('此交接已经受理')
    const material = materialAt(ledger, handover.materialId)
    const revision = revisionAt(material, handover.revision)
    if (revision.state !== '已核发') throw new Error('材料已失去领取资格')
    handover.receipt = { materialTitle: material.title, body: revision.body, revision: revision.number,
      kind: material.kind, source: revision.source, receivedAt: now() }
    handover.state = '已领取'
    append(ledger, '领取材料', key, handover.desk)
  })
}

/** 某笔交接上精确关联的复核意见（同名事项、其他交接的意见不会混入）。 */
export function checksForHandover(ledger: Ledger, handoverId: string): ReceiptCheck[] {
  return ledger.checks.filter(check => check.handoverId === handoverId)
}

export type ConflictSummary = {
  conflict: boolean
  matches: ReceiptCheck[]
  diffs: ReceiptCheck[]
  pendingDiffs: ReceiptCheck[]
}

export function conflictSummary(checks: ReceiptCheck[]): ConflictSummary {
  const matches = checks.filter(check => check.result === '相符')
  const diffs = checks.filter(check => check.result === '有出入')
  return {
    conflict: matches.length > 0 && diffs.length > 0,
    matches,
    diffs,
    pendingDiffs: diffs.filter(check => !check.followUp),
  }
}

export type ResolveOptions = { adoptedCheckId?: string }

export function resolveHandover(key: string, next: '已办结' | '已退回', explanation: string, options: ResolveOptions = {}) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('办理说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (!handover.receipt) throw new Error('尚无领取凭据')
    if (handover.state !== '已领取' && handover.state !== '已暂停') {
      throw new Error('只有已领取或已暂停的交接可以办结或退回')
    }
    const linked = checksForHandover(ledger, handover.id)

    if (next === '已办结') {
      let adopted: ReceiptCheck | undefined
      if (options.adoptedCheckId) {
        adopted = linked.find(check => check.id === options.adoptedCheckId)
        if (!adopted) throw new Error('办结采用的复核意见不属于这笔交接')
        if (adopted.result !== '相符') throw new Error('只能采用相符意见作为办结依据')
      } else {
        // 未显式选择时，默认采用与实收版本一致的那条相符意见（例如核对周三第 1 版的意见）。
        adopted = linked.filter(check => check.result === '相符')
          .find(check => check.receipt?.revision === handover.revision)
          ?? linked.find(check => check.result === '相符')
      }
      const summary = conflictSummary(linked)
      handover.closure = {
        adoptedCheckId: adopted?.id,
        note: reason,
        at: now(),
        conflict: summary.conflict,
        pendingDiscrepancyIds: summary.pendingDiffs.map(check => check.id),
      }
    } else {
      handover.closure = undefined
    }

    handover.state = next
    // 只登记办理说明，绝不改写领取时的实收正文；后续复核结论也只挂在意见上。
    handover.receipt.resolution = reason
    append(ledger, next === '已办结' ? '办结交接' : '退回交接', key, handover.desk)
  })
}

/** 先暂停办结：不产生办结状态，原实收仍可下载，等下一班登记两条意见的结论后沿原事项办结。 */
export function pauseHandover(key: string, explanation: string) {
  const reason = explanation.trim()
  if (!reason || reason.length > 300) throw new Error('暂停说明须为 1 至 300 字符')
  return update(ledger => {
    const handover = handoverAt(ledger, key)
    if (handover.state !== '已领取' || !handover.receipt) throw new Error('只有已领取的交接可以暂停办结')
    handover.state = '已暂停'
    handover.pauseNote = reason
    handover.pausedAt = now()
    append(ledger, '暂停办结', key, handover.desk)
  })
}

export function publicCatalog(ledger: Ledger): CatalogItem[] {
  return ledger.materials.flatMap(material => material.revisions.filter(r => r.state === '已核发').map(revision => ({
    materialId: material.id, title: material.title, kind: material.kind, version: revision.number, body: revision.body,
  })))
}

export function internalReceipt(ledger: Ledger, key: string) {
  const handover = handoverAt(ledger, key)
  if (!handover.receipt) throw new Error('尚无领取凭据')
  return { version: 1, ...handover }
}

export function recordReceiptCheck(input: RecordCheckInput) {
  const explanation = input.note.trim()
  if (!explanation || explanation.length > 300) throw new Error('核对说明须为 1 至 300 字符')
  if (input.result !== '相符' && input.result !== '有出入') throw new Error('核对结论无效')
  const doc = input.receipt
  return update(ledger => {
    const handoverId = doc.handoverId?.trim() || ''
    const materialId = doc.materialId?.trim() || input.reference?.materialId || ''
    const item: ReceiptCheck = {
      id: id(),
      title: doc.materialTitle,
      revision: doc.revision,
      result: input.result,
      note: explanation,
      checkedAt: now(),
      handoverId: handoverId || undefined,
      materialId: materialId || undefined,
      receipt: {
        handoverId,
        materialId,
        title: doc.materialTitle,
        kind: (materialKinds.includes(doc.kind as MaterialKind) ? doc.kind : '简报正文') as MaterialKind,
        revision: doc.revision,
        body: doc.body,
        receivedAt: doc.receivedAt,
      },
      reference: input.reference ? { ...input.reference } : undefined,
    }
    ledger.checks.push(item)
    const eventDesk = ledger.handovers.find(handover => handover.id === handoverId)?.desk
    append(ledger, `回执核对${input.result}`, item.id, eventDesk)
    return item.id
  })
}

/** 下一班打开已登记意见后提交的本次复核结论，回写到同一条意见上。 */
export function registerCheckConclusion(checkId: string, verdict: string, note: string) {
  const conclusionNote = note.trim()
  if (!conclusionNote || conclusionNote.length > 300) throw new Error('复核结论说明须为 1 至 300 字符')
  const conclusionVerdict = verdict.trim().slice(0, 60) || '已登记复核结论'
  return update(ledger => {
    const check = ledger.checks.find(item => item.id === checkId)
    if (!check) throw new Error('没有找到这条复核意见')
    check.followUp = { verdict: conclusionVerdict, note: conclusionNote, at: now() }
    const eventDesk = ledger.handovers.find(handover => handover.id === check.handoverId)?.desk
    append(ledger, '登记复核结论', check.id, eventDesk)
    return check.id
  })
}
