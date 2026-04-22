/**
 * Markdown + JSON emitters for a ReportPayload. Pure data in → strings
 * out. Both the CLI and the demo UI's "Download report" button use these.
 */

import type {
  EvalIntent,
  ReportPayload,
  ScenarioResult,
  Verdict,
} from './types.js'

const VERDICT_ORDER: readonly Verdict[] = ['FAIL', 'PARTIAL', 'UNCLEAR', 'PASS']

const verdictBadge = (v: Verdict): string => {
  switch (v) {
    case 'PASS': return 'PASS'
    case 'PARTIAL': return 'PARTIAL'
    case 'FAIL': return 'FAIL'
    case 'UNCLEAR': return 'UNCLEAR'
  }
}

const countVerdicts = (results: readonly ScenarioResult[]): Record<Verdict, number> => {
  const counts: Record<Verdict, number> = { PASS: 0, PARTIAL: 0, FAIL: 0, UNCLEAR: 0 }
  for (const r of results) counts[r.verdict]++
  return counts
}

const fmt = (n: number, digits = 3): string => {
  if (!Number.isFinite(n)) return String(n)
  return n.toFixed(digits)
}

export const renderReportJson = (payload: ReportPayload): string =>
  JSON.stringify(payload, null, 2)

export const renderReportMarkdown = (payload: ReportPayload): string => {
  const { results, intents, generatedAt, fast } = payload
  const intentById = new Map<string, EvalIntent>(intents.map(i => [i.id, i]))
  const counts = countVerdicts(results)
  const total = results.length

  const out: string[] = []
  out.push(`# Brush evaluation report`)
  out.push('')
  out.push(`Generated: \`${generatedAt}\``)
  out.push(`Mode: \`${fast ? 'fast' : 'full'}\``)
  out.push('')
  out.push('## Summary')
  out.push('')
  out.push(`- Total scenarios: **${total}**`)
  for (const v of VERDICT_ORDER) {
    out.push(`- ${verdictBadge(v)}: **${counts[v]}**`)
  }
  out.push('')

  // Top-level scoreboard table.
  out.push('| # | id | section | setting | verdict |')
  out.push('|---|----|---------|---------|---------|')
  results.forEach((r, idx) => {
    const intent = intentById.get(r.intentId)
    const section = intent?.section ?? '—'
    const setting = intent?.setting ?? '—'
    out.push(`| ${idx + 1} | \`${r.intentId}\` | ${section} | ${setting} | ${verdictBadge(r.verdict)} |`)
  })
  out.push('')

  // Per-scenario detail.
  for (const r of results) {
    const intent = intentById.get(r.intentId)
    if (!intent) continue
    out.push(`## ${verdictBadge(r.verdict)} — \`${intent.id}\``)
    out.push('')
    out.push(`**${intent.section} / ${intent.setting}** · family \`${intent.family}\``)
    out.push('')
    out.push(`> ${intent.intention}`)
    out.push('')
    if (intent.varies.length > 0) {
      out.push(`- Varies: ${intent.varies.map(v => `\`${v}\``).join(', ')}`)
    }
    if (intent.fixed.length > 0) {
      out.push(`- Fixed: ${intent.fixed.map(v => `\`${v}\``).join(', ')}`)
    }
    out.push(`- Sweep values: ${intent.sweepValues.map(v => `\`${String(v)}\``).join(', ')}`)
    out.push(`- Render ok: ${r.renderOk ? 'yes' : 'no'} · duration: ${fmt(r.durationMs, 0)} ms`)
    if (r.notes) out.push(`- Notes: ${r.notes}`)
    if (intent.knownLimitations?.length) {
      out.push('- Known limitations:')
      for (const k of intent.knownLimitations) out.push(`  - ${k}`)
    }
    out.push('')

    if (r.metrics.length > 0) {
      out.push('### Metrics')
      out.push('')
      out.push('| tile | label | meanLum | coverage | stdDev | hue° | sat | R | G | B |')
      out.push('|------|-------|---------|----------|--------|------|-----|---|---|---|')
      for (const m of r.metrics) {
        out.push(
          `| ${m.tileIndex} | ${m.label} | ${fmt(m.meanLuminance)} | ${fmt(m.coverage)} | ${fmt(m.luminanceStdDev)} | ${fmt(m.hueDeg, 1)} | ${fmt(m.saturation)} | ${fmt(m.meanR)} | ${fmt(m.meanG)} | ${fmt(m.meanB)} |`,
        )
      }
      out.push('')
    }

    if (r.checks.length > 0) {
      out.push('### Checks')
      out.push('')
      for (const c of r.checks) {
        out.push(`- ${c.pass ? 'OK' : 'MISS'} · \`${c.signal.kind}\` — ${c.details}`)
      }
      out.push('')
    }

    if (intent.visualReview.length > 0) {
      out.push('### Visual review questions')
      out.push('')
      for (const q of intent.visualReview) out.push(`- ${q}`)
      out.push('')
    }
  }

  out.push('---')
  out.push('')
  out.push('## AI review prompt template')
  out.push('')
  out.push('Feed the above report plus the screenshots in `screenshots/<scenario-id>/` to an AI reviewer with a prompt such as:')
  out.push('')
  out.push('> For each scenario, read the documented intention and the metrics table,')
  out.push('> then look at the row screenshot. Does the render match the intent? Flag')
  out.push('> disagreements between the metric-based verdict and what the image shows.')
  out.push('> For any `FAIL`/`PARTIAL`/`UNCLEAR` scenario, state (a) whether you agree')
  out.push('> with the verdict and (b) what the next tuning step should be.')
  out.push('')
  out.push('Save the review alongside this file as `ai-review.md` so the artifact')
  out.push('directory remains a self-contained iteration snapshot.')
  out.push('')

  return out.join('\n')
}
