/* Read-only bridge between DOOM's BSP traversal and the SVG scene. */
#include "r_local.h"
#include "doomstat.h"
#include "v_video.h"
#include "w_wad.h"
#include "z_zone.h"

#define IMPORT(name) __attribute__((import_module("scene"), import_name(#name)))
#define EXPORT(name) __attribute__((export_name(#name)))
#define units(fixed) ((double)(fixed) / FRACUNIT)

IMPORT(begin) void scene_begin(double, double, double, unsigned, int, int, int, int, int, int);
IMPORT(leaf) void scene_leaf(int, double, double, int, int, int);
IMPORT(wall) void scene_wall(double, double, double, double, double, double, int, double, double);

static byte coverage[SCREENWIDTH * SCREENHEIGHT];
EXPORT(svg_coverage) byte *svg_coverage(void) { return coverage; }

void svg_begin(void) {
  scene_begin(units(viewx), units(viewy), units(viewz), viewangle,
              viewwindowx, viewwindowy, viewwidth << detailshift, viewheight,
              gameepisode, gamemap);
}

static void emit_wall(seg_t *seg, fixed_t low, fixed_t high, int texture, fixed_t anchor) {
  /* Adjacent sectors can be wholly above or below this one. The wall
     occupies only the opening of its front sector, even during a crush. */
  if (low < seg->frontsector->floorheight) low = seg->frontsector->floorheight;
  if (high > seg->frontsector->ceilingheight) high = seg->frontsector->ceilingheight;
  if (high <= low) return;
  scene_wall(units(seg->v1->x), units(seg->v1->y), units(seg->v2->x), units(seg->v2->y),
             units(low), units(high), texturetranslation[texture],
             units(seg->offset) + units(seg->sidedef->textureoffset),
             units(anchor) + units(seg->sidedef->rowoffset));
}

void svg_leaf(int index) {
  subsector_t *sub = &subsectors[index];
  sector_t *s = sub->sector;
  scene_leaf(index, units(s->floorheight), units(s->ceilingheight),
             firstflat + flattranslation[s->floorpic],
             s->ceilingpic == skyflatnum ? -1 : firstflat + flattranslation[s->ceilingpic],
             s->lightlevel);
  for (int i = 0; i < sub->numlines; i++) {
    seg_t *seg = &segs[(unsigned short)sub->firstline + i];
    side_t *side = seg->sidedef;
    sector_t *back = seg->backsector;
    int flags = seg->linedef->flags;
    if (!back) {
      fixed_t anchor = flags & ML_DONTPEGBOTTOM ? s->floorheight + textureheight[side->midtexture] : s->ceilingheight;
      emit_wall(seg, s->floorheight, s->ceilingheight, side->midtexture, anchor);
      continue;
    }
    if (back->ceilingheight < s->ceilingheight && !(back->ceilingpic == skyflatnum && s->ceilingpic == skyflatnum))
      emit_wall(seg, back->ceilingheight, s->ceilingheight, side->toptexture,
                flags & ML_DONTPEGTOP ? s->ceilingheight : back->ceilingheight + textureheight[side->toptexture]);
    if (back->floorheight > s->floorheight)
      emit_wall(seg, s->floorheight, back->floorheight, side->bottomtexture,
                flags & ML_DONTPEGBOTTOM ? s->ceilingheight : back->floorheight);
  }
}

/* Once the world faces have been submitted, retain only native 2D artwork in
   the compositing buffer. Explicit coverage preserves black sprite pixels. */
void svg_clear_view(void) {
  memset(coverage, 1, sizeof(coverage));
  for (int y = viewwindowy; y < viewwindowy + viewheight; y++) {
    int offset = y * SCREENWIDTH + viewwindowx;
    int width = viewwidth << detailshift;
    memset(screens[0] + offset, 0, width);
    memset(coverage + offset, 0, width);
  }
}

void svg_mask_column(void) {
  int x = viewwindowx + (dc_x << detailshift);
  for (int y = dc_yl; y <= dc_yh; y++) {
    byte *pixel = coverage + (y + viewwindowy) * SCREENWIDTH + x;
    pixel[0] = 1;
    if (detailshift) pixel[1] = 1;
  }
}
