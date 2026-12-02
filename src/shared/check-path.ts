// SPDX-License-Identifier: GPL-3.0-only
/** File criteria may explicitly address external files. Fixtures and artifacts remain relative. */
export function absoluteCheckPathKind(path: string): 'windows' | 'posix' | null {
  if (/^[a-z]:[\\/]/i.test(path) || /^\\\\[^\\/]+[\\/][^\\/]+/.test(path)) return 'windows'
  return path.startsWith('/') ? 'posix' : null
}
export function checkUsesPath(kind: string): boolean {
  return (
    kind.startsWith('file-') ||
    kind.startsWith('directory-') ||
    ['json-equals', 'skill-valid', 'test-suite-valid'].includes(kind)
  )
}
