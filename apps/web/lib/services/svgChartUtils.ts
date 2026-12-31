/**
 * Self-contained SVG geometry, curve interpolation, radial partition, and circle-packing
 * utilities ported from the AgentCloud Demo HTML (`agentcloud-demo_(1).html`).
 */

/**
 * Generates a smooth monotone-x cubic Bezier SVG path (`M...C...`) or area path (`M...C...L...Z`)
 * from an array of `[x, y]` coordinates.
 */
export function buildMonotoneAreaAndLine(
  points: [number, number][],
  baselineY: number
): { linePath: string; areaPath: string } {
  if (points.length === 0) {
    return { linePath: '', areaPath: '' };
  }
  if (points.length === 1) {
    const [x, y] = points[0];
    return {
      linePath: `M${x.toFixed(1)},${y.toFixed(1)}`,
      areaPath: `M${x.toFixed(1)},${baselineY.toFixed(1)}L${x.toFixed(1)},${y.toFixed(1)}L${x.toFixed(1)},${baselineY.toFixed(1)}Z`,
    };
  }

  const n = points.length;
  const dx: number[] = [];
  const dy: number[] = [];
  const m: number[] = [];

  for (let i = 0; i < n - 1; i++) {
    const dxi = points[i + 1][0] - points[i][0];
    const dyi = points[i + 1][1] - points[i][1];
    dx.push(dxi);
    dy.push(dyi);
    m.push(dxi === 0 ? 0 : dyi / dxi);
  }

  const tangents: number[] = new Array(n).fill(0);
  tangents[0] = m[0];
  tangents[n - 1] = m[n - 2];

  for (let i = 1; i < n - 1; i++) {
    if (m[i - 1] * m[i] <= 0) {
      tangents[i] = 0;
    } else {
      tangents[i] = (m[i - 1] + m[i]) / 2;
    }
  }

  // Fritsch-Carlson monotonicity constraint
  for (let i = 0; i < n - 1; i++) {
    if (m[i] === 0) {
      tangents[i] = 0;
      tangents[i + 1] = 0;
    } else {
      const alpha = tangents[i] / m[i];
      const beta = tangents[i + 1] / m[i];
      const h = Math.hypot(alpha, beta);
      if (h > 3) {
        const t = 3 / h;
        tangents[i] = t * alpha * m[i];
        tangents[i + 1] = t * beta * m[i];
      }
    }
  }

  let lineCmd = `M${points[0][0].toFixed(1)},${points[0][1].toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const [x0, y0] = points[i];
    const [x1, y1] = points[i + 1];
    const h = dx[i] / 3;
    const cp1x = x0 + h;
    const cp1y = y0 + tangents[i] * h;
    const cp2x = x1 - h;
    const cp2y = y1 - tangents[i + 1] * h;
    lineCmd += `C${cp1x.toFixed(1)},${cp1y.toFixed(1)},${cp2x.toFixed(1)},${cp2y.toFixed(1)},${x1.toFixed(1)},${y1.toFixed(1)}`;
  }

  const firstX = points[0][0];
  const lastX = points[n - 1][0];
  const areaCmd = `${lineCmd}L${lastX.toFixed(1)},${baselineY.toFixed(1)}L${firstX.toFixed(1)},${baselineY.toFixed(1)}Z`;

  return { linePath: lineCmd, areaPath: areaCmd };
}

/**
 * Generates an SVG annular sector (sunburst arc) path from startAngle to endAngle (in radians,
 * where 0 is 12 o'clock, matching D3 arc convention) with innerRadius and outerRadius.
 */
export function buildSunburstArcPath(
  startAngle: number,
  endAngle: number,
  innerRadius: number,
  outerRadius: number,
  padAngle = 0.014
): string {
  const span = Math.max(0, endAngle - startAngle);
  if (span <= 0.001) return '';

  const halfPad = Math.min(padAngle / 2, span / 3);
  const a0 = startAngle + halfPad - Math.PI / 2;
  const a1 = endAngle - halfPad - Math.PI / 2;

  if (a1 <= a0) return '';

  const r0 = Math.max(0, innerRadius);
  const r1 = Math.max(r0 + 1, outerRadius);

  const x0o = Math.cos(a0) * r1;
  const y0o = Math.sin(a0) * r1;
  const x1o = Math.cos(a1) * r1;
  const y1o = Math.sin(a1) * r1;

  const x0i = Math.cos(a1) * r0;
  const y0i = Math.sin(a1) * r0;
  const x1i = Math.cos(a0) * r0;
  const y1i = Math.sin(a0) * r0;

  const largeArc = a1 - a0 > Math.PI ? 1 : 0;

  if (r0 <= 0.5) {
    return `M0,0L${x0o.toFixed(2)},${y0o.toFixed(2)}A${r1.toFixed(2)},${r1.toFixed(2)},0,${largeArc},1,${x1o.toFixed(2)},${y1o.toFixed(2)}Z`;
  }

  return [
    `M${x0o.toFixed(2)},${y0o.toFixed(2)}`,
    `A${r1.toFixed(2)},${r1.toFixed(2)},0,${largeArc},1,${x1o.toFixed(2)},${y1o.toFixed(2)}`,
    `L${x0i.toFixed(2)},${y0i.toFixed(2)}`,
    `A${r0.toFixed(2)},${r0.toFixed(2)},0,${largeArc},0,${x1i.toFixed(2)},${y1i.toFixed(2)}`,
    'Z',
  ].join('');
}

export interface SunburstNodeData {
  name: string;
  comp?: string;
  cat?: string;
  value?: number;
  children?: SunburstNodeData[];
}

export interface PartitionedSunburstArc {
  name: string;
  comp?: string;
  cat?: string;
  depth: number;
  value: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
  path: string;
}

/**
 * Computes a radial partition layout (depth 1..3) for the Evidence Sunburst chart.
 */
export function computeSunburstPartition(
  root: SunburstNodeData,
  maxRadius: number
): PartitionedSunburstArc[] {
  interface InternalNode {
    data: SunburstNodeData;
    depth: number;
    value: number;
    children: InternalNode[];
    x0: number;
    x1: number;
    y0: number;
    y1: number;
  }

  function buildHierarchy(node: SunburstNodeData, depth: number): InternalNode {
    const children = (node.children || []).map((c) => buildHierarchy(c, depth + 1));
    const value =
      children.length > 0
        ? children.reduce((sum, c) => sum + c.value, 0)
        : Math.max(1, node.value ?? 1);
    return {
      data: node,
      depth,
      value,
      children,
      x0: 0,
      x1: 0,
      y0: 0,
      y1: 0,
    };
  }

  const hierarchy = buildHierarchy(root, 0);
  const maxDepth = 3;
  const ringStep = (maxRadius - 32) / maxDepth;

  function assignAngles(node: InternalNode, startAngle: number, endAngle: number) {
    node.x0 = startAngle;
    node.x1 = endAngle;
    node.y0 = node.depth === 0 ? 0 : 32 + (node.depth - 1) * ringStep;
    node.y1 = node.depth === 0 ? 32 : 32 + node.depth * ringStep - 2;

    if (node.children.length === 0 || node.value <= 0) return;

    let cursor = startAngle;
    const span = endAngle - startAngle;
    for (const child of node.children) {
      const childSpan = (child.value / node.value) * span;
      assignAngles(child, cursor, cursor + childSpan);
      cursor += childSpan;
    }
  }

  assignAngles(hierarchy, 0, Math.PI * 2);

  const arcs: PartitionedSunburstArc[] = [];
  function collect(node: InternalNode) {
    if (node.depth > 0) {
      arcs.push({
        name: node.data.name,
        comp: node.data.comp,
        cat: node.data.cat,
        depth: node.depth,
        value: node.value,
        x0: node.x0,
        x1: node.x1,
        y0: node.y0,
        y1: node.y1,
        path: buildSunburstArcPath(node.x0, node.x1, node.y0, node.y1),
      });
    }
    for (const child of node.children) {
      collect(child);
    }
  }

  collect(hierarchy);
  return arcs;
}

export interface ProcessBubbleInput {
  pid: number;
  name: string;
  cmd: string;
  cpu: number;
  mem_mb: number;
  state: string;
}

export interface PackedProcessBubble extends ProcessBubbleInput {
  x: number;
  y: number;
  r: number;
}

/**
 * Packs process bubbles inside a circular container of diameter `size` without overlap.
 */
export function packProcessBubbles(
  processes: ProcessBubbleInput[],
  size = 240
): PackedProcessBubble[] {
  if (processes.length === 0) return [];

  const center = size / 2;
  const maxContainerR = size / 2 - 14;
  const totalMem = processes.reduce((s, p) => s + Math.max(10, p.mem_mb), 0);

  // Sort largest memory first so the primary process anchors near the center
  const sorted = [...processes].sort((a, b) => b.mem_mb - a.mem_mb);

  const radii = sorted.map((p) => {
    const ratio = Math.sqrt(Math.max(10, p.mem_mb) / totalMem);
    return Math.max(22, Math.min(54, ratio * maxContainerR * 0.92));
  });

  const placed: PackedProcessBubble[] = [];

  sorted.forEach((proc, idx) => {
    const r = radii[idx];
    if (idx === 0) {
      placed.push({
        ...proc,
        x: center - (sorted.length > 1 ? 14 : 0),
        y: center,
        r,
      });
      return;
    }

    // Golden-angle spiral search for closest non-overlapping position to center
    let bestX = center;
    let bestY = center;
    let found = false;

    for (let dist = 12; dist <= maxContainerR; dist += 3) {
      const steps = 28;
      for (let s = 0; s < steps; s++) {
        const angle = idx * 2.1 + (s / steps) * Math.PI * 2;
        const cx = center + Math.cos(angle) * dist;
        const cy = center + Math.sin(angle) * dist;

        // Keep inside outer circle
        if (Math.hypot(cx - center, cy - center) + r > maxContainerR + 4) {
          continue;
        }

        const collides = placed.some(
          (other) => Math.hypot(cx - other.x, cy - other.y) < r + other.r + 6
        );
        if (!collides) {
          bestX = cx;
          bestY = cy;
          found = true;
          break;
        }
      }
      if (found) break;
    }

    placed.push({
      ...proc,
      x: bestX,
      y: bestY,
      r,
    });
  });

  return placed;
}

