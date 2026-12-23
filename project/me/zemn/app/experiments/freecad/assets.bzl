"""Build the native documents and web assets for the furniture catalog."""

load("@bazel_skylib//rules:write_file.bzl", "write_file")
load("//ts/remix:public_assets.bzl", "PublicAssetsInfo", "hashed_public_assets")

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

def _export_gallery_impl(ctx):
    # The editable documents determine how many printable PDFs exist at build time.
    printables = ctx.actions.declare_directory(ctx.label.name + "_pdfs")
    args = ctx.actions.args()
    args.add("--batch-script")
    args.add(ctx.file._release)
    args.add(ctx.file._script)
    args.add(printables.path)
    args.add(ctx.outputs.metadata)
    for document, mesh in zip(ctx.files.documents, ctx.outputs.meshes):
        args.add(document)
        args.add(mesh)

    ctx.actions.run(
        executable = ctx.executable._freecad,
        inputs = ctx.files.documents + [ctx.file._release, ctx.file._script],
        outputs = ctx.outputs.meshes + [ctx.outputs.metadata, printables],
        arguments = [args],
        mnemonic = "ExportFreeCAD",
    )
    return [
        DefaultInfo(files = depset(ctx.outputs.meshes + [ctx.outputs.metadata])),
        PublicAssetsInfo(public_assets = depset([printables])),
    ]

_export_gallery = rule(
    implementation = _export_gallery_impl,
    attrs = {
        "documents": attr.label_list(allow_files = [".FCStd"]),
        "meshes": attr.output_list(),
        "metadata": attr.output(mandatory = True),
        "_freecad": attr.label(default = "//bin/host/freecad", executable = True, cfg = "exec"),
        "_release": attr.label(default = "//bin/host/freecad:release", allow_single_file = True, cfg = "exec"),
        "_script": attr.label(default = ":ExportMeshes.FCMacro", allow_single_file = True),
    },
)

def gallery_assets(name):
    """Produce native downloads, display meshes and their shared catalog.

    Args:
        name: Target that writes the TypeScript design catalog.
    """
    saves = []
    catalog = {}
    pages = []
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
        assets[":" + doc] = package + "_document"
        slug = package.replace("_", "-")
        catalog[package] = {
            "description": description,
            "filename": doc,
            "href": "/experiments/freecad/" + slug,
            "key": package,
            "slug": slug,
            "title": title,
        }
        page = package + "_page.ts"
        pages.append(page)
        write_file(
            name = package + "_route",
            out = page,
            content = [
                "import mesh from './%s';" % mesh,
                "import { catalog } from './catalog.js';",
                "import type { AssemblyMesh } from './scene.js';",
                "import { designRoute } from './viewer.js';",
                "const { Page, handle } = designRoute(catalog.%s, mesh as unknown as AssemblyMesh);" % package,
                "export { Page as default, handle };",
                "",
            ],
        )

    native.genrule(
        name = "save_documents",
        srcs = ["SaveDocuments.FCMacro"] + macros,
        outs = docs,
        cmd = " ".join([
            "$(execpath //bin/host/freecad) --batch-script $(execpath //bin/host/freecad:release)",
            "$(location SaveDocuments.FCMacro)",
        ] + ["$(location %s)" % path for path in saves]),
        tools = ["//bin/host/freecad", "//bin/host/freecad:release"],
    )
    _export_gallery(
        name = "export_designs",
        documents = docs,
        meshes = meshes,
        metadata = "gallery_metadata.json",
    )
    native.filegroup(name = "design_pages", srcs = pages)
    hashed_public_assets(
        name = "documents",
        assets = assets,
        outs = ["documents.ts"],
        public_dir = "sha256",
    )
    write_file(
        name = name,
        out = "catalog.ts",
        content = [
            "export const catalog = " + json.encode(catalog) + " as const;",
            "export const designs = [" + ", ".join(["catalog." + model[0] for model in _MODELS]) + "] as const;",
            "",
        ],
    )
