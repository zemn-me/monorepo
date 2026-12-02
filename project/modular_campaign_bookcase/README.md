# Modular campaign bookcase

A shelf is a complete carrying box. Book and drawer boxes share a **520 × 300 mm** footprint, so either can sit on the plinth or on any other box. The default stack has two book boxes over a two-drawer box and stands **938 mm** high. Each book box provides **484 mm of shelf width and 284 mm of clear height**. The cap overhangs by 6 mm on each side.

| Assembled, upper drawer open | Separated, one travel front shown |
| --- | --- |
| ![Two open book boxes above a two-drawer box on a low plinth](assembled.png) | ![The cap, boxes and plinth lifted apart, with one travel front pulled forward](exploded.png) |

## Open and change the model

From the root of the monorepo, run:

```sh
./sh/bin/freecad "$PWD/project/modular_campaign_bookcase/ModularCampaignBookcase.FCMacro"
```

Alternatively, execute [ModularCampaignBookcase.FCMacro](ModularCampaignBookcase.FCMacro) from FreeCAD's Macro menu. Use **File → Save As** to generate a native `.FCStd` document.

- Change `STACK` near the start of the macro and run it again to build another arrangement. List the boxes from bottom to top, for example `("drawers", "books", "books", "books")`. The book and drawer heights are independent.
- In the document, open **Display settings**. Cell **B1** separates the levels vertically to expose the joints. Cell **B2** pulls the upper drawer forward. Set both to `0 mm` to assemble the stack for packing.
- Each box contains a hidden **Travel front** group. Select it in the model tree and press **Space** to show the cover and its four screws. In use, the covers come off and store separately.

## Stacking and transport

Two loose Ø6 × 18 mm pins register each joint. Seen from the **front left**, their centers are **(8, 250)** and **(512, 50) mm**, measured rightward and rearward. Both mating faces have Ø6.4 mm blind sockets 10 mm deep. The wood faces bear directly on each other. Lift each box vertically and remove the pins for travel. The plinth and cap use the same pattern.

Each box has two recessed side handles and a 9 mm plywood front that screws into four M5 inserts in the front edges. Recessed drawer pulls leave the front clear for packing. A rear rail in every box has two Ø7 mm through holes for wall attachment. Loose locating pins resist sliding; a tall stack needs a separate anti-tip attachment suited to the wall.

## Module stock dimensions

Dimensions below are finished blank sizes, in millimetres. **H** is 320 for the book box or 210 for the drawer box.

| Part | Per box | Finished blank |
| --- | ---: | --- |
| Sides | 2 | H × 300 × 18 |
| Top and bottom | 2 | 496 × 300 × 18 |
| Flush plywood back | 1 | 496 × (H − 24) × 6 |
| Rear mounting rail | 1 | 484 × 55 × 18 |
| Removable front | 1 | 520 × H × 9 |
| Drawer runner shelf, drawer box only | 1 | 496 × 294 × 12 |

The top and bottom enter 6 mm rebates in the sides. The back fits a 6 mm rebate around the rear opening. In the drawer box, a 12 mm shelf runs in 6 mm side dados. Each drawer bottom is 6 mm plywood housed in 3 mm grooves.

This is a prototype sized for a short row of books. Weigh a representative row before settling on the box width for a one-person lift. The modeled pulls and threaded inserts represent hardware envelopes. Fit the mortises and pilot holes to the hardware you buy and check its load rating before carrying a filled box.
