// SPDX-License-Identifier: GPL-3.0-only
import { t } from './i18n'
import type { UiLanguage } from './desktop'
import type { SkillTestBatch, SkillTestCaseResult, TestEvidence } from './skill-tests'
export function evidenceLabel(e: TestEvidence, index: number, language?: UiLanguage): string {
  let tool = ''
  if (e.kind === 'tool')
    try {
      const value = JSON.parse(e.text)
      if (typeof value.tool === 'string') tool = value.tool
    } catch {}
  return (
    t(e.kind === 'tool' ? 'Результат инструмента' : 'Сообщение', language) +
    ' ' +
    (index + 1) +
    (tool ? ' · ' + tool : '')
  )
}
export function variantLabel(
  batch: SkillTestBatch,
  result: SkillTestCaseResult,
  language?: UiLanguage
): string {
  return result.variant === 'candidate'
    ? t('Тестируемый скилл', language)
    : result.variant === 'reference'
      ? t(
          batch.suiteSnapshot?.comparison?.kind === 'without-skill'
            ? 'Без скилла'
            : 'Версия для сравнения',
          language
        )
      : ''
}
export function comparisonPairs(
  batch: SkillTestBatch
): { name: string; candidate: SkillTestCaseResult; reference: SkillTestCaseResult }[] {
  return batch.cases
    .filter((c) => c.variant === 'candidate')
    .flatMap((candidate) => {
      const reference = batch.cases.find(
        (c) => c.variant === 'reference' && c.scenarioId === candidate.scenarioId
      )
      return reference ? [{ name: candidate.name, candidate, reference }] : []
    })
}
export function resultScore(result: SkillTestCaseResult): string {
  const checks = result.checks ?? [],
    assessments = result.assessments ?? []
  const passed =
    checks.filter((c) => c.passed).length + assessments.filter((a) => a.status === 'passed').length
  return passed + '/' + (checks.length + assessments.length)
}

/** Human acceptance determines the displayed final verdict; automatic evidence is retained. */
export function effectiveCaseStatus(result: SkillTestCaseResult): SkillTestCaseResult['status'] {
  if (result.status === 'running' || result.status === 'queued') return result.status
  return result.manualReview?.verdict ?? result.status
}
