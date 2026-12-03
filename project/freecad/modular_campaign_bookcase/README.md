# Modular campaign bookcase

A shelf is a complete carrying box. Book and drawer boxes share a **520 × 300 mm** footprint, so either can sit on the plinth or on any other box. The default stack has two book boxes over a two-drawer box and stands **938 mm** high. Each book box provides **484 mm of shelf width and 284 mm of clear height**. The cap overhangs by 6 mm on each side.

Each box has a two-panel door that stays attached both on the shelf and in transit. The historical reference is the Army & Navy Bookcase in figure 10.8, p. 239 of Christopher Schwarz’s *Campaign Furniture*. The panel widths, offset pivots and closure here are an adaptation for this deeper modular case. [Lost Art Press, figure 10.8](https://blog.lostartpress.com/wp-content/uploads/2025/12/Campaign-Furniture_small.pdf#page=250)

![A loaded book box opens, folds its panels around the side and docks the short panel at the rear](wraparound.gif)

| Shelving | Closed boxes | Rear with doors parked |
| --- | --- | --- |
| ![Two book boxes over the drawer box](assembled.png) | ![Three closed modules ready to lift apart](travel.png) | ![Stack separated to show the return panels along the backs](exploded.png) |

## Open and change the model

From the root of the monorepo, run:

```sh
./sh/bin/freecad "$PWD/project/freecad/modular_campaign_bookcase/ModularCampaignBookcase.FCMacro"
```

Alternatively, execute [ModularCampaignBookcase.FCMacro](ModularCampaignBookcase.FCMacro) from FreeCAD's Macro menu. Use **File → Save As** to generate a native `.FCStd` document.

- Change `STACK` near the start of the macro and run it again to build another arrangement. List the boxes from bottom to top, for example `("drawers", "books", "books", "books")`. The book and drawer heights are independent.
- In **Display settings**, **B1** separates the levels and **B2** pulls out the upper drawer. Return the drawer to `0 mm` before closing its box.
- **B3** operates the bottom box’s door, **B4** the next box’s, and so on. Set a cell to `0` for closed and fastened, `40` for the short panel folded forward at a right angle, or `100` for both panels parked. Intermediate values show the swing. The model opens with the doors parked.

## Stacking and transport

Two loose Ø6 × 18 mm pins register each joint. Seen from the **front left**, their centers are **(8, 250)** and **(512, 50) mm**, measured rightward and rearward. Both mating faces have Ø6.4 mm blind sockets 10 mm deep. The wood faces bear directly on each other. Lift each box vertically and remove the pins for travel. The plinth and cap use the same pattern.

To pack, swing the long panel forward from the left side, unfold the short panel across the front and tighten its two captive M5 screws into the right stile. Both handles are accessible in this position. The door covers the drawers or books as a unit. Fill unused space around a partial row with soft packing to keep books from sliding during a move.

To shelve, back out both screws until captive, fold the short panel outward 90°, then swing the long panel 270° around the front-left corner. The long panel lies along the side and the short panel docks on two rear magnets. The handle under the parked panel is exposed again when the box is closed.

**Allow room to open it.** For the default box, reserve 410 mm on the left, 415 mm in front and 90 mm behind the bare shell for the complete swing. When parked, the panels extend 15 mm past the left side and 28 mm behind the shell. At a wall, park the doors before installation or provide swing clearance. The rear rail has two Ø7 mm attachment holes clear of the parked panel. Choose a releasable anti-tip attachment and spacers suited to the wall; the stacking pins provide alignment only.

## Module stock dimensions

Dimensions below are finished blank sizes, in millimetres. **H** is 320 for the book box or 210 for the drawer box.

| Part | Per box | Finished blank |
| --- | ---: | --- |
| Sides | 2 | H × 300 × 18 |
| Top and bottom | 2 | 496 × 300 × 18 |
| Flush plywood back | 1 | 496 × (H − 24) × 6 |
| Rear mounting rail | 1 | 484 × 55 × 18 |
| Long folding panel | 1 | 323 × (H − 12) × 9 |
| Short folding panel | 1 | 190.5 × (H − 12) × 9 |
| Drawer runner shelf, drawer box only | 1 | 496 × 294 × 12 |

The top and bottom enter 6 mm rebates in the sides. The back fits a 6 mm rebate around the rear opening. In the drawer box, a 12 mm shelf runs in 6 mm side dados. Each drawer bottom is 6 mm plywood housed in 3 mm grooves.

This is a prototype sized for a short row of books. Weigh a representative row before settling on the box width for a one-person lift. The drawing models the pivot brackets, hinge, captive fasteners and magnetic catches at nominal sizes. Fit the hardware and test the door on one prototype box. Select side handles and fixings rated for the intended loaded weight. No carrying or impact test has been performed.
