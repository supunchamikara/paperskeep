/**
 * CoverText — a Textbox that can also draw a 3D extrude.
 *
 * Fabric gives us one shadow per object, which covers glows and drop shadows,
 * but not the stacked-copies look that most genre covers lean on. Subclassing
 * lets the extrude live on the same editable text object instead of forcing the
 * user to manage a group of duplicates.
 */
(function () {
  'use strict';

  const { Textbox, classRegistry } = fabric;

  class CoverText extends Textbox {
    static type = 'CoverText';

    /** @override */
    _render(ctx) {
      const depth = Math.round(this.extrude || 0);

      if (depth > 0) {
        const rad = ((this.extrudeAngle || 45) * Math.PI) / 180;
        const ux = Math.cos(rad);
        const uy = Math.sin(rad);

        const savedFill = this.fill;
        const savedStroke = this.stroke;
        const savedShadowColor = ctx.shadowColor;

        // The shadow belongs to the face, not to every slab behind it.
        ctx.shadowColor = 'transparent';
        this.fill = this.extrudeColor;
        this.stroke = this.extrudeColor;

        // Back to front, so the nearest slab wins where they overlap.
        for (let i = depth; i >= 1; i--) {
          ctx.save();
          ctx.translate(ux * i, uy * i);
          super._render(ctx);
          ctx.restore();
        }

        this.fill = savedFill;
        this.stroke = savedStroke;
        ctx.shadowColor = savedShadowColor;
      }

      super._render(ctx);
    }

    /**
     * The extrude bleeds outside the text box, so widen the cached render
     * surface or the slabs get clipped.
     */
    _getCacheCanvasDimensions() {
      const dims = super._getCacheCanvasDimensions();
      const depth = Math.round(this.extrude || 0);
      if (depth > 0) {
        dims.width += depth * 2;
        dims.height += depth * 2;
      }
      return dims;
    }

    /** @override */
    toObject(propertiesToInclude = []) {
      return super.toObject([
        ...propertiesToInclude,
        'extrude',
        'extrudeColor',
        'extrudeAngle',
        'stylePreset',
        'layerName',
      ]);
    }
  }

  // Prototype defaults, so `new CoverText(text)` and JSON revival both work
  // without every call site passing them.
  Object.assign(CoverText.prototype, {
    extrude: 0,
    extrudeColor: '#222222',
    extrudeAngle: 45,
    stylePreset: '',
    layerName: '',
  });

  classRegistry.setClass(CoverText);
  classRegistry.setSVGClass(CoverText);

  window.CoverText = CoverText;
})();
