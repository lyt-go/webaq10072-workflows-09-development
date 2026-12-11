<script setup lang="ts">
import { computed, reactive, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import {
  checksForHandover,
  conflictSummary,
  internalReceipt,
  pauseHandover,
  receiveHandover,
  registerCheckConclusion,
  resolveHandover,
  type DeskFilter,
  type ReceiptCheck,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'

const { ledger, notice, error, run } = useLedger()
const route = useRoute()
const desk = ref<DeskFilter>('早班')
const selected = ref(typeof route.query.handover === 'string' ? route.query.handover : '')
const explanation = ref('')
const adoptedCheckId = ref('')
const conclusionVerdict = reactive<Record<string, string>>({})
const conclusionNote = reactive<Record<string, string>>({})

const allTransfers = computed(() => ledger.value.handovers)
const transfers = computed(() => allTransfers.value.filter(r => desk.value === '全部' || r.desk === desk.value))
// 详情始终按 id 取原事项：深链或切换席位筛选时，已打开的原事项仍可看到。
const active = computed(() => allTransfers.value.find(r => r.id === selected.value))
const opinions = computed<ReceiptCheck[]>(() => active.value ? checksForHandover(ledger.value, active.value.id) : [])
const matchOpinions = computed(() => opinions.value.filter(item => item.result === '相符'))
const conflict = computed(() => conflictSummary(opinions.value))
const adoptedOpinion = computed(() => opinions.value.find(item => item.id === active.value?.closure?.adoptedCheckId))
const conflictByHandover = computed(() => {
  const map = new Map<string, boolean>()
  for (const handover of allTransfers.value) {
    map.set(handover.id, conflictSummary(checksForHandover(ledger.value, handover.id)).conflict)
  }
  return map
})

const title = (key: string) => ledger.value.materials.find(r => r.id === key)?.title ?? '已归档材料'
const formatTime = (value?: string) => value ? new Date(value).toLocaleString() : ''

function defaultAdopted(handoverId: string) {
  const linked = checksForHandover(ledger.value, handoverId)
  const current = active.value
  const preferred = linked.filter(item => item.result === '相符')
    .find(item => current && item.receipt?.revision === current.revision)
    ?? linked.find(item => item.result === '相符')
  adoptedCheckId.value = preferred?.id ?? ''
}

function selectHandover(key: string) {
  selected.value = key
  explanation.value = ''
  defaultAdopted(key)
}

watch(() => active.value?.id, (key) => {
  explanation.value = ''
  if (key) defaultAdopted(key)
  else adoptedCheckId.value = ''
})

function changeDesk() {
  selected.value = ''
  explanation.value = ''
  adoptedCheckId.value = ''
}

function resolve(next: '已办结' | '已退回') {
  // 重复提交保护：同一事项已离开可办理状态时，后续点击直接忽略（领域层也有状态校验兜底）。
  if (!active.value || (next === '已办结' ? active.value.state === '已办结' : active.value.state === '已退回')) return
  const options = next === '已办结' && adoptedCheckId.value ? { adoptedCheckId: adoptedCheckId.value } : {}
  const message = next === '已办结' ? '原事项已办结，采用意见已记录' : '办理结果已登记'
  if (run(() => { resolveHandover(selected.value, next, explanation.value, options); return true }, message)) {
    explanation.value = ''
  }
}

function pause() {
  if (!active.value || active.value.state !== '已领取') return
  if (run(() => { pauseHandover(selected.value, explanation.value); return true }, '已暂停办结，等待下一班复核意见结论')) {
    explanation.value = ''
  }
}

function submitConclusion(checkId: string) {
  const verdict = conclusionVerdict[checkId] || '确认周三实收可用'
  const note = conclusionNote[checkId] ?? ''
  if (run(() => { registerCheckConclusion(checkId, verdict, note); return true }, '本次复核结论已回写到原事项')) {
    conclusionNote[checkId] = ''
  }
}

async function exportReceipt() {
  const { downloadJson } = await import('@/handover/download')
  run(() => downloadJson('handover-receipt.json', internalReceipt(ledger.value, selected.value)), '内部回执已生成')
}
</script>

<template>
  <section class="page handover-page handover-desk-page">
    <header class="page-head">
      <div>
        <h2>接班办理</h2>
        <p class="page-desc">领取已核发材料、核对实收正文；回执复核的正式意见会回写到这里，并按冲突规则决定办结方式。</p>
      </div>
    </header>

    <label class="desk-filter">值守席
      <select v-model="desk" @change="changeDesk">
        <option value="早班">早班</option>
        <option value="晚班">晚班</option>
        <option value="发布值守">发布值守</option>
        <option value="全部">全部席位（查找原事项）</option>
      </select>
    </label>

    <ul class="handover-list handover-pick-list">
      <li v-for="item in transfers" :key="item.id">
        <button
          class="btn handover-pick"
          :class="{ 'is-selected': item.id === selected }"
          type="button"
          :data-testid="`handover-pick-${item.id}`"
          @click="selectHandover(item.id)"
        >{{ title(item.materialId) }} · 第 {{ item.revision }} 版</button>
        <span class="state-tag" :data-state="item.state">{{ item.state }}</span>
        <span v-if="conflictByHandover.get(item.id)" class="warn-tag" data-testid="list-conflict-mark">意见冲突</span>
      </li>
      <li v-if="!transfers.length">这个席位暂无交接</li>
    </ul>

    <section v-if="active" class="handover-card handover-detail" aria-label="本次交接" :data-handover-id="active.id" data-testid="handover-detail">
      <h3>{{ title(active.materialId) }} · {{ active.state }}</h3>

      <button v-if="active.state === '待领取'" class="btn primary" type="button" data-testid="receive-handover"
        @click="run(() => receiveHandover(selected), '已领取材料')">领取材料</button>

      <template v-if="active.receipt">
        <div class="receipt-block" data-testid="actual-receipt">
          <h4>第 {{ active.receipt.revision }} 版实收正文（已下载的实收回执）</h4>
          <p class="handover-body" data-testid="receipt-body">{{ active.receipt.body }}</p>
          <p v-if="active.receipt.source" class="evidence-meta">来源 {{ active.receipt.source.title }} · {{ active.receipt.source.state }}</p>
          <p class="evidence-meta">实收领取时间：{{ formatTime(active.receipt.receivedAt) }}</p>
          <button class="btn" type="button" data-testid="download-receipt" @click="exportReceipt">下载内部回执</button>
        </div>
      </template>

      <section class="opinion-panel" aria-label="回执复核意见回写" data-testid="opinion-panel">
        <h4>回执复核结论回写 · 共 {{ opinions.length }} 条正式意见</h4>
        <p v-if="!opinions.length" class="muted opinion-empty">这笔交接还没有关联的回执复核意见。可在「回执复核」打开下载的内部回执，选择参照版本后登记相符或出入。</p>

        <article
          v-for="opinion in opinions"
          :key="opinion.id"
          class="opinion-card"
          :class="opinion.result === '相符' ? 'is-match' : 'is-diff'"
          :data-testid="`opinion-${opinion.id}`"
        >
          <header class="opinion-head">
            <span class="result-tag" :class="opinion.result === '相符' ? 'tag-match' : 'tag-diff'">{{ opinion.result }}</span>
            <strong class="opinion-title">{{ opinion.title }}</strong>
            <span class="opinion-version">实收第 {{ opinion.receipt?.revision ?? opinion.revision }} 版</span>
            <time class="opinion-time">{{ formatTime(opinion.checkedAt) }}</time>
            <span v-if="adoptedOpinion?.id === opinion.id" class="adopted-tag" data-testid="adopted-opinion">办结采用</span>
          </header>

          <dl class="opinion-evidence">
            <div>
              <dt>实际核过的那份实收</dt>
              <dd class="handover-body" data-testid="opinion-receipt-body">{{ opinion.receipt?.body ?? opinion.note }}</dd>
              <dd class="evidence-meta">领取时间 {{ formatTime(opinion.receipt?.receivedAt) }} · 回执编号 {{ opinion.handoverId || '未关联' }}</dd>
            </div>
            <div>
              <dt>各自参照版</dt>
              <dd>
                <template v-if="opinion.reference">
                  {{ opinion.reference.title }} · 参照第 {{ opinion.reference.version }} 版
                </template>
                <template v-else>未记录参照版本（旧记录）</template>
              </dd>
              <dd class="handover-body reference-body" data-testid="opinion-reference-body">{{ opinion.reference?.body ?? '（无参照正文）' }}</dd>
            </div>
          </dl>

          <p class="opinion-note"><span class="ev-label">意见正文（核对说明）：</span>{{ opinion.note }}</p>

          <div v-if="opinion.followUp" class="follow-up-box" data-testid="opinion-followup">
            <span class="follow-up-tag">下一班复核结论</span>
            <strong>{{ opinion.followUp.verdict }}</strong>
            <p class="opinion-note">{{ opinion.followUp.note }}</p>
            <time class="opinion-time">{{ formatTime(opinion.followUp.at) }}</time>
          </div>

          <form class="conclusion-form" @submit.prevent="submitConclusion(opinion.id)">
            <label>本次复核结论
              <select v-model="conclusionVerdict[opinion.id]">
                <option value="确认周三实收可用">确认周三实收可用</option>
                <option value="确认出入属实，按新版安排处理">确认出入属实，按新版安排处理</option>
                <option value="维持原复核意见">维持原复核意见</option>
                <option value="其他结论">其他结论</option>
              </select>
            </label>
            <label>结论说明
              <input v-model="conclusionNote[opinion.id]" maxlength="300" placeholder="打开这条意见后，填写下一班本次复核结论" />
            </label>
            <button class="btn" type="submit" :data-testid="`submit-conclusion-${opinion.id}`">提交复核结论</button>
          </form>
        </article>

        <!-- 冲突说明放在意见卡片之后：另一页追加新意见时，上方已有的记录顶边不被插入的提示推移动。 -->
        <div v-if="conflict.conflict" class="conflict-banner" role="note" data-testid="conflict-banner">
          <p><strong>同一笔实收上的意见相互冲突：</strong>
            {{ conflict.matches.length }} 条相符核对的是原来的安排（实收第 {{ active.receipt?.revision }} 版，参照
            第 {{ conflict.matches[0]?.reference?.version ?? conflict.matches[0]?.revision }} 版）；
            {{ conflict.diffs.length }} 条有出入参照新发布的版本（第 {{ conflict.diffs[0]?.reference?.version ?? '?' }} 版）。</p>
          <p class="banner-evidence">原安排参照正文：「{{ conflict.matches[0]?.reference?.body ?? conflict.matches[0]?.receipt?.body }}」</p>
          <p class="banner-evidence">新安排参照正文：「{{ conflict.diffs[0]?.reference?.body ?? '未记录参照正文' }}」</p>
          <p>值班处两种办理都接受：可按已核实的第 {{ active.receipt?.revision }} 版（周三安排）当场办结，把未复核的周四出入交下一班继续复核；
            也可先「暂停办结」，等下一班核对两条意见并登记结论后，再沿这笔原事项办结。</p>
        </div>
      </section>

      <div v-if="active.state === '已领取' || active.state === '已暂停'" class="handover-form resolve-form" data-testid="resolve-form">
        <label>办理说明
          <input v-model="explanation" maxlength="300"
            :placeholder="active.state === '已暂停' ? '下一班已核对意见，填写办结说明后沿原事项办结' : '填写办理说明（冲突时写明按哪一版安排办结）'" />
        </label>
        <label v-if="matchOpinions.length" class="adopt-label">办结采用的相符意见
          <select v-model="adoptedCheckId" data-testid="adopted-select">
            <option value="">不指定具体意见</option>
            <option v-for="item in matchOpinions" :key="item.id" :value="item.id">
              {{ item.result }} · 实收第 {{ item.receipt?.revision ?? item.revision }} 版 · 参照第 {{ item.reference?.version ?? item.revision }} 版 · {{ item.note.slice(0, 24) }}
            </option>
          </select>
        </label>
        <div class="action-row">
          <button class="btn primary" type="button" data-testid="close-handover" @click="resolve('已办结')">办结交接</button>
          <button v-if="active.state === '已领取'" class="btn warn-btn" type="button" data-testid="pause-handover" @click="pause">暂停办结</button>
          <button class="btn" type="button" data-testid="return-handover" @click="resolve('已退回')">退回交接</button>
        </div>
        <p v-if="active.state === '已暂停'" class="pause-hint" data-testid="pause-hint">
          已暂停办结：这次办结尝试没有产生办结，原实收仍可下载；下一班在上方两条意见上登记结论、确认周三实收可用后，可直接在本事项办结。
        </p>
      </div>

      <div v-if="active.state === '已办结'" class="closure-summary" data-testid="closure-summary">
        <p><strong>原事项已办结（只办结一次）。</strong></p>
        <p v-if="adoptedOpinion">办结采用的意见：{{ adoptedOpinion.result }} · 参照第 {{ adoptedOpinion.reference?.version ?? adoptedOpinion.revision }} 版 · {{ adoptedOpinion.note }}</p>
        <p>办理说明：{{ active.receipt?.resolution }}</p>
        <p v-if="active.closure?.conflict" class="muted">办结时存在冲突意见；未复核的出入仍保留在上方意见卡片中，下一班可继续登记结论，已办结回执不会随之改写。</p>
      </div>
      <div v-if="active.state === '已退回'" class="closure-summary">
        <p><strong>原事项已退回。</strong>办理说明：{{ active.receipt?.resolution }}</p>
      </div>
      <p v-if="active.state === '已暂停' && active.pauseNote" class="pause-record">暂停说明：{{ active.pauseNote }}（{{ formatTime(active.pausedAt) }}）</p>
    </section>

    <p v-if="notice" role="status" class="desk-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
