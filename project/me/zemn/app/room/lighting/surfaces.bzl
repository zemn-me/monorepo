"""Publish a variable number of Cycles maps from the exported emitter list."""

load("//ts/remix:public_assets.bzl", "PublicAssetsInfo")

def _surface_maps_impl(ctx):
    directory = ctx.actions.declare_directory("receiver_maps" if ctx.file.receivers else "cycles_maps")
    module = ctx.actions.declare_file("receivers.ts" if ctx.file.receivers else "surfaces.ts")
    ctx.actions.run(
        executable = ctx.attr._blender[DefaultInfo].files_to_run,
        arguments = [
            "-b",
            "--factory-startup",
            "--python-exit-code",
            "1",
            "--python",
            ctx.file.baker.path,
            "--",
            ctx.file.metadata.path,
            ctx.file.mesh.path,
        ] + ([] if ctx.file.receivers else ["--publish"]) + [
            directory.path,
            module.path,
        ],
        inputs = [ctx.file.baker, ctx.file.scene, ctx.file.metadata, ctx.file.mesh] + ctx.files.receivers,
        outputs = [module, directory],
        mnemonic = "CyclesSurfaceMaps",
    )
    assets = depset([directory])
    return [
        DefaultInfo(files = depset([module])),
        PublicAssetsInfo(public_assets = assets),
        OutputGroupInfo(public_assets = assets),
    ]

surface_maps = rule(
    implementation = _surface_maps_impl,
    attrs = {
        "baker": attr.label(allow_single_file = True, mandatory = True),
        "metadata": attr.label(allow_single_file = True, mandatory = True),
        "mesh": attr.label(allow_single_file = True, mandatory = True),
        "receivers": attr.label(allow_single_file = True),
        "scene": attr.label(allow_single_file = True, mandatory = True),
        "_blender": attr.label(default = "//bin/host/blender", executable = True, cfg = "exec"),
    },
)
