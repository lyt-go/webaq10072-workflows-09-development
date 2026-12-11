<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import {
  publicCatalog,
  recordReceiptCheck,
  registerCheckConclusion,
  type ReceiptCheck,
} from '@/handover/ledger'
import { useLedger } from '@/handover/useLedger'
import type { ReceiptDocument } from '@/handover/fileReceipt'

const { ledger, notice, error, run } = useLedger()
const receipt = ref<ReceiptDocument>()
const selection = ref(0)
const note = ref('')
const catalog = computed(() => publicCatalog(ledger.value))
const other = computed(() => catalog.value[selection.value])
// 按登记先后排列：另一页追加新意见时，第一条相符记录的位置保持不动（顶边位移为 0）。
const history = computed(() => ledger.value.checks.slice())
const conclusionVerdict = reactive<Record<string, string>>({})
const conclusionNote = reactive<Record<string, string>>({})
let loadRequest = 0

function formatTime(value?: string) {
  return value ? new Date(value).toLocaleString() : ''
}

async function openFile(event: Event) {
  const file = (event.target as HTMLInputElement).files?.[0]
  const current = ++loadRequest
  error.value = ''
  notice.value = ''
  receipt.value = undefined
  if (!file) return
  try {
    const { readReceipt } = await import('@/handover/fileReceipt')
    const next = await readReceipt(file)
    if (current === loadRequest) receipt.value = next
  } catch (cause) {
    if (current === loadRequest) error.value = cause instanceof Error ? cause.message : '回执文件无法打开'
  }
}

function complete(result: ReceiptCheck['result']) {
  const document = receipt.value
  if (!document) return
  const reference = other.value
    ? { materialId: other.value.materialId, title: other.value.title, version: other.value.version, body: other.value.body }
    : undefined
  if (run(() => recordReceiptCheck({ receipt: document, reference, result, note: note.value }), '核对结果已保存')) {
    note.value = ''
  }
}

function submitConclusion(checkId: string) {
  const verdict = conclusionVerdict[checkId] || '确认周三实收可用'
  const conclusion = conclusionNote[checkId] ?? ''
  if (run(() => registerCheckConclusion(checkId, verdict, conclusion), '该意见的本次复核结论已登记')) {
    conclusionNote[checkId] = ''
  }
}
</script>

<template>
  <section class="page handover-page review-page">
    <header class="page-head">
      <div>
        <h2>回执复核</h2>
        <p class="page-desc">打开已领取的本地回执，与发布目录里的参照版本交叉核对；每条意见都会记下实际核过的实收、参照版与正文，并回写到接班办理。</p>
      </div>
    </header>

    <label class="file-label">打开内部回执
      <input type="file" accept="application/json,.json" data-testid="receipt-file-input" @change="openFile" />
    </label>

    <section v-if="receipt" class="handover-card receipt-card" aria-label="回执正文" data-testid="opened-receipt">
      <h3>{{ receipt.materialTitle }} · 实收第 {{ receipt.revision }} 版</h3>
      <p class="handover-body" data-testid="opened-receipt-body">{{ receipt.body }}</p>
      <time :datetime="receipt.receivedAt">{{ formatTime(receipt.receivedAt) }}</time>
      <p v-if="receipt.handoverId" class="evidence-meta">已关联接班交接：{{ receipt.handoverId }}</p>
      <label v-if="catalog.length" class="reference-select">选择参照材料
        <select v-model.number="selection" data-testid="reference-select">
          <option v-for="(item, index) in catalog" :key="`${item.materialId}-${item.version}`" :value="index">
            {{ item.title }} · 第 {{ item.version }} 版
          </option>
        </select>
      </label>
      <p v-if="other" class="reference-body-label">参照第 {{ other.version }} 版正文：</p>
      <p v-if="other" class="handover-body reference-body" data-testid="reference-body">{{ other.body }}</p>
      <p v-else>当前没有可对照的已核发材料</p>
      <label>核对说明
        <input v-model="note" maxlength="300" data-testid="check-note" placeholder="填写这条正式意见的正文" />
      </label>
      <div class="action-row">
        <button class="btn primary" type="button" data-testid="record-match" @click="complete('相符')">记为相符</button>
        <button class="btn" type="button" data-testid="record-diff" @click="complete('有出入')">记录出入</button>
      </div>
    </section>

    <section class="review-history" aria-label="复核历史" data-testid="review-history">
      <h3>复核历史（{{ history.length }} 条，按登记顺序排列）</h3>
      <ul class="handover-list check-history">
        <li v-for="item in history" :key="item.id">
          <details class="check-record" :class="`check-${item.result === '相符' ? 'match' : 'diff'}`" :data-check-id="item.id" :data-testid="`check-record-${item.id}`">
            <summary class="check-summary">
              <span class="result-tag" :class="item.result === '相符' ? 'tag-match' : 'tag-diff'">{{ item.result }}</span>
              <span class="check-line">
                {{ item.title }} · 实收第 {{ item.receipt?.revision ?? item.revision }} 版 ·
                参照第 {{ item.reference?.version ?? '未记录' }} 版 · {{ item.note }}
              </span>
            </summary>
            <div class="check-detail">
              <dl class="opinion-evidence">
                <div>
                  <dt>实际核过的那份实收</dt>
                  <dd>{{ item.receipt?.title ?? item.title }} · 实收第 {{ item.receipt?.revision ?? item.revision }} 版</dd>
                  <dd class="handover-body">{{ item.receipt?.body ?? item.note }}</dd>
                  <dd class="evidence-meta">领取时间 {{ formatTime(item.receipt?.receivedAt ?? item.checkedAt) }}</dd>
                </div>
                <div>
                  <dt>各自参照版与正文</dt>
                  <dd v-if="item.reference">{{ item.reference.title }} · 参照第 {{ item.reference.version }} 版</dd>
                  <dd v-else>登记时未选择参照版本</dd>
                  <dd class="handover-body reference-body">{{ item.reference?.body ?? '（无参照正文）' }}</dd>
                </div>
              </dl>
              <p class="opinion-note"><span class="ev-label">意见正文：</span>{{ item.note }}（{{ formatTime(item.checkedAt) }}）</p>

              <div v-if="item.followUp" class="follow-up-box" data-testid="history-followup">
                <span class="follow-up-tag">下一班复核结论</span>
                <strong>{{ item.followUp.verdict }}</strong>
                <p class="opinion-note">{{ item.followUp.note }}</p>
                <time class="opinion-time">{{ formatTime(item.followUp.at) }}</time>
              </div>

              <form class="conclusion-form" @submit.prevent="submitConclusion(item.id)">
                <label>提交本次复核结论
                  <select v-model="conclusionVerdict[item.id]">
                    <option value="确认周三实收可用">确认周三实收可用</option>
                    <option value="确认出入属实，按新版安排处理">确认出入属实，按新版安排处理</option>
                    <option value="维持原复核意见">维持原复核意见</option>
                    <option value="其他结论">其他结论</option>
                  </select>
                </label>
                <label>结论说明
                  <input v-model="conclusionNote[item.id]" maxlength="300" placeholder="下一班核对两条意见后填写结论" />
                </label>
                <button class="btn" type="submit" :data-testid="`history-conclusion-${item.id}`">提交复核结论</button>
              </form>

              <RouterLink v-if="item.handoverId" class="btn link-btn" :to="{ path: '/handover/desk', query: { handover: item.handoverId } }"
                :data-testid="`open-handover-${item.id}`">从这笔原事项打开接班办理</RouterLink>
            </div>
          </details>
        </li>
        <li v-if="!history.length">暂无回执核对结果</li>
      </ul>
    </section>

    <p v-if="notice" role="status" class="desk-notice">{{ notice }}</p>
    <p v-if="error" role="alert" class="error-text">{{ error }}</p>
  </section>
</template>
