/**
 * Inline Brush Eval intent panel — renders each eval intent
 * relevant to a wizard step as a compact card showing the
 * intention, the sweep values, the machine-checkable signals, and
 * the visual-review prompts. A button on each card switches to the
 * Brush Eval tab and selects that intent (via a CustomEvent that
 * `main.ts` listens for).
 *
 * The panel is documentation + cross-link, not an inline runtime —
 * running an intent fully requires a real WebGL canvas + workbench,
 * which is what the dedicated Brush Eval tab is for.
 */

import { listIntents } from '../../eval/intent-registry.js'
import type { EvalIntent, Signal } from '../../eval/types.js'
import { el, button } from './dom-helpers.js'

export type EvalIntentPanelDeps = {
  readonly container: HTMLElement
  readonly intentIds: readonly string[]
}

export type EvalIntentPanel = {
  refresh(intentIds: readonly string[]): void
  dispose(): void
}

export const TUNING_OPEN_EVAL_INTENT_EVENT = 'tuning-wizard:open-eval-intent'

const formatSignal = (s: Signal): string => {
  switch (s.kind) {
    case 'monotonic':
      return `${s.kind} ${s.axis} ${s.direction}${s.minTau ? ` (τ≥${s.minTau})` : ''}`
    case 'distinctness':
      return `${s.kind} on ${s.axis}, min Δ ${s.minPairwiseDelta}`
    case 'coverage':
      return `coverage${s.tileIndex !== undefined ? ` tile ${s.tileIndex}` : ''}${s.min !== undefined ? ` ≥ ${s.min}` : ''}${s.max !== undefined ? ` ≤ ${s.max}` : ''}`
    case 'variance':
      return `variance tile ${s.tileIndex} ${s.axis}${s.min !== undefined ? ` ≥ ${s.min}` : ''}${s.max !== undefined ? ` ≤ ${s.max}` : ''}`
    case 'hue-within':
      return `hue tile ${s.tileIndex} ≈ ${s.expectedHueDeg}° ±${s.toleranceDeg}°`
    case 'luminance-within':
      return `luminance tile ${s.tileIndex} in [${s.min}, ${s.max}]`
    case 'distinct-from':
      return `distinct tiles ${s.a}/${s.b} on ${s.axis}, min Δ ${s.minDelta}`
  }
}

const renderIntentCard = (intent: EvalIntent): HTMLElement => {
  const card = el('div', { className: 'tw-eval-card' })
  const title = el('div', { className: 'tw-eval-title-row' })
  title.append(el('strong', { className: 'tw-eval-title' }, [`${intent.section} · ${intent.setting}`]))
  const family = el('span', { className: 'tw-eval-family' }, [intent.family])
  title.append(family)
  card.append(title)
  card.append(el('p', { className: 'tw-text-soft' }, [intent.intention]))

  if (intent.sweepValues.length > 0) {
    card.append(el('p', { className: 'tw-text-muted tw-eval-meta' }, [
      `Sweep: ${intent.sweepValues.join(', ')}`,
    ]))
  }

  if (intent.signals.length > 0) {
    const sigWrap = el('div', { className: 'tw-eval-signals' })
    sigWrap.append(el('span', { className: 'tw-eval-meta-label' }, ['Signals']))
    const ul = el('ul', { className: 'tw-bullet-list' })
    for (const s of intent.signals) {
      ul.append(el('li', { className: 'tw-text-muted' }, [formatSignal(s)]))
    }
    sigWrap.append(ul)
    card.append(sigWrap)
  }

  if (intent.visualReview.length > 0) {
    const vrWrap = el('div', { className: 'tw-eval-visual-review' })
    vrWrap.append(el('span', { className: 'tw-eval-meta-label' }, ['Visual review']))
    const ul = el('ul', { className: 'tw-bullet-list' })
    for (const q of intent.visualReview) {
      ul.append(el('li', { className: 'tw-text-muted' }, [q]))
    }
    vrWrap.append(ul)
    card.append(vrWrap)
  }

  if (intent.knownLimitations && intent.knownLimitations.length > 0) {
    card.append(el('p', { className: 'tw-text-warning' }, [
      `Known limitations: ${intent.knownLimitations.join('; ')}`,
    ]))
  }

  card.append(button('Open in Brush Eval', () => {
    window.dispatchEvent(new CustomEvent(TUNING_OPEN_EVAL_INTENT_EVENT, {
      detail: { intentId: intent.id },
    }))
  }, { className: 'tw-btn' }))

  return card
}

export const createEvalIntentPanel = (deps: EvalIntentPanelDeps): EvalIntentPanel => {
  const intentsById = new Map(listIntents().map(i => [i.id, i] as const))
  let intentIds = deps.intentIds

  const buildLayout = (): void => {
    while (deps.container.firstChild) deps.container.removeChild(deps.container.firstChild)
    if (intentIds.length === 0) return
    const root = el('section', { className: 'tw-eval-panel' })
    const head = el('div')
    head.append(el('h3', { className: 'tw-card-h3' }, ['Brush eval intents']))
    head.append(el('p', { className: 'tw-text-muted' }, [
      'Documented intentions + machine-checkable signals from the Brush Eval registry. '
      + 'Click "Open in Brush Eval" to run the full sweep with verdicts.',
    ]))
    root.append(head)
    const list = el('div', { className: 'tw-eval-list' })
    for (const id of intentIds) {
      const intent = intentsById.get(id)
      if (!intent) continue
      list.append(renderIntentCard(intent))
    }
    root.append(list)
    deps.container.append(root)
  }

  buildLayout()

  return {
    refresh: nextIds => {
      intentIds = nextIds
      buildLayout()
    },
    dispose: () => {
      while (deps.container.firstChild) deps.container.removeChild(deps.container.firstChild)
    },
  }
}
