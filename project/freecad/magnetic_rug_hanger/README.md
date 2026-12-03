# Magnetic rug hanger

This 24-inch hardwood rail uses two pairs of axially magnetized N52 discs, each 1½ in diameter × ½ in thick. Two discs sit behind a smooth wood face. The two removable discs clamp the textile from the room side. A centered rear keyhole supports the rail. The estimate covers a 1.5 kg (3.3 lb) rug under the assumptions below.

Open [MagneticRugHanger.FCMacro](MagneticRugHanger.FCMacro) in FreeCAD's Macro dialog or run `./sh/bin/freecad "$PWD/project/freecad/magnetic_rug_hanger/MagneticRugHanger.FCMacro"` from the monorepo root. The model opens assembled. Hide **Rug and magnets** to inspect the machined rail. The **Dimensions** sheet controls the discs, pocket clearance, wood face thickness and total compressed thickness of the rug and protective layers. Changing these inputs requires a new capacity estimate.

## Load estimate

A 60 × 90 cm silk-on-silk rug is listed at approximately 1 kg. A silk-on-cotton rug weighing 2.3 kg at 82 × 120 cm scales by area to 1.30 kg at 24 × 36 inches. The design uses 1.5 kg, allows one station to carry 60% of the rug, and targets a 2× margin against sliding. [Silk-on-silk reference](https://en.naintrading.com/oriental-carpets/qum-silk-amir-90x60-p-219180) · [Silk-on-cotton reference](https://www.kashmirtreasuries.com/carpets-rugs/)

| Input or result | Value |
| --- | --- |
| Magnet per side at each station | Ø38.1 × 12.7 mm N52, axially magnetized |
| Maximum total face-to-face gap in the estimate | 10 mm, including 2 mm wood and up to 8 mm compressed textile and protective layers |
| Calculated normal force at 10 mm | 121 N per aligned pair, assuming residual flux density 1.42 T |
| Assumed static friction coefficient on the fixed face | 0.20, counting one friction surface |
| Estimated downward slip resistance per station | 0.20 × 121 N = 24.2 N |
| Downward load at the heavier station | (0.60 × 1.5 kg + 0.109 kg outer disc) × 9.81 = 9.90 N |
| Estimated margin at that station | 24.2 / 9.90 = 2.44× |
| Minimum effective friction for the 2× target | 0.164 at the modeled gap and force |

Force estimates use the field of two equal, coaxial, uniformly magnetized cylinders with the actual separation between faces. Silk finish, pile compression, disc alignment and long-term creep affect the installed result. The wood rail, glue joint and wall fixing require separate verification. [Cylindrical magnet force model](https://www.sciencedirect.com/science/article/pii/S030488530900746X) · [Disc dimensions, mass and pair-force chart](https://www.kjmagnetics.com/dx88-n52-neodymium-disc-magnet)

### The 3 mm discs

Even at a favorable 1 mm face gap, the same calculation with a representative 1.40 T magnet gives about 0.57 N normal force for a pair of 3 × 1 mm discs or 1.07 N for a pair of 3 × 2 mm discs. At the assumed friction coefficient, two pairs support roughly 23 g or 44 g respectively before any design margin. Four pairs of the thicker discs give about 87 g. All three earlier layouts (two, four and 24 pairs) fall below the 1.5 kg design weight in this example.

## Machine the rail

| Feature | Dimension |
| --- | --- |
| Straight hardwood blank | 24 × 2 × ¾ in (609.6 × 50.8 × 19.05 mm) |
| Pocket centers, measured on the rear | 6 and 18 in from the left end, 1 in above the bottom |
| Rear pockets, flat bottom | Ø38.3 mm, 17.05 mm deep |
| Solid wood left between pocket and silk | 2 mm |
| Disc position | Seat each disc against the pocket floor, leaving 4.35 mm to the rear surface |
| Fabric-facing edges | 1.5 mm roundover, sand smooth |

Machine the pockets with a flat-ended cutter and depth stop. An ordinary drill's projecting tip can pierce the thin face. Bond the inner discs on their pocket floors, with matching poles facing forward. Use a broad, smooth, removable fabric cover with a handling tab for each outer disc. Include the cover in the 8 mm textile allowance. Restrain the outer discs while fitting them as they can snap together and pinch fingers or mark the silk.

## Rear keyhole

At the rail center (12 in from either end), plunge a compatible keyhole bit on the back ¾ in above the bottom. Route straight up ½ in, return to the entry, then withdraw. The entry and head track are ⅜ in (9.525 mm) wide, the neck is 3/16 in (4.76 mm) wide, and the plunge is 8 mm deep with a 4 mm retaining lip. Fit the bit and a pan-head screw on scrap first. Select wall hardware for the rail, all four discs and rug together.

## Check the grip without weighing the rug

For a practical check of each station, use a strip with a comparable surface finish and compressed thickness, over a padded surface. Hang a known 2 L of water (about 2 kg) from the strip at a single station with its normal outer disc and cover in place. Mark its starting position and check for creep. Repeat at the other station. Before wall mounting, check the actual rug low over padding for slip or impressions. A substitute cloth checks the setup only to the extent that it reproduces the silk's grip.
