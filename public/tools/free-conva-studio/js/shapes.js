/**
 * The shape catalogue.
 *
 * One table drives both the picker buttons and the objects they insert, and
 * for every polygon the button's icon is generated from the *same* point maths
 * as the shape itself — so an icon cannot drift from what clicking it actually
 * produces. Adding a shape is a single entry here; nothing else needs touching.
 *
 * All geometry is centred on (0, 0). Fabric derives a polygon's bounding box
 * from its points, and symmetric points keep `originX/originY: 'center'`
 * landing exactly where the caller asked.
 */
(function () {
  'use strict';

  /** Regular n-gon. `rotate` in degrees; -90 puts a vertex at the top. */
  function polygon(n, r, rotate = -90) {
    const pts = [];
    for (let i = 0; i < n; i++) {
      const a = ((i * 360) / n + rotate) * (Math.PI / 180);
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
    return pts;
  }

  /** Star with `n` points, alternating between two radii. */
  function star(n, outer, inner, rotate = -90) {
    const pts = [];
    for (let i = 0; i < n * 2; i++) {
      const a = ((i * 180) / n + rotate) * (Math.PI / 180);
      const r = i % 2 ? inner : outer;
      pts.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
    }
    return pts;
  }

  /** A right-pointing arrow, `r` being half its length. */
  function arrow(r) {
    const head = r * 0.45;
    const tail = r * 0.34;
    return [
      { x: -r, y: -tail }, { x: r - head, y: -tail }, { x: r - head, y: -r * 0.62 },
      { x: r, y: 0 },
      { x: r - head, y: r * 0.62 }, { x: r - head, y: tail }, { x: -r, y: tail },
    ];
  }

  /** An equal-armed cross. */
  function cross(r) {
    const t = r * 0.34;
    return [
      { x: -t, y: -r }, { x: t, y: -r }, { x: t, y: -t }, { x: r, y: -t },
      { x: r, y: t }, { x: t, y: t }, { x: t, y: r }, { x: -t, y: r },
      { x: -t, y: t }, { x: -r, y: t }, { x: -r, y: -t }, { x: -t, y: -t },
    ];
  }

  /** A chevron/banner ribbon — a rectangle with a notch cut out of one end. */
  function banner(r) {
    const h = r * 0.42;
    const notch = r * 0.3;
    return [
      { x: -r, y: -h }, { x: r, y: -h }, { x: r - notch, y: 0 }, { x: r, y: h },
      { x: -r, y: h }, { x: -r + notch, y: 0 },
    ];
  }

  const pointsAttr = (pts, scale, cx = 12, cy = 12) => pts
    .map((p) => `${(p.x * scale + cx).toFixed(2)},${(p.y * scale + cy).toFixed(2)}`)
    .join(' ');

  /** An icon drawn from the shape's own geometry, at 24×24. */
  const polyIcon = (pts, r) => `<polygon points="${pointsAttr(pts, 9 / r)}"/>`;

  /**
   * `build(size, common)` returns a Fabric object. `size` is the shape's
   * nominal half-extent in document px; `common` carries fill, stroke and the
   * centred position the caller has already worked out.
   */
  const SHAPES = [
    {
      id: 'rect',
      name: 'Rectangle',
      icon: '<rect x="3" y="6.5" width="18" height="11" rx="1.5"/>',
      build: (s, c, opts) => new fabric.Rect({
        ...c, width: s * 2.2, height: s * 1.5, rx: opts.radius, ry: opts.radius,
      }),
    },
    {
      id: 'square',
      name: 'Square',
      icon: '<rect x="4.5" y="4.5" width="15" height="15" rx="1.5"/>',
      build: (s, c, opts) => new fabric.Rect({
        ...c, width: s * 1.8, height: s * 1.8, rx: opts.radius, ry: opts.radius,
      }),
    },
    {
      id: 'ellipse',
      name: 'Ellipse',
      icon: '<ellipse cx="12" cy="12" rx="9.5" ry="6.5"/>',
      build: (s, c) => new fabric.Ellipse({ ...c, rx: s * 1.2, ry: s * 0.85 }),
    },
    {
      id: 'circle',
      name: 'Circle',
      icon: '<circle cx="12" cy="12" r="8.5"/>',
      build: (s, c) => new fabric.Circle({ ...c, radius: s }),
    },
    {
      id: 'triangle',
      name: 'Triangle',
      icon: '<polygon points="12,3.5 21,20 3,20"/>',
      build: (s, c) => new fabric.Triangle({ ...c, width: s * 2, height: s * 1.8 }),
    },
    {
      id: 'diamond',
      name: 'Diamond',
      icon: polyIcon(polygon(4, 10), 10),
      build: (s, c) => new fabric.Polygon(polygon(4, s), c),
    },
    {
      id: 'pentagon',
      name: 'Pentagon',
      icon: polyIcon(polygon(5, 10), 10),
      build: (s, c) => new fabric.Polygon(polygon(5, s), c),
    },
    {
      id: 'hexagon',
      name: 'Hexagon',
      icon: polyIcon(polygon(6, 10), 10),
      build: (s, c) => new fabric.Polygon(polygon(6, s), c),
    },
    {
      id: 'octagon',
      name: 'Octagon',
      icon: polyIcon(polygon(8, 10, -112.5), 10),
      build: (s, c) => new fabric.Polygon(polygon(8, s, -112.5), c),
    },
    {
      id: 'star5',
      name: 'Star',
      icon: polyIcon(star(5, 10, 4.2), 10),
      build: (s, c) => new fabric.Polygon(star(5, s, s * 0.42), c),
    },
    {
      id: 'star6',
      name: 'Six-point star',
      icon: polyIcon(star(6, 10, 5.4), 10),
      build: (s, c) => new fabric.Polygon(star(6, s, s * 0.54), c),
    },
    {
      id: 'burst',
      name: 'Burst — badges and seals',
      icon: polyIcon(star(12, 10, 7.6), 10),
      build: (s, c) => new fabric.Polygon(star(12, s, s * 0.76), c),
    },
    {
      id: 'banner',
      name: 'Banner — series or award strip',
      icon: polyIcon(banner(10), 10),
      build: (s, c) => new fabric.Polygon(banner(s * 1.5), c),
    },
    {
      id: 'arrow',
      name: 'Arrow',
      icon: polyIcon(arrow(10), 10),
      build: (s, c) => new fabric.Polygon(arrow(s * 1.2), c),
    },
    {
      id: 'cross',
      name: 'Cross',
      icon: polyIcon(cross(10), 10),
      build: (s, c) => new fabric.Polygon(cross(s), c),
    },
    {
      id: 'heart',
      name: 'Heart',
      // A path rather than a polygon: the lobes need real curves.
      icon: '<path d="M12 20.5C6 16.4 3 13.2 3 9.8 3 7.1 5.1 5 7.7 5c1.7 0 3.3.8 4.3 2.2C13 5.8 14.6 5 16.3 5 18.9 5 21 7.1 21 9.8c0 3.4-3 6.6-9 10.7z"/>',
      build: (s, c) => new fabric.Path(
        'M0,7.6 C-8,2.1 -12,-1.2 -12,-5.6 C-12,-9.2 -9.2,-12 -5.6,-12'
        + ' C-3.3,-12 -1.2,-10.9 0,-9 C1.2,-10.9 3.3,-12 5.6,-12'
        + ' C9.2,-12 12,-9.2 12,-5.6 C12,-1.2 8,2.1 0,7.6 z',
        { ...c, scaleX: s / 12, scaleY: s / 12 }
      ),
    },
    {
      id: 'line',
      name: 'Line — a rule or divider',
      icon: '<rect x="2.5" y="11" width="19" height="2" rx="1"/>',
      build: (s, c, opts) => new fabric.Line([-s * 1.5, 0, s * 1.5, 0], {
        ...c,
        // A line is its stroke: an unstroked one would be invisible.
        stroke: opts.stroke,
        strokeWidth: Math.max(2, opts.strokeWidth),
        fill: '',
      }),
    },
  ];

  window.Shapes = { SHAPES, polygon, star };
})();
