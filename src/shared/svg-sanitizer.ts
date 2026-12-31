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

const NAMED_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  colon: ':',
  tab: '\t',
  newline: '\n',
  lpar: '(',
  rpar: ')'
}

function decodeHtmlEntities(input: string): string {
  let prev = ''
  let current = input
  for (let pass = 0; pass < 3 && current !== prev; pass++) {
    prev = current
    current = current
      .replace(/&#x([0-9a-f]+);?/gi, (_, hex: string) => {
        const code = Number.parseInt(hex, 16)
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : ''
      })
      .replace(/&#([0-9]+);?/g, (_, dec: string) => {
        const code = Number.parseInt(dec, 10)
        return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
          ? String.fromCodePoint(code)
          : ''
      })
      .replace(/&([a-z]+);/gi, (full, name: string) => NAMED_ENTITIES[name.toLowerCase()] ?? full)
  }
  return current
}

function isSafeAttrValue(attrLower: string, rawValue: string): boolean {
  const decoded = decodeHtmlEntities(rawValue).trim()
  // Strip control characters and whitespace for scheme inspection
  const compactLower = decoded.replace(/[\u0000-\u0020]+/g, '').toLowerCase()

  if (
    compactLower.includes('javascript:') ||
    compactLower.includes('vbscript:') ||
    compactLower.includes('data:') ||
    compactLower.includes('expression(')
  ) {
    return false
  }
  if (
    compactLower.includes('http://') ||
    compactLower.includes('https://') ||
    compactLower.includes('//')
  ) {
    if (attrLower === 'xmlns' && decoded === 'http://www.w3.org/2000/svg') {
      return true
    }
    return false
  }
  if (compactLower.includes('url(')) {
    // Allow only local fragment references like url(#arrow)
    return /^url\(\s*#[a-zA-Z0-9_-]+\s*\)$/.test(decoded)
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
 * Extracts and strictly whitelist-sanitizes an SVG diagram returned by an LLM or loaded from disk.
 * Removes scripts, event handlers, foreignObject, style tags, class injection, and external URLs.
 */
export function sanitizeSvg(rawInput: string): string {
  const svgMatch = rawInput.match(/<svg\b[\s\S]*?<\/svg\s*>/i)
  if (!svgMatch) {
    throw new Error('Model response did not contain a valid <svg> element')
  }

  let svg = svgMatch[0]

  // Remove XML comments, CDATA, processing instructions
  svg = svg.replace(/<!--[\s\S]*?-->/g, '')
  svg = svg.replace(/<!\[CDATA\[[\s\S]*?\]\]>/gi, '')
  svg = svg.replace(/<\?[\s\S]*?\?>/g, '')

  // Repeatedly strip dangerous elements (handling whitespace in closing tags & nested tag obfuscation)
  let previous = ''
  while (svg !== previous) {
    previous = svg
    for (const tag of STRIP_WITH_CONTENT_TAGS) {
      const paired = new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}\\s*>`, 'gi')
      const selfClosing = new RegExp(`<${tag}\\b[^>]*\\/?>`, 'gi')
      svg = svg.replace(paired, '').replace(selfClosing, '')
    }
  }

  // Filter every remaining tag against the strict whitelist
  let rootSeen = false
  svg = svg.replace(
    /<(\/?)([a-zA-Z][\w:-]*)([^>]*?)(\/?)>/g,
    (_full, closing, tagName, attrs, selfClose) => {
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
    }
  )

  if (!svg.startsWith('<svg') || !svg.endsWith('</svg>')) {
    throw new Error('Sanitized SVG structure is invalid')
  }

  return svg.trim()
}

export function sanitizeSvgSafe(rawInput: string | null | undefined): string | null {
  if (!rawInput) return null
  try {
    return sanitizeSvg(rawInput)
  } catch {
    return null
  }
}
