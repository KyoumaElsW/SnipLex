const ALLOWED_TAGS = new Set([
  'svg',
  'g',
  'path',
  'circle',
  'ellipse',
  'rect',
  'line',
  'polyline',
  'polygon',
  'text',
  'tspan',
  'defs',
  'lineargradient',
  'radialgradient',
  'stop',
  'marker',
  'title',
  'desc'
])

const STRIP_WITH_CONTENT_TAGS = [
  'script',
  'foreignobject',
  'style',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'animate',
  'animatemotion',
  'animatetransform',
  'set'
]

const ALLOWED_ATTRS = new Set([
  'viewbox',
  'width',
  'height',
  'xmlns',
  'fill',
  'stroke',
  'stroke-width',
  'stroke-linecap',
  'stroke-linejoin',
  'stroke-dasharray',
  'stroke-dashoffset',
  'paint-order',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'd',
  'cx',
  'cy',
  'r',
  'rx',
  'ry',
  'x',
  'y',
  'x1',
  'y1',
  'x2',
  'y2',
  'dx',
  'dy',
  'points',
  'transform',
  'font-size',
  'font-weight',
  'font-family',
  'text-anchor',
  'dominant-baseline',
  'id',
  'offset',
  'stop-color',
  'stop-opacity',
  'marker-end',
  'marker-start',
  'marker-mid',
  'markerwidth',
  'markerheight',
  'refx',
  'refy',
  'orient',
  'class',
  'preserveaspectratio'
])

const CANONICAL_ATTR_NAMES: Record<string, string> = {
  viewbox: 'viewBox',
  markerwidth: 'markerWidth',
  markerheight: 'markerHeight',
  refx: 'refX',
  refy: 'refY',
  preserveaspectratio: 'preserveAspectRatio'
}

const CANONICAL_TAG_NAMES: Record<string, string> = {
  lineargradient: 'linearGradient',
  radialgradient: 'radialGradient'
}

function isSafeAttrValue(attrLower: string, rawValue: string): boolean {
  const trimmed = rawValue.trim()
  const lower = trimmed.toLowerCase()

  if (lower.includes('javascript:') || lower.includes('vbscript:') || lower.includes('data:')) {
    return false
  }
  if (lower.includes('http://') || lower.includes('https://') || lower.includes('//')) {
    // Allow standard SVG namespace URI only on xmlns
    if (attrLower === 'xmlns' && trimmed === 'http://www.w3.org/2000/svg') {
      return true
    }
    return false
  }
  if (lower.includes('url(')) {
    // Allow only local fragment references like url(#arrow)
    return /^url\(\s*#[a-zA-Z0-9_-]+\s*\)$/.test(trimmed)
  }
  if (lower.includes('expression(')) {
    return false
  }
  return true
}

function sanitizeAttributes(rawAttrs: string, isRootSvg: boolean): string {
  const attrRegex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  const kept: string[] = []
  let hasViewBox = false
  let hasXmlns = false

  let match: RegExpExecArray | null
  while ((match = attrRegex.exec(rawAttrs)) !== null) {
    const rawName = match[1]
    const lowerName = rawName.toLowerCase()
    const value = match[2] ?? match[3] ?? ''

    if (lowerName.startsWith('on')) continue
    if (lowerName === 'href' || lowerName === 'xlink:href' || lowerName === 'style') continue
    if (!ALLOWED_ATTRS.has(lowerName)) continue
    if (!isSafeAttrValue(lowerName, value)) continue

    const canonicalName = CANONICAL_ATTR_NAMES[lowerName] ?? lowerName
    if (lowerName === 'viewbox') hasViewBox = true
    if (lowerName === 'xmlns') hasXmlns = true

    const escaped = value.replace(/"/g, '&quot;')
    kept.push(`${canonicalName}="${escaped}"`)
  }

  if (isRootSvg) {
    if (!hasXmlns) kept.unshift('xmlns="http://www.w3.org/2000/svg"')
    if (!hasViewBox) kept.push('viewBox="0 0 360 220"')
  }

  return kept.length > 0 ? ' ' + kept.join(' ') : ''
}

/**
 * Extracts and strictly whitelist-sanitizes an SVG diagram returned by an LLM.
 * Removes scripts, event handlers, foreignObject, style tags, and external URLs.
 */
export function sanitizeSvg(rawInput: string): string {
  const svgMatch = rawInput.match(/<svg\b[\s\S]*?<\/svg>/i)
  if (!svgMatch) {
    throw new Error('Model response did not contain a valid <svg> element')
  }

  let svg = svgMatch[0]

  // Remove XML comments, CDATA, processing instructions
  svg = svg.replace(/<!--[\s\S]*?-->/g, '')
  svg = svg.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
  svg = svg.replace(/<\?[\s\S]*?\?>/g, '')

  // Remove dangerous elements along with their full inner contents
  for (const tag of STRIP_WITH_CONTENT_TAGS) {
    const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi')
    const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi')
    svg = svg.replace(paired, '').replace(selfClosing, '')
  }

  // Filter every remaining tag against the strict whitelist
  let rootSeen = false
  svg = svg.replace(/<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g, (_full, closing, tagName, attrs, selfClose) => {
    const lowerTag = String(tagName).toLowerCase()
    if (!ALLOWED_TAGS.has(lowerTag)) {
      return ''
    }

    const canonicalTag = CANONICAL_TAG_NAMES[lowerTag] ?? lowerTag
    if (closing === '/') {
      return `</${canonicalTag}>`
    }

    const isRootSvg = lowerTag === 'svg' && !rootSeen
    if (isRootSvg) rootSeen = true
    const cleanAttrs = sanitizeAttributes(String(attrs ?? ''), isRootSvg)
    return `<${canonicalTag}${cleanAttrs}${selfClose === '/' ? ' /' : ''}>`
  })

  if (!svg.startsWith('<svg') || !svg.endsWith('</svg>')) {
    throw new Error('Sanitized SVG structure is invalid')
  }

  return svg.trim()
}
