# Traveling bookcase

Two oak cases hinge together like the covers of a book. Each half holds two adjustable shelves above a pair of drawers. The closed wooden case measures 17 in wide × 14 in deep × 27¼ in high, excluding the applied hardware. The model follows the exterior and interior drawings on pp. 250–251 of Christopher Schwarz’s *Campaign Furniture*. [Chapter 11, “Traveling Bookcase,” Lost Art Press](https://blog.lostartpress.com/wp-content/uploads/2025/12/Campaign-Furniture_small.pdf#page=259)

| Open at 145° | Closed for travel |
| --- | --- |
| ![Two hinged cases showing shelves, four drawers and recessed pulls](open.png) | ![Closed bookcase showing the seam, floating back and corner guards](closed.png) |

Open [TravelingBookcase.FCStd](TravelingBookcase.FCStd) in FreeCAD. To fold the bookcase, double-click **Bookcase settings** in the model tree and change cell **B1**. Enter `0 deg` to close it, `90 deg` for a right angle, or `180 deg` to lay both fronts in one plane. The file opens at `145 deg`. Each drawer is a separate assembly. Each adjustable shelf is a separate board that can move along Z into the spare dado.

[TravelingBookcase.FCMacro](TravelingBookcase.FCMacro) rebuilds the model in a new document. Its woodworking dimensions are in inches. Hardware profiles, dovetail spacing and drawer clearances are inferred. Drawer corner joints and the lock mechanism are simplified. The divider is fitted to the drawn drawer opening and the two ⅛-in-deep dados, giving a finished length of 3⅝ in against the cutting list’s 3¾ in.
