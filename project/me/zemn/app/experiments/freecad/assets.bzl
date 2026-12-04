"""Build the native documents and web assets for the furniture catalog."""

load("@bazel_skylib//rules:write_file.bzl", "write_file")
load("//ts/remix:public_assets.bzl", "hashed_public_assets")

# Package, native document stem, display name and experiments index description.
_MODELS = [
    ("traveling_bookcase", "TravelingBookcase", "Traveling bookcase", "A portable bookcase that folds closed for travel."),
    ("modular_campaign_bookcase", "ModularCampaignBookcase", "Modular campaign bookcase", "Stackable book boxes with assembled and packed configurations."),
    ("magnetic_rug_hanger", "MagneticRugHanger", "Magnetic rug hanger", "A 23-inch hardwood rail with four visible magnets."),
    ("campaign_chest", "CampaignChest", "Two-part campaign chest", "Five drawers in two cases that separate for transport."),
    ("campaign_secretary", "CampaignSecretary", "Campaign secretary", "A writing drawer opens to reveal a fitted gallery."),
    ("folding_camp_stool", "FoldingCampStool", "Folding camp stool", "Three pivoting legs support a triangular leather seat."),
    ("roorkee_chair", "RoorkeeChair", "1898 Roorkee chair", "A knockdown chair with a suspended seat and pivoting back."),
    ("strong_trunk", "StrongTrunk", "Strong trunk", "A bound wooden trunk with a floating bottom and slotted hasp."),
    ("field_desk", "FieldDesk", "Folding field desk", "A removable three-panel desktop rests on a hinged base."),
    ("collapsible_bookshelves", "CollapsibleBookshelves", "Collapsible bookshelves", "Hinged shelves fold between uprights, with one shelf that slides out."),
]

def gallery_assets():
    """Produce the native downloads, display meshes and their shared catalog."""
    saves = []
    exports = []
    catalog = []
    assets = {}
    macros = []
    docs = []
    meshes = []
    for package, stem, title, description in _MODELS:
        source = "//project/freecad/%s:%s.FCMacro" % (package, stem)
        doc = stem + ".FCStd"
        mesh = package + ".json"
        macros.append(source)
        docs.append(doc)
        meshes.append(mesh)
        saves.extend([source, doc])
        exports.extend([doc, mesh])
        assets[":" + doc] = package + "_document"
        assets[":" + mesh] = package + "_mesh"
        catalog.append({
            "key": package,
            "filename": doc,
            "slug": package.replace("_", "-"),
            "title": title,
            "description": description,
        })

    for name, script, inputs, outputs, arguments in [
        ("save_documents", "SaveDocuments.FCMacro", macros, docs, saves),
        ("export_designs", "ExportMeshes.FCMacro", docs, meshes, exports),
    ]:
        native.genrule(
            name = name,
            srcs = [script] + inputs,
            outs = outputs,
            cmd = " ".join([
                "$(execpath //bin/host/freecad) --batch-script $(execpath //bin/host/freecad:release)",
                "$(location %s)" % script,
            ] + ["$(location %s)" % path for path in arguments]),
            tools = ["//bin/host/freecad", "//bin/host/freecad:release"],
        )

    native.filegroup(name = "display_meshes", srcs = meshes)
    hashed_public_assets(
        name = "documents",
        assets = assets,
        outs = ["documents.ts"],
        public_dir = "sha256",
    )
    write_file(
        name = "design_catalog",
        out = "catalog.ts",
        content = ["export const designs = " + json.encode(catalog) + " as const;", ""],
    )
