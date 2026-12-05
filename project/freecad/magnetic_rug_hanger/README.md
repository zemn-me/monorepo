# Magnetic rug hanger

Cut the rail to the rug's measured width of **23 inches (584.2 mm)**. Four 1-inch discs are visible across the top edge. Each has a matching disc hidden in the rail. The bill of materials calls for **eight axially magnetized N52 neodymium discs, 1 in diameter × ½ in thick (25.4 × 12.7 mm)**. Each hidden disc sits between the intact walnut front and a removable, screw-fastened brass keeper on the back. A single rear keyhole supports the rail.

Open [MagneticRugHanger.FCMacro](MagneticRugHanger.FCMacro) in FreeCAD's Macro dialog or run `./sh/bin/freecad "$PWD/project/freecad/magnetic_rug_hanger/MagneticRugHanger.FCMacro"` from the monorepo root. The model opens assembled. Hide **Rug and magnets** to inspect the machined rail. The **Dimensions** sheet controls disc size, pocket clearance, wood face thickness and compressed textile thickness. Changing these inputs requires a new capacity estimate and a fresh hardware-fit check. The Dimensions sheet shows four live clearances: leave at least 3 mm of walnut ahead of the pilot tip and the screw tip, 3 mm between the screw and magnet bore, and 0.3 mm above the strap to the wall plane. Template generation rejects dimensions outside these limits. The smaller magnets in the force comparison below are calculation examples; evaluate different rear hardware before using them.

## Full-size marking template

The [rug hanger page](https://zemn.me/experiments/freecad/magnetic-rug-hanger) links the PDF for the as-built rail. Print all three landscape sheets at actual size. Check the one-inch calibration square on each page, then trim and tape at joins A and B. Lay the assembled template on the **back** of the finished blank. Mark the pocket centers, the four dashed keeper-seat outlines, the eight pilot centers and both ends of the keyhole travel. The PDF is a snapshot of the dimensions at macro generation time; regenerate it if you change the design.

The website uses the document’s optional `GalleryDescription` entry in `Meta` for the design description. The gallery reads a native FreeCAD convention. Create an `App::DocumentObjectGroup` with internal name `Printables`. Give each member a human-readable `Label` and an `App::PropertyFileIncluded` named `File` containing a PDF. The gallery lists the attachments under **Printables**, in group order, using their labels. To retrieve this template offline, open a copy of the `.FCStd` as a ZIP archive and extract `rail-marking-template.pdf`. Its contents match the website download.

## How much grip each pair needs

The design allows for a **1.5 kg rug**, based on comparable silk rugs. A 60 × 90 cm silk-on-silk example weighs about 1 kg. The rug's actual mass and the friction between silk and finished wood are unmeasured. [Silk rug reference](https://en.naintrading.com/oriental-carpets/qum-silk-amir-90x60-p-219180)

| Design input | Assumption |
| --- | --- |
| Load distribution | Up to 30% of rug weight on one station (20% above an equal share) |
| Outer disc and removable cover | 48.27 g disc plus up to 10 g for its cover |
| Maximum face-to-face separation | 10 mm including 2 mm of solid wood and 8 mm of compressed rug and protective layers |
| Static friction coefficient | 0.20 at the fixed wood/textile interface, counting one friction surface |
| Target margin against sliding | 2× the estimated downward load at the heaviest station |

The heaviest station carries (0.30 × 1.5 + 0.04827 + 0.010) kg × 9.81 m/s² = **4.99 N**. The target is **9.98 N of downward slip resistance**, requiring **49.9 N of magnet-to-magnet attraction at the installed gap**. A supplier's direct-contact pull rating cannot establish this value.

The estimates below use equal, aligned, axially magnetized cylinders at 10 mm face separation and an assumed residual flux density of 1.42 T. For reproduction, use each row's diameter and thickness for both magnets, with opposite poles facing. Results are rounded. [Cylindrical magnet force model](https://doi.org/10.1016/j.jmmm.2009.07.030) · [Magnet-to-magnet calculator](https://radialmagnet.com/magnet-to-magnet-force-calculator/)

| Disc diameter × thickness | Estimated normal force per pair | Estimated slip resistance at μ = 0.20 |
| --- | ---: | ---: |
| 12 × 3 mm | 1.5 N | 0.3 N |
| 20 × 2 mm | 2.6 N | 0.5 N |
| 1 × ⅜ in | 39.1 N | 7.8 N |
| **1 × ½ in** | **52.0 N** | **10.4 N** |

The 1 × ½ in disc is the lowest-force option in this comparison that meets the target. Its estimated margin against sliding is **10.4 / 4.99 = 2.08×**. Lower friction, a thicker rug, or one station carrying more than 30% can erase that margin. Verify with the assembled parts before mounting. [Selected disc and mass](https://www.kjmagnetics.com/dx08b-n52-neodymium-disc-magnet) · [Thinner 1-inch disc](https://www.kjmagnetics.com/dx06-n52-neodymium-disc-magnet)

## Machine the rail

| Feature | Dimension |
| --- | --- |
| Straight hardwood blank | 23 × 2 × ¾ in (584.2 × 50.8 × 19.05 mm) |
| Four rear pocket centers, all 1 in above the bottom | 2⅞, 8⅝, 14⅜ and 20⅛ in from the same end |
| Center spacing | 5¾ in (146.05 mm) |
| Flat-bottom rear pockets | Ø25.6 mm, 17.05 mm deep |
| Solid wood between pocket and silk | 2 mm |
| Disc position | Seat each disc against the pocket floor, leaving 4.35 mm to the rear surface |
| Four round-ended keeper seats | 51.0 × 12.9 mm, 4.15 mm deep from the rear; center each seat lengthwise over its magnet |
| Straight wood pilots for #4 screws | Two per strap, 38.1 mm apart along the rail. Start with 5/64 in diameter in walnut; maximum tip depth 10 mm from the seat floor |
| Fabric-facing edges | 1.5 mm roundover, sand smooth |

Machine the pockets with a flat-ended cutter and depth stop. An ordinary drill's projecting tip can pierce the thin face. Machine all seats and pilots with the magnets out. Use a broad, smooth, removable fabric cover with a handling tab for each outer disc. Include the cover in the 8 mm textile allowance. Restrain each outer disc while fitting it so it cannot snap into place and pinch fingers or mark the silk.

## Fit the mechanical keepers

Make four rounded-end straps from solid brass flat bar, **2 × ½ × ⅛ in** each. Round the ends to a ¼-in radius. The two screw centers are ¼ in from each end. Drill a ⅛-in clearance hole through each center and countersink the wall-facing side at 82° until the actual screw sits flush. Use **eight #4 × ½-in flat-head solid brass wood screws**. [Brass bar](https://www.onlinemetals.com/en/buy/brass/0-125-x-0-5-brass-rectangle-bar-360/pid/1360) · [Screw specification](https://boltdepot.com/Product-Details?product=1836) · [Hardwood pilot sizes](https://boltdepot.com/fastener-information/Wood-Screws/Wood-Screw-Pilot-Hole-Size)

Dry-fit a strap and screws on scrap first. At the modeled dimensions the strap bears on the two walnut shoulders, with **0.20 mm axial clearance** over the hidden disc and **0.975 mm clearance to the wall plane** above the strap. The two screw tips end 5.375 mm behind the front. Check the actual stock, magnet thickness and screw length before setting the depth stops. A seated strap should allow a trace of disc movement; if it presses on the magnet, adjust the fit before tightening. Confirm the heads sit below the back surface with a straightedge.

Drop the four discs into their pockets with the same pole toward the rug. Fit and hand-tighten each keeper on its shoulders. The solid front, pocket wall and brass strap capture the disc in every direction. The straps and screws stay behind the magnets, outside the clamping gap. An inner disc can be replaced by taking down the rail and removing its two screws. Verify the rug grip separately as described below.

## Rear keyhole

At the rail center (11½ in from either end), plunge a compatible keyhole bit on the back ¾ in above the bottom. Route straight up ½ in, return to the entry, then withdraw. The entry and head track are ⅜ in (9.525 mm) wide, the neck is 3/16 in (4.76 mm) wide, and the plunge is 8 mm deep with a 4 mm retaining lip. Fit the bit and a pan-head screw on scrap first. Select wall hardware for the rail, all eight discs and rug together.

## Check the grip before mounting

Try one pair on scrap finished like the rail before machining all four pockets. Over padding, clamp a test strip with the same surface finish and compressed thickness as the rug. Use the intended cover. Hang a **1 kg test mass** from the strip. Together with the outer disc and cover this exceeds the 9.98 N proof load. Mark the starting position and check for creep overnight. Repeat at each finished station. A slipping strip calls for a revised clamp or a lower load. Finally, hang the actual rug low over padding and check for slipping, uneven loading and impressions before moving it to display height.
