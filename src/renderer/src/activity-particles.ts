/** Decorative only. Callers decide when the underlying work is active. */
export function activityParticles(): HTMLSpanElement {
  const halo = document.createElement('span')
  halo.className = 'activity-particles'
  halo.setAttribute('aria-hidden', 'true')
  for (let i = 0; i < 9; i++) halo.append(document.createElement('i'))
  return halo
}
