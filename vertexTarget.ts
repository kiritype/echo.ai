// The URL is the persisted connection identity. Never send ADC to an editable host.
export function vertexUrl(project: string, location: string) {
  if (
    !/^(?:[a-z][a-z0-9-]{4,28}[a-z0-9]|\d{5,20})$/.test(project) ||
    !/^(?:global|[a-z]+(?:-[a-z]+)+\d{1,2})$/.test(location)
  )
    return ''
  const host = (location === 'global' ? '' : location + '-') + 'aiplatform.googleapis.com'
  return `https://${host}/v1/projects/${project}/locations/${location}/publishers/google`
}

export function vertexTarget(url: string) {
  const [, project, location] = url.match(/\/projects\/([^/]+)\/locations\/([^/]+)\//) ?? []
  if (!project || !location || vertexUrl(project, location) !== url) return null
  return { project, location }
}
